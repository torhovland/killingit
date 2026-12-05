import type { LlmContentPart, LlmProviderMessage } from "./openrouter.js";

/** The breakpoint OpenRouter and Anthropic accept on a text block. */
const EPHEMERAL_CACHE = { type: "ephemeral" } as const;

/**
 * True when the model accepts Anthropic-style explicit cache breakpoints
 * through OpenRouter. OpenRouter answers `404 No endpoints found that support
 * cache control` when a request carries a breakpoint its model cannot serve, so
 * the markers stay off every other model. Those models keep their provider's
 * automatic caching, which needs no marker.
 *
 * The catalog exposes no cache capability, so the model id is the gate. It
 * covers the concrete `anthropic/...` ids and the `~anthropic/...` aliases.
 */
function supportsExplicitPromptCache(model: string): boolean {
  return /^~?anthropic\//.test(model);
}

/**
 * Builds the messages the provider receives. A model with explicit cache
 * support gets the prompt's reusable prefix as a marked text block, so the
 * system rules and the plan context can be read from the provider's cache on
 * the next refresh. Every other model gets the same text as plain strings, and
 * the marker never reaches the provider as a message field.
 *
 * Splitting the text does not change its bytes: the parts concatenate to the
 * original content.
 */
export function promptMessagesForModel(
  messages: readonly LlmProviderMessage[],
  model: string,
): LlmProviderMessage[] {
  const cache = supportsExplicitPromptCache(model);
  return messages.map((message) => {
    const prefix = message.cachePrefixChars;
    if (!cache || prefix === undefined || typeof message.content !== "string") {
      return { role: message.role, content: message.content };
    }
    const split = Math.max(0, Math.min(prefix, message.content.length));
    if (split === 0) {
      return { role: message.role, content: message.content };
    }
    const stable: LlmContentPart = {
      type: "text",
      text: message.content.slice(0, split),
      cache_control: EPHEMERAL_CACHE,
    };
    if (split >= message.content.length) {
      return { role: message.role, content: [stable] };
    }
    const rest: LlmContentPart = {
      type: "text",
      text: message.content.slice(split),
    };
    return { role: message.role, content: [stable, rest] };
  });
}
