# Spec: Delete imported and manual activities

- **Status:** Accepted (implemented)
- **Date:** 2026-10-22
- **Related:** `docs/specs/garmin-activity-integration.md`,
  `docs/specs/coach-feedback-and-program-review.md`,
  `docs/specs/coach-plan-lifecycle.md`, ADR 0003.

## Goal

Let an athlete remove an activity from their coaching view, whether it was
imported from Garmin, uploaded as a FIT file, or entered manually. Removing it
also removes its saved comment and coach reply and starts a plan revision so
the coach no longer treats the activity as completed training.

## Scope

### In scope

1. **Imported activities (Garmin or uploaded FIT).** Deleting an imported
   activity hides it from the activity feed and from plan generation. The stored
   row's source decides the tombstone (`garmin` or `upload`). Garmin Connect is
   not modified, and an uploaded file stays deleted if it is uploaded again.
2. **Manual activities.** Deleting a manual activity removes its
   `manual_activities` row.
3. **Associated input.** Deletion removes the athlete's comment and the coach's
   reply for that activity (and, for a manual activity, the coach reply attached
   to the manual row).
4. **Plan revision.** A deletion records a timestamp in the same
   coaching-input stream that already makes a plan stale, so the week and today
   are revised without rebuilding the season or block.
5. **UI.** Imported activity cards and saved manual activities each have a
   Delete action with a confirmation prompt.

### Out of scope

- Deleting the activity in Garmin Connect.
- Deleting a cached general analysis, or a legacy program analysis. Analyses are
  a shared cache keyed by activity id and are harmless once the activity is
  hidden.
- Undo/restore. The tombstone is deliberately one-way for now.
- Background deletion jobs; deletion is synchronous with the request.

## Data model

### `activity_deletions`

| column        | type                             | notes                                   |
| ------------- | -------------------------------- | --------------------------------------- |
| `id`          | serial                           | primary key                             |
| `user_id`     | integer                          | FK to `users`, cascade on user deletion |
| `source`      | `garmin` \| `manual` \| `upload` | where the deleted activity came from    |
| `activity_id` | text                             | Garmin id or manual activity id         |
| `created_at`  | timestamptz                      | default now                             |
| `updated_at`  | timestamptz                      | default now                             |

Unique `(user_id, source, activity_id)` keeps deletion idempotent. For manual
activities the row is deleted from `manual_activities`; the tombstone remains
so `loadCoachingInputs` can include its timestamp in `updatedAt` and the plan
detects the change.

## API

Both routes are behind `requireAuth` and scoped to the signed-in account. They
take `today` (required) and `timezone` (optional) as query parameters and return
`{ message, reply: null }` so the existing client save-response parser works.

- `DELETE /api/coaching/activities/:activityId`
  - Records the stored row's source as the deletion (idempotent, defaulting to
    `garmin` when no row remains), clears the activity's comment and coach
    reply, and triggers plan generation. Garmin syncs and FIT uploads filter out
    their own source's tombstones.
- `DELETE /api/coaching/activities/manual/:id`
  - Deletes the row if it belongs to the user (404 otherwise), records a
    `manual` deletion, clears attached feedback, and triggers plan generation.

`GET /api/coaching/activities` filters out `garmin` tombstones before sorting
and slicing the feed. Plan generation uses the same filtered feed.

## Behavior

- Deleting an imported activity does not stop the Garmin sync from returning it;
  the filter runs after the sync.
- Deleting a manual activity dated today is treated like any other deletion:
  `keepToday` is not set, so today's session may be revised because the recorded
  training no longer exists.
- A failed LLM reply is irrelevant: deletion never calls the LLM.
- If plan generation is already running, the trigger returns false; the deletion
  still succeeds and the running generation picks up the new state.

## UI

- `ActivityCard` gets an optional `onDelete` handler and renders a Delete button
  only when it is supplied. The card opens a `ConfirmDialog`, shows the busy
  state on its action, and keeps a failure message inside the dialog.
- `useActivityFeed` removes a deleted imported activity from local state.
- `useManualActivities` exposes the manual entry waiting for confirmation and
  its confirm/cancel handlers; it deletes only the confirmed entry, clears it
  from the form when it was being edited, and asks the page to reload the
  activity feed so the day's training load is rebuilt. The hook cannot render
  the dialog, so `ActivitiesPage` renders the one `ConfirmDialog` for the list.
- Saved manual activities show Edit and Delete actions side by side.

## Acceptance criteria

1. An imported activity can be deleted and stays hidden across visits and Garmin
   syncs.
2. A manually entered activity can be deleted and no longer appears in the
   coaching inputs or plan.
3. Deleting either kind removes its comment and coach reply.
4. Either deletion starts a plan revision.
5. Deleting an unknown manual activity returns 404; a missing `today` returns 400.
6. Unit tests cover the routes, the activity card's delete dialog and the
   manual-activity hook's pending confirmation, and `bun run typecheck`,
   `bun run lint`, `bun run format`, and `bun run test` pass.
