import {
  eventEndDate,
  formatThresholdValue,
  type AthleteReadingResult,
  type AthleteThresholdStatement,
} from "@killingit/shared";
import {
  eventKey,
  recordAthleteEventReading,
  type SourcedAthleteEvent,
} from "../events/store.js";
import { extractAthleteReading } from "../llm/athleteReading.js";
import type {
  AthleteReadingEntry,
  AthleteReadingSource,
} from "../llm/athleteReadingPrompt.js";
import type { LlmProvider } from "../llm/openrouter.js";
import type { CompletionCredentials } from "../llm/resilientCompletion.js";
import type {
  ActivityCommentContext,
  ManualActivityContext,
} from "../llm/activityContext.js";
import type { PeriodReviewContext } from "../llm/planContext.js";
import type { AthleteAnswerContext } from "../llm/profileContext.js";
import { recordAthleteMetricStatements } from "../metrics/store.js";
import { saveCoachQuestions } from "../plans/coachQuestions.js";
import type { StoredWeeklyNote } from "../plans/inputs.js";
import {
  dbAthleteReadingStore,
  type AthleteReadingStore,
} from "./athleteReadingState.js";
import type { AthleteReadingWriteScope } from "./readingWriteScope.js";

/** The source id a value stated in the profile is attributed to. */
const PROFILE_SOURCE = "profile";

/** The athlete-authored text the coach reads for measurements and events. */
export interface AthleteReadingInputs {
  answers: readonly AthleteAnswerContext[];
  activityComments: readonly ActivityCommentContext[];
  manualActivities: readonly ManualActivityContext[];
  /** Every stored weekly note, so an earlier week's event is still found. */
  weeklyNotes: readonly StoredWeeklyNote[];
  periodReviews: readonly PeriodReviewContext[];
  /** Answered clarification questions, including a threshold's missing sport. */
  coachQuestionAnswers?: readonly {
    id: number;
    question: string;
    answer: string;
    answeredAt: Date | string | null;
  }[];
  /** Threshold measures already stored, so the coach keeps their names stable. */
  knownThresholds?:
    | readonly {
        sport: string;
        measure: string;
        label: string;
        unit: string;
        kind: string;
      }[]
    | undefined;
}

/** One piece of athlete text with the identity a delta read needs. */
interface ReadingCandidate {
  /** The stable entry id, such as `activity_comment:123`. */
  source: string;
  /** When the entry was authored or last edited, for the watermark. */
  at: Date | null;
  /** The day the text belongs to. */
  date: Date | string | null | undefined;
  label: string;
  text: string | null | undefined;
}

/** What one reading sends and which sources it replaces. */
export interface AthleteReadingRead {
  /** The prompt input. */
  source: AthleteReadingSource;
  /** The entries this read re-read; their previous values are replaced. */
  origins: readonly string[];
  /** Every entry that still exists, so an orphaned value can be swept. */
  knownSources: readonly string[];
  /** True when the whole history is sent. */
  full: boolean;
  /** The watermark a successful read records. */
  watermark: Date;
}

/** The day part of an ISO timestamp or date. */
function dayOf(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const iso = value instanceof Date ? value.toISOString() : value;
  const day = iso.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

/** A timestamp, or null when the value carries no usable date. */
function toDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The newest value in a list, ignoring the missing ones. */
function newest(values: readonly (Date | null)[]): Date | null {
  let latest: Date | null = null;
  for (const value of values) {
    if (value !== null && (latest === null || value > latest)) {
      latest = value;
    }
  }
  return latest;
}

/** The newest answer date, or null when no answer carries one. */
function profileSavedAt(
  answers: readonly AthleteAnswerContext[],
): string | null {
  const days = answers
    .map((answer) => dayOf(answer.answeredAt))
    .filter((day): day is string => day !== null)
    .sort();
  return days.at(-1) ?? null;
}

/** One candidate per stored entry, with its stable source id. */
function candidates(input: AthleteReadingInputs): ReadingCandidate[] {
  const entries: ReadingCandidate[] = [];
  for (const comment of input.activityComments) {
    entries.push({
      source: `activity_comment:${comment.activityId}`,
      at: toDate(comment.updatedAt),
      date: comment.updatedAt,
      label: "activity comment",
      text: comment.comment,
    });
  }
  for (const activity of input.manualActivities) {
    entries.push({
      source: `manual_activity:${activity.id}`,
      at: toDate(activity.updatedAt),
      date: activity.updatedAt ?? activity.startDate,
      label: "manual activity",
      text: activity.details,
    });
  }
  for (const note of input.weeklyNotes) {
    entries.push({
      source: `weekly_note:${note.weekStartDate}`,
      at: toDate(note.updatedAt),
      date: note.weekStartDate,
      label: "weekly note",
      text: note.note,
    });
  }
  for (const review of input.periodReviews) {
    entries.push({
      source: `period_review:${review.kind}:${review.startDate}`,
      at: toDate(review.updatedAt),
      date: review.updatedAt,
      label: `${review.kind} review comment`,
      text: review.comment,
    });
  }
  for (const answer of input.coachQuestionAnswers ?? []) {
    entries.push({
      source: `coach_question:${answer.id}`,
      at: toDate(answer.answeredAt),
      date: answer.answeredAt,
      label: `answer to coach question "${answer.question}"`,
      text: answer.answer,
    });
  }
  return entries;
}

/** True when the entry has no watermark yet or is newer than it. */
function isNewer(candidate: ReadingCandidate, watermark: Date): boolean {
  return candidate.at === null || candidate.at.getTime() > watermark.getTime();
}

/**
 * True when the athlete has written something the reading has not consumed. A
 * profile answer and every stored entry counts; a new day, a forecast change or
 * a new synced activity does not. An entry dated after today is not pending yet,
 * because the reading will not send it until its date arrives.
 */
export function athleteReadingPending(
  input: AthleteReadingInputs,
  watermark: Date | null,
  today: string,
): boolean {
  if (watermark === null) {
    return true;
  }
  return (
    candidates(input).some((candidate) => {
      const day = dayOf(candidate.date);
      return (day === null || day <= today) && isNewer(candidate, watermark);
    }) ||
    input.answers.some((answer) => {
      const at = toDate(answer.answeredAt);
      return at === null || at.getTime() > watermark.getTime();
    })
  );
}

/**
 * Builds the text one reading sends. A null watermark sends everything and
 * replaces every reading-produced value; otherwise only the entries newer than
 * the watermark are sent, while the small profile is always re-derived so an
 * edited answer cannot linger.
 */
export function buildAthleteReadingRead(
  input: AthleteReadingInputs,
  today: string,
  watermark: Date | null | undefined,
): AthleteReadingRead {
  const full = watermark === null || watermark === undefined;
  const all = candidates(input);
  const included =
    watermark === null || watermark === undefined
      ? all
      : all.filter((candidate) => isNewer(candidate, watermark));

  const entries: AthleteReadingEntry[] = [];
  const consumed: ReadingCandidate[] = [];
  for (const candidate of included) {
    const day = dayOf(candidate.date);
    // A future-dated entry is not sent, and the watermark must not move past
    // it, so the next day's reading can still send it.
    if (day !== null && day > today) {
      continue;
    }
    consumed.push(candidate);
    if (day === null) {
      continue;
    }
    if (candidate.text === null || candidate.text === undefined) {
      continue;
    }
    if (candidate.text.trim().length === 0) {
      continue;
    }
    entries.push({
      date: day,
      label: candidate.label,
      text: candidate.text,
      source: candidate.source,
    });
  }
  entries.sort((a, b) => b.date.localeCompare(a.date));

  const newestAt = newest([
    ...consumed.map((candidate) => candidate.at),
    ...input.answers.map((answer) => toDate(answer.answeredAt)),
  ]);
  const watermarkAfter = full
    ? (newestAt ?? new Date(0))
    : (newest([watermark, newestAt]) ?? watermark);

  return {
    source: {
      profile: input.answers,
      profileSavedAt: profileSavedAt(input.answers),
      entries,
      today,
      knownThresholds: input.knownThresholds,
    },
    origins: unique([PROFILE_SOURCE, ...included.map((entry) => entry.source)]),
    knownSources: unique([PROFILE_SOURCE, ...all.map((entry) => entry.source)]),
    full,
    watermark: watermarkAfter,
  };
}

/** The distinct entries of a list, in first-seen order. */
function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/** Injectable seams so a test can read the prompt without calling a model. */
export interface AthleteReadingDependencies {
  extract?: typeof extractAthleteReading;
  saveMetrics?: typeof recordAthleteMetricStatements;
  saveEvents?: typeof recordAthleteEventReading;
  saveQuestions?: typeof saveCoachQuestions;
  readingState?: AthleteReadingStore;
}

/**
 * Reads the measurements, goals and events the athlete states in their own
 * words and stores them. One model call covers both readings, so the athlete's
 * text is sent once.
 *
 * A model failure is fail-open: the existing metric series and events stay
 * usable and the caller carries on, and the watermark does not move so the text
 * is retried. The returned result is null when the reading failed.
 */
export async function syncAthleteReading(input: {
  userId: number;
  today: string;
  read: AthleteReadingRead;
  provider: LlmProvider;
  credentials: CompletionCredentials;
  dependencies?: AthleteReadingDependencies;
}): Promise<AthleteReadingResult | null> {
  const extract = input.dependencies?.extract ?? extractAthleteReading;
  const saveMetrics =
    input.dependencies?.saveMetrics ?? recordAthleteMetricStatements;
  const saveEvents =
    input.dependencies?.saveEvents ?? recordAthleteEventReading;
  const saveQuestions = input.dependencies?.saveQuestions ?? saveCoachQuestions;
  const readingState =
    input.dependencies?.readingState ?? dbAthleteReadingStore;

  let result: AthleteReadingResult;
  try {
    result = await extract(
      input.provider,
      input.credentials,
      input.read.source,
    );
  } catch (err) {
    console.error(
      "[athlete-reading] could not read the athlete's own words:",
      err,
    );
    return null;
  }

  if (result.coachQuestion !== undefined && result.coachQuestion !== null) {
    try {
      await saveQuestions({
        userId: input.userId,
        questions: [result.coachQuestion],
        model: input.credentials.model,
        sourceKind: "athlete_reading",
        sources: ["athlete_text"],
      });
    } catch (err) {
      console.error("[athlete-reading] could not store a coach question:", err);
    }
  }

  const unresolved = result.statements.flatMap((statement) =>
    statement.thresholds
      .filter((threshold) => threshold.sport === null)
      .map((threshold) =>
        thresholdQuestion(
          threshold.label,
          threshold.value,
          threshold.unit,
          threshold.kind,
        ),
      ),
  );
  if (unresolved.length > 0) {
    try {
      await saveQuestions({
        userId: input.userId,
        questions: unresolved,
        model: input.credentials.model,
        sourceKind: "athlete_reading",
      });
    } catch (err) {
      console.error(
        "[athlete-reading] could not ask for a threshold sport:",
        err,
      );
    }
  }

  const scope: AthleteReadingWriteScope = {
    origins: input.read.origins,
    knownSources: input.read.knownSources,
    full: input.read.full,
  };
  const statements = result.statements
    .filter((statement) => statement.date <= input.today)
    .map((statement) => ({
      ...statement,
      thresholds: statement.thresholds.filter(
        (threshold) => threshold.sport !== null,
      ),
    }));

  // A failed measurement or event write leaves the watermark in place, so the
  // text is retried, while the other write's values stay usable.
  let writesFailed = false;
  try {
    await saveMetrics(input.userId, statements, input.today, scope);
  } catch (err) {
    writesFailed = true;
    console.error(
      "[athlete-reading] could not store the athlete's measurements:",
      err,
    );
  }

  try {
    await saveEvents(
      input.userId,
      normalizeEvents(result.events, input.today),
      scope,
    );
  } catch (err) {
    writesFailed = true;
    console.error(
      "[athlete-reading] could not store the athlete's events:",
      err,
    );
  }

  if (!writesFailed) {
    try {
      await readingState.record(input.userId, {
        watermark: input.read.watermark,
        fullRead: input.read.full,
      });
    } catch (err) {
      console.error("[athlete-reading] could not record the watermark:", err);
    }
  }
  return result;
}

/**
 * Asks which sport an otherwise unambiguous threshold belongs to. The value is
 * shown in its athlete-facing unit, so a pace stored in seconds per kilometre
 * reads as `5:46 /km` rather than `346 s/km`.
 */
function thresholdQuestion(
  label: string,
  value: number,
  unit: string,
  kind: AthleteThresholdStatement["kind"],
): string {
  return `You mentioned ${label} ${formatThresholdValue(value, unit, kind)}. Which sport is that threshold for?`;
}

/**
 * Keeps only events that are still relevant, with a sane date range. An event
 * that ended before today is dropped; an event that started earlier but is
 * still running is kept. A malformed end date falls back to a one-day event.
 * The source id is kept so a delta read can replace only its own events.
 */
function normalizeEvents(
  events: readonly SourcedAthleteEvent[],
  today: string,
): SourcedAthleteEvent[] {
  const byKey = new Map<string, SourcedAthleteEvent>();
  for (const event of events) {
    const title = event.title.trim();
    if (title === "") {
      continue;
    }
    const endDate =
      event.endDate !== null && event.endDate >= event.startDate
        ? event.endDate
        : null;
    const normalized: SourcedAthleteEvent = {
      startDate: event.startDate,
      endDate,
      title,
      kind: event.kind,
      source: event.source ?? null,
    };
    if (eventEndDate(normalized) < today) {
      continue;
    }
    byKey.set(eventKey(normalized), normalized);
  }
  return [...byKey.values()].sort((a, b) =>
    a.startDate.localeCompare(b.startDate),
  );
}
