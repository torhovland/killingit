# Spec: Coach input signals for analysis and reading

- **Status:** Accepted (implemented)
- **Date:** 2026-12-01
- **Issue:** #688 (incremental reading follow-up)
- **Related:** `docs/specs/coach-feedback-and-program-review.md`,
  `docs/specs/body-metrics.md`, `docs/specs/athlete-events.md`,
  `docs/specs/coach-questions.md`, `docs/specs/plan-refresh-judgement.md`,
  ADR 0067.

## Goal

Stop paying for two model calls that a comment does not need. An activity
analysis is a review of the recorded workout, not of the athlete's later
comment, and a comment with no measurement or dated event does not need the
separate athlete reading. The coach reply already reads the input, so it reports
the two signals the later phases need in the same completion.

## Scope

### In scope

1. **The activity analysis is workout-only.** A stored analysis is reused
   regardless of the athlete's comment. It is regenerated only when the reply
   that read the comment says the comment materially changes how the workout
   should be read (for example, the athlete was ill or injured, stopped early,
   the recording or power data was wrong, or the effort was not what the numbers
   suggest). That regeneration includes the comment.
2. **The reply reports two internal signals.** Every coach reply and every
   batched activity-comment reply carries `athleteReadingNeeded` and
   `analysisRegenerationNeeded` beside `planChangeScope`. They are parsed from
   the same JSON contract and are not exposed to the web app.
3. **The reading is gated by the reply.** A plan run skips `athlete_reading`
   when the reply said the new text needs no reading and no profile answer
   changed. A missing or failed reply leaves the signal undefined, so the
   reading fails open. A changed profile answer always runs the reading because
   no reply reads the profile.
4. **A material comment re-reads its workout.** The reply phase collects the
   activity ids whose reply set `analysisRegenerationNeeded`, and the plan phase
   passes them to the analysis pass. The pass waits for an incompatible
   in-flight dashboard pass instead of joining it, so the re-read is not lost.
5. **A comment clears its pending activity question.** The old analysis may
   have asked for information the comment has now supplied. The comment route
   clears the pending question after saving, independently of whether the
   workout review is regenerated.

### Out of scope

- Persisting the signals on `coach_replies` or making a failed run retry a
  regeneration. The signals belong to the run that read the input; the next run
  still has the comment, the reply and the original analysis in its context.
- ~~Making `athlete_reading` incremental.~~ Implemented next in
  `docs/specs/incremental-athlete-reading.md`, which sends only the unread text
  and merges by provenance; see ADR 0068.
- Changing the plan-change scope or when a plan completion runs.

## Behaviour

### Reply contract

The single and batched reply JSON gain:

```json
{
  "reply": "string",
  "planChangeScope": "none | day | week | block | season",
  "athleteReadingNeeded": true,
  "analysisRegenerationNeeded": false
}
```

`athleteReadingNeeded` is true when the input states body weight, body-fat
percentage, a threshold value, or a dated goal, event, trip or commitment; it is
false for praise, thanks, a question, a feeling or other context. The reply does
not extract the value.

`analysisRegenerationNeeded` is true only for an activity comment that changes
how the recorded workout should be read. It is false for ordinary feedback, a
comment that agrees with the analysis, and every weekly note, manual activity,
week review and block review comment.

A missing or malformed reading signal fails open to true. A missing or
malformed analysis signal stays false, so a model that omits it does not
re-bill every workout review. A one-off quick question reports both false
because it never starts a run.

### Analysis freshness

The analysis prompt still accepts an optional comment, but the ordinary pass
passes null. Only an id in the run's `reanalyzeActivityIds` set regenerates a
cached analysis, and that pass passes the athlete's comment. An activity with
no cached analysis is generated once without a comment unless the reply also
asked for its re-analysis.

An edited comment always re-reads its workout with the edited text, because the
edit can remove or change what made the original reading material.

The analysis's own `planChangeScope` still drives an activity-driven plan
refresh for a newly analysed workout. The comment's plan-change judgement comes
from the reply, so removing comment-based regeneration does not drop a
plan-changing comment.

### Reading freshness

`syncAthleteReadingIfChanged` still first checks whether the stored plan has
read the current athlete text. If it has not, it skips the reading when the
caller's combined signal is false and the profile answers are unchanged. The
combined signal is true if either the route's reply or the coach run's reply
phase said reading is needed. A failed comment batch, a missing reply, or no
reply path leaves it undefined, which runs the reading as before. Editing an
activity comment, manual activity, weekly note or review comment always runs the
reading because an edit can remove a measurement or event the new text no
longer states.

A skipped reading no longer re-reads all history on the next input. The
incremental reading now keeps a watermark that advances only after a successful
read, so a skipped or failed input stays unread and a later reading sends it as
a cheap delta. See `docs/specs/incremental-athlete-reading.md`.

### Activity question

A comment is newer information than the analysis's clarification question.
Saving or editing a comment clears any pending question about that activity
before the run starts. A failure to clear is logged and does not fail the save.

## Data model and API impact

None. The signals are internal run arguments, not columns or wire fields. The
existing `coach_replies`, `activity_analyses`, `activity_comments` and
`coach_questions` tables are unchanged.

## Acceptance criteria

1. A comment that agrees with the analysis leaves the stored analysis unchanged;
   the plan and reply prompts still see the original analysis, the comment and
   the coach reply.
2. A comment whose reply sets `analysisRegenerationNeeded` regenerates that
   activity's analysis with the comment in the prompt, even when the dashboard
   is already running an analysis pass for the day.
3. A comment whose reply sets `athleteReadingNeeded: false` does not call
   `athlete_reading`; a comment with true, a missing reply or a failed reply
   does.
4. A changed profile answer runs the reading even when the reply signal is
   false.
5. Saving or editing a comment clears the pending question about that activity;
   a rejected second comment does not.
6. A material comment whose activity has no stored analysis still gets an
   analysis that includes the comment.
7. Editing a comment re-reads its workout with the edited text and runs the
   reading, so a removed measurement or event does not stay stored.
8. `bun run typecheck`, `bun run lint`, `bun run format`, `bun run check:unused`
   and `bun run test` pass.
