import type { AuthProvider } from "./auth/provider.js";
import type {
  ActivityFeed,
  loadUserActivityTrainingLoads,
} from "./coaching/feed/presenter.js";
import type { syncAthleteReading } from "./coaching/athleteReading.js";
import type { AthleteReadingStore } from "./coaching/athleteReadingState.js";
import type {
  deleteImportedActivity,
  deleteManualActivity,
} from "./coaching/deletions.js";
import type {
  loadStoredActivityFeed,
  recordUploadedActivity,
} from "./coaching/activityStore.js";
import type {
  answerCoachingQuestion,
  replyToCoachQuestion,
  replyToCoachingInput,
} from "./coaching/replies.js";
import type { ReplyContextInput } from "./coaching/replyContext.js";
import type { saveActivityReview } from "./coaching/reviews.js";
import type { startCoachRun } from "./coaching/coachRun.js";
import type { CredentialKeys } from "./crypto/credentials.js";
import type { loadDietContext } from "./diet/context.js";
import type { FoodEntryStore } from "./diet/store.js";
import type { createMealPhotos } from "./diet/thumbnail.js";
import type { deleteGarminData } from "./garmin/data.js";
import type { loadAthleteEvents } from "./events/store.js";
import type { GarminOAuthClient } from "./garmin/oauth.js";
import type { processGarminPushEvents } from "./garmin/push/processor.js";
import type { GarminPushStore } from "./garmin/push/events.js";
import type { GarminStore } from "./garmin/store.js";
import type { analyzeFood } from "./llm/foodAnalysis.js";
import type { LlmClient } from "./llm/client.js";
import type { loadLlmCosts } from "./llm/costStore.js";
import type {
  ensureModelCatalogFresh,
  loadModelCatalog,
} from "./llm/modelCatalog.js";
import type { LlmProvider } from "./llm/openrouter.js";
import type { PlanContextInput } from "./llm/planContext.js";
import type { loadLlmSettings, saveLlmSettings } from "./llm/store.js";
import type { loadDailyHealthForUser } from "./metrics/dailyMetrics.js";
import type {
  loadBodyHistoryForUser,
  loadThresholdHistoryForUser,
  recordUserBodyMetrics,
} from "./metrics/store.js";
import type {
  CoachingInputs,
  createActivityComment,
  loadManualActivities,
  loadWeeklyNote,
  saveManualActivity,
  saveWeeklyNote,
  updateActivityComment,
  updateManualActivity,
  updateManualActivityTss,
} from "./plans/inputs.js";
import type {
  answerCoachQuestion,
  clearPendingActivityQuestion,
  loadAnsweredCoachQuestions,
  loadCoachQuestion,
  loadPendingCoachQuestion,
} from "./plans/coachQuestions.js";
import type {
  loadPlanDayCalorieTargets,
  loadPlanDayCalories,
} from "./plans/dayCalories.js";
import type {
  createPeriodReviewComment,
  loadPeriodReview,
  loadPeriodReviews,
  markPeriodReviewReviewed,
  updatePeriodReviewComment,
} from "./plans/periodReviews.js";
import type {
  loadActivityFeedback,
  loadManualActivityReplies,
  loadWeeklyNoteReply,
} from "./plans/replies.js";
import type { PlanGenerationStore, PlanStore } from "./plans/store.js";
import type {
  PlanTriggerDependencies,
  triggerPlanGeneration,
} from "./plans/trigger.js";
import type { loadPlanWeekTotals } from "./plans/weekTotals.js";
import type { QuestionAnswerStore } from "./questions/answers.js";
import type { CoachingSurveyAdjustmentStore } from "./questions/adjustments.js";
import type { QuestionSetStore } from "./questions/adminStore.js";
import type { AdminLlmCallsDependencies } from "./routes/adminLlmCalls.js";
import type { loadFitnessHistory } from "./training/history.js";
import type { estimateManualActivityTss } from "./training/manualTss.js";
import type { exportAccountData } from "./users/export.js";
import type { UserStore } from "./users/store.js";
import type { searchLocations } from "./weather/geocode.js";

/**
 * The stores and injectable functions behind the app. Every field is optional:
 * a test supplies only the dependency it exercises and a route fills the rest
 * with its production default.
 *
 * The optional fields are typed `T | undefined` on purpose. Under
 * `exactOptionalPropertyTypes` that is what lets a caller forward the whole bag
 * — `loadX: deps.loadX` — without guarding every property with a conditional
 * spread. Pass the value through; let the consumer apply its own default.
 */
export interface AppDependencies {
  /** Auth provider, or a lazy getter resolved per request. */
  authProvider?: AuthProvider | (() => AuthProvider) | undefined;
  /** Account store used for role checks and first-user provisioning. */
  userStore?: UserStore | undefined;
  /** Athlete answer storage, injectable for DB-free route tests. */
  answerStore?: QuestionAnswerStore | undefined;
  /** Pending survey adjustments, injectable for DB-free plan route tests. */
  coachingSurveyAdjustments?: CoachingSurveyAdjustmentStore | undefined;
  /** Account data export, injectable for DB-free route tests. */
  exportAccountData?: typeof exportAccountData | undefined;
  /** Garmin-sourced data deletion, injectable for DB-free route tests. */
  deleteGarminData?: typeof deleteGarminData | undefined;
  /** Stored coach plan and generation progress, injectable for route tests. */
  planStore?: PlanStore | undefined;
  generationStore?: PlanGenerationStore | undefined;
  /** Activity/LLM loaders, injectable for DB-free plan route tests. */
  loadActivities?: ((userId: number) => Promise<ActivityFeed>) | undefined;
  loadThresholdHistory?: typeof loadThresholdHistoryForUser | undefined;
  loadBodyHistory?: typeof loadBodyHistoryForUser | undefined;
  /** Injectable for route tests; defaults to the stored daily health series. */
  loadDailyHealth?: typeof loadDailyHealthForUser | undefined;
  /** Hand-entered body measurements, injectable for DB-free route tests. */
  recordUserBodyMetrics?: typeof recordUserBodyMetrics | undefined;
  /** Injectable for route tests; defaults to the coach reading the text. */
  syncAthleteReading?: typeof syncAthleteReading | undefined;
  /** Reading watermark, injectable for tests; defaults to the stored row. */
  athleteReadingState?: AthleteReadingStore | undefined;
  /** Stored dated goals and events, injectable for DB-free route tests. */
  loadEvents?: typeof loadAthleteEvents | undefined;
  /** Stored weekly plan totals, injectable for DB-free route tests. */
  loadWeekTotals?: typeof loadPlanWeekTotals | undefined;
  /** Stored daily calorie targets and their breakdown, injectable for tests. */
  loadDayCalorieTargets?: typeof loadPlanDayCalorieTargets | undefined;
  /** Stored daily calorie totals for the plan prompt, injectable for tests. */
  loadDayCalories?: typeof loadPlanDayCalories | undefined;
  /** Newer activity-analysis pass to wait for, injectable for tests. */
  latestActivityAnalysisSince?:
    PlanTriggerDependencies["latestActivityAnalysisSince"] | undefined;
  /** Plan-run writers, injectable for DB-free plan generation tests. */
  capturePeriodReviews?:
    PlanTriggerDependencies["capturePeriodReviews"] | undefined;
  recordFtpEstimates?:
    PlanTriggerDependencies["recordFtpEstimates"] | undefined;
  recordBodyMetrics?: PlanTriggerDependencies["recordBodyMetrics"] | undefined;
  saveCoachQuestions?:
    PlanTriggerDependencies["saveCoachQuestions"] | undefined;
  clearPendingCoachQuestions?:
    PlanTriggerDependencies["clearPendingCoachQuestions"] | undefined;
  /** Clears a pending question about an activity when its comment changes. */
  clearPendingActivityQuestion?:
    typeof clearPendingActivityQuestion | undefined;
  /** Stored food log for the coaching and plan prompts. */
  loadDiet?: typeof loadDietContext | undefined;
  loadStoredFeed?: typeof loadStoredActivityFeed | undefined;
  /** Stores one activity decoded from an uploaded FIT file. */
  recordUploadedActivity?: typeof recordUploadedActivity | undefined;
  /** Injectable for route tests; defaults to the stored activity feedback. */
  loadActivityFeedback?: typeof loadActivityFeedback | undefined;
  loadActivityTrainingLoads?: typeof loadUserActivityTrainingLoads | undefined;
  loadFitnessHistory?: typeof loadFitnessHistory | undefined;
  estimateManualTss?: typeof estimateManualActivityTss | undefined;
  loadLlm?: ((userId: number) => Promise<LlmClient | null>) | undefined;
  /** Stored meals, injectable for DB-free diet route tests. */
  dietEntries?: FoodEntryStore | undefined;
  /** Food-analysis prompt context, injectable for DB-free diet route tests. */
  loadFoodContext?:
    ((input: ReplyContextInput) => Promise<PlanContextInput>) | undefined;
  /** Food-analysis generator, injectable for DB-free diet route tests. */
  analyzeFood?: typeof analyzeFood | undefined;
  /** Meal-photo generator, injectable for DB-free diet route tests. */
  createMealPhotos?: typeof createMealPhotos | undefined;
  /** Coaching-input loader, injectable for DB-free route tests. */
  loadCoachingInputs?:
    | ((userId: number, weekStartDate: string) => Promise<CoachingInputs>)
    | undefined;
  /** Coaching-input readers and writers, injectable for DB-free route tests. */
  loadManualActivities?: typeof loadManualActivities | undefined;
  loadWeeklyNote?: typeof loadWeeklyNote | undefined;
  createActivityComment?: typeof createActivityComment | undefined;
  updateActivityComment?: typeof updateActivityComment | undefined;
  saveActivityReview?: typeof saveActivityReview | undefined;
  loadPeriodReviews?: typeof loadPeriodReviews | undefined;
  loadPeriodReview?: typeof loadPeriodReview | undefined;
  createPeriodReviewComment?: typeof createPeriodReviewComment | undefined;
  updatePeriodReviewComment?: typeof updatePeriodReviewComment | undefined;
  markPeriodReviewReviewed?: typeof markPeriodReviewReviewed | undefined;
  loadPendingCoachQuestion?: typeof loadPendingCoachQuestion | undefined;
  loadAnsweredCoachQuestions?: typeof loadAnsweredCoachQuestions | undefined;
  loadCoachQuestion?: typeof loadCoachQuestion | undefined;
  answerCoachQuestion?: typeof answerCoachQuestion | undefined;
  saveManualActivity?: typeof saveManualActivity | undefined;
  saveWeeklyNote?: typeof saveWeeklyNote | undefined;
  updateManualActivity?: typeof updateManualActivity | undefined;
  updateManualActivityTss?: typeof updateManualActivityTss | undefined;
  deleteImportedActivity?: typeof deleteImportedActivity | undefined;
  deleteManualActivity?: typeof deleteManualActivity | undefined;
  /** Coach replies and their loaders, injectable for DB-free route tests. */
  loadManualActivityReplies?: typeof loadManualActivityReplies | undefined;
  loadWeeklyNoteReply?: typeof loadWeeklyNoteReply | undefined;
  replyToCoachingInput?: typeof replyToCoachingInput | undefined;
  replyToCoachQuestion?: typeof replyToCoachQuestion | undefined;
  answerCoachingQuestion?: typeof answerCoachingQuestion | undefined;
  /** Plan generation trigger, injectable for DB-free route tests. */
  triggerPlanGeneration?: typeof triggerPlanGeneration | undefined;
  /** Combined reply-and-plan run, injectable for DB-free route tests. */
  startCoachRun?: typeof startCoachRun | undefined;
  /** Address search, injectable for DB-free weather route tests. */
  searchLocations?: typeof searchLocations | undefined;
  /** Forecast loader, injectable for DB-free plan generation tests. */
  loadForecast?: PlanTriggerDependencies["loadForecast"] | undefined;
  /** Prompt log readers, injectable for DB-free admin route tests. */
  adminLlmCalls?: AdminLlmCallsDependencies | undefined;
  /** Versioned athlete question set, injectable for admin route tests. */
  questionSetStore?: QuestionSetStore | undefined;
  /** Garmin OAuth, token stores and push processing, injectable for tests. */
  garminOAuthClient?: GarminOAuthClient | null | undefined;
  garminStore?: GarminStore | undefined;
  garminPushStore?: GarminPushStore | undefined;
  garminWebhookToken?: string | null | undefined;
  garminCredentialsKey?: (() => Promise<CredentialKeys>) | undefined;
  processGarminPushEvents?: typeof processGarminPushEvents | undefined;
  /** The app clock, injectable for tests that pin the athlete's local day. */
  now?: (() => Date) | undefined;
  /** LLM settings, cost history, catalog and provider, injectable for tests. */
  loadLlmSettings?: typeof loadLlmSettings | undefined;
  saveLlmSettings?: typeof saveLlmSettings | undefined;
  loadLlmCosts?: typeof loadLlmCosts | undefined;
  loadModelCatalog?: typeof loadModelCatalog | undefined;
  refreshModelCatalog?: typeof ensureModelCatalogFresh | undefined;
  llmProvider?: LlmProvider | undefined;
  /** Key-encryption keys for a stored provider key, injectable for tests. */
  llmCredentialsKey?: (() => Promise<CredentialKeys>) | undefined;
  /** Prompt-log failure marker, injectable for DB-free plan route tests. */
  markPlanPromptsFailed?:
    PlanTriggerDependencies["markPlanPromptsFailed"] | undefined;
  /** Background-failure reporter, injectable for tests; defaults to Sentry. */
  reportError?: PlanTriggerDependencies["reportError"] | undefined;
  /** Plan-trigger debounce, injectable for fast route tests. */
  planTriggerDebounceMs?: number | undefined;
}

/**
 * `AppDependencies` with the account stores resolved once by `createApp`, so
 * every route receives the same context and never has to pick a default store.
 */
export interface ResolvedAppDependencies extends AppDependencies {
  userStore: UserStore;
  answerStore: QuestionAnswerStore;
  coachingSurveyAdjustments: CoachingSurveyAdjustmentStore;
  planStore: PlanStore;
  generationStore: PlanGenerationStore;
}

/**
 * Maps the shared context onto the plan trigger's dependency names. Keeping the
 * mapping in one place means a new injectable is forwarded to plan generation
 * by adding it here, not in every route that can start a run.
 */
export function planTriggerDependencies(
  deps: ResolvedAppDependencies,
): PlanTriggerDependencies {
  return {
    users: deps.userStore,
    answers: deps.answerStore,
    plans: deps.planStore,
    generations: deps.generationStore,
    coachingSurveyAdjustments: deps.coachingSurveyAdjustments,
    loadActivities: deps.loadActivities,
    loadThresholdHistory: deps.loadThresholdHistory,
    loadBodyHistory: deps.loadBodyHistory,
    loadDailyHealth: deps.loadDailyHealth,
    syncAthleteReading: deps.syncAthleteReading,
    athleteReadingState: deps.athleteReadingState,
    loadEvents: deps.loadEvents,
    loadDiet: deps.loadDiet,
    loadDayCalories: deps.loadDayCalories,
    latestActivityAnalysisSince: deps.latestActivityAnalysisSince,
    capturePeriodReviews: deps.capturePeriodReviews,
    recordFtpEstimates: deps.recordFtpEstimates,
    recordBodyMetrics: deps.recordBodyMetrics,
    saveCoachQuestions: deps.saveCoachQuestions,
    clearPendingCoachQuestions: deps.clearPendingCoachQuestions,
    loadAnsweredCoachQuestions: deps.loadAnsweredCoachQuestions,
    loadLlm: deps.loadLlm,
    loadCoachingInputs: deps.loadCoachingInputs,
    loadForecast: deps.loadForecast,
    markPlanPromptsFailed: deps.markPlanPromptsFailed,
    reportError: deps.reportError,
    planTriggerDebounceMs: deps.planTriggerDebounceMs,
  };
}
