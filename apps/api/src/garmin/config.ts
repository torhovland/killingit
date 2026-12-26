/** Garmin's OAuth and partner-gateway endpoints (Connect Developer Program). */
export const GARMIN_OAUTH_ENDPOINTS = {
  authorizeUrl: "https://connect.garmin.com/oauth2Confirm",
  tokenUrl: "https://diauth.garmin.com/di-oauth2-service/oauth/token",
  apiBaseUrl: "https://apis.garmin.com/partner-gateway/rest",
} as const;

export interface GarminOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/**
 * The Garmin OAuth app configured for this environment, or null when this
 * deployment has none (the Test environment uses synthetic data instead).
 */
export function garminOAuthConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): GarminOAuthConfig | null {
  const clientId = env.GARMIN_OAUTH_CLIENT_ID?.trim();
  const clientSecret = env.GARMIN_OAUTH_CLIENT_SECRET?.trim();
  const redirectUri = env.GARMIN_OAUTH_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri) {
    return null;
  }
  return { clientId, clientSecret, redirectUri };
}

/** The unguessable path segment Garmin push URLs carry. */
export function garminWebhookTokenFromEnv(
  env: Record<string, string | undefined> = process.env,
): string | null {
  return env.GARMIN_WEBHOOK_TOKEN?.trim() || null;
}
