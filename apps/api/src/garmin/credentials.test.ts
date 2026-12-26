import { describe, expect, it, mock } from "bun:test";
import { credentialsKeyFromEnv, decrypt } from "../crypto/credentials.js";
import {
  ensureGarminAccessToken,
  encryptGarminTokens,
  garminCredentialsKeyFromEnv,
} from "./credentials.js";
import { GarminOAuthClient } from "./oauth.js";
import type { GarminStore, StoredGarminConnection } from "./store.js";

describe("garminCredentialsKeyFromEnv", () => {
  const original = process.env.GARMIN_CREDENTIALS_KEY;

  it("throws a descriptive error when the key is missing", () => {
    delete process.env.GARMIN_CREDENTIALS_KEY;
    expect(() => garminCredentialsKeyFromEnv()).toThrow(
      /GARMIN_CREDENTIALS_KEY/,
    );
  });

  it("derives a non-extractable key from the env value", async () => {
    process.env.GARMIN_CREDENTIALS_KEY = "env-passphrase";
    const keys = await garminCredentialsKeyFromEnv();
    expect(keys.current.extractable).toBe(false);
  });

  it("restores prior environment", () => {
    if (original === undefined) {
      delete process.env.GARMIN_CREDENTIALS_KEY;
    } else {
      process.env.GARMIN_CREDENTIALS_KEY = original;
    }
  });
});

describe("Garmin OAuth token storage", () => {
  it("encrypts tokens bound to the account and refreshes an expiring token", async () => {
    process.env.GARMIN_CREDENTIALS_KEY = "token-test-key";
    const keys = await credentialsKeyFromEnv("GARMIN_CREDENTIALS_KEY");
    const now = new Date("2026-12-26T12:00:00Z");
    const encrypted = await encryptGarminTokens(
      7,
      "garmin-user-1",
      {
        accessToken: "old-access",
        refreshToken: "old-refresh",
        accessTokenExpiresAt: new Date("2026-12-26T12:05:00Z"),
        refreshTokenExpiresAt: new Date("2027-03-26T12:00:00Z"),
      },
      keys,
    );
    expect(await decrypt(encrypted.accessTokenEncrypted, keys, 7)).toBe(
      "old-access",
    );
    await expect(
      decrypt(encrypted.accessTokenEncrypted, keys, 8),
    ).rejects.toThrow();

    const connection: StoredGarminConnection = {
      ...encrypted,
      userId: 7,
      connectedAt: now,
      updatedAt: now,
    };
    const saved: StoredGarminConnection[] = [];
    const store = {
      saveConnection: (_userId: number, next: typeof encrypted) => {
        saved.push({ ...connection, ...next });
        return Promise.resolve();
      },
    } as unknown as GarminStore;
    const refreshCalls: string[] = [];
    const oauth = new GarminOAuthClient(
      {
        clientId: "client-id",
        clientSecret: "client-secret",
        redirectUri: "https://killingit.hovland.co/oauth2",
      },
      {
        fetchFn: (input, init) => {
          const url =
            typeof input === "string"
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (
            url !== "https://diauth.garmin.com/di-oauth2-service/oauth/token"
          ) {
            throw new Error(`Unexpected request: ${url}`);
          }
          if (typeof init?.body !== "string") {
            throw new Error("Expected a form body");
          }
          const body = new URLSearchParams(init.body);
          refreshCalls.push(body.get("grant_type") ?? "");
          return Promise.resolve(
            new Response(
              JSON.stringify({
                access_token: "new-access",
                refresh_token: "new-refresh",
                expires_in: 86400,
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          );
        },
        now: () => now,
      },
    );

    const refreshed = await ensureGarminAccessToken(connection, {
      oauth,
      store,
      loadKeys: () => Promise.resolve(keys),
      now: () => now,
    });

    expect(refreshCalls).toEqual(["refresh_token"]);
    expect(refreshed.accessToken).toBe("new-access");
    expect(saved).toHaveLength(1);
    expect(await decrypt(saved[0]?.refreshTokenEncrypted ?? "", keys, 7)).toBe(
      "new-refresh",
    );
  });

  it("does not refresh a token that is still comfortably valid", async () => {
    process.env.GARMIN_CREDENTIALS_KEY = "token-test-key";
    const keys = await credentialsKeyFromEnv("GARMIN_CREDENTIALS_KEY");
    const now = new Date("2026-12-26T12:00:00Z");
    const encrypted = await encryptGarminTokens(
      7,
      "garmin-user-1",
      {
        accessToken: "fresh-access",
        refreshToken: "refresh",
        accessTokenExpiresAt: new Date("2027-01-01T00:00:00Z"),
        refreshTokenExpiresAt: null,
      },
      keys,
    );
    const connection: StoredGarminConnection = {
      ...encrypted,
      userId: 7,
      connectedAt: now,
      updatedAt: now,
    };
    const refresh = mock(() => Promise.reject(new Error("must not refresh")));
    const oauth = { refreshTokens: refresh } as unknown as GarminOAuthClient;
    const result = await ensureGarminAccessToken(connection, {
      oauth,
      store: {} as GarminStore,
      loadKeys: () => Promise.resolve(keys),
      now: () => now,
    });
    expect(result.accessToken).toBe("fresh-access");
    expect(refresh).not.toHaveBeenCalled();
  });
});
