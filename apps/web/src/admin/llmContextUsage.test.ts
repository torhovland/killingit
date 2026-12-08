import { describe, expect, it } from "bun:test";
import { contextUsageLabel } from "./llmContextUsage";

describe("contextUsageLabel", () => {
  it("shows used tokens against the model's window", () => {
    expect(contextUsageLabel(200_000, 12_400)).toBe("12.4k / 200k tokens (6%)");
  });

  it("uses a compact million scale for a large window", () => {
    expect(contextUsageLabel(1_000_000, 100_000)).toBe(
      "100k / 1M tokens (10%)",
    );
  });

  it("shows a small non-zero share as under one percent", () => {
    expect(contextUsageLabel(200_000, 120)).toBe("120 / 200k tokens (<1%)");
  });

  it("shows zero and full use without a special case", () => {
    expect(contextUsageLabel(200_000, 0)).toBe("0 / 200k tokens (0%)");
    expect(contextUsageLabel(200_000, 200_000)).toBe(
      "200k / 200k tokens (100%)",
    );
  });

  it("omits the label when either side is unknown", () => {
    expect(contextUsageLabel(null, 12_400)).toBeNull();
    expect(contextUsageLabel(200_000, null)).toBeNull();
  });

  it("omits the label for a non-positive window", () => {
    expect(contextUsageLabel(0, 120)).toBeNull();
  });
});
