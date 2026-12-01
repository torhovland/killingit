# Threshold metrics per sport

## Goal

An athlete's threshold is a property of a sport, not only of cycling. The app
must capture and use any threshold measure the athlete states — FTP, threshold
heart rate, functional threshold pace, critical power, critical swim speed,
running stress score, and similar — for the sport it belongs to.

## Scope

- Store threshold measurements per sport, measure, and day, with a display
  label, unit, and kind (power, heart rate, pace, speed, stress, other).
- Read thresholds from the athlete's profile answers, comments, notes, manual
  activities, review comments, and answered coach questions.
- Ask which sport a threshold belongs to when the athlete does not say, and do
  not store the value until the answer identifies the sport.
- Show every known measure wherever FTP was shown before.
- Chart one estimated-threshold line per measure on the Fitness page.
- Score an activity with the threshold for its sport. Fall back to the
  existing best-effort duration estimate when the sport has no usable
  threshold.

## Data model

`athlete_thresholds` replaces FTP rows in `athlete_metrics`:

| column          | meaning                                                                       |
| --------------- | ----------------------------------------------------------------------------- |
| `sport`         | Canonical sport key, e.g. `cycling`, `running`, `swimming`.                   |
| `measure`       | Stable lower-snake key, e.g. `ftp`, `threshold_heart_rate`, `threshold_pace`. |
| `label`         | Short athlete-facing name, e.g. `FTP`.                                        |
| `unit`          | Display unit: `W`, `bpm`, `s/km`, `km/h`, or `points`.                        |
| `kind`          | `power`, `heart_rate`, `pace`, `speed`, `stress`, or `other`.                 |
| `source`        | `user`, `garmin`, or `coach`.                                                 |
| `date`, `value` | One dated value.                                                              |

A unique key on `(user_id, sport, measure, date)` lets a sport hold several
measures on the same day, such as cycling FTP and cycling threshold heart rate.
The migration copies existing cycling FTP points into the new table, and
migration `0054_cultured_dracula.sql` removes the stale `ftp` value from
`athlete_metrics`' metric check, moving any surviving row here first.

Storing a read is atomic. `recordAthleteMetricStatements` deletes the `user`
points of the reported measures and writes the new ones in one transaction,
using one batched insert per table; a failed write keeps the athlete's previous
values and no reader sees the series between the delete and the insert. A delta
read deletes only the points its own re-read sources produced (tracked by
`reading_source`), plus any point whose source entry no longer exists; a full
read deletes the reported measures' points as before. See
`docs/specs/incremental-athlete-reading.md`.
`recordCoachThreshold` likewise deletes the superseded coach estimates and
inserts the new one in the same transaction. A batch of plan estimates is
applied in one transaction: the earliest estimate of the batch removes the
stale coach projection after it, and every estimate is written by one insert.

The source precedence of every measured write is the conflict branch of that
insert: an upsert updates only a day whose stored source is not the stronger
one, so a `user` or Garmin measurement is never replaced and no read of the
stored day can race a concurrent writer.

The extractor returns dated statements with a `thresholds` array. A threshold
with a null sport is not stored; instead the coach asks which sport it is for.
Answered coach questions are included in later extraction input, so the value
is stored once the athlete answers.

## One timeline model

FTP is the cycling `ftp` power threshold, not a parallel data model. Every
caller loads and passes `ThresholdTimeline[]` built by `buildThresholdTimelines`;
the `ftpTimeline` selector returns the cycling FTP timeline and the small
`ftpBaselineAt` / `ftpWattsAt` / `ftpHistoryPoints` helpers read it. The plan's
FTP projection is itself a threshold timeline, so load, prompts, the Fitness
page, and activity analyses all read one representation.

`metrics/store.ts` exposes the stored threshold points and timelines through
`loadThresholdHistoryForUser`. There is no FTP-only load, no adapter that turns
an FTP timeline into a threshold timeline, and no `training/ftp.ts`.

## TSS

For an activity, the API derives its sport from the activity type and picks the
best available threshold for that sport and date:

1. `power` when normalized power is recorded;
2. `pace` or `speed` when distance and duration are recorded;
3. `heart_rate` when samples carry heart rate;
4. otherwise no measured score.

Pace/speed and heart-rate scores use the same scale as power TSS:
`hours × intensityFactor² × 100`, with the intensity factor being actual speed
over threshold speed or average heart rate over threshold heart rate. The
coach's TSS estimate and the duration fallback remain for activities that
cannot be measured.

## API and UI

- `GET /api/fitness` returns `thresholds: ThresholdHistorySeries[]`, one series
  per sport and measure.
- `GET /api/coaching/plan` returns the latest known threshold summaries.
- The Fitness page renames the chart to **Estimated threshold**, groups measures
  by unit, and gives each unit its own panel under one heading.
- Week, block, and season views show all known measures. The Day view shows only
  the measures for the session's own sport and none on a rest day. The Day view
  still shows the absolute FTP used to build a downloadable bike workout.

## Acceptance criteria

- Two measures for one sport are stored and displayed independently.
- A threshold for running does not score a cycling activity.
- A threshold stated without a sport is not stored until the athlete answers
  the question. The question shows the value in the athlete's unit, so a pace
  of 5:46 per km is asked as `5:46 /km`, never as `346 s/km`.
- An activity with no threshold for its sport still receives a best-effort TSS.
- The Day view lists only thresholds for that day's sport and none on a rest day.
- Existing cycling FTP points survive the migration.
- The stored threshold timelines are the single model passed to load, prompts,
  the Fitness page, and activity analyses; FTP is selected from them.
