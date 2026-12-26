# Spec: Garmin activity and health integration (official OAuth 2.0 + push)

- **Status:** Accepted (implemented)
- **Date:** 2026-12-26
- **Related:** ADR 0070, ADR 0060, ADR 0036, `docs/specs/credential-encryption.md`,
  `docs/specs/activity-store.md`, `docs/specs/garmin-daily-health-metrics.md`,
  `docs/specs/body-metrics.md`.

## Goal

Replace the password-based Garmin integration with the official Garmin Connect
Developer Program OAuth 2.0 (PKCE) connection and push delivery. Athletes
connect from Settings, Garmin delivers activities and health summaries to our
own API, and our API maps them into the existing shared schemas. No code path
asks for, receives or stores a Garmin password.

## Scope

### In scope

1. Server-side OAuth 2.0 PKCE connect and callback based on the Garmin
   Connect Developer Program specification:
   - authorization URL `https://connect.garmin.com/oauth2Confirm`;
   - token endpoint `https://diauth.garmin.com/di-oauth2-service/oauth/token`;
   - user id endpoint `https://apis.garmin.com/partner-gateway/rest/user/id`;
   - registration removal endpoint
     `https://apis.garmin.com/partner-gateway/rest/user/registration`.
2. Encrypted per-account token storage in `garmin_connections` using the shared
   AES-256-GCM helper bound to the account id (ADR 0060). The old table is
   dropped and recreated, deleting any stored username/password rows.
3. PKCE state handling in `garmin_oauth_states`: only a state hash is stored,
   the code verifier is encrypted, states expire after ten minutes and are
   consumed once by the signed-in account that started the flow.
4. A push webhook at `POST /api/garmin/webhook/:token`:
   - verified by the unguessable path token (`GARMIN_WEBHOOK_TOKEN`) and, when
     present, the `garmin-client-id` header;
   - stores each supported summary item in `garmin_push_events` with a unique
     `(summary_type, summary_id)` so retried deliveries are idempotent;
   - returns HTTP 200 as soon as the payload is stored, never after mapping;
   - processes queued events in the background, and the activity feed also
     drains the inbox so a throttled background task cannot hide new data;
   - clears the raw payload once processed and prunes processed rows after
     Garmin's retry window; disconnecting removes the account's queued pushes.
5. Mapping into existing schemas:
   - `activities` and `manuallyUpdatedActivities` → activity summary rows;
   - `activityDetails` → samples, laps and summary merged into the activity row
     while preserving stored details and locally deleted tombstones;
   - `dailies`, `sleeps`, `hrv`, `stressDetails`, `userMetrics`, `pulseox`,
     `allDayRespiration` → `athlete_daily_metrics` via `GarminDailyResponse`;
   - `bodyComps` → `athlete_metrics` through `recordGarminBodyMetrics`;
   - `deregistrations` and `userPermissionsChange` without activity/health
     export permission → delete the connection and queued events.
6. Settings connects with a **Connect Garmin** button that explains what is
   collected and links to the privacy policy, and shows **Disconnect Garmin**
   when connected. Disconnect calls Garmin's registration removal endpoint
   best-effort and always deletes local tokens, queued pushes and OAuth states.
7. The web `/oauth2` callback page forwards the code and state to the API and
   returns to Settings. Because Garmin's `code` and `state` query params look
   like an Auth0 login callback, the Auth0 provider sets
   `skipRedirectCallback` on that path so it keeps the existing session instead
   of trying to exchange the Garmin code with Auth0.
8. The activity feed reads stored activities instead of pulling Garmin. The
   old Python sidecar, its deploy and CI jobs, password routes and
   `GARMIN_SIDECAR_*` configuration are removed.
9. Non-production environments use synthetic activity and daily-health data
   when `GARMIN_SYNTHETIC_DATA=true`; only Production has the Garmin app.

### Out of scope

- Historical/backfill imports (not offered by Starter Access push delivery).
- Sending workouts to Garmin (#707).
- Attribution UI, AI consent, export and retention across every screen (#702,
  #704, #706).
- Activity Files, Move IQ, Epochs, Blood Pressure, Nutrition, Hydration,
  Health Snapshot, Skin Temperature and Breathing Variations pushes. They are
  acknowledged and ignored because the app has no destination for them yet.

## Data model / API impact

- `garmin_connections`: `user_id` (unique, cascade), `garmin_user_id` (unique),
  encrypted access/refresh tokens, token expiry timestamps, `connected_at`,
  `updated_at`. Migration `0068` drops the old password table.
- `garmin_oauth_states`: `state_hash` primary key, `user_id`, encrypted code
  verifier, expiry, creation time.
- `garmin_push_events`: pending/processed inbox keyed by summary type and id,
  with the raw payload retained only until processed; optional `user_id`
  cascade.
- The old `garmin_daily_sync` watermark table is dropped.
- Routes:
  - `GET /api/garmin/status` → `{ connected, available }`.
  - `POST /api/garmin/connect` → `{ authorizationUrl }`.
  - `POST /api/garmin/callback` → `{ connected, available }`.
  - `DELETE /api/garmin/connection` → `{ connected, available }`.
  - `POST /api/garmin/webhook/:token` → 200 `OK` for valid deliveries.
- Env vars: `GARMIN_OAUTH_CLIENT_ID`, `GARMIN_OAUTH_CLIENT_SECRET`,
  `GARMIN_OAUTH_REDIRECT_URI`, `GARMIN_WEBHOOK_TOKEN`,
  `GARMIN_CREDENTIALS_KEY` (token encryption), `GARMIN_SYNTHETIC_DATA`
  (non-production only).

## Testing

- Unit tests cover OAuth PKCE URL/exchange/refresh/revocation, encrypted token
  storage and account binding, webhook token verification and acknowledgement
  before processing, idempotent event storage, activity/health mapping,
  deregistration and permission revocation, and synthetic seeding.
- Integration tests cover the migration dropping stored passwords, inbox
  deduplication, processing a pushed activity, payload clearing and disconnect
  cleanup.
- Web tests cover Connect/Disconnect/unavailable states, the callback page and
  Auth0 skipping its redirect callback on `/oauth2`.
- `bun run typecheck`, `bun run lint`, `bun run format`, `bun run check:unused`,
  `bun run test`, `bun run test:integration` and `bun run test:e2e` pass.
