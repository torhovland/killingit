import { describe, expect, it, mock, spyOn } from "bun:test";
import type { GarminPushEvent } from "../../db/schema.js";
import type { GarminPushStore } from "./events.js";
import type { GarminStore, StoredGarminConnection } from "../store.js";
import { processGarminPushEvents } from "./processor.js";

function connection(userId = 7): StoredGarminConnection {
  return {
    userId,
    garminUserId: "garmin-user-1",
    accessTokenEncrypted: "a",
    refreshTokenEncrypted: "r",
    accessTokenExpiresAt: new Date("2027-01-01T00:00:00Z"),
    refreshTokenExpiresAt: null,
    connectedAt: new Date(),
    updatedAt: new Date(),
  };
}

function event(
  summaryType: string,
  payload: Record<string, unknown>,
  id = 1,
): GarminPushEvent {
  return {
    id,
    userId: null,
    summaryType,
    garminUserId: "garmin-user-1",
    summaryId: `summary-${id}`,
    payload,
    receivedAt: new Date(),
    processedAt: null,
    attempts: 0,
    lastError: null,
  };
}

function makeDeps(events: GarminPushEvent[], connected = true) {
  const processed: Array<{ id: number; userId: number | undefined }> = [];
  const failed: Array<{ id: number; message: string }> = [];
  const deleted: string[] = [];
  const pushStore: GarminPushStore = {
    enqueue: () => Promise.resolve(),
    loadPending: () => Promise.resolve(events),
    markProcessed: (entry, userId) => {
      processed.push({ id: entry.id, userId });
      return Promise.resolve();
    },
    markFailed: (id, message) => {
      failed.push({ id, message });
      return Promise.resolve();
    },
    pruneProcessed: () => Promise.resolve(),
  };
  const current = connection();
  const store: GarminStore = {
    saveConnection: () => Promise.resolve(),
    loadConnection: () => Promise.resolve(connected ? current : null),
    loadConnectionByGarminUserId: () =>
      Promise.resolve(connected ? current : null),
    deleteConnection: () => Promise.resolve(),
    deleteConnectionByGarminUserId: (garminUserId) => {
      deleted.push(garminUserId);
      return Promise.resolve(true);
    },
    deletePushEventsForUser: () => Promise.resolve(),
    saveOAuthState: () => Promise.resolve(),
    consumeOAuthState: () => Promise.resolve(null),
    deleteOAuthStatesForUser: () => Promise.resolve(),
  };
  return { pushStore, store, processed, failed, deleted };
}

describe("Garmin push processor", () => {
  it("records pushed activities and clears the processed event", async () => {
    const deps = makeDeps([
      event("activities", {
        userId: "garmin-user-1",
        summaryId: "summary-1",
        activityId: 100,
        activityType: "RUNNING",
        startTimeInSeconds: 1798000000,
        durationInSeconds: 1800,
      }),
    ]);
    const recordActivity = mock(() => Promise.resolve());

    const count = await processGarminPushEvents({
      deps: {
        pushStore: deps.pushStore,
        store: deps.store,
        recordActivity,
        recordDaily: () => Promise.resolve(),
        recordBody: () => Promise.resolve(),
      },
    });

    expect(count).toBe(1);
    expect(recordActivity).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ id: 100, type: "running" }),
    );
    expect(deps.processed).toEqual([{ id: 1, userId: 7 }]);
    expect(deps.failed).toEqual([]);
  });

  it("records health and body pushes for the connected account", async () => {
    const deps = makeDeps([
      event(
        "dailies",
        { userId: "garmin-user-1", calendarDate: "2026-12-25", steps: 8100 },
        1,
      ),
      event(
        "bodyComps",
        {
          userId: "garmin-user-1",
          summaryId: "summary-2",
          measurementTimeInSeconds: 1798000000,
          weightInGrams: 75450,
        },
        2,
      ),
    ]);
    const recordDaily = mock(() => Promise.resolve());
    const recordBody = mock(() => Promise.resolve());

    const count = await processGarminPushEvents({
      deps: {
        pushStore: deps.pushStore,
        store: deps.store,
        recordActivity: () => Promise.resolve(),
        recordDaily,
        recordBody,
      },
    });

    expect(count).toBe(2);
    expect(recordDaily).toHaveBeenCalledWith(7, {
      date: "2026-12-25",
      metrics: { steps: 8100 },
    });
    expect(recordBody).toHaveBeenCalledWith(7, [
      expect.objectContaining({ weightKg: 75.45 }),
    ]);
  });

  it("disconnects on deregistration and revoked permissions", async () => {
    const deregistered = makeDeps([
      event("deregistrations", { userId: "garmin-user-1" }),
    ]);
    await processGarminPushEvents({
      deps: { pushStore: deregistered.pushStore, store: deregistered.store },
    });
    expect(deregistered.deleted).toEqual(["garmin-user-1"]);

    const revoked = makeDeps([
      event("userPermissionsChange", {
        userId: "garmin-user-1",
        summaryId: "summary-1",
        permissions: ["WORKOUT_IMPORT"],
      }),
    ]);
    await processGarminPushEvents({
      deps: { pushStore: revoked.pushStore, store: revoked.store },
    });
    expect(revoked.deleted).toEqual(["garmin-user-1"]);

    const kept = makeDeps([
      event("userPermissionsChange", {
        userId: "garmin-user-1",
        summaryId: "summary-1",
        permissions: ["ACTIVITY_EXPORT"],
      }),
    ]);
    await processGarminPushEvents({
      deps: { pushStore: kept.pushStore, store: kept.store },
    });
    expect(kept.deleted).toEqual([]);
    expect(kept.processed).toHaveLength(1);
  });

  it("leaves an event pending when the Garmin user is not connected yet", async () => {
    const deps = makeDeps(
      [
        event("activities", {
          userId: "garmin-user-1",
          summaryId: "summary-1",
          activityId: 100,
          activityType: "RUNNING",
          startTimeInSeconds: 1798000000,
        }),
      ],
      false,
    );
    const recordActivity = mock(() => Promise.resolve());
    const log = spyOn(console, "error").mockImplementation(() => {});
    try {
      const count = await processGarminPushEvents({
        deps: {
          pushStore: deps.pushStore,
          store: deps.store,
          recordActivity,
        },
      });
      expect(count).toBe(0);
      expect(recordActivity).not.toHaveBeenCalled();
      expect(deps.processed).toEqual([]);
      expect(deps.failed).toHaveLength(1);
    } finally {
      log.mockRestore();
    }
  });

  it("records a mapping failure and retries later", async () => {
    const deps = makeDeps([
      event("activities", { userId: "garmin-user-1", summaryId: "summary-1" }),
    ]);
    const log = spyOn(console, "error").mockImplementation(() => {});
    try {
      const count = await processGarminPushEvents({
        deps: {
          pushStore: deps.pushStore,
          store: deps.store,
          recordActivity: () => Promise.resolve(),
        },
      });
      expect(count).toBe(0);
      expect(deps.failed).toEqual([
        { id: 1, message: "Could not map Garmin activities push" },
      ]);
    } finally {
      log.mockRestore();
    }
  });
});
