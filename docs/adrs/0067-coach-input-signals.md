# ADR 0067: Let the reply decide whether a comment re-reads the workout or the athlete text

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** torhovland
- **Related:** ADR 0004 (OpenRouter), ADR 0029 (judge plan change with the
  coach analysis), `docs/specs/coach-input-signals.md`,
  `docs/specs/coach-feedback-and-program-review.md`,
  `docs/specs/body-metrics.md`, `docs/specs/coach-questions.md`,
  `docs/specs/plan-refresh-judgement.md`

## Context

Saving one activity comment started a coach run with three model calls:

1. the reply to the comment;
2. a regenerated activity analysis, because the comment was newer than the
   cached analysis;
3. the athlete reading, because the comment was new athlete text.

The plan and reply prompts already render the original analysis, the comment and
the coach's reply together, so the regenerated analysis was mostly a second
opinion. The reading re-read every profile answer, comment, manual activity,
weekly note, review and coach-question answer to replace the stored series; on a
comment with no measurement or event it re-derived 23 statements and 6 events
for no change.

The reply already reads the input with the same plan and training context the
analysis uses. Asking it for two internal signals costs a few output tokens and
avoids two calls that would otherwise repeat the same reading.

## Decision

- An activity analysis reviews the recorded workout. A comment does not make it
  stale. The reply's `analysisRegenerationNeeded` signal, returned only when the
  comment materially changes how the workout should be read, asks for a
  regeneration of that activity with the comment in the prompt.
- Every reply also returns `athleteReadingNeeded`, true when the input states a
  measurement or a dated event. The plan run skips `athlete_reading` only when
  the signal is explicitly false and no profile answer changed. A missing or
  failed signal runs the reading, so a model that ignores the field cannot drop
  a measurement.
- A missing or malformed analysis signal means no regeneration. The original
  analysis, the comment and the reply remain in the prompt context, so the
  cost-saving choice cannot lose the comment.
- The signals are run arguments, not stored columns. A failed run leaves the
  comment, the reply and the original analysis in place; a later run still has
  the context even though it does not retry the regeneration.
- A saved or edited comment clears the pending clarification question about its
  activity, preserving the part of the old re-analysis behaviour that the
  comment makes stale.
- `athlete_reading` remains a full-history read when it runs. Making it
  incremental needs a reading watermark and merge/provenance writes, and is
  tracked separately in #688.
- A skipped reading no longer re-reads every earlier comment on each new input,
  so a reading that failed after its input was acknowledged is healed by the
  next reading that actually runs, not by the next unrelated input. The
  watermark and retry in #688 close that gap.

## Alternatives considered

- **Keep regenerating the analysis for every comment.** It keeps the card
  narrative in step with the comment, but the comment and reply are already
  shown beside it and the plan prompts already carry all three. The second
  completion also duplicates the reply's plan-change judgement.
- **Have the reply extract the measurements and events directly.** It would
  remove the separate call for the current input, but it couples a short voice
  reply to the extraction contract, enlarges the batched response, and still
  cannot replace the historical read. The signal keeps extraction in its own
  prompt.
- **Store the flags on `coach_replies` and use them on every later plan run.**
  Robust against a failed run, but it needs a migration, a reading watermark to
  avoid re-reading old inputs, and a retry policy. The immediate run arguments
  are enough for this change; #688 owns the durable version.
- **Regenerate only when the reply's `planChangeScope` is non-none.** A
  material correction to how a workout reads can be context-only for the plan,
  and a plan-changing comment can still leave the workout review valid, so the
  two decisions are separate.

## Consequences

- A comment with no measurement or event now costs one reply completion instead
  of three, and the dashboard sees the reply while the plan phase runs.
- A comment that says it was easier or harder than the analysis thought leaves
  the original analysis in place unless the reply asks to re-read the workout.
  The card still shows the comment and the reply, and the plan prompt still sees
  all three.
- A comment that contains a measurement or event still runs the reading; a
  model that omits the signal also runs it. The saving is reliable only when the
  reply explicitly says the text needs none.
- The reply contract grows by two fields; the single and batched prompts and
  their Zod schemas are tested together as before.
