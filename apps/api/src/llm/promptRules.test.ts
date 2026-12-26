import { describe, expect, it } from "bun:test";
import { DEFAULT_DIET_GOAL } from "@killingit/shared";
import {
  missingFragments,
  promptRuleLiteral,
} from "../testFixtures/prompts.js";
import type { LlmProviderMessage } from "./openrouter.js";
import {
  ATHLETE_INPUT_RULES,
  COACH_AMBITION_RULES,
  ACTIVITY_FTP_ESTIMATE_RULES,
  COACH_ANALYSIS_RESPONSE_RULES,
  COACH_REPLY_FIELDS_CONTRACT,
  COACH_REPLY_RESPONSE_RULES,
  COACH_RESPONSE_NOTES_RULES,
  COACHING_SURVEY_ADJUSTMENT_RULES,
  COMPLETED_SESSION_RULES,
  COMPLETION_SLACK_RULES,
  DAILY_HEALTH_RULES,
  DIET_PROGRESS_REPAIR_HINT,
  DIET_REPAIR_HINT,
  DIET_RULES,
  DURATION_TOLERANCE_RULES,
  FOOD_ANALYSIS_RESPONSE_RULES,
  GLOBAL_PROMPT_RULES,
  JSON_ONLY_RULES,
  JSON_RULES,
  jsonShape,
  missingDietGoalMessage,
  missingDietProgressMessage,
  PAST_SESSION_RULES,
  PLAN_CHANGE_SCOPE_RULES,
  PLAN_PROMPT_RULES,
  PLAN_UPDATE_SHARED_RULES,
  REPLY_PLAN_CHANGE_RULES,
  rollExtraPraise,
  SESSION_PURPOSE_RULES,
  SEVEN_SESSIONS_CLAUSE,
  SPOKEN_ANSWER_RULES,
  systemUserMessages,
  TEXT_FORMATTING_RULES,
  TRAINING_LOAD_RULES,
  TSS_ESTIMATE_GUIDE,
  weekCoverageRule,
  weekDatesRangeRule,
  weekDatesRule,
  WEEK_SHAPE_RULES,
} from "./promptRules.js";

/**
 * The diet planning rule as a prompt receives it. Its source interpolates the
 * default goal, so the fixture's raw literal has to resolve it before it can be
 * matched against a rendered prompt.
 */
const DIET_PLANNING_PROMPT = promptRuleLiteral(
  "DIET_PLANNING_RULES",
).replaceAll("${DEFAULT_DIET_GOAL}", DEFAULT_DIET_GOAL);

describe("shared prompt composition", () => {
  it("builds the global rules from the coach personality and medical safety", () => {
    expect(
      missingFragments(GLOBAL_PROMPT_RULES, [
        promptRuleLiteral("COACH_PERSONALITY_RULES"),
        promptRuleLiteral("MEDICAL_SAFETY_RULES"),
      ]),
    ).toEqual([]);
  });

  it("handles warning signs by directing the athlete to medical help", () => {
    const rule = promptRuleLiteral("MEDICAL_SAFETY_RULES");
    for (const warning of [
      "chest pain",
      "fainting",
      "loss of consciousness",
      "serious injury",
      "difficulty breathing",
      "do not diagnose",
      "do not suggest a workout, test or training plan",
      "seek help from a doctor or emergency services now",
    ]) {
      expect(rule).toContain(warning);
    }
  });

  it("builds the plan rules from the fragments every plan prompt needs", () => {
    expect(
      missingFragments(PLAN_PROMPT_RULES, [
        COACH_AMBITION_RULES,
        ATHLETE_INPUT_RULES,
        promptRuleLiteral("ATHLETE_EVENT_RULES"),
        promptRuleLiteral("GOAL_LEDGER_RULES"),
        promptRuleLiteral("GOAL_DEMAND_RULES"),
        promptRuleLiteral("LOAD_AUDIT_RULES"),
        promptRuleLiteral("TESTING_RULES"),
        DAILY_HEALTH_RULES,
        DIET_RULES,
        TEXT_FORMATTING_RULES,
        promptRuleLiteral("SPOKEN_REGISTER_RULES"),
      ]),
    ).toEqual([]);
  });

  it("writes plan rationales in the coach's spoken register", () => {
    const register = promptRuleLiteral("SPOKEN_REGISTER_RULES");

    // Answers and plan rationales share one register, so the voice cannot drift.
    expect(SPOKEN_ANSWER_RULES).toContain(register);
    expect(PLAN_PROMPT_RULES).toContain(register);
    expect(PLAN_PROMPT_RULES).toContain(
      'Write every "rationale" field the way you\'d say it',
    );
    expect(PLAN_PROMPT_RULES).toContain(
      "Say \"I'm keeping today easy because you're still carrying",
    );
    expect(PLAN_PROMPT_RULES).toContain("first person");
    expect(register).toContain("everyday words, contractions, short sentences");
    expect(register).toContain("No report voice");
    // The rationale rule still describes the plan as it stands.
    expect(PLAN_PROMPT_RULES).toContain('"we adjusted"');
    // The spoken rule closes the shared plan rules instead of being buried.
    expect(PLAN_PROMPT_RULES.trimEnd().endsWith(register)).toBe(true);
  });

  it("plans from a structured goal ledger rather than the next goal only", () => {
    const ledger = promptRuleLiteral("GOAL_LEDGER_RULES");
    for (const fragment of [
      '"season.goals"',
      '"subGoals"',
      '"build"',
      '"maintain"',
      '"accept-decline"',
      "Even when every goal is A",
      "not a range",
      "an arithmetic share of a season total",
      "an earlier block's target is a precursor",
      "Recovery and taper blocks",
    ]) {
      expect(ledger).toContain(fragment);
    }
    const demand = promptRuleLiteral("GOAL_DEMAND_RULES");
    for (const fragment of [
      "power, pace or time",
      "current estimated performance",
      "the gap between them",
      "previous 100 km gravel race",
      "at least the power that produced 3:20",
      "never set a build target below",
      "use that threshold as the power anchor",
      "do not refuse to estimate",
      "at least 280 W",
      "complete a stated distance",
      "concrete completion target",
      "200 km brevet",
      "not a copy of the final goal",
      "120 km ride at 18 km/h",
      "The first number in that final build target",
      "FTP 272 W as an interim milestone toward 285 W",
      'week-by-week "estimatedFtpWatts"',
      '"build" sub-goal',
    ]) {
      expect(demand).toContain(fragment);
    }
    const loadAudit = promptRuleLiteral("LOAD_AUDIT_RULES");
    for (const fragment of [
      "planned session durations",
      "hours the athlete says they can train",
      "sessions' estimated TSS",
      "target load is not a label",
      "current CTL",
      "felt easy",
    ]) {
      expect(loadAudit).toContain(fragment);
    }
    expect(promptRuleLiteral("WEEK_BLOCK_GOAL_RULES")).toContain(
      "block sub-goals",
    );
    expect(promptRuleLiteral("TESTING_RULES")).toContain(
      "not a separate phase",
    );
  });

  it("builds the completed-session rules in the order a prompt reads them", () => {
    const todayRules = promptRuleLiteral("TODAY_SESSION_RULES");
    expect(
      missingFragments(COMPLETED_SESSION_RULES, [
        PAST_SESSION_RULES,
        todayRules,
        COMPLETION_SLACK_RULES,
      ]),
    ).toEqual([]);
    expect(
      missingFragments(COMPLETION_SLACK_RULES, [DURATION_TOLERANCE_RULES]),
    ).toEqual([]);
    expect(COMPLETED_SESSION_RULES.indexOf(PAST_SESSION_RULES)).toBeLessThan(
      COMPLETED_SESSION_RULES.indexOf(todayRules),
    );
  });

  it("builds the training-load rules from the estimate and form fragments", () => {
    expect(
      missingFragments(TRAINING_LOAD_RULES, [
        promptRuleLiteral("ACTIVITY_DATA_LIMITS_RULE"),
        TSS_ESTIMATE_GUIDE,
        promptRuleLiteral("FORM_TARGET_RULES"),
      ]),
    ).toEqual([]);
  });

  it("builds the update tail from the shared rules in order", () => {
    const tail = PLAN_UPDATE_SHARED_RULES();
    const order = [
      promptRuleLiteral("WEEK_OUTLINE_RULES"),
      promptRuleLiteral("WEEK_BLOCK_GOAL_RULES"),
      promptRuleLiteral("WEATHER_PLANNING_RULES"),
      promptRuleLiteral("BIKE_WORKOUT_RULES"),
      DIET_PLANNING_PROMPT,
      TRAINING_LOAD_RULES,
      promptRuleLiteral("ENUM_RULES"),
      JSON_RULES,
    ];
    expect(missingFragments(tail, order)).toEqual([]);
    const positions = order.map((fragment) => tail.indexOf(fragment));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("places a prompt's own rules inside the tail where it reads them", () => {
    const tail = PLAN_UPDATE_SHARED_RULES([
      SESSION_PURPOSE_RULES,
      COACHING_SURVEY_ADJUSTMENT_RULES,
    ]);
    const positions = [
      promptRuleLiteral("WEEK_OUTLINE_RULES"),
      SESSION_PURPOSE_RULES,
      COACHING_SURVEY_ADJUSTMENT_RULES,
      promptRuleLiteral("WEATHER_PLANNING_RULES"),
    ].map((fragment) => tail.indexOf(fragment));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("builds the activity FTP estimate from the activity data limits", () => {
    expect(
      missingFragments(ACTIVITY_FTP_ESTIMATE_RULES, [
        promptRuleLiteral("ACTIVITY_DATA_LIMITS_RULE"),
      ]),
    ).toEqual([]);
  });

  it("builds the JSON rules from the output and coach-notes rules", () => {
    expect(
      missingFragments(JSON_RULES, [
        JSON_ONLY_RULES,
        COACH_RESPONSE_NOTES_RULES,
      ]),
    ).toEqual([]);
  });

  it("asks for one JSON object with the contract's shape", () => {
    const instruction = promptRuleLiteral("JSON_SHAPE_INSTRUCTION");
    expect(jsonShape(`{ "tss": 0 }`)).toBe(`${instruction}:\n{ "tss": 0 }`);
    expect(jsonShape()).toBe(`${instruction}.`);
  });

  it("opens every JSON response with the same shape instruction", () => {
    const instruction = promptRuleLiteral("JSON_SHAPE_INSTRUCTION");
    for (const rules of [
      JSON_RULES,
      COACH_ANALYSIS_RESPONSE_RULES,
      COACH_REPLY_RESPONSE_RULES,
      FOOD_ANALYSIS_RESPONSE_RULES,
    ]) {
      expect(rules).toContain(instruction);
    }
  });

  it("builds the analysis and reply response rules from the shared decisions", () => {
    expect(
      missingFragments(COACH_ANALYSIS_RESPONSE_RULES, [
        PLAN_CHANGE_SCOPE_RULES,
        COACH_RESPONSE_NOTES_RULES,
        JSON_ONLY_RULES,
      ]),
    ).toEqual([]);
    expect(
      missingFragments(COACH_REPLY_RESPONSE_RULES, [
        PLAN_CHANGE_SCOPE_RULES,
        JSON_ONLY_RULES,
      ]),
    ).toEqual([]);
  });

  it("asks the coach for the highest level its input changes", () => {
    for (const contract of [
      COACH_ANALYSIS_RESPONSE_RULES,
      COACH_REPLY_FIELDS_CONTRACT,
    ]) {
      expect(contract).toContain('"planChangeScope"');
      for (const scope of ["none", "day", "week", "block", "season"]) {
        expect(contract).toContain(scope);
      }
    }
    // The reply must name the level it will adjust, so it cannot promise a
    // season change that only revises the week.
    expect(REPLY_PLAN_CHANGE_RULES).toContain("level");
    // When nothing changes, the reply does not announce that the plan stands.
    expect(REPLY_PLAN_CHANGE_RULES).toContain(
      "it is not necessary to comment that nothing changes",
    );
    expect(REPLY_PLAN_CHANGE_RULES).not.toContain("say the plan stands");
  });

  it("names the default diet goal in the plan rules", () => {
    expect(DIET_PLANNING_PROMPT).toContain(DEFAULT_DIET_GOAL);
    expect(PLAN_PROMPT_RULES).toContain(DEFAULT_DIET_GOAL);
  });

  it("draws the extra praise for one review in fifteen", () => {
    expect(rollExtraPraise(() => 0)).toBe(true);
    expect(rollExtraPraise(() => 1 / 15)).toBe(false);
    expect(rollExtraPraise(() => 14 / 15)).toBe(false);
    expect(rollExtraPraise(() => 0.999999)).toBe(false);
  });

  it("builds the two text messages every prompt sends", () => {
    expect(systemUserMessages("the rules", "the context")).toEqual([
      { role: "system", content: "the rules" },
      { role: "user", content: "the context" },
    ]);
  });

  it("assigns a prompt message to the provider's message type", () => {
    const providerMessages: LlmProviderMessage[] = systemUserMessages(
      "the rules",
      "the context",
    );

    expect(providerMessages.map((message) => message.role)).toEqual([
      "system",
      "user",
    ]);
  });
});

describe("week dates fragments", () => {
  it("names the seven dates of the week from its start date", () => {
    expect(weekDatesRule("2026-10-26")).toBe(
      "The week must start on 2026-10-26 and contain exactly seven sessions dated 2026-10-26, 2026-10-27, 2026-10-28, 2026-10-29, 2026-10-30, 2026-10-31, 2026-11-01",
    );
  });

  it("names the week the sentence is about", () => {
    expect(weekDatesRule("2026-10-26", "next week")).toBe(
      "The next week must start on 2026-10-26 and contain exactly seven sessions dated 2026-10-26, 2026-10-27, 2026-10-28, 2026-10-29, 2026-10-30, 2026-10-31, 2026-11-01",
    );
  });

  it("states the same rule as a range of dates", () => {
    expect(weekCoverageRule("2026-10-26")).toBe(
      "The week must start on 2026-10-26 and cover 2026-10-26 through 2026-11-01. Keep exactly seven sessions with those dates",
    );
    expect(weekCoverageRule("2026-10-26", "current week")).toContain(
      "The current week must start on 2026-10-26",
    );
    expect(weekDatesRangeRule("2026-10-26")).toBe(
      "The week must contain exactly seven sessions dated 2026-10-26 through 2026-11-01",
    );
  });

  it("states the session count one way everywhere", () => {
    expect(WEEK_SHAPE_RULES).toContain(SEVEN_SESSIONS_CLAUSE);
    expect(weekDatesRule("2026-10-26")).toContain(SEVEN_SESSIONS_CLAUSE);
    expect(weekCoverageRule("2026-10-26")).toContain(SEVEN_SESSIONS_CLAUSE);
    expect(weekDatesRangeRule("2026-10-26")).toContain(SEVEN_SESSIONS_CLAUSE);
  });
});

describe("diet repair hints", () => {
  it("names the diet goal fields", () => {
    for (const field of ["goal", "goalProvided", "assessment"]) {
      expect(DIET_REPAIR_HINT).toContain(`"${field}"`);
    }
  });

  it("names the progress target fields", () => {
    for (const field of ["targetWeightKg", "targetBodyFatPercent", "note"]) {
      expect(DIET_PROGRESS_REPAIR_HINT).toContain(`"${field}"`);
    }
  });

  it("names the goal fields in the missing-goal message", () => {
    expect(missingDietGoalMessage()).toBe(
      `Missing the diet goal. Return ${DIET_REPAIR_HINT}.`,
    );
  });

  it("names the period and progress fields in the missing-target message", () => {
    expect(missingDietProgressMessage("the current week")).toBe(
      `Missing the diet progress target for the current week. Return ${DIET_PROGRESS_REPAIR_HINT}.`,
    );
  });
});
