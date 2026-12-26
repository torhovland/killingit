import { describe, expect, it } from "bun:test";
import { TERMS_VERSION, hasAcceptedTerms } from "./terms.js";

describe("hasAcceptedTerms", () => {
  it("accepts a recorded consent at the current version", () => {
    expect(
      hasAcceptedTerms({
        version: TERMS_VERSION,
        acceptedAt: new Date("2026-12-26T10:00:00Z"),
      }),
    ).toBe(true);
  });

  it("rejects missing, incomplete or outdated terms versions", () => {
    expect(hasAcceptedTerms({ version: null, acceptedAt: null })).toBe(false);
    expect(hasAcceptedTerms({ version: TERMS_VERSION, acceptedAt: null })).toBe(
      false,
    );
    expect(
      hasAcceptedTerms({
        version: "terms-old",
        acceptedAt: new Date("2026-12-26T10:00:00Z"),
      }),
    ).toBe(false);
  });
});
