# Spec: Data sources, retention, export and deletion

- **Status:** Accepted (implemented)
- **Date:** 2026-12-26
- **Issue:** #704
- **Related:** `docs/specs/activity-store.md`, `docs/specs/garmin-activity-integration.md`,
  `docs/specs/llm-call-log.md`, `docs/specs/account-deletion.md`,
  `docs/specs/privacy-policy.md`

## Goal

Make every stored activity and metric traceable to its source, keep prompt logs
only for a bounded retention period while preserving cost totals, let athletes
export all their data and delete their account without contacting an operator,
and make Garmin disconnection and account deletion explicit about what happens
to synced and derived data.

## Data model

- `activities.source` records `garmin`, `upload` or `manual` (manual rows live
  in `manual_activities`, which now also records `source = 'manual'`), and
  `activities.device_model` records the recording device model when known. FIT
  uploads take the model from the FIT `file_id` product name; Garmin pushes
  without a documented model field keep the column null and views fall back to
  "Garmin". Existing rows keep their `garmin` source from migration 0069 and a
  null model.
- Metrics and thresholds already store `source` (`user`, `coach`, `garmin`),
  and daily health metrics store `source = 'garmin'`.
- AI output tables — `coach_plans`, `activity_analyses`, `coach_replies`,
  `period_reviews` and `coach_questions` — store a `sources` JSONB array of the
  input source kinds used: `garmin`, `upload`, `manual`, `athlete_text`,
  `weather` and `diet`. All Garmin-sourced and Garmin-derived data can be found
  with `sources @> '["garmin"]'::jsonb` on those tables and the source column
  on activity, metric and threshold rows.
- `llm_cost_daily` stores per-account, per-day, per-model, per-kind cost totals
  and call counts. It cascades with account deletion.

## Prompt-log retention

- Prompt text in `llm_calls` is kept for **30 days**. Older rows are pruned
  automatically by the server's retention pass (run at startup and every six
  hours).
- Pruning and cost roll-up share one transaction: old rows are deleted with
  `RETURNING`, grouped using the same routed-model and pricing rules as the
  cost view, and upserted into `llm_cost_daily`. A failure rolls back both, so a
  retry never double-counts.
- `GET /api/llm/costs` reads current prompt rows plus daily cost totals, so AI
  cost history survives pruning without retaining prompt text.
- Integration tests prove old prompt rows disappear, recent rows remain, cost
  totals remain and a repeated prune does not double-count.

## Garmin disconnect and deletion

- Disconnecting Garmin revokes the connection best-effort and deletes local
  tokens, OAuth states and queued pushes. Synced activities, health metrics and
  derived plans remain.
- Settings tells the athlete that synced and derived data remain after
  disconnecting and offers **Delete Garmin data** with a destructive
  confirmation. `DELETE /api/garmin/data` removes Garmin-sourced activities and
  their analyses, comments, replies, reviews and tombstones; Garmin daily,
  body and threshold metrics; Garmin push events; and plans, replies, reviews
  and questions whose recorded sources include Garmin (plus plan-companion
  totals when a plan is removed). Manual activities, uploaded FIT files,
  athlete-entered metrics, meals and settings stay.
- Account deletion revokes the Garmin connection first, then deletes the local
  account and all cascaded data. If revocation fails (or Garmin is not
  configured), the failure is logged and local deletion still completes; the
  athlete may need to remove the app manually in Garmin Connect.

## Self-service export

- `GET /api/me/export` requires authentication and returns one downloadable JSON
  document (`Content-Disposition`, `Cache-Control: no-store`) with the account
  profile, survey answers and adjustments, events, activities, analyses,
  comments, reviews, deletions, manual activities, notes, replies, reviews,
  questions, plans and plan companion rows, body/daily metrics, thresholds,
  food entries, LLM settings metadata (never the API key), Garmin connection
  metadata (never encrypted tokens), push metadata, prompt log rows and cost
  totals.
- Encrypted credentials and raw tokens are never included.
- Settings offers **Export your data**, which downloads the file under the
  server's filename.

## Privacy policy

The policy states the 30-day prompt retention, kept cost totals, source and
device-model tracking, Garmin disconnect behavior and deletion option, account
deletion's Garmin-first revocation, and the self-service export.

## Acceptance criteria

- Every activity and metric has a source, and Garmin-sourced and Garmin-derived
  data can be found with the documented queries.
- Prompt rows older than the retention period are deleted automatically, with
  cost totals preserved, proven by an integration test.
- An athlete can export all their data and delete their account from Settings
  without contacting the operator.
- Garmin disconnect tells the athlete what remains and offers deletion.
- No public API or connector exposes Garmin-sourced data.
