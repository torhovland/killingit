import { createHash } from "node:crypto";
import {
  activitySchema,
  formatActivityType,
  type Activity,
  type ActivityLap,
  type ActivitySample,
  type StrengthSet,
} from "@killingit/shared";
import {
  FIT_EPOCH_SECONDS,
  FitParseError,
  type FitFieldValue,
  type FitMessage,
  type ParsedFit,
} from "./parseFit.js";

/**
 * Uploaded activity ids live in this range, well away from Garmin's activity
 * ids (tens of billions) and manual-activity serial ids, and still below
 * JavaScript's 2^53 safe-integer limit.
 */
const UPLOADED_ACTIVITY_ID_BASE = 1_000_000_000_000_000;
const SEMICIRCLE_DEGREES = 180 / 2 ** 31;

const SPORT_NAMES: Readonly<Record<number, string>> = {
  0: "generic",
  1: "running",
  2: "cycling",
  3: "transition",
  4: "fitness_equipment",
  5: "swimming",
  6: "basketball",
  7: "soccer",
  8: "tennis",
  10: "training",
  11: "walking",
  12: "cross_country_skiing",
  13: "alpine_skiing",
  14: "snowboarding",
  15: "rowing",
  16: "mountaineering",
  17: "hiking",
  18: "multisport",
  19: "paddling",
  21: "e_biking",
  25: "golf",
  30: "inline_skating",
  31: "rock_climbing",
  35: "snowshoeing",
  37: "stand_up_paddleboarding",
  41: "kayaking",
  47: "boxing",
  62: "hiit",
  67: "meditation",
  86: "mobility",
};

const SUB_SPORT_NAMES: Readonly<Record<number, string>> = {
  1: "treadmill",
  2: "street",
  3: "trail",
  4: "track",
  5: "spin",
  6: "indoor_cycling",
  7: "road",
  8: "mountain",
  9: "downhill",
  10: "recumbent",
  11: "cyclocross",
  12: "hand_cycling",
  13: "track_cycling",
  14: "indoor_rowing",
  15: "elliptical",
  16: "stair_climbing",
  17: "lap_swimming",
  18: "open_water",
  19: "flexibility_training",
  20: "strength_training",
  21: "warm_up",
  23: "exercise",
  25: "indoor_skiing",
  26: "cardio_training",
  27: "indoor_walking",
  28: "e_bike_fitness",
  29: "bmx",
  30: "casual_walking",
  31: "speed_walking",
  36: "motocross",
  43: "yoga",
  44: "pilates",
  45: "indoor_running",
  46: "gravel_cycling",
  47: "e_bike_mountain",
  48: "commuting",
  49: "mixed_surface",
  58: "virtual_activity",
  59: "obstacle",
  65: "sail_race",
  66: "expedition",
  67: "ultra",
  68: "indoor_climbing",
  69: "bouldering",
  70: "hiit",
  73: "amrap",
  74: "emom",
  75: "tabata",
  77: "esport",
  78: "triathlon",
  79: "duathlon",
  80: "brick",
  81: "swim_run",
  82: "adventure_race",
  84: "pickleball",
  85: "padel",
  124: "rucking",
};

const ACTIVITY_TYPE_OVERRIDES: Readonly<Record<string, string>> = {
  "cycling:road": "road_biking",
  "cycling:mountain": "mountain_biking",
  "cycling:indoor_cycling": "indoor_cycling",
  "cycling:spin": "indoor_cycling",
  "cycling:gravel_cycling": "gravel_cycling",
  "cycling:downhill": "downhill_biking",
  "cycling:commuting": "commuting",
  "cycling:track_cycling": "track_cycling",
  "cycling:cyclocross": "cyclocross",
  "cycling:e_bike_mountain": "e_bike_mountain",
  "running:street": "running",
  "running:treadmill": "treadmill_running",
  "running:trail": "trail_running",
  "running:track": "track_running",
  "running:indoor_running": "indoor_running",
  "running:virtual_activity": "virtual_running",
  "walking:treadmill": "treadmill_walking",
  "walking:indoor_walking": "indoor_walking",
  "swimming:lap_swimming": "lap_swimming",
  "swimming:open_water": "open_water_swimming",
  "training:strength_training": "strength_training",
  "training:warm_up": "warm_up",
  "training:cardio_training": "cardio_training",
  "training:hiit": "hiit",
  "training:flexibility_training": "flexibility_training",
  "training:yoga": "yoga",
  "training:pilates": "pilates",
  "training:elliptical": "elliptical",
  "training:stair_climbing": "stair_climbing",
  "fitness_equipment:indoor_cycling": "indoor_cycling",
  "fitness_equipment:indoor_running": "indoor_running",
  "fitness_equipment:indoor_rowing": "indoor_rowing",
  "fitness_equipment:elliptical": "elliptical",
  "fitness_equipment:stair_climbing": "stair_climbing",
  "fitness_equipment:strength_training": "strength_training",
};

const EXERCISE_CATEGORIES: readonly string[] = [
  "BENCH_PRESS",
  "CALF_RAISE",
  "CARDIO",
  "CARRY",
  "CHOP",
  "CORE",
  "CRUNCH",
  "CURL",
  "DEADLIFT",
  "FLYE",
  "HIP_RAISE",
  "HIP_STABILITY",
  "HIP_SWING",
  "HYPEREXTENSION",
  "LATERAL_RAISE",
  "LEG_CURL",
  "LEG_RAISE",
  "LUNGE",
  "OLYMPIC_LIFT",
  "PLANK",
  "PLYO",
  "PULL_UP",
  "PUSH_UP",
  "ROW",
  "SHOULDER_PRESS",
  "SHOULDER_STABILITY",
  "SHRUG",
  "SIT_UP",
  "SQUAT",
  "TOTAL_BODY",
  "TRICEPS_EXTENSION",
  "WARM_UP",
  "RUN",
  "BIKE",
  "CARDIO_SENSORS",
  "MOVE",
  "POSE",
  "BANDED_EXERCISES",
  "BATTLE_ROPE",
  "ELLIPTICAL",
  "FLOOR_CLIMB",
  "INDOOR_BIKE",
  "INDOOR_ROW",
  "LADDER",
  "SANDBAG",
  "SLED",
  "SLEDGE_HAMMER",
  "STAIR_STEPPER",
  "SUSPENSION",
  "TIRE",
  "RUN_INDOOR",
  "BIKE_OUTDOOR",
];

/**
 * A stable positive numeric id derived from the file bytes. Re-uploading the
 * same file updates its one activity instead of adding a duplicate.
 */
export function uploadedActivityId(bytes: Uint8Array): number {
  const digest = createHash("sha256").update(bytes).digest();
  return UPLOADED_ACTIVITY_ID_BASE + digest.readUIntBE(0, 6);
}

/**
 * Maps a parsed FIT activity file into the shared activity shape. Uses the
 * session summary and record timeseries when present, falling back to the
 * records for missing summary values. Throws a {@link FitParseError} when the
 * file is not an activity recording.
 */
export function mapFitActivity(parsed: ParsedFit, id: number): Activity {
  const session = primarySession(parsed);
  const sport = numberField(session, 5) ?? activityTypeOf(parsed);
  const subSport = numberField(session, 6) ?? firstSportSubSport(parsed);
  const type = fitActivityType(sport, subSport);
  const samples = parsed.records.flatMap((record) => mapRecord(record, type));
  const startDate = activityStartDate(parsed, session, samples);
  if (startDate === undefined) {
    throw new FitParseError("The FIT file does not contain an activity.");
  }

  const elapsed = sessionSeconds(session, 7) ?? sampleDuration(samples) ?? 0;
  const moving =
    sessionSeconds(session, 8) ??
    sessionSeconds(session, 59) ??
    sessionSeconds(session, 78) ??
    elapsed;
  const elapsedTime = elapsed > 0 ? elapsed : moving;
  const distance =
    positive(sessionScale(session, 9, 100)) ?? sampleDistance(samples);
  const elevation =
    positive(sessionScale(session, 22, 1)) ?? sampleAscent(samples);

  const deviceModel = fitDeviceModel(parsed);
  const activity: Activity = {
    id,
    source: "upload",
    deviceModel: deviceModel ?? null,
    name: formatActivityType(type),
    type,
    startDate,
    distance: nonNegative(distance),
    movingTime: nonNegative(moving),
    elapsedTime: nonNegative(elapsedTime),
    totalElevationGain: nonNegative(elevation),
    samples,
  };

  assignSummaryChannels(activity, session, samples);
  const laps = mapLaps(parsed.laps, type);
  if (laps !== undefined) {
    activity.laps = laps;
  }
  const strengthSets = mapStrengthSets(parsed.sets);
  if (strengthSets !== undefined) {
    activity.strengthSets = strengthSets;
  }
  return activitySchema.parse(activity);
}

function fitDeviceModel(parsed: ParsedFit): string | undefined {
  const value = parsed.fileIds[0]?.fields.get(8);
  return typeof value === "string" && value.trim() !== ""
    ? value.trim()
    : undefined;
}

function assignSummaryChannels(
  activity: Activity,
  session: FitMessage | undefined,
  samples: readonly ActivitySample[],
): void {
  const averageHeartRate =
    positive(numberField(session, 16)) ?? averageChannel(samples, "heartRate");
  const averageSpeed =
    positive(sessionScale(session, 124, 1000)) ??
    positive(sessionScale(session, 14, 1000)) ??
    averageChannel(samples, "speed");
  const maxSpeed =
    positive(sessionScale(session, 125, 1000)) ??
    positive(sessionScale(session, 15, 1000)) ??
    maxChannel(samples, "speed");
  const averagePower =
    positive(numberField(session, 20)) ?? averageChannel(samples, "power");
  const normalizedPower = positive(numberField(session, 34));
  if (averageHeartRate !== undefined) {
    activity.averageHeartRate = averageHeartRate;
  }
  if (averageSpeed !== undefined) {
    activity.averageSpeed = averageSpeed;
  }
  if (maxSpeed !== undefined) {
    activity.maxSpeed = maxSpeed;
  }
  if (averagePower !== undefined) {
    activity.averagePower = averagePower;
  }
  if (normalizedPower !== undefined) {
    activity.normalizedPower = normalizedPower;
  }
}

function primarySession(parsed: ParsedFit): FitMessage | undefined {
  return (
    parsed.sessions.find((session) => numberField(session, 2) !== undefined) ??
    parsed.sessions[0]
  );
}

function activityTypeOf(parsed: ParsedFit): number | undefined {
  return (
    numberField(parsed.activities[0], 2) ??
    numberField(parsed.sports[0], 0) ??
    undefined
  );
}

function firstSportSubSport(parsed: ParsedFit): number | undefined {
  return numberField(parsed.sports[0], 1);
}

function fitActivityType(
  sportId: number | undefined,
  subId: number | undefined,
): string {
  const sport =
    sportId === undefined
      ? "unknown"
      : (SPORT_NAMES[sportId] ?? `sport_${sportId}`);
  if (subId === undefined || subId === 0 || subId === 254) {
    return sport;
  }
  const sub = SUB_SPORT_NAMES[subId] ?? `sub_sport_${subId}`;
  const override = ACTIVITY_TYPE_OVERRIDES[`${sport}:${sub}`];
  if (override !== undefined) {
    return override;
  }
  if (sport === "training" || sport === "fitness_equipment") {
    return sub;
  }
  const sportPattern = sportsPattern(sport);
  if (sportPattern !== null && sportPattern.test(sub)) {
    return sub;
  }
  return `${sub}_${sport}`;
}

function sportsPattern(sport: string): RegExp | null {
  switch (sport) {
    case "running":
      return /run/;
    case "cycling":
    case "e_biking":
      return /cycl|bik|ride/;
    case "swimming":
      return /swim/;
    case "rowing":
      return /row/;
    case "walking":
      return /walk/;
    case "hiking":
      return /hik/;
    default:
      return null;
  }
}

function activityStartDate(
  parsed: ParsedFit,
  session: FitMessage | undefined,
  samples: readonly ActivitySample[],
): string | undefined {
  const seconds =
    numberField(session, 2) ??
    numberField(parsed.records[0], 253) ??
    numberField(parsed.events[0], 253) ??
    numberField(parsed.fileIds[0], 4);
  if (seconds !== undefined) {
    const iso = fitTimestampIso(seconds);
    if (iso !== undefined) {
      return iso;
    }
  }
  return samples[0]?.timestamp;
}

function fitTimestampIso(seconds: number): string | undefined {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds >= 0xffffffff) {
    return undefined;
  }
  const date = new Date((seconds + FIT_EPOCH_SECONDS) * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function mapRecord(record: FitMessage, activityType: string): ActivitySample[] {
  const timestamp = numberField(record, 253);
  if (timestamp === undefined) {
    return [];
  }
  const iso = fitTimestampIso(timestamp);
  if (iso === undefined) {
    return [];
  }
  const sample: ActivitySample = { timestamp: iso };
  const latitude = semicircles(numberField(record, 0), 90);
  const longitude = semicircles(numberField(record, 1), 180);
  if (latitude !== undefined && longitude !== undefined) {
    sample.latitude = latitude;
    sample.longitude = longitude;
  }
  const elevation = scaledOffset(
    numberField(record, 78) ?? numberField(record, 2),
    5,
    -500,
  );
  if (elevation !== undefined) {
    sample.elevation = elevation;
  }
  const heartRate = nonNegativeOptional(numberField(record, 3));
  if (heartRate !== undefined && heartRate > 0) {
    sample.heartRate = heartRate;
  }
  const rawCadence = nonNegativeOptional(numberField(record, 4));
  if (rawCadence !== undefined) {
    sample.cadence = normalizeCadence(rawCadence, activityType);
  }
  const distance = scaled(numberField(record, 5), 100);
  if (distance !== undefined && distance >= 0) {
    sample.distance = distance;
  }
  const speed =
    scaled(numberField(record, 73), 1000) ??
    scaled(numberField(record, 6), 1000);
  if (speed !== undefined && speed >= 0) {
    sample.speed = speed;
  }
  const power = nonNegativeOptional(numberField(record, 7));
  if (power !== undefined) {
    sample.power = power;
  }
  const temperature = numberField(record, 13);
  if (temperature !== undefined) {
    sample.temperature = temperature;
  }
  return [sample];
}

function normalizeCadence(value: number, activityType: string): number {
  // FIT records running/walking/hiking cadence per leg; the app stores total
  // steps per minute. Cycling rpm and rowing/swimming strokes stay as recorded.
  return /run|jog|walk|hik/.test(activityType.toLowerCase())
    ? value * 2
    : value;
}

function mapLaps(
  laps: readonly FitMessage[],
  activityType: string,
): ActivityLap[] | undefined {
  const mapped = laps.map((message, index) =>
    mapLap(message, index, activityType),
  );
  return mapped.length > 1 ? mapped : undefined;
}

function mapLap(
  message: FitMessage,
  index: number,
  activityType: string,
): ActivityLap {
  const lap: ActivityLap = { index: index + 1 };
  const startTime = fitTimestampField(message, 2);
  if (startTime !== undefined) {
    lap.startTime = startTime;
  }
  assignLapChannels(lap, message, activityType);
  return lap;
}

function assignLapChannels(
  lap: ActivityLap,
  message: FitMessage,
  activityType: string,
): void {
  const distance = scaled(numberField(message, 9), 100);
  if (distance !== undefined && distance >= 0) {
    lap.distance = distance;
  }
  const timer = scaled(numberField(message, 8), 1000);
  if (timer !== undefined && timer >= 0) {
    lap.movingTime = timer;
  }
  const elapsed = scaled(numberField(message, 7), 1000);
  if (elapsed !== undefined && elapsed >= 0) {
    lap.elapsedTime = elapsed;
  }
  const avgHeartRate = nonNegativeOptional(numberField(message, 15));
  if (avgHeartRate !== undefined) {
    lap.averageHeartRate = avgHeartRate;
  }
  const maxHeartRate = nonNegativeOptional(numberField(message, 16));
  if (maxHeartRate !== undefined) {
    lap.maxHeartRate = maxHeartRate;
  }
  const avgPower = nonNegativeOptional(numberField(message, 19));
  if (avgPower !== undefined) {
    lap.averagePower = avgPower;
  }
  const maxPower = nonNegativeOptional(numberField(message, 20));
  if (maxPower !== undefined) {
    lap.maxPower = maxPower;
  }
  const avgSpeed =
    scaled(numberField(message, 110), 1000) ??
    scaled(numberField(message, 13), 1000);
  if (avgSpeed !== undefined && avgSpeed >= 0) {
    lap.averageSpeed = avgSpeed;
  }
  const avgCadence = nonNegativeOptional(numberField(message, 17));
  if (avgCadence !== undefined) {
    lap.averageCadence = normalizeCadence(avgCadence, activityType);
  }
  const elevation = nonNegativeOptional(numberField(message, 21));
  if (elevation !== undefined) {
    lap.totalElevationGain = elevation;
  }
}

function mapStrengthSets(
  messages: readonly FitMessage[],
): StrengthSet[] | undefined {
  if (messages.length === 0) {
    return undefined;
  }
  const mapped: StrengthSet[] = [];
  for (const message of messages) {
    const set: StrengthSet = { exercises: [] };
    const duration = scaled(numberField(message, 0), 1000);
    if (duration !== undefined && duration >= 0) {
      set.durationSeconds = duration;
    }
    const repetitions = nonNegativeOptional(numberField(message, 3));
    if (repetitions !== undefined) {
      set.repetitions = Math.round(repetitions);
    }
    const weight = scaled(numberField(message, 4), 16);
    if (weight !== undefined && weight >= 0) {
      set.weightKg = weight;
    }
    const setType = numberField(message, 5);
    if (setType === 0) {
      set.setType = "rest";
    } else if (setType === 1) {
      set.setType = "active";
    }
    const start =
      fitTimestampField(message, 6) ?? fitTimestampField(message, 254);
    if (start !== undefined) {
      set.startTime = start;
    }
    set.exercises = strengthExercises(message);
    mapped.push(set);
  }
  return mapped;
}

function strengthExercises(message: FitMessage): StrengthSet["exercises"] {
  const categories = arrayNumbers(message.fields.get(7));
  return categories.flatMap((category) => {
    if (category === null) {
      return [];
    }
    const label =
      EXERCISE_CATEGORIES[category] ?? `EXERCISE_CATEGORY_${category}`;
    return [{ category: label, name: null }];
  });
}

function arrayNumbers(value: FitFieldValue | undefined): Array<number | null> {
  if (typeof value === "number") {
    return [value];
  }
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((entry) => (typeof entry === "number" ? entry : null));
}

function sampleDuration(
  samples: readonly ActivitySample[],
): number | undefined {
  if (samples.length < 2) {
    return undefined;
  }
  const first = Date.parse(samples[0]?.timestamp ?? "");
  let last = first;
  for (const sample of samples) {
    const time = Date.parse(sample.timestamp);
    if (Number.isFinite(time) && time > last) {
      last = time;
    }
  }
  return Number.isFinite(first) && last > first
    ? (last - first) / 1000
    : undefined;
}

function sampleDistance(samples: readonly ActivitySample[]): number {
  return samples.reduce(
    (max, sample) => Math.max(max, sample.distance ?? 0),
    0,
  );
}

function sampleAscent(samples: readonly ActivitySample[]): number {
  let previous: number | undefined;
  let ascent = 0;
  for (const sample of samples) {
    const elevation = sample.elevation;
    if (elevation === undefined) {
      continue;
    }
    if (previous !== undefined && elevation > previous) {
      ascent += elevation - previous;
    }
    previous = elevation;
  }
  return ascent;
}

function averageChannel(
  samples: readonly ActivitySample[],
  channel: "heartRate" | "power" | "speed",
): number | undefined {
  const values = samples
    .map((sample) => sample[channel])
    .filter((value): value is number => value !== undefined);
  if (values.length === 0) {
    return undefined;
  }
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.round(average * 10) / 10;
}

function maxChannel(
  samples: readonly ActivitySample[],
  channel: "heartRate" | "power" | "speed",
): number | undefined {
  const values = samples
    .map((sample) => sample[channel])
    .filter((value): value is number => value !== undefined);
  return values.length === 0 ? undefined : Math.max(...values);
}

function numberField(
  message: FitMessage | undefined,
  fieldNumber: number,
): number | undefined {
  const value = message?.fields.get(fieldNumber);
  return typeof value === "number" ? value : undefined;
}

function fitTimestampField(
  message: FitMessage,
  fieldNumber: number,
): string | undefined {
  const seconds = numberField(message, fieldNumber);
  return seconds === undefined ? undefined : fitTimestampIso(seconds);
}

function sessionSeconds(
  session: FitMessage | undefined,
  fieldNumber: number,
): number | undefined {
  const value = scaled(numberField(session, fieldNumber), 1000);
  return value !== undefined && value > 0 ? value : undefined;
}

function sessionScale(
  session: FitMessage | undefined,
  fieldNumber: number,
  scale: number,
): number | undefined {
  return scaled(numberField(session, fieldNumber), scale);
}

function scaled(value: number | undefined, scale: number): number | undefined {
  return value === undefined || !Number.isFinite(value)
    ? undefined
    : value / scale;
}

function scaledOffset(
  value: number | undefined,
  scale: number,
  offset: number,
): number | undefined {
  const divided = scaled(value, scale);
  return divided === undefined ? undefined : divided + offset;
}

function semicircles(
  value: number | undefined,
  limit: number,
): number | undefined {
  if (value === undefined || !Number.isFinite(value)) {
    return undefined;
  }
  const degrees = value * SEMICIRCLE_DEGREES;
  return Math.abs(degrees) <= limit ? degrees : undefined;
}

function positive(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

function nonNegativeOptional(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function nonNegative(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;
}
