# Spec: Upload FIT activity files

- **Status:** Accepted (implemented)
- **Date:** 2026-12-26
- **Related:** `docs/specs/activity-store.md`,
  `docs/specs/activity-deletion.md`,
  `docs/specs/garmin-activity-integration.md`,
  `docs/specs/web-api-request-parsing.md`, `docs/specs/privacy-policy.md`.

## Goal

Let an athlete import activities recorded before their Garmin integration was
set up by uploading one or more FIT files from the top of the Activities page,
beside the manual activity feature. Only FIT is accepted: GPX and TCX exports
lack important data such as power, full samples, laps and strength sets, so the
upload explains why other formats are refused instead of importing partial
workouts.

## Scope

### In scope

1. A server-side FIT decoder that validates the header, magic bytes and CRC
   when present, reads little- and big-endian definitions, compressed timestamp
   headers, standard and developer fields, and maps activity, session, lap,
   record, event, sport and strength-set messages into the shared `Activity`
   shape.
2. A deterministic numeric activity id derived from the file bytes in a
   reserved range above Garmin ids and below `Number.MAX_SAFE_INTEGER`, so
   re-uploading the same file updates its one row.
3. Stored activities record their source: `garmin` for push deliveries and
   `upload` for uploaded FIT files. A deleted upload leaves an `upload`
   tombstone and is not re-imported by uploading the same file again.
4. One multipart endpoint, `POST /api/coaching/activities/upload`, accepting one
   or more files in any form field (the web app uses `files`) with the standard
   `today` and optional `timezone` query. It returns the imported activity
   summaries and per-file failures, and triggers a plan revision when at least
   one file imported.
5. A web upload card at the top of the Activities page, above the manual
   activity form: a multiple-file FIT picker, a busy state, an imported count
   and each failed filename with its reason. A successful import reloads the
   activity feed so the new rows appear and are analysed when an LLM is set up.
6. The raw uploaded file is processed in memory and never stored or logged;
   only the parsed activity data (summary, bounded sample preview, route, laps
   and strength sets) is kept.

### Out of scope

- GPX, TCX or other file formats.
- Editing an uploaded activity or manually merging duplicates beyond re-saving
  the same file id.
- Background upload jobs or progress bars; files are processed in the request.
- Garmin's Activity Files push delivery or historical Garmin backfill.
- Changing the activity feed, analysis, training-load or calendar contracts.

## Behaviour

### FIT parsing

- A file must have a 12- or 14-byte header with `.FIT` at offset 8. The
  declared data length must fit inside the file. A 14-byte header's non-zero CRC
  and a file CRC when present are verified; a mismatch is rejected.
- Session `start_time`, `sport`, `sub_sport`, elapsed and timer time, distance,
  speeds, heart rate, power, normalized power and ascent supply the summary.
  Missing summary fields fall back to records: start time, distance, duration,
  ascent, average/max speed, heart rate and power.
- Record samples map latitude/longitude semicircles to degrees, altitude
  (`value / 5 - 500`), heart rate, cadence, distance, speed, power and
  temperature. Running, walking and hiking cadence is doubled from per-leg
  strides to steps per minute; cycling rpm and rowing/swimming strokes stay as
  recorded.
- Laps map start time, distance, timer/elapsed time, heart rate, power, speed,
  cadence and ascent, and only more than one lap is treated as lap structure.
- Strength sets map active/rest type, start time, duration, repetitions, weight
  (raw / 16 kg) and exercise categories.
- The sport and sub-sport map to the lower-case activity type strings the app
  already uses (`road_biking`, `trail_running`, `lap_swimming`,
  `strength_training`, and so on). The activity name is the readable form of
  that type, for example `Road biking`.

### Upload endpoint

- Reject a request with no files, more than 50 files, any file over 20 MB, or
  more than 25 MB in total with a `400 bad_request`.
- Process every file independently: a valid file is stored even when another in
  the same batch fails. An invalid or non-FIT file, a GPX/TCX file, or a
  previously deleted upload produces a failed entry with its filename and a
  clear reason.
- A successful response is `{ imported: ImportedActivityFile[],
failed: RejectedActivityFile[] }`, where each imported entry carries
  `filename`, `id`, `name`, `type` and `startDate`.
- The route validates `today` and `timezone` with the shared query schema and
  only triggers plan generation after at least one activity was stored. A
  trigger failure is logged and does not discard the successful import.

### Web UI

- The card sits first in the Activities page, before the manual activity form.
  It has the heading `Import FIT activity files`, explains the `.fit`
  requirement, and opens a multiple-file picker limited to `.fit` files.
- Selecting files starts the upload immediately. While it runs the button is
  busy and disabled; afterwards the card reports `Imported N activities.` and
  lists every failed filename with its message, or the request error.

## Data model / API impact

- Migration `0069_nebulous_sumo.sql` adds `activities.source` (`garmin` or
  `upload`, default `garmin`) with its check constraint and extends
  `activity_deletions.source` with `upload`.
- `packages/shared/src/activity.ts` adds `importedActivityFileSchema`,
  `rejectedActivityFileSchema` and `activityFileUploadResponseSchema`.
- `apps/api/src/fit/parseFit.ts` decodes FIT; `apps/api/src/fit/mapFitActivity.ts`
  maps it and derives the uploaded id.
- `apps/api/src/coaching/activityStore.ts` gains `recordUploadedActivity`, and
  `apps/api/src/coaching/deletions.ts` chooses a tombstone source from the
  stored row.
- `apps/api/src/routes/coaching/activityUpload.ts` owns the upload route.
- `apps/web/src/activities/ActivityFileUpload.tsx` and
  `apps/web/src/activities/useActivityUpload.ts` own the UI and upload request;
  `apps/web/src/fetchAuthed.ts` accepts a `formData` request body.
- The privacy policy lists uploaded FIT activity files and states that the raw
  file is not kept as a separate stored file.

## Acceptance criteria

1. Uploading one or more valid FIT files adds their activities to the feed with
   summary, samples, route, laps and strength sets, and re-uploading the same
   file does not duplicate it.
2. Invalid, non-FIT, GPX and TCX files are reported per filename while valid
   files in the same batch still import.
3. A deleted uploaded activity disappears and stays deleted when the same file
   is uploaded again.
4. Uploaded rows are stored with source `upload`; Garmin rows stay `garmin`;
   account deletion cascades both.
5. The upload card appears at the top of the Activities page before the manual
   activity form, supports selecting multiple `.fit` files, and shows imported
   and failed outcomes.
6. The raw file bytes are not retained or logged and the privacy policy
   describes the upload data.
7. Typecheck, lint, format, unused-export check, unit tests, database
   integration tests and build pass.

## Testing

- Unit tests for FIT parsing and mapping cover little- and big-endian files,
  compressed timestamps, samples (coordinates, altitude, cadence doubling,
  power, temperature), laps, strength sets, stable ids, CRC and format errors.
- Route tests cover a mixed valid/invalid batch, GPX/TCX refusal, deleted
  tombstones, query validation, the trigger, and per-file reporting.
- Integration tests cover the uploaded source column and upload tombstone.
- Web tests cover the upload hook's multipart request and results, the upload
  card's multiple-file picker and states, and its placement above the manual
  activity form.
