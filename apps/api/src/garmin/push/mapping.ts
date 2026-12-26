import type {
  Activity,
  ActivityLap,
  ActivitySample,
  DailyHealthMetricKey,
  GarminBodyMetricSample,
  GarminDailyResponse,
} from "@killingit/shared";
import {
  activitySchema,
  garminDailyResponseSchema,
  planDateSchema,
} from "@killingit/shared";

type JsonRecord = Record<string, unknown>;

export interface MappedPushData {
  daily?: GarminDailyResponse;
  body?: GarminBodyMetricSample[];
}

/** Converts a finite numeric value (or numeric string) to a number. */
function finiteNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function positiveNumber(value: unknown): number | undefined {
  const number = finiteNumber(value);
  return number !== undefined && number > 0 ? number : undefined;
}

function nonNegativeNumber(value: unknown): number | undefined {
  const number = finiteNumber(value);
  return number !== undefined && number >= 0 ? number : undefined;
}

function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== ""
    ? value.trim()
    : undefined;
}

function epochSecondsToIso(value: unknown): string | undefined {
  const seconds = finiteNumber(value);
  if (seconds === undefined) {
    return undefined;
  }
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function epochSecondsToDate(
  value: unknown,
  offsetSeconds?: unknown,
): string | undefined {
  const seconds = finiteNumber(value);
  if (seconds === undefined) {
    return undefined;
  }
  const offset = finiteNumber(offsetSeconds) ?? 0;
  const date = new Date((seconds + offset) * 1000);
  return Number.isNaN(date.getTime())
    ? undefined
    : date.toISOString().slice(0, 10);
}

function calendarDateOf(item: JsonRecord): string | undefined {
  const date = text(item.calendarDate);
  if (date !== undefined && planDateSchema.safeParse(date).success) {
    return date;
  }
  return epochSecondsToDate(
    item.startTimeInSeconds,
    item.startTimeOffsetInSeconds,
  );
}

function metric(
  metrics: Partial<Record<DailyHealthMetricKey, number>>,
  key: DailyHealthMetricKey,
  value: number | undefined,
  ...[min, max, decimals = 0]: [min: number, max: number, decimals?: number]
): void {
  if (value === undefined || value < min || value > max) {
    return;
  }
  const factor = 10 ** decimals;
  metrics[key] = Math.round(value * factor) / factor;
}

function averageMapValues(
  value: unknown,
  min: number,
  max: number,
): number | undefined {
  const map = asRecord(value);
  if (map === undefined) {
    return undefined;
  }
  const values = Object.values(map)
    .map(finiteNumber)
    .filter(
      (entry): entry is number =>
        entry !== undefined && entry >= min && entry <= max,
    );
  if (values.length === 0) {
    return undefined;
  }
  return values.reduce((sum, entry) => sum + entry, 0) / values.length;
}

function maxMapValue(value: unknown, min: number, max: number) {
  const map = asRecord(value);
  if (map === undefined) {
    return undefined;
  }
  const values = Object.values(map)
    .map(finiteNumber)
    .filter(
      (entry): entry is number =>
        entry !== undefined && entry >= min && entry <= max,
    );
  return values.length === 0 ? undefined : Math.max(...values);
}

function minMapValue(value: unknown, min: number, max: number) {
  const map = asRecord(value);
  if (map === undefined) {
    return undefined;
  }
  const values = Object.values(map)
    .map(finiteNumber)
    .filter(
      (entry): entry is number =>
        entry !== undefined && entry >= min && entry <= max,
    );
  return values.length === 0 ? undefined : Math.min(...values);
}

function response(
  date: string | undefined,
  metrics: Partial<Record<DailyHealthMetricKey, number>>,
): GarminDailyResponse | undefined {
  if (date === undefined || Object.keys(metrics).length === 0) {
    return undefined;
  }
  return garminDailyResponseSchema.parse({ date, metrics });
}

function mapDaily(item: JsonRecord): MappedPushData {
  const metrics: Partial<Record<DailyHealthMetricKey, number>> = {};
  metric(
    metrics,
    "resting_heart_rate",
    finiteNumber(item.restingHeartRateInBeatsPerMinute),
    20,
    250,
  );
  metric(metrics, "steps", finiteNumber(item.steps), 0, 200_000);
  metric(
    metrics,
    "active_calories",
    finiteNumber(item.activeKilocalories),
    0,
    20_000,
  );
  metric(metrics, "stress", finiteNumber(item.averageStressLevel), 0, 100);
  const moderate = nonNegativeNumber(item.moderateIntensityDurationInSeconds);
  const vigorous = nonNegativeNumber(item.vigorousIntensityDurationInSeconds);
  if (moderate !== undefined || vigorous !== undefined) {
    metric(
      metrics,
      "intensity_minutes",
      ((moderate ?? 0) + 2 * (vigorous ?? 0)) / 60,
      0,
      2880,
    );
  }
  const daily = response(calendarDateOf(item), metrics);
  return daily === undefined ? {} : { daily };
}

function mapSleep(item: JsonRecord): MappedPushData {
  const validation = text(item.validation);
  if (validation !== undefined && validation.endsWith("_TENTATIVE")) {
    return {};
  }
  const date = calendarDateOf(item);
  const metrics: Partial<Record<DailyHealthMetricKey, number>> = {};
  const awakeSeconds = nonNegativeNumber(item.awakeDurationInSeconds) ?? 0;
  const totalSeconds =
    nonNegativeNumber(item.durationInSeconds) !== undefined
      ? Math.max(0, (finiteNumber(item.durationInSeconds) ?? 0) - awakeSeconds)
      : undefined;
  const stageSum = [
    nonNegativeNumber(item.deepSleepDurationInSeconds),
    nonNegativeNumber(item.lightSleepDurationInSeconds),
    nonNegativeNumber(item.remSleepInSeconds),
  ].filter((value): value is number => value !== undefined);
  const sleepSeconds =
    totalSeconds ??
    (stageSum.length > 0 ? stageSum.reduce((a, b) => a + b, 0) : undefined);
  metric(
    metrics,
    "sleep_duration",
    sleepSeconds === undefined ? undefined : sleepSeconds / 60,
    1,
    1440,
  );
  metric(
    metrics,
    "deep_sleep",
    secondsToMinutes(item.deepSleepDurationInSeconds),
    1,
    1440,
  );
  metric(
    metrics,
    "light_sleep",
    secondsToMinutes(item.lightSleepDurationInSeconds),
    1,
    1440,
  );
  metric(
    metrics,
    "rem_sleep",
    secondsToMinutes(item.remSleepInSeconds),
    1,
    1440,
  );
  metric(
    metrics,
    "awake_sleep",
    awakeSeconds > 0 ? awakeSeconds / 60 : undefined,
    1,
    1440,
  );
  const score = asRecord(item.overallSleepScore)?.value;
  metric(metrics, "sleep_score", finiteNumber(score), 1, 100);
  const respiration = averageMapValues(item.timeOffsetSleepRespiration, 0, 60);
  metric(metrics, "respiration", respiration, 0, 60, 1);
  const spo2 = averageMapValues(item.timeOffsetSleepSpo2, 50, 100);
  metric(metrics, "spo2", spo2, 50, 100);
  const sleep = response(date, metrics);
  return sleep === undefined ? {} : { daily: sleep };
}

function secondsToMinutes(value: unknown): number | undefined {
  const seconds = nonNegativeNumber(value);
  return seconds === undefined ? undefined : seconds / 60;
}

function mapHrv(item: JsonRecord): MappedPushData {
  const metrics: Partial<Record<DailyHealthMetricKey, number>> = {};
  metric(metrics, "hrv", positiveNumber(item.lastNightAvg), 0, 500);
  const daily = response(calendarDateOf(item), metrics);
  return daily === undefined ? {} : { daily };
}

function mapBodyComposition(item: JsonRecord): MappedPushData {
  const date = epochSecondsToDate(
    item.measurementTimeInSeconds,
    item.measurementTimeOffsetInSeconds,
  );
  if (date === undefined) {
    return {};
  }
  const grams = positiveNumber(item.weightInGrams);
  const weightKg =
    grams === undefined ? undefined : Math.round((grams / 1000) * 100) / 100;
  const bodyFatRaw = positiveNumber(item.bodyFatInPercent);
  const bodyFatPercent =
    bodyFatRaw === undefined || bodyFatRaw > 75
      ? undefined
      : Math.round(bodyFatRaw * 10) / 10;
  if (weightKg === undefined && bodyFatPercent === undefined) {
    return {};
  }
  const sample: GarminBodyMetricSample = { date };
  if (weightKg !== undefined) {
    sample.weightKg = weightKg;
  }
  if (bodyFatPercent !== undefined) {
    sample.bodyFatPercent = bodyFatPercent;
  }
  return { body: [sample] };
}

function mapStressDetails(item: JsonRecord): MappedPushData {
  const metrics: Partial<Record<DailyHealthMetricKey, number>> = {};
  const stress = averageMapValues(item.timeOffsetStressLevelValues, 1, 100);
  metric(metrics, "stress", stress, 0, 100);
  metric(
    metrics,
    "body_battery_high",
    maxMapValue(item.timeOffsetBodyBatteryValues, 0, 100),
    0,
    100,
  );
  metric(
    metrics,
    "body_battery_low",
    minMapValue(item.timeOffsetBodyBatteryValues, 0, 100),
    0,
    100,
  );
  const daily = response(calendarDateOf(item), metrics);
  return daily === undefined ? {} : { daily };
}

function mapUserMetrics(item: JsonRecord): MappedPushData {
  const metrics: Partial<Record<DailyHealthMetricKey, number>> = {};
  metric(metrics, "vo2max", finiteNumber(item.vo2Max), 10, 100, 1);
  metric(
    metrics,
    "vo2max_cycling",
    finiteNumber(item.vo2MaxCycling),
    10,
    100,
    1,
  );
  const daily = response(calendarDateOf(item), metrics);
  return daily === undefined ? {} : { daily };
}

function mapPulseOx(item: JsonRecord): MappedPushData {
  const metrics: Partial<Record<DailyHealthMetricKey, number>> = {};
  const spo2 = averageMapValues(item.timeOffsetSpo2Values, 50, 100);
  metric(metrics, "spo2", spo2, 50, 100);
  const daily = response(calendarDateOf(item), metrics);
  return daily === undefined ? {} : { daily };
}

function mapRespiration(item: JsonRecord): MappedPushData {
  const metrics: Partial<Record<DailyHealthMetricKey, number>> = {};
  const respiration = averageMapValues(item.timeOffsetEpochToBreaths, 0, 60);
  metric(metrics, "respiration", respiration, 0, 60, 1);
  const daily = response(calendarDateOf(item), metrics);
  return daily === undefined ? {} : { daily };
}

/** Maps a health push summary to the existing daily-metric or body-metric schema. */
export function mapHealthPush(
  summaryType: string,
  payload: JsonRecord,
): MappedPushData {
  switch (summaryType) {
    case "dailies":
      return mapDaily(payload);
    case "sleeps":
      return mapSleep(payload);
    case "hrv":
      return mapHrv(payload);
    case "bodyComps":
      return mapBodyComposition(payload);
    case "stressDetails":
      return mapStressDetails(payload);
    case "userMetrics":
      return mapUserMetrics(payload);
    case "pulseox":
      return mapPulseOx(payload);
    case "allDayRespiration":
      return mapRespiration(payload);
    default:
      return {};
  }
}

function activityIdOf(item: JsonRecord): number | undefined {
  const fromActivity = finiteNumber(item.activityId);
  if (fromActivity !== undefined && Number.isInteger(fromActivity)) {
    return fromActivity;
  }
  const fromSummary = finiteNumber(item.summaryId);
  return fromSummary !== undefined && Number.isInteger(fromSummary)
    ? fromSummary
    : undefined;
}

function activityTypeOf(item: JsonRecord): string {
  return (text(item.activityType) ?? "unknown").toLowerCase();
}

function mapActivitySummaryFields(item: JsonRecord): Activity | undefined {
  const id = activityIdOf(item);
  const startDate = epochSecondsToIso(item.startTimeInSeconds);
  if (id === undefined || startDate === undefined) {
    return undefined;
  }
  const type = activityTypeOf(item);
  const duration = nonNegativeNumber(item.durationInSeconds) ?? 0;
  const distance = nonNegativeNumber(item.distanceInMeters) ?? 0;
  const elevation = finiteNumber(item.totalElevationGainInMeters) ?? 0;
  const averageHeartRate = positiveNumber(
    item.averageHeartRateInBeatsPerMinute,
  );
  const averageSpeed = positiveNumber(item.averageSpeedInMetersPerSecond);
  const maxSpeed = positiveNumber(item.maxSpeedInMetersPerSecond);
  const activity: Activity = {
    id,
    name: text(item.activityName) ?? type,
    type,
    startDate,
    distance,
    movingTime: duration,
    elapsedTime: duration,
    totalElevationGain: elevation,
    samples: [],
  };
  if (averageHeartRate !== undefined) {
    activity.averageHeartRate = averageHeartRate;
  }
  if (averageSpeed !== undefined) {
    activity.averageSpeed = averageSpeed;
  }
  if (maxSpeed !== undefined) {
    activity.maxSpeed = maxSpeed;
  }
  return activity;
}

/** Maps an activity summary push item (or a manually updated activity). */
export function mapActivityPush(payload: JsonRecord): Activity | undefined {
  const activity = mapActivitySummaryFields(payload);
  return activity === undefined ? undefined : activitySchema.parse(activity);
}

function mapCadence(
  sample: JsonRecord,
  activityType: string,
): number | undefined {
  const lower = activityType.toLowerCase();
  const preferred = /cycl|bik|ride/.test(lower)
    ? ["bikeCadenceInRPM", "stepsPerMinute"]
    : /swim/.test(lower)
      ? ["swimCadenceInStrokesPerMinute", "stepsPerMinute"]
      : ["stepsPerMinute", "bikeCadenceInRPM", "swimCadenceInStrokesPerMinute"];
  for (const key of preferred) {
    const value = nonNegativeNumber(sample[key]);
    if (value !== undefined) {
      return value;
    }
  }
  return nonNegativeNumber(sample.directWheelchairCadence);
}

function mapSample(
  raw: JsonRecord,
  activityType: string,
): ActivitySample | undefined {
  const timestamp = epochSecondsToIso(raw.startTimeInSeconds);
  if (timestamp === undefined) {
    return undefined;
  }
  const sample: ActivitySample = { timestamp };
  const directFields: Array<[string, keyof ActivitySample]> = [
    ["latitudeInDegree", "latitude"],
    ["longitudeInDegree", "longitude"],
    ["elevationInMeters", "elevation"],
    ["airTemperatureCelcius", "temperature"],
    ["heartRate", "heartRate"],
    ["speedMetersPerSecond", "speed"],
    ["totalDistanceInMeters", "distance"],
    ["powerInWatts", "power"],
  ];
  for (const [source, target] of directFields) {
    const value = finiteNumber(raw[source]);
    if (value === undefined || target === "timestamp") {
      continue;
    }
    const key = target as Exclude<
      keyof ActivitySample,
      "timestamp" | "cadence"
    >;
    sample[key] = value;
  }
  const cadence = mapCadence(raw, activityType);
  if (cadence !== undefined) {
    sample.cadence = cadence;
  }
  return sample;
}

function mapLaps(rawLaps: unknown): ActivityLap[] | undefined {
  if (!Array.isArray(rawLaps)) {
    return undefined;
  }
  const laps: ActivityLap[] = [];
  for (const [index, value] of rawLaps.entries()) {
    const raw = asRecord(value);
    if (raw === undefined) {
      continue;
    }
    const startTime = epochSecondsToIso(raw.startTimeInSeconds);
    const lap: ActivityLap = { index: index + 1 };
    if (startTime !== undefined) {
      lap.startTime = startTime;
    }
    laps.push(lap);
  }
  return laps.length > 1 ? laps : undefined;
}

/** Maps an activity-details push item, including its samples and laps. */
export function mapActivityDetailsPush(
  payload: JsonRecord,
): Activity | undefined {
  const summary = asRecord(payload.summary);
  if (summary === undefined) {
    return undefined;
  }
  const merged = {
    ...summary,
    activityId: payload.activityId ?? summary.activityId,
    summaryId: payload.summaryId ?? summary.summaryId,
  };
  const activity = mapActivitySummaryFields(merged);
  if (activity === undefined) {
    return undefined;
  }
  const samples = Array.isArray(payload.samples)
    ? payload.samples.flatMap((raw) => {
        const record = asRecord(raw);
        const sample =
          record === undefined ? undefined : mapSample(record, activity.type);
        return sample === undefined ? [] : [sample];
      })
    : [];
  const laps = mapLaps(payload.laps);
  const details: Activity = { ...activity, samples };
  if (laps !== undefined) {
    details.laps = laps;
  }
  return activitySchema.parse(details);
}
