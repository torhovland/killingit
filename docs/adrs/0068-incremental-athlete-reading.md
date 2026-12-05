# ADR 0068: Read the athlete's text incrementally with a watermark and provenance

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** torhovland
- **Related:** ADR 0067, `docs/specs/incremental-athlete-reading.md`,
  `docs/specs/coach-input-signals.md`, `docs/specs/body-metrics.md`,
  `docs/specs/athlete-events.md`, `docs/specs/threshold-metrics.md`,
  `docs/specs/daily-measurements.md`

## Context

`athlete_reading` sent every profile answer, activity comment, manual activity,
weekly note, period-review comment and answered coach question on every run, and
then replaced the stored user-sourced measurements and every athlete event from
its complete answer. A comment that stated no measurement or event still cost a
27-second, $0.034 completion that re-derived 23 statements and 6 events.

The delete-all writers made that correctness simple: the answer was
authoritative, so an edited or removed statement disappeared because it was not
returned. Any incremental version has to keep that self-healing property.

## Decision

- A per-user watermark in `athlete_reading_state` records the newest athlete-text
  timestamp a successful reading consumed. It is independent of the plan's
  `coaching_inputs_updated_at`, because a plan save acknowledges the input even
  when the reading was skipped or failed.
- A read sends the entries newer than the watermark plus the whole profile (which
  is small and re-derived on every read). A first read, a plan rebuild and a
  read more than seven days after the last full read send everything.
- Each source entry has a stable id and the coach copies it into every statement
  and event. The three stored tables gain a nullable `reading_source`, and a
  delta read replaces only the values its sources produced. An orphan sweep
  removes values whose source entry no longer exists, so a deleted comment
  heals without a model call.
- A full read deletes every reading-produced value for the measure types it
  reports, every threshold measure it reports and every event, matching the old
  authoritative-answer behaviour. Garmin and coach values are never touched; a
  hand-entered body value survives a reconciliation unless the read reports the
  same measure and day.
- The watermark advances only after the model replied and every measurement and
  event write succeeded. A skipped or failed read leaves it behind, so the
  unread text is retried. Because the retry is a delta, it is a fraction of the
  old full read.
- A model that omits a source id gets `unattributed`, which a delta never
  deletes. That value is healed only by the periodic full reconciliation.

## Alternatives considered

- **Keep the full read and rely on the reply signal.** It removes the call for a
  comment with no measurement, but any comment that does state one still pays
  for the whole history, and a false positive pays the full price.
- **Have the reply extract the values instead of a separate reading.** ADR 0067
  rejects coupling the short reply to the extraction contract.
- **Hash each source text and skip unchanged entries.** It avoids re-reading an
  unchanged long text, but it still sends every entry unless combined with a
  watermark, and it cannot attribute the returned values to their source.
- **Delete everything the reading did not return.** It is the current
  authoritative-answer behaviour and cannot work on a delta, where the coach
  never sees the older text.
- **Delete the value when a re-read source no longer produces it, without
  provenance.** The writer cannot tell which stored row came from which entry,
  so an edit would either delete nothing or delete another entry's value.

## Consequences

- A comment that adds a weigh-in and a race sends one comment and the profile
  instead of the whole history, and its stored values are merged beside the
  others.
- Editing an entry replaces its own values, including deleting a value the new
  text no longer states; deleting the entry removes them on the next reading
  without a model call. A measure type a full read reports nothing about keeps
  its stored values until a later read mentions it, as before.
- The three tables grow one nullable text column, and the reading result grows a
  nullable `source` field. Both are internal; no wire contract changes.
- The first read after deployment is a full read, so existing accounts keep
  their values. Rows written before provenance existed carry no reading source
  and are left out of the reconciliation, so they survive unless the read reports
  the same measure and day.
- A reply-vetoed input is deferred, not dropped: it is read by a later run as a
  cheap delta. This closes the gap where a failed reading could be lost once the
  plan acknowledged its input.
