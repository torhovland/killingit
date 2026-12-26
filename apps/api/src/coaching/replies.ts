import {
  activityLocalDate,
  zonedDateTime,
  type PlanChangeScope,
} from "@killingit/shared";
import { LlmModelChoiceError, type LlmClient } from "../llm/client.js";
import { generateCoachReplies } from "../llm/coachReplyBatch.js";
import {
  generateCoachReply,
  type CoachReplyOutcome,
} from "../llm/coachReply.js";
import type { CoachReplyTarget } from "../llm/coachReplyPrompt.js";
import type { PlanContextInput } from "../llm/planContext.js";
import type { AthleteAnswerContext } from "../llm/profileContext.js";
import { isLlmAbortError } from "../llm/openrouter.js";
import { GenerationSupersededError } from "../plans/generation.js";
import { loadUnansweredActivityComments } from "../plans/inputs.js";
import type { QuestionAnswerStore } from "../questions/answers.js";
import { saveCoachReply, type StoredCoachReply } from "../plans/replies.js";
import type { PlanStore } from "../plans/store.js";
import {
  activityAiSource,
  normalizeSources,
  promptSources,
} from "../provenance/sources.js";
import { loadReplyContext, type ReplyContextInput } from "./replyContext.js";

/** The athlete input the coach is replying to. */
export type CoachingReplyRequest =
  | {
      kind: "activity_comment";
      activityId: string;
      activityDate: string;
      comment: string;
    }
  | { kind: "weekly_note"; weekStartDate: string; note: string }
  | {
      kind: "manual_activity";
      manualActivityId: number;
      startDate: string;
      details: string;
    }
  | {
      kind: "week_review" | "block_review";
      startDate: string;
      endDate: string;
      summary: string;
      comment: string;
    };

/** A one-off question the athlete asks, answered without storing anything. */
export interface CoachingQuestionRequest {
  question: string;
}

/** The internal signals generated beside a stored reply. */
export interface ReplySignals {
  /** The input may contain a measurement or a dated event. */
  athleteReadingNeeded: boolean;
  /** A comment changes how its recorded workout should be read. */
  analysisRegenerationNeeded: boolean;
}

/**
 * A stored reply plus the signals from the completion that wrote it. The
 * signals are optional so an injected or older reply without them fails open.
 */
export interface GeneratedCoachReply
  extends StoredCoachReply, Partial<ReplySignals> {}

/** The replies from one batch and the signals they collected. */
export interface UnansweredActivityReplies {
  replies: GeneratedCoachReply[];
  /** Undefined when there was no comment to judge. */
  athleteReadingNeeded: boolean | undefined;
  /** Activities whose workout review the reply asked to re-read. */
  reanalyzeActivityIds: string[];
}

/** A one-off question's answer, with the model and time that produced it. */
export interface CoachingQuestionAnswer extends ReplySignals {
  text: string;
  model: string;
  generatedAt: Date;
  /** Whether the answer asked for a plan refresh. */
  planChangeNeeded: boolean;
  /** How far the answer said the change reaches. */
  planChangeScope: PlanChangeScope;
}

export interface CoachReplyDependencies {
  plans: PlanStore;
  answers: QuestionAnswerStore;
  loadLlm: (userId: number) => Promise<LlmClient | null>;
  /** Injectable for tests; defaults to the stored reply context. */
  loadContext?:
    ((input: ReplyContextInput) => Promise<PlanContextInput>) | undefined;
  /** Injectable for tests; defaults to the database-backed writer. */
  saveReply?: typeof saveCoachReply | undefined;
  /** Injectable for tests; defaults to the stored unanswered comments. */
  loadUnansweredComments?:
    | ((
        userId: number,
      ) => Promise<Awaited<ReturnType<typeof loadUnansweredActivityComments>>>)
    | undefined;
  /** True while the run asking for replies still owns the generation row. */
  isCurrent?: (() => Promise<boolean>) | undefined;
}

/** One reply to generate, and the prompt kind it is logged under. */
interface ReplyGeneration {
  userId: number;
  today: string;
  timezone?: string | undefined;
  request: CoachReplyTarget;
  kind: "coach_reply" | "coaching_question";
  /** Log prefix, so a failure names the feature that asked for the reply. */
  label: string;
}

/**
 * Generates and stores a short coach reply to an athlete input. Returns null
 * when there is no stored plan or no LLM configured, and swallows generation
 * failures: the athlete's input must be saved even if the coach cannot answer.
 */
export async function replyToCoachingInput(
  deps: CoachReplyDependencies,
  options: {
    userId: number;
    today: string;
    timezone?: string | undefined;
    request: CoachingReplyRequest;
  },
): Promise<GeneratedCoachReply | null> {
  const { userId, today, timezone, request } = options;
  const reply = await generateReply(deps, {
    userId,
    today,
    timezone,
    request: toPromptTarget(request),
    kind: "coach_reply",
    label: "coach-reply",
  });
  if (reply === null) {
    return null;
  }

  try {
    const stored = await (deps.saveReply ?? saveCoachReply)({
      userId,
      kind: request.kind,
      target: replyTarget(request),
      reply: reply.text,
      model: reply.model,
      planChangeNeeded: reply.planChangeNeeded,
      planChangeScope: reply.planChangeScope,
      sources: reply.sources,
    });
    return {
      ...stored,
      athleteReadingNeeded: reply.athleteReadingNeeded,
      analysisRegenerationNeeded: reply.analysisRegenerationNeeded,
    };
  } catch (err) {
    console.error("[coach-reply] could not store the reply:", err);
    return null;
  }
}

/**
 * Answers every activity comment that has no coach reply yet in one completion.
 * This is the fast phase at the start of a coach run: replies are stored before
 * the slower plan generation begins, so the athlete sees them first.
 */
export async function replyToUnansweredActivityComments(
  deps: CoachReplyDependencies,
  options: {
    userId: number;
    today: string;
    timezone?: string | undefined;
    signal?: AbortSignal | undefined;
  },
): Promise<UnansweredActivityReplies> {
  const { userId, today, timezone, signal } = options;
  let plan: Awaited<ReturnType<PlanStore["load"]>>;
  let answers: Awaited<ReturnType<QuestionAnswerStore["listForUser"]>>;
  let llm: LlmClient | null;
  let comments: Awaited<ReturnType<typeof loadUnansweredActivityComments>>;
  try {
    [plan, answers, llm, comments] = await Promise.all([
      deps.plans.load(userId),
      deps.answers.listForUser(userId),
      deps.loadLlm(userId),
      (deps.loadUnansweredComments ?? loadUnansweredActivityComments)(userId),
    ]);
  } catch (err) {
    if (err instanceof LlmModelChoiceError) throw err;
    console.error("[coach-reply] could not load unanswered comments:", err);
    return emptyReplies();
  }

  if (plan === null || llm === null || comments.length === 0) {
    // A failed reply must not suppress the reading: the saved comment is still
    // new athlete text that may hold a measurement or event.
    return emptyReplies(comments.length > 0 ? true : undefined);
  }

  let context: PlanContextInput;
  try {
    context = await (deps.loadContext ?? loadReplyContext)({
      userId,
      today,
      timezone,
      athleteAnswers: answers.map(toAnswerContext),
    });
  } catch (err) {
    console.error("[coach-reply] could not load the reply context:", err);
    return emptyReplies(true);
  }

  const activityDates = new Map(
    context.recentActivities.map((activity) => [
      String(activity.summary.id),
      activityLocalDate(activity.summary, timezone ?? context.timezone),
    ]),
  );
  const items = comments.map((entry) => ({
    id: entry.activityId,
    request: {
      kind: "activity_comment" as const,
      activityDate:
        activityDates.get(entry.activityId) ??
        (entry.updatedAt !== undefined
          ? zonedDateTime(new Date(entry.updatedAt), timezone).date
          : today),
      comment: entry.comment,
    },
  }));

  let replies: Map<string, CoachReplyOutcome>;
  try {
    replies = await generateCoachReplies(
      llm.provider,
      {
        apiKey: llm.apiKey,
        model: llm.dailyModel,
        signal,
      },
      { plan: plan.plan, context, items },
    );
  } catch (err) {
    if (isLlmAbortError(err) || signal?.aborted === true) {
      throw new GenerationSupersededError();
    }
    console.error("[coach-reply] could not generate replies:", err);
    return emptyReplies(true);
  }

  const stored: GeneratedCoachReply[] = [];
  const reanalyzeActivityIds: string[] = [];
  let athleteReadingNeeded = false;
  for (const item of items) {
    const reply = replies.get(item.id);
    const text = reply?.text.trim();
    if (reply === undefined || text === undefined || text === "") {
      athleteReadingNeeded = true;
      continue;
    }
    if (deps.isCurrent !== undefined && !(await deps.isCurrent())) {
      throw new GenerationSupersededError();
    }
    if (reply.athleteReadingNeeded) {
      athleteReadingNeeded = true;
    }
    if (reply.analysisRegenerationNeeded) {
      reanalyzeActivityIds.push(item.id);
    }
    try {
      const saved = await (deps.saveReply ?? saveCoachReply)({
        userId,
        kind: "activity_comment",
        target: item.id,
        reply: text,
        model: llm.dailyModel,
        planChangeNeeded: reply.planChangeNeeded,
        planChangeScope: reply.planChangeScope,
        sources: replySources(context, item.id),
      });
      stored.push({
        ...saved,
        athleteReadingNeeded: reply.athleteReadingNeeded,
        analysisRegenerationNeeded: reply.analysisRegenerationNeeded,
      });
    } catch (err) {
      console.error("[coach-reply] could not store the reply:", err);
      athleteReadingNeeded = true;
    }
  }
  return { replies: stored, athleteReadingNeeded, reanalyzeActivityIds };
}

/** An empty batch result, with the reading signal the caller must assume. */
function emptyReplies(
  athleteReadingNeeded: boolean | undefined = undefined,
): UnansweredActivityReplies {
  return { replies: [], athleteReadingNeeded, reanalyzeActivityIds: [] };
}

/**
 * Generates a reply to an athlete's answer to a coach clarification question.
 * Unlike `replyToCoachingInput`, the caller stores the reply with the question.
 */
export async function replyToCoachQuestion(
  deps: CoachReplyDependencies,
  options: {
    userId: number;
    today: string;
    question: string;
    answer: string;
  },
): Promise<CoachingQuestionAnswer | null> {
  const { userId, today, question, answer } = options;
  const reply = await generateReply(deps, {
    userId,
    today,
    request: { kind: "coach_question", question, answer },
    kind: "coach_reply",
    label: "coach-reply",
  });
  return reply === null
    ? null
    : {
        text: reply.text,
        model: reply.model,
        generatedAt: new Date(),
        planChangeNeeded: reply.planChangeNeeded,
        planChangeScope: reply.planChangeScope,
        athleteReadingNeeded: reply.athleteReadingNeeded,
        analysisRegenerationNeeded: reply.analysisRegenerationNeeded,
      };
}

/**
 * Answers a one-off "by the way" question. Unlike `replyToCoachingInput`, this
 * persists nothing and never triggers a plan revision.
 */
export async function answerCoachingQuestion(
  deps: CoachReplyDependencies,
  options: { userId: number; today: string; question: string },
): Promise<CoachingQuestionAnswer | null> {
  const { userId, today, question } = options;
  const reply = await generateReply(deps, {
    userId,
    today,
    request: { kind: "quick_question", question },
    kind: "coaching_question",
    label: "coach-question",
  });
  return reply === null
    ? null
    : {
        text: reply.text,
        model: reply.model,
        generatedAt: new Date(),
        planChangeNeeded: false,
        planChangeScope: "none",
        athleteReadingNeeded: false,
        analysisRegenerationNeeded: false,
      };
}

/** A reply generated for one input, with the model and sources that wrote it. */
type GeneratedReply = CoachReplyOutcome & {
  model: string;
  sources: ReturnType<typeof promptSources>;
};

/** Sources for a reply, adding the target activity's own source when known. */
function replySources(
  context: PlanContextInput,
  targetActivityId?: string,
): ReturnType<typeof promptSources> {
  const sources = promptSources(context);
  if (targetActivityId !== undefined) {
    const target = context.recentActivities.find(
      (entry) => String(entry.summary.id) === targetActivityId,
    );
    if (target !== undefined) {
      sources.push(activityAiSource(target.summary.source));
    }
  }
  return normalizeSources(sources);
}

/**
 * Loads the plan, the profile and the athlete's training context, then asks for
 * the reply text. Every reply path shares this so they all see the same context.
 */
async function generateReply(
  deps: CoachReplyDependencies,
  options: ReplyGeneration,
): Promise<GeneratedReply | null> {
  const { userId, today } = options;
  let plan: Awaited<ReturnType<PlanStore["load"]>>;
  let answers: Awaited<ReturnType<QuestionAnswerStore["listForUser"]>>;
  let llm: LlmClient | null;
  try {
    [plan, answers, llm] = await Promise.all([
      deps.plans.load(userId),
      deps.answers.listForUser(userId),
      deps.loadLlm(userId),
    ]);
  } catch (err) {
    if (err instanceof LlmModelChoiceError) throw err;
    console.error(`[${options.label}] could not load the reply context:`, err);
    return null;
  }

  if (plan === null || llm === null) {
    return null;
  }

  try {
    const context = await (deps.loadContext ?? loadReplyContext)({
      userId,
      today,
      timezone: options.timezone,
      athleteAnswers: answers.map(toAnswerContext),
    });
    const outcome = await generateCoachReply(
      llm.provider,
      { apiKey: llm.apiKey, model: llm.dailyModel },
      {
        plan: plan.plan,
        context,
        request: options.request,
      },
      options.kind,
    );
    const reply = outcome.text.trim();
    return reply === ""
      ? null
      : {
          text: reply,
          planChangeNeeded: outcome.planChangeNeeded,
          planChangeScope: outcome.planChangeScope,
          athleteReadingNeeded: outcome.athleteReadingNeeded,
          analysisRegenerationNeeded: outcome.analysisRegenerationNeeded,
          model: llm.dailyModel,
          sources: promptSources(context),
        };
  } catch (err) {
    console.error(`[${options.label}] could not generate a reply:`, err);
    return null;
  }
}

/** Maps a stored answer to the prompt context every coach prompt shares. */
export function toAnswerContext(entry: {
  prompt: string;
  answer: string | null;
  skipped: boolean;
  answeredAt: Date | null;
}): AthleteAnswerContext {
  return {
    prompt: entry.prompt,
    answer: entry.answer,
    skipped: entry.skipped,
    answeredAt: entry.answeredAt,
  };
}

function replyTarget(request: CoachingReplyRequest): string {
  switch (request.kind) {
    case "activity_comment":
      return request.activityId;
    case "weekly_note":
      return request.weekStartDate;
    case "manual_activity":
      return String(request.manualActivityId);
    case "week_review":
    case "block_review":
      return request.startDate;
  }
}

function toPromptTarget(request: CoachingReplyRequest): CoachReplyTarget {
  switch (request.kind) {
    case "activity_comment":
      return {
        kind: request.kind,
        activityDate: request.activityDate,
        comment: request.comment,
      };
    case "weekly_note":
      return {
        kind: request.kind,
        weekStartDate: request.weekStartDate,
        note: request.note,
      };
    case "manual_activity":
      return {
        kind: request.kind,
        startDate: request.startDate,
        details: request.details,
      };
    case "week_review":
    case "block_review":
      return {
        kind: request.kind,
        startDate: request.startDate,
        endDate: request.endDate,
        summary: request.summary,
        comment: request.comment,
      };
  }
}
