# ADR 0070: Official Garmin OAuth 2.0 connection and push webhook

- **Status:** Accepted
- **Date:** 2026-12-26
- **Deciders:** torhovland
- **Related:** ADR 0003 (superseded password-based part), ADR 0060, ADR 0036,
  `docs/specs/garmin-activity-integration.md`.

## Context

ADR 0003 chose the unofficial `python-garminconnect` sidecar because Garmin's
official developer program was closed. That path requested and stored each
athlete's Garmin email and password and ran a second Python service. The
official Garmin Connect Developer Program app is now available with OAuth 2.0
PKCE and push delivery. The privacy policy already promises an OAuth connection
with no Garmin password, so the code had to match it.

Garmin permits one OAuth redirect URI per app. Production can therefore own the
registered callback, while non-production deployments use invented synthetic
activity data instead of connecting Garmin.

## Decision

- **Remove the password integration and Python sidecar** completely: no code
  path asks for, receives or stores a Garmin password; `services/garmin`, the
  sidecar deploy and CI jobs, its scripts and `GARMIN_SIDECAR_*` configuration
  are deleted.
- **Connect through server-side OAuth 2.0 PKCE.** The browser receives only the
  Garmin authorization URL; the API stores a hashed state with the encrypted
  PKCE verifier, exchanges the callback code on the server with the client
  secret, reads the stable Garmin user id, and stores encrypted access and
  refresh tokens in `garmin_connections`. Migration `0068` drops the old table
  and recreates it for OAuth, deleting every stored username and password.
- **Push, not pull.** Garmin POSTs summaries to
  `POST /api/garmin/webhook/:token`. The unguessable path token (plus the
  Garmin client-id header when present) verifies the delivery; the secret token
  is redacted from request logs. Each supported summary item is stored in a
  durable `garmin_push_events` inbox with a unique summary type and id before
  the API returns `200`, then mapped in the background or on the next feed
  load. Duplicate retries are ignored, the raw payload is cleared after
  processing, and processed rows are pruned after the retry window.
- **Reuse the existing schemas.** Activity summaries and details become
  `activities` rows; daily health and body composition summaries become
  `athlete_daily_metrics` and `athlete_metrics`. Locally deleted Garmin
  activities stay deleted and stored details survive summary-only updates.
- **Respect the athlete's control.** Disconnect calls Garmin's registration
  removal endpoint best-effort and always deletes local tokens, queued pushes
  and OAuth states. A push deregistration or a permission change that removes
  both activity and health export does the same from Garmin's side.
- **Feed from storage.** The dashboard reads stored activities instead of
  syncing Garmin on visit.
- **Non-production uses synthetic data.** `GARMIN_SYNTHETIC_DATA=true` seeds
  invented activities and health values for an empty account; the synthetic
  data never runs in production and uses no real athlete data.

## Alternatives considered

- **Use Auth0 as a Garmin login connection.** Rejected: Garmin's OAuth is not
  OIDC, needs PKCE on the server, has no email/profile, and the data connection
  needs per-account refresh tokens owned by our API.
- **Keep the sidecar for syncing while adding OAuth.** Rejected: the official
  API is push-only at this access level, and keeping a password process breaks
  the acceptance criteria.
- **Register only the test app and route production through it.** Rejected:
  credentials and callbacks must not be shared across environments, and
  non-production can exercise everything except real Garmin transport with
  synthetic data.
- **Process pushes synchronously before acknowledging.** Rejected: Garmin's
  timeout is 30 seconds and retries non-200 responses for up to seven days; the
  durable inbox keeps the acknowledgement fast and the work retryable.

## Consequences

- Athletes connect and disconnect Garmin from Settings without the operator,
  and no Garmin password exists in the app or database after migration `0068`.
- Two new tables (`garmin_oauth_states`, `garmin_push_events`) and the token
  columns on `garmin_connections` replace the old credential table; all cascade
  on account deletion, and disconnect removes queued payloads.
- Garmin push delivery is eventually consistent; a feed load drains the inbox
  so a throttled background task cannot hide a delivered activity.
- Attribution, separate AI consent and full retention/export controls remain
  tracked by the other #700 sub-issues; this ADR does not relax them.
