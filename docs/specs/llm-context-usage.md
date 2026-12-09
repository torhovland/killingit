# Spec: Context usage in the LLM prompt log

- **Status:** Accepted (implemented)
- **Date:** 2026-12-08
- **Related:** `docs/specs/llm-call-log.md`, `docs/specs/llm-model-catalog.md`.

## Goal

Let the admin see, for each logged prompt, the model's context window and how
much of it the call used, so a prompt that runs close to the limit is visible
without opening the row.

## Scope

### In scope

1. Persist OpenRouter's `context_length` on `llm_models`.
2. Snapshot the requested model's window on every new `llm_calls` row.
3. Return the window and the provider's total token count from the list
   endpoint.
4. Show `used / window tokens (share)` in the list and the detail view.

### Out of scope

- Backfilling rows logged before this change; they show no context label.
- Enforcing the window or rejecting a prompt before it is sent.
- Showing the window in the Settings model table.
- Re-resolving the window when the routed model differs from the requested one.

## Behaviour

### Catalog

`llm_models.context_length` is nullable and refreshed from OpenRouter with the
rest of the model identity on every catalog refresh. A model the provider
reports without a length stores null, and a later refresh can fill or clear it.
The benchmark does not use it.

### Prompt log

When `startLlmCall` writes a new row, it copies the requested model's current
`context_length` into `llm_calls.context_length` in the same insert. A missing
catalog row or a missing window stores null. The value is a snapshot: a later
catalog refresh never changes an existing call. The provider's
`usage.totalTokens` remains the amount used, recorded when the call settles.

### API

`GET /api/admin/llm-calls` returns `contextLength` and `totalTokens` on each
summary; both may be null. `GET /api/admin/llm-calls/:id` returns the same two
fields (the detail already includes `usage`).

### UI

When both the window and the total are known, the list row shows a compact label
such as `12.4k / 200k tokens (6%)`. A share above zero but below one percent
shows `<1%`. The label is omitted for a pending, cancelled or legacy row, or
when the model has no reported window. The detail view adds a `Context used`
metadata line with the same label.

The window is the model's total input and output context, not the output
budget. `metadata.maxTokens` remains the separate output ceiling.

## Acceptance criteria

- A catalog refresh stores each model's `context_length`, and clears it when the
  provider stops reporting one.
- A call logged after this change snapshots the requested model's window; a
  later catalog change does not alter it.
- The list and detail endpoints return the window and total token count when
  known, and null otherwise.
- The list row shows the compact used/window label when both values are known
  and omits it when either is unknown.
- The detail view shows the same label as `Context used`.
- A row logged before this change still renders without the label.
- Unit tests cover the label formatting and the catalog update; an integration
  test covers the snapshot and the summary query.
