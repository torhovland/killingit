import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from "bun:test";
import { credentialsKeyFromEnv, decrypt } from "../crypto/credentials.js";
import type { GarminOAuthClient } from "../garmin/oauth.js";
import {
  generatePkcePair,
  GarminOAuthClient as OAuthClient,
  hashOAuthState,
} from "../garmin/oauth.js";
import type {
  GarminPushEventInput,
  GarminPushStore,
} from "../garmin/push/events.js";
import type { processGarminPushEvents } from "../garmin/push/processor.js";
import type {
  GarminOAuthStateInput,
  GarminStore,
  StoredGarminConnection,
} from "../garmin/store.js";
import { createApp } from "../index.js";
import { apiRequest } from "../testFixtures/request.js";
import type { UserStore } from "../users/store.js";

const ORIGINAL_KEY = process.env.GARMIN_CREDENTIALS_KEY;
const ORIGINAL_CLIENT_ID = process.env.GARMIN_OAUTH_CLIENT_ID;

beforeAll(() => {
  process.env.GARMIN_CREDENTIALS_KEY = "garmin-route-test-key";
});

afterAll(() => {
  if (ORIGINAL_KEY === undefined) {
    delete process.env.GARMIN_CREDENTIALS_KEY;
  } else {
    process.env.GARMIN_CREDENTIALS_KEY = ORIGINAL_KEY;
  }
  if (ORIGINAL_CLIENT_ID === undefined) {
    delete process.env.GARMIN_OAUTH_CLIENT_ID;
  } else {
    process.env.GARMIN_OAUTH_CLIENT_ID = ORIGINAL_CLIENT_ID;
  }
});

const users: UserStore = {
  ensureUser: (sub) =>
    Promise.resolve({
      id: sub === "athlete-1" ? 1 : 2,
      sub,
      role: "member",
      timezone: null,
      location: null,
      dietAdvice: false,
      createdAt: new Date(0),
    }),
  getById: (id) =>
    Promise.resolve({
      id,
      sub: id === 1 ? "athlete-1" : "athlete-2",
      role: "member",
      timezone: null,
      location: null,
      dietAdvice: false,
      createdAt: new Date(0),
    }),
  deleteUser: () => Promise.resolve(),
  updateSettings: (sub, settings) =>
    Promise.resolve({
      id: sub === "athlete-1" ? 1 : 2,
      sub,
      role: "member",
      timezone: settings.timezone ?? null,
      location: settings.location ?? null,
      dietAdvice: false,
      createdAt: new Date(0),
    }),
};

function makeStore() {
  const connections = new Map<number, StoredGarminConnection>();
  const states = new Map<string, GarminOAuthStateInput>();
  const store: GarminStore = {
    saveConnection: (userId, connection) => {
      connections.set(userId, {
        ...connection,
        userId,
        connectedAt: new Date(),
        updatedAt: new Date(),
      });
      return Promise.resolve();
    },
    loadConnection: (userId) =>
      Promise.resolve(connections.get(userId) ?? null),
    loadConnectionByGarminUserId: (garminUserId) =>
      Promise.resolve(
        [...connections.values()].find(
          (connection) => connection.garminUserId === garminUserId,
        ) ?? null,
      ),
    deleteConnection: (userId) => {
      connections.delete(userId);
      return Promise.resolve();
    },
    deleteConnectionByGarminUserId: (garminUserId) => {
      let removed = false;
      for (const [userId, connection] of connections) {
        if (connection.garminUserId === garminUserId) {
          connections.delete(userId);
          removed = true;
        }
      }
      return Promise.resolve(removed);
    },
    deletePushEventsForUser: () => Promise.resolve(),
    saveOAuthState: (input) => {
      states.set(input.stateHash, input);
      return Promise.resolve();
    },
    consumeOAuthState: (stateHash, userId) => {
      const state = states.get(stateHash);
      if (
        state === undefined ||
        state.userId !== userId ||
        state.expiresAt.getTime() <= new Date("2026-12-26T12:00:00Z").getTime()
      ) {
        return Promise.resolve(null);
      }
      states.delete(stateHash);
      return Promise.resolve(state.codeVerifierEncrypted);
    },
    deleteOAuthStatesForUser: (userId) => {
      for (const [hash, state] of states) {
        if (state.userId === userId) {
          states.delete(hash);
        }
      }
      return Promise.resolve();
    },
  };
  return { store, connections, states };
}

function makePushStore() {
  const events = new Map<string, GarminPushEventInput>();
  const pushStore: GarminPushStore = {
    enqueue: (batch) => {
      for (const event of batch) {
        events.set(`${event.summaryType}:${event.summaryId}`, event);
      }
      return Promise.resolve();
    },
    loadPending: () => Promise.resolve([]),
    markProcessed: () => Promise.resolve(),
    markFailed: () => Promise.resolve(),
    pruneProcessed: () => Promise.resolve(),
  };
  return { pushStore, events };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface AppOptions {
  store?: ReturnType<typeof makeStore>;
  pushStore?: ReturnType<typeof makePushStore>;
  oauthClient?: GarminOAuthClient | null;
  processEvents?: typeof processGarminPushEvents;
  webhookToken?: string | null;
  deleteGarminData?: (userId: number) => Promise<void>;
}

function makeApp(options: AppOptions = {}) {
  const store = options.store ?? makeStore();
  const pushStore = options.pushStore ?? makePushStore();
  const processEvents = options.processEvents ?? mock(() => Promise.resolve(0));
  const app = createApp({
    authProvider: { verify: (token) => Promise.resolve({ sub: token }) },
    userStore: users,
    garminStore: store.store,
    garminPushStore: pushStore.pushStore,
    garminOAuthClient:
      options.oauthClient === undefined ? null : options.oauthClient,
    garminWebhookToken:
      options.webhookToken === undefined
        ? "test-webhook-token"
        : options.webhookToken,
    processGarminPushEvents: processEvents,
    deleteGarminData: options.deleteGarminData,
    now: () => new Date("2026-12-26T12:00:00Z"),
  });
  return { app, store, pushStore, processEvents };
}

function request(path: string, subject: string, init?: RequestInit): Request {
  const headers = new Headers(init?.headers);
  headers.set("authorization", `Bearer ${subject}`);
  return apiRequest(`http://localhost/api${path}`, { ...init, headers });
}

function oauthStub(
  options: {
    garminUserId?: string;
    revokeStatus?: number;
    onRequest?: (url: string, init?: RequestInit) => void;
  } = {},
): GarminOAuthClient {
  return new OAuthClient(
    {
      clientId: "client-id",
      clientSecret: "client-secret",
      redirectUri: "https://killingit.hovland.co/oauth2",
    },
    {
      endpoints: {
        authorizeUrl: "https://garmin.test/oauth2Confirm",
        tokenUrl: "https://garmin.test/token",
        apiBaseUrl: "https://garmin.test/api",
      },
      fetchFn: (input, init) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        options.onRequest?.(url, init);
        if (url === "https://garmin.test/token") {
          return Promise.resolve(
            json({
              access_token: "garmin-access",
              refresh_token: "garmin-refresh",
              expires_in: 86400,
              refresh_token_expires_in: 7775998,
            }),
          );
        }
        if (url === "https://garmin.test/api/user/id") {
          return Promise.resolve(
            json({ userId: options.garminUserId ?? "garmin-user-1" }),
          );
        }
        if (url === "https://garmin.test/api/user/registration") {
          return Promise.resolve(
            new Response(null, { status: options.revokeStatus ?? 204 }),
          );
        }
        return Promise.reject(new Error(`Unexpected Garmin request: ${url}`));
      },
      now: () => new Date("2026-12-26T12:00:00Z"),
    },
  );
}

async function startConnection(
  app: ReturnType<typeof makeApp>["app"],
  subject = "athlete-1",
): Promise<{ state: string; authorizationUrl: URL }> {
  const res = await app.fetch(
    request("/garmin/connect", subject, { method: "POST" }),
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { authorizationUrl: string };
  const url = new URL(body.authorizationUrl);
  const state = url.searchParams.get("state");
  if (state === null) {
    throw new Error("connect response has no state");
  }
  return { state, authorizationUrl: url };
}

describe("Garmin OAuth routes", () => {
  it("reports availability and connection status per account", async () => {
    const { app, store } = makeApp({ oauthClient: oauthStub() });
    const disconnected = await app.fetch(
      request("/garmin/status", "athlete-1"),
    );
    expect(await disconnected.json()).toEqual({
      connected: false,
      available: true,
    });

    await app.fetch(request("/garmin/status", "athlete-1"));
    store.connections.set(1, {
      userId: 1,
      garminUserId: "garmin-user-1",
      accessTokenEncrypted: "a",
      refreshTokenEncrypted: "r",
      accessTokenExpiresAt: new Date("2027-01-01T00:00:00Z"),
      refreshTokenExpiresAt: null,
      connectedAt: new Date(),
      updatedAt: new Date(),
    });
    const connected = await app.fetch(request("/garmin/status", "athlete-2"));
    expect(await connected.json()).toEqual({
      connected: false,
      available: true,
    });
    const own = await app.fetch(request("/garmin/status", "athlete-1"));
    expect(await own.json()).toEqual({ connected: true, available: true });
  });

  it("reports Garmin unavailable when no OAuth app is configured", async () => {
    const { app } = makeApp({ oauthClient: null });
    const res = await app.fetch(request("/garmin/status", "athlete-1"));
    expect(await res.json()).toEqual({ connected: false, available: false });
    const connect = await app.fetch(
      request("/garmin/connect", "athlete-1", { method: "POST" }),
    );
    expect(connect.status).toBe(503);
  });

  it("starts PKCE OAuth and stores only the state hash", async () => {
    const { app, store } = makeApp({ oauthClient: oauthStub() });
    const { state, authorizationUrl } = await startConnection(app);

    expect(authorizationUrl.origin + authorizationUrl.pathname).toBe(
      "https://garmin.test/oauth2Confirm",
    );
    expect(authorizationUrl.searchParams.get("response_type")).toBe("code");
    expect(authorizationUrl.searchParams.get("client_id")).toBe("client-id");
    expect(authorizationUrl.searchParams.get("code_challenge_method")).toBe(
      "S256",
    );
    expect(authorizationUrl.searchParams.get("redirect_uri")).toBe(
      "https://killingit.hovland.co/oauth2",
    );
    expect(authorizationUrl.searchParams.get("code_challenge")).toHaveLength(
      43,
    );
    expect(store.states.has(state)).toBe(false);
    expect(store.states.has(await hashOAuthState(state))).toBe(true);
  });

  it("exchanges the callback code, stores encrypted tokens, and binds them to the account", async () => {
    let tokenBody = "";
    const oauth = oauthStub({
      onRequest: (url, init) => {
        if (
          url === "https://garmin.test/token" &&
          typeof init?.body === "string"
        ) {
          tokenBody = init.body;
        }
      },
    });
    const { app, store } = makeApp({ oauthClient: oauth });
    const { state, authorizationUrl } = await startConnection(app);
    const challenge = authorizationUrl.searchParams.get("code_challenge");

    const res = await app.fetch(
      request("/garmin/callback", "athlete-1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: "auth-code", state }),
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ connected: true, available: true });
    expect(tokenBody).toContain("grant_type=authorization_code");
    expect(tokenBody).toContain("code=auth-code");
    const verifier = new URLSearchParams(tokenBody).get("code_verifier");
    expect(verifier).not.toBeNull();
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(verifier ?? ""),
    );
    const expected = Buffer.from(new Uint8Array(digest))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    expect(expected).toBe(challenge ?? "");

    const saved = store.connections.get(1);
    expect(saved?.garminUserId).toBe("garmin-user-1");
    if (saved === undefined) {
      throw new Error("expected a stored connection");
    }
    const keys = await credentialsKeyFromEnv("GARMIN_CREDENTIALS_KEY");
    expect(await decrypt(saved.accessTokenEncrypted, keys, 1)).toBe(
      "garmin-access",
    );
    expect(await decrypt(saved.refreshTokenEncrypted, keys, 1)).toBe(
      "garmin-refresh",
    );
    await expect(
      decrypt(saved.accessTokenEncrypted, keys, 2),
    ).rejects.toThrow();
  });

  it("rejects a reused or foreign OAuth state", async () => {
    const { app } = makeApp({ oauthClient: oauthStub() });
    const { state } = await startConnection(app, "athlete-1");
    const callback = (subject: string) =>
      request("/garmin/callback", subject, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: "auth-code", state }),
      });

    const foreign = await app.fetch(callback("athlete-2"));
    expect(foreign.status).toBe(400);
    const ok = await app.fetch(callback("athlete-1"));
    expect(ok.status).toBe(200);
    const reused = await app.fetch(callback("athlete-1"));
    expect(reused.status).toBe(400);
    expect(await reused.json()).toEqual({
      error: {
        code: "bad_request",
        message: "The Garmin connection request expired. Try connecting again.",
      },
    });
  });

  it("refuses to connect a Garmin account already owned by another account", async () => {
    const { app, store } = makeApp({ oauthClient: oauthStub() });
    store.connections.set(2, {
      userId: 2,
      garminUserId: "garmin-user-1",
      accessTokenEncrypted: "a",
      refreshTokenEncrypted: "r",
      accessTokenExpiresAt: new Date("2027-01-01T00:00:00Z"),
      refreshTokenExpiresAt: null,
      connectedAt: new Date(),
      updatedAt: new Date(),
    });
    const { state } = await startConnection(app, "athlete-1");
    const res = await app.fetch(
      request("/garmin/callback", "athlete-1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: "auth-code", state }),
      }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: {
        code: "conflict",
        message: "This Garmin account is already connected to another account.",
      },
    });
  });

  it("revokes Garmin access and deletes the local connection on disconnect", async () => {
    let deletedUrl = "";
    let deletedAuth = "";
    const oauth = oauthStub({
      onRequest: (url, init) => {
        if (url.endsWith("/user/registration")) {
          deletedUrl = url;
          deletedAuth = new Headers(init?.headers).get("authorization") ?? "";
        }
      },
    });
    const { app, store, pushStore } = makeApp({ oauthClient: oauth });
    const { state } = await startConnection(app);
    await app.fetch(
      request("/garmin/callback", "athlete-1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: "auth-code", state }),
      }),
    );
    pushStore.events.set("activities:sum-1", {
      summaryType: "activities",
      garminUserId: "garmin-user-1",
      summaryId: "sum-1",
      payload: {},
    });

    const res = await app.fetch(
      request("/garmin/connection", "athlete-1", { method: "DELETE" }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ connected: false, available: true });
    expect(deletedUrl).toBe("https://garmin.test/api/user/registration");
    expect(deletedAuth).toBe("Bearer garmin-access");
    expect(store.connections.has(1)).toBe(false);
  });

  it("deletes the local connection even when Garmin revocation fails", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {});
    try {
      const oauth = oauthStub({ revokeStatus: 500 });
      const { app, store } = makeApp({ oauthClient: oauth });
      const { state } = await startConnection(app);
      await app.fetch(
        request("/garmin/callback", "athlete-1", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: "auth-code", state }),
        }),
      );
      const res = await app.fetch(
        request("/garmin/connection", "athlete-1", { method: "DELETE" }),
      );
      expect(res.status).toBe(200);
      expect(store.connections.has(1)).toBe(false);
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });

  it("deletes Garmin-sourced data for the signed-in account on request", async () => {
    const deletedUsers: number[] = [];
    const { app } = makeApp({
      deleteGarminData: (userId) => {
        deletedUsers.push(userId);
        return Promise.resolve();
      },
    });

    const res = await app.fetch(
      request("/garmin/data", "athlete-1", { method: "DELETE" }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
    expect(deletedUsers).toEqual([1]);
  });
});

describe("Garmin push webhook", () => {
  const notification = {
    activities: [
      {
        userId: "garmin-user-1",
        summaryId: "summary-1",
        activityId: 12345,
        activityType: "RUNNING",
        startTimeInSeconds: 1798000000,
        durationInSeconds: 1800,
        distanceInMeters: 5000,
      },
    ],
  };

  function postWebhook(token: string, body: unknown): Request {
    return apiRequest(`http://localhost/api/garmin/webhook/${token}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("rejects a wrong or missing webhook token", async () => {
    const { app, pushStore } = makeApp();
    const wrong = await app.fetch(postWebhook("wrong", notification));
    expect(wrong.status).toBe(404);
    expect(pushStore.events.size).toBe(0);

    const unconfigured = makeApp({ webhookToken: null });
    const missing = await unconfigured.app.fetch(
      postWebhook("test-webhook-token", notification),
    );
    expect(missing.status).toBe(404);
  });

  it("stores the payload, acknowledges before processing, and attaches the account", async () => {
    let finish: () => void = () => {};
    const processEvents = mock(
      () =>
        new Promise<number>((resolve) => {
          finish = () => resolve(0);
        }),
    );
    const { app, store, pushStore } = makeApp({
      processEvents: processEvents as unknown as typeof processGarminPushEvents,
    });
    store.connections.set(1, {
      userId: 1,
      garminUserId: "garmin-user-1",
      accessTokenEncrypted: "a",
      refreshTokenEncrypted: "r",
      accessTokenExpiresAt: new Date("2027-01-01T00:00:00Z"),
      refreshTokenExpiresAt: null,
      connectedAt: new Date(),
      updatedAt: new Date(),
    });

    const res = await app.fetch(
      postWebhook("test-webhook-token", notification),
    );

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("OK");
    expect(processEvents).toHaveBeenCalledTimes(1);
    expect(pushStore.events.get("activities:summary-1")).toMatchObject({
      summaryType: "activities",
      garminUserId: "garmin-user-1",
      summaryId: "summary-1",
      userId: 1,
    });
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("rejects malformed bodies and ignores unsupported summary types", async () => {
    const { app, pushStore } = makeApp();
    const malformed = await app.fetch(
      postWebhook("test-webhook-token", { activities: "not-a-list" }),
    );
    expect(malformed.status).toBe(400);

    const ignored = await app.fetch(
      postWebhook("test-webhook-token", {
        epochs: [{ userId: "garmin-user-1", summaryId: "epoch-1" }],
      }),
    );
    expect(ignored.status).toBe(200);
    expect(pushStore.events.size).toBe(0);
  });

  it("rejects a mismatched Garmin client id header", async () => {
    process.env.GARMIN_OAUTH_CLIENT_ID = "expected-client";
    try {
      const { app } = makeApp();
      const req = postWebhook("test-webhook-token", notification);
      req.headers.set("garmin-client-id", "other-client");
      const res = await app.fetch(req);
      expect(res.status).toBe(403);
    } finally {
      if (ORIGINAL_CLIENT_ID === undefined) {
        delete process.env.GARMIN_OAUTH_CLIENT_ID;
      } else {
        process.env.GARMIN_OAUTH_CLIENT_ID = ORIGINAL_CLIENT_ID;
      }
    }
  });

  it("accepts deregistration notifications and stores them", async () => {
    const { app, pushStore } = makeApp();
    const res = await app.fetch(
      postWebhook("test-webhook-token", {
        deregistrations: [{ userId: "garmin-user-1" }],
      }),
    );
    expect(res.status).toBe(200);
    const stored = [...pushStore.events.values()];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.summaryType).toBe("deregistrations");
    expect(stored[0]?.garminUserId).toBe("garmin-user-1");
  });
});

describe("Garmin PKCE helpers", () => {
  it("generates a valid verifier and S256 challenge", async () => {
    const first = await generatePkcePair();
    const second = await generatePkcePair();
    expect(first.codeVerifier).toHaveLength(43);
    expect(first.codeChallenge).toHaveLength(43);
    expect(first.codeVerifier).not.toBe(second.codeVerifier);
  });
});
