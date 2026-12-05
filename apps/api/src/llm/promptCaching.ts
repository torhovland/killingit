import type {
  LlmContentPart,
  LlmPromptCacheOptions,
  LlmProviderMessage,
} from "./openrouter.js";

/** The breakpoint OpenRouter and Anthropic accept on a text block. */
const EPHEMERAL_CACHE = { type: "ephemeral" } as const;

/** The OpenAI explicit-cache TTL this app asks for. */
const OPENAI_CACHE_TTL = "30m" as const;

/** Which explicit-caching provider a model belongs to, or null. */
type CacheFamily = "anthropic" | "openai" | null;

/** The messages and request options a provider should receive. */
export interface PreparedPrompt {
  messages: LlmProviderMessage[];
  /** Request-level explicit cache options, or undefined for automatic caching. */
  cacheOptions: LlmPromptCacheOptions | undefined;
}

/**
 * True when the model accepts Anthropic-style explicit cache breakpoints
 * through OpenRouter. OpenRouter answers `404 No endpoints found that support
 * cache control` when a request carries a breakpoint its model cannot serve, so
 * the markers stay off every other model. Those models keep their provider's
 * automatic caching, which needs no marker.
 */
function cacheFamily(model: string): CacheFamily {
  if (/^~?anthropic\//.test(model)) {
    return "anthropic";
  }
  if (openAiSupportsExplicitCache(model)) {
    return "openai";
  }
  return null;
}

/**
 * OpenAI serves explicit breakpoints only on GPT-5.6 and newer. The id is the
 * gate because the catalog exposes no cache capability; an alias cannot be
 * resolved here, so it keeps automatic caching.
 */
function openAiSupportsExplicitCache(model: string): boolean {
  const match = /^~?openai\/gpt-(\d+)(?:\.(\d+))?/.exec(model);
  if (match === null) {
    return false;
  }
  const major = Number(match[1]);
  const minor = Number(match[2] ?? "0");
  return major > 6 || major === 6 || (major === 5 && minor >= 6);
}

/**
 * Builds the messages and request fields the provider receives. A model with
 * explicit cache support gets the prompt's reusable prefix as a marked text
 * block, so the system rules and the plan context can be read from the
 * provider's cache on the next refresh. OpenAI also gets a 30-minute explicit
 * TTL, which keeps the prefix warm across a day's refreshes at the normal cache
 * write rate. Every other model gets the same text as plain strings, and the
 * marker never reaches the provider as a message field.
 *
 * Splitting the text does not change its bytes: the parts concatenate to the
 * original content.
 */
export function preparePromptForModel(
  messages: readonly LlmProviderMessage[],
  model: string,
): PreparedPrompt {
  const family = cacheFamily(model);
  const marked = messages.some(
    (message) =>
      typeof message.content === "string" &&
      (message.cachePrefixChars ?? 0) > 0,
  );
  const split = messages.map((message) =>
    family === null ? stripMarker(message) : markedMessage(message),
  );
  // OpenAI's explicit mode disables its automatic breakpoints, so only request
  // it when this prompt actually carries a reusable prefix. A prompt without
  // one keeps automatic caching.
  const cacheOptions: LlmPromptCacheOptions | undefined =
    family === "openai" && marked
      ? { mode: "explicit", ttl: OPENAI_CACHE_TTL }
      : undefined;
  return { messages: split, cacheOptions };
}

/** Drops the marker without changing the message content. */
function stripMarker(message: LlmProviderMessage): LlmProviderMessage {
  return { role: message.role, content: message.content };
}

/** Splits a marked text message at its reusable-prefix boundary. */
function markedMessage(message: LlmProviderMessage): LlmProviderMessage {
  const prefix = message.cachePrefixChars;
  if (prefix === undefined || typeof message.content !== "string") {
    return stripMarker(message);
  }
  const split = Math.max(0, Math.min(prefix, message.content.length));
  if (split === 0) {
    return stripMarker(message);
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
}
