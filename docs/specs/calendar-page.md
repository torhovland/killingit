# Spec: Calendar page

- **Status:** Accepted (implemented)
- **Date:** 2026-10-27
- **Related:** `docs/specs/fitness-page.md`,
  `docs/specs/coach-plan-lifecycle.md`, `docs/specs/training-load.md`.

## Goal

Give the athlete a month view of what they did and what the coach has planned:
recorded activities, planned workouts, rest days, block starts, and the end of
the season. Selecting an entry opens its full details, including the athlete's
comment, the coach's response, and the route map for outdoor activities.

## Scope

### In scope

1. An authenticated endpoint returning the calendar's sparse day data and the
   months it may show.
2. A `Calendar` page reachable from the account menu.
3. Month navigation with previous/next buttons, a month picker, and a Today
   button, bounded by the available data.
4. A month grid (Monday start, six weeks) showing imported and manual
   activities, planned workouts and rest days, block starts, and the season
   end.
5. A week overview box to the left of each Monday row, summarising that week's
   plan: its block, week number, focus, target load, workout count, and its
   completed and planned time and TSS.
6. A detail dialog for activities and planned sessions.
7. Dated goals and events the athlete stated, shown on the days they cover. See
   `docs/specs/athlete-events.md`.
8. Shared Zod schemas for the response and its entry types.

### Out of scope (deferred)

- Showing a detailed workout for every future day of the season. The stored
  plan only holds the current week and, after 18:00, the next week; later days
  appear as the coach plans each week. Season and block boundaries are shown
  for the whole season.
- Storing plan history. Past planned days that are no longer in the current or
  next week are represented by the activities the athlete recorded, not by the
  original plan session.
- Calendar editing, drag-and-drop, or creating activities from the page.
- Week, quarter, and year views.

## Behaviour

### Range

`GET /api/calendar?today=YYYY-MM-DD`

- `today` is required and must be `YYYY-MM-DD`.
- `earliestDate` is the earliest of the season start, imported activity dates,
  and manual activity dates. Without any of those it is `today`.
- `latestDate` is the latest of the season end, today, and the last planned
  session. Without a season it falls back to the last planned session or
  `today`.
- The page only allows months between those two dates; previous/next are
  disabled at the boundary and the month picker's `min`/`max` mirror them.

### Entries

- Imported activities use the stored activity rows, so the dialog shows the
  same analysis (or legacy program review), comment, coach reply, training load,
  and GPS route as the Activities page.
- Manual activities show their description, the coach's reply, and the
  coach's TSS estimate when one exists.
- Planned sessions come from the stored plan's current and next week. A rest
  day is shown as `Rest` and is not selectable. Planned sessions are hidden on
  past days, and on today when an activity has already been recorded.
- Calendar cards show a planned workout's duration in minutes only; the
  intensity and TSS stay in the detail dialog.
- A block's `startDate` gets a `Block starts · <name>` marker on that day.
- The season's `endDate` gets a `Season ends` marker, and the page heading
  states the season goal.
- Days with nothing to show are omitted by the API and render as empty cells.
- A dated goal or event is shown on every day it covers. A month the athlete
  mentioned extends the calendar's range, so an event after the season end is
  still reachable.
- One overview box sits to the left of each Monday row. It names the season
  block covering the week and shows the week's focus and target load when the
  block plan describes it. A week the coach has not detailed yet shows its
  number inside the block instead (`Week n`), not the block's own focus, which
  would repeat the block name. The box also totals the planned workouts and
  gives the week's completed and planned time and TSS. A week with no plan data
  and no recorded work shows `No plan yet`.
- Planned time and TSS come from the stored plan's workout sessions, and are
  recorded per week when a plan covering it is saved, so a previous week keeps
  the plan it was measured against after the coach moves on. Completed time is
  the recorded elapsed time of imported activities. Completed TSS is each
  imported activity's own score plus a manual entry's estimate; an older cached
  payload without per-activity scores counts the day's snapshot once. A manual
  entry has no duration, so it adds no time.
- A future week with nothing planned and nothing recorded hides its statistics;
  the box still shows the week's block, number, focus and target load.
- The week number comes from the season block covering the week, counted from
  the block's first week, and from the block plan's week `number` when the coach
  has detailed the week, so it matches the Block tab.

### Detail dialog

- Selecting an activity opens a dialog with its name, date and time, type,
  distance, pace or speed, duration, climb, average and normalized power,
  training load, coach analysis, athlete comment, coach response, and the route
  map when at least two route points exist.
- Selecting a planned workout opens a dialog with the date, status, duration,
  intensity, indoor/outdoor setting, training load or estimated TSS, weather
  when the session can be outdoors, and the coach's description.
- The dialog uses the shared `Modal` primitive: it closes on the Close button,
  clicking the backdrop, or Escape, keeps Tab and Shift+Tab inside it, and
  returns focus to the calendar entry that opened it.

## Data model / API impact

Shared (`@killingit/shared`):

- `calendar.ts`: `calendarImportedActivitySchema` (analysed activity plus
  `source: "garmin"`), `calendarManualActivitySchema`, their discriminated
  union `calendarActivitySchema`, `calendarDaySchema` (now with `events`),
  `calendarWeekStatsSchema` and `calendarWeekSchema` (week start and end, focus,
  target load, week number, block name, and `stats`), and
  `calendarResponseSchema` (`earliestDate`, `latestDate`, `season`, `weeks`,
  `days`).
- `event.ts`: `athleteEventSchema` and the shared event helpers.

API:

- `apps/api/src/calendar/buildCalendar.ts`: the pure calendar build. It reads
  in four named steps — `calendarRange` (the dates the page may show),
  `calendarActivities` (imported and manual entries), `calendarDays` (the sparse
  day map, including events and plan markers) and `calendarWeeks` (the Monday
  outlines and stats) — with `weekOutlines`, `weekStats` and the plan-session
  lookup private to it.
- `apps/api/src/routes/calendar.ts`: `createCalendarRoute`, the dependency
  resolution, and the advisory fail-open reads for events and stored week
  totals.
- `apps/api/src/plans/weekTotals.ts`: the planned totals of the weeks a plan
  details, written with every plan save and read by the calendar.
- Registered at `/api/calendar` behind `requireAuth`.
- The endpoint reads `coach_plans`, `activities`, `manual_activities`,
  `coach_replies`, `athlete_events`, and `plan_week_totals`. Migration `0045`
  creates `athlete_events`; migration `0046` creates `plan_week_totals`;
  migration `0052` replaces `activity_feed_cache` with `activities` (ADR 0034).
  The calendar loads each activity's GPS route but not its sample preview, and
  computes the day's training load when it is served.

## UI

- The account menu gains `Calendar` after `Fitness`.
- `CalendarPage` fetches the data for the effective today.
- `CalendarView` is presentational: it owns the month bounds, the heading, the
  legend note and the selected entry, and composes the pieces below. The
  month's sections live in `calendar/`:
  - `CalendarGrid` — the month navigation (previous/next, Today, month picker)
    and the six Monday-start week rows;
  - `WeekOverview` — the plan box to the left of each Monday row;
  - `CalendarCell` — one day: its number, block start, season end, events, the
    planned session and each recorded activity;
  - `CalendarEntryDialog` — the detail dialog for the selected activity or
    session, exported separately so it can be render-tested;
  - `selection.ts` — the selected-entry type the grid, the cell and the dialog
    share.
    This follows ADR 0047: a page's own sections may move into a directory named
    for the page's concern while the page component stays flat.
- A day's block, season and event markers and its rest note render through the
  shared `Chip` primitive, so the marker styling lives in one place. An
  activity's distance on its chip uses `formatDistanceKm` at one decimal; the
  detail dialog and the activity card use the same helper at two. Both also
  build their date, type, distance, pace or speed, duration, climb and power
  line with the shared `activityMetadata` helper.
- Today's cell carries a lime ring that is painted outside the cell, so the
  grid inside its horizontal scroll container keeps padding; without it the
  scroll clip hides the right side of the ring on a Sunday.
- `calendarDates.ts` holds the pure UTC month helpers.
- The calendar uses a wider content panel than the other pages so the wide week
  box and the seven day columns fit without a horizontal scroll on a desktop
  viewport. A narrow viewport still scrolls the month grid.
- The month arrows are fixed-size chevron icons in square, flex-centred buttons.

## Acceptance criteria

1. `GET /api/calendar` without a bearer token returns 401 and without `today`
   returns 400.
2. The response bounds start at the earliest data we have and end at the
   season end (or today without a season).
3. Imported and manual activities, planned workouts, rest days, block starts,
   the season end, and the athlete's dated goals and events appear on the correct
   days.
4. Every Monday row has a week overview box to its left showing the week's
   block, week number, focus, target load, and completed and planned time and
   TSS, or `No plan yet`.
5. Previous/next and the month picker cannot leave the available range.
6. Clicking an activity or planned workout opens a dialog with its full
   details; a recorded outdoor activity includes the route map, comment, and
   coach response.
7. The page is reachable from the account menu.
8. Typecheck, lint, format, and tests pass.

## Testing

- Shared schema tests are covered through the API route and web render tests.
- API route tests: auth, missing date, activity and manual entries, plan
  sessions including a rest day, block starts, season end, week outlines with
  their week numbers, and bounds.
- Web unit tests for the month helpers and render tests for the month grid,
  range controls, week overview boxes, the today ring's clearance inside the
  scrolling grid, and both dialog variants. The `Chip`, `CoachReply`,
  `AthleteNote`, `activityMetadata` and `formatDistanceKm` helpers have their
  own unit tests.
