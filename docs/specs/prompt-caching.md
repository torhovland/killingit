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
3. A 30-minute explicit TTL for OpenAI GPT-5.6 and newer, so the prefix stays
   warm across a day's refreshes at the normal cache-write rate.
4. The provider fallback ladder keeps working: a model without explicit cache
   support gets the same prompt as plain strings.
5. Cached-token measurement from the existing prompt log (added in #659).

### Out of scope

- Changing the prompt wording, the model, or the reasoning budget.
- Caching the activity-analysis, reply, review, diet, reading or benchmark
  prompts. Their prefixes are shorter or change on every call.
- Adding a cache capability to the model catalog or the model picker.
- OpenAI's 12-hour TTL: it writes at 2.5x the input price and does not pay off
  at the measured call spacing.
- A TTL choice for Anthropic: its five-minute default is used.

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

`cacheFamily` accepts two families, and the catalog exposes no cache field, so
the model id is the gate:

- `anthropic/...` and the `~anthropic/...` aliases, which OpenRouter serves with
  explicit Anthropic breakpoints and a five-minute default TTL;
- OpenAI `gpt-5.6` and newer, including the `gpt-6...` family used in
  production, which OpenRouter serves with explicit OpenAI breakpoints and a
  30-minute TTL. An OpenAI alias such as `~openai/gpt-sol-latest` cannot be
  resolved to a version here, so it keeps automatic caching.

Every other model keeps its provider's automatic caching and receives no cache
field, so it cannot fail on an unsupported breakpoint. The same rule covers an
account that changes models: a selection outside these families simply sends
the plain prompt.

### Provider boundary

`completeWithFallbacks` prepares the prompt once per completion, before the
attempt ladder, through `preparePromptForModel`:

- a supported model gets each marked message as text parts, with
  `cache_control: { "type": "ephemeral" }` on the stable part;
- OpenAI additionally gets
  `prompt_cache_options: { "mode": "explicit", "ttl": "30m" }` at the request
  root, but only when the prompt actually carries a marker. A prompt without one
  keeps the provider's automatic caching;
- every other model, and every unmarked message, gets `{ role, content }` only.

The parts concatenate to the original content byte for byte, so the model reads
the same prompt. The `cachePrefixChars` field is never serialized. The JSON
repair turns keep their markers, so a repair also reuses the cached prefix.

### Measurement

The prompt log already records `prompt_tokens_details.cached_tokens` and
`cache_write_tokens` per call, and `docs/specs/llm-call-log.md` has the general
cache-hit query. The 2026-11-05 to 2026-12-03 production baseline for
`plan_update` on `openai/gpt-6.1-sol` was 130 calls, 2,961,475 prompt tokens,
24,292 cached tokens and 331,722 cache-write tokens: a 0.8% hit share, with
reads only when two calls were minutes apart and misses after hours. That is
why the 30-minute explicit tier was chosen.

The owner compares the `plan_update` rows before and after deployment:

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
2. An OpenAI GPT-5.6+ plan prompt carries the same breakpoints and requests
   explicit caching with a 30-minute TTL.
3. Every other model receives the same prompt as plain strings, with no cache
   field, and an unmarked OpenAI prompt keeps automatic caching.
4. The reasoning and truncation fallbacks send the same cached messages.
5. A repair turn keeps the system and context breakpoints where the original
   messages are part of the repair.
6. The prompt-log detail shows cached and cache-write tokens for a call.
7. Unit tests cover the model gate, the content split, the marker stripping, the
   OpenAI request options and the plan builders' prefix lengths.
8. `bun run typecheck`, `bun run lint`, `bun run format`,
   `bun run check:unused` and `bun run test` pass.
