# ADR 0069: Cache the stable prefix of the plan prompts

- **Status:** Accepted
- **Date:** 2026-12-05
- **Deciders:** torhovland
- **Related:** ADR 0004, `docs/specs/prompt-caching.md`,
  `docs/specs/openrouter-llm-integration.md`, `docs/specs/llm-call-log.md`

## Context

A `plan_update` completion averaged about 30,865 input tokens. The system prompt
alone is roughly 38,600 characters (about 9.6k tokens) and is identical on every
refresh, and the plan context that opens the user message changes slowly between
refreshes on the same day. Prompt caching became measurable with #659, which
records `cached_tokens` and `cache_write_tokens`, but the app sent no cache
markers.

OpenRouter uses one request shape for prompt caching across its providers. Some
cache automatically and need no marker. Anthropic needs explicit
`cache_control` breakpoints. A breakpoint sent to a model that cannot serve it
fails the whole request with `404 No endpoints found that support cache control`,
so the markers cannot be sent unconditionally.

## Decision

- The plan prompts mark two reusable prefixes: the whole system message, then the
  plan context at the start of the user message, before the revision request.
  Only a character length is added to the prompt; the text is unchanged.
- `completeWithFallbacks`, the provider-agnostic completion boundary, applies the
  markers once per completion for a model that supports them. A supported text
  message becomes two text parts whose concatenation is the original content.
  Every other message, and every non-Anthropic model, is sent as a plain string
  with the marker removed.
- The model gate is the `anthropic/` id prefix (and its `~anthropic/` aliases).
  The catalog exposes no cache capability and OpenRouter's catalog lists no
  caching parameter, while its documented explicit-caching provider is
  Anthropic. Other models keep automatic caching, which needs no marker.
- The completion fallback ladder is untouched: the reasoning, truncation and
  repair attempts all send the same cached messages.
- The measurement uses the existing prompt-log cache counts. The owner compares
  the cache-hit share, p50/p95 latency, cost and repair rate for `plan_update`
  before and after deployment.

## Alternatives considered

- **Send breakpoints to every model.** It is simpler, but OpenRouter fails a
  request whose model cannot serve a breakpoint, so the catalog's user-selected
  models would break depending on the selection.
- **Add a cache capability to the model catalog.** It is the right long-term
  signal, but OpenRouter's model payload has no caching capability field; today
  only the cache prices hint at caching, and they do not say whether explicit
  breakpoints are supported.
- **Top-level automatic `cache_control`.** It is supported on Anthropic but
  places the breakpoint at the end of the whole prompt, after the dynamic
  revision request, so a changed request would waste the cache write.
- **Cache every prompt.** The activity analysis, reply, review and diet prompts
  are shorter and their prefixes change more often; the saving would not justify
  the extra breakpoints and the risk of a provider failure.
- **Only cache the system prompt.** The plan context is the larger of the two
  prefixes on a refresh, and two breakpoints let a changed context fall back to
  the system hit rather than losing the whole cache.

## Consequences

- A repeated plan prompt on an Anthropic model can read the system rules and the
  plan context from the provider's cache, cutting prefill latency and input cost
  for the product's most expensive prompt.
- A changed plan context only invalidates the second breakpoint; the system
  prefix still hits.
- Non-Anthropic models are unaffected: they get the same text as strings and keep
  their provider's automatic caching.
- The prompt log already answers whether the cache is working; a cache write is
  billed at the provider's write rate, so the change is kept only if the measured
  cost and latency improve without a quality regression.
- Adding a second explicit-caching provider later means extending the model gate,
  not changing the prompts.
