import { and, asc, eq, isNull, lte, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { garminPushEvents, type GarminPushEvent } from "../../db/schema.js";
import { randomUrlSafeString } from "../oauth.js";

/** Push summary types the API consumes or acknowledges. */
const GARMIN_DATA_SUMMARY_TYPES = [
  "activities",
  "manuallyUpdatedActivities",
  "activityDetails",
  "dailies",
  "sleeps",
  "bodyComps",
  "stressDetails",
  "userMetrics",
  "pulseox",
  "allDayRespiration",
  "hrv",
] as const;

const GARMIN_CONTROL_SUMMARY_TYPES = [
  "deregistrations",
  "userPermissionsChange",
] as const;

const DATA_TYPES = new Set<string>(GARMIN_DATA_SUMMARY_TYPES);
const CONTROL_TYPES = new Set<string>(GARMIN_CONTROL_SUMMARY_TYPES);
const SUPPORTED_TYPES = new Set<string>([
  ...GARMIN_DATA_SUMMARY_TYPES,
  ...GARMIN_CONTROL_SUMMARY_TYPES,
]);

export const dbGarminPushStore: GarminPushStore = {
  enqueue: enqueueGarminPushEvents,
  loadPending: loadPendingGarminPushEvents,
  markProcessed: markGarminPushEventProcessed,
  markFailed: markGarminPushEventFailed,
  pruneProcessed: pruneProcessedGarminPushEvents,
};

/** One validated summary item ready to be stored in the push inbox. */
export interface GarminPushEventInput {
  summaryType: string;
  garminUserId: string;
  summaryId: string;
  payload: Record<string, unknown>;
  userId?: number | null;
}

class GarminWebhookPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GarminWebhookPayloadError";
  }
}

/**
 * Validates a Garmin push body and returns its supported summary items. A
 * malformed body raises; unknown summary types are acknowledged and ignored.
 */
export function parseGarminWebhookPayload(
  body: unknown,
): GarminPushEventInput[] {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new GarminWebhookPayloadError("Garmin push body must be an object");
  }
  const events: GarminPushEventInput[] = [];
  for (const [summaryType, value] of Object.entries(body)) {
    if (!Array.isArray(value)) {
      throw new GarminWebhookPayloadError(
        `Garmin push ${summaryType} must be a list`,
      );
    }
    if (!SUPPORTED_TYPES.has(summaryType)) {
      continue;
    }
    for (const item of value) {
      events.push(parseSummaryItem(summaryType, item));
    }
  }
  return events;
}

function parseSummaryItem(
  summaryType: string,
  item: unknown,
): GarminPushEventInput {
  if (typeof item !== "object" || item === null || Array.isArray(item)) {
    throw new GarminWebhookPayloadError("Garmin push item must be an object");
  }
  const payload = item as Record<string, unknown>;
  const garminUserId = payload.userId;
  if (typeof garminUserId !== "string" || garminUserId.trim() === "") {
    throw new GarminWebhookPayloadError("Garmin push item is missing userId");
  }
  const rawSummaryId = payload.summaryId;
  const hasSummaryId =
    typeof rawSummaryId === "string" && rawSummaryId.trim() !== "";
  if (DATA_TYPES.has(summaryType) && !hasSummaryId) {
    throw new GarminWebhookPayloadError(
      `Garmin ${summaryType} item is missing summaryId`,
    );
  }
  if (CONTROL_TYPES.has(summaryType) && !hasSummaryId) {
    // Deregistration notifications carry no summaryId; each event is its own
    // idempotent delete, so a random key safely acknowledges retries.
    return {
      summaryType,
      garminUserId: garminUserId.trim(),
      summaryId: `${summaryType}:${randomUrlSafeString(12)}`,
      payload,
    };
  }
  return {
    summaryType,
    garminUserId: garminUserId.trim(),
    summaryId: String(rawSummaryId),
    payload,
  };
}

/** Inserts one batch of push events, ignoring duplicate summary ids. */
async function enqueueGarminPushEvents(
  events: readonly GarminPushEventInput[],
): Promise<void> {
  if (events.length === 0) {
    return;
  }
  const rows = events.map((event) => ({
    userId: event.userId ?? null,
    summaryType: event.summaryType,
    garminUserId: event.garminUserId,
    summaryId: event.summaryId,
    payload: event.payload,
  }));
  await db
    .insert(garminPushEvents)
    .values(rows)
    .onConflictDoNothing({
      target: [
        garminPushEvents.garminUserId,
        garminPushEvents.summaryType,
        garminPushEvents.summaryId,
      ],
    });
}

/** Loads the oldest pending events for processing. */
async function loadPendingGarminPushEvents(
  limit = 100,
): Promise<GarminPushEvent[]> {
  return db
    .select()
    .from(garminPushEvents)
    .where(isNull(garminPushEvents.processedAt))
    .orderBy(asc(garminPushEvents.id))
    .limit(limit);
}

/** Marks one event processed and drops its raw payload. */
async function markGarminPushEventProcessed(
  event: Pick<GarminPushEvent, "id" | "userId">,
  userId?: number,
): Promise<void> {
  await db
    .update(garminPushEvents)
    .set({
      processedAt: new Date(),
      lastError: null,
      attempts: sql`${garminPushEvents.attempts} + 1`,
      payload: {},
      userId: userId ?? event.userId,
    })
    .where(eq(garminPushEvents.id, event.id));
}

/** Records a failed processing attempt so the event is retried later. */
async function markGarminPushEventFailed(
  id: number,
  message: string,
): Promise<void> {
  await db
    .update(garminPushEvents)
    .set({
      attempts: sql`${garminPushEvents.attempts} + 1`,
      lastError: message.slice(0, 1000),
    })
    .where(eq(garminPushEvents.id, id));
}

/** Removes processed rows older than the retention cutoff. */
async function pruneProcessedGarminPushEvents(before: Date): Promise<void> {
  await db
    .delete(garminPushEvents)
    .where(
      and(
        lte(garminPushEvents.processedAt, before),
        sql`${garminPushEvents.processedAt} is not null`,
      ),
    );
}

/** The event store behind the webhook and processor, injectable for tests. */
export interface GarminPushStore {
  enqueue: typeof enqueueGarminPushEvents;
  loadPending: typeof loadPendingGarminPushEvents;
  markProcessed: typeof markGarminPushEventProcessed;
  markFailed: typeof markGarminPushEventFailed;
  pruneProcessed: typeof pruneProcessedGarminPushEvents;
}
