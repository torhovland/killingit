import { timingSafeEqual } from "node:crypto";
import {
  garminCallbackRequestSchema,
  garminConnectResponseSchema,
  garminConnectionStatusSchema,
  type GarminConnectionStatus,
} from "@killingit/shared";
import { Hono } from "hono";
import { z } from "zod";
import { getUser } from "../auth/middleware.js";
import { decrypt, encrypt } from "../crypto/credentials.js";
import type { ResolvedAppDependencies } from "../dependencies.js";
import {
  garminOAuthConfigFromEnv,
  garminWebhookTokenFromEnv,
} from "../garmin/config.js";
import {
  encryptGarminTokens,
  garminCredentialsKeyFromEnv,
} from "../garmin/credentials.js";
import {
  GarminOAuthClient,
  generatePkcePair,
  hashOAuthState,
  randomUrlSafeString,
} from "../garmin/oauth.js";
import {
  dbGarminPushStore,
  parseGarminWebhookPayload,
  type GarminPushEventInput,
} from "../garmin/push/events.js";
import { processGarminPushEvents } from "../garmin/push/processor.js";
import { deleteGarminData } from "../garmin/data.js";
import { revokeGarminConnection } from "../garmin/revoke.js";
import { dbGarminStore } from "../garmin/store.js";
import { zValidator } from "../http/validation.js";
import {
  athleteFailureMessage,
  badRequest,
  conflict,
  forbidden,
  notFound,
  respondUpstreamError,
  serviceUnavailable,
} from "../http/errors.js";

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

const webhookParamSchema = z.object({
  token: z.string().min(1).max(200),
});

/**
 * Garmin integration routes. The connect/callback/status/disconnect paths sit
 * behind the API's default authentication; the push webhook is public but
 * requires the unguessable token configured in Garmin's endpoint URLs.
 */
export function createGarminRoute(deps: ResolvedAppDependencies): Hono {
  const store = deps.garminStore ?? dbGarminStore;
  const removeGarminData = deps.deleteGarminData ?? deleteGarminData;
  const pushStore = deps.garminPushStore ?? dbGarminPushStore;
  const loadKeys = deps.garminCredentialsKey ?? garminCredentialsKeyFromEnv;
  const now = deps.now ?? (() => new Date());
  const oauthFor = () => resolveOAuthClient(deps);

  return new Hono()
    .get("/status", async (c) => {
      const user = getUser(c);
      const connection = await store.loadConnection(user.id);
      return c.json(statusResponse(connection !== null, oauthFor() !== null));
    })
    .post("/connect", async (c) => {
      const user = getUser(c);
      const oauth = oauthFor();
      if (oauth === null) {
        return serviceUnavailable(
          c,
          "Garmin is not available in this environment.",
        );
      }
      let keys;
      try {
        keys = await loadKeys();
      } catch (err) {
        return serviceUnavailable(
          c,
          athleteFailureMessage(err, {
            fallback: "Garmin is not available right now. Try again later.",
            logLabel: "[garmin] credentials key failure",
          }),
        );
      }
      const { codeVerifier, codeChallenge } = await generatePkcePair();
      const state = randomUrlSafeString(32);
      const stateHash = await hashOAuthState(state);
      await store.saveOAuthState({
        stateHash,
        userId: user.id,
        codeVerifierEncrypted: await encrypt(codeVerifier, keys, user.id),
        expiresAt: new Date(now().getTime() + OAUTH_STATE_TTL_MS),
      });
      return c.json(
        garminConnectResponseSchema.parse({
          authorizationUrl: oauth.authorizationUrl(state, codeChallenge),
        }),
      );
    })
    .post(
      "/callback",
      zValidator("json", garminCallbackRequestSchema),
      async (c) => {
        const user = getUser(c);
        const { code, state } = c.req.valid("json");
        const oauth = oauthFor();
        if (oauth === null) {
          return serviceUnavailable(
            c,
            "Garmin is not available in this environment.",
          );
        }
        const stateHash = await hashOAuthState(state);
        const encryptedVerifier = await store.consumeOAuthState(
          stateHash,
          user.id,
        );
        if (encryptedVerifier === null) {
          return badRequest(
            c,
            "The Garmin connection request expired. Try connecting again.",
          );
        }
        let keys;
        try {
          keys = await loadKeys();
        } catch (err) {
          return serviceUnavailable(
            c,
            athleteFailureMessage(err, {
              fallback: "Garmin is not available right now. Try again later.",
              logLabel: "[garmin] credentials key failure",
            }),
          );
        }
        try {
          const verifier = await decrypt(encryptedVerifier, keys, user.id);
          const tokens = await oauth.exchangeAuthorizationCode(code, verifier);
          const garminUserId = await oauth.getUserId(tokens.accessToken);
          const existing =
            await store.loadConnectionByGarminUserId(garminUserId);
          if (existing !== null && existing.userId !== user.id) {
            return conflict(
              c,
              "This Garmin account is already connected to another account.",
            );
          }
          const encrypted = await encryptGarminTokens(
            user.id,
            garminUserId,
            tokens,
            keys,
          );
          await store.saveConnection(user.id, encrypted);
          schedulePushProcessing(deps, store, pushStore);
          return c.json(statusResponse(true, true));
        } catch (err) {
          return respondUpstreamError(
            c,
            err,
            "[garmin] oauth connection failure",
          );
        }
      },
    )
    .delete("/connection", async (c) => {
      const user = getUser(c);
      const connection = await store.loadConnection(user.id);
      if (connection !== null) {
        await revokeGarminConnection(user.id, {
          store,
          oauth: oauthFor(),
          loadKeys,
          now,
        });
        await store.deleteConnection(user.id);
      }
      await store.deleteOAuthStatesForUser(user.id);
      return c.json(statusResponse(false, oauthFor() !== null));
    })
    .delete("/data", async (c) => {
      const user = getUser(c);
      await removeGarminData(user.id);
      return c.json({ deleted: true });
    })
    .post(
      "/webhook/:token",
      zValidator("param", webhookParamSchema),
      async (c) => {
        const expectedToken = resolveWebhookToken(deps);
        if (
          expectedToken === null ||
          !constantTimeEqual(c.req.valid("param").token, expectedToken)
        ) {
          return notFound(c, "Not found");
        }
        const clientIdHeader = c.req.header("garmin-client-id");
        const expectedClientId = process.env.GARMIN_OAUTH_CLIENT_ID?.trim();
        if (
          expectedClientId !== undefined &&
          expectedClientId !== "" &&
          clientIdHeader !== undefined &&
          clientIdHeader !== expectedClientId
        ) {
          return forbidden(c);
        }
        let body: unknown;
        try {
          body = await c.req.json();
        } catch {
          return badRequest(c, "The Garmin push body is not valid JSON");
        }
        let events: GarminPushEventInput[];
        try {
          events = parseGarminWebhookPayload(body);
        } catch {
          return badRequest(c, "The Garmin push body is not valid");
        }
        if (events.length === 0) {
          return c.text("OK");
        }
        const withUsers = await attachUserIds(events, store);
        try {
          await pushStore.enqueue(withUsers);
        } catch (err) {
          console.error("[garmin] could not store push events:", err);
          return serviceUnavailable(c);
        }
        schedulePushProcessing(deps, store, pushStore);
        return c.text("OK");
      },
    );
}

function resolveOAuthClient(
  deps: ResolvedAppDependencies,
): GarminOAuthClient | null {
  if (deps.garminOAuthClient !== undefined) {
    return deps.garminOAuthClient;
  }
  const config = garminOAuthConfigFromEnv();
  return config === null ? null : new GarminOAuthClient(config);
}

function resolveWebhookToken(deps: ResolvedAppDependencies): string | null {
  return deps.garminWebhookToken !== undefined
    ? deps.garminWebhookToken
    : garminWebhookTokenFromEnv();
}

function statusResponse(
  connected: boolean,
  available: boolean,
): GarminConnectionStatus {
  return garminConnectionStatusSchema.parse({ connected, available });
}

async function attachUserIds(
  events: readonly GarminPushEventInput[],
  store: typeof dbGarminStore,
): Promise<GarminPushEventInput[]> {
  const garminUserIds = [...new Set(events.map((event) => event.garminUserId))];
  const connections = await Promise.all(
    garminUserIds.map((garminUserId) =>
      store.loadConnectionByGarminUserId(garminUserId),
    ),
  );
  const userIdByGarminId = new Map(
    connections.flatMap((connection) =>
      connection === null
        ? []
        : [[connection.garminUserId, connection.userId] as const],
    ),
  );
  return events.map((event) => ({
    ...event,
    userId: userIdByGarminId.get(event.garminUserId) ?? null,
  }));
}

function schedulePushProcessing(
  deps: ResolvedAppDependencies,
  store: typeof dbGarminStore,
  pushStore: typeof dbGarminPushStore,
): void {
  const runner = deps.processGarminPushEvents ?? processGarminPushEvents;
  void Promise.resolve(runner({ deps: { store, pushStore } })).catch(
    (err: unknown) => {
      console.error("[garmin] push processing failed to start:", err);
    },
  );
}

function constantTimeEqual(provided: string, expected: string): boolean {
  const left = Buffer.from(provided, "utf8");
  const right = Buffer.from(expected, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}
