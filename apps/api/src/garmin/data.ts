import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  activities,
  activityAnalyses,
  activityComments,
  activityDeletions,
  activityReviews,
  athleteDailyMetrics,
  athleteMetrics,
  athleteThresholds,
  coachPlans,
  coachQuestions,
  coachReplies,
  garminPushEvents,
  periodReviews,
  planDayCalories,
  planWeekTotals,
} from "../db/schema.js";

/**
 * Deletes every Garmin-sourced activity and Garmin-derived record for an
 * account, keeping manual entries, uploaded FIT files, athlete-entered values,
 * meals and settings. Used by the athlete's explicit "Delete Garmin data"
 * action after disconnecting.
 */
export async function deleteGarminData(userId: number): Promise<void> {
  await db.transaction(async (tx) => {
    const garminActivities = await tx
      .select({ activityId: activities.activityId })
      .from(activities)
      .where(
        and(eq(activities.userId, userId), eq(activities.source, "garmin")),
      );
    const activityIds = garminActivities.map((row) => row.activityId);
    const activityIdTexts = activityIds.map(String);

    if (activityIds.length > 0) {
      await tx
        .delete(activityAnalyses)
        .where(
          and(
            eq(activityAnalyses.userId, userId),
            inArray(activityAnalyses.activityId, activityIds),
          ),
        );
      await tx
        .delete(activityComments)
        .where(
          and(
            eq(activityComments.userId, userId),
            inArray(activityComments.activityId, activityIdTexts),
          ),
        );
      await tx
        .delete(activityReviews)
        .where(
          and(
            eq(activityReviews.userId, userId),
            inArray(activityReviews.activityId, activityIdTexts),
          ),
        );
      await tx
        .delete(coachReplies)
        .where(
          and(
            eq(coachReplies.userId, userId),
            eq(coachReplies.kind, "activity_comment"),
            inArray(coachReplies.target, activityIdTexts),
          ),
        );
      await tx
        .delete(coachQuestions)
        .where(
          and(
            eq(coachQuestions.userId, userId),
            inArray(coachQuestions.target, activityIdTexts),
          ),
        );
      await tx
        .delete(activityDeletions)
        .where(
          and(
            eq(activityDeletions.userId, userId),
            eq(activityDeletions.source, "garmin"),
          ),
        );
      await tx
        .delete(activities)
        .where(
          and(eq(activities.userId, userId), eq(activities.source, "garmin")),
        );
    }

    await tx
      .delete(athleteDailyMetrics)
      .where(
        and(
          eq(athleteDailyMetrics.userId, userId),
          eq(athleteDailyMetrics.source, "garmin"),
        ),
      );
    await tx
      .delete(athleteMetrics)
      .where(
        and(
          eq(athleteMetrics.userId, userId),
          eq(athleteMetrics.source, "garmin"),
        ),
      );
    await tx
      .delete(athleteThresholds)
      .where(
        and(
          eq(athleteThresholds.userId, userId),
          eq(athleteThresholds.source, "garmin"),
        ),
      );
    await tx
      .delete(garminPushEvents)
      .where(eq(garminPushEvents.userId, userId));

    const garminSource = sql`${coachPlans.sources} @> '["garmin"]'::jsonb`;
    const removedPlans = await tx
      .delete(coachPlans)
      .where(and(eq(coachPlans.userId, userId), garminSource))
      .returning({ id: coachPlans.id });
    if (removedPlans.length > 0) {
      await tx.delete(planWeekTotals).where(eq(planWeekTotals.userId, userId));
      await tx
        .delete(planDayCalories)
        .where(eq(planDayCalories.userId, userId));
    }
    await tx
      .delete(coachReplies)
      .where(
        and(
          eq(coachReplies.userId, userId),
          sql`${coachReplies.sources} @> '["garmin"]'::jsonb`,
        ),
      );
    await tx
      .delete(periodReviews)
      .where(
        and(
          eq(periodReviews.userId, userId),
          sql`${periodReviews.sources} @> '["garmin"]'::jsonb`,
        ),
      );
    await tx
      .delete(coachQuestions)
      .where(
        and(
          eq(coachQuestions.userId, userId),
          sql`${coachQuestions.sources} @> '["garmin"]'::jsonb`,
        ),
      );
  });
}
