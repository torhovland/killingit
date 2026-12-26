# Spec: Garmin daily health and recovery metrics

- **Status:** Accepted (implemented)
- **Date:** 2026-12-26
- **Related:** `docs/specs/garmin-activity-integration.md`,
  `docs/specs/training-load.md`, `docs/specs/coach-plan-prompts.md`,
  `docs/specs/coach-reply-context.md`, ADR 0070.

## Goal

Receive Garmin's daily health, sleep and recovery summaries through the
official push webhook, store them as a dated time series, and give every
coaching prompt a small curated summary of the athlete's recent recovery.

## Scope

1. The Garmin push webhook maps `dailies`, `sleeps`, `hrv`, `stressDetails`,
   `userMetrics`, `pulseox` and `allDayRespiration` summaries to the metric
   keys below and upserts them into `athlete_daily_metrics` for the summary's
   calendar date.
2. `bodyComps` summaries map to `athlete_metrics` through the existing
   body-metric store, preserving user-entered precedence.
3. Updates replace earlier values for the same metric and date; tentative sleep
   summaries and out-of-range values are ignored.
4. A curated `formatDailyHealthContext` summary (latest value, 7-day average,
   and change from the previous week, for the last 14 days) is part of the
   plan, reply, period-review and activity-analysis prompts. The summary is
   filtered to the date being discussed.
5. The Fitness page's Today panel lists the newest value of every stored daily
   metric in two columns: a general column and a `Sleep` column. Below the body
   chart, a `Recovery and sleep` section charts resting heart rate, Body
   Battery high, sleep score and stress, and a stacked sleep-stage chart whose
   deep, light and REM areas add up to sleep duration.
6. The app reads the last 42 days ending today for prompt context
   (`DAILY_HEALTH_WINDOW_DAYS` in `apps/api/src/metrics/dailyMetrics.ts`).

## Out of scope

- Epochs, intraday HR/stress/Body Battery arrays, HRV status bands and
  baselines, training status/load balance, fitness age, hydration/nutrition,
  blood pressure and menstrual data.
- Pulling or backfilling historical Garmin data; push delivery is the only
  ingestion path.

## Data model

`athlete_daily_metrics`:

| Column       | Type              | Notes                                     |
| ------------ | ----------------- | ----------------------------------------- |
| `id`         | serial            | Primary key                               |
| `user_id`    | integer           | FK to `users`, cascade delete             |
| `metric`     | text              | Stable key from the shared metric catalog |
| `date`       | text `YYYY-MM-DD` | Calendar date                             |
| `value`      | double precision  | Numeric value in the catalog's unit       |
| `source`     | text              | `garmin`                                  |
| `created_at` | timestamptz       |                                           |
| `updated_at` | timestamptz       |                                           |

Unique on `(user_id, metric, date)`. The old `garmin_daily_sync` watermark
table was dropped by migration `0068`; push delivery needs no backfill
watermark.

## Metric mapping

| Push summary        | Stored metrics                                                                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dailies`           | `resting_heart_rate`, `steps`, `active_calories`, `stress`, `intensity_minutes` (moderate minutes + 2 × vigorous minutes)                                                               |
| `sleeps`            | `sleep_duration` (duration minus awake), `deep_sleep`, `light_sleep`, `rem_sleep`, `awake_sleep`, `sleep_score`, `respiration` and `spo2` averages; `*_TENTATIVE` summaries are ignored |
| `hrv`               | `hrv` from `lastNightAvg`                                                                                                                                                               |
| `bodyComps`         | `athlete_metrics` weight/fat through `recordGarminBodyMetrics`                                                                                                                          |
| `stressDetails`     | `stress` average and `body_battery_high` / `body_battery_low` from the offset maps                                                                                                      |
| `userMetrics`       | `vo2max`, `vo2max_cycling`                                                                                                                                                              |
| `pulseox`           | `spo2` average of the offset values                                                                                                                                                     |
| `allDayRespiration` | `respiration` average of the epoch values                                                                                                                                               |

A summary without a `calendarDate` takes the local date derived from its UTC
start time and device offset. Values are validated against plausible ranges
before storage; an unknown shape stores nothing rather than a wrong number.

## Metric catalog

`resting_heart_rate` (bpm), `sleep_duration` (min), `sleep_score`,
`deep_sleep` (min), `light_sleep` (min), `rem_sleep` (min), `awake_sleep`
(min), `hrv` (ms), `spo2` (%), `respiration` (breaths/min), `stress`,
`body_battery_high`, `body_battery_low`, `steps`, `active_calories` (kcal),
`intensity_minutes` (min), `training_readiness`, `recovery_time` (min),
`vo2max` and `vo2max_cycling` (ml/kg/min).

`training_readiness` and `recovery_time` remain in the catalog for stored
history; the current Garmin push summary list does not deliver them.

## Acceptance criteria

1. Push summaries map to the metrics above, omit unrecorded values and ignore
   tentative sleep or out-of-range values.
2. Values are upserted into `athlete_daily_metrics`; body composition values go
   through the body-metric store and keep user precedence.
3. A curated summary appears in the plan, reply, period-review and activity
   analysis prompts, filtered through the relevant date.
4. Unit tests cover health mapping, storage and prompt formatting, and
   integration tests cover a pushed health summary.
5. Quality gates pass.
