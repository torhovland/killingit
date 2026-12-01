# Spec: Incremental athlete reading

- **Status:** Accepted (implemented)
- **Date:** 2026-12-01
- **Issue:** #688
- **Related:** `docs/specs/coach-input-signals.md`, `docs/specs/body-metrics.md`,
  `docs/specs/athlete-events.md`, `docs/specs/threshold-metrics.md`,
  `docs/specs/daily-measurements.md`, `docs/specs/training-load.md`, ADR 0067,
  ADR 0068.

## Goal

A needed `athlete_reading` call should read only the athlete text that has not
been read yet. Today it sends every profile answer, activity comment, manual
activity, weekly note, review comment and coach-question answer, then replaces
the stored measurements and events from its complete answer. A comment with one
new weigh-in therefore re-derived the whole history.

## Scope

### In scope

1. A per-user reading watermark, separate from
   `coach_plans.coaching_inputs_updated_at`, recording the newest athlete-text
   timestamp a successful reading consumed.
2. A first, plan-rebuild and periodic full read, and a delta read for every
   other run.
3. Stable provenance for every stored measurement value and event: the source
   entry (kind and id) whose text produced it.
4. Merge writes that replace only the values produced by the sources the read
   re-read, plus an orphan sweep for a source that no longer exists.
5. A skipped, failed or superseded reading never advances the watermark, so the
   unread text is retried by the next reading.

### Out of scope

- Reading only the part of a long text that changed. An edited entry is re-read
  whole, because the edit can remove a value that was in the old text.
- Storing the raw LLM reply or a per-source hash of the text.
- Replacing a body metric or threshold measure that a _full_ read reports
  nothing about at all. The full read reconciles the measure types it reports,
  as before; a delta reconciles every source it re-read.
- Changing the `athleteReadingNeeded` reply signal itself.

## Data model

New table `athlete_reading_state`:

| column                     | type        | meaning                                        |
| -------------------------- | ----------- | ---------------------------------------------- |
| `user_id`                  | integer     | primary key, account reference, cascade delete |
| `watermark`                | timestamptz | newest athlete-text timestamp read             |
| `last_full_read_at`        | timestamptz | when a full reconciliation last completed      |
| `created_at`, `updated_at` | timestamptz | row timestamps                                 |

`watermark` is null until the first successful read. A full read sets it to the
newest input it contained (or the epoch when the athlete has no text), and
`last_full_read_at` to the read's completion. There is no row before an account
has been read.

`athlete_metrics`, `athlete_thresholds` and `athlete_events` gain a nullable
`reading_source` text column. It names the entry that produced the value, such
as `activity_comment:123`, `manual_activity:4`, `weekly_note:2026-10-27`,
`period_review:week:2026-10-20`, `coach_question:9`, `profile`, or
`unattributed` when the coach did not copy an id. Garmin, coach, hand-entered,
and pre-provenance rows leave it null.

## Behaviour

### Delta source

Every source entry has a stable id:

- the profile as a whole is `profile`;
- an activity comment is `activity_comment:<activityId>`;
- a manual activity is `manual_activity:<id>`;
- a weekly note is `weekly_note:<weekStartDate>`;
- a period review is `period_review:<kind>:<startDate>`;
- an answered coach question is `coach_question:<id>`.

A read sends:

- the whole profile, always, because it is small and its answers are re-derived
  whenever the profile changes;
- every entry whose `updatedAt` is newer than the watermark, plus any entry with
  no timestamp;
- the known-threshold list, when present.

A full read sends every entry. A first read, a run with no stored plan (a plan
rebuild), and a read whose `last_full_read_at` is null or older than seven days
is full. Every other read is a delta. The watermark is the newest `updatedAt`
the read consumed.

The profile's date is its newest answer date; an undated profile value is dated
there, exactly as before.

### Provenance and merge writes

The prompt shows each entry with its id and asks the coach to copy the id into
every statement and event it returns. The reading result schemas accept a
nullable `source`; a missing or unknown id is stored as `unattributed` and is
never deleted by a delta read.

A delta read replaces only what its own sources previously produced:

1. delete every stored value whose `reading_source` is one of the read entries;
2. delete every stored value whose `reading_source` names an entry that no
   longer exists (the orphan sweep, so a removed comment's value disappears
   without a model call);
3. insert the returned values, attributed to their source.

A full read deletes the reading-produced values of every measure type it
reports (body metrics and threshold measures) and every event, and inserts the
full answer. Garmin and coach values are never touched. A hand-entered body
value the read says nothing about is left alone; on a measure and day the read
reports, its value wins, as before.

Both writes remain one transaction with one batched insert per table, so a
failed write keeps the previous series and no reader sees an empty one. An
upsert never names one conflict target twice; a later statement for the same
measure and day wins.

Editing a comment, note, manual activity or review re-reads that entry whole, so
a value the new text no longer states is deleted. Removing the source entry
itself is healed by the orphan sweep on the next reading. A value the coach
missed for an entry that is not re-read is healed by the next full
reconciliation, as are rows written before provenance existed.

### Watermark discipline

The watermark advances only after the model replied and every metric, threshold
and event write succeeded. A model failure, a write failure, a superseded run,
or a skipped (`athleteReadingNeeded: false`) reading leaves it unchanged. The
unread entry therefore stays in the delta and is sent by the next reading.

Because the delta is small, retrying a reply-vetoed comment later is cheaper
than the old full read and removes the gap where a failed reading could be lost
once the plan had acknowledged its input.

A reading still skips when the reply says the new text states no measurement or
dated event and no profile answer changed. That skip is a deferral, not a loss:
the entry remains newer than the watermark.

## API impact

The reading result gains a nullable `source` on each statement and event. It is
an internal LLM contract, not a wire response; no public route changes. One
Drizzle migration adds the table and the three columns.

## Acceptance criteria

1. A comment that adds one measurement and one event sends only the new text
   (plus the small profile) and stores exactly those values without deleting
   earlier ones.
2. Editing a comment replaces the values it previously produced, including
   deleting a value the edited text no longer states.
3. A removed comment's values disappear on the next reading without a model
   re-read of the old text.
4. A failed or skipped reading does not advance the watermark; the next reading
   sends the unread text.
5. The first read, a plan rebuild and a read more than seven days after the last
   full read send the full history.
6. Garmin and coach values are never deleted or replaced by a reading; a
   hand-entered value survives a read that says nothing about its measure and
   day, and is replaced on a day the read reports.
7. Tests cover the delta source and watermark as unit tests, and the merge,
   provenance, orphan sweep and full-read trigger as database integration tests.
8. `bun run typecheck`, `bun run lint`, `bun run format`,
   `bun run check:unused` and `bun run test` pass.
