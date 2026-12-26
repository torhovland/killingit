# Cadence units

## Goal

Show every recorded cadence in the unit the athlete expects, and make the
number agree with the label: total steps per minute for step-counted sports,
strokes per minute for rowing and swimming, and pedal revolutions per minute
for cycling.

## Rule

- A step-counted sport (run, jog, walk, hike) reports total steps per minute in
  the official Activity Details sample channel `stepsPerMinute`; the app stores
  it as-is.
- Rowing and swimming report strokes per minute through
  `swimCadenceInStrokesPerMinute`, already a total; they are never doubled.
- Cycling reports pedalling rpm (`bikeCadenceInRPM`); it is never doubled.
- `cadenceUnit(type)` in `packages/shared/src/activity.ts` is the single
  statement of the display unit. The sample table, the lap table, the activity
  card and the prompts append it; nothing else hard-codes `spm` or `rpm` for
  cadence.
- `STEP_CADENCE_PATTERN` lists the sports labelled steps or strokes per minute.
  It includes row and swim in addition to the step-counted markers because
  their stroke rate shares the spm unit.

## Scope

- Sample and lap normalization in `apps/api/src/garmin/push/mapping.ts`.
- The shared unit helper and the web and prompt renderers that use it.
- No database migration. Stored activities keep their values; newly pushed
  details carry the documented sample channels.

## Acceptance criteria

1. A step-counted activity's detail payload stores total steps per minute in
   its samples from `stepsPerMinute`.
2. A ride uses `bikeCadenceInRPM` and a swim uses
   `swimCadenceInStrokesPerMinute` unchanged.
3. A walk's cadence is labelled `spm` in the sample table, the lap table and the
   prompts, so the displayed number and unit agree.
4. `bun run typecheck`, `bun run lint`, `bun run format` and `bun run test`
   pass.

## Related

- `docs/specs/garmin-activity-integration.md`
- `docs/specs/garmin-activity-laps.md`
- ADR 0056
