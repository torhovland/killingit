import "./setup.js";
import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import type { Activity } from "@killingit/shared";
import { db } from "../src/db/index.js";
import { garminPushEvents } from "../src/db/schema.js";
import {
  loadStoredActivityFeed,
  recordGarminActivity,
} from "../src/coaching/activityStore.js";
import { deleteImportedActivity } from "../src/coaching/deletions.js";
import { dbGarminPushStore } from "../src/garmin/push/events.js";
import { processGarminPushEvents } from "../src/garmin/push/processor.js";
import { dbGarminStore } from "../src/garmin/store.js";
import { seedSyntheticGarminData } from "../src/garmin/synthetic.js";
import { loadDailyHealthForUser } from "../src/metrics/dailyMetrics.js";
import { dbUserStore } from "../src/users/store.js";
import { setupIntegrationSuite } from "./setup.js";

setupIntegrationSuite();

function summary(id: number): Activity {
  return {
    id,
    name: "Push summary",
    type: "running",
    startDate: "2026-12-20T07:00:00Z",
    distance: 5000,
    movingTime: 1800,
    elapsedTime: 1800,
    totalElevationGain: 20,
    samples: [],
  };
}

function withDetails(id: number): Activity {
  return {
    ...summary(id),
    samples: [
      {
        timestamp: "2026-12-20T07:00:00Z",
        heartRate: 130,
        cadence: 170,
        distance: 0,
      },
      {
        timestamp: "2026-12-20T07:10:00Z",
        heartRate: 145,
        cadence: 176,
        distance: 1700,
      },
    ],
  };
}

describe("Garmin push storage", () => {
  it("stores a summary, keeps details on a summary update, and honours local deletion", async () => {
    const user = await dbUserStore.ensureUser("auth0|garmin-push-details");
    await recordGarminActivity(user.id, withDetails(101));

    const detailed = await loadStoredActivityFeed(user.id, "samples");
    expect(detailed.activities[0]?.sampleCount).toBe(2);

    await recordGarminActivity(user.id, {
      ...summary(101),
      name: "Renamed push summary",
    });
    const updated = await loadStoredActivityFeed(user.id, "samples");
    expect(updated.activities[0]?.name).toBe("Renamed push summary");
    expect(updated.activities[0]?.sampleCount).toBe(2);

    await deleteImportedActivity(user.id, "101");
    await recordGarminActivity(user.id, withDetails(101));
    expect((await loadStoredActivityFeed(user.id)).activities).toEqual([]);
  });

  it("deduplicates push events and processes an activity from the inbox", async () => {
    const user = await dbUserStore.ensureUser("auth0|garmin-push-inbox");
    await dbGarminStore.saveConnection(user.id, {
      garminUserId: "garmin-inbox-user",
      accessTokenEncrypted: "v2:a",
      refreshTokenEncrypted: "v2:r",
      accessTokenExpiresAt: new Date("2027-01-01T00:00:00Z"),
      refreshTokenExpiresAt: null,
    });
    const input = {
      summaryType: "activities",
      garminUserId: "garmin-inbox-user",
      summaryId: "push-summary-1",
      userId: user.id,
      payload: {
        userId: "garmin-inbox-user",
        summaryId: "push-summary-1",
        activityId: 500,
        activityType: "RUNNING",
        activityName: "Pushed run",
        startTimeInSeconds: 1798000000,
        durationInSeconds: 1200,
        distanceInMeters: 4000,
      },
    };
    await dbGarminPushStore.enqueue([input]);
    await dbGarminPushStore.enqueue([input]);

    const pending = await dbGarminPushStore.loadPending(200);
    expect(
      pending.filter((event) => event.summaryId === "push-summary-1"),
    ).toHaveLength(1);

    const processed = await processGarminPushEvents();
    expect(processed).toBeGreaterThanOrEqual(1);

    const feed = await loadStoredActivityFeed(user.id, "samples");
    expect(feed.activities[0]).toMatchObject({
      id: 500,
      name: "Pushed run",
      type: "running",
      distance: 4000,
    });
    const rows = await db
      .select()
      .from(garminPushEvents)
      .where(eq(garminPushEvents.summaryId, "push-summary-1"));
    expect(rows[0]?.processedAt).not.toBeNull();
    expect(rows[0]?.payload).toEqual({});
  });

  it("seeds invented activities and daily health for non-production", async () => {
    const user = await dbUserStore.ensureUser("auth0|garmin-synthetic");
    await seedSyntheticGarminData(user.id, "2026-12-26");

    const feed = await loadStoredActivityFeed(user.id, "samples");
    expect(feed.activities.map((activity) => activity.name)).toEqual([
      "Synthetic easy run",
      "Synthetic tempo ride",
      "Synthetic strength session",
    ]);
    const health = await loadDailyHealthForUser(
      user.id,
      "2026-12-20",
      "2026-12-26",
    );
    expect(health).toContainEqual({
      metric: "resting_heart_rate",
      date: "2026-12-25",
      value: 52,
    });
  });

  it("deletes queued pushes when the Garmin connection is disconnected", async () => {
    const user = await dbUserStore.ensureUser("auth0|garmin-push-disconnect");
    await dbGarminStore.saveConnection(user.id, {
      garminUserId: "garmin-disconnect-user",
      accessTokenEncrypted: "v2:a",
      refreshTokenEncrypted: "v2:r",
      accessTokenExpiresAt: new Date("2027-01-01T00:00:00Z"),
      refreshTokenExpiresAt: null,
    });
    await dbGarminPushStore.enqueue([
      {
        summaryType: "dailies",
        garminUserId: "garmin-disconnect-user",
        summaryId: "disconnect-daily-1",
        userId: user.id,
        payload: { calendarDate: "2026-12-25", steps: 10 },
      },
    ]);

    await dbGarminStore.deleteConnection(user.id);

    const rows = await db
      .select()
      .from(garminPushEvents)
      .where(eq(garminPushEvents.garminUserId, "garmin-disconnect-user"));
    expect(rows).toEqual([]);
    expect(await dbGarminStore.loadConnection(user.id)).toBeNull();
  });
});
