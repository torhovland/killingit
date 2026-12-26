# Spec: LLM prompt log

- **Status:** Accepted (implemented)
- **Date:** 2026-10-28
- **Related:** ADR 0004 (LLM provider), `docs/specs/llm-benchmark.md`.

## Goal

Make every prompt sent to the coaching LLM inspectable after the fact, so a
wrong plan or a surprising analysis can be debugged from the exact input and
output rather than from a reproduction.

## Scope

### In scope

1. Persist one row for every completion attempt, including retries and JSON
   repair turns: the full messages, the response or error, the model, the
   provider, and request metadata.
2. Wrap the real provider seam so call sites cannot forget to log, including
   Garmin activity analyses, plan generation, coach replies, period reviews,
   and manual-activity TSS estimates.
3. Admin-only API endpoints to list recent calls and fetch one call in full.
4. An admin section listing datetime, user, prompt type, model, duration, and
   status, with a click-through detail view showing the full prompt, response,
   token usage, and metadata.

### Out of scope (deferred)

- A download action for the prompt log (account export is covered by
  `docs/specs/data-provenance-and-export.md`).
- Filtering by user, type, or date range in the UI; the list shows the newest
  50 calls and refreshes on demand.
- Logging the benchmark CLI. It runs without an account and is not part of the
  product path.
- Storing the API key. It is never part of a log row.

## Behaviour

### Recording

`withPromptLogging` decorates the account's provider in `loadLlmClient` (plan
generation, replies, activity analysis, manual TSS). Each `complete` call writes
a row in two steps:

- before sending: the full prompt and request metadata;
- after the provider settles: the response text or error message, usage
  (including OpenRouter's reported USD cost when present), routed model, finish
  reason, and duration.

Usage also keeps the provider's prompt-cache and reasoning counts:
`prompt_tokens_details.cached_tokens` becomes `cachedTokens`,
`prompt_tokens_details.cache_write_tokens` becomes `cacheWriteTokens`, and
`completion_tokens_details.reasoning_tokens` becomes `reasoningTokens`. A
provider that omits a detail object, or reports an unusable value in it,
records `null` rather than dropping the field or rejecting the call. Older rows
predate these fields and remain readable because all three are optional and
nullable.

The row therefore exists while the request is in flight. A process that stops
while waiting for the provider (for example a Cloud Run restart) leaves a
visible row instead of losing the attempt, because the write does not depend on
the answer arriving.

`completeWithFallbacks` adds `attempt` and `ofAttempts` to the row metadata so
a retry chain is readable. The JSON repair turn is marked `repair: true`.
Logging is fail-open: a database error is logged to the console and the
completion is still returned.

A response stopped at the output-token limit is billed even though it produced
no usable answer. `LlmTokenLimitError` therefore carries the usage, routed model
and finish reason from the truncated response, and the failed row records them,
so the attempt appears in the prompt log and in AI costs instead of looking
free. A cancelled attempt has no response and stays `usage: null`. The fallback
chain wraps each attempt separately, so the truncated attempt and the
configuration that succeeds each own one row and one charge.

### Status markers in the list

The list response carries the retry and failure state so the admin does not
have to open every row:

- `pending` — the provider has not settled yet, so there is no response or
  error. A row left pending after its run ended belongs to a stopped process.
- `repair` — the completion was the JSON repair turn of a plan request.
- `attempt` and `ofAttempts` — the provider attempt that produced the row, when
  the call went through the fallback chain.
- `planFailed` — the plan generation this prompt belongs to ended in failure.

A plan generation can fail after a prompt succeeds (for example when the
repaired JSON still breaks a season invariant). When the run fails, or when
`GET` releases an abandoned run, `markPlanPromptsFailed` adds `planFailed: true`
and `planError` to the metadata of every plan-generation prompt logged since
that run started. A plan prompt that was still in flight is also settled as
failed with the stale-run message, so the request that never returned appears
in the log. The marker is fail-open, like prompt logging itself. The rows
therefore keep showing the failure after a later run succeeds.

The list shows a `Retry` badge for a repair turn or a later fallback attempt,
the attempt as `2/3` beside it, `Plan failed` for a prompt from a failed plan
run, `In flight` while a call is still waiting for the provider, and a `Failed`
badge for a completion that returned an error. The detail view repeats the
retry, plan-failure, and in-flight markers and shows the plan error.

### Storage

`llm_calls` holds the account, prompt kind, provider, requested model, the
model's context window at the time of the call (`context_length`), messages
(jsonb), response, error, usage, metadata (jsonb), duration, creation time, and
the time the provider settled (`completed_at`). `completed_at` is null while the
call is in flight and when the process stopped before settling it. Rows are
deleted with the account (`on delete cascade`). Prompt text is kept for 30
days, then pruned automatically after its cost is rolled up into
`llm_cost_daily`; see `docs/specs/data-provenance-and-export.md`. Prompt text
can contain health and training details, so the table is read only through
admin routes. See
`docs/specs/llm-context-usage.md` for the window snapshot.

The metadata column is typed by `LlmCallMetadata` in `packages/shared`, which
names every key a caller writes (request settings, retry and repair markers,
routing details, and plan-failure markers). The key list is open to new callers,
so a later prompt type can add a field without a migration.

### API

- `GET /api/admin/llm-calls?limit=50&offset=0` returns the newest calls without
  the prompt and response bodies.
- `GET /api/admin/llm-calls/:id` returns one call with its messages, response,
  error, usage, and metadata.

Both routes sit behind the existing `/api/admin/*` auth and admin-role guard.

### Reasoning and cache analysis

The usage field is JSONB, so the detail view can show the counts without a new
aggregation endpoint, and an owner can compute distributions directly. The
following read-only query reports the p50 and p95 reasoning share (reasoning
tokens divided by completion tokens) and cache-hit rate (cached tokens divided
by prompt tokens) per prompt kind. Rows without the detail keys, and divisions
by a zero count, contribute `NULL`, which `percentile_cont` ignores.

```sql
WITH shares AS (
  SELECT
    kind,
    (usage->>'reasoningTokens')::numeric
      / nullif((usage->>'completionTokens')::numeric, 0) AS reasoning_share,
    (usage->>'cachedTokens')::numeric
      / nullif((usage->>'promptTokens')::numeric, 0) AS cache_hit_rate
  FROM llm_calls
  WHERE usage IS NOT NULL
)
SELECT
  kind,
  count(*) AS calls,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY reasoning_share) AS p50_reasoning_share,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY reasoning_share) AS p95_reasoning_share,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY cache_hit_rate) AS p50_cache_hit_rate,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY cache_hit_rate) AS p95_cache_hit_rate
FROM shares
GROUP BY kind
ORDER BY kind;
```

Add `WHERE kind = 'plan_update'` (or another prompt kind) to the CTE to narrow
the report. Run it through `scripts/agent.sh --env prod`, which opens the
production database read-only by default.

### UI

The Admin settings page gains an "LLM prompts" section. Each row is a button
showing the prompt type, model, datetime, user auth subject, duration,
succeeded/failed status, and, when both are known, the call's token use against
the model's context window. Selecting a row fetches the full call and shows the
metadata, token usage (with the reported cost when available), each message by
role, and the response or error. The detail view adds the cached, cache-write
and reasoning counts when the row recorded them, and omits each line when it is
absent, so a row from before detail capture renders unchanged. A refresh button
reloads the newest 50.

On wide screens the log is a list/detail split: the list keeps its own scroll
area in a left column and the selected call is rendered beside it, so reading a
prompt never means scrolling past the remaining list entries. Below the `lg`
breakpoint the list and the detail stack, and an empty pane invites the admin to
pick a call. Selecting another call aborts the detail request it supersedes, and
a settle path that finds its signal aborted never writes to the selection, so a
detail response that arrives late cannot replace the call the admin selected
after it.

The Admin settings page uses the full width of the content panel for every
section, and its development date override comes first, above the athlete
questions and the prompt log.

## Acceptance criteria

- Every production completion attempt produces exactly one `llm_calls` row,
  including failed attempts and repair turns.
- A truncated attempt records the usage, routed model, and finish reason of the
  response it was billed for.
- A settled call records OpenRouter's cached, cache-write and reasoning counts
  when the provider reports them.
- A call whose provider omits or malforms the detail objects still records its
  other usage, with the missing counts as null.
- A stored row from before detail capture still parses and renders without the
  new counts.
- A cancelled attempt records no usage.
- An attempt is recorded before its request is sent, so a process that stops
  while waiting for the provider still leaves a row.
- A row contains the exact messages sent, the response or error, the model, and
  the prompt kind.
- A plan prompt abandoned by a stopped run appears as failed and carries the
  stale-run error.
- The list and detail endpoints reject unauthenticated users with 401 and
  non-admins with 403.
- The admin UI lists recent calls and shows the complete prompt and response
  for a selected call.
- The list identifies a JSON repair or fallback retry, and a prompt from a plan
  run that failed, without opening the row.
- A settled call shows its token use against the model's logged context window
  when both are known, and a row without them renders unchanged.
- A logging failure does not fail the coaching request.
