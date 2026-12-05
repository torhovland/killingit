import { describe, expect, it } from "bun:test";
import {
  makeBlock,
  makeDay,
  makeSeason,
  makeWeek,
} from "../testFixtures/plan.js";
import { missingFragments } from "../testFixtures/prompts.js";
import { formatPlanContext } from "./planContext.js";
import {
  BLOCK_CONTRACT,
  BODY_METRIC_POINT_CONTRACT,
  COACH_RESPONSE_NOTES_CONTRACT,
  COACHING_SURVEY_ADJUSTMENT_RULES,
  COMPLETED_SESSION_RULES,
  COMPLETION_SLACK_RULES,
  DAY_CONTRACT,
  DIET_CONTRACT,
  GLOBAL_PROMPT_RULES,
  PAST_SESSION_RULES,
  PLAN_PROMPT_RULES,
  PLAN_UPDATE_SHARED_RULES,
  SEASON_BLOCK_RULES,
  SEASON_CONTRACT,
  SESSION_PURPOSE_RULES,
  TODAY_IN_WEEK_RULE,
  WEEK_CONTRACT,
  weekDatesRangeRule,
  weekDatesRule,
  WEEKLY_NOTE_SCOPE_RULE,
  WEEK_SHAPE_RULES,
} from "./promptRules.js";
import {
  buildDailyUpdateMessages,
  buildPlanUpdateMessages,
  buildWeeklyUpdateMessages,
  type DailyUpdateInput,
  type PlanUpdateInput,
  type WeeklyUpdateInput,
} from "./planUpdatePrompt.js";

const answers = [
  {
    prompt: "What is your main goal?",
    answer: "Finish a sub-4-hour marathon.",
    skipped: false,
  },
  {
    prompt: "Any injuries?",
    answer: null,
    skipped: true,
  },
];

const activities = [
  {
    summary: {
      id: 1,
      name: "Morning Run",
      type: "running",
      startDate: "2026-10-20T06:30:00Z",
      distance: 10000,
      movingTime: 2700,
      elapsedTime: 2800,
      totalElevationGain: 80,
    },
    analysis: "Steady aerobic effort.",
  },
];

const season = makeSeason({
  goal: "Sub-4-hour marathon",
  rationale: "Build a strong aerobic base.",
  goals: [
    {
      title: "Sub-4-hour marathon",
      date: "2027-04-01",
      priority: "A",
      target: "Under 4:00",
    },
  ],
  blocks: [
    {
      name: "Base",
      focus: "Aerobic",
      startDate: "2026-10-21",
      endDate: "2026-12-01",
      weekCount: 6,
      subGoals: [
        {
          goalTitle: "Sub-4-hour marathon",
          goalDate: "2027-04-01",
          role: "build",
          target: "Six consistent weeks of aerobic running",
          byDate: "2026-11-30",
        },
      ],
    },
  ],
});

const block = makeBlock({
  focus: "Aerobic endurance",
  subGoals: [
    {
      goalTitle: "Sub-4-hour marathon",
      goalDate: "2027-04-01",
      role: "build",
      target: "Six consistent weeks of aerobic running",
      byDate: "2026-11-30",
    },
  ],
  weeks: [
    {
      number: 1,
      startDate: "2026-10-19",
      focus: "Aerobic base",
      targetLoad: "Easy",
    },
    {
      number: 2,
      startDate: "2026-10-26",
      focus: "Aerobic base + strides",
      targetLoad: "Easy to moderate",
    },
  ],
});

const week = makeWeek("2026-10-19");

const base = {
  today: "2026-10-21",
  timezone: "Europe/Oslo",
  athleteAnswers: answers,
  recentActivities: activities,
  manualActivities: [
    {
      id: 99,
      startDate: "2026-10-19",
      details: "Manual Swim",
    },
  ],
  activityComments: [
    { activityId: "123", comment: "Felt strong on the hills." },
  ],
  weeklyNote: "I cannot train on Thursday this week.",
  weeklyNoteWeekStartDate: "2026-10-19",
  weeklyNoteReply: "Understood; Thursday is a rest day.",
};

const todayPlan = makeDay();

const fullRevision = {
  season: true,
  block: true,
  week: true,
  day: true,
  tomorrow: true,
  nextWeek: true,
  nextBlock: true,
  progress: true,
};

function updateInput(
  overrides: Partial<PlanUpdateInput> = {},
): PlanUpdateInput {
  return {
    ...base,
    season,
    block,
    week,
    todayPlan,
    tomorrow: null,
    nextWeek: null,
    nextBlock: null,
    revision: {
      season: false,
      block: false,
      week: false,
      day: false,
      tomorrow: false,
      nextWeek: false,
      nextBlock: false,
      progress: false,
    },
    ...overrides,
  };
}

/** The system message the app sends with a set of prompt messages. */
function systemPrompt(
  messages: readonly { role: "system" | "user"; content: string }[],
): string {
  return messages[0]?.content ?? "";
}

/** The user message the app sends for a unified plan update. */
function updateUserPrompt(input: PlanUpdateInput): string {
  return buildPlanUpdateMessages(input)[1]?.content ?? "";
}

/** The user message the app sends for a daily update. */
function dailyUserPrompt(input: DailyUpdateInput): string {
  return buildDailyUpdateMessages(input)[1]?.content ?? "";
}

/** The user message the app sends for a weekly update. */
function weeklyUserPrompt(input: WeeklyUpdateInput): string {
  return buildWeeklyUpdateMessages(input)[1]?.content ?? "";
}

describe("plan prompt caching", () => {
  /** The reusable prefix of a plan prompt: the shared plan context. */
  function contextPrefix(
    input: Parameters<typeof formatPlanContext>[0],
  ): string {
    return formatPlanContext(input).join("\n");
  }

  function expectMarkedPrefix(
    messages: ReturnType<typeof buildPlanUpdateMessages>,
    prefix: string,
  ): void {
    expect(messages[0]?.cachePrefixChars).toBe(messages[0]?.content.length);
    expect(messages[1]?.cachePrefixChars).toBe(prefix.length);
    expect(messages[1]?.content.slice(0, prefix.length)).toBe(prefix);
  }

  it("marks the system prompt and plan context of a plan update", () => {
    const input = updateInput({ revision: { ...fullRevision } });

    expectMarkedPrefix(buildPlanUpdateMessages(input), contextPrefix(input));
  });

  it("marks the system prompt and plan context of a daily update", () => {
    const input = { ...base, season, block, week };

    expectMarkedPrefix(buildDailyUpdateMessages(input), contextPrefix(input));
  });

  it("marks the system prompt and plan context of a weekly update", () => {
    const input = {
      ...base,
      season,
      block,
      weekStartDate: "2026-10-26",
    };

    expectMarkedPrefix(buildWeeklyUpdateMessages(input), contextPrefix(input));
  });
});

/**
 * The fragments each update prompt composes. A prompt that drops a shared rule,
 * or that stops carrying a contract, fails here without pinning any wording.
 * The system prompt is read from the production builder that sends it.
 */
const SYSTEM_PROMPTS = [
  {
    name: "daily update",
    prompt: systemPrompt(
      buildDailyUpdateMessages({ ...base, season, block, week }),
    ),
    tail: PLAN_UPDATE_SHARED_RULES([SESSION_PURPOSE_RULES]),
    fragments: [
      GLOBAL_PROMPT_RULES,
      PLAN_PROMPT_RULES,
      WEEK_SHAPE_RULES,
      TODAY_IN_WEEK_RULE,
      COMPLETED_SESSION_RULES,
      DAY_CONTRACT,
      WEEK_CONTRACT,
      DIET_CONTRACT,
      BODY_METRIC_POINT_CONTRACT,
      COACH_RESPONSE_NOTES_CONTRACT,
    ],
  },
  {
    name: "weekly update",
    prompt: systemPrompt(
      buildWeeklyUpdateMessages({
        ...base,
        season,
        block,
        weekStartDate: "2026-10-26",
      }),
    ),
    tail: PLAN_UPDATE_SHARED_RULES(),
    fragments: [
      GLOBAL_PROMPT_RULES,
      PLAN_PROMPT_RULES,
      WEEK_SHAPE_RULES,
      PAST_SESSION_RULES,
      COMPLETION_SLACK_RULES,
      WEEK_CONTRACT,
      BLOCK_CONTRACT,
      BODY_METRIC_POINT_CONTRACT,
      COACH_RESPONSE_NOTES_CONTRACT,
    ],
  },
  {
    name: "plan update",
    prompt: systemPrompt(
      buildPlanUpdateMessages(updateInput({ revision: { ...fullRevision } })),
    ),
    tail: PLAN_UPDATE_SHARED_RULES([
      SESSION_PURPOSE_RULES,
      COACHING_SURVEY_ADJUSTMENT_RULES,
    ]),
    fragments: [
      GLOBAL_PROMPT_RULES,
      PLAN_PROMPT_RULES,
      SEASON_BLOCK_RULES,
      WEEK_SHAPE_RULES,
      TODAY_IN_WEEK_RULE,
      COMPLETED_SESSION_RULES,
      SEASON_CONTRACT,
      BLOCK_CONTRACT,
      WEEK_CONTRACT,
      DAY_CONTRACT,
      DIET_CONTRACT,
      BODY_METRIC_POINT_CONTRACT,
      COACH_RESPONSE_NOTES_CONTRACT,
    ],
  },
];

describe("update system prompts", () => {
  it("starts with the global rules", () => {
    for (const { name, prompt } of SYSTEM_PROMPTS) {
      expect({
        name,
        startsWithGlobal: prompt.startsWith(GLOBAL_PROMPT_RULES),
      }).toEqual({ name, startsWithGlobal: true });
    }
  });

  it("composes every shared fragment and contract its prompt needs", () => {
    for (const { name, prompt, fragments } of SYSTEM_PROMPTS) {
      expect({ name, missing: missingFragments(prompt, fragments) }).toEqual({
        name,
        missing: [],
      });
    }
  });

  it("closes with the shared tail exactly once", () => {
    for (const { name, prompt, tail } of SYSTEM_PROMPTS) {
      const occurrences = prompt.split(tail).length - 1;
      expect({ name, occurrences }).toEqual({ name, occurrences: 1 });
    }
  });
});

describe("unified plan update prompt", () => {
  it("receives every level and asks for the requested levels in one response", () => {
    const prompt = updateUserPrompt(
      updateInput({
        revision: {
          ...updateInput().revision,
          block: true,
          week: true,
          day: true,
        },
        nextWeek: { ...week, startDate: "2026-10-26" },
        nextBlock: { ...block, startDate: "2026-11-02", endDate: "2026-12-01" },
      }),
    );

    for (const label of [
      "Current season plan:",
      "Current block plan:",
      "Current week plan:",
      "Today's plan:",
      "Tomorrow's plan:",
      "Next week plan:",
      "Next block plan:",
      "Revision request:",
    ]) {
      expect(prompt).toContain(label);
    }
    expect(prompt).toContain(
      'top-level keys are exactly "season", "block", "week", "today", "diet", and "bodyMetrics"',
    );
    expect(prompt).toContain("Create the current block starting on 2026-10-21");
    expect(prompt).toContain("Goals:");
    expect(prompt).toContain("Sub-goals:");
    expect(
      systemPrompt(
        buildPlanUpdateMessages(updateInput({ revision: { ...fullRevision } })),
      ),
    ).toContain(
      'Keep the season\'s "goals" current and give every remaining block its "subGoals"',
    );
    expect(prompt).toContain(
      '- Revise the current week and return it in "week".',
    );
    expect(prompt).toContain(
      '- Create or revise today\'s session and return it in "today".',
    );
  });

  it("asks a week-only revision only for the week", () => {
    const prompt = updateUserPrompt(
      updateInput({
        revision: { ...updateInput().revision, week: true },
      }),
    );

    expect(prompt).toContain(
      'top-level keys are exactly "week", "diet", and "bodyMetrics"',
    );
    expect(
      systemPrompt(
        buildPlanUpdateMessages(
          updateInput({ revision: { ...updateInput().revision, week: true } }),
        ),
      ),
    ).not.toContain(SEASON_CONTRACT);
    expect(prompt).toContain("- Keep the stored season and block unchanged.");
  });

  it("leaves the next period out of a block-in-place revision", () => {
    const revision = {
      ...updateInput().revision,
      block: true,
      week: true,
      day: true,
      progress: true,
    };
    const prompt = updateUserPrompt(
      updateInput({
        revision,
        reviseBlock: true,
        blockStartDate: "2026-10-21",
      }),
    );

    expect(prompt).toContain(
      'top-level keys are exactly "season", "block", "week", "today", "diet", and "bodyMetrics"',
    );
    expect(prompt).not.toContain('"nextWeek"');
    expect(prompt).not.toContain('"nextBlock"');
  });

  it("asks a progress-only revision for every level that carries a target", () => {
    const revision = { ...updateInput().revision, progress: true };
    const prompt = updateUserPrompt(updateInput({ revision }));

    expect(prompt).toContain(
      'top-level keys are exactly "season", "block", "week", "nextWeek", "nextBlock", "diet", and "bodyMetrics"',
    );
    expect(prompt).toContain(
      "- Refresh the diet progress target on every level you return",
    );
    expect(
      systemPrompt(buildPlanUpdateMessages(updateInput({ revision }))),
    ).not.toContain(DAY_CONTRACT);
  });

  it("keeps the complete contract for a season refresh", () => {
    const prompt = updateUserPrompt(
      updateInput({ revision: { ...fullRevision } }),
    );

    expect(prompt).toContain(
      'top-level keys are exactly "season", "block", "week", "today", "tomorrow", "nextWeek", "nextBlock", "diet", and "bodyMetrics"',
    );
  });

  it("asks for a season refresh in place with the stored block start date", () => {
    const prompt = updateUserPrompt(
      updateInput({
        revision: {
          ...updateInput().revision,
          season: true,
          block: true,
          week: true,
          day: true,
        },
        blockStartDate: "2026-10-21",
      }),
    );

    expect(prompt).toContain("The current block must start on 2026-10-21");
  });

  it("includes survey adjustments in a season refresh", () => {
    const prompt = updateUserPrompt(
      updateInput({
        revision: {
          ...updateInput().revision,
          season: true,
          block: true,
          week: true,
          day: true,
        },
        coachingSurveyAdjustments: [
          {
            question: "How many hours can you train each week?",
            previousQuestion: "How many hours do you train each week?",
            previousAnswer: "About six.",
            answer: "About nine.",
          },
        ],
      }),
    );

    expect(prompt).toContain(
      "Coaching survey adjustments since the plan was generated",
    );
    expect(prompt).toContain("How many hours can you train each week?");
    expect(prompt).toContain("How many hours do you train each week?");
    expect(prompt).toContain("Previous answer: About six.");
    expect(prompt).toContain("New answer: About nine.");
  });

  it("keeps survey adjustments out of updates that do not refresh the season", () => {
    const prompt = updateUserPrompt(
      updateInput({
        coachingSurveyAdjustments: [
          {
            question: "How many hours can you train each week?",
            previousQuestion: null,
            previousAnswer: null,
            answer: "About nine.",
          },
        ],
      }),
    );

    expect(prompt).not.toContain("Coaching survey adjustments");
  });

  it("states the next week and tomorrow dates when they are requested", () => {
    const prompt = updateUserPrompt(
      updateInput({
        today: "2026-10-25",
        todayPlan: { ...todayPlan, date: "2026-10-25" },
        revision: {
          ...updateInput().revision,
          tomorrow: true,
          nextWeek: true,
        },
        nextWeekStartDate: "2026-10-26",
      }),
    );

    expect(prompt).toContain(`${weekDatesRule("2026-10-26", "next week")}.`);
    expect(prompt).toContain("Tomorrow is 2026-10-26.");
    expect(prompt).toContain(
      '- Return tomorrow\'s session in "tomorrow" and place its outline in the current week or the next week.',
    );
  });

  it("includes a completed week review, its comment and the coach reply", () => {
    const prompt = updateUserPrompt(
      updateInput({
        periodReviews: [
          {
            kind: "week",
            title: "Week starting 2026-10-12",
            startDate: "2026-10-12",
            endDate: "2026-10-18",
            summary: "The week was consistent but the long run was hard.",
            comment: "My legs felt heavy after Thursday.",
            reply: "Keep the next long run easy and shorten the intervals.",
            weeklyNote: {
              note: "I can only ride outdoors on Saturday.",
              reply: "Then we will put the long ride on Saturday.",
            },
            updatedAt: "2026-10-19T08:00:00Z",
          },
        ],
        revision: {
          ...updateInput().revision,
          block: true,
          week: true,
          day: true,
        },
        reviseBlock: true,
        blockStartDate: "2026-10-21",
      }),
    );

    expect(prompt).toContain("Completed week and block reviews");
    expect(prompt).toContain(
      "The week was consistent but the long run was hard.",
    );
    expect(prompt).toContain(
      "Athlete comment: My legs felt heavy after Thursday.",
    );
    expect(prompt).toContain(
      "Coach reply: Keep the next long run easy and shorten the intervals.",
    );
    expect(prompt).toContain(
      "Weekly note for the week starting 2026-10-12 (2026-10-12 → 2026-10-18): I can only ride outdoors on Saturday.",
    );
    expect(prompt).toContain(
      "Coach reply to the weekly note: Then we will put the long ride on Saturday.",
    );
    expect(prompt).toContain("keep its start date (2026-10-21)");
  });
});

describe("daily update prompt", () => {
  it("includes the profile, activities, season, block, and week", () => {
    const prompt = dailyUserPrompt({ ...base, season, block, week });

    expect(prompt).toContain("Today's date: 2026-10-21");
    expect(prompt).toContain("Athlete timezone: Europe/Oslo");
    expect(prompt).toContain("Finish a sub-4-hour marathon.");
    expect(prompt).toContain("Morning Run");
    expect(prompt).toContain("Steady aerobic effort.");
    expect(prompt).toContain("Manually recorded activities:");
    expect(prompt).toContain("Manual Swim");
    expect(prompt).toContain("Activity comments:");
    expect(prompt).toContain("Felt strong on the hills.");
    expect(prompt).toContain(
      "Weekly note for the week starting 2026-10-19 (2026-10-19 → 2026-10-25):\nI cannot train on Thursday this week.",
    );
    expect(prompt).toContain(
      "Coach reply to the weekly note:\nUnderstood; Thursday is a rest day.",
    );
    expect(prompt).toContain(WEEKLY_NOTE_SCOPE_RULE);
    expect(prompt).toContain("Goal: Sub-4-hour marathon");
    expect(prompt).toContain("Block: Base");
    expect(prompt).toContain("Week starting 2026-10-19");
    expect(prompt).toContain("Session 3");
    expect(prompt).toContain(
      'top-level keys are exactly "today", "tomorrow", "week", "diet", and "bodyMetrics"',
    );
  });

  it("refreshes diet progress without changing the training", () => {
    const prompt = updateUserPrompt(
      updateInput({
        revision: { ...updateInput().revision, progress: true },
      }),
    );

    expect(prompt).toContain('Change only the "dietProgress" objects');
    expect(systemPrompt(buildPlanUpdateMessages(updateInput()))).toContain(
      'except for "dietProgress"',
    );
  });

  it("includes the stored detailed today plan for a day refresh", () => {
    const prompt = dailyUserPrompt({
      ...base,
      season,
      block,
      week,
      todayPlan: {
        ...makeDay("2026-10-21"),
        title: "Stored intervals",
        rationale: "Build threshold power.",
        alternatives: ["Easy spin"],
        bikeWorkout: {
          ftpWatts: 250,
          intervals: [{ durationSeconds: 600, powerPercent: 90 }],
        },
      },
    });

    expect(prompt).toContain("Today's plan:");
    expect(prompt).toContain("Title: Stored intervals");
    expect(prompt).toContain("Rationale: Build threshold power.");
    expect(prompt).toContain("Alternatives: Easy spin");
    expect(prompt).toContain("Bike workout: power targets at FTP 250 W");
    expect(prompt).toContain(
      "Revise today's session and this week's remaining sessions.",
    );
  });

  it("states the exact week and today dates", () => {
    const prompt = dailyUserPrompt({
      ...base,
      season,
      block,
      week,
    });

    expect(prompt).toContain(
      "The week must start on 2026-10-19 and cover 2026-10-19 through 2026-10-25.",
    );
    expect(prompt).toContain("one session has the date 2026-10-21");
    expect(prompt).toContain('the "today" object must use that same date');
    expect(prompt).toContain(
      "Fully detail the day objects dated 2026-10-21 through 2026-10-22",
    );
    expect(prompt).toContain(
      "Keep every session in the week, including 2026-10-21 through 2026-10-22, as a short outline.",
    );
  });

  it("includes the forecast when one is supplied", () => {
    const prompt = dailyUserPrompt({
      ...base,
      season,
      block,
      week,
      locationName: "Oslo",
      forecast: [
        {
          date: "2026-10-21",
          icon: "rain",
          temperatureMaxC: 9,
          temperatureMinC: 5,
          windMaxMs: 4,
          gustMaxMs: 8,
          precipitationMm: 2,
          sunrise: "07:45",
          sunset: "16:30",
        },
      ],
    });

    expect(prompt).toContain(
      "Combined daily weather and daylight forecast for Oslo",
    );
    expect(prompt).toContain("Rain (rain)");
    expect(prompt).toContain("sunrise 07:45, sunset 16:30");
  });
});

describe("weekly update prompt", () => {
  it("asks for the new week as a set of outlines", () => {
    expect(
      weeklyUserPrompt({
        ...base,
        season,
        block,
        weekStartDate: "2026-10-26",
      }),
    ).toContain(
      "Create all seven days as short outlines; the following daily update will turn each day into a concrete workout when it arrives.",
    );
  });

  it("includes the week start date and the current block", () => {
    const prompt = weeklyUserPrompt({
      ...base,
      season,
      block,
      weekStartDate: "2026-10-26",
    });

    expect(prompt).toContain(
      `Week start date: 2026-10-26. ${weekDatesRangeRule("2026-10-26")}.`,
    );
    expect(prompt).toContain("Goal: Sub-4-hour marathon");
    expect(prompt).toContain("Block: Base");
    expect(prompt).toContain("Aerobic base + strides");
    expect(
      systemPrompt(
        buildWeeklyUpdateMessages({
          ...base,
          season,
          block,
          weekStartDate: "2026-10-26",
        }),
      ),
    ).toContain("Name the block sub-goals the week advances");
    expect(prompt).toContain(
      'top-level keys are exactly "week", "block", and "bodyMetrics"',
    );
  });
});
