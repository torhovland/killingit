import { reportError } from "../instrumentation/reportError.js";
import { loadLlmClient } from "../llm/client.js";
import { planFailureMessage } from "../plans/failure.js";
import {
  GenerationSupersededError,
  isGenerationSuperseded,
} from "../plans/generation.js";
import { PLAN_GENERATION_STEPS } from "../plans/steps.js";
import { claimRun, releaseRun } from "../plans/runs.js";
import {
  runPlanForUser,
  startHeartbeat,
  type PlanRunOptions,
  type PlanTriggerDependencies,
} from "../plans/trigger.js";
import {
  replyToUnansweredActivityComments,
  type CoachReplyDependencies,
} from "./replies.js";

/** The plan dependencies plus the reply hooks used by the fast phase. */
export interface CoachRunDependencies extends PlanTriggerDependencies {
  loadContext?: CoachReplyDependencies["loadContext"] | undefined;
  saveReply?: CoachReplyDependencies["saveReply"] | undefined;
  loadUnansweredComments?:
    CoachReplyDependencies["loadUnansweredComments"] | undefined;
}

export interface CoachRunOptions extends PlanRunOptions {
  /** Answer every unanswered activity comment before planning. */
  reply?: boolean;
}

/**
 * Starts one coach run for a user. The newest run always wins: the previous
 * in-flight completion is aborted, and its run id no longer owns the status row
 * or the stored plan. A run either answers comments and then plans, or plans
 * only, but both phases share the same fence.
 */
export async function startCoachRun(
  deps: CoachRunDependencies,
  options: CoachRunOptions,
): Promise<void> {
  const { userId } = options;
  const run = claimRun(userId);
  await deps.generations.begin(userId, run.runId);
  const heartbeat = startHeartbeat(deps, { userId, runId: run.runId });

  void runCoachTurn(deps, { ...options, ...run })
    .catch((err: unknown) => {
      if (!isGenerationSuperseded(err)) {
        console.error("[coach-run] background run failed:", err);
        (deps.reportError ?? reportError)(err);
      }
    })
    .finally(() => {
      clearInterval(heartbeat);
      releaseRun(userId, run.runId);
    });
}

async function runCoachTurn(
  deps: CoachRunDependencies,
  options: CoachRunOptions & { runId: string; signal: AbortSignal },
): Promise<void> {
  const { userId, today, timezone, runId, signal } = options;
  try {
    let replyReading: boolean | undefined;
    let reanalyzeActivityIds: readonly string[] =
      options.reanalyzeActivityIds ?? [];
    if (options.reply === true) {
      await deps.generations.update(
        userId,
        PLAN_GENERATION_STEPS.replies,
        runId,
      );
      const batch = await replyToUnansweredActivityComments(
        {
          plans: deps.plans,
          answers: deps.answers,
          loadLlm: deps.loadLlm ?? loadLlmClient,
          loadContext: deps.loadContext,
          saveReply: deps.saveReply,
          loadUnansweredComments: deps.loadUnansweredComments,
          isCurrent: () => deps.generations.isCurrent(userId, runId),
        },
        {
          userId,
          today,
          timezone,
          signal,
        },
      );
      replyReading = batch.athleteReadingNeeded;
      reanalyzeActivityIds = [
        ...reanalyzeActivityIds,
        ...batch.reanalyzeActivityIds,
      ];
    }

    if (signal.aborted || !(await deps.generations.isCurrent(userId, runId))) {
      throw new GenerationSupersededError();
    }
    // The plan phase still runs, so the athlete reading and today's completion
    // stay current; the replies' stored flags decide whether it pays for a plan
    // completion and whether the reading has anything new to extract.
    await runPlanForUser(deps, {
      ...options,
      runId,
      signal,
      athleteReadingNeeded: combineReadingSignals(
        options.athleteReadingNeeded,
        replyReading,
      ),
      reanalyzeActivityIds,
    });
  } catch (err) {
    if (isGenerationSuperseded(err) || signal.aborted) {
      return;
    }
    // A provider failure names its own fix; anything else is internal, so the
    // athlete gets a generic reason and the trigger logs the real one.
    await deps.generations.fail(userId, planFailureMessage(err), runId);
    throw err;
  }
}

/**
 * Combines the caller's reading signal with the reply phase's. A true from
 * either wins; a false is only kept when neither side left it unknown, so a
 * comment with no reply still fails open to running the reading.
 */
function combineReadingSignals(
  caller: boolean | undefined,
  reply: boolean | undefined,
): boolean | undefined {
  if (caller === true || reply === true) {
    return true;
  }
  if (caller === false || reply === false) {
    return false;
  }
  return undefined;
}
