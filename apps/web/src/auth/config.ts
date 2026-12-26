import type { Auth0ProviderWithConfigOptions } from "@auth0/auth0-react";
import { publicPageForPath } from "../navigation";

export interface Auth0Config {
  domain?: string | undefined;
  clientId?: string | undefined;
  audience?: string | undefined;
  redirectUri: string;
  /** The path the provider initialises on; defaults to the browser's path. */
  pathname?: string;
}

/**
 * Build the `Auth0Provider` props from the build-time environment.
 *
 * Sessions are persisted in `localStorage` and renewed with rotating refresh
 * tokens rather than the SDK's default hidden-iframe flow. Browsers that block
 * third-party cookies (e.g. Brave) cannot complete the iframe request, so a
 * signed-in athlete would otherwise look signed out after every reload. The
 * Auth0 application must allow the `refresh_token` grant and the API resource
 * server must allow offline access, otherwise Auth0 issues no refresh token.
 *
 * The iframe stays as a fallback for sessions cached before refresh tokens
 * were issued (and for any other case where the cached token has none): it can
 * silently renew them, where the SDK would otherwise throw
 * "Missing Refresh Token".
 *
 * Returns `null` when Auth0 is not configured, so the app can render without a
 * provider (see `main.tsx`).
 */
export function auth0ProviderOptions(
  config: Auth0Config,
): Auth0ProviderWithConfigOptions | null {
  const {
    domain,
    clientId,
    audience,
    redirectUri,
    pathname = window.location.pathname,
  } = config;
  if (!domain || !clientId) {
    return null;
  }

  return {
    domain,
    clientId,
    cacheLocation: "localstorage",
    useRefreshTokens: true,
    useRefreshTokensFallback: true,
    // Garmin's OAuth callback also returns `code` and `state`, but those belong
    // to our API, not Auth0. Without this the SDK exchanges Garmin's code at
    // Auth0 and the athlete appears signed out instead of connecting Garmin.
    skipRedirectCallback: publicPageForPath(pathname) === "oauth2",
    authorizationParams: {
      redirect_uri: redirectUri,
      ...(audience ? { audience } : {}),
    },
  };
}
