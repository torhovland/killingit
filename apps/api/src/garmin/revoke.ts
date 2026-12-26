import type { CredentialKeys } from "../crypto/credentials.js";
import {
  ensureGarminAccessToken,
  garminCredentialsKeyFromEnv,
} from "./credentials.js";
import type { GarminOAuthClient } from "./oauth.js";
import type { GarminStore } from "./store.js";

export interface GarminRevocationDeps {
  store: GarminStore;
  /** Null when the Garmin OAuth app is not configured in this environment. */
  oauth: GarminOAuthClient | null;
  loadKeys?: (() => Promise<CredentialKeys>) | undefined;
  now?: (() => Date) | undefined;
}

/**
 * Best-effort revocation of an account's Garmin registration. Local deletion
 * always continues: a failed or unavailable revocation is logged and reported
 * so callers can decide what to tell the athlete, but it never leaves the
 * account undeletable.
 */
export async function revokeGarminConnection(
  userId: number,
  deps: GarminRevocationDeps,
): Promise<{ revoked: boolean; failed: boolean }> {
  const connection = await deps.store.loadConnection(userId);
  if (connection === null) {
    return { revoked: false, failed: false };
  }
  if (deps.oauth === null) {
    return { revoked: false, failed: false };
  }
  try {
    const { accessToken } = await ensureGarminAccessToken(connection, {
      oauth: deps.oauth,
      store: deps.store,
      loadKeys: deps.loadKeys ?? garminCredentialsKeyFromEnv,
      now: deps.now,
    });
    await deps.oauth.deleteRegistration(accessToken);
    return { revoked: true, failed: false };
  } catch (err) {
    console.error("[garmin] token revocation failed:", err);
    return { revoked: false, failed: true };
  }
}
