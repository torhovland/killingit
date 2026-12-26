import { describe, expect, it } from "bun:test";
import { AI_CONSENT_VERSION } from "@killingit/shared";
import type { StoredUser } from "../users/store.js";
import { LlmProviderError, type LlmProvider } from "./openrouter.js";
import {
  AiConsentRequiredError,
  assertAiConsent,
  withAiConsent,
} from "./aiConsent.js";
import { loadLlmClient } from "./client.js";
import { completeWithFallbacks } from "./resilientCompletion.js";

function user(
  consent: StoredUser["aiConsent"] = {
    version: AI_CONSENT_VERSION,
    consentedAt: new Date("2026-12-26T10:00:00Z"),
    withdrawnAt: null,
  },
): StoredUser {
  return {
    id: 7,
    sub: "auth0|consent",
    role: "member",
    timezone: null,
    location: null,
    dietAdvice: false,
    aiConsent: consent,
    createdAt: new Date(0),
  };
}

const UNCONSENTED: StoredUser["aiConsent"] = {
  version: null,
  consentedAt: null,
  withdrawnAt: null,
};

const WITHDRAWN: StoredUser["aiConsent"] = {
  version: AI_CONSENT_VERSION,
  consentedAt: new Date("2026-12-26T10:00:00Z"),
  withdrawnAt: new Date("2026-12-26T11:00:00Z"),
};

describe("AI consent enforcement", () => {
  it("refuses a configured client before any provider request without consent", async () => {
    let calls = 0;
    const provider: LlmProvider = {
      id: "fake",
      listModels: () => Promise.resolve([]),
      validateKey: () => Promise.resolve(),
      complete: () => {
        calls += 1;
        return Promise.resolve("ok");
      },
    };

    await expect(
      loadLlmClient(7, "daily", {
        loadSettings: () =>
          Promise.resolve({
            provider: "openrouter",
            apiKeyEncrypted: "encrypted",
            seasonModel: "model",
            dailyModel: "model",
          }),
        loadUser: () => Promise.resolve(user(UNCONSENTED)),
        provider,
      }),
    ).rejects.toBeInstanceOf(AiConsentRequiredError);
    expect(calls).toBe(0);
  });

  it("re-checks consent before every retry attempt", async () => {
    let current = user();
    let calls = 0;
    const provider: LlmProvider = {
      id: "fake",
      listModels: () => Promise.resolve([]),
      validateKey: () => Promise.resolve(),
      complete: () => {
        calls += 1;
        // Withdraw between the first and second attempt.
        current = user(WITHDRAWN);
        return Promise.reject(new LlmProviderError("try again", 400));
      },
    };
    const guarded = withAiConsent(provider, {
      userId: 7,
      loadUser: () => Promise.resolve(current),
    });

    await expect(
      completeWithFallbacks(
        guarded,
        { apiKey: "key", model: "model" },
        [{ role: "user", content: "prompt" }],
        { maxTokens: 100, temperature: 0 },
      ),
    ).rejects.toBeInstanceOf(AiConsentRequiredError);
    expect(calls).toBe(1);
  });

  it("stops a multi-step plan flow on its next provider call after withdrawal", async () => {
    let current = user();
    let calls = 0;
    const provider: LlmProvider = {
      id: "fake",
      listModels: () => Promise.resolve([]),
      validateKey: () => Promise.resolve(),
      complete: () => {
        calls += 1;
        current = user(WITHDRAWN);
        return Promise.resolve("{}");
      },
    };
    const guarded = withAiConsent(provider, {
      userId: 7,
      loadUser: () => Promise.resolve(current),
    });

    await guarded.complete({
      apiKey: "key",
      model: "model",
      messages: [{ role: "user", content: "first step" }],
      temperature: 0,
      maxTokens: 10,
    });
    await expect(
      guarded.complete({
        apiKey: "key",
        model: "model",
        messages: [{ role: "user", content: "second step" }],
        temperature: 0,
        maxTokens: 10,
      }),
    ).rejects.toBeInstanceOf(AiConsentRequiredError);
    expect(calls).toBe(1);
  });

  it("rejects a nullable account record", () => {
    expect(() => assertAiConsent(null)).toThrow(AiConsentRequiredError);
  });
});
