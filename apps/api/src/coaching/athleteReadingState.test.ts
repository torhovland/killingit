import { describe, expect, it } from "bun:test";
import {
  EMPTY_ATHLETE_READING_STATE,
  fullReadingDue,
} from "./athleteReadingState.js";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("fullReadingDue", () => {
  it("is due before a full read has completed", () => {
    expect(fullReadingDue(EMPTY_ATHLETE_READING_STATE, new Date())).toBe(true);
  });

  it("is not due inside the reconciliation interval", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    expect(
      fullReadingDue(
        {
          watermark: new Date("2026-11-30T00:00:00Z"),
          lastFullReadAt: new Date(now.getTime() - 6 * DAY_MS),
        },
        now,
      ),
    ).toBe(false);
  });

  it("is due once the interval has passed", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    expect(
      fullReadingDue(
        {
          watermark: new Date("2026-11-30T00:00:00Z"),
          lastFullReadAt: new Date(now.getTime() - 8 * DAY_MS),
        },
        now,
      ),
    ).toBe(true);
  });
});
