import { describe, expect, it } from "bun:test";
import {
  activityAnalysisSources,
  activityAiSource,
  normalizeSources,
  promptSources,
} from "./sources.js";

describe("AI input provenance", () => {
  it("maps activity sources and de-duplicates sorted labels", () => {
    expect(activityAiSource("garmin")).toBe("garmin");
    expect(activityAiSource("upload")).toBe("upload");
    expect(activityAiSource("manual")).toBe("manual");
    expect(activityAiSource(undefined)).toBe("garmin");
    expect(normalizeSources(["garmin", "garmin", "upload"])).toEqual([
      "garmin",
      "upload",
    ]);
  });

  it("collects source labels from the prompt context", () => {
    expect(
      promptSources({
        recentActivities: [
          { summary: { source: "garmin" } },
          { summary: { source: "upload" } },
        ],
        manualActivities: [{}],
        athleteAnswers: [{}],
        dailyHealth: [{}],
        diet: { meals: [] },
        forecast: [{}],
        thresholds: [{ source: "garmin" }, { source: "user" }],
      }),
    ).toEqual([
      "athlete_text",
      "diet",
      "garmin",
      "manual",
      "upload",
      "weather",
    ]);
  });

  it("records the activity source and an athlete comment when used", () => {
    expect(activityAnalysisSources({ source: "garmin" }, false)).toEqual([
      "garmin",
    ]);
    expect(activityAnalysisSources({ source: "upload" }, true)).toEqual([
      "athlete_text",
      "upload",
    ]);
  });
});
