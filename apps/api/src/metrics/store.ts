import {
  activitySport,
  type AthleteMetric,
  type AthleteMetricStatement,
  type AthleteThreshold,
  type AthleteThresholdStatement,
  type BodyMetricEstimate,
  type GarminBodyMetricSample,
  type GarminFtpSample,
  type MetricPoint,
  type MetricSource,
  type ThresholdSummary,
} from "@killingit/shared";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNotNull,
  notInArray,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import { db, type DbExecutor } from "../db/index.js";
import {
  athleteMetrics,
  athleteThresholds,
  type NewAthleteMetricRow,
  type NewAthleteThresholdRow,
} from "../db/schema.js";
import {
  deltaReadingDelete,
  FULL_READ_SCOPE,
  readingSourceOf,
  type AthleteReadingWriteScope,
} from "../coaching/readingWriteScope.js";
import type { BodyMetricHistory } from "../llm/profileContext.js";
import {
  buildThresholdTimelines,
  currentThresholdSummaries,
  FTP_THRESHOLD,
  type ThresholdTimeline,
} from "../training/thresholds.js";

/** One dated body-metric value in a batched write. */
type MetricWrite = {
  metric: AthleteMetric;
  date: string;
  value: number;
  /** The reading source that produced the value; null for a non-reading write. */
  readingSource?: string | null;
};

/** One dated threshold value in a batched write. */
type ThresholdWrite = {
  sport: string;
  measure: string;
  label: string;
  unit: string;
  kind: AthleteThresholdStatement["kind"];
  date: string;
  value: number;
  /** The reading source that produced the value; null for a non-reading write. */
  readingSource?: string | null;
};

/**
 * One date's body-composition values as batched writes, skipping a value the
 * sample or statement did not state.
 */
function bodyWrites(
  date: string,
  weightKg: number | null | undefined,
  bodyFatPercent: number | null | undefined,
): MetricWrite[] {
  const writes: MetricWrite[] = [];
  if (weightKg != null) {
    writes.push({ metric: "weight", date, value: weightKg });
  }
  if (bodyFatPercent != null) {
    writes.push({ metric: "body_fat", date, value: bodyFatPercent });
  }
  return writes;
}

/** Loads one body metric's stored points, oldest first. */
export async function loadMetricPoints(
  userId: number,
  metric: AthleteMetric,
): Promise<MetricPoint[]> {
  const rows = await db
    .select()
    .from(athleteMetrics)
    .where(
      and(eq(athleteMetrics.userId, userId), eq(athleteMetrics.metric, metric)),
    )
    .orderBy(asc(athleteMetrics.date));
  return rows.map((row) => ({
    date: row.date,
    value: row.value,
    source: row.source,
  }));
}

/**
 * Loads every stored threshold point, oldest first. The filter is optional so
 * callers can load one sport/measure or the full set.
 */
async function loadThresholdPoints(
  userId: number,
  filter?: { sport?: string; measure?: string },
): Promise<AthleteThreshold[]> {
  const conditions = [eq(athleteThresholds.userId, userId)];
  if (filter?.sport !== undefined) {
    conditions.push(eq(athleteThresholds.sport, filter.sport));
  }
  if (filter?.measure !== undefined) {
    conditions.push(eq(athleteThresholds.measure, filter.measure));
  }
  const rows = await db
    .select()
    .from(athleteThresholds)
    .where(and(...conditions))
    .orderBy(asc(athleteThresholds.date));
  return rows.map(toAthleteThreshold);
}

/**
 * Stores a coach cycling FTP estimate, the legacy power-specific entry point.
 */
export async function recordCoachFtp(input: {
  userId: number;
  date: string;
  watts: number;
}): Promise<void> {
  await recordCoachThresholds(input.userId, [
    { ...FTP_THRESHOLD, date: input.date, value: input.watts },
  ]);
}

/** Stores every FTP estimate the coach returned for a plan. */
export async function recordPlanFtpEstimates(
  userId: number,
  estimates: readonly { date: string; watts: number }[],
): Promise<void> {
  const writes = [...estimates]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((estimate) => ({
      ...FTP_THRESHOLD,
      date: estimate.date,
      value: estimate.watts,
    }));
  await recordCoachThresholds(userId, writes);
}

/**
 * Stores a batch of coach threshold estimates and discards older coach
 * estimates that fall after the earliest estimate of the batch, which is what
 * applying the batch oldest first removes. The delete and the batched insert
 * are one transaction, so a failed write keeps the estimates it was about to
 * replace and no reader sees the series between the two.
 */
async function recordCoachThresholds(
  userId: number,
  writes: readonly ThresholdWrite[],
): Promise<void> {
  if (writes.length === 0) {
    return;
  }
  const earliest = new Map<
    string,
    Pick<AthleteThreshold, "sport" | "measure" | "date">
  >();
  for (const write of writes) {
    const sport = activitySport(write.sport);
    const measure = normalizeMeasure(write.measure);
    const key = `${sport}\u0000${measure}`;
    const current = earliest.get(key);
    if (current === undefined || write.date < current.date) {
      earliest.set(key, { sport, measure, date: write.date });
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(athleteThresholds)
      .where(
        and(
          eq(athleteThresholds.userId, userId),
          eq(athleteThresholds.source, "coach"),
          or(
            ...[...earliest.values()].map((estimate) =>
              and(
                eq(athleteThresholds.sport, estimate.sport),
                eq(athleteThresholds.measure, estimate.measure),
                gt(athleteThresholds.date, estimate.date),
              ),
            ),
          ),
        ),
      );
    await recordThresholdBatch(tx, userId, "coach", writes, {
      keepSources: ["user", "garmin"],
    });
  });
}

/**
 * Stores body-composition samples synced from Garmin. A measurement the athlete
 * entered by hand wins; anything else is replaced by the scale's value.
 */
export async function recordGarminBodyMetrics(
  userId: number,
  samples: readonly GarminBodyMetricSample[],
): Promise<void> {
  const writes = samples.flatMap((sample) =>
    bodyWrites(sample.date, sample.weightKg, sample.bodyFatPercent),
  );
  await recordMetricBatch(db, userId, "garmin", writes, {
    keepSources: ["user"],
  });
}

/**
 * Stores the historic cycling FTP Garmin reports as a cycling power threshold.
 * They are measurements, so they replace coach estimates for the same day and
 * are never deleted by a newer coach estimate.
 */
export async function recordGarminFtp(
  userId: number,
  samples: readonly GarminFtpSample[],
): Promise<void> {
  await recordThresholdBatch(
    db,
    userId,
    "garmin",
    samples.map((sample) => ({
      ...FTP_THRESHOLD,
      date: sample.date,
      value: sample.watts,
    })),
    { keepSources: ["user"] },
  );
}

/**
 * Stores body measurements the athlete entered by hand. They are the athlete's
 * own values, so they replace a Garmin measurement or coach estimate for the
 * same measure and day; a measure the caller omits is left untouched.
 */
export async function recordUserBodyMetrics(
  userId: number,
  input: {
    date: string;
    weightKg?: number | null | undefined;
    bodyFatPercent?: number | null | undefined;
  },
): Promise<void> {
  const writes = bodyWrites(input.date, input.weightKg, input.bodyFatPercent);
  await recordMetricBatch(db, userId, "user", writes);
}

/**
 * Stores the body-composition values the coach found in the athlete's input.
 * The point is dated by the statement it came from, so a weight mentioned in a
 * comment lands on that activity's day. Points after `throughDate` are ignored:
 * a future projection is not a measurement.
 */
export async function recordCoachBodyMetrics(
  userId: number,
  points: readonly BodyMetricEstimate[],
  throughDate?: string,
): Promise<void> {
  const writes = points
    .filter((point) => throughDate === undefined || point.date <= throughDate)
    .flatMap((point) =>
      bodyWrites(point.date, point.weightKg, point.bodyFatPercent),
    );
  await recordMetricBatch(db, userId, "coach", writes, {
    keepSources: ["user", "garmin"],
  });
}

/**
 * Writes a batch of body-metric values in one statement. The conflict branch
 * updates only a day a stronger source (`keepSources`) does not already hold,
 * so the database decides precedence and no read that another writer can
 * invalidate sits before the write. A day the batch names twice keeps its last
 * value, which is the one a sequential write would leave.
 */
async function recordMetricBatch(
  executor: DbExecutor,
  userId: number,
  source: MetricSource,
  writes: readonly MetricWrite[],
  options: { keepSources?: readonly MetricSource[] } = {},
): Promise<void> {
  const keepSources = options.keepSources ?? [];
  const now = new Date();
  const rows = new Map<string, NewAthleteMetricRow>();
  for (const write of writes) {
    rows.set(`${write.metric}\u0000${write.date}`, {
      userId,
      metric: write.metric,
      source,
      readingSource: write.readingSource ?? null,
      date: write.date,
      value: write.value,
      updatedAt: now,
    });
  }
  if (rows.size === 0) {
    return;
  }
  await executor
    .insert(athleteMetrics)
    .values([...rows.values()])
    .onConflictDoUpdate({
      target: [
        athleteMetrics.userId,
        athleteMetrics.metric,
        athleteMetrics.date,
      ],
      set: {
        source,
        readingSource: sql`excluded.reading_source`,
        value: sql`excluded.value`,
        updatedAt: now,
      },
      where: writePrecedence(athleteMetrics.source, keepSources),
    });
}

/**
 * Writes a batch of threshold values in one statement under the same
 * precedence rule as {@link recordMetricBatch}: a sport measure and day a
 * stronger source holds keeps its stored value.
 */
async function recordThresholdBatch(
  executor: DbExecutor,
  userId: number,
  source: MetricSource,
  writes: readonly ThresholdWrite[],
  options: { keepSources?: readonly MetricSource[] } = {},
): Promise<void> {
  const keepSources = options.keepSources ?? [];
  const now = new Date();
  const rows = new Map<string, NewAthleteThresholdRow>();
  for (const write of writes) {
    const sport = activitySport(write.sport);
    const measure = normalizeMeasure(write.measure);
    rows.set(`${sport}\u0000${measure}\u0000${write.date}`, {
      userId,
      sport,
      measure,
      label: write.label,
      unit: write.unit,
      kind: write.kind,
      source,
      readingSource: write.readingSource ?? null,
      date: write.date,
      value: write.value,
      updatedAt: now,
    });
  }
  if (rows.size === 0) {
    return;
  }
  await executor
    .insert(athleteThresholds)
    .values([...rows.values()])
    .onConflictDoUpdate({
      target: [
        athleteThresholds.userId,
        athleteThresholds.sport,
        athleteThresholds.measure,
        athleteThresholds.date,
      ],
      set: {
        label: sql`excluded.label`,
        unit: sql`excluded.unit`,
        kind: sql`excluded.kind`,
        source,
        readingSource: sql`excluded.reading_source`,
        value: sql`excluded.value`,
        updatedAt: now,
      },
      where: writePrecedence(athleteThresholds.source, keepSources),
    });
}

/** The upsert's update guard: a stronger stored source keeps its value. */
function writePrecedence(
  sourceColumn: AnyColumn,
  keepSources: readonly MetricSource[],
): SQL {
  if (keepSources.length === 0) {
    return sql`true`;
  }
  return notInArray(sourceColumn, [...keepSources]);
}

/** Canonical lower-snake key so "FTP" and "ftp" are the same measure. */
function normalizeMeasure(measure: string): string {
  const key = measure
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return key === "" ? "threshold" : key;
}

/**
 * Stores the measurements the coach read from the athlete's own words.
 *
 * A full read replaces the reading-produced values of every measure type it
 * reports, because its answer is authoritative. A delta read deletes only the
 * values its own sources produced, plus any value whose source entry no longer
 * exists, so the rest of the history survives. Garmin measurements and coach
 * estimates are left alone; a hand-entered value on a measure and day the read
 * reports is replaced, as before.
 *
 * The deletes and the inserts share one transaction, so a failed write or a
 * crash cannot leave the athlete's stated values empty, and no reader sees the
 * series between the two. Each table is written with one batched insert; when
 * the read reports the same measure twice for a day the later statement wins,
 * so the batch never names one conflict target twice.
 */
export async function recordAthleteMetricStatements(
  userId: number,
  statements: readonly AthleteMetricStatement[],
  throughDate: string,
  scope: AthleteReadingWriteScope = FULL_READ_SCOPE,
): Promise<void> {
  const current = statements.filter((entry) => entry.date <= throughDate);
  const allowed = new Set(scope.origins);
  const reportedMetrics = new Set<AthleteMetric>();
  if (current.some((entry) => entry.weightKg !== null)) {
    reportedMetrics.add("weight");
  }
  if (current.some((entry) => entry.bodyFatPercent !== null)) {
    reportedMetrics.add("body_fat");
  }
  const reportedThresholds = new Map<
    string,
    Pick<AthleteThreshold, "sport" | "measure">
  >();
  const metricWrites: MetricWrite[] = [];
  const thresholdWrites: ThresholdWrite[] = [];
  for (const statement of current) {
    const readingSource = readingSourceOf(statement.source, allowed);
    metricWrites.push(
      ...bodyWrites(
        statement.date,
        statement.weightKg,
        statement.bodyFatPercent,
      ).map((write) => ({ ...write, readingSource })),
    );
    for (const threshold of statement.thresholds) {
      const sport = activitySport(threshold.sport ?? "other");
      const measure = normalizeMeasure(threshold.measure);
      reportedThresholds.set(`${sport}\u0000${measure}`, { sport, measure });
      thresholdWrites.push({
        sport: threshold.sport ?? "other",
        measure: threshold.measure,
        label: threshold.label,
        unit: threshold.unit,
        kind: threshold.kind,
        date: statement.date,
        value: threshold.value,
        readingSource,
      });
    }
  }

  await db.transaction(async (tx) => {
    if (scope.full) {
      // The full answer is authoritative for the measure types it reports. A
      // hand-entered body value has no reading source, so it survives.
      if (reportedMetrics.size > 0) {
        await tx
          .delete(athleteMetrics)
          .where(
            and(
              eq(athleteMetrics.userId, userId),
              inArray(athleteMetrics.metric, [...reportedMetrics]),
              eq(athleteMetrics.source, "user"),
              isNotNull(athleteMetrics.readingSource),
            ),
          );
      }
      const thresholdConditions = [...reportedThresholds.values()].map(
        (threshold) =>
          and(
            eq(athleteThresholds.sport, threshold.sport),
            eq(athleteThresholds.measure, threshold.measure),
          ),
      );
      if (thresholdConditions.length > 0) {
        await tx
          .delete(athleteThresholds)
          .where(
            and(
              eq(athleteThresholds.userId, userId),
              eq(athleteThresholds.source, "user"),
              or(...thresholdConditions),
            ),
          );
      }
    } else {
      const metricDelete = deltaReadingDelete(
        userId,
        athleteMetrics.userId,
        athleteMetrics.readingSource,
        scope,
      );
      if (metricDelete !== null) {
        await tx.delete(athleteMetrics).where(metricDelete);
      }
      const thresholdDelete = deltaReadingDelete(
        userId,
        athleteThresholds.userId,
        athleteThresholds.readingSource,
        scope,
      );
      if (thresholdDelete !== null) {
        await tx.delete(athleteThresholds).where(thresholdDelete);
      }
    }

    await recordMetricBatch(tx, userId, "user", metricWrites);
    await recordThresholdBatch(tx, userId, "user", thresholdWrites);
  });
}

/** Loads the stored body weight and body-fat series for a prompt. */
export async function loadBodyHistoryForUser(
  userId: number,
): Promise<BodyMetricHistory> {
  const [weight, bodyFat] = await Promise.all([
    loadMetricPoints(userId, "weight"),
    loadMetricPoints(userId, "body_fat"),
  ]);
  return { weight, bodyFat };
}

/** Loads every threshold point and builds one timeline per measure. */
export async function loadThresholdHistoryForUser(
  userId: number,
  throughDate: string,
): Promise<{
  points: AthleteThreshold[];
  timelines: ThresholdTimeline[];
  summaries: ThresholdSummary[];
}> {
  const points = await loadThresholdPoints(userId);
  return {
    points,
    timelines: buildThresholdTimelines(points, throughDate),
    summaries: currentThresholdSummaries(points, throughDate),
  };
}

function toAthleteThreshold(row: {
  sport: string;
  measure: string;
  label: string;
  unit: string;
  kind: AthleteThreshold["kind"];
  source: MetricSource;
  date: string;
  value: number;
}): AthleteThreshold {
  return {
    sport: row.sport,
    measure: row.measure,
    label: row.label,
    unit: row.unit,
    kind: row.kind,
    source: row.source,
    date: row.date,
    value: row.value,
  };
}
