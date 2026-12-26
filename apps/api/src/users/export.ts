import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  activities,
  activityAnalyses,
  activityComments,
  activityDeletions,
  activityReviews,
  athleteDailyMetrics,
  athleteEvents,
  athleteMetrics,
  athleteReadingState,
  athleteThresholds,
  coachPlans,
  coachQuestions,
  coachReplies,
  coachingSurveyAdjustments,
  foodEntries,
  garminConnections,
  garminPushEvents,
  llmCalls,
  llmCostDaily,
  llmSettings,
  manualActivities,
  periodReviews,
  planDayCalories,
  planGenerations,
  planWeekTotals,
  questionAnswers,
  questionVersions,
  users,
  weeklyNotes,
} from "../db/schema.js";

/**
 * Self-service JSON export of every record the app holds for one account.
 * Credentials and tokens are never decrypted or included; only their presence
 * and non-secret connection metadata are exported.
 */
export async function exportAccountData(userId: number): Promise<unknown> {
  const [
    userRows,
    answers,
    adjustments,
    events,
    readingState,
    activityRows,
    analyses,
    comments,
    reviews,
    deletions,
    manualRows,
    weeklyNoteRows,
    replyRows,
    reviewRows,
    questionRows,
    planRows,
    weekTotalRows,
    dayCalorieRows,
    generationRows,
    metricRows,
    dailyMetricRows,
    thresholdRows,
    foodRows,
    llmSettingRows,
    garminConnectionRows,
    garminPushRows,
    llmCallRows,
    costRows,
  ] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)),
    db
      .select({
        id: questionAnswers.id,
        questionVersionId: questionAnswers.questionVersionId,
        prompt: questionVersions.prompt,
        version: questionVersions.version,
        answer: questionAnswers.answer,
        createdAt: questionAnswers.createdAt,
        updatedAt: questionAnswers.updatedAt,
      })
      .from(questionAnswers)
      .innerJoin(
        questionVersions,
        eq(questionAnswers.questionVersionId, questionVersions.id),
      )
      .where(eq(questionAnswers.userId, userId)),
    db
      .select()
      .from(coachingSurveyAdjustments)
      .where(eq(coachingSurveyAdjustments.userId, userId)),
    db.select().from(athleteEvents).where(eq(athleteEvents.userId, userId)),
    db
      .select()
      .from(athleteReadingState)
      .where(eq(athleteReadingState.userId, userId)),
    db.select().from(activities).where(eq(activities.userId, userId)),
    db
      .select()
      .from(activityAnalyses)
      .where(eq(activityAnalyses.userId, userId)),
    db
      .select()
      .from(activityComments)
      .where(eq(activityComments.userId, userId)),
    db.select().from(activityReviews).where(eq(activityReviews.userId, userId)),
    db
      .select()
      .from(activityDeletions)
      .where(eq(activityDeletions.userId, userId)),
    db
      .select()
      .from(manualActivities)
      .where(eq(manualActivities.userId, userId)),
    db.select().from(weeklyNotes).where(eq(weeklyNotes.userId, userId)),
    db.select().from(coachReplies).where(eq(coachReplies.userId, userId)),
    db.select().from(periodReviews).where(eq(periodReviews.userId, userId)),
    db.select().from(coachQuestions).where(eq(coachQuestions.userId, userId)),
    db.select().from(coachPlans).where(eq(coachPlans.userId, userId)),
    db.select().from(planWeekTotals).where(eq(planWeekTotals.userId, userId)),
    db.select().from(planDayCalories).where(eq(planDayCalories.userId, userId)),
    db.select().from(planGenerations).where(eq(planGenerations.userId, userId)),
    db.select().from(athleteMetrics).where(eq(athleteMetrics.userId, userId)),
    db
      .select()
      .from(athleteDailyMetrics)
      .where(eq(athleteDailyMetrics.userId, userId)),
    db
      .select()
      .from(athleteThresholds)
      .where(eq(athleteThresholds.userId, userId)),
    db.select().from(foodEntries).where(eq(foodEntries.userId, userId)),
    db
      .select({
        provider: llmSettings.provider,
        seasonModel: llmSettings.seasonModel,
        dailyModel: llmSettings.dailyModel,
        updatedAt: llmSettings.updatedAt,
        apiKeyConfigured: llmSettings.apiKeyEncrypted,
      })
      .from(llmSettings)
      .where(eq(llmSettings.userId, userId))
      .then((rows) =>
        rows.map(({ apiKeyConfigured, ...row }) => ({
          ...row,
          apiKeyConfigured: apiKeyConfigured !== "",
        })),
      ),
    db
      .select({
        garminUserId: garminConnections.garminUserId,
        connectedAt: garminConnections.connectedAt,
        updatedAt: garminConnections.updatedAt,
        accessTokenExpiresAt: garminConnections.accessTokenExpiresAt,
        refreshTokenExpiresAt: garminConnections.refreshTokenExpiresAt,
      })
      .from(garminConnections)
      .where(eq(garminConnections.userId, userId)),
    db
      .select()
      .from(garminPushEvents)
      .where(eq(garminPushEvents.userId, userId)),
    db.select().from(llmCalls).where(eq(llmCalls.userId, userId)),
    db.select().from(llmCostDaily).where(eq(llmCostDaily.userId, userId)),
  ]);

  return {
    format: "killing-it-account-export",
    version: 1,
    exportedAt: new Date().toISOString(),
    account: userRows[0] ?? null,
    answers,
    coachingSurveyAdjustments: adjustments,
    events,
    athleteReadingState: readingState,
    activities: activityRows,
    activityAnalyses: analyses,
    activityComments: comments,
    activityReviews: reviews,
    activityDeletions: deletions,
    manualActivities: manualRows,
    weeklyNotes: weeklyNoteRows,
    coachReplies: replyRows,
    periodReviews: reviewRows,
    coachQuestions: questionRows,
    coachPlans: planRows,
    planWeekTotals: weekTotalRows,
    planDayCalories: dayCalorieRows,
    planGenerations: generationRows,
    athleteMetrics: metricRows,
    athleteDailyMetrics: dailyMetricRows,
    athleteThresholds: thresholdRows,
    foodEntries: foodRows,
    llmSettings: llmSettingRows,
    garminConnections: garminConnectionRows,
    garminPushEvents: garminPushRows,
    llmCalls: llmCallRows,
    llmCostDaily: costRows,
  };
}
