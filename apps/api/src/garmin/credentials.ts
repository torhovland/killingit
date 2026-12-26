import {
  credentialsKeyFromEnv,
  decrypt,
  encrypt,
  type CredentialKeys,
} from "../crypto/credentials.js";
import type { GarminOAuthClient, GarminTokens } from "./oauth.js";
import type {
  EncryptedGarminConnection,
  GarminStore,
  StoredGarminConnection,
} from "./store.js";

/** Tokens refreshed shortly before their access token expires. */
const ACCESS_TOKEN_REFRESH_MARGIN_MS = 10 * 60 * 1000;

/** Reads `GARMIN_CREDENTIALS_KEY` and derives the Garmin encryption keys. */
export function garminCredentialsKeyFromEnv(): Promise<CredentialKeys> {
  return credentialsKeyFromEnv("GARMIN_CREDENTIALS_KEY");
}

/** Encrypts one Garmin token set bound to the owning account. */
export async function encryptGarminTokens(
  userId: number,
  garminUserId: string,
  tokens: GarminTokens,
  keys: CredentialKeys,
): Promise<EncryptedGarminConnection> {
  const [accessTokenEncrypted, refreshTokenEncrypted] = await Promise.all([
    encrypt(tokens.accessToken, keys, userId),
    encrypt(tokens.refreshToken, keys, userId),
  ]);
  return {
    garminUserId,
    accessTokenEncrypted,
    refreshTokenEncrypted,
    accessTokenExpiresAt: tokens.accessTokenExpiresAt,
    refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
  };
}

/** Decrypts one stored access token and its refresh token. */
async function decryptGarminTokens(
  connection: StoredGarminConnection,
  keys: CredentialKeys,
): Promise<{ accessToken: string; refreshToken: string }> {
  const [accessToken, refreshToken] = await Promise.all([
    decrypt(connection.accessTokenEncrypted, keys, connection.userId),
    decrypt(connection.refreshTokenEncrypted, keys, connection.userId),
  ]);
  return { accessToken, refreshToken };
}

/**
 * Returns a usable access token for a connection, refreshing it with the
 * encrypted refresh token when it is near expiry. The rotated refresh token
 * Garmin returns is stored encrypted, so the old one is never left behind.
 */
export async function ensureGarminAccessToken(
  connection: StoredGarminConnection,
  options: {
    oauth: GarminOAuthClient;
    store: GarminStore;
    loadKeys?: (() => Promise<CredentialKeys>) | undefined;
    now?: (() => Date) | undefined;
  },
): Promise<{ accessToken: string; connection: StoredGarminConnection }> {
  const now = options.now ?? (() => new Date());
  const keys = await (options.loadKeys ?? garminCredentialsKeyFromEnv)();
  const tokens = await decryptGarminTokens(connection, keys);
  if (
    connection.accessTokenExpiresAt.getTime() >
    now().getTime() + ACCESS_TOKEN_REFRESH_MARGIN_MS
  ) {
    return { accessToken: tokens.accessToken, connection };
  }

  const refreshed = await options.oauth.refreshTokens(tokens.refreshToken);
  const encrypted = await encryptGarminTokens(
    connection.userId,
    connection.garminUserId,
    refreshed,
    keys,
  );
  await options.store.saveConnection(connection.userId, encrypted);
  return {
    accessToken: refreshed.accessToken,
    connection: {
      ...connection,
      ...encrypted,
      updatedAt: new Date(),
    },
  };
}
