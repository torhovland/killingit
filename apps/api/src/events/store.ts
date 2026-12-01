import type { AthleteEvent } from "@killingit/shared";
import { asc, eq } from "drizzle-orm";
import { db, type DbExecutor } from "../db/index.js";
import { athleteEvents } from "../db/schema.js";
import {
  deltaReadingDelete,
  FULL_READ_SCOPE,
  readingSourceOf,
  type AthleteReadingWriteScope,
} from "../coaching/readingWriteScope.js";

/** One event the reading returned, with the entry that produced it. */
export interface SourcedAthleteEvent extends AthleteEvent {
  /** The source entry id, such as `weekly_note:2026-10-27`. */
  source?: string | null | undefined;
}

/**
 * The identity of one dated event, used to drop a duplicate. The stored list
 * and the reading's normalised list both build it here, so the two cannot
 * dedupe the same input differently.
 */
export function eventKey(
  event: Pick<AthleteEvent, "startDate" | "endDate" | "title">,
): string {
  return `${event.startDate}\u0000${event.endDate ?? ""}\u0000${event.title}`;
}

/**
 * Loads every dated goal and event stored for the account, earliest first.
 * These are facts the athlete stated, so nothing here is derived from the plan.
 */
export async function loadAthleteEvents(
  userId: number,
): Promise<AthleteEvent[]> {
  const rows = await db
    .select()
    .from(athleteEvents)
    .where(eq(athleteEvents.userId, userId))
    .orderBy(asc(athleteEvents.startDate));
  return rows.map((row) => ({
    startDate: row.startDate,
    endDate: row.endDate,
    title: row.title,
    kind: row.kind,
  }));
}

/**
 * Replaces every stored event for the account. Used by a caller that holds the
 * complete list, such as the season simulation. A reading merges instead; see
 * {@link recordAthleteEventReading}.
 */
export async function replaceAthleteEvents(
  userId: number,
  events: readonly AthleteEvent[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(athleteEvents).where(eq(athleteEvents.userId, userId));
    await insertEvents(
      tx,
      userId,
      dedupe(events, () => null),
    );
  });
}

/**
 * Stores the events a reading returned. A full read replaces every stored
 * event, matching its authoritative answer. A delta read deletes only the
 * events its own sources produced, plus any event whose source entry no longer
 * exists, and leaves an event another source already stored. A failed read
 * never reaches this function, so the previous list survives an outage.
 */
export async function recordAthleteEventReading(
  userId: number,
  events: readonly SourcedAthleteEvent[],
  scope: AthleteReadingWriteScope = FULL_READ_SCOPE,
): Promise<void> {
  await db.transaction(async (tx) => {
    if (scope.full) {
      await tx.delete(athleteEvents).where(eq(athleteEvents.userId, userId));
    } else {
      const condition = deltaReadingDelete(
        userId,
        athleteEvents.userId,
        athleteEvents.readingSource,
        scope,
      );
      if (condition !== null) {
        await tx.delete(athleteEvents).where(condition);
      }
    }

    const existing = await tx
      .select({
        startDate: athleteEvents.startDate,
        endDate: athleteEvents.endDate,
        title: athleteEvents.title,
      })
      .from(athleteEvents)
      .where(eq(athleteEvents.userId, userId));
    const stored = new Set(existing.map((row) => eventKey(row)));
    const allowed = new Set(scope.origins);
    await insertEvents(
      tx,
      userId,
      dedupe(events, (event) => readingSourceOf(event.source, allowed)).filter(
        (event) => !stored.has(eventKey(event)),
      ),
    );
  });
}

/** Keeps one event per identity, the first one in the input order. */
function dedupe(
  events: readonly SourcedAthleteEvent[],
  sourceOf: (event: SourcedAthleteEvent) => string | null,
): (AthleteEvent & { readingSource: string | null })[] {
  const byKey = new Map<
    string,
    AthleteEvent & { readingSource: string | null }
  >();
  for (const event of events) {
    const key = eventKey(event);
    if (byKey.has(key)) {
      continue;
    }
    byKey.set(key, {
      startDate: event.startDate,
      endDate: event.endDate,
      title: event.title,
      kind: event.kind,
      readingSource: sourceOf(event),
    });
  }
  return [...byKey.values()];
}

/** Writes the prepared event rows in one statement. */
async function insertEvents(
  executor: DbExecutor,
  userId: number,
  events: readonly (AthleteEvent & { readingSource: string | null })[],
): Promise<void> {
  if (events.length === 0) {
    return;
  }
  const now = new Date();
  await executor.insert(athleteEvents).values(
    events.map((event) => ({
      userId,
      startDate: event.startDate,
      endDate: event.endDate,
      title: event.title,
      kind: event.kind,
      readingSource: event.readingSource,
      createdAt: now,
      updatedAt: now,
    })),
  );
}
