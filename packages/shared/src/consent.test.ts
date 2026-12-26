import { describe, expect, it } from "bun:test";
import { AI_CONSENT_VERSION, hasCurrentAiConsent } from "./consent.js";

describe("hasCurrentAiConsent", () => {
  it("accepts a current, unwithdrawn consent at the required version", () => {
    expect(
      hasCurrentAiConsent({
        version: AI_CONSENT_VERSION,
        consentedAt: new Date("2026-12-26T10:00:00Z"),
        withdrawnAt: null,
      }),
    ).toBe(true);
  });

  it("rejects missing, withdrawn and outdated consents", () => {
    expect(
      hasCurrentAiConsent({
        version: null,
        consentedAt: null,
        withdrawnAt: null,
      }),
    ).toBe(false);
    expect(
      hasCurrentAiConsent({
        version: AI_CONSENT_VERSION,
        consentedAt: new Date("2026-12-26T10:00:00Z"),
        withdrawnAt: new Date("2026-12-26T11:00:00Z"),
      }),
    ).toBe(false);
    expect(
      hasCurrentAiConsent({
        version: "ai-old",
        consentedAt: new Date("2026-12-26T10:00:00Z"),
        withdrawnAt: null,
      }),
    ).toBe(false);
  });
});
