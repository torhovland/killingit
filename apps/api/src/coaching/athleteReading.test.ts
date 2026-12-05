import { describe, expect, it } from "bun:test";
import type { AthleteReadingResult } from "@killingit/shared";
import type { LlmProvider } from "../llm/openrouter.js";
import {
  athleteReadingPending,
  buildAthleteReadingRead,
  syncAthleteReading,
  type AthleteReadingInputs,
} from "./athleteReading.js";
import {
  EMPTY_ATHLETE_READING_STATE,
  type AthleteReadingState,
  type AthleteReadingStore,
} from "./athleteReadingState.js";
import type { AthleteReadingWriteScope } from "./readingWriteScope.js";

const provider = {} as LlmProvider;
const credentials = { apiKey: "key", model: "test/model" };

function inputs(overrides: Partial<AthleteReadingInputs> = {}) {
  return {
    answers: [
      {
        prompt: "What are you training for?",
        answer: "The Oslo Marathon.",
        skipped: false,
        answeredAt: new Date("2026-11-01T09:00:00Z"),
      },
    ],
    activityComments: [
      {
        activityId: "1",
        comment: "Weighed 88.4 kg.",
        updatedAt: "2026-10-30T09:00:00Z",
      },
    ],
    manualActivities: [
      {
        id: 1,
        startDate: "2026-10-29",
        details: "Easy hike.",
        updatedAt: "2026-10-29T09:00:00Z",
      },
    ],
    weeklyNotes: [
      {
        weekStartDate: "2026-10-27",
        note: "Training camp from 2 to 5 November.",
        updatedAt: new Date("2026-10-27T09:00:00Z"),
      },
    ],
    periodReviews: [
      {
        kind: "week" as const,
        title: "Week 1",
        startDate: "2026-10-20",
        endDate: "2026-10-26",
        summary: "A solid week.",
        comment: "Felt strong.",
        reply: null,
        weeklyNote: null,
        updatedAt: "2026-10-27T09:00:00Z",
      },
    ],
    coachQuestionAnswers: [
      {
        id: 7,
        question: "Which sport is that threshold for?",
        answer: "Cycling.",
        answeredAt: new Date("2026-11-02T09:00:00Z"),
      },
    ],
    ...overrides,
  };
}

/** A reading store that keeps its state in memory for a test. */
function memoryStore(
  initial: AthleteReadingState = EMPTY_ATHLETE_READING_STATE,
) {
  const state = { ...initial };
  const recorded: { watermark: Date | null; fullRead: boolean }[] = [];
  const store: AthleteReadingStore = {
    load: () => Promise.resolve(state),
    record: (_userId, input) => {
      recorded.push(input);
      state.watermark = input.watermark;
      if (input.fullRead) {
        state.lastFullReadAt = new Date();
      }
      return Promise.resolve();
    },
  };
  return { store, state, recorded };
}

describe("buildAthleteReadingRead", () => {
  it("sends every entry and its source on a full read", () => {
    const read = buildAthleteReadingRead(inputs(), "2026-11-04", null);

    expect(read.full).toBe(true);
    expect(read.source.profileSavedAt).toBe("2026-11-01");
    expect(read.source.today).toBe("2026-11-04");
    expect(read.source.entries[0]?.date).toBe("2026-11-02");
    expect(read.source.entries.map((entry) => entry.source)).toEqual([
      "coach_question:7",
      "activity_comment:1",
      "manual_activity:1",
      "weekly_note:2026-10-27",
      "period_review:week:2026-10-20",
    ]);
    expect(read.origins).toContain("profile");
    expect(read.knownSources).toContain("coach_question:7");
    // The newest athlete text is the coach answer, not the older comment.
    expect(read.watermark.toISOString()).toBe("2026-11-02T09:00:00.000Z");
  });

  it("sends only the entries newer than the watermark", () => {
    const read = buildAthleteReadingRead(
      inputs(),
      "2026-11-04",
      new Date("2026-10-30T12:00:00Z"),
    );

    expect(read.full).toBe(false);
    expect(read.source.entries.map((entry) => entry.source)).toEqual([
      "coach_question:7",
    ]);
    // The profile is small and always re-derived.
    expect(read.source.profile).toHaveLength(1);
    // The old sources still exist, so their stored values are left alone.
    expect(read.knownSources).toContain("activity_comment:1");
    expect(read.origins).not.toContain("activity_comment:1");
    expect(read.watermark.toISOString()).toBe("2026-11-02T09:00:00.000Z");
  });

  it("keeps the watermark when a delta has no newer timed entry", () => {
    const watermark = new Date("2026-11-02T09:00:00Z");
    const read = buildAthleteReadingRead(inputs(), "2026-11-04", watermark);

    expect(read.source.entries).toEqual([]);
    expect(read.watermark).toEqual(watermark);
  });

  it("drops statements dated after today", () => {
    const read = buildAthleteReadingRead(
      inputs({
        activityComments: [
          {
            activityId: "1",
            comment: "A future note.",
            updatedAt: "2026-12-01T09:00:00Z",
          },
        ],
      }),
      "2026-11-04",
      null,
    );

    expect(
      read.source.entries.some((entry) => entry.text === "A future note."),
    ).toBe(false);
    // The source is still replaced, so a value it produced earlier cannot linger.
    expect(read.origins).toContain("activity_comment:1");
    // The watermark stays below the future entry, so a later read still sends it.
    expect(read.watermark.toISOString()).toBe("2026-11-02T09:00:00.000Z");
  });
});

describe("athleteReadingPending", () => {
  it("is true before the first read", () => {
    expect(athleteReadingPending(inputs(), null, "2026-11-04")).toBe(true);
  });

  it("is false when the watermark is newer than every entry", () => {
    expect(
      athleteReadingPending(
        inputs(),
        new Date("2026-11-03T00:00:00Z"),
        "2026-11-04",
      ),
    ).toBe(false);
  });

  it("is true when a profile answer or an entry is newer", () => {
    expect(
      athleteReadingPending(
        inputs(),
        new Date("2026-11-02T08:00:00Z"),
        "2026-11-04",
      ),
    ).toBe(true);
    expect(
      athleteReadingPending(
        inputs({
          coachQuestionAnswers: [],
        }),
        new Date("2026-11-02T08:00:00Z"),
        "2026-11-04",
      ),
    ).toBe(false);
  });

  it("is not pending for an entry dated after today", () => {
    const future = inputs({
      activityComments: [
        {
          activityId: "1",
          comment: "A future note.",
          updatedAt: "2026-12-01T09:00:00Z",
        },
      ],
    });

    expect(
      athleteReadingPending(
        future,
        new Date("2026-11-02T09:00:00Z"),
        "2026-11-04",
      ),
    ).toBe(false);
    expect(
      athleteReadingPending(
        future,
        new Date("2026-11-02T09:00:00Z"),
        "2026-12-02",
      ),
    ).toBe(true);
  });
});

describe("syncAthleteReading", () => {
  const result: AthleteReadingResult = {
    statements: [
      {
        date: "2026-10-30",
        weightKg: 88.4,
        bodyFatPercent: null,
        thresholds: [],
        source: "activity_comment:1",
      },
      {
        date: "2026-11-01",
        weightKg: null,
        bodyFatPercent: null,
        thresholds: [
          {
            sport: null,
            measure: "ftp",
            label: "FTP",
            unit: "W",
            kind: "power",
            value: 250,
          },
        ],
        source: "profile",
      },
      {
        date: "2026-12-01",
        weightKg: 80,
        bodyFatPercent: null,
        thresholds: [],
        source: "profile",
      },
    ],
    events: [
      {
        startDate: "2027-03-14",
        endDate: null,
        title: "Oslo Marathon",
        kind: "race",
        source: "weekly_note:2026-10-27",
      },
      {
        startDate: "2026-10-01",
        endDate: null,
        title: "Past race",
        kind: "race",
        source: "weekly_note:2026-10-27",
      },
    ],
    coachQuestion: "How did the marathon go?",
    modelsRemarks: null,
  };

  it("stores the statements and events under the read scope", async () => {
    const savedMetrics: {
      userId: number;
      statements: readonly unknown[];
      today: string;
      scope: AthleteReadingWriteScope | undefined;
    }[] = [];
    const savedEvents: {
      userId: number;
      events: readonly unknown[];
      scope: AthleteReadingWriteScope | undefined;
    }[] = [];
    const questions: unknown[] = [];
    const reading = memoryStore();

    const value = await syncAthleteReading({
      userId: 42,
      today: "2026-11-04",
      read: buildAthleteReadingRead(inputs(), "2026-11-04", null),
      provider,
      credentials,
      dependencies: {
        extract: () => Promise.resolve(result),
        saveMetrics: (userId, statements, today, scope) => {
          savedMetrics.push({ userId, statements, today, scope });
          return Promise.resolve();
        },
        saveEvents: (userId, events, scope) => {
          savedEvents.push({ userId, events, scope });
          return Promise.resolve();
        },
        saveQuestions: (input) => {
          questions.push(input);
          return Promise.resolve();
        },
        readingState: reading.store,
      },
    });

    expect(value).toEqual(result);
    expect(savedMetrics).toHaveLength(1);
    const metricWrite = savedMetrics[0];
    expect(metricWrite?.userId).toBe(42);
    expect(metricWrite?.today).toBe("2026-11-04");
    expect(metricWrite?.statements).toEqual([
      {
        date: "2026-10-30",
        weightKg: 88.4,
        bodyFatPercent: null,
        thresholds: [],
        source: "activity_comment:1",
      },
      {
        date: "2026-11-01",
        weightKg: null,
        bodyFatPercent: null,
        thresholds: [],
        source: "profile",
      },
    ]);
    expect(metricWrite?.scope?.full).toBe(true);
    expect(metricWrite?.scope?.origins).toContain("activity_comment:1");
    expect(savedEvents).toHaveLength(1);
    expect(savedEvents[0]?.events).toEqual([
      {
        startDate: "2027-03-14",
        endDate: null,
        title: "Oslo Marathon",
        kind: "race",
        source: "weekly_note:2026-10-27",
      },
    ]);
    expect(savedEvents[0]?.scope?.full).toBe(true);
    expect(questions).toHaveLength(2);
    expect(reading.recorded).toHaveLength(1);
    expect(reading.recorded[0]?.fullRead).toBe(true);
  });

  it("keeps everything and the watermark when the reading fails", async () => {
    const savedMetrics: unknown[] = [];
    const savedEvents: unknown[] = [];
    const reading = memoryStore();

    const value = await syncAthleteReading({
      userId: 42,
      today: "2026-11-04",
      read: buildAthleteReadingRead(inputs(), "2026-11-04", null),
      provider,
      credentials,
      dependencies: {
        extract: () => Promise.reject(new Error("model unavailable")),
        saveMetrics: (userId, statements) => {
          savedMetrics.push({ userId, statements });
          return Promise.resolve();
        },
        saveEvents: (userId, events) => {
          savedEvents.push({ userId, events });
          return Promise.resolve();
        },
        readingState: reading.store,
      },
    });

    expect(value).toBeNull();
    expect(savedMetrics).toHaveLength(0);
    expect(savedEvents).toHaveLength(0);
    expect(reading.recorded).toHaveLength(0);
  });

  it("does not advance the watermark when a measurement write fails", async () => {
    const reading = memoryStore();

    const value = await syncAthleteReading({
      userId: 42,
      today: "2026-11-04",
      read: buildAthleteReadingRead(inputs(), "2026-11-04", null),
      provider,
      credentials,
      dependencies: {
        extract: () => Promise.resolve({ ...result, coachQuestion: null }),
        saveMetrics: () => Promise.reject(new Error("database down")),
        saveEvents: () => Promise.resolve(),
        saveQuestions: () => Promise.resolve(),
        readingState: reading.store,
      },
    });

    expect(value).not.toBeNull();
    expect(reading.recorded).toHaveLength(0);
  });
});
