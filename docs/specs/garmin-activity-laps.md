# Garmin activity laps

## Goal

Give the coach the athlete's recorded lap/interval structure — per-lap duration,
distance, average and maximum power, average and maximum heart rate, average
speed/pace, cadence and elevation — so it can judge whether an interval or
tempo session was actually executed as prescribed, and show that structure on
the activity card.

The official Garmin Activity Details push includes a `laps` list with each
lap's start time and a downsampled timeseries; the app maps that list into the
shared lap shape so interval structure reaches the coach and the activity card.

## Scope

- Map Garmin's Activity Details `laps` list into a bounded `laps` array on the
  shared activity summary.
- Feed lap averages to every prompt that answers the athlete about a recorded
  workout: activity analysis and the plan/reply context.
- Show a collapsible per-lap table on the Activity card, next to the recorded
  samples table.
- Stored on the activity row's existing `laps` JSONB column.

Out of scope: Garmin's aggregate fastest-split summary fields and per-sample
lap assignment.

## Data model

`packages/shared/src/activity.ts` gains:

```ts
export const activityLapSchema = z.object({
  index: z.number().int().nonnegative(),
  type: z.string().trim().min(1).optional(), // ACTIVE / REST / interval / …
  startTime: z.string().datetime().optional(),
  distance: z.number().nonnegative().optional(), // metres
  movingTime: z.number().nonnegative().optional(), // seconds
  elapsedTime: z.number().nonnegative().optional(), // seconds
  averageHeartRate: z.number().nonnegative().optional(),
  maxHeartRate: z.number().nonnegative().optional(),
  averagePower: z.number().nonnegative().optional(),
  maxPower: z.number().nonnegative().optional(),
  averageSpeed: z.number().nonnegative().optional(), // m/s
  averageCadence: z.number().nonnegative().optional(),
  totalElevationGain: z.number().optional(), // metres
});
```

`activitySummarySchema` gains `laps: z.array(activityLapSchema).optional()`.
Absent means "no laps recorded", which is different from an empty list. A single
lap only restates the whole activity, so it carries no interval structure: the
mapper drops it and consumers ignore a one-element list.

## Push mapping

`mapLaps` in `apps/api/src/garmin/push/mapping.ts` maps each documented
Activity Details lap object's `startTimeInSeconds` to an ISO-8601 `startTime`
and assigns a 1-based `index`. A single lap is the whole activity restated, so
the list is attached only when at least two laps exist. Additional lap metrics
remain optional on the shared `activityLapSchema`; the rebuilt activity keeps
the stored lap details when a summary-only push arrives.

Cadence follows the shared display rule in `packages/shared/src/activity.ts`:
samples use the channel for their sport and are never doubled by the app. See
`docs/specs/cadence-units.md` and ADR 0056.

## Prompt rendering

`formatLaps` in `apps/api/src/llm/activityContext.ts` renders one line per lap:

```
Recorded laps:
- 1 (warmup): 10:00, 3.05 km, avg 180 W, 135 bpm
- 2: 4:00, 1.20 km, avg 350 W, max 420 W, 4:00/km, 168 bpm
```

Only recorded values are listed; speed is rendered as pace for pace sports, and
cadence uses the sport's unit. At most 40 laps are shown, with a count line when
more were recorded. A single lap is ignored everywhere, so a session without
real lap structure reads exactly like an activity with no laps. The block is
part of `formatActivitySummary`, so the activity analysis receives it, and
`formatActivity` adds a compact one-line lap summary to the plan and reply
context.

## Acceptance criteria

1. An Activity Details `laps` list maps to normalized laps; a single-lap result
   is treated as no laps.
2. A summary-only push preserves the stored laps on the activity row.
3. The activity analysis prompt contains the lap table; the plan context
   contains a compact lap line.
4. The Activity card shows a collapsible lap table when laps exist, and nothing
   when they do not.
5. `bun run typecheck`, `bun run lint`, `bun run format` and `bun run test`
   pass.
