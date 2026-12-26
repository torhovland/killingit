import type { GarminPushEvent } from "../../db/schema.js";
import { recordGarminActivity } from "../../coaching/activityStore.js";
import { errorMessage } from "../../lib/errorMessage.js";
import { recordGarminDailyMetrics } from "../../metrics/dailyMetrics.js";
import { recordGarminBodyMetrics } from "../../metrics/store.js";
import { dbGarminStore, type GarminStore } from "../store.js";
import { dbGarminPushStore, type GarminPushStore } from "./events.js";
import {
  mapActivityDetailsPush,
  mapActivityPush,
  mapHealthPush,
} from "./mapping.js";

const PROCESSED_RETENTION_MS = 8 * 24 * 60 * 60 * 1000;
const PENDING_BATCH_SIZE = 100;

class UnknownGarminUserError extends Error {
  constructor(garminUserId: string) {
    super(`No connected account for Garmin user ${garminUserId}`);
    this.name = "UnknownGarminUserError";
  }
}

export interface GarminPushProcessorDeps {
  store?: GarminStore;
  pushStore?: GarminPushStore;
  recordActivity?: typeof recordGarminActivity;
  recordDaily?: typeof recordGarminDailyMetrics;
  recordBody?: typeof recordGarminBodyMetrics;
  now?: () => Date;
}

let activeDrain: Promise<number> | null = null;
let drainAgain = false;

/**
 * Processes pending Garmin push events. The webhook schedules this after
 * storing and acknowledging the payload; a feed load also awaits it so a
 * visit sees events that a throttled background task has not finished.
 * Concurrent callers share one drain, which runs another batch when a new
 * event arrives while it is active.
 */
export function processGarminPushEvents(
  options: { limit?: number; deps?: GarminPushProcessorDeps } = {},
): Promise<number> {
  if (activeDrain !== null) {
    drainAgain = true;
    return activeDrain;
  }
  const started = runDrains(options).finally(() => {
    activeDrain = null;
  });
  activeDrain = started;
  return started;
}

async function runDrains(options: {
  limit?: number;
  deps?: GarminPushProcessorDeps;
}): Promise<number> {
  let total = 0;
  do {
    drainAgain = false;
    total += await drainGarminPushEvents(options);
  } while (drainAgain);
  return total;
}

async function drainGarminPushEvents(options: {
  limit?: number;
  deps?: GarminPushProcessorDeps;
}): Promise<number> {
  const deps = options.deps ?? {};
  const pushStore = deps.pushStore ?? dbGarminPushStore;
  const events = await pushStore.loadPending(
    options.limit ?? PENDING_BATCH_SIZE,
  );
  let processed = 0;
  for (const event of events) {
    try {
      await processGarminEvent(event, deps, pushStore);
      processed += 1;
    } catch (err) {
      const message = errorMessage(err);
      await pushStore.markFailed(event.id, message);
      if (!(err instanceof UnknownGarminUserError)) {
        console.error(`[garmin] push processing failed: ${message}`, err);
      }
    }
  }
  if (processed > 0) {
    const cutoff = new Date(
      (deps.now?.() ?? new Date()).getTime() - PROCESSED_RETENTION_MS,
    );
    await pushStore.pruneProcessed(cutoff).catch((err: unknown) => {
      console.error("[garmin] could not prune processed pushes:", err);
    });
  }
  return processed;
}

async function processGarminEvent(
  event: GarminPushEvent,
  deps: GarminPushProcessorDeps,
  pushStore: GarminPushStore,
): Promise<void> {
  const store = deps.store ?? dbGarminStore;
  if (event.summaryType === "deregistrations") {
    await pushStore.markProcessed(event);
    await store.deleteConnectionByGarminUserId(event.garminUserId);
    return;
  }

  const connection = await store.loadConnectionByGarminUserId(
    event.garminUserId,
  );
  if (connection === null) {
    throw new UnknownGarminUserError(event.garminUserId);
  }
  if (event.summaryType === "userPermissionsChange") {
    if (permissionsRevoked(event.payload.permissions)) {
      await pushStore.markProcessed(event, connection.userId);
      await store.deleteConnectionByGarminUserId(event.garminUserId);
      return;
    }
    await pushStore.markProcessed(event, connection.userId);
    return;
  }

  await applyDataEvent(event, connection.userId, deps);
  await pushStore.markProcessed(event, connection.userId);
}

function permissionsRevoked(permissions: unknown): boolean {
  if (!Array.isArray(permissions)) {
    return false;
  }
  const granted = new Set(
    permissions.filter((entry): entry is string => typeof entry === "string"),
  );
  return !granted.has("ACTIVITY_EXPORT") && !granted.has("HEALTH_EXPORT");
}

async function applyDataEvent(
  event: GarminPushEvent,
  userId: number,
  deps: GarminPushProcessorDeps,
): Promise<void> {
  if (
    event.summaryType === "activities" ||
    event.summaryType === "manuallyUpdatedActivities"
  ) {
    const activity = mapActivityPush(event.payload);
    if (activity === undefined) {
      throw new Error(`Could not map Garmin ${event.summaryType} push`);
    }
    await (deps.recordActivity ?? recordGarminActivity)(userId, activity);
    return;
  }
  if (event.summaryType === "activityDetails") {
    const activity = mapActivityDetailsPush(event.payload);
    if (activity === undefined) {
      throw new Error("Could not map Garmin activityDetails push");
    }
    await (deps.recordActivity ?? recordGarminActivity)(userId, activity);
    return;
  }
  const mapped = mapHealthPush(event.summaryType, event.payload);
  if (mapped.daily !== undefined) {
    await (deps.recordDaily ?? recordGarminDailyMetrics)(userId, mapped.daily);
  }
  if (mapped.body !== undefined && mapped.body.length > 0) {
    await (deps.recordBody ?? recordGarminBodyMetrics)(userId, mapped.body);
  }
}
