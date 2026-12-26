# Spec: Auth0 integration (authentication + authorization)

- **Status:** Accepted (implemented)
- **Date:** 2026-10-17
- **Related:** ADR 0002 (Auth0 Free plan decision), ADR 0024 (default-on API
  authentication)

## Goal

Wire the app to Auth0 so an athlete can sign in (Google/Apple/Facebook for
now; Strava/Garmin when their upstream apps are registered) and so the API can
trust who is calling it. This is the prerequisite for every "my training /
my profile" feature that follows.

## Scope

### In scope

1. **Web (SPA)** — sign-in, sign-out, and attaching a bearer access token to
   API calls. Login requests the API audience + the read scopes our first
   features need.
2. **API** — verify the access token (RS256 JWT) on protected routes and expose
   the authenticated athlete identity (`sub`) to handlers.
3. **Provider-agnostic seam on the API** — the Auth0 logic is isolated behind a
   small interface so a later switch (e.g. Better Auth, or per-user keys) is an
   adapter swap, not a rewrite (ADR 0002 requirement).
4. **Config** — env vars for domain, audience, issuer (already sketched in
   `.env.example`).

### Out of scope (explicitly deferred)

- Strava/Garmin **custom OAuth2 connections** (blocked on upstream app
  registration; Garmin has approval lead time).
- Fetching actual training data from Strava/Garmin.
- Roles / organizations / MFA.
- Linking a past workout or injecting feedback (later features that build on
  the identity).

## Acceptance criteria

1. An unauthenticated request to a protected API route returns **401**.
2. A request with a valid access token (issued by our tenant, correct `aud`,
   correct `iss`, unexpired, RS256) is accepted and the handler can read the
   athlete's `sub`.
3. A request with an **invalid** token (bad signature, wrong `aud`, wrong
   `iss`, expired) returns **401**, never **500**.
4. In the web app, an unauthenticated user sees a sign-in landing page that
   explains what the app does; after signing in, they see a sign-out button and
   the app attaches the access token to protected API calls.
5. The API's auth logic depends only on a `AuthProvider` interface; the Auth0
   specifics live in one adapter module.
6. Unit tests cover token verification (valid + each rejection reason); an
   integration test exercises a protected route end-to-end (401 without a
   token, 200 with a valid token).

## Data-model / API impact

- **Accounts table.** The provider `sub` is linked to an application account in
  `users` (ADR 0006), which owns the `admin`/`member` role.
- **New API route** `GET /api/me` — protected; returns the verified `sub` and
  the account's application role (and later the athlete profile). The account
  is provisioned by the shared auth middleware on first sight.
- **Shared types** — `AthleteIdentity` (`{ sub: string }`) and `CurrentUser`
  (`{ sub, role }`) live in `packages/shared` so web and API share the shapes.

## Technical approach

### API (`apps/api`)

- New module `src/auth/provider.ts`: the `AuthProvider` interface
  `{ verify(token: string): Promise<AthleteIdentity> }`.
- New module `src/auth/auth0.ts`: `Auth0Provider` implementing it, using the
  `jose` package to:
  - fetch + cache the JWKS from `${AUTH0_ISSUER}/.well-known/jwks.json`,
  - verify RS256 signature, `iss` === issuer, `aud` === `${AUTH0_AUDIENCE}`,
    `exp` in the future.
  - No network in tests: JWKS fetch is injected/mocked.
- Hono middleware `requireAuth` that reads `Authorization: Bearer …`, calls the
  provider, and sets `c.set("athlete", identity)` or returns 401.
- Hono middleware `requireUser(store)` that runs after `requireAuth`, provisions
  the account with `ensureUser(sub)`, and sets `c.set("user", user)`; handlers
  read it with `getUser(c)`.
- `GET /api/me` returns the context user and its role.
- Deps: add `jose` (JWKS + JWT verify), already a transitive standard.

### Web (`apps/web`)

- Thin adapter wrapping the Auth0 SPA SDK (`@auth0/auth0-react`), config from
  `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_AUDIENCE`.
- `Authorize` with `audience = AUTH0_AUDIENCE` and
  `scope = "openid profile email read:profile read:workouts"`.
- Wrap the app in the provider; add login/logout controls; extend `fetchJson`
  (or a new `fetchAuthed`) to attach `Authorization: Bearer <token>` when a
  user is present.

### Provider-agnostic seam (why this shape)

ADR 0002 requires the LLM and auth integrations to sit behind
provider-agnostic interfaces. The web side mirrors this: the Auth0 SDK is
confined to one adapter so a future `BetterAuthProvider` (or per-user keys)
only replaces that module.

## Testing

- **Unit (API):** `Auth0Provider.verify` — valid token accepted; invalid
  signature / wrong issuer / wrong audience / expired each rejected. JWKS
  mocked (no live network).
- **Unit (web):** the fetch-token-attachment helper (token present/absent).
- **Integration (API):** `GET /api/me` returns 401 without a token and 200 with
  a `sub` + `role` when signed with a test JWKS (the account store is faked).
- Run `bun run typecheck`, `bun run lint`, `bun run format`, `bun run test`.

## Implementation notes (deviations from the original plan)

- **Lazy provider creation:** the API creates its `Auth0Provider` on the first
  protected request (not at startup), so importing the app stays
  side-effect-free — mirroring how Sentry is a no-op without a DSN. A missing
  `AUTH0_*` config (or any other infrastructure failure) surfaces as 503, not
  401, so it is not mistaken for a bad token.
- **JWKS fetch is injected** into `Auth0Provider` via jose's `customFetch`
  symbol, so unit tests sign a local key and serve it from a stub `fetch`
  without network access.
- **`requireAuth` accepts a provider or a lazy getter** `() => AuthProvider`,
  so it can resolve the (cached) provider per-request; a provider-construction
  error is treated as an auth failure (401), never 500.
- **Refresh tokens need offline access on the API, not just the grant on the
  app.** `useRefreshTokens` makes the SDK request the `offline_access` scope,
  but Auth0 only issues a refresh token when the **API resource server**
  (`killingit-api`, identifier `https://api.killingit.hovland.co`) has _Allow
  Offline Access_ enabled. With it disabled, logins still succeed, the response
  simply carries no refresh token, and the first token renewal after the
  access-token lifetime (2 h for web tokens) throws `Missing Refresh Token`.
  The tenant setting is enabled; Auth0 logs show `seacft` (code exchange) events
  and, once renewal happens, `sertft` (refresh-token exchange) events.
- **Expired sessions are recoverable, not errors.** `getToken()` leaves
  transient failures (network, Auth0 outage) untouched, but when the cached
  session can never renew (`MissingRefreshTokenError`, `login_required`,
  `consent_required`, `invalid_grant`) the adapter clears the local session and
  throws `SessionExpiredError`. The app then shows the sign-in button with
  "Your session has expired. Sign in again to continue.", and `reportError`
  keeps the expected outcome out of Sentry. `useRefreshTokensFallback` stays
  on so a session cached before refresh tokens existed is renewed silently via
  the iframe instead of failing.
- **A contended renewal is retried once.** The SDK renews under a cross-tab
  lock with a five-second budget and throws `TimeoutError` ("Timeout") when
  another renewal — usually another tab, a frozen background tab, or a forced
  refresh after a `401` — holds the lock past it. `requestTokenWithRetry`
  retries that one error unchanged, because the competing renewal has by then
  populated the cache or released the lock; a second timeout becomes
  `TokenRenewalTimeoutError` with a message the athlete can act on, and the
  session is kept. See `docs/specs/web-token-renewal.md`.
- **Authentication is default-on for `/api/*`.** `createApp` registers
  `requireAuth` once on `/api/*` before the sub-app routes, and only the exact
  paths in `PUBLIC_API_PATHS` (`/api/health`) pass without a token. The plan
  route is protected by this central rule rather than by the `/coaching/*`
  prefix it happens to live under (issue #161). The API tests sample one route
  from every protected family plus an unregistered `/api` path and assert 401.
  See ADR 0024.
- **The account is resolved in middleware, not in handlers.** `createApp` runs
  `requireUser(deps.userStore)` immediately after `requireAuth` on the same
  paths; it provisions the account on first sight, stores it under `user`, and
  returns 503 when the store fails. `requireAdmin()` reads that context user
  and returns 403 for a member. Handlers call `getUser(c)` and never
  `ensureUser`, and the Garmin, LLM and question factories no longer take a
  `UserStore`. See `docs/specs/authenticated-user-middleware.md` and ADR 0026.
- **A 401 refreshes once before it surfaces.** If the API rejects a bearer
  token, `fetchJsonAuthed` calls `getToken({ forceRefresh: true })`, which
  bypasses the Auth0 token cache (`cacheMode: "off"`), and retries the request
  once. This covers the two-hour web-token lifetime boundary where the cached
  token has expired but the SDK has not renewed it yet. A third-party
  credential the athlete must fix is never a `401` (`llm_key_invalid`), so the
  retry never fires for it;
  see `docs/specs/api-errors.md` and ADR 0036.
- **The router leaves the Auth0 callback URL alone while auth loads.** Auth0
  returns to the origin root with `code` (or `error`) and `state` in the query
  string. The route guards run in an `App` effect before the provider's
  initialisation effect, so the canonical `/` → `/coach` redirect must skip a
  URL with those params (`hasAuthCallbackParams`) while `auth.isLoading`;
  otherwise the SDK sees no response, takes its signed-out branch, and the
  athlete stays on the landing page after a successful sign-in. Once auth has
  settled, a rejected callback is canonicalised so its params do not linger.
  See `docs/specs/web-routing.md`.
- **The Auth0 provider ignores the Garmin OAuth callback.** Garmin's redirect to
  `/oauth2` carries `code` and `state` in the query string, which the Auth0 SDK
  would otherwise treat as its own login response and attempt to exchange at
  Auth0, leaving the athlete apparently signed out. `auth0ProviderOptions` sets
  `skipRedirectCallback` when the app initialises on that public page, so the
  SDK checks the existing session instead and the Garmin callback page can post
  the code to the API. See `docs/specs/garmin-activity-integration.md`.
- **`useAuth` returns a stable session object.** The adapter wraps each SDK
  callback in `useCallback` and memoizes the returned `AuthState`, so its
  identity changes only when the session does (sign-in state, loading state, or
  the athlete's profile fields), and its methods keep their identity across
  renders while reading the current session when called. An effect may
  therefore list `auth`, or `auth.getToken`, as a dependency instead of
  narrowing to `auth.isAuthenticated`. `react-hooks/rules-of-hooks` and
  `react-hooks/exhaustive-deps` are errors in `eslint.config.js`, so an omitted
  dependency fails lint rather than surviving as a justification comment. The
  implementation is resolved once at module load because a build without Auth0
  must not call `useAuth0` outside its provider, so the hook order cannot
  depend on configuration.

## Risks / open questions

- **`jose` vs hand-rolled verification:** use `jose` (maintained, mature) rather
  than `jsonwebtoken` (stale) or manual JWKS handling.
- **Token refresh in the SPA:** the Auth0 SDK renews tokens with rotating
  refresh tokens (`useRefreshTokens`) and persists the session in
  `localStorage` (`cacheLocation`), rather than the default hidden-iframe
  silent-auth flow. Browsers that block third-party cookies (e.g. Brave) cannot
  complete the iframe request, causing a signed-in athlete to see the sign-in
  button after a reload. The Auth0 application must allow the `refresh_token`
  grant **and the API resource server must allow offline access**; verify both
  with the Vite dev proxy origin (`localhost:5173`) and the deployed origins
  already registered on the app. As with any SPA token storage, `localStorage`
  is readable by same-origin scripts, so XSS remains the relevant threat.
- **`auth0-react` bundles Auth0 UI; confirm bundle size is acceptable**, or use
  `@auth0/auth0-spa-js` directly behind the adapter for a smaller footprint.

## Definition of done

- Protected route (`/api/me`) behaves per criteria 1–3.
- Web sign-in/out + token attachment works against the real tenant in dev.
- `AuthProvider` interface + Auth0 adapter in place; no Auth0 imports leak
  outside the adapter.
- Typecheck, lint, format, and tests pass.
- ADR 0002 + this spec updated if the approach changed.
