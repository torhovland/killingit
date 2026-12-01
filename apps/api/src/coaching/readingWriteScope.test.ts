import { describe, expect, it } from "bun:test";
import { readingSourceOf } from "./readingWriteScope.js";

/** The stored id a value gets when the coach did not name a real entry. */
const UNATTRIBUTED_READING_SOURCE = "unattributed";

describe("readingSourceOf", () => {
  it("names an unattributed value when the coach omitted the id", () => {
    expect(readingSourceOf(undefined)).toBe(UNATTRIBUTED_READING_SOURCE);
    expect(readingSourceOf("")).toBe(UNATTRIBUTED_READING_SOURCE);
    expect(readingSourceOf("   ")).toBe(UNATTRIBUTED_READING_SOURCE);
  });

  it("keeps an id the read sent", () => {
    const allowed = new Set(["activity_comment:1", "profile"]);

    expect(readingSourceOf(" activity_comment:1 ", allowed)).toBe(
      "activity_comment:1",
    );
    expect(readingSourceOf("profile", allowed)).toBe("profile");
  });

  it("rejects an id the read did not send", () => {
    const allowed = new Set(["activity_comment:1"]);

    expect(readingSourceOf("activity_comment:2", allowed)).toBe(
      UNATTRIBUTED_READING_SOURCE,
    );
  });
});
