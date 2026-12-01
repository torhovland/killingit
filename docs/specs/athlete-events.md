# Spec: Athlete goals and events

- **Status:** Accepted (implemented)
- **Date:** 2026-11-04
- **Related:** `docs/specs/calendar-page.md`,
  `docs/specs/coach-plan-lifecycle.md`, `docs/specs/athlete-question-answers.md`,
  `docs/specs/coach-reply-context.md`, `docs/specs/threshold-metrics.md`.

## Goal

Surface the dated goals and events the athlete states in their own words — a
race, a sportive, a trip, a dated target — on the Calendar page and on the Week
and Day plan tabs, and give the coach the same list when it plans.

## Scope

### In scope

1. One coach reading returns every dated goal or event in the athlete's survey
   answers, activity comments, manual activities, weekly notes, period review
   comments, and answered coach questions, together with the stated
   measurements from the same text.
2. A stored `athlete_events` list per account, merged by each successful
   reading (replaced wholly on a full read), newest first, so an event edited
   out of a comment disappears.
3. The stored events are added to the plan prompts, so the coach plans around a
   race, a taper, or a trip. A past race or goal is still shown, marked `past`,
   because it explains the season's history and the load that follows it; a
   past trip or appointment is not shown, because it is only a historical
   constraint.
4. `GET /api/calendar` returns each day's events and each Monday week's planned
   and completed time and TSS.
5. `GET /api/coaching/plan` returns the stored events, and the Day and Week tabs
   list the events that fall on or inside the day or week.
6. The calendar's week box shows completed and planned time and TSS.

### Out of scope (deferred)

- Creating or editing an event by hand. Every event comes from the athlete's own
  words; there is no event form.
- Repeating events (for example "every Tuesday").
- Reminders or notifications for an event.
- Showing an event that has already passed. The reading reports events from
  today onward, because a past event is normally already a recorded activity.

## Behaviour

### Reading

- The combined `athlete_reading` call runs before a plan generation and is
  fail-open: a model or database failure keeps the stored events and never
  blocks the plan. It reads only the text newer than the reading watermark, or
  the whole history on a full read; see
  `docs/specs/incremental-athlete-reading.md`.
- The source is the same athlete-authored text the metrics reading uses, plus
  every stored weekly note, not only the current week's note. Each entry carries
  the date it was written, a label naming where it came from, and a stable
  source id the coach copies onto each returned value.
- The reading returns `{ events, coachQuestion, modelsRemarks }`. A clarification
  question is stored like any other coach question.
- Each event has `startDate`, a nullable `endDate` (a one-day event has none), a
  short `title`, and a `kind`: `race`, `event`, `trip`, or `goal`.
- Only a date the athlete states or that is unambiguous against today's date is
  reported. A vague period such as "sometime in spring" is not a date. The
  reading never invents an event and never turns a coach-planned session or a
  recorded activity into one.
- A successful reading replaces the events produced by the entries it re-read,
  tracked by their `reading_source`, and sweeps an event whose source entry no
  longer exists. A full read replaces every stored event. So an event edited out
  of a comment is not returned and disappears, while an earlier comment's event
  survives a delta read. Future dates are kept; past dates are skipped.

### Calendar

- A day's events are attached to every day the event covers, so a three-day
  trip appears on all three days.
- Events extend the calendar's earliest and latest bounds, so a month the
  athlete mentions is reachable from the month picker.
- Each Monday week carries `stats`: planned minutes, planned TSS, completed
  minutes, and completed TSS.
  - Planned time and TSS come from the stored plan's workout sessions for that
    week: the session's duration and its `estimatedTss` (or projected load).
  - Completed time is the recorded elapsed time of imported activities.
  - Completed TSS is each imported activity's own `activityTss`, falling back to
    the day's load once per day on older payloads, plus a manual entry's
    estimated TSS. A manual entry carries no duration, so it adds no time.
- A week with no stored plan and no activity still carries zeroed stats, so
  every row shows a consistent box.

### Goal ledger

The stored events are the input to the season's structured goal ledger. The
season plan lists each dated race or goal in `goals` with a priority and target,
and every block carries the sub-goals that account for the goals still ahead.
Trips remain constraints rather than goals. See `docs/specs/goal-ledger.md`.

### Week and Day plan tabs

- The plan response carries the stored events.
- The Day tab lists every event whose range includes today's or tomorrow's date,
  above the session card.
- The Week tab lists every event whose range overlaps the week, above the
  session list.
- An event is shown with its kind, title, and date (or date range).

## Data model / API impact

Shared (`@killingit/shared`):

- `event.ts`: `athleteEventSchema`, `ATHLETE_EVENT_KINDS`, `eventCoversDate`,
  `eventOverlapsRange`, and `formatEventDates`; the combined
  `athleteReadingResultSchema` carries the events with the athlete's metric
  statements.
- `calendar.ts`: `calendarDaySchema.events`, `calendarWeekStatsSchema`, and
  `calendarWeekSchema.stats`.
- `plan.ts`: `coachPlanResponseSchema.events`.

API:

- `apps/api/src/db/schema.ts`: `athlete_events`.
- `apps/api/src/llm/athleteReadingPrompt.ts` and `athleteReading.ts`: the
  combined reading and its prompt.
- `apps/api/src/coaching/athleteReading.ts`: the source builder, the shared
  metric/event sync, and the fail-open paths.
- `apps/api/src/events/store.ts`: `loadAthleteEvents`,
  `recordAthleteEventReading` and `replaceAthleteEvents`.
- `apps/api/src/plans/trigger.ts`: runs the reading and passes the stored events
  into the plan context.
- `apps/api/src/llm/profileContext.ts`: renders the events, and
  `planContext.ts` composes them into every prompt that carries the athlete
  context.
- `apps/api/src/llm/promptRules.ts`: `ATHLETE_EVENT_RULES`, part of
  `PLAN_PROMPT_RULES`.
- `apps/api/src/calendar/buildCalendar.ts`: events per day, and the bounds they
  extend.
- `apps/api/src/routes/plan.ts`: events in the plan response.
- One Drizzle migration for `athlete_events`. The reading uses the
  `athlete_reading` prompt kind; the older `athlete_metrics` and `athlete_events`
  kinds remain for historical prompt-log rows.

## Acceptance criteria

1. A dated event stated in a survey answer or a comment is stored and shown on
   the calendar's matching day, on the Week tab of the week it falls in, and on
   the Day tab when it falls on today or tomorrow.
2. Editing or removing the statement removes the event after the next reading.
3. A model failure leaves the previously stored events untouched.
4. The calendar's week box shows completed and planned time and TSS.
5. The plan prompts receive the stored events.
6. Typecheck, lint, format, and tests pass.

## Testing

- API unit tests for the event source, the prompt, and the sync's replace and
  fail-open behaviour.
- Calendar route tests for event days, bounds, and week stats (planned and
  completed time and TSS).
- Plan route test for the events in the response.
- Web render tests for the calendar event chip, the week statistics, and the
  Day and Week event lists.
