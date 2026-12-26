import {
  activityLocalDate,
  addDays,
  type Activity,
  type AnalyzedActivity,
  type BodyMetricEstimate,
  type DailyHealthPoint,
  type MetricPoint,
  type ThresholdSummary,
} from "@killingit/shared";
import { loadDietContext } from "../../diet/context.js";
import type { DietPromptContext } from "../../diet/summary.js";
import { DAILY_HEALTH_WINDOW_DAYS } from "../../metrics/dailyMetrics.js";
import { mapWithConcurrency } from "../../lib/mapWithConcurrency.js";
import {
  ANALYSIS_PROMPT_VERSION,
  type ActivityAnalysisContext,
} from "../../llm/activityPrompt.js";
import type { CoachAnalysisResult } from "../../llm/coachResult.js";
import { analyzeActivity } from "../../llm/analyze.js";
import {
  loadAnalyses,
  saveAnalysis,
  type StoredAnalysis,
} from "../../llm/analysisStore.js";
import { LlmAuthError, type LlmProvider } from "../../llm/openrouter.js";
import type { BodyMetricHistory } from "../../llm/profileContext.js";
import { loadDailyHealthForUser } from "../../metrics/dailyMetrics.js";
import {
  loadBodyHistoryForUser,
  recordCoachBodyMetrics,
  recordCoachFtp,
} from "../../metrics/store.js";
import {
  loadActivityFeedback,
  type ActivityFeedback,
} from "../../plans/replies.js";
import { saveCoachQuestions } from "../../plans/coachQuestions.js";
import { dbPlanStore, type StoredPlan } from "../../plans/store.js";
import {
  buildActivityLoads,
  EMPTY_ACTIVITY_LOADS,
  mergeTrainingTss,
  type ActivityLoads,
} from "../../training/activityLoad.js";
import { loadTrainingContext } from "../../training/context.js";
import {
  ftpBaselineAt,
  ftpHistoryPoints,
  type ThresholdTimeline,
} from "../../training/thresholds.js";
import { activityAnalysisSources } from "../../provenance/sources.js";
import { failedAnalysis, withStoredAnalysis } from "./presenter.js";

/** Bounded concurrency so a batch does not flood OpenRouter. */
const ANALYSIS_CONCURRENCY = 3;

/** Everything the analysis pass and the final feed need besides the history. */
export interface AnalysisInputs {
  feedback: ReadonlyMap<string, ActivityFeedback>;
  storedPlan: StoredPlan | null;
  dailyHealth: DailyHealthPoint[] | undefined;
  bodyHistory: BodyMetricHistory | undefined;
  diet: DietPromptContext | null;
  ftpHistory: MetricPoint[];
  ftp: ThresholdTimeline | null;
  thresholds: ThresholdSummary[];
  loads: ActivityLoads;
}

/** The threshold, load and FTP context for scoring and prompting. */
interface TrainingInputs {
  ftpHistory: MetricPoint[];
  ftp: ThresholdTimeline | null;
  thresholds: ThresholdSummary[];
  loads: ActivityLoads;
}

/** One activity's updated feed entry plus any estimate the coach returned. */
interface ActivityAnalysisOutcome {
  activity: AnalyzedActivity;
  ftpEstimate?: { date: string; watts: number };
  bodyMetric?: BodyMetricEstimate;
}

interface AnalyzeMissingParams {
  userId: number;
  provider: LlmProvider;
  apiKey: string;
  model: string;
  latest: readonly Activity[];
  refresh: boolean;
  /** Activities whose stored analysis must be regenerated with the comment. */
  reanalyzeActivityIds: ReadonlySet<string>;
  inputs: AnalysisInputs;
  today: string;
  timezone: string | undefined;
}

interface AnalyzeOneParams {
  userId: number;
  provider: LlmProvider;
  apiKey: string;
  model: string;
  activity: Activity;
  feedback: ActivityFeedback | undefined;
  context: ActivityAnalysisContext;
  ftp: ThresholdTimeline | null;
  cached: ReadonlyMap<number, StoredAnalysis>;
  cachedProgram: ReadonlyMap<number, StoredAnalysis>;
  reanalyzeActivityIds: ReadonlySet<string>;
}

interface SaveFreshAnalysisParams {
  userId: number;
  activityId: number;
  activitySource: string | undefined;
  hasComment: boolean;
  model: string;
  result: CoachAnalysisResult;
}

/**
 * Loads the per-account context in parallel, then the training context that
 * depends on the stored plan. A training-context failure leaves the activity
 * feed loadable, because load values are supplementary.
 */
export async function loadAnalysisInputs(
  userId: number,
  history: readonly AnalyzedActivity[],
  today: string,
  timezone: string | undefined,
): Promise<AnalysisInputs> {
  const [feedback, storedPlan, dailyHealth, bodyHistory, diet] =
    await Promise.all([
      loadActivityFeedback(
        userId,
        history.map((activity) => activity.id),
      ),
      dbPlanStore.load(userId),
      loadDailyHealthSafely(userId, today),
      loadBodyHistorySafely(userId),
      loadDietContext(userId, today),
    ]);
  const training = await loadTrainingInputs(
    userId,
    history,
    storedPlan,
    today,
    timezone,
  );
  return {
    feedback,
    storedPlan,
    dailyHealth,
    bodyHistory,
    diet,
    ...training,
  };
}

/**
 * Reuses stored analyses unless the caller asked to re-read a workout for a
 * comment the reply judged material, analyses the rest concurrently, and stores
 * the FTP and body estimates they returned.
 */
export async function analyzeMissing(
  params: AnalyzeMissingParams,
): Promise<ActivityAnalysisOutcome[]> {
  const [cached, cachedProgram] = await loadAnalysisCache(
    params.userId,
    params.latest,
    params.refresh,
  );
  const context = analysisContextFor(
    params.inputs,
    params.today,
    params.timezone,
  );
  const outcomes = await mapWithConcurrency(
    params.latest,
    ANALYSIS_CONCURRENCY,
    (activity) =>
      analyzeOne({
        userId: params.userId,
        provider: params.provider,
        apiKey: params.apiKey,
        model: params.model,
        activity,
        feedback: params.inputs.feedback.get(String(activity.id)),
        context,
        ftp: params.inputs.ftp,
        cached,
        cachedProgram,
        reanalyzeActivityIds: params.reanalyzeActivityIds,
      }),
  );
  await recordActivityEstimates(params.userId, outcomes);
  return outcomes;
}

async function loadTrainingInputs(
  userId: number,
  history: readonly AnalyzedActivity[],
  storedPlan: StoredPlan | null,
  today: string,
  timezone: string | undefined,
): Promise<TrainingInputs> {
  try {
    const training = await loadTrainingContext(userId, storedPlan?.plan, today);
    const tssByDate = mergeTrainingTss(
      training.planTssByDate,
      training.manualTssByDate,
    );
    return {
      ftpHistory: ftpHistoryPoints(training.thresholdTimelines),
      ftp: training.ftpTimeline,
      thresholds: training.thresholds,
      loads: buildActivityLoads(
        history,
        training.thresholdTimelines,
        timezone,
        tssByDate,
      ),
    };
  } catch (err) {
    console.error("[training-load] could not score activities:", err);
    return {
      ftpHistory: [],
      ftp: null,
      thresholds: [],
      loads: EMPTY_ACTIVITY_LOADS,
    };
  }
}

/** Builds the prompt context from the stored plan and the loaded history. */
function analysisContextFor(
  inputs: AnalysisInputs,
  today: string,
  timezone: string | undefined,
): ActivityAnalysisContext {
  const plan = inputs.storedPlan?.plan;
  return {
    today: plan?.today.date ?? today,
    timezone,
    season: plan?.season,
    block: plan?.block,
    week: plan?.week,
    ftpHistory: inputs.ftpHistory,
    thresholds: inputs.thresholds,
    dailyHealth: inputs.dailyHealth,
    bodyHistory: inputs.bodyHistory,
    ...(inputs.diet !== null ? { diet: inputs.diet } : {}),
  };
}

/** Loads both analysis kinds, or nothing when the caller asked to refresh. */
async function loadAnalysisCache(
  userId: number,
  activities: readonly Activity[],
  refresh: boolean,
): Promise<[Map<number, StoredAnalysis>, Map<number, StoredAnalysis>]> {
  if (refresh) {
    return [new Map(), new Map()];
  }
  const activityIds = activities.map((activity) => activity.id);
  return Promise.all([
    loadAnalyses(userId, activityIds),
    loadAnalyses(userId, activityIds, "program"),
  ]);
}

/** Returns a stored or fresh analysis for one activity, never failing the feed. */
async function analyzeOne(
  params: AnalyzeOneParams,
): Promise<ActivityAnalysisOutcome> {
  const { activity, feedback } = params;
  const cachedAnalysis = params.cached.get(activity.id);
  const program = params.cachedProgram.get(activity.id) ?? null;
  // The workout review is independent of the athlete's comment. Only the reply
  // that judged a comment material asks for this activity to be re-read, and
  // then the comment is the reason.
  const reanalyze = params.reanalyzeActivityIds.has(String(activity.id));
  if (cachedAnalysis !== undefined && !reanalyze) {
    return {
      activity: withStoredAnalysis(activity, cachedAnalysis, program, feedback),
    };
  }

  const activityDate = activityLocalDate(activity, params.context.timezone);
  try {
    const result = await analyzeActivity(
      params.provider,
      { apiKey: params.apiKey, model: params.model },
      activity,
      {
        ...params.context,
        currentFtpWatts: currentFtpAt(params.ftp, activityDate),
      },
      reanalyze ? (feedback?.comment ?? null) : null,
    );
    const saved = await saveFreshAnalysis({
      userId: params.userId,
      activityId: activity.id,
      activitySource: activity.source,
      hasComment: reanalyze && feedback?.comment !== undefined,
      model: params.model,
      result,
    });
    return {
      activity: withStoredAnalysis(activity, saved, program, feedback),
      ...(result.estimatedFtpWatts !== null
        ? {
            ftpEstimate: {
              date: activityDate,
              watts: result.estimatedFtpWatts,
            },
          }
        : {}),
      ...(result.weightKg !== null || result.bodyFatPercent !== null
        ? {
            bodyMetric: {
              date: activityDate,
              weightKg: result.weightKg,
              bodyFatPercent: result.bodyFatPercent,
            },
          }
        : {}),
    };
  } catch (err) {
    // A revoked/invalid key affects every activity; surface it instead of
    // returning a list where every card says "analysis failed".
    if (err instanceof LlmAuthError) {
      throw err;
    }
    return { activity: failedAnalysis(activity, err, program, feedback) };
  }
}

/** The FTP in effect on an activity date, when a timeline is known. */
function currentFtpAt(
  ftp: ThresholdTimeline | null,
  date: string,
): number | null {
  return ftpBaselineAt(ftp, date);
}

/** Stores a regenerated analysis and any clarification question it asked. */
async function saveFreshAnalysis(
  params: SaveFreshAnalysisParams,
): Promise<StoredAnalysis> {
  const { result } = params;
  const sources = activityAnalysisSources(
    { source: params.activitySource },
    params.hasComment,
  );
  const saved = await saveAnalysis({
    userId: params.userId,
    activityId: params.activityId,
    model: params.model,
    promptVersion: ANALYSIS_PROMPT_VERSION,
    text: result.analysis,
    planChangeNeeded: result.planChangeNeeded,
    planChangeScope: result.planChangeScope,
    sources,
  });
  if (result.coachQuestion !== undefined && result.coachQuestion !== null) {
    try {
      await saveCoachQuestions({
        userId: params.userId,
        questions: [result.coachQuestion],
        target: String(params.activityId),
        model: params.model,
        sourceKind: "activity_analysis",
        sources,
      });
    } catch (err) {
      console.error("[coaching] could not store coach questions:", err);
    }
  }
  return saved;
}

/** Stores the coach's FTP and body estimates, oldest first. */
async function recordActivityEstimates(
  userId: number,
  outcomes: readonly ActivityAnalysisOutcome[],
): Promise<void> {
  // Apply estimates oldest first so a newer activity cannot be removed by an
  // older one that happened to finish its LLM call later.
  const ftpEstimates = outcomes
    .flatMap((outcome) => (outcome.ftpEstimate ? [outcome.ftpEstimate] : []))
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const estimate of ftpEstimates) {
    try {
      await recordCoachFtp({ userId, ...estimate });
    } catch (err) {
      console.error("[metrics] could not store an activity FTP estimate:", err);
    }
  }

  const bodyMetrics = outcomes.flatMap((outcome) =>
    outcome.bodyMetric ? [outcome.bodyMetric] : [],
  );
  if (bodyMetrics.length === 0) {
    return;
  }
  try {
    await recordCoachBodyMetrics(
      userId,
      bodyMetrics.sort((a, b) => a.date.localeCompare(b.date)),
    );
  } catch (err) {
    console.error("[metrics] could not store activity body metrics:", err);
  }
}

/** Loads the daily health series for prompts, omitting it on a read failure. */
async function loadDailyHealthSafely(
  userId: number,
  today: string,
): Promise<DailyHealthPoint[] | undefined> {
  try {
    return await loadDailyHealthForUser(
      userId,
      addDays(today, -DAILY_HEALTH_WINDOW_DAYS),
      today,
    );
  } catch (err) {
    console.error("[garmin] could not read daily health metrics:", err);
    return undefined;
  }
}

/** Loads body weight/body-fat history for prompts, omitting it on a failure. */
async function loadBodyHistorySafely(userId: number) {
  try {
    return await loadBodyHistoryForUser(userId);
  } catch (err) {
    console.error("[metrics] could not read body metrics:", err);
    return undefined;
  }
}
