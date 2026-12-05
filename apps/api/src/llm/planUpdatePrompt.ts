import type {
  BlockPlan,
  DayPlan,
  SeasonPlan,
  WeekPlan,
} from "@killingit/shared";
import { addDays, startOfWeek } from "@killingit/shared";
import type { CoachingSurveyAdjustment } from "../questions/adjustments.js";
import { formatPlanContext, type PlanContextInput } from "./planContext.js";
import {
  formatBlockPlan,
  formatDayPlan,
  formatPlanLevels,
  formatSeasonAndBlock,
  formatWeekPlan,
} from "./planLevelsContext.js";
import { formatCoachingSurveyAdjustments } from "./profileContext.js";
import {
  BODY_METRIC_POINT_CONTRACT,
  BLOCK_CONTRACT,
  COACH_RESPONSE_NOTES_CONTRACT,
  COACHING_SURVEY_ADJUSTMENT_RULES,
  COMPLETED_SESSION_RULES,
  COMPLETION_SLACK_RULES,
  DAY_CONTRACT,
  DIET_CONTRACT,
  jsonTopLevelKeys,
  PAST_SESSION_RULES,
  GLOBAL_PROMPT_RULES,
  type LlmMessage,
  PLAN_PROMPT_RULES,
  PLAN_UPDATE_SHARED_RULES,
  promptSections,
  SEASON_BLOCK_RULES,
  SEASON_CONTRACT,
  SEVEN_SESSIONS_CLAUSE,
  SESSION_PURPOSE_RULES,
  systemUserMessages,
  TODAY_IN_WEEK_RULE,
  WEEK_CONTRACT,
  weekCoverageRule,
  weekDatesRangeRule,
  weekDatesRule,
  WEEK_SHAPE_RULES,
} from "./promptRules.js";

/** Input for the daily cascade: today plus the current week. */
export interface DailyUpdateInput extends PlanContextInput {
  season: SeasonPlan;
  block: BlockPlan;
  week: WeekPlan;
  /**
   * The stored detailed session for today, when a refresh revises an existing
   * plan. A first build has no day yet.
   */
  todayPlan?: DayPlan | null;
}

/** Input for the weekly cascade: the new week plus the current block. */
export interface WeeklyUpdateInput extends PlanContextInput {
  season: SeasonPlan;
  block: BlockPlan;
  /** Monday of the week being planned (YYYY-MM-DD). */
  weekStartDate: string;
}

/**
 * The levels the app is asking the coach to revise in one update. Every level
 * is still supplied as input, so the coach can keep the plan coherent, but only
 * the flagged levels need to change.
 */
export interface PlanUpdateRevision {
  /** Refresh the remaining season and the current block in place. */
  season: boolean;
  /** Create or revise the current block. */
  block: boolean;
  /** Revise the current week. */
  week: boolean;
  /** Create or revise today's session. */
  day: boolean;
  /** Return tomorrow's session. */
  tomorrow: boolean;
  /** Create the week that contains tomorrow. */
  nextWeek: boolean;
  /** Create the block that contains tomorrow. */
  nextBlock: boolean;
  /** Refresh the diet progress target on every level, changing nothing else. */
  progress: boolean;
}

/** Input for the single prompt that updates any level of the plan. */
export interface PlanUpdateInput extends PlanContextInput {
  season: SeasonPlan;
  block: BlockPlan;
  week: WeekPlan;
  todayPlan: DayPlan;
  tomorrow: DayPlan | null;
  nextWeek: WeekPlan | null;
  nextBlock: BlockPlan | null;
  revision: PlanUpdateRevision;
  /** The date the revised current block must start on. */
  blockStartDate?: string | undefined;
  /** Revise the current block in place instead of creating a new one. */
  reviseBlock?: boolean;
  /** The date the next block must start on. */
  nextBlockStartDate?: string | undefined;
  /** The Monday the next week must start on. */
  nextWeekStartDate?: string | undefined;
  /** Survey answers changed since the plan was generated. */
  coachingSurveyAdjustments?: readonly CoachingSurveyAdjustment[];
}

const DAILY_UPDATE_SYSTEM_PROMPT = promptSections(
  GLOBAL_PROMPT_RULES,
  PLAN_PROMPT_RULES,
  "Update today's session, the rest of the current week, and tomorrow's session for an amateur athlete.",
  "Revise the remaining sessions so the week stays coherent with the block's focus, its sub-goals and the athlete's current fatigue, keeping every week session, including today and tomorrow, as a short outline. Name the block sub-goals the week advances in the week's focus and rationale. Include a rationale for today's session and for the week's overall structure.",
  "Also provide a suggested workout or rest for tomorrow, consistent with the revised week, the block's focus and its sub-goals.",
  WEEK_SHAPE_RULES,
  TODAY_IN_WEEK_RULE,
  COMPLETED_SESSION_RULES,
  PLAN_UPDATE_SHARED_RULES([SESSION_PURPOSE_RULES]),
  `{
  "today": ${DAY_CONTRACT},
  "tomorrow": ${DAY_CONTRACT},
  "week": ${WEEK_CONTRACT},
  "diet": ${DIET_CONTRACT},
  "bodyMetrics": [${BODY_METRIC_POINT_CONTRACT}],
  ${COACH_RESPONSE_NOTES_CONTRACT}
}`,
);

const WEEKLY_UPDATE_SYSTEM_PROMPT = promptSections(
  GLOBAL_PROMPT_RULES,
  PLAN_PROMPT_RULES,
  "Create the week starting on the supplied week start date and revise the block plan for an amateur athlete.",
  "The new week must fit the block's focus, its sub-goals and its progression. Name the block sub-goals the week advances in the week's focus and rationale. Include a rationale for the week and for the revised block.",
  "Revise the block's weeks and target loads where the athlete's progress or recent training requires it. Keep the block's name, focus, dates and structured sub-goals unless the goal situation clearly requires a change; the block's sub-goals must match its season summary. Do not change the season plan.",
  WEEK_SHAPE_RULES,
  PAST_SESSION_RULES,
  COMPLETION_SLACK_RULES,
  PLAN_UPDATE_SHARED_RULES(),
  `{
  "week": ${WEEK_CONTRACT},
  "block": ${BLOCK_CONTRACT},
  "bodyMetrics": [${BODY_METRIC_POINT_CONTRACT}],
  ${COACH_RESPONSE_NOTES_CONTRACT}
}`,
);

/**
 * The levels a plan-update response carries. A revision asks only for the
 * levels it changes, plus the levels whose diet-progress target it refreshes.
 * See ADR 0063.
 */
export interface PlanUpdateResponseLevels {
  season: boolean;
  block: boolean;
  week: boolean;
  today: boolean;
  tomorrow: boolean;
  nextWeek: boolean;
  nextBlock: boolean;
}

const ALL_PLAN_UPDATE_LEVELS: PlanUpdateResponseLevels = {
  season: true,
  block: true,
  week: true,
  today: true,
  tomorrow: true,
  nextWeek: true,
  nextBlock: true,
};

/**
 * Works out which levels a plan-update response carries. A season refresh keeps
 * the complete contract because it re-plans the whole plan. A progress-only
 * update asks for every level that carries a diet-progress target, even though
 * it changes no training. See ADR 0063.
 */
export function planUpdateResponseLevels(
  revision: PlanUpdateRevision,
): PlanUpdateResponseLevels {
  const progressOnly =
    revision.progress &&
    !revision.season &&
    !revision.block &&
    !revision.week &&
    !revision.day &&
    !revision.tomorrow &&
    !revision.nextWeek &&
    !revision.nextBlock;
  if (revision.season) {
    return ALL_PLAN_UPDATE_LEVELS;
  }
  return {
    season: revision.block || revision.nextBlock || progressOnly,
    block: revision.block || progressOnly,
    week:
      revision.week ||
      revision.day ||
      progressOnly ||
      (revision.tomorrow && !revision.nextWeek),
    today: revision.day,
    tomorrow: revision.tomorrow,
    nextWeek: revision.nextWeek || progressOnly,
    nextBlock: revision.nextBlock || progressOnly,
  };
}

/** The response contract for one revision, with only the levels it returns. */
function planUpdateContract(levels: PlanUpdateResponseLevels): string {
  const fields: string[] = [];
  if (levels.season) {
    fields.push(`"season": ${SEASON_CONTRACT}`);
  }
  if (levels.block) {
    fields.push(`"block": ${BLOCK_CONTRACT}`);
  }
  if (levels.week) {
    fields.push(`"week": ${WEEK_CONTRACT}`);
  }
  if (levels.today) {
    fields.push(`"today": ${DAY_CONTRACT}`);
  }
  if (levels.tomorrow) {
    fields.push(`"tomorrow": ${DAY_CONTRACT} | null`);
  }
  if (levels.nextWeek) {
    fields.push(`"nextWeek": ${WEEK_CONTRACT} | null`);
  }
  if (levels.nextBlock) {
    fields.push(`"nextBlock": ${BLOCK_CONTRACT} | null`);
  }
  fields.push(`"diet": ${DIET_CONTRACT}`);
  fields.push(`"bodyMetrics": [${BODY_METRIC_POINT_CONTRACT}]`);
  fields.push(COACH_RESPONSE_NOTES_CONTRACT);
  return `{\n  ${fields.join(",\n  ")}\n}`;
}

/** The top-level keys a plan-update response must carry, in contract order. */
function planUpdateTopLevelKeys(levels: PlanUpdateResponseLevels): string[] {
  const keys: string[] = [];
  if (levels.season) {
    keys.push("season");
  }
  if (levels.block) {
    keys.push("block");
  }
  if (levels.week) {
    keys.push("week");
  }
  if (levels.today) {
    keys.push("today");
  }
  if (levels.tomorrow) {
    keys.push("tomorrow");
  }
  if (levels.nextWeek) {
    keys.push("nextWeek");
  }
  if (levels.nextBlock) {
    keys.push("nextBlock");
  }
  keys.push("diet", "bodyMetrics");
  return keys;
}

function planUpdateSystemPrompt(levels: PlanUpdateResponseLevels): string {
  return promptSections(
    GLOBAL_PROMPT_RULES,
    PLAN_PROMPT_RULES,
    "Update an athlete's training plan.",
    "You receive the complete current plan at every level: the season, the current block, the current week, today's session, tomorrow's session when one has been planned, the next week when one has been planned, and the next block when one has been planned.",
    `The revision request lists the levels that need to change. Return every level in the contract, so the saved plan always has a coherent season, block, week and day:
- Keep the season, block, week, today, tomorrow, next week and next block exactly as supplied unless the request names them, except for "dietProgress": always refresh the diet progress target on every level you return from the latest measurements. Keep the season's "introduction" exactly as supplied, so a refresh never reintroduces the coach. Only the "dietProgress" objects change when the request refreshes progress without revising the training. Keep a level that is null and not requested as null.
- When the current block is revised, return the revised block, a revised current week that fits it, and today's detailed session. Keep the current block's start date when the request says to keep it; otherwise start the new block on the supplied block start date. Keep or update the block's structured "subGoals" to match the season summary and the goals still ahead. When a completed week review or its answer is supplied, use that feedback to adjust the block's progression. If the athlete's feedback shows the completed work was too easy, or a stored sub-goal target is below what the goal requires, replace that target with the numeric performance the goal needs and show the weekly progression toward it; never return the old target unchanged. Update the season block summaries only when the revised block changes them.
- When the season is refreshed, keep the blocks that ended before today exactly as supplied. Keep the current block's existing start date when that block is still in progress; when the stored current block has already ended, treat it as history and start the new current block on the supplied block start date. Re-plan the rest of the season from the current block and return the detailed current block. Keep the season's "goals" current and give every remaining block its "subGoals" for every goal still ahead.
- When the current week is revised, change the remaining sessions so the week stays coherent with the block's focus, its sub-goals and the athlete's current fatigue. Name the block sub-goals the week advances in the week's focus and rationale. Keep every week session, including today and tomorrow, as a short outline, with the detailed prescription only in the "today" and "tomorrow" day objects. If only today's session is revised, update today's week outline while keeping the rest of the week as supplied.
- If the current block is revised, or the current week is re-planned under a next block that starts tomorrow, keep today's session unchanged unless the request also revises today.
- When tomorrow is requested, return it and make sure its outline is the matching session in the current week or, when it falls in the next week, in the next week. Respect every weather preference and daylight constraint.
- When the next week is requested, start it on the supplied next week start date and give it ${SEVEN_SESSIONS_CLAUSE}. When the next block is requested, start it on the supplied next block start date and put it in "nextBlock"; update "season" so its block summaries include it. If the block that starts tomorrow falls inside the current week, re-plan the remaining days of the current week under that next block and keep today's session.
- Include a rationale for today's session and for the week's overall structure.`,
    SEASON_BLOCK_RULES,
    WEEK_SHAPE_RULES,
    TODAY_IN_WEEK_RULE,
    COMPLETED_SESSION_RULES,
    PLAN_UPDATE_SHARED_RULES([
      SESSION_PURPOSE_RULES,
      COACHING_SURVEY_ADJUSTMENT_RULES,
    ]),
    planUpdateContract(levels),
  );
}

function revisionInstructions(
  input: PlanUpdateInput,
  levels: PlanUpdateResponseLevels,
): string[] {
  const lines = ["Revision request:"];
  if (input.revision.season) {
    const currentBlockEnded = input.block.endDate < input.today;
    lines.push(
      `- Refresh the season and the current block in place. The ${currentBlockEnded ? "new current block" : "current block"} must start on ${input.blockStartDate ?? input.block.startDate} and keep the blocks that ended before today unchanged${currentBlockEnded ? "; the stored current block has ended, so it is history and the new block starts on the Monday of the current week" : ""}. Keep the season's "goals" current and give every remaining block its "subGoals" for every goal still ahead. Return the remaining season in "season" and the detailed current block in "block".`,
    );
  } else if (input.revision.block && input.reviseBlock) {
    lines.push(
      `- Revise the current block in place: keep its start date (${input.blockStartDate ?? input.block.startDate}) and update its weeks and target loads where the completed week's review or the athlete's feedback requires it. If that feedback shows the work was too easy, raise the load and replace any stored sub-goal target that is below the goal demand; do not preserve the old target. Keep its "subGoals" consistent with the season summary and the goals still ahead. Return it in "block" and update the season's block summaries if they change.`,
    );
  } else if (input.revision.block) {
    lines.push(
      `- Create the current block starting on ${input.blockStartDate ?? input.block.startDate}. Return it in "block" and update the season's block summaries if the new block changes them.`,
    );
  } else if (levels.season && levels.block) {
    lines.push(
      '- Keep the current block and the season block summaries\' training content unchanged, apart from refreshing their "dietProgress" targets.',
    );
  } else if (levels.season) {
    lines.push(
      '- Keep the season block summaries\' training content unchanged, apart from refreshing their "dietProgress" targets.',
    );
  } else {
    lines.push("- Keep the stored season and block unchanged.");
  }
  lines.push(
    input.revision.week
      ? '- Revise the current week and return it in "week".'
      : !levels.week
        ? "- Keep the stored week unchanged."
        : levels.today
          ? "- Keep the current week's training content unchanged, apart from today's session if it is revised and its \"dietProgress\" target."
          : '- Keep the current week\'s training content unchanged, apart from its "dietProgress" target.',
  );
  lines.push(
    input.revision.day
      ? '- Create or revise today\'s session and return it in "today".'
      : !levels.today
        ? "- Keep the stored today's session unchanged."
        : "- Keep today's session as supplied.",
  );
  lines.push(
    input.revision.tomorrow
      ? '- Return tomorrow\'s session in "tomorrow" and place its outline in the current week or the next week.'
      : !levels.tomorrow
        ? "- Keep the stored tomorrow's session unchanged."
        : "- Keep tomorrow's session as supplied, or null when there is none.",
  );
  lines.push(
    input.revision.nextWeek
      ? `- Create the next week starting on ${input.nextWeekStartDate ?? startOfWeek(addDays(input.today, 1))} and return it in "nextWeek".`
      : !levels.nextWeek
        ? "- Keep the stored next week unchanged."
        : '- Keep the next week\'s training content as supplied, apart from its "dietProgress" target, or null when there is none.',
  );
  lines.push(
    input.revision.nextBlock
      ? `- Create the next block starting on ${input.nextBlockStartDate ?? input.block.endDate} and return it in "nextBlock".`
      : !levels.nextBlock
        ? "- Keep the stored next block unchanged."
        : '- Keep the next block\'s training content as supplied, apart from its "dietProgress" target, or null when there is none.',
  );
  if (input.revision.progress) {
    lines.push(
      '- Refresh the diet progress target on every level you return from the latest measurements. Change only the "dietProgress" objects; keep the dates, sessions, names, focus, rationale and every other field of a level the revision does not otherwise change.',
    );
  }
  return lines;
}

export function buildPlanUpdateMessages(input: PlanUpdateInput): LlmMessage[] {
  const levels = planUpdateResponseLevels(input.revision);
  const prompt = buildPlanUpdatePrompt(input, levels);
  return systemUserMessages(
    planUpdateSystemPrompt(levels),
    prompt.text,
    prompt.cachePrefixChars,
  );
}

function buildPlanUpdatePrompt(
  input: PlanUpdateInput,
  levels: PlanUpdateResponseLevels,
): { text: string; cachePrefixChars: number } {
  const weekStart = startOfWeek(input.today);
  const tomorrowDate = addDays(input.today, 1);
  const nextWeekStart = startOfWeek(tomorrowDate);
  const detailedDates = input.revision.tomorrow
    ? `${input.today} and ${tomorrowDate}`
    : input.today;
  const context = formatPlanContext(input);
  const text = [
    ...context,
    "",
    ...formatPlanLevels(input),
    "",
    "Today's plan:",
    formatDayPlan(input.todayPlan),
    "",
    "Tomorrow's plan:",
    input.tomorrow === null
      ? "Not planned yet."
      : formatDayPlan(input.tomorrow),
    "",
    "Next week plan:",
    input.nextWeek === null
      ? "Not planned yet."
      : formatWeekPlan(input.nextWeek),
    "",
    "Next block plan:",
    input.nextBlock === null
      ? "Not planned yet."
      : formatBlockPlan(input.nextBlock),
    "",
    `${weekCoverageRule(weekStart, "current week")}, and make sure one session has the date ${input.today}; the "today" object must use that same date and be one of the current week's sessions.`,
    `Tomorrow is ${tomorrowDate}.`,
    `Fully detail the day objects dated ${detailedDates}. Keep every session in the current week, including ${detailedDates}, as a short outline.`,
    "",
    ...revisionInstructions(input, levels),
    ...(input.revision.season &&
    input.coachingSurveyAdjustments !== undefined &&
    input.coachingSurveyAdjustments.length > 0
      ? [
          "",
          ...formatCoachingSurveyAdjustments(input.coachingSurveyAdjustments),
          "",
          "Apply these survey adjustments to the plan before returning it. Change the season where needed, and revise the block, week or day when an adjustment affects them.",
        ]
      : []),
    ...(input.revision.nextWeek
      ? ["", `${weekDatesRule(nextWeekStart, "next week")}.`]
      : []),
    "",
    jsonTopLevelKeys(planUpdateTopLevelKeys(levels)),
  ].join("\n");
  return { text, cachePrefixChars: context.join("\n").length };
}

export function buildDailyUpdateMessages(
  input: DailyUpdateInput,
): LlmMessage[] {
  const prompt = buildDailyUpdatePrompt(input);
  return systemUserMessages(
    DAILY_UPDATE_SYSTEM_PROMPT,
    prompt.text,
    prompt.cachePrefixChars,
  );
}

function buildDailyUpdatePrompt(input: DailyUpdateInput): {
  text: string;
  cachePrefixChars: number;
} {
  const weekStart = startOfWeek(input.today);
  const detailThrough = addDays(input.today, 1);
  const context = formatPlanContext(input);
  const text = [
    ...context,
    "",
    ...formatPlanLevels(input),
    ...(input.todayPlan != null
      ? ["", "Today's plan:", formatDayPlan(input.todayPlan)]
      : []),
    "",
    `${weekCoverageRule(weekStart)}, and make sure one session has the date ${input.today}; the "today" object must use that same date.`,
    "",
    `Fully detail the day objects dated ${input.today} through ${detailThrough}. Keep every session in the week, including ${input.today} through ${detailThrough}, as a short outline.`,
    "",
    input.todayPlan != null
      ? "Revise today's session and this week's remaining sessions."
      : "Create today's session and revise this week's remaining sessions.",
    jsonTopLevelKeys(["today", "tomorrow", "week", "diet", "bodyMetrics"]),
  ].join("\n");
  return { text, cachePrefixChars: context.join("\n").length };
}

export function buildWeeklyUpdateMessages(
  input: WeeklyUpdateInput,
): LlmMessage[] {
  const prompt = buildWeeklyUpdatePrompt(input);
  return systemUserMessages(
    WEEKLY_UPDATE_SYSTEM_PROMPT,
    prompt.text,
    prompt.cachePrefixChars,
  );
}

function buildWeeklyUpdatePrompt(input: WeeklyUpdateInput): {
  text: string;
  cachePrefixChars: number;
} {
  const context = formatPlanContext(input);
  const text = [
    ...context,
    `Week start date: ${input.weekStartDate}. ${weekDatesRangeRule(input.weekStartDate)}.`,
    "Create all seven days as short outlines; the following daily update will turn each day into a concrete workout when it arrives.",
    "",
    ...formatSeasonAndBlock(input.season, input.block),
    "",
    "Create the new week and revise this block. Name the block sub-goals the week advances, and keep the block's sub-goals consistent with its season summary.",
    jsonTopLevelKeys(["week", "block", "bodyMetrics"]),
  ].join("\n");
  return { text, cachePrefixChars: context.join("\n").length };
}
