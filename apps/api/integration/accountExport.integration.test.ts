import "./setup.js";
import { describe, expect, it } from "bun:test";
import { db } from "../src/db/index.js";
import { garminConnections, llmSettings } from "../src/db/schema.js";
import { recordGarminActivity } from "../src/coaching/activityStore.js";
import { saveAnalysis } from "../src/llm/analysisStore.js";
import { saveCoachReply } from "../src/plans/replies.js";
import { savePeriodReview } from "../src/plans/periodReviews.js";
import { dbPlanStore } from "../src/plans/store.js";
import { exportAccountData } from "../src/users/export.js";
import { dbUserStore } from "../src/users/store.js";
import { makePlan } from "./planFixture.js";
import { setupIntegrationSuite } from "./setup.js";

setupIntegrationSuite();

describe("exportAccountData", () => {
  it("exports plans, analyses, replies and reviews without encrypted credentials", async () => {
    const user = await dbUserStore.ensureUser("auth0|account-export");
    await dbPlanStore.save({
      userId: user.id,
      plan: makePlan(),
      answersUpdatedAt: null,
      coachingInputsUpdatedAt: null,
      activitiesUpdatedAt: null,
      sources: ["garmin"],
    });
    await recordGarminActivity(user.id, {
      id: 77,
      source: "garmin",
      deviceModel: "Edge 1040",
      name: "Export ride",
      type: "cycling",
      startDate: "2026-12-20T07:00:00Z",
      distance: 20000,
      movingTime: 3600,
      elapsedTime: 3700,
      totalElevationGain: 200,
      samples: [],
    });
    await saveAnalysis({
      userId: user.id,
      activityId: 77,
      model: "export-model",
      promptVersion: 1,
      text: "The analysis text.",
      planChangeNeeded: false,
      planChangeScope: "none",
      sources: ["garmin"],
    });
    await saveCoachReply({
      userId: user.id,
      kind: "activity_comment",
      target: "77",
      reply: "The reply text.",
      model: "export-model",
      planChangeNeeded: false,
      planChangeScope: "none",
      sources: ["garmin", "athlete_text"],
    });
    await savePeriodReview({
      userId: user.id,
      kind: "week",
      startDate: "2026-12-14",
      endDate: "2026-12-20",
      title: "Week review",
      summary: "The review text.",
      model: "export-model",
      promptVersion: 1,
      sources: ["garmin"],
    });
    await db.insert(llmSettings).values({
      userId: user.id,
      provider: "openrouter",
      apiKeyEncrypted: "secret-llm-cipher",
      seasonModel: "model-a",
      dailyModel: "model-b",
    });
    await db.insert(garminConnections).values({
      userId: user.id,
      garminUserId: "garmin-export-user",
      accessTokenEncrypted: "secret-garmin-access",
      refreshTokenEncrypted: "secret-garmin-refresh",
      accessTokenExpiresAt: new Date("2099-01-01T00:00:00Z"),
    });

    const exported = (await exportAccountData(user.id)) as Record<
      string,
      unknown
    >;
    const text = JSON.stringify(exported);

    expect(exported.format).toBe("killing-it-account-export");
    expect(exported.coachPlans).toHaveLength(1);
    expect(exported.activities).toHaveLength(1);
    expect(exported.activityAnalyses).toHaveLength(1);
    expect(exported.coachReplies).toHaveLength(1);
    expect(exported.periodReviews).toHaveLength(1);
    expect(exported.llmSettings).toEqual([
      expect.objectContaining({
        provider: "openrouter",
        seasonModel: "model-a",
        dailyModel: "model-b",
        apiKeyConfigured: true,
      }),
    ]);
    expect(exported.garminConnections).toEqual([
      expect.objectContaining({ garminUserId: "garmin-export-user" }),
    ]);
    expect(text).not.toContain("secret-llm-cipher");
    expect(text).not.toContain("secret-garmin-access");
    expect(text).not.toContain("secret-garmin-refresh");
  });
});
