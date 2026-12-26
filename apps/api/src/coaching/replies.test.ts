import { describe, expect, it } from "bun:test";
import type { LlmCompletionRequest, LlmProvider } from "../llm/openrouter.js";
import type { PlanContextInput } from "../llm/planContext.js";
import type { QuestionAnswerStore } from "../questions/answers.js";
import { GenerationSupersededError } from "../plans/generation.js";
import type { PlanStore, StoredPlan } from "../plans/store.js";
import { makePlan } from "../testFixtures/plan.js";
import {
  answerCoachingQuestion,
  replyToCoachQuestion,
  replyToCoachingInput,
  replyToUnansweredActivityComments,
  type CoachReplyDependencies,
} from "./replies.js";

function storedPlan(): StoredPlan {
  return {
    plan: makePlan(),
    answersUpdatedAt: new Date("2026-10-20T10:00:00Z"),
    coachingInputsUpdatedAt: null,
    activitiesUpdatedAt: null,
    generatedAt: new Date("2026-10-20T10:00:00Z"),
  };
}

const answers: QuestionAnswerStore = {
  listForUser: () =>
    Promise.resolve([
      {
        id: 1,
        versionId: 1,
        prompt: "Goal?",
        required: true,
        version: 1,
        versionCount: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
        answer: "Marathon",
        skipped: false,
        answeredAt: new Date("2026-10-20T10:00:00Z"),
        previous: null,
      },
    ]),
  saveAnswers: () => Promise.resolve(true),
};

const context: PlanContextInput = {
  today: "2026-10-21",
  athleteAnswers: [{ prompt: "Goal?", answer: "Marathon", skipped: false }],
  recentActivities: [
    {
      summary: {
        id: 1,
        name: "Morning Run",
        type: "running",
        startDate: "2026-10-20T06:30:00Z",
        distance: 10200,
        movingTime: 2700,
        elapsedTime: 2800,
        totalElevationGain: 120,
      },
      analysis: "Steady aerobic effort.",
    },
  ],
};

class FakeProvider implements LlmProvider {
  readonly id = "fake";
  requests: LlmCompletionRequest[] = [];

  constructor(private readonly reply: string | Error = "Keep Thursday easy.") {}

  listModels(): Promise<never[]> {
    return Promise.resolve([]);
  }

  validateKey(): Promise<void> {
    return Promise.resolve();
  }

  complete(request: LlmCompletionRequest): Promise<string> {
    this.requests.push(request);
    return this.reply instanceof Error
      ? Promise.reject(this.reply)
      : Promise.resolve(this.reply);
  }
}

function llm(provider: FakeProvider, userIds?: number[]) {
  return (userId: number) => {
    userIds?.push(userId);
    return Promise.resolve({
      provider,
      apiKey: "test-key",
      seasonModel: "test-model",
      dailyModel: "test-model",
    });
  };
}

function planStore(plan: StoredPlan | null): PlanStore {
  return {
    load: () => Promise.resolve(plan),
    save: () => Promise.reject(new Error("not used")),
  };
}

function deps(
  provider: FakeProvider,
  overrides: Partial<CoachReplyDependencies> = {},
): CoachReplyDependencies {
  return {
    plans: planStore(storedPlan()),
    answers,
    loadLlm: llm(provider),
    loadContext: () => Promise.resolve(context),
    ...overrides,
  };
}

describe("replyToCoachingInput", () => {
  it("generates and stores a reply for an activity comment", async () => {
    const provider = new FakeProvider("Good work; I will keep Thursday easy.");
    const llmUserIds: number[] = [];
    const saved: {
      value: {
        userId: number;
        kind: string;
        target: string;
        reply: string;
        model: string;
        planChangeNeeded: boolean;
        planChangeScope: string;
        sources?: readonly string[] | undefined;
      } | null;
    } = { value: null };

    const result = await replyToCoachingInput(
      deps(provider, {
        loadLlm: llm(provider, llmUserIds),
        saveReply: (input) => {
          saved.value = input;
          return Promise.resolve({
            kind: input.kind,
            target: input.target,
            text: input.reply,
            model: input.model,
            generatedAt: new Date("2026-10-21T12:00:00Z"),
            planChangeNeeded: input.planChangeNeeded,
            planChangeScope: input.planChangeScope,
          });
        },
      }),
      {
        userId: 42,
        today: "2026-10-21",
        request: {
          kind: "activity_comment",
          activityId: "123",
          activityDate: "2026-10-19",
          comment: "Felt strong on the hills.",
        },
      },
    );

    expect(saved.value).toEqual({
      userId: 42,
      kind: "activity_comment",
      target: "123",
      reply: "Good work; I will keep Thursday easy.",
      model: "test-model",
      // The fake provider returns plain text, so the flag fails open.
      planChangeNeeded: true,
      planChangeScope: "season",
      sources: ["athlete_text", "garmin"],
    });
    expect(result?.text).toBe("Good work; I will keep Thursday easy.");
    expect(llmUserIds).toEqual([42]);
    expect(provider.requests[0]?.messages[1]?.content).toContain(
      "Felt strong on the hills.",
    );
  });

  it("stores the coach's judgement that the input needs no plan change", async () => {
    const provider = new FakeProvider(
      JSON.stringify({
        reply: "Nice work; the plan stays as it is.",
        planChangeNeeded: false,
      }),
    );
    const saved: { planChangeNeeded: boolean | null } = {
      planChangeNeeded: null,
    };

    const result = await replyToCoachingInput(
      deps(provider, {
        saveReply: (input) => {
          saved.planChangeNeeded = input.planChangeNeeded;
          return Promise.resolve({
            kind: input.kind,
            target: input.target,
            text: input.reply,
            model: input.model,
            generatedAt: new Date(),
            planChangeNeeded: input.planChangeNeeded,
            planChangeScope: input.planChangeScope,
          });
        },
      }),
      {
        userId: 42,
        today: "2026-10-21",
        request: {
          kind: "activity_comment",
          activityId: "123",
          activityDate: "2026-10-19",
          comment: "Felt strong on the hills.",
        },
      },
    );

    expect(saved.planChangeNeeded).toBe(false);
    expect(result?.planChangeNeeded).toBe(false);
    expect(result).toMatchObject({ planChangeScope: "none" });
    expect(result?.text).toBe("Nice work; the plan stays as it is.");
  });

  it("stores the level the coach judged for a plan change", async () => {
    const provider = new FakeProvider(
      JSON.stringify({
        reply: "A race six weeks out changes the rest of the season.",
        planChangeScope: "season",
      }),
    );
    const saved: { value: unknown } = { value: null };

    const result = await replyToCoachingInput(
      deps(provider, {
        saveReply: (input) => {
          saved.value = input;
          return Promise.resolve({
            kind: input.kind,
            target: input.target,
            text: input.reply,
            model: input.model,
            generatedAt: new Date(),
            planChangeNeeded: input.planChangeNeeded,
            planChangeScope: input.planChangeScope,
          });
        },
      }),
      {
        userId: 42,
        today: "2026-10-21",
        request: {
          kind: "activity_comment",
          activityId: "123",
          activityDate: "2026-10-19",
          comment: "I signed up for a race in six weeks.",
        },
      },
    );

    expect(saved.value).toMatchObject({ planChangeScope: "season" });
    expect(result).toMatchObject({ planChangeScope: "season" });
  });

  it("fails a reply without a scope open to the season", async () => {
    const provider = new FakeProvider(
      JSON.stringify({
        reply: "Good work; I will adjust the plan.",
        planChangeNeeded: true,
      }),
    );

    const result = await replyToCoachingInput(
      deps(provider, {
        saveReply: (input) =>
          Promise.resolve({
            kind: input.kind,
            target: input.target,
            text: input.reply,
            model: input.model,
            generatedAt: new Date(),
            planChangeNeeded: input.planChangeNeeded,
            planChangeScope: input.planChangeScope,
          }),
      }),
      {
        userId: 42,
        today: "2026-10-21",
        request: {
          kind: "activity_comment",
          activityId: "123",
          activityDate: "2026-10-19",
          comment: "Felt strong.",
        },
      },
    );

    expect(result).toMatchObject({ planChangeScope: "season" });
  });

  it("keeps the reply when the scope is malformed and fails open", async () => {
    const provider = new FakeProvider(
      JSON.stringify({
        reply: "Nice work; keep it steady.",
        planChangeScope: "month",
      }),
    );

    const result = await replyToCoachingInput(
      deps(provider, {
        saveReply: (input) =>
          Promise.resolve({
            kind: input.kind,
            target: input.target,
            text: input.reply,
            model: input.model,
            generatedAt: new Date(),
            planChangeNeeded: input.planChangeNeeded,
            planChangeScope: input.planChangeScope,
          }),
      }),
      {
        userId: 42,
        today: "2026-10-21",
        request: {
          kind: "activity_comment",
          activityId: "123",
          activityDate: "2026-10-19",
          comment: "Felt strong.",
        },
      },
    );

    expect(result?.text).toBe("Nice work; keep it steady.");
    expect(result).toMatchObject({
      planChangeNeeded: true,
      planChangeScope: "season",
    });
  });

  it("keeps the reply when the flag is malformed and fails open", async () => {
    const provider = new FakeProvider(
      JSON.stringify({
        reply: "Nice work; keep it steady.",
        planChangeNeeded: "maybe",
      }),
    );

    const result = await replyToCoachingInput(
      deps(provider, {
        saveReply: (input) =>
          Promise.resolve({
            kind: input.kind,
            target: input.target,
            text: input.reply,
            model: input.model,
            generatedAt: new Date(),
            planChangeNeeded: input.planChangeNeeded,
            planChangeScope: input.planChangeScope,
          }),
      }),
      {
        userId: 42,
        today: "2026-10-21",
        request: {
          kind: "activity_comment",
          activityId: "123",
          activityDate: "2026-10-19",
          comment: "Felt strong.",
        },
      },
    );

    expect(result?.text).toBe("Nice work; keep it steady.");
    expect(result?.planChangeNeeded).toBe(true);
  });

  it("shows the athlete's recent training in the reply prompt", async () => {
    const provider = new FakeProvider();

    await replyToCoachingInput(deps(provider), {
      userId: 42,
      today: "2026-10-21",
      request: {
        kind: "weekly_note",
        weekStartDate: "2026-10-19",
        note: "No Thursday training.",
      },
    });

    const prompt = provider.requests[0]?.messages[1]?.content ?? "";
    expect(prompt).toContain("Recent activities (most recent first).");
    expect(prompt).toContain("Morning Run");
    expect(prompt).toContain("Coach analysis: Steady aerobic effort.");
  });

  it("dates the athlete profile from the newest answer", async () => {
    const provider = new FakeProvider();
    const seen: PlanContextInput[] = [];

    await replyToCoachingInput(
      deps(provider, {
        loadContext: (input) => {
          const built: PlanContextInput = {
            ...context,
            today: input.today,
            athleteAnswers: input.athleteAnswers,
          };
          seen.push(built);
          return Promise.resolve(built);
        },
      }),
      {
        userId: 42,
        today: "2026-10-21",
        request: {
          kind: "weekly_note",
          weekStartDate: "2026-10-19",
          note: "No Thursday training.",
        },
      },
    );

    expect(seen[0]?.today).toBe("2026-10-21");
    expect(seen[0]?.athleteAnswers[0]?.answeredAt).toEqual(
      new Date("2026-10-20T10:00:00Z"),
    );
    expect(provider.requests[0]?.messages[1]?.content).toContain(
      "Athlete profile (answers last saved 2026-10-20)",
    );
  });

  it("targets the manual activity id and the week start date", async () => {
    const targets: string[] = [];
    const provider = new FakeProvider();
    const store = deps(provider, {
      saveReply: (input) => {
        targets.push(input.target);
        return Promise.resolve({
          kind: input.kind,
          target: input.target,
          text: input.reply,
          model: input.model,
          generatedAt: new Date(),
          planChangeNeeded: input.planChangeNeeded,
          planChangeScope: input.planChangeScope,
        });
      },
    });

    await replyToCoachingInput(store, {
      userId: 42,
      today: "2026-10-21",
      request: {
        kind: "manual_activity",
        manualActivityId: 7,
        startDate: "2026-10-21",
        details: "Pool swim",
      },
    });
    await replyToCoachingInput(store, {
      userId: 42,
      today: "2026-10-21",
      request: {
        kind: "weekly_note",
        weekStartDate: "2026-10-19",
        note: "No Thursday training.",
      },
    });

    expect(targets).toEqual(["7", "2026-10-19"]);
  });

  it("does not call the model without a stored plan", async () => {
    const provider = new FakeProvider();

    const result = await replyToCoachingInput(
      deps(provider, { plans: planStore(null) }),
      {
        userId: 42,
        today: "2026-10-21",
        request: {
          kind: "weekly_note",
          weekStartDate: "2026-10-19",
          note: "x",
        },
      },
    );

    expect(result).toBeNull();
    expect(provider.requests).toHaveLength(0);
  });

  it("returns null when the model call fails", async () => {
    const result = await replyToCoachingInput(
      deps(new FakeProvider(new Error("provider down"))),
      {
        userId: 42,
        today: "2026-10-21",
        request: {
          kind: "weekly_note",
          weekStartDate: "2026-10-19",
          note: "x",
        },
      },
    );

    expect(result).toBeNull();
  });

  it("does not call the model when the reply context cannot be loaded", async () => {
    const provider = new FakeProvider();

    const result = await replyToCoachingInput(
      deps(provider, {
        loadContext: () => Promise.reject(new Error("database down")),
      }),
      {
        userId: 42,
        today: "2026-10-21",
        request: {
          kind: "weekly_note",
          weekStartDate: "2026-10-19",
          note: "x",
        },
      },
    );

    expect(result).toBeNull();
    expect(provider.requests).toHaveLength(0);
  });
});

describe("replyToUnansweredActivityComments", () => {
  it("answers every unanswered comment in one completion", async () => {
    const provider = new FakeProvider(
      JSON.stringify({
        replies: [
          { id: "1", reply: "Good hills session." },
          { id: "2", reply: "Keep the next run easy." },
        ],
      }),
    );
    const saved: { target: string; reply: string }[] = [];

    const result = await replyToUnansweredActivityComments(
      deps(provider, {
        loadUnansweredComments: () =>
          Promise.resolve([
            {
              activityId: "1",
              comment: "Felt strong on the hills.",
            },
            {
              activityId: "2",
              comment: "Legs were heavy afterwards.",
            },
          ]),
        saveReply: (input) => {
          saved.push({ target: input.target, reply: input.reply });
          return Promise.resolve({
            kind: input.kind,
            target: input.target,
            text: input.reply,
            model: input.model,
            generatedAt: new Date(),
            planChangeNeeded: input.planChangeNeeded,
            planChangeScope: input.planChangeScope,
          });
        },
      }),
      { userId: 42, today: "2026-10-21" },
    );

    expect(result.replies).toHaveLength(2);
    expect(saved).toEqual([
      { target: "1", reply: "Good hills session." },
      { target: "2", reply: "Keep the next run easy." },
    ]);
    expect(provider.requests).toHaveLength(1);
    const prompt = provider.requests[0]?.messages[1]?.content ?? "";
    expect(prompt).toContain("Felt strong on the hills.");
    expect(prompt).toContain("Legs were heavy afterwards.");
    expect(provider.requests[0]?.metadata?.batchSize).toBe(2);
  });

  it("stores the coach's no-change judgement for every reply", async () => {
    const provider = new FakeProvider(
      JSON.stringify({
        replies: [
          { id: "1", reply: "Nice session.", planChangeNeeded: false },
          { id: "2", reply: "Good recovery.", planChangeNeeded: false },
        ],
      }),
    );

    const result = await replyToUnansweredActivityComments(
      deps(provider, {
        loadUnansweredComments: () =>
          Promise.resolve([
            { activityId: "1", comment: "Felt good." },
            { activityId: "2", comment: "Easy spin." },
          ]),
        saveReply: (input) =>
          Promise.resolve({
            kind: input.kind,
            target: input.target,
            text: input.reply,
            model: input.model,
            generatedAt: new Date(),
            planChangeNeeded: input.planChangeNeeded,
            planChangeScope: input.planChangeScope,
          }),
      }),
      { userId: 42, today: "2026-10-21" },
    );

    expect(result.replies.map((reply) => reply.planChangeNeeded)).toEqual([
      false,
      false,
    ]);
  });

  it("stores each batched reply's plan change scope", async () => {
    const provider = new FakeProvider(
      JSON.stringify({
        replies: [
          {
            id: "1",
            reply: "A race six weeks out changes the rest of the season.",
            planChangeScope: "season",
          },
          {
            id: "2",
            reply: "Travel next weekend; I will move the long ride.",
            planChangeScope: "week",
          },
        ],
      }),
    );

    const result = await replyToUnansweredActivityComments(
      deps(provider, {
        loadUnansweredComments: () =>
          Promise.resolve([
            { activityId: "1", comment: "Race in six weeks." },
            { activityId: "2", comment: "Away next weekend." },
          ]),
        saveReply: (input) =>
          Promise.resolve({
            kind: input.kind,
            target: input.target,
            text: input.reply,
            model: input.model,
            generatedAt: new Date(),
            planChangeNeeded: input.planChangeNeeded,
            planChangeScope: input.planChangeScope,
          }),
      }),
      { userId: 42, today: "2026-10-21" },
    );

    expect(result.replies).toMatchObject([
      { planChangeScope: "season" },
      { planChangeScope: "week" },
    ]);
  });

  it("collects the reading signal and the activities to re-read", async () => {
    const provider = new FakeProvider(
      JSON.stringify({
        replies: [
          {
            id: "1",
            reply: "That explains the power.",
            athleteReadingNeeded: false,
            analysisRegenerationNeeded: true,
          },
          {
            id: "2",
            reply: "I weighed 82 kg this morning.",
            athleteReadingNeeded: true,
            analysisRegenerationNeeded: false,
          },
        ],
      }),
    );

    const result = await replyToUnansweredActivityComments(
      deps(provider, {
        loadUnansweredComments: () =>
          Promise.resolve([
            { activityId: "1", comment: "The power meter was wrong." },
            { activityId: "2", comment: "Weighed 82 kg." },
          ]),
        saveReply: (input) =>
          Promise.resolve({
            kind: input.kind,
            target: input.target,
            text: input.reply,
            model: input.model,
            generatedAt: new Date(),
            planChangeNeeded: input.planChangeNeeded,
            planChangeScope: input.planChangeScope,
          }),
      }),
      { userId: 42, today: "2026-10-21" },
    );

    expect(result.athleteReadingNeeded).toBe(true);
    expect(result.reanalyzeActivityIds).toEqual(["1"]);
  });

  it("skips the reading only when every reply says it is not needed", async () => {
    const provider = new FakeProvider(
      JSON.stringify({
        replies: [
          {
            id: "1",
            reply: "The plan stands.",
            athleteReadingNeeded: false,
          },
        ],
      }),
    );

    const result = await replyToUnansweredActivityComments(
      deps(provider, {
        loadUnansweredComments: () =>
          Promise.resolve([{ activityId: "1", comment: "Felt fine." }]),
        saveReply: (input) =>
          Promise.resolve({
            kind: input.kind,
            target: input.target,
            text: input.reply,
            model: input.model,
            generatedAt: new Date(),
            planChangeNeeded: input.planChangeNeeded,
            planChangeScope: input.planChangeScope,
          }),
      }),
      { userId: 42, today: "2026-10-21" },
    );

    expect(result.athleteReadingNeeded).toBe(false);
    expect(result.reanalyzeActivityIds).toEqual([]);
  });

  it("fails the reading open when a batched reply is missing", async () => {
    const provider = new FakeProvider(
      JSON.stringify({ replies: [{ id: "1", reply: "Good." }] }),
    );

    const result = await replyToUnansweredActivityComments(
      deps(provider, {
        loadUnansweredComments: () =>
          Promise.resolve([
            { activityId: "1", comment: "Felt strong." },
            { activityId: "2", comment: "Weighed 82 kg." },
          ]),
        saveReply: (input) =>
          Promise.resolve({
            kind: input.kind,
            target: input.target,
            text: input.reply,
            model: input.model,
            generatedAt: new Date(),
            planChangeNeeded: input.planChangeNeeded,
            planChangeScope: input.planChangeScope,
          }),
      }),
      { userId: 42, today: "2026-10-21" },
    );

    expect(result.athleteReadingNeeded).toBe(true);
  });

  it("stops without saving when the run is superseded", async () => {
    const controller = new AbortController();
    controller.abort();
    const provider = new FakeProvider(
      JSON.stringify({ replies: [{ id: "1", reply: "Good." }] }),
    );
    let saved = false;

    let failure: unknown;
    try {
      await replyToUnansweredActivityComments(
        deps(provider, {
          loadUnansweredComments: () =>
            Promise.resolve([{ activityId: "1", comment: "Felt strong." }]),
          saveReply: () => {
            saved = true;
            return Promise.reject(new Error("should not save"));
          },
        }),
        { userId: 42, today: "2026-10-21", signal: controller.signal },
      );
    } catch (err) {
      failure = err;
    }

    expect(failure).toBeInstanceOf(GenerationSupersededError);
    expect(saved).toBe(false);
    expect(provider.requests).toHaveLength(0);
  });
});

describe("replyToCoachQuestion", () => {
  it("shows the recent training when replying to an answer", async () => {
    const provider = new FakeProvider();

    const answer = await replyToCoachQuestion(deps(provider), {
      userId: 42,
      today: "2026-10-21",
      question: "Was the power data recorded with a power meter?",
      answer: "Yes, a crank-based meter.",
    });

    expect(answer?.text).toBe("Keep Thursday easy.");
    expect(provider.requests[0]?.messages[1]?.content).toContain(
      "Recent activities (most recent first).",
    );
    expect(provider.requests[0]?.messages[1]?.content).toContain(
      'Athlete answer: "Yes, a crank-based meter."',
    );
  });
});

describe("answerCoachingQuestion", () => {
  it("answers a one-off question with the recent training in the prompt", async () => {
    const provider = new FakeProvider();

    const answer = await answerCoachingQuestion(deps(provider), {
      userId: 42,
      today: "2026-10-21",
      question: "Should I ride today?",
    });

    expect(answer?.text).toBe("Keep Thursday easy.");
    const prompt = provider.requests[0]?.messages[1]?.content ?? "";
    expect(prompt).toContain('Question: "Should I ride today?"');
    expect(prompt).toContain("Recent activities (most recent first).");
  });
});
