import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { Auth0Provider } from "../auth/auth0.js";
import { credentialsKeyFromEnv, encrypt } from "../crypto/credentials.js";
import type { GarminOAuthClient } from "../garmin/oauth.js";
import type { GarminStore, StoredGarminConnection } from "../garmin/store.js";
import { createApp } from "../index.js";
import type { UserStore } from "../users/store.js";
import { apiRequest } from "../testFixtures/request.js";

const ISSUER = "https://dev-5qhhcjppmcpsomq0.us.auth0.com/";
const AUDIENCE = "https://api.killingit.hovland.co";

// The provider is injected with a fetch stub that serves the public key as a
// JWKS, so the test never touches the network. The user store is faked so the
// authenticated path stays database-free in CI.
let validToken: string;
let app: ReturnType<typeof createApp>;
let signedInSub = "";
const deleted = { sub: null as string | null };
const garmin = { connection: null as StoredGarminConnection | null };
const revocation = {
  calls: [] as string[],
  outcome: "revoke" as "revoke" | "fail",
};
let exportedUserId: number | null = null;

const garminStore: GarminStore = {
  saveConnection: () => Promise.resolve(),
  loadConnection: () => Promise.resolve(garmin.connection),
  loadConnectionByGarminUserId: () => Promise.resolve(null),
  deleteConnection: () => Promise.resolve(),
  deleteConnectionByGarminUserId: () => Promise.resolve(false),
  deletePushEventsForUser: () => Promise.resolve(),
  saveOAuthState: () => Promise.resolve(),
  consumeOAuthState: () => Promise.resolve(null),
  deleteOAuthStatesForUser: () => Promise.resolve(),
};

const revokingOAuth = {
  deleteRegistration: (accessToken: string) => {
    revocation.calls.push(accessToken);
    return revocation.outcome === "revoke"
      ? Promise.resolve()
      : Promise.reject(new Error("Garmin unavailable"));
  },
} as unknown as GarminOAuthClient;

const userStore: UserStore = {
  ensureUser: (sub) =>
    Promise.resolve({
      id: 1,
      sub,
      role: "admin",
      timezone: null,
      location: null,
      dietAdvice: false,
      createdAt: new Date(0),
    }),
  getById: (id) =>
    Promise.resolve({
      id,
      sub: signedInSub || "auth0|athlete-123",
      role: "admin",
      timezone: null,
      location: null,
      dietAdvice: false,
      createdAt: new Date(0),
    }),
  updateSettings: (sub, settings) =>
    Promise.resolve({
      id: 1,
      sub,
      role: "admin",
      timezone: settings.timezone !== undefined ? settings.timezone : null,
      location: settings.location !== undefined ? settings.location : null,
      dietAdvice:
        settings.dietAdvice !== undefined ? settings.dietAdvice : false,
      createdAt: new Date(0),
    }),
  deleteUser: (sub) => {
    deleted.sub = sub;
    return Promise.resolve();
  },
};

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);

  const provider = new Auth0Provider(
    { issuer: ISSUER, audience: AUDIENCE },
    () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            keys: [{ ...jwk, alg: "RS256", use: "sig", kid: "test-1" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
  );

  process.env.TEST_GARMIN_KEY = "garmin-account-deletion-key";
  app = createApp({
    authProvider: provider,
    userStore,
    garminStore,
    garminOAuthClient: revokingOAuth,
    garminCredentialsKey: () => credentialsKeyFromEnv("TEST_GARMIN_KEY"),
    exportAccountData: (userId) => {
      exportedUserId = userId;
      return Promise.resolve({ format: "test-export", userId });
    },
  });

  signedInSub = "auth0|athlete-123";
  validToken = await new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "test-1" })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setSubject(signedInSub)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(privateKey);
});

describe("GET /api/me", () => {
  it("returns 401 without an Authorization header", async () => {
    const res = await app.fetch(apiRequest("http://localhost/api/me"));
    expect(res.status).toBe(401);
  });

  it("returns 401 with a malformed bearer token", async () => {
    const res = await app.fetch(
      apiRequest("http://localhost/api/me", {
        headers: { authorization: "Bearer not-a-jwt" },
      }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 401 with a token signed by an unknown key", async () => {
    const other = await generateKeyPair("RS256");
    const bad = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "test-1" })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject("auth0|intruder")
      .setExpirationTime("1h")
      .sign(other.privateKey);

    const res = await app.fetch(
      apiRequest("http://localhost/api/me", {
        headers: { authorization: `Bearer ${bad}` },
      }),
    );
    expect(res.status).toBe(401);
  });

  it("returns the identity sub and role with a valid token", async () => {
    const res = await app.fetch(
      apiRequest("http://localhost/api/me", {
        headers: { authorization: `Bearer ${validToken}` },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      sub: string;
      role: string;
      timezone: string | null;
    };
    expect(body.sub).toBe(signedInSub);
    expect(body.role).toBe("admin");
    expect(body.timezone).toBeNull();
  });

  it("exports the signed-in account's data as a downloadable JSON file", async () => {
    const res = await app.fetch(
      apiRequest("http://localhost/api/me/export", {
        headers: { authorization: `Bearer ${validToken}` },
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(
      /^attachment; filename="killing-it-export-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(exportedUserId).toBe(1);
    expect(await res.json()).toEqual({ format: "test-export", userId: 1 });
  });

  it("saves the athlete's time zone", async () => {
    const res = await app.fetch(
      apiRequest("http://localhost/api/me", {
        method: "PATCH",
        headers: {
          authorization: `Bearer ${validToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ timezone: "Europe/Oslo" }),
      }),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { timezone: string | null };
    expect(body.timezone).toBe("Europe/Oslo");
  });

  it("rejects an unknown time zone", async () => {
    const res = await app.fetch(
      apiRequest("http://localhost/api/me", {
        method: "PATCH",
        headers: {
          authorization: `Bearer ${validToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ timezone: "Mars/Olympus_Mons" }),
      }),
    );

    expect(res.status).toBe(400);
  });

  it("saves and clears the athlete's location", async () => {
    const saved = await app.fetch(
      apiRequest("http://localhost/api/me", {
        method: "PATCH",
        headers: {
          authorization: `Bearer ${validToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          location: {
            latitude: 59.91,
            longitude: 10.75,
            name: "Oslo, Norway",
          },
        }),
      }),
    );
    expect(saved.status).toBe(200);
    const body = (await saved.json()) as {
      location: { latitude: number; longitude: number; name: string } | null;
    };
    expect(body.location).toEqual({
      latitude: 59.91,
      longitude: 10.75,
      name: "Oslo, Norway",
    });

    const cleared = await app.fetch(
      apiRequest("http://localhost/api/me", {
        method: "PATCH",
        headers: {
          authorization: `Bearer ${validToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ location: null }),
      }),
    );
    expect(cleared.status).toBe(200);
    const clearedBody = (await cleared.json()) as {
      location: unknown;
    };
    expect(clearedBody.location).toBeNull();
  });

  it("saves the diet advice opt-in", async () => {
    const res = await app.fetch(
      apiRequest("http://localhost/api/me", {
        method: "PATCH",
        headers: {
          authorization: `Bearer ${validToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ dietAdvice: true }),
      }),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { dietAdvice: boolean };
    expect(body.dietAdvice).toBe(true);
  });

  it("rejects out-of-range coordinates and an empty patch", async () => {
    for (const body of [
      { location: { latitude: 91, longitude: 10 } },
      { location: { latitude: 10, longitude: 181 } },
      {},
    ]) {
      const response = await app.fetch(
        apiRequest("http://localhost/api/me", {
          method: "PATCH",
          headers: {
            authorization: `Bearer ${validToken}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        }),
      );
      expect(response.status).toBe(400);
    }
  });
});

describe("DELETE /api/me", () => {
  it("returns 401 without an Authorization header", async () => {
    const res = await app.fetch(
      apiRequest("http://localhost/api/me", { method: "DELETE" }),
    );
    expect(res.status).toBe(401);
  });

  async function connectedGarmin(): Promise<void> {
    const keys = await credentialsKeyFromEnv("TEST_GARMIN_KEY");
    garmin.connection = {
      userId: 1,
      garminUserId: "garmin-delete-user",
      accessTokenEncrypted: await encrypt("garmin-access", keys, 1),
      refreshTokenEncrypted: await encrypt("garmin-refresh", keys, 1),
      accessTokenExpiresAt: new Date("2099-01-01T00:00:00Z"),
      refreshTokenExpiresAt: null,
      connectedAt: new Date(0),
      updatedAt: new Date(0),
    };
  }

  it("revokes the Garmin connection before deleting the account", async () => {
    await connectedGarmin();
    revocation.calls.length = 0;
    revocation.outcome = "revoke";
    deleted.sub = "pending";

    const res = await app.fetch(
      apiRequest("http://localhost/api/me", {
        method: "DELETE",
        headers: { authorization: `Bearer ${validToken}` },
      }),
    );

    expect(res.status).toBe(200);
    expect(revocation.calls).toEqual(["garmin-access"]);
    expect(deleted.sub).toBe(signedInSub);
    garmin.connection = null;
  });

  it("still deletes local data when Garmin revocation fails", async () => {
    await connectedGarmin();
    revocation.calls.length = 0;
    revocation.outcome = "fail";
    deleted.sub = "pending";
    const log = spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await app.fetch(
        apiRequest("http://localhost/api/me", {
          method: "DELETE",
          headers: { authorization: `Bearer ${validToken}` },
        }),
      );
      expect(res.status).toBe(200);
      expect(revocation.calls).toEqual(["garmin-access"]);
      expect(deleted.sub).toBe(signedInSub);
      expect(log).toHaveBeenCalled();
    } finally {
      log.mockRestore();
      garmin.connection = null;
    }
  });

  it("deletes the signed-in account", async () => {
    const res = await app.fetch(
      apiRequest("http://localhost/api/me", {
        method: "DELETE",
        headers: { authorization: `Bearer ${validToken}` },
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
    expect(deleted.sub).toBe(signedInSub);
  });
});
