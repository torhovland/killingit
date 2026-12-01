import type { CoachPlan, DailyWeather } from "@killingit/shared";
import {
  formatPlanContext,
  formatWeatherForecast,
  type PlanContextInput,
} from "./planContext.js";
import {
  formatDayPlan,
  formatPlanLevels,
  formatPlannedSession,
} from "./planLevelsContext.js";
import {
  ANSWER_VARIETY_RULES,
  ATHLETE_INPUT_RULES,
  COACH_AMBITION_RULES,
  COACH_REPLY_RESPONSE_RULES,
  DIET_RULES,
  GLOBAL_PROMPT_RULES,
  type LlmMessage,
  promptSections,
  REPLY_INPUT_SIGNAL_RULES,
  REPLY_PLAN_CHANGE_RULES,
  SPOKEN_ANSWER_RULES,
  systemUserMessages,
  TEXT_FORMATTING_RULES,
} from "./promptRules.js";

/** The athlete input the coach is replying to. */
export type CoachReplyTarget =
  | {
      kind: "activity_comment";
      activityDate: string;
      comment: string;
    }
  | { kind: "weekly_note"; weekStartDate: string; note: string }
  | { kind: "manual_activity"; startDate: string; details: string }
  | {
      kind: "week_review" | "block_review";
      startDate: string;
      endDate: string;
      summary: string;
      comment: string;
    }
  | { kind: "quick_question"; question: string }
  | { kind: "coach_question"; question: string; answer: string };

export interface CoachReplyPromptInput {
  plan: CoachPlan;
  /**
   * The athlete's training context, rendered exactly as the plan prompts render
   * it, so a reply is written from the same picture as the plan.
   */
  context: PlanContextInput;
  request: CoachReplyTarget;
}

export const COACH_REPLY_SYSTEM_PROMPT = promptSections(
  GLOBAL_PROMPT_RULES,
  COACH_AMBITION_RULES,
  ATHLETE_INPUT_RULES,
  "The athlete has just shared something about their training: a comment on a workout, a completed week or block, a note for the week, or a manual activity.",
  "Use the athlete profile, the current plan, and the recent training with its coach analyses to judge what the input means for the athlete.",
  "Reply in two to four short spoken sentences. Acknowledge the input in your own words. Be specific to the athlete's goal and current block. Do not restate the whole plan or ask questions.",
  SPOKEN_ANSWER_RULES,
  ANSWER_VARIETY_RULES,
  REPLY_INPUT_SIGNAL_RULES,
  REPLY_PLAN_CHANGE_RULES,
  DIET_RULES,
  TEXT_FORMATTING_RULES,
);

const QUICK_QUESTION_SYSTEM_PROMPT = promptSections(
  GLOBAL_PROMPT_RULES,
  "The athlete is asking a one-off question about their training.",
  "Answer directly in two to four short spoken sentences, using their goal, current plan, athlete profile, and recent training with its coach analyses. Refer to what they have actually done rather than to what the plan alone would suggest.",
  SPOKEN_ANSWER_RULES,
  ANSWER_VARIETY_RULES,
  "This is a conversation only: it does not change the training plan and nothing from it is stored. Do not ask follow-up questions.",
  DIET_RULES,
  TEXT_FORMATTING_RULES,
);

/** Builds the chat messages for a short reply to an athlete input. */
export function buildCoachReplyMessages(
  input: CoachReplyPromptInput,
): LlmMessage[] {
  return systemUserMessages(
    input.request.kind === "quick_question"
      ? QUICK_QUESTION_SYSTEM_PROMPT
      : promptSections(COACH_REPLY_SYSTEM_PROMPT, COACH_REPLY_RESPONSE_RULES),
    buildCoachReplyPrompt(input),
  );
}

/** Exposed for tests and for inspecting exactly what is sent to the model. */
function buildCoachReplyPrompt(input: CoachReplyPromptInput): string {
  const { plan, request } = input;
  const today = input.context.today;
  const targetDate =
    request.kind === "weekly_note" ||
    request.kind === "quick_question" ||
    request.kind === "coach_question" ||
    request.kind === "week_review" ||
    request.kind === "block_review"
      ? null
      : requestDate(request);
  const targetSession =
    targetDate === null
      ? null
      : plan.week.sessions.find((session) => session.date === targetDate);

  const lines = [
    ...formatPlanContext(input.context),
    "",
    ...formatPlanLevels(plan),
    "",
    "Today's session:",
    formatDayPlan(plan.today),
  ];

  if (plan.tomorrow !== null) {
    lines.push("", "Tomorrow's session:", formatDayPlan(plan.tomorrow));
  }
  const forecast = plannedForecast(plan);
  if (forecast.length > 0) {
    lines.push("", ...forecast);
  }
  if (targetSession) {
    lines.push(
      "",
      `Planned session on ${targetDate}: ${formatPlannedSession(targetSession)}`,
    );
  }
  if (request.kind === "week_review" || request.kind === "block_review") {
    lines.push(
      "",
      `Coach summary of the completed ${request.kind === "week_review" ? "week" : "block"} (${request.startDate} → ${request.endDate}):`,
      request.summary.trim(),
    );
  }

  lines.push("", "The athlete just shared:", formatCoachReplyTarget(request));

  if (request.kind === "quick_question") {
    lines.push(
      "This question is a one-off conversation. It is not stored and does not change the plan, so answer it without proposing a plan revision.",
    );
  } else if (request.kind !== "weekly_note" && targetDate === today) {
    lines.push(
      "Today's session has already happened or is being reported, so it will not be changed. The rest of the week and tomorrow will be revised.",
    );
  } else {
    lines.push(
      "The week and tomorrow will be revised around this input if it changes the plan.",
    );
  }

  lines.push("", "Write your brief reply to the athlete.");
  return lines.join("\n");
}

/**
 * Today's and tomorrow's forecast as stored on the plan. A reply is answered
 * without a new forecast fetch, so it uses what the plan already carries.
 */
function plannedForecast(plan: CoachPlan): string[] {
  const days = [plan.today, plan.tomorrow]
    .map((day) => (day === null ? null : (day.weather ?? null)))
    .filter((day): day is DailyWeather => day !== null);
  if (days.length === 0) {
    return [];
  }
  return [
    "Weather and daylight forecast stored with today's plan (local clock times):",
    formatWeatherForecast(days),
  ];
}

function requestDate(request: CoachReplyTarget): string {
  if (
    request.kind === "weekly_note" ||
    request.kind === "quick_question" ||
    request.kind === "coach_question"
  ) {
    return "";
  }
  return request.kind === "activity_comment"
    ? request.activityDate
    : request.startDate;
}

export function formatCoachReplyTarget(request: CoachReplyTarget): string {
  switch (request.kind) {
    case "activity_comment":
      return `Comment on the activity on ${request.activityDate}: "${request.comment.trim()}"`;
    case "weekly_note":
      return `Weekly note for the week starting ${request.weekStartDate}: "${request.note.trim()}"`;
    case "manual_activity":
      return `Manual activity on ${request.startDate}: "${request.details.trim()}"`;
    case "week_review":
    case "block_review":
      return `Comment on the completed ${request.kind === "week_review" ? "week" : "block"} (${request.startDate} → ${request.endDate}): "${request.comment.trim()}"`;
    case "quick_question":
      return `Question: "${request.question.trim()}"`;
    case "coach_question":
      return `Your clarification question: "${request.question.trim()}"\nAthlete answer: "${request.answer.trim()}"`;
  }
}
