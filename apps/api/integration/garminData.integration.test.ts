import "./setup.js";
import { describe, expect, it } from "bun:test";
import type { Activity } from "@killingit/shared";
import { eq } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  athleteDailyMetrics,
  athleteMetrics,
  coachPlans,
  coachReplies,
} from "../src/db/schema.js";
import {
  loadStoredActivityFeed,
  recordGarminActivity,
  recordUploadedActivity,
} from "../src/coaching/activityStore.js";
import { deleteGarminData } from "../src/garmin/data.js";
import {
  loadMetricPoints,
  recordUserBodyMetrics,
} from "../src/metrics/store.js";
import {
  recordGarminDailyMetrics,
  loadDailyHealthForUser,
} from "../src/metrics/dailyMetrics.js";
import { dbPlanStore } from "../src/plans/store.js";
import { saveCoachReply } from "../src/plans/replies.js";
import { dbUserStore } from "../src/users/store.js";
import { makePlan } from "./planFixture.js";
import { setupIntegrationSuite } from "./setup.js";

setupIntegrationSuite();

function activity(
  id: number,
  source: "garmin" | "upload" = "garmin",
): Activity {
  return {
    id,
    source,
    name: source === "garmin" ? "Garmin ride" : "Uploaded ride",
    type: "cycling",
    startDate: "2026-12-20T07:00:00Z",
    distance: 20000,
    movingTime: 3600,
    elapsedTime: 3700,
    totalElevationGain: 200,
    samples: [],
  };
}

describe("deleteGarminData", () => {
  it("removes Garmin-sourced and derived records while keeping other sources", async () => {
    const user = await dbUserStore.ensureUser("auth0|delete-garmin-data");
    await recordGarminActivity(user.id, activity(1));
    await recordUploadedActivity(user.id, activity(2, "upload"));
    await recordGarminDailyMetrics(user.id, {
      date: "2026-12-20",
      metrics: { resting_heart_rate: 50 },
    });
    await recordUserBodyMetrics(user.id, {
      date: "2026-12-20",
      weightKg: 75,
    });
    await db.insert(athleteMetrics).values({
      userId: user.id,
      metric: "body_fat",
      source: "garmin",
      date: "2026-12-20",
      value: 18,
    });
    await dbPlanStore.save({
      userId: user.id,
      plan: makePlan(),
      answersUpdatedAt: null,
      coachingInputsUpdatedAt: null,
      activitiesUpdatedAt: null,
      sources: ["garmin"],
    });
    await saveCoachReply({
      userId: user.id,
      kind: "weekly_note",
      target: "2026-12-14",
      reply: "Derived from Garmin.",
      model: "test-model",
      planChangeNeeded: false,
      planChangeScope: "none",
      sources: ["garmin", "athlete_text"],
    });

    await deleteGarminData(user.id);

    const feed = await loadStoredActivityFeed(user.id);
    expect(feed.activities.map((entry) => entry.source)).toEqual(["upload"]);
    expect(
      (
        await db
          .select()
          .from(athleteDailyMetrics)
          .where(eq(athleteDailyMetrics.userId, user.id))
      ).length,
    ).toBe(0);
    expect(await loadMetricPoints(user.id, "weight")).toEqual([
      { date: "2026-12-20", value: 75, source: "user" },
    ]);
    expect(await loadMetricPoints(user.id, "body_fat")).toEqual([]);
    expect(
      await db.select().from(coachPlans).where(eq(coachPlans.userId, user.id)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(coachReplies)
        .where(eq(coachReplies.userId, user.id)),
    ).toEqual([]);
    expect(
      await loadDailyHealthForUser(user.id, "2026-12-01", "2026-12-26"),
    ).toEqual([]);
  });
});
