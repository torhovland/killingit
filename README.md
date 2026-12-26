# Killing It

An AI coach app that builds a dynamic training program which reacts to your
workouts.

It builds a season, training block, week and day plan, reviews recorded
workouts, tracks fitness and diet, and shows the plan on a calendar. See
[`AGENTS.md`](./AGENTS.md) for the product vision, the implemented behaviour and
the development methodology.

## Licence

This project is **source-available, not open source**. It is licensed under the
[PolyForm Noncommercial License 1.0.0](./LICENSE.md): you may read it, run it,
modify it, and use it for personal, hobby, study, and non-commercial
organization purposes, but not for commercial use — including running it as a
paid service or using it inside a for-profit business. Commercial licences are
available on request.

Attribution is required. Anyone who redistributes the software or a modified
version must pass on the licence (or its URL) together with this line:

```text
Required Notice: Copyright (c) 2026 Tor Hovland
```

See [`CONTRIBUTING.md`](./CONTRIBUTING.md) for the full attribution rules and
the contribution terms, and
[ADR 0022](./docs/adrs/0022-source-available-noncommercial-license.md) for why
this licence was chosen. The web build emits
`dist/third-party-licenses.txt` with the notices of every package it bundles
(see `docs/specs/third-party-notices.md`).

## Stack

- **Monorepo:** Bun workspaces
- **Web:** React + TypeScript + Vite + Tailwind CSS, installable as a PWA with
  an offline app shell (see `docs/specs/pwa.md`)
- **API:** Hono + TypeScript
- **Shared:** Zod schemas + shared types (workspace package)
- **DB:** PostgreSQL + Drizzle ORM
- **Garmin:** official Connect Developer Program OAuth 2.0 PKCE connection and
  push webhook in the API — see `docs/specs/garmin-activity-integration.md`,
  ADR 0070 and the privacy policy. Non-production environments use synthetic
  data instead of connecting Garmin.
- **LLM:** OpenRouter chat completions behind a provider-agnostic interface —
  see ADR 0004. Each athlete enters an API key and picks a model in the app.

## Layout

```
apps/
  web/       React frontend (Vite)
  api/       Hono backend (Drizzle + Postgres)
packages/
  shared/    Shared Zod schemas and types
tools/
  benchmark/ LLM benchmark harness and model-catalog grading queries
```

## Prerequisites

- [Bun](https://bun.sh), at the release pinned in
  [`.bun-version`](.bun-version)
- Docker (for the local Postgres database)

## Getting started

```sh
# Install dependencies
bun install

# Start Postgres
bun run db:up

# Apply pending migrations, then run the API and web app
bun run dev
```

`bun run dev` applies pending Drizzle migrations before starting the services.
Use `bun run db:migrate` on its own when you only want to migrate.

- Web: http://localhost:5173
- API: http://localhost:3001/api

The web dev server proxies `/api` requests to the API, so the frontend can call
`/api/...` directly. Local development and Test use synthetic Garmin activity
and health data (`GARMIN_SYNTHETIC_DATA=true`) because only Production has the
single Garmin OAuth app and callback URL.

## Environment

Copy `.env.example` to `.env` and adjust as needed. Defaults work for local
development out of the box.

### Overriding "today" in development and test

When the web app runs in a Development or Test environment, an "Override today"
picker appears in Admin settings. Picking a date stores it as an override and
reloads the app, so the visit behaves exactly like a fresh visit on that day:
the plan status is re-evaluated and any missing day, week, or block is generated
for the selected date. Use "Clear override" to return to the real clock. The
override lives in `localStorage` and is hidden in production, whose bundle does
not contain the picker's code at all.

The environment is chosen by `VITE_APP_ENV` ("Development", "Test", or
"Production"). The Vite dev server defaults to "Development" and a plain build
defaults to "Production"; the deploy pipeline sets "Test" and "Production"
explicitly. Only Development and Test allow the override.

## Scripts

| Command                    | Description                                    |
| -------------------------- | ---------------------------------------------- |
| `bun run dev`              | Migrate, then run web + api                    |
| `bun run dev:web`          | Run web dev server only                        |
| `bun run dev:api`          | Run api dev server only                        |
| `bun run build`            | Build all packages                             |
| `bun run typecheck`        | Typecheck all packages                         |
| `bun run test`             | Run all tests                                  |
| `bun run test:coverage`    | Run tests with coverage and check the baseline |
| `bun run test:integration` | Run database integration tests                 |
| `bun run test:e2e`         | Run the Playwright end-to-end suite            |
| `bun run benchmark:llm`    | Compare OpenRouter models (see below)          |
| `bun run db:up`            | Start Postgres (docker compose)                |
| `bun run db:down`          | Stop Postgres                                  |
| `bun run db:generate`      | Generate a Drizzle migration                   |
| `bun run db:migrate`       | Apply Drizzle migrations                       |

The integration suite needs `bun run db:up`. It uses a separate
`killingit_test` database that is rebuilt from the migrations on every run; see
`docs/specs/database-integration-tests.md`.

The coverage check runs the unit suites with Bun's LCOV reporter, enforces the
per-package baselines, and leaves a merged report at `coverage/lcov.info`. CI
publishes the table in the test job summary and attaches the report to the run;
see `docs/specs/test-coverage.md`.

The e2e suite also needs `bun run db:up` and the Playwright browser
(`bunx playwright install chromium`). It starts the API and web dev servers
itself and uses a separate `killingit_e2e_test` database; see
`docs/specs/e2e-tests.md`.

## PWA

The web app is installable and keeps its app shell available offline. The Vite
build generates `apps/web/dist/sw.js` from `apps/web/pwa/service-worker.js` and
precaches the complete static build. Registration is production-only, so use a
production build and preview instead of the dev server to exercise it:

```sh
bun run build
bun run --filter @killingit/web preview
```

Service worker updates are offered as a reload banner; the worker never caches
`/api/*` responses. See `docs/specs/pwa.md` and ADR 0018.

## Benchmarks

`bun run benchmark:llm <model> [<model> ...]` compares OpenRouter models on the
real four-level plan generation and new-week refresh. The first model is the
benchmark. Results and their PDF reports are committed under
`benchmarks/llm-coach/` so comparisons stay reproducible; prompt-benchmark runs
and generated reports are local output. See `benchmarks/README.md` for the
artifact policy and `docs/specs/llm-benchmark.md` for the harness.

## Database

Every account keeps its own settings and activity data. The schema is in
`apps/api/src/db/schema.ts` and covers accounts and roles, encrypted provider
credentials and LLM settings, versioned athlete questions, the four-level coach
plan and its generation history, recorded and manual activities with their
cached analyses, threshold and body-metric series, diet entries and calorie
targets, coach replies and period reviews, and LLM calls. A cached activity
analysis is keyed by account, activity and kind, so it is reused regardless of
the selected model or prompt version. Migrations live in `apps/api/drizzle`.
See ADR 0003, ADR 0004, ADR 0005, ADR 0006, and the specs in `docs/specs/`.

### Admin accounts

The administrator is provisioned explicitly. Set the API's
`ADMIN_AUTH_SUBJECT` to the Auth0 subject of the account that should administer
the environment; the account becomes an admin when it signs in, and every other
account is a member. An existing member with that subject is promoted on its
next request, so an operator can configure the variable after the account has
signed in once. No account is ever promoted implicitly: with the variable unset
the environment has no admin, and deleting the admin leaves it without one until
the configured subject signs in again. Only the admin sees the admin settings
page and can manage athlete questions; the API enforces the role (`403` for
members). See ADR 0006 and `docs/specs/admin-settings.md`.

## Error monitoring (Sentry)

Two Sentry projects — `killingit-api` and `killingit-web` — keep backend and
frontend events separate, linked by distributed tracing (`trace_id`).

The API reports errors and transactions via `@sentry/hono` + `@sentry/bun`. It
is enabled only when `SENTRY_DSN` is set; otherwise Sentry is a no-op (local dev
default, unless `.env.local` carries a DSN, and the unit-test suite).

- **Instrumentation:** `apps/api/src/instrumentation/sentry.ts` registers the
  `sentry()` middleware from `@sentry/hono/bun`, which continues incoming
  distributed traces (`sentry-trace` / `baggage`) and captures unhandled errors.
- **Source maps:** the `apps/api/Dockerfile` build stage bundles with
  `--sourcemap=external`, injects debug IDs, and uploads them via `sentry-cli`
  (using the `SENTRY_AUTH_TOKEN` BuildKit secret + `SENTRY_ORG` /
  `SENTRY_PROJECT` / `SENTRY_RELEASE` build args), so production backend stack
  traces un-minify back to source.
- **Config:** `SENTRY_DSN` (required) and `SENTRY_RELEASE` (optional, set from
  `github.sha` in CI) are read at runtime and injected by the deploy pipeline
  from the `TEST_SENTRY_DSN` / `PROD_SENTRY_DSN` repo secrets.
- **Reading Sentry from the agent:** the Sentry MCP server is configured under
  `.opencode/opencode.json`. Authenticate once with `/mcps` → select `sentry` →
  sign in.

### Auth0 (authentication)

See ADR 0002 and `docs/specs/auth-integration.md`. The web app (SPA) signs in
via Auth0; the API verifies access tokens (RS256) against the tenant JWKS. The
tenant, application, API resource server, and client grant are managed via the
**Auth0 MCP server** configured under `.opencode/opencode.json`.

- **Agent access:** the launcher `scripts/auth0-mcp.sh` mints a fresh
  Management API token on each launch (client-credentials/M2M grant) rather
  than relying on the OS keychain, so it works in OpenCode's clean environment
  and never holds a stale token. It reads `AUTH0_M2M_CLIENT_ID` /
  `AUTH0_M2M_CLIENT_SECRET` from the gitignored `.env.auth0.local` (see
  `.env.auth0.local.example`).
- **Config:** `VITE_AUTH0_DOMAIN`, `VITE_AUTH0_CLIENT_ID`,
  `VITE_AUTH0_AUDIENCE` (`apps/web/.env.local`, `VITE_` prefix required for
  client bundling), and `AUTH0_ISSUER`, `AUTH0_AUDIENCE` (API runtime).
  Documented in `.env.example`.
- **Tenant settings the app depends on:** the SPA renews sessions with refresh
  tokens, so the `killingit-api` resource server must have **Allow Offline
  Access** enabled and the `killingit-web` application must allow the
  `refresh_token` grant. Without the resource-server flag, Auth0 still issues
  access tokens but no refresh token, so the first renewal after the 2 h web
  token lifetime fails with `Missing Refresh Token`.
- **Note:** the Auth0 MCP server exposes no Connections tools; social
  connections (Google/Apple/…, and, when built, Strava/Garmin as custom OAuth2)
  are configured in the Auth0 dashboard.

The web app reports browser errors and tracing via `@sentry/react`, enabled
only when `VITE_SENTRY_DSN` is set at build time.

- **Instrumentation:** `apps/web/src/instrument.ts` initializes Sentry
  (`browserTracingIntegration` + `tracesSampleRate` + `tracePropagationTargets`
  to link frontend and backend spans); `apps/web/src/main.tsx` imports it first
  and wires React 19 error hooks to capture uncaught, caught, and recoverable
  errors.
- **Source maps:** `apps/web/vite.config.ts` enables source maps and uploads
  them via `@sentry/vite-plugin` when `SENTRY_AUTH_TOKEN` + `SENTRY_ORG` +
  `SENTRY_PROJECT` are set, so production stack traces un-minify.
- **Config:** `VITE_SENTRY_DSN` is read from the environment by the Vite build
  and injected from `TEST_VITE_SENTRY_DSN` / `PROD_VITE_SENTRY_DSN` in the
  deploy pipeline; source-map upload uses `SENTRY_AUTH_TOKEN` (secret),
  `SENTRY_ORG`, and `SENTRY_PROJECT`.

## Hosting

See [`docs/adrs/0001-hosting-cloud-run-neon-cloudflare.md`](./docs/adrs/0001-hosting-cloud-run-neon-cloudflare.md)
for the decision record. Summary:

| Concern               | Service                                                             |
| --------------------- | ------------------------------------------------------------------- |
| API (Hono + Bun)      | Google Cloud Run (always-free tier, `us-central1`)                  |
| Database (PostgreSQL) | Neon (free tier)                                                    |
| Web (React + Vite)    | Cloudflare Pages                                                    |
| CI/CD                 | GitHub Actions → test (auto, `main`) / production (manual approval) |

| Environment | Domain                      |
| ----------- | --------------------------- |
| Test        | `killingit-test.hovland.co` |
| Production  | `killingit.hovland.co`      |

### Web caching

`apps/web/public/_headers` ships with every web deploy. The app shell and the
SPA fallback are served with `Cache-Control: no-cache`, so a new deploy is
picked up on the next visit, while Vite's content-hashed files under `/assets/*`
are cached for a year as `immutable`. See
[`docs/specs/web-cache-busting.md`](./docs/specs/web-cache-busting.md).

### Agent access

The coding agent uses `scripts/agent.sh` to read Cloud Run logs and query the
Neon database:

```sh
scripts/agent.sh logs api --env test
scripts/agent.sh sql "SELECT * FROM users;" --env test
scripts/agent.sh sql "DELETE FROM users WHERE id = 1;" --env test --write
```

`logs` takes `api` (the API service) and reads
the test environment by default. Pass `--env prod` for production and
`--tail N` to change the 100-line limit. It reads `GCP_PROJECT` from the
environment.

`sql` targets the test database by default and reads `DATABASE_URL_TEST`; with
`--env prod` it reads `DATABASE_URL_PROD`. It never falls back from one
variable to the other. The session is read-only
(`default_transaction_read_only=on`), so a query cannot change the database by
accident; a deliberate write needs `--write`, which opens a read-write session
against the environment you named. See
[`docs/specs/agent-access-script.md`](./docs/specs/agent-access-script.md).

### Deployment runbook (one-time setup)

The deploy pipeline is `.github/workflows/deploy.yml`, which runs the shared
environment pipeline in `.github/workflows/deploy-environment.yml` once for
test and once for production. It always deploys the commit CI verified: a
`workflow_run` deploy checks out, tags, and releases
`github.event.workflow_run.head_sha`, while a manual `workflow_dispatch` may only
run from `main` on a commit with a successful CI run. Deploys are serialised per
environment (`deploy-test` / `deploy-production`) and a running deploy is never
cancelled, so two deploys never run migrations against the same database at
once. See `docs/specs/deploy-workflow.md`.

Configure these once:

**Google Cloud** — already provisioned:

- Artifact Registry repo: `us-central1-docker.pkg.dev/killingit/killingit`
- WIF provider: `projects/619021024164/locations/global/workloadIdentityPools/github-pool/providers/github`
- CI service account: `github-actions-deploy@killingit.iam.gserviceaccount.com`
  (roles: `roles/run.admin`, `roles/artifactregistry.writer`,
  `roles/iam.serviceAccountUser`)
- Test API URL: `https://killingit-api-test-kvfoqc3ktq-uc.a.run.app`
  (swap `-test-` for the production service once created)

**Neon**

1. Two branches on project `round-thunder-33526865`, both in AWS `us-east-2`:
   `production` and `test`. Link with:
   ```sh
   npx neon link --project-id round-thunder-33526865 --branch production -y
   npx neon env pull --project-id round-thunder-33526865 --branch test --file .env.test.local
   ```
2. Each branch exposes two URLs (see `.env.local` / `.env.test.local`):
   - `DATABASE_URL` — pooled (runtime)
   - `DATABASE_URL_UNPOOLED` — direct (migrations)

The `DATABASE_URL` values go to `TEST_DATABASE_URL` / `PROD_DATABASE_URL`;
the `DATABASE_URL_UNPOOLED` values go to `TEST_DATABASE_URL_UNPOOLED` /
`PROD_DATABASE_URL_UNPOOLED`. Migrations run automatically in CI (unpooled).
The API refuses to start outside development and tests when `DATABASE_URL` is
missing, so a deploy that forgets the secret fails at boot instead of querying
localhost; see `docs/specs/database-connection.md`.

**Cloudflare Pages**

1. Create two Pages projects (`killingit-web-test`, `killingit-web-prod`).
2. Create an API token with Pages:Edit permission; record `CLOUDFLARE_API_TOKEN`
   and `CLOUDFLARE_ACCOUNT_ID`.

**GitHub repo secrets / variables**

| Name                              | Kind   | Value                                                                                       |
| --------------------------------- | ------ | ------------------------------------------------------------------------------------------- |
| `GCP_PROJECT`                     | var    | `killingit`                                                                                 |
| `GCP_PROJECT_NUMBER`              | var    | `619021024164` (used to address the default runtime service account)                        |
| `ARTIFACT_REGISTRY`               | var    | `us-central1-docker.pkg.dev/killingit/killingit`                                            |
| `GCP_WORKLOAD_IDENTITY_PROVIDER`  | secret | `projects/619021024164/locations/global/workloadIdentityPools/github-pool/providers/github` |
| `GCP_SERVICE_ACCOUNT`             | secret | `github-actions-deploy@killingit.iam.gserviceaccount.com`                                   |
| `CLOUDFLARE_API_TOKEN`            | secret | Pages:Edit token                                                                            |
| `CLOUDFLARE_ACCOUNT_ID`           | secret | Cloudflare account ID                                                                       |
| `CF_PAGES_TEST`                   | var    | `killingit-web-test`                                                                        |
| `CF_PAGES_PROD`                   | var    | `killingit-web-prod`                                                                        |
| `TEST_API_URL`                    | var    | test Cloud Run service URL                                                                  |
| `PROD_API_URL`                    | var    | production Cloud Run service URL                                                            |
| `TEST_DATABASE_URL`               | secret | Neon test branch pooled (`DATABASE_URL`)                                                    |
| `PROD_DATABASE_URL`               | secret | Neon production branch pooled (`DATABASE_URL`)                                              |
| `TEST_DATABASE_URL_UNPOOLED`      | secret | Neon test branch direct (`DATABASE_URL_UNPOOLED`)                                           |
| `PROD_DATABASE_URL_UNPOOLED`      | secret | Neon production branch direct (`DATABASE_URL_UNPOOLED`)                                     |
| `TEST_SENTRY_DSN`                 | secret | Sentry DSN for the test API (`killingit-api`)                                               |
| `PROD_SENTRY_DSN`                 | secret | Sentry DSN for the production API (`killingit-api`)                                         |
| `TEST_ADMIN_AUTH_SUBJECT`         | secret | Auth0 subject of the test environment's admin (optional; unset means no admin)              |
| `PROD_ADMIN_AUTH_SUBJECT`         | secret | Auth0 subject of the production environment's admin (optional; unset means no admin)        |
| `TEST_GARMIN_CREDENTIALS_KEY`     | secret | Passphrase for encrypting Garmin OAuth tokens at rest (test)                                |
| `PROD_GARMIN_CREDENTIALS_KEY`     | secret | Passphrase for encrypting Garmin OAuth tokens at rest (production)                          |
| `TEST_GARMIN_OAUTH_CLIENT_SECRET` | secret | Garmin OAuth client secret (test; optional, leave empty for synthetic mode)                 |
| `PROD_GARMIN_OAUTH_CLIENT_SECRET` | secret | Garmin OAuth client secret (production)                                                     |
| `TEST_GARMIN_WEBHOOK_TOKEN`       | secret | Secret path token for Garmin push URLs (test; optional)                                     |
| `PROD_GARMIN_WEBHOOK_TOKEN`       | secret | Secret path token for Garmin push URLs (production)                                         |
| `PROD_GARMIN_OAUTH_CLIENT_ID`     | var    | Garmin OAuth client ID (production, non-secret)                                             |
| `PROD_GARMIN_OAUTH_REDIRECT_URI`  | var    | Registered Garmin OAuth callback URL (`https://killingit.hovland.co/oauth2`)                |
| `TEST_LLM_CREDENTIALS_KEY`        | secret | Passphrase for encrypting the OpenRouter API key at rest (test)                             |
| `PROD_LLM_CREDENTIALS_KEY`        | secret | Passphrase for encrypting the OpenRouter API key at rest (production)                       |
| `TEST_VITE_SENTRY_DSN`            | secret | Sentry DSN for the test web build (`killingit-web`)                                         |
| `PROD_VITE_SENTRY_DSN`            | secret | Sentry DSN for the production web build (`killingit-web`)                                   |
| `SENTRY_AUTH_TOKEN`               | secret | Sentry org auth token for source-map upload (org-scoped)                                    |
| `SENTRY_ORG`                      | var    | `killing-it`                                                                                |
| `SENTRY_PROJECT`                  | var    | `killingit-web`                                                                             |
| `AUTH0_DOMAIN`                    | var    | Auth0 tenant domain (`dev-5qhhcjppmcpsomq0.us.auth0.com`); non-secret                       |
| `AUTH0_CLIENT_ID`                 | var    | Auth0 SPA client ID (`killingit-web`); non-secret (public by design for a SPA)              |
| `AUTH0_AUDIENCE`                  | var    | API audience `https://api.killingit.hovland.co`                                             |
| `AUTH0_ISSUER`                    | var    | Auth0 tenant issuer (domain + trailing slash); non-secret                                   |

The production deploy job also requires an approval gate (or
protected-environment rule) in the repo settings to make the manual step real.

**Garmin OAuth and push**

Production uses the Garmin Connect Developer Program app with one registered
OAuth redirect URI (`https://killingit.hovland.co/oauth2`). Configure
`PROD_GARMIN_OAUTH_CLIENT_ID`, `PROD_GARMIN_OAUTH_REDIRECT_URI`,
`PROD_GARMIN_OAUTH_CLIENT_SECRET` and `PROD_GARMIN_WEBHOOK_TOKEN`. In Garmin's
API tools, point every enabled push summary type at
`https://<production-api-host>/api/garmin/webhook/<PROD_GARMIN_WEBHOOK_TOKEN>`.
Test has no Garmin app and runs with `GARMIN_SYNTHETIC_DATA=true`; its Garmin
OAuth and webhook secrets may stay empty.

Set the `*_GARMIN_CREDENTIALS_KEY` / `*_LLM_CREDENTIALS_KEY` repo secrets to
long random values (e.g. `openssl rand -hex 32`); changing one makes previously
stored ciphertext unreadable, so reconnect Garmin or re-enter the OpenRouter key
afterwards.

**Cloudflare DNS — `hovland.co`**

Point both hostnames at Cloudflare Pages:

- `killingit-test.hovland.co` → `killingit-web-test`
- `killingit.hovland.co` → `killingit-web-prod`
