import { describe, expect, it } from "bun:test";
import type { LlmProviderMessage } from "./openrouter.js";
import { preparePromptForModel } from "./promptCaching.js";

const system: LlmProviderMessage = {
  role: "system",
  content: "Rules and contract.",
  cachePrefixChars: 19,
};
const user: LlmProviderMessage = {
  role: "user",
  content: "Context.\n\nRevise the week.",
  cachePrefixChars: 8,
};
const anthropic = "anthropic/claude-sonnet-4.6";
const openAi = "openai/gpt-6.1-sol";

describe("preparePromptForModel", () => {
  it("marks the system prompt and splits the user context", () => {
    const prepared = preparePromptForModel([system, user], anthropic);

    expect(prepared.messages[0]?.content).toEqual([
      {
        type: "text",
        text: "Rules and contract.",
        cache_control: { type: "ephemeral" },
      },
    ]);
    expect(prepared.messages[1]?.content).toEqual([
      {
        type: "text",
        text: "Context.",
        cache_control: { type: "ephemeral" },
      },
      { type: "text", text: "\n\nRevise the week." },
    ]);
    expect(prepared.cacheOptions).toBeUndefined();
  });

  it("marks an Anthropic alias as well as a concrete id", () => {
    const prepared = preparePromptForModel(
      [user],
      "~anthropic/claude-sonnet-latest",
    );

    expect(Array.isArray(prepared.messages[0]?.content)).toBe(true);
  });

  it("asks for OpenAI's explicit 30-minute cache on a marked prompt", () => {
    const prepared = preparePromptForModel([system, user], openAi);

    expect(Array.isArray(prepared.messages[0]?.content)).toBe(true);
    expect(prepared.cacheOptions).toEqual({ mode: "explicit", ttl: "30m" });
  });

  it("leaves automatic caching alone for an unmarked OpenAI prompt", () => {
    const prepared = preparePromptForModel(
      [{ role: "user", content: "Analyse this activity." }],
      openAi,
    );

    expect(prepared).toEqual({
      messages: [{ role: "user", content: "Analyse this activity." }],
      cacheOptions: undefined,
    });
  });

  it("supports GPT-5.6 and newer, but not older OpenAI models", () => {
    const marked = [system];

    expect(
      preparePromptForModel(marked, "openai/gpt-5.6").cacheOptions,
    ).toEqual({ mode: "explicit", ttl: "30m" });
    expect(preparePromptForModel(marked, "openai/gpt-6").cacheOptions).toEqual({
      mode: "explicit",
      ttl: "30m",
    });
    expect(
      preparePromptForModel(marked, "openai/gpt-5.5").cacheOptions,
    ).toBeUndefined();
    expect(
      preparePromptForModel(marked, "~openai/gpt-sol-latest").cacheOptions,
    ).toBeUndefined();
  });

  it("keeps the text byte-identical after the split", () => {
    const [systemText, userText] = preparePromptForModel(
      [system, user],
      anthropic,
    ).messages.map((message) =>
      typeof message.content === "string"
        ? message.content
        : message.content
            .filter(
              (part): part is { type: "text"; text: string } =>
                part.type === "text",
            )
            .map((part) => part.text)
            .join(""),
    );

    expect(systemText).toBe("Rules and contract.");
    expect(userText).toBe("Context.\n\nRevise the week.");
  });

  it("drops the marker for a model without explicit cache support", () => {
    const prepared = preparePromptForModel(
      [system, user],
      "deepseek/deepseek-chat",
    );

    expect(prepared).toEqual({
      messages: [
        { role: "system", content: "Rules and contract." },
        { role: "user", content: "Context.\n\nRevise the week." },
      ],
      cacheOptions: undefined,
    });
  });

  it("leaves image content and unmarked messages alone", () => {
    const image: LlmProviderMessage = {
      role: "user",
      content: [
        { type: "text", text: "What is this meal?" },
        { type: "image_url", image_url: { url: "https://example.com/meal" } },
      ],
    };

    expect(
      preparePromptForModel(
        [image, { role: "user", content: "Plain." }],
        anthropic,
      ).messages,
    ).toEqual([image, { role: "user", content: "Plain." }]);
  });
});
