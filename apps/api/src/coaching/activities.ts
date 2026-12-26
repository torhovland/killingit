import { zonedDateTime } from "@killingit/shared";
import { processGarminPushEvents } from "../garmin/push/processor.js";
import {
  seedSyntheticGarminData,
  syntheticGarminDataEnabled,
} from "../garmin/synthetic.js";
import { AthleteFacingError } from "../http/errors.js";
import { AiConsentRequiredError } from "../llm/aiConsent.js";
import { loadLlmClient, type LlmClient } from "../llm/client.js";
import type { LlmProvider } from "../llm/openrouter.js";
import { shareActivityAnalysis } from "./analysisRuns.js";
import { analyzeMissing, loadAnalysisInputs } from "./feed/analysis.js";
import { LlmCredentialsError } from "./feed/errors.js";
import { assembleFeed, type ActivityFeed } from "./feed/presenter.js";
import { loadStoredActivityFeed } from "./activityStore.js";

interface AnalyzeActivitiesOptions {
  userId: number;
  limit: number;
  refresh: boolean;
  /** The athlete's local date; defaults to today in their time zone. */
  today?: string | undefined;
  /**
   * The athlete's IANA time zone, so an activity is dated by its local day.
   * A missing zone reads as UTC; see `docs/specs/activity-local-date.md`.
   */
  timezone?: string | undefined;
  /** Activities a reply judged materially changed by their comment. */
  reanalyzeActivityIds?: readonly string[] | undefined;
  provider?: LlmProvider;
}

/** The phase implementations behind one feed load, injectable for tests. */
interface ActivityFeedPhases {
  processGarminEvents: typeof processGarminPushEvents;
  loadStoredFeed: typeof loadStoredActivityFeed;
  seedSynthetic?: (userId: number, today: string) => Promise<void>;
  loadAnalysisInputs: typeof loadAnalysisInputs;
  analyzeMissing: typeof analyzeMissing;
  assembleFeed: typeof assembleFeed;
  loadLlmClient: typeof loadLlmClient;
}

const ACTIVITY_FEED_PHASES: ActivityFeedPhases = {
  processGarminEvents: processGarminPushEvents,
  loadStoredFeed: loadStoredActivityFeed,
  seedSynthetic: seedSyntheticGarminData,
  loadAnalysisInputs,
  analyzeMissing,
  assembleFeed,
  loadLlmClient,
};

/**
 * Loads the stored activities with cached-or-fresh coach analyses. Official
 * Garmin push notifications fill the activity rows; a visit first drains any
 * queued pushes and then returns the stored history. Before an LLM is
 * configured, activities are returned without analyses.
 *
 * Overlapping callers share one pass, so a plan run that starts while the
 * dashboard is analysing activities waits for that pass and plans from the
 * finished feed instead of an older analysis it would have to revise again.
 */
export function loadAnalyzedActivities(
  options: AnalyzeActivitiesOptions,
  phases: ActivityFeedPhases = ACTIVITY_FEED_PHASES,
): Promise<ActivityFeed> {
  // Resolve the day before entering the registry so the pass is keyed by the
  // day the caller asked for, not by the moment a queued pass finally starts.
  const today =
    options.today ?? zonedDateTime(new Date(), options.timezone).date;
  // A pass that must re-read specific activities cannot join an incompatible
  // pass that is already running for the day, or the reply's re-read is lost.
  const waitForActive =
    options.refresh || (options.reanalyzeActivityIds?.length ?? 0) > 0;
  return shareActivityAnalysis(options.userId, today, waitForActive, () =>
    loadAnalyzedActivitiesOnce(options, today, phases),
  );
}

async function loadAnalyzedActivitiesOnce(
  options: AnalyzeActivitiesOptions,
  today: string,
  phases: ActivityFeedPhases,
): Promise<ActivityFeed> {
  try {
    await phases.processGarminEvents();
  } catch (err) {
    console.error("[garmin] could not process queued pushes:", err);
  }
  let stored = await phases.loadStoredFeed(options.userId, "samples");
  if (
    stored.activities.length === 0 &&
    syntheticGarminDataEnabled() &&
    phases.seedSynthetic !== undefined
  ) {
    await phases.seedSynthetic(options.userId, today);
    stored = await phases.loadStoredFeed(options.userId, "samples");
  }
  const history = stored.activities;
  const latest = history.slice(0, options.limit);
  const inputs = await phases.loadAnalysisInputs(
    options.userId,
    history,
    today,
    options.timezone,
  );
  const llm = await loadDailyLlmClientWithoutConsent(options.userId, phases);
  if (llm === null) {
    return phases.assembleFeed({
      history,
      inputs,
      model: null,
      analyses: [],
      timezone: options.timezone,
    });
  }

  const provider = options.provider ?? llm.provider;
  const outcomes = await phases.analyzeMissing({
    userId: options.userId,
    provider,
    apiKey: llm.apiKey,
    model: llm.dailyModel,
    latest,
    refresh: options.refresh,
    reanalyzeActivityIds: new Set(options.reanalyzeActivityIds ?? []),
    inputs,
    today,
    timezone: options.timezone,
  });
  return phases.assembleFeed({
    history,
    inputs,
    model: llm.dailyModel,
    analyses: outcomes.map((outcome) => outcome.activity),
    timezone: options.timezone,
  });
}

/**
 * Loads the daily client for activity analysis. Without current AI consent the
 * feed still returns the stored activities and their non-AI fields; only the
 * coach analysis is skipped.
 */
async function loadDailyLlmClientWithoutConsent(
  userId: number,
  phases: ActivityFeedPhases,
): Promise<LlmClient | null> {
  try {
    return await loadDailyLlmClient(userId, phases);
  } catch (err) {
    if (err instanceof AiConsentRequiredError) {
      return null;
    }
    throw err;
  }
}

/**
 * Loads the account's daily client, keeping the feed's credential contract: a
 * retired model stays athlete-facing, while any other failure is reported as
 * an unavailable OpenRouter credential instead of a generic server error.
 */
async function loadDailyLlmClient(
  userId: number,
  phases: ActivityFeedPhases,
): Promise<LlmClient | null> {
  try {
    return await phases.loadLlmClient(userId, "daily");
  } catch (err) {
    if (err instanceof AthleteFacingError) {
      throw err;
    }
    throw new LlmCredentialsError(
      "OpenRouter credentials are unavailable (check LLM_CREDENTIALS_KEY)",
      { cause: err },
    );
  }
}
