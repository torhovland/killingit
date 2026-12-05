# Spec: Prompt caching for the plan prompts

- **Status:** Accepted (implemented)
- **Date:** 2026-12-05
- **Issue:** #660
- **Related:** `docs/specs/openrouter-llm-integration.md`,
  `docs/specs/llm-call-log.md`, `docs/specs/llm-benchmark.md`,
  `docs/specs/plan-generation-modules.md`, ADR 0004, ADR 0069.

## Goal

A plan completion sends a large, mostly stable prefix: the system prompt holds
the coach's rules and the response contract, and the user message starts with
the plan context every refresh on the same day shares. Caching that prefix cuts
prefill latency and input cost on the most expensive prompt in the product.

## Scope

### In scope

1. Explicit cache breakpoints on the two stable prefixes of every plan prompt:
   the whole system message, then the plan context at the start of the user
   message.
2. A model gate, because OpenRouter returns
   `404 No endpoints found that support cache control` when a breakpoint reaches
   a model that cannot serve it.
3. The provider fallback ladder keeps working: a model without explicit cache
   support gets the same prompt as plain strings.
4. Cached-token measurement from the existing prompt log (added in #659).

### Out of scope

- Changing the prompt wording, the model, or the reasoning budget.
- Caching the activity-analysis, reply, review, diet, reading or benchmark
  prompts. Their prefixes are shorter or change on every call.
- Adding a cache capability to the model catalog or the model picker.
- A cache TTL choice: the provider default (five minutes for Anthropic) covers a
  day's refreshes.

## Behaviour

### Cache markers

`systemUserMessages` accepts an optional reusable-prefix length. The plan
prompt builders compute it as the length of `formatPlanContext(input)`, which is
the first block of every plan prompt, and pass it in:

- the system message gets a breakpoint at the end of its content;
- the user message gets one at the end of the plan context, before the revision
  request.

The plan prompts are the season plan, the initial block, the weekly update, the
daily update and the unified plan update. The text itself is unchanged; the
marker is a length, not a rewrite.

Anthropic allows four explicit breakpoints; these prompts use two. When the plan
context changes between refreshes, the second prefix misses and the first still
hits, because the cache is matched per breakpoint.

### Model gate

`supportsExplicitPromptCache` accepts the concrete `anthropic/...` model ids and
their `~anthropic/...` aliases. The catalog exposes no cache field, and
OpenRouter's catalog lists no caching parameter, so the model id is the gate.
Every other model keeps its provider's automatic caching and receives no cache
field, so it cannot fail on an unsupported breakpoint. The same rule covers an
account that changes models: a non-Anthropic selection simply sends the plain
prompt.

### Provider boundary

`completeWithFallbacks` applies the marker once per completion, before the
attempt ladder, through `promptMessagesForModel`:

- a supported model gets each marked message as text parts, with
  `cache_control: { "type": "ephemeral" }` on the stable part;
- every other model, and every unmarked message, gets `{ role, content }` only.

The parts concatenate to the original content byte for byte, so the model reads
the same prompt. The `cachePrefixChars` field is never serialized. The JSON
repair turns keep their markers, so a repair also reuses the cached prefix.

### Measurement

The prompt log already records `prompt_tokens_details.cached_tokens` and
`cache_write_tokens` per call, and `docs/specs/llm-call-log.md` has the general
cache-hit query. The owner compares the `plan_update` rows before and after
deployment:

- cache hit share = `sum(cached_tokens) / sum(prompt_tokens)`;
- p50/p95 `duration_ms` and `cost_usd` for the same kind and window;
- plan-quality signals: repairs and truncations.

The change is kept only when the cache-hit share is above zero for a supported
model and latency or cost improves without a quality regression.

```sql
select
  count(*) as calls,
  round(sum((usage->>'cachedTokens')::numeric) /
        nullif(sum((usage->>'promptTokens')::numeric), 0), 3) as cache_hit_share,
  percentile_cont(0.5) within group (order by duration_ms) as p50_ms,
  percentile_cont(0.95) within group (order by duration_ms) as p95_ms,
  round(sum((usage->>'costUsd')::numeric), 4) as cost_usd
from llm_calls
where kind = 'plan_update'
  and created_at >= now() - interval '7 days';
```

## Data model and API impact

None. The prompt log's `llm_calls.usage` already carries the cache counts, and
the admin call detail already renders them. No route, schema or migration
changes.

## Acceptance criteria

1. An Anthropic plan prompt carries a breakpoint on the system message and on
   the plan-context prefix; the prompt text is unchanged.
2. A non-Anthropic model receives the same prompt as plain strings, with no
   cache field.
3. The reasoning and truncation fallbacks send the same cached messages.
4. A repair turn keeps the system and context breakpoints where the original
   messages are part of the repair.
5. The prompt-log detail shows cached and cache-write tokens for a call.
6. Unit tests cover the model gate, the content split, the marker stripping and
   the plan builders' prefix lengths.
7. `bun run typecheck`, `bun run lint`, `bun run format`,
   `bun run check:unused` and `bun run test` pass.
