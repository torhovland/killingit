import { and, eq, inArray } from "drizzle-orm";
import { db, type DbTransaction } from "../db/index.js";
import {
  activities,
  activityAnalyses,
  activityComments,
  activityDeletions,
  activityReviews,
  coachReplies,
  manualActivities,
} from "../db/schema.js";

/** Where a deleted activity came from. Mirrors `activity_deletions.source`. */
export type ActivitySource = "garmin" | "manual" | "upload";

/**
 * Hides an imported activity from the athlete's coaching view. Garmin keeps
 * its copy; an upload is removed, and its tombstone stops the same file from
 * being imported again. The activity row records its source, so the tombstone
 * preserves whether it arrived from Garmin or an uploaded file.
 */
export async function deleteImportedActivity(
  userId: number,
  activityId: string,
): Promise<void> {
  const now = new Date();
  await db.transaction(async (tx) => {
    const source = await storedActivitySource(tx, userId, activityId);
    await tx
      .insert(activityDeletions)
      .values({
        userId,
        source,
        activityId,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({
        target: [
          activityDeletions.userId,
          activityDeletions.source,
          activityDeletions.activityId,
        ],
      });
    await deleteSyncedActivityWork(tx, userId, activityId);
  });
}

async function storedActivitySource(
  tx: DbTransaction,
  userId: number,
  activityId: string,
): Promise<ActivitySource> {
  const numericId = Number(activityId);
  if (!Number.isInteger(numericId)) {
    return "garmin";
  }
  const rows = await tx
    .select({ source: activities.source })
    .from(activities)
    .where(
      and(eq(activities.userId, userId), eq(activities.activityId, numericId)),
    )
    .limit(1);
  return rows[0]?.source ?? "garmin";
}

/**
 * Deletes a manual activity and its coach feedback. Returns false when the
 * activity does not belong to the user.
 */
export async function deleteManualActivity(
  userId: number,
  activityId: number,
): Promise<boolean> {
  const activityIdText = String(activityId);
  const now = new Date();
  return db.transaction(async (tx) => {
    const rows = await tx
      .delete(manualActivities)
      .where(
        and(
          eq(manualActivities.userId, userId),
          eq(manualActivities.id, activityId),
        ),
      )
      .returning({ id: manualActivities.id });
    if (rows.length === 0) {
      return false;
    }

    await tx.insert(activityDeletions).values({
      userId,
      source: "manual",
      activityId: activityIdText,
      createdAt: now,
      updatedAt: now,
    });
    await deleteManualActivityFeedback(tx, userId, activityIdText);
    return true;
  });
}

/** The imported activity ids the athlete has deleted. */
export async function loadDeletedActivityIds(
  userId: number,
  source: ActivitySource,
): Promise<Set<string>> {
  const rows = await db
    .select({ activityId: activityDeletions.activityId })
    .from(activityDeletions)
    .where(
      and(
        eq(activityDeletions.userId, userId),
        eq(activityDeletions.source, source),
      ),
    );
  return new Set(rows.map((row) => row.activityId));
}

async function deleteSyncedActivityWork(
  tx: DbTransaction,
  userId: number,
  activityId: string,
): Promise<void> {
  const numericId = Number(activityId);
  await Promise.all([
    tx
      .delete(activityComments)
      .where(
        and(
          eq(activityComments.userId, userId),
          eq(activityComments.activityId, activityId),
        ),
      ),
    tx
      .delete(coachReplies)
      .where(
        and(
          eq(coachReplies.userId, userId),
          eq(coachReplies.kind, "activity_comment"),
          eq(coachReplies.target, activityId),
        ),
      ),
    tx
      .delete(activityReviews)
      .where(
        and(
          eq(activityReviews.userId, userId),
          eq(activityReviews.activityId, activityId),
        ),
      ),
    ...(Number.isNaN(numericId)
      ? []
      : [
          tx
            .delete(activityAnalyses)
            .where(
              and(
                eq(activityAnalyses.userId, userId),
                eq(activityAnalyses.activityId, numericId),
              ),
            ),
          tx
            .delete(activities)
            .where(
              and(
                eq(activities.userId, userId),
                eq(activities.activityId, numericId),
              ),
            ),
        ]),
  ]);
}

async function deleteManualActivityFeedback(
  tx: DbTransaction,
  userId: number,
  activityId: string,
): Promise<void> {
  await Promise.all([
    tx
      .delete(activityComments)
      .where(
        and(
          eq(activityComments.userId, userId),
          eq(activityComments.activityId, activityId),
        ),
      ),
    tx
      .delete(coachReplies)
      .where(
        and(
          eq(coachReplies.userId, userId),
          inArray(coachReplies.kind, ["activity_comment", "manual_activity"]),
          eq(coachReplies.target, activityId),
        ),
      ),
  ]);
}
