import { eq, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { athleteReadingState } from "../db/schema.js";

/** How often a reading re-reads the whole history to heal drift. */
const FULL_READ_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

/** How far the athlete reading has consumed the athlete's own text. */
export interface AthleteReadingState {
  /** The newest athlete-text timestamp a successful reading consumed. */
  watermark: Date | null;
  /** When a full-history reconciliation last completed. */
  lastFullReadAt: Date | null;
}

/** A reading that predates the stored state. */
export const EMPTY_ATHLETE_READING_STATE: AthleteReadingState = {
  watermark: null,
  lastFullReadAt: null,
};

/**
 * Persists how far the reading has consumed the athlete's text. Kept behind an
 * interface so a plan run can be tested without Postgres.
 */
export interface AthleteReadingStore {
  load(userId: number): Promise<AthleteReadingState>;
  /**
   * Records a successful read. The watermark moves only after the model replied
   * and the measurement and event writes succeeded, so a failed or skipped
   * reading leaves the text to be retried.
   */
  record(
    userId: number,
    input: { watermark: Date | null; fullRead: boolean },
  ): Promise<void>;
}

/** PostgreSQL-backed reading watermark, one row per account. */
export const dbAthleteReadingStore: AthleteReadingStore = {
  async load(userId) {
    const [row] = await db
      .select({
        watermark: athleteReadingState.watermark,
        lastFullReadAt: athleteReadingState.lastFullReadAt,
      })
      .from(athleteReadingState)
      .where(eq(athleteReadingState.userId, userId))
      .limit(1);
    return row ?? EMPTY_ATHLETE_READING_STATE;
  },

  async record(userId, input) {
    const now = new Date();
    await db
      .insert(athleteReadingState)
      .values({
        userId,
        watermark: input.watermark,
        lastFullReadAt: input.fullRead ? now : null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: athleteReadingState.userId,
        set: {
          watermark: input.watermark,
          // A delta read leaves the previous reconciliation timestamp alone.
          lastFullReadAt: input.fullRead
            ? now
            : sql`${athleteReadingState.lastFullReadAt}`,
          updatedAt: now,
        },
      });
  },
};

/**
 * True when the next reading should send the whole history: the first read,
 * after a long gap, or when no full read has completed yet.
 */
export function fullReadingDue(state: AthleteReadingState, now: Date): boolean {
  if (state.lastFullReadAt === null) {
    return true;
  }
  return (
    now.getTime() - state.lastFullReadAt.getTime() >= FULL_READ_INTERVAL_MS
  );
}
