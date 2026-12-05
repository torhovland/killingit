import { describe, expect, it } from "bun:test";
import type { LlmProviderMessage } from "./openrouter.js";
import { promptMessagesForModel } from "./promptCaching.js";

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

describe("promptMessagesForModel", () => {
  it("marks the system prompt and splits the user context", () => {
    const messages = promptMessagesForModel([system, user], anthropic);

    expect(messages[0]?.content).toEqual([
      {
        type: "text",
        text: "Rules and contract.",
        cache_control: { type: "ephemeral" },
      },
    ]);
    expect(messages[1]?.content).toEqual([
      {
        type: "text",
        text: "Context.",
        cache_control: { type: "ephemeral" },
      },
      { type: "text", text: "\n\nRevise the week." },
    ]);
  });

  it("marks an Anthropic alias as well as a concrete id", () => {
    const messages = promptMessagesForModel(
      [user],
      "~anthropic/claude-sonnet-latest",
    );

    expect(Array.isArray(messages[0]?.content)).toBe(true);
  });

  it("keeps the text byte-identical after the split", () => {
    const [systemText, userText] = promptMessagesForModel(
      [system, user],
      anthropic,
    ).map((message) =>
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
    const messages = promptMessagesForModel([system, user], "openai/gpt-5");

    expect(messages).toEqual([
      { role: "system", content: "Rules and contract." },
      { role: "user", content: "Context.\n\nRevise the week." },
    ]);
  });

  it("a Google or DeepSeek model keeps automatic caching only", () => {
    for (const model of ["google/gemini-2.5-pro", "deepseek/deepseek-chat"]) {
      expect(promptMessagesForModel([user], model)).toEqual([
        { role: "user", content: "Context.\n\nRevise the week." },
      ]);
    }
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
      promptMessagesForModel(
        [image, { role: "user", content: "Plain." }],
        anthropic,
      ),
    ).toEqual([image, { role: "user", content: "Plain." }]);
  });
});
