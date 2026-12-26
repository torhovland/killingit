import type {
  ActivityLap,
  ActivitySample,
  BlockPlan,
  DayPlan,
  DietPlan,
  FoodAnalysis,
  AiInputSource,
  LlmCallMessage,
  LlmCallMetadata,
  LlmCallUsage,
  LlmPromptKind,
  RoutePoint,
  SeasonPlan,
  StrengthSet,
  WeekPlan,
} from "@killingit/shared";
import {
  ATHLETE_EVENT_KINDS,
  ATHLETE_METRICS,
  DAILY_HEALTH_METRIC_KEYS,
  LLM_MODEL_GRADES,
  LLM_PROMPT_KINDS,
  PLAN_CHANGE_SCOPES,
} from "@killingit/shared";
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/** A quoted SQL list for an `in (...)` check over a fixed string catalog. */
function sqlStringList(values: readonly string[]): string {
  return values.map((value) => `'${value}'`).join(", ");
}

/**
 * An `in (...)` check over a fixed string catalog. The column's `enum` and this
 * check read the same array, so adding or removing a value is a one-place
 * change that cannot leave the TypeScript type and the database out of step.
 */
function sqlInList(column: SQLWrapper, values: readonly string[]): SQL {
  return sql`${column} in (${sql.raw(sqlStringList(values))})`;
}

/** The `created_at`/`updated_at` pair carried by every edited row. */
const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
};

/**
 * String catalogs stored in a `text` column. The column's `enum` and its check
 * constraint both read the same array.
 */
const USER_ROLES = ["admin", "member"] as const;
const METRIC_SOURCES = ["user", "coach", "garmin"] as const;
const DAILY_METRIC_SOURCES = ["garmin"] as const;
const THRESHOLD_KINDS = [
  "power",
  "heart_rate",
  "pace",
  "speed",
  "stress",
  "other",
] as const;
const ACTIVITY_SOURCES = ["garmin", "upload", "manual"] as const;
const ACTIVITY_DELETION_SOURCES = ["garmin", "manual", "upload"] as const;
const COACH_REPLY_KINDS = [
  "activity_comment",
  "weekly_note",
  "manual_activity",
  "week_review",
  "block_review",
] as const;
const PERIOD_REVIEW_KINDS = ["week", "block"] as const;
const PLAN_GENERATION_STATUSES = ["idle", "running", "done", "error"] as const;

/**
 * An application account, keyed by the auth provider's subject (`sub`). Roles
 * live here rather than in the token so authorisation is owned by the app and
 * survives provider changes (ADR 0006). The first account provisioned in an
 * environment is an admin; everyone after is a member.
 */
export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    authSubject: text("auth_subject").notNull().unique(),
    role: text("role", { enum: USER_ROLES }).notNull().default("member"),
    // IANA zone used to display the athlete's times; null means device zone.
    timezone: text("timezone"),
    // Home location used for weather-aware planning. Latitude and longitude are
    // always set together; `locationName` is only a display label.
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    locationName: text("location_name"),
    // The athlete asked for diet advice: the dashboard shows the food log and
    // every coach prompt receives the meal context.
    dietAdvice: boolean("diet_advice").notNull().default(false),
    ...timestamps,
  },
  (table) => [
    check("users_role_check", sqlInList(table.role, USER_ROLES)),
    check(
      "users_location_check",
      sql`(${table.latitude} is null and ${table.longitude} is null) or (${table.latitude} is not null and ${table.longitude} is not null)`,
    ),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;

/**
 * One meal the athlete logged, with the coach's structured analysis. The local
 * date and time are stored alongside the instant so weekly summaries and
 * prompts do not depend on the server's time zone. Only a small thumbnail is
 * kept; the full photo is sent to the coach and never stored, and the thumbnail
 * is served separately so list responses stay small.
 */
export const foodEntries = pgTable(
  "food_entries",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    eatenAt: timestamp("eaten_at", { withTimezone: true }).notNull(),
    /** The athlete's local calendar date, `YYYY-MM-DD`. */
    eatenDate: text("eaten_date").notNull(),
    /** The athlete's local clock time, `HH:MM`. */
    eatenTime: text("eaten_time").notNull(),
    /** The athlete's own description; null when the meal is a photo alone. */
    description: text("description"),
    /**
     * The small preview kept for the food log; the full-resolution photo is
     * sent to the coach and never stored. The column keeps its original name so
     * existing rows need no rename.
     */
    thumbnailDataUrl: text("photo_data_url"),
    analysis: jsonb("analysis").$type<FoodAnalysis>(),
    model: text("model"),
    analysisError: text("analysis_error"),
    ...timestamps,
  },
  (table) => [
    index("food_entries_user_id_eaten_at_idx").on(table.userId, table.eatenAt),
    index("food_entries_user_id_eaten_date_idx").on(
      table.userId,
      table.eatenDate,
    ),
    check(
      "food_entries_eaten_date_check",
      sql`length(${table.eatenDate}) = 10`,
    ),
    check("food_entries_eaten_time_check", sql`length(${table.eatenTime}) = 5`),
    check(
      "food_entries_analysis_error_check",
      sql`${table.analysisError} is null or length(btrim(${table.analysisError})) > 0`,
    ),
  ],
);

export type FoodEntryRow = typeof foodEntries.$inferSelect;
export type NewFoodEntryRow = typeof foodEntries.$inferInsert;

/**
 * One athlete metric value per day. Body weight and body-fat percentage share
 * the same time-series code so it can interpolate and extrapolate both.
 * `source` records whether the athlete stated the value, Garmin supplied it, or
 * the coach estimated it; only coach estimates are replaced when the LLM
 * produces a newer one. Thresholds live in `athlete_thresholds` because they
 * also carry a sport and measure.
 */
export const athleteMetrics = pgTable(
  "athlete_metrics",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    metric: text("metric", { enum: ATHLETE_METRICS }).notNull(),
    source: text("source", { enum: METRIC_SOURCES }).notNull(),
    /**
     * The athlete-text entry that produced this value, such as
     * `activity_comment:123`. Null for Garmin, coach, hand-entered and
     * pre-provenance rows.
     */
    readingSource: text("reading_source"),
    date: text("date").notNull(),
    value: doublePrecision("value").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("athlete_metrics_user_id_metric_date_idx").on(
      table.userId,
      table.metric,
      table.date,
    ),
    check(
      "athlete_metrics_metric_check",
      sqlInList(table.metric, ATHLETE_METRICS),
    ),
    check(
      "athlete_metrics_source_check",
      sqlInList(table.source, METRIC_SOURCES),
    ),
  ],
);

export type AthleteMetricRow = typeof athleteMetrics.$inferSelect;
export type NewAthleteMetricRow = typeof athleteMetrics.$inferInsert;

/**
 * One daily health or recovery value from a connected device. Values are stored
 * as a dated series rather than on the activity feed, so sleep and readiness can
 * be compared across days and shown to the coach.
 */
export const athleteDailyMetrics = pgTable(
  "athlete_daily_metrics",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    metric: text("metric").notNull(),
    date: text("date").notNull(),
    value: doublePrecision("value").notNull(),
    source: text("source", { enum: DAILY_METRIC_SOURCES })
      .notNull()
      .default("garmin"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("athlete_daily_metrics_user_id_metric_date_idx").on(
      table.userId,
      table.metric,
      table.date,
    ),
    index("athlete_daily_metrics_user_id_date_idx").on(
      table.userId,
      table.date,
    ),
    check(
      "athlete_daily_metrics_metric_check",
      sqlInList(table.metric, DAILY_HEALTH_METRIC_KEYS),
    ),
    check(
      "athlete_daily_metrics_source_check",
      sqlInList(table.source, DAILY_METRIC_SOURCES),
    ),
  ],
);

export type AthleteDailyMetricRow = typeof athleteDailyMetrics.$inferSelect;
export type NewAthleteDailyMetricRow = typeof athleteDailyMetrics.$inferInsert;

/**
 * One threshold measurement per sport, measure, and day: cycling FTP, running
 * threshold pace, threshold heart rate, and any other measure the athlete
 * states. `measure` is a free lower-case key and `label` is what the athlete
 * sees, so a new sport or measure needs no schema change.
 */
export const athleteThresholds = pgTable(
  "athlete_thresholds",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sport: text("sport").notNull(),
    measure: text("measure").notNull(),
    label: text("label").notNull(),
    unit: text("unit").notNull(),
    kind: text("kind", { enum: THRESHOLD_KINDS }).notNull(),
    source: text("source", { enum: METRIC_SOURCES }).notNull(),
    /** The athlete-text entry that produced the value, when one did. */
    readingSource: text("reading_source"),
    date: text("date").notNull(),
    value: doublePrecision("value").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("athlete_thresholds_user_sport_measure_date_idx").on(
      table.userId,
      table.sport,
      table.measure,
      table.date,
    ),
    check(
      "athlete_thresholds_kind_check",
      sqlInList(table.kind, THRESHOLD_KINDS),
    ),
    check(
      "athlete_thresholds_source_check",
      sqlInList(table.source, METRIC_SOURCES),
    ),
  ],
);

export type AthleteThresholdRow = typeof athleteThresholds.$inferSelect;
export type NewAthleteThresholdRow = typeof athleteThresholds.$inferInsert;

/**
 * One Garmin OAuth connection per account. Tokens are stored AES-256-GCM
 * encrypted with the account id as additional authenticated data; ciphertext
 * is never serialized. The Garmin user id is stable across reconnects and
 * matches push notifications to the account.
 */
export const garminConnections = pgTable(
  "garmin_connections",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    garminUserId: text("garmin_user_id").notNull(),
    accessTokenEncrypted: text("access_token_encrypted").notNull(),
    refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }).notNull(),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    connectedAt: timestamp("connected_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("garmin_connections_user_id_idx").on(table.userId),
    uniqueIndex("garmin_connections_garmin_user_id_idx").on(table.garminUserId),
  ],
);

export type GarminConnection = typeof garminConnections.$inferSelect;
export type NewGarminConnection = typeof garminConnections.$inferInsert;

/**
 * One in-flight Garmin OAuth authorization per browser flow. Only the hash of
 * the state is stored; the PKCE verifier is encrypted with the account binding
 * and consumed once when the callback arrives.
 */
export const garminOAuthStates = pgTable(
  "garmin_oauth_states",
  {
    stateHash: text("state_hash").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeVerifierEncrypted: text("code_verifier_encrypted").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("garmin_oauth_states_user_id_idx").on(table.userId)],
);

export type GarminOAuthState = typeof garminOAuthStates.$inferSelect;
export type NewGarminOAuthState = typeof garminOAuthStates.$inferInsert;

/**
 * Durable inbox for Garmin push notifications. Each summary item is stored
 * before the API acknowledges the delivery, with a unique summary type and id
 * so a retried notification is processed on idempotently. Rows are removed when
 * the Garmin connection is disconnected or the account is deleted.
 */
export const garminPushEvents = pgTable(
  "garmin_push_events",
  {
    id: serial("id").primaryKey(),
    // Null until a matching connection is known, so account deletion still
    // cascades for events that arrived after the connection was stored.
    userId: integer("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    summaryType: text("summary_type").notNull(),
    garminUserId: text("garmin_user_id").notNull(),
    summaryId: text("summary_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
  },
  (table) => [
    uniqueIndex("garmin_push_events_garmin_user_type_summary_idx").on(
      table.garminUserId,
      table.summaryType,
      table.summaryId,
    ),
    index("garmin_push_events_processed_at_id_idx").on(
      table.processedAt,
      table.id,
    ),
    index("garmin_push_events_user_id_idx").on(table.userId),
    check("garmin_push_events_attempts_check", sql`${table.attempts} >= 0`),
  ],
);

export type GarminPushEvent = typeof garminPushEvents.$inferSelect;
export type NewGarminPushEvent = typeof garminPushEvents.$inferInsert;

/**
 * One LLM provider configuration per account. The API key is
 * AES-256-GCM-encrypted at rest, with the account id as additional
 * authenticated data, and never serialized. `provider` is stored now so
 * another provider can be added without a schema change.
 */
export const llmSettings = pgTable(
  "llm_settings",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("openrouter"),
    apiKeyEncrypted: text("api_key_encrypted").notNull(),
    /** Model used for season plans, season refreshes and block planning. */
    seasonModel: text("season_model").notNull(),
    /** Model used for week/day planning and every day-to-day prompt. */
    dailyModel: text("daily_model").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("llm_settings_user_id_idx").on(table.userId)],
);

export type LlmSetting = typeof llmSettings.$inferSelect;
export type NewLlmSetting = typeof llmSettings.$inferInsert;

/**
 * The provider's model catalog with the benchmark grades shown on the Settings
 * page. New models start ungraded (`?`) and are graded by the next benchmark
 * run. Retired models stay in the table so an athlete can see the model they
 * were using, but they are hidden from the default picker.
 */
export const llmModels = pgTable(
  "llm_models",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    /** For alias ids, the concrete model the alias currently resolves to. */
    aliasTargetSlug: text("alias_target_slug"),
    /** The provider's total input and output window, in tokens. */
    contextLength: integer("context_length"),
    retired: boolean("retired").notNull().default(false),
    discouraged: boolean("discouraged").notNull().default(false),
    ability: text("ability", { enum: LLM_MODEL_GRADES }).notNull().default("?"),
    speed: text("speed", { enum: LLM_MODEL_GRADES }).notNull().default("?"),
    cost: text("cost", { enum: LLM_MODEL_GRADES }).notNull().default("?"),
    promptPricePerMillion: doublePrecision("prompt_price_per_million"),
    completionPricePerMillion: doublePrecision("completion_price_per_million"),
    /** A list-price change after benchmarking makes the cost grade stale. */
    needsRescore: boolean("needs_rescore").notNull().default(false),
    benchmarkScore: doublePrecision("benchmark_score"),
    benchmarkTimeMs: integer("benchmark_time_ms"),
    benchmarkCostUsd: doublePrecision("benchmark_cost_usd"),
    benchmarkCategories: jsonb("benchmark_categories").$type<
      Record<string, number>
    >(),
    benchmarkedAt: timestamp("benchmarked_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "llm_models_ability_check",
      sqlInList(table.ability, LLM_MODEL_GRADES),
    ),
    check("llm_models_speed_check", sqlInList(table.speed, LLM_MODEL_GRADES)),
    check("llm_models_cost_check", sqlInList(table.cost, LLM_MODEL_GRADES)),
  ],
);

export type LlmModelRow = typeof llmModels.$inferSelect;
export type NewLlmModelRow = typeof llmModels.$inferInsert;

/** One row tracks the last OpenRouter catalog check (at most once per day). */
export const llmModelSync = pgTable("llm_model_sync", {
  id: integer("id").primaryKey().default(1),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  lastError: text("last_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type LlmModelSyncRow = typeof llmModelSync.$inferSelect;

/**
 * One prompt sent to an LLM provider, with the response (or the error) and the
 * request metadata. Written for every completion attempt so the admin can
 * debug coaching output; retries and repair turns appear as separate rows.
 * Prompt text can contain athlete health and training details, so the log is
 * admin-only and deleted with the account.
 */
export const llmCalls = pgTable(
  "llm_calls",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<LlmPromptKind>().notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    /** The requested model's context window when the call was logged. */
    contextLength: integer("context_length"),
    /** The exact messages sent, including a repair turn's prior response. */
    messages: jsonb("messages").$type<LlmCallMessage[]>().notNull(),
    response: text("response"),
    error: text("error"),
    usage: jsonb("usage").$type<LlmCallUsage | null>(),
    /** Temperature, output budget, reasoning options, attempt, and model. */
    metadata: jsonb("metadata").$type<LlmCallMetadata>().notNull().default({}),
    durationMs: integer("duration_ms").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * When the provider settled. Null while the call is in flight, and when
     * the process died before it could record a response or error.
     */
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    index("llm_calls_created_at_idx").on(table.createdAt),
    index("llm_calls_user_id_created_at_idx").on(table.userId, table.createdAt),
    check("llm_calls_kind_check", sqlInList(table.kind, LLM_PROMPT_KINDS)),
    check("llm_calls_duration_ms_check", sql`${table.durationMs} >= 0`),
  ],
);

export type LlmCallRow = typeof llmCalls.$inferSelect;
export type NewLlmCallRow = typeof llmCalls.$inferInsert;

/**
 * Daily cost totals rolled up from prompt-log rows before their prompts are
 * pruned. Keeps the athlete's AI cost history without retaining prompt text.
 */
export const llmCostDaily = pgTable(
  "llm_cost_daily",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    /** The concrete or requested model id used for cost accounting. */
    model: text("model").notNull(),
    kind: text("kind").$type<LlmPromptKind>().notNull(),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    calls: integer("calls").notNull().default(0),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("llm_cost_daily_user_day_model_kind_idx").on(
      table.userId,
      table.day,
      table.model,
      table.kind,
    ),
    index("llm_cost_daily_user_day_idx").on(table.userId, table.day),
    check("llm_cost_daily_day_check", sql`length(${table.day}) = 10`),
    check("llm_cost_daily_calls_check", sql`${table.calls} >= 0`),
    check("llm_cost_daily_kind_check", sqlInList(table.kind, LLM_PROMPT_KINDS)),
  ],
);

export type LlmCostDailyRow = typeof llmCostDaily.$inferSelect;
export type NewLlmCostDailyRow = typeof llmCostDaily.$inferInsert;

/**
 * Cached coach analysis for one athlete activity, keyed by the account, source
 * activity id, and analysis kind. `general` reviews the workout on its own;
 * `program` reviews it against the athlete's training plan after a full plan
 * build. Reused across page visits, model changes and prompt-version changes;
 * only a newer athlete comment regenerates it.
 */
export const activityAnalyses = pgTable(
  "activity_analyses",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Garmin activity ids are ~2.5e10, beyond a 32-bit integer. `mode: "number"`
    // is safe for the full range of ids we receive (well under 2^53).
    activityId: bigint("activity_id", { mode: "number" }).notNull(),
    kind: text("kind", { enum: ["general", "program"] })
      .notNull()
      .default("general"),
    model: text("model").notNull(),
    promptVersion: integer("prompt_version").notNull().default(1),
    analysis: text("analysis").notNull(),
    // The coach's judgement that this workout changes the plan. A newer
    // analysis with the flag set is what triggers a plan refresh; the others
    // stay context only. The scope says how far the change reaches; the
    // boolean is its `scope !== "none"` form.
    planChangeNeeded: boolean("plan_change_needed").notNull().default(false),
    planChangeScope: text("plan_change_scope", { enum: PLAN_CHANGE_SCOPES })
      .notNull()
      .default("none"),
    /** The input sources this analysis used, for provenance queries. */
    sources: jsonb("sources").$type<AiInputSource[]>().notNull().default([]),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("activity_analyses_user_id_activity_id_kind_idx").on(
      table.userId,
      table.activityId,
      table.kind,
    ),
    check(
      "activity_analyses_plan_change_scope_check",
      sqlInList(table.planChangeScope, PLAN_CHANGE_SCOPES),
    ),
  ],
);

export type ActivityAnalysis = typeof activityAnalyses.$inferSelect;
export type NewActivityAnalysis = typeof activityAnalyses.$inferInsert;

/**
 * One synced activity per row, so every page reads only the columns it needs
 * instead of loading one unbounded JSONB feed. The summary columns are read by
 * the calendar, fitness, manual-activity and prompt loaders; the bounded sample
 * preview and GPS route are JSONB columns that only the activity feed and the
 * calendar's route map select. History extends on every sync, so an activity
 * that has left Garmin's sync window keeps its row.
 *
 * The coach's analysis lives in `activity_analyses` and the athlete's comment,
 * reply and review in their own tables; the row never duplicates them. See
 * `docs/specs/activity-store.md` and ADR 0034.
 */
export const activities = pgTable(
  "activities",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Garmin activity ids are ~2.5e10, beyond a 32-bit integer.
    activityId: bigint("activity_id", { mode: "number" }).notNull(),
    /** Where the activity came from: a Garmin push or an uploaded FIT file. */
    source: text("source", { enum: ACTIVITY_SOURCES })
      .notNull()
      .default("garmin"),
    /** The device model that recorded the activity; null when unknown. */
    deviceModel: text("device_model"),
    name: text("name").notNull(),
    type: text("type").notNull(),
    startDate: timestamp("start_date", { withTimezone: true }).notNull(),
    distance: doublePrecision("distance").notNull(),
    movingTime: doublePrecision("moving_time").notNull(),
    elapsedTime: doublePrecision("elapsed_time").notNull(),
    totalElevationGain: doublePrecision("total_elevation_gain").notNull(),
    averagePower: doublePrecision("average_power"),
    normalizedPower: doublePrecision("normalized_power"),
    averageHeartRate: doublePrecision("average_heart_rate"),
    averageSpeed: doublePrecision("average_speed"),
    maxSpeed: doublePrecision("max_speed"),
    sampleCount: integer("sample_count").notNull().default(0),
    /** Recorded strength sets; null when the source recorded none. */
    strengthSets: jsonb("strength_sets").$type<StrengthSet[]>(),
    /** Recorded laps; null when the source recorded none. */
    laps: jsonb("laps").$type<ActivityLap[]>(),
    /** Bounded, downsampled preview shown on the Activities page. */
    samples: jsonb("samples").$type<ActivitySample[]>().notNull().default([]),
    /** Downsampled GPS trace for the route map, when one was recorded. */
    route: jsonb("route").$type<RoutePoint[]>(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("activities_user_id_activity_id_idx").on(
      table.userId,
      table.activityId,
    ),
    index("activities_user_id_start_date_idx").on(
      table.userId,
      table.startDate,
    ),
    check("activities_source_check", sqlInList(table.source, ACTIVITY_SOURCES)),
  ],
);

export type ActivityRow = typeof activities.$inferSelect;
export type NewActivityRow = typeof activities.$inferInsert;

/**
 * Stable identity for an athlete question. The wording lives in
 * `question_versions` and is append-only; `currentVersion` points at the version
 * athletes are asked now. Deleting archives the question so historical answers
 * keep referring to intact versions.
 */
export const questions = pgTable("questions", {
  id: serial("id").primaryKey(),
  currentVersion: integer("current_version").notNull().default(1),
  // Ascending onboarding order; ties fall back to id for stable listing.
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
});

export type QuestionRow = typeof questions.$inferSelect;
export type NewQuestion = typeof questions.$inferInsert;

/**
 * Immutable prompt content for one version of a question. Future answers should
 * reference `id` so the exact wording is preserved.
 */
export const questionVersions = pgTable(
  "question_versions",
  {
    id: serial("id").primaryKey(),
    questionId: integer("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    prompt: text("prompt").notNull(),
    required: boolean("required").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("question_versions_question_id_version_idx").on(
      table.questionId,
      table.version,
    ),
  ],
);

export type QuestionVersionRow = typeof questionVersions.$inferSelect;
export type NewQuestionVersion = typeof questionVersions.$inferInsert;

/**
 * One athlete's answer to an exact question version (ADR 0007). The version
 * reference pins the wording the athlete saw; a unique `(user_id,
 * question_version_id)` pair makes resubmission an upsert. A null answer records
 * an explicit skip of an optional question. Answers to old versions and archived
 * questions are retained.
 */
export const questionAnswers = pgTable(
  "question_answers",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    questionVersionId: integer("question_version_id")
      .notNull()
      .references(() => questionVersions.id, { onDelete: "cascade" }),
    // Null means the athlete explicitly skipped an optional question.
    answer: text("answer"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("question_answers_user_id_question_version_id_idx").on(
      table.userId,
      table.questionVersionId,
    ),
    check(
      "question_answers_answer_check",
      sql`${table.answer} is null or length(btrim(${table.answer})) > 0`,
    ),
  ],
);

export type QuestionAnswerRow = typeof questionAnswers.$inferSelect;
export type NewQuestionAnswer = typeof questionAnswers.$inferInsert;

/**
 * Survey answers the coach has not seen yet. Each row snapshots the current
 * question wording, the athlete's new answer (or skip), and the earlier wording
 * and answer when the question was revised or edited. The next successful season
 * refresh consumes these rows and clears them.
 */
export const coachingSurveyAdjustments = pgTable(
  "coaching_survey_adjustments",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    previousQuestion: text("previous_question"),
    // Null means the athlete explicitly skipped an optional question.
    answer: text("answer"),
    previousAnswer: text("previous_answer"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("coaching_survey_adjustments_user_id_created_at_idx").on(
      table.userId,
      table.createdAt,
    ),
    check(
      "coaching_survey_adjustments_question_check",
      sql`length(btrim(${table.question})) > 0`,
    ),
    check(
      "coaching_survey_adjustments_answer_check",
      sql`${table.answer} is null or length(btrim(${table.answer})) > 0`,
    ),
    check(
      "coaching_survey_adjustments_previous_answer_check",
      sql`${table.previousAnswer} is null or length(btrim(${table.previousAnswer})) > 0`,
    ),
  ],
);

export type CoachingSurveyAdjustmentRow =
  typeof coachingSurveyAdjustments.$inferSelect;
export type NewCoachingSurveyAdjustment =
  typeof coachingSurveyAdjustments.$inferInsert;

/**
 * One dated goal or event the athlete stated in their own words, such as a
 * race, a sportive, a trip, or a dated target. The coach reads the athlete's
 * text and replaces the whole list on each successful reading, so an event the
 * athlete edits out of a comment disappears. The calendar, the Week and Day
 * tabs, and the plan prompts all read this table.
 */
export const athleteEvents = pgTable(
  "athlete_events",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    startDate: text("start_date").notNull(),
    /** The last day of a multi-day event; null for a one-day event. */
    endDate: text("end_date"),
    /** A short name the athlete would recognise, such as "Oslo Marathon". */
    title: text("title").notNull(),
    /** `race`, `event`, `trip`, or `goal`. */
    kind: text("kind", { enum: ATHLETE_EVENT_KINDS }).notNull(),
    /** The athlete-text entry that produced the event, when one did. */
    readingSource: text("reading_source"),
    ...timestamps,
  },
  (table) => [
    index("athlete_events_user_id_start_date_idx").on(
      table.userId,
      table.startDate,
    ),
    check("athlete_events_title_check", sql`length(btrim(${table.title})) > 0`),
    check(
      "athlete_events_kind_check",
      sqlInList(table.kind, ATHLETE_EVENT_KINDS),
    ),
    check(
      "athlete_events_date_check",
      sql`${table.endDate} is null or ${table.endDate} >= ${table.startDate}`,
    ),
  ],
);

export type AthleteEventRow = typeof athleteEvents.$inferSelect;
export type NewAthleteEvent = typeof athleteEvents.$inferInsert;

/**
 * How far the athlete reading has consumed the athlete's own text. The
 * watermark is separate from the plan's input timestamp so a skipped or failed
 * reading is retried and the plan's acknowledgement is not mistaken for a read.
 */
export const athleteReadingState = pgTable("athlete_reading_state", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** The newest athlete-text timestamp a successful reading consumed. */
  watermark: timestamp("watermark", { withTimezone: true }),
  /** When a full-history reconciliation last completed. */
  lastFullReadAt: timestamp("last_full_read_at", { withTimezone: true }),
  ...timestamps,
});

export type AthleteReadingStateRow = typeof athleteReadingState.$inferSelect;
export type NewAthleteReadingState = typeof athleteReadingState.$inferInsert;

/**
 * An activity manually recorded by the athlete, e.g. a workout not captured by
 * Garmin. Kept intentionally simple: a date and free text.
 */
export const manualActivities = pgTable(
  "manual_activities",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Manual entries are always recorded by the athlete. */
    source: text("source").notNull().default("manual"),
    startDate: text("start_date").notNull(),
    details: text("details").notNull(),
    // Coach-estimated training stress for this entry, derived from the free-text
    // details when it is saved. Null until it has been estimated.
    estimatedTss: integer("estimated_tss"),
    ...timestamps,
  },
  (table) => [
    index("manual_activities_user_id_idx").on(table.userId),
    check(
      "manual_activities_start_date_check",
      sql`length(${table.startDate}) = 10`,
    ),
    check(
      "manual_activities_details_check",
      sql`length(btrim(${table.details})) > 0`,
    ),
  ],
);

export type ManualActivityRow = typeof manualActivities.$inferSelect;
export type NewManualActivity = typeof manualActivities.$inferInsert;

/**
 * An activity the athlete removed from their coaching view. Imported activities
 * are re-synced from Garmin on every visit, so deleting one records a tombstone
 * rather than touching the source. Manual activities are deleted from
 * `manual_activities`; their tombstone preserves a timestamp that tells plan
 * generation the athlete's inputs changed.
 */
export const activityDeletions = pgTable(
  "activity_deletions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    source: text("source", { enum: ACTIVITY_DELETION_SOURCES }).notNull(),
    activityId: text("activity_id").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("activity_deletions_user_id_source_activity_id_idx").on(
      table.userId,
      table.source,
      table.activityId,
    ),
    check(
      "activity_deletions_source_check",
      sqlInList(table.source, ACTIVITY_DELETION_SOURCES),
    ),
  ],
);

export type ActivityDeletionRow = typeof activityDeletions.$inferSelect;
export type NewActivityDeletion = typeof activityDeletions.$inferInsert;

/**
 * A comment the athlete added to an activity (synced or manual). The activity id
 * is stored as text so both Garmin's numeric ids and manual ids can be used.
 */
export const activityComments = pgTable(
  "activity_comments",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    activityId: text("activity_id").notNull(),
    comment: text("comment").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("activity_comments_user_id_activity_id_idx").on(
      table.userId,
      table.activityId,
    ),
  ],
);

export type ActivityCommentRow = typeof activityComments.$inferSelect;
export type NewActivityComment = typeof activityComments.$inferInsert;

/**
 * Activities the athlete marked as reviewed with "No comment". Reviews are a
 * UI acknowledgement only and deliberately do not influence the plan.
 */
export const activityReviews = pgTable(
  "activity_reviews",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    activityId: text("activity_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("activity_reviews_user_id_activity_id_idx").on(
      table.userId,
      table.activityId,
    ),
  ],
);

export type ActivityReviewRow = typeof activityReviews.$inferSelect;
export type NewActivityReview = typeof activityReviews.$inferInsert;

/**
 * A general note the athlete added for a specific week (e.g. "won't train on
 * Thursday"). The note applies to the week starting on `weekStartDate`.
 */
export const weeklyNotes = pgTable(
  "weekly_notes",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    weekStartDate: text("week_start_date").notNull(),
    note: text("note").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("weekly_notes_user_id_week_start_date_idx").on(
      table.userId,
      table.weekStartDate,
    ),
  ],
);

export type WeeklyNoteRow = typeof weeklyNotes.$inferSelect;
export type NewWeeklyNote = typeof weeklyNotes.$inferInsert;

/**
 * The coach's latest short reply to an athlete input: a comment on an activity,
 * a weekly note, or a manual activity. `target` is the activity id, the week
 * start date, or the manual activity id depending on `kind`. One row per input,
 * replaced when the athlete adds a newer reply.
 */
export const coachReplies = pgTable(
  "coach_replies",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: COACH_REPLY_KINDS }).notNull(),
    target: text("target").notNull(),
    reply: text("reply").notNull(),
    model: text("model").notNull(),
    // The coach's judgement that this input changes the plan. The reply routes
    // use it to skip a plan run, and the plan loader uses it to tell a refresh
    // from context only. The scope says how far the change reaches; the boolean
    // is its `scope !== "none"` form.
    planChangeNeeded: boolean("plan_change_needed").notNull().default(false),
    planChangeScope: text("plan_change_scope", { enum: PLAN_CHANGE_SCOPES })
      .notNull()
      .default("none"),
    /** The input sources this reply used, for provenance queries. */
    sources: jsonb("sources").$type<AiInputSource[]>().notNull().default([]),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("coach_replies_user_id_kind_target_idx").on(
      table.userId,
      table.kind,
      table.target,
    ),
    check("coach_replies_kind_check", sqlInList(table.kind, COACH_REPLY_KINDS)),
    check(
      "coach_replies_plan_change_scope_check",
      sqlInList(table.planChangeScope, PLAN_CHANGE_SCOPES),
    ),
  ],
);

export type CoachReplyRow = typeof coachReplies.$inferSelect;
export type NewCoachReply = typeof coachReplies.$inferInsert;

/**
 * The coach's summary of a completed week or block, with the athlete's comment
 * and a UI acknowledgement. Weeks and blocks are replaced as the plan advances,
 * so the review is stored separately as a lightweight history.
 */
export const periodReviews = pgTable(
  "period_reviews",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: PERIOD_REVIEW_KINDS }).notNull(),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    model: text("model").notNull(),
    promptVersion: integer("prompt_version").notNull(),
    /** The athlete's comment on the review, if any. */
    comment: text("comment"),
    /** The athlete dismissed the review with "No comment". */
    reviewed: boolean("reviewed").notNull().default(false),
    /** The input sources this review used, for provenance queries. */
    sources: jsonb("sources").$type<AiInputSource[]>().notNull().default([]),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("period_reviews_user_id_kind_start_date_idx").on(
      table.userId,
      table.kind,
      table.startDate,
    ),
    check(
      "period_reviews_kind_check",
      sqlInList(table.kind, PERIOD_REVIEW_KINDS),
    ),
    check(
      "period_reviews_comment_check",
      sql`${table.comment} is null or length(btrim(${table.comment})) > 0`,
    ),
  ],
);

export type PeriodReviewRow = typeof periodReviews.$inferSelect;
export type NewPeriodReview = typeof periodReviews.$inferInsert;

/**
 * One clarification question the coach asked the athlete. Only the newest
 * unanswered question is shown at a time; answered questions keep the coach's
 * reply for the season review.
 */
export const coachQuestions = pgTable(
  "coach_questions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    /** The activity id the question is about, when the prompt names one. */
    target: text("target"),
    /** The prompt kind that produced the question, for admin diagnostics. */
    sourceKind: text("source_kind").notNull(),
    model: text("model").notNull(),
    /** The athlete's answer, null while the question is pending. */
    answer: text("answer"),
    /** The coach's reply after the athlete answers. */
    reply: text("reply"),
    replyModel: text("reply_model"),
    /** The input sources this question used, for provenance queries. */
    sources: jsonb("sources").$type<AiInputSource[]>().notNull().default([]),
    ...timestamps,
    answeredAt: timestamp("answered_at", { withTimezone: true }),
  },
  (table) => [
    index("coach_questions_user_id_created_at_idx").on(
      table.userId,
      table.createdAt,
    ),
    // An account has at most one pending question. The partial index backs the
    // dashboard's "newest unanswered" read and makes the rule a database
    // constraint rather than only a convention in the write path.
    uniqueIndex("coach_questions_user_id_pending_idx")
      .on(table.userId)
      .where(sql`${table.answer} is null`),
    check(
      "coach_questions_question_check",
      sql`length(btrim(${table.question})) > 0`,
    ),
    check(
      "coach_questions_answer_check",
      sql`${table.answer} is null or length(btrim(${table.answer})) > 0`,
    ),
    check(
      "coach_questions_reply_check",
      sql`${table.reply} is null or length(btrim(${table.reply})) > 0`,
    ),
    check(
      "coach_questions_source_kind_check",
      sqlInList(table.sourceKind, LLM_PROMPT_KINDS),
    ),
  ],
);

export type CoachQuestionRow = typeof coachQuestions.$inferSelect;
export type NewCoachQuestion = typeof coachQuestions.$inferInsert;

/**
 * The athlete's current four-level coach plan. One row per user; a regeneration
 * replaces the stored JSON while keeping the previous plan visible until the
 * new one is ready. The date columns duplicate values inside the JSON so the
 * pending/staleness checks can be done without parsing and are easy to index.
 */
export const coachPlans = pgTable(
  "coach_plans",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    season: jsonb("season").$type<SeasonPlan>().notNull(),
    block: jsonb("block").$type<BlockPlan>().notNull(),
    week: jsonb("week").$type<WeekPlan>().notNull(),
    today: jsonb("today").$type<DayPlan>().notNull(),
    /** Suggested session for tomorrow; shown after 18:00 local time. */
    tomorrow: jsonb("tomorrow").$type<DayPlan | null>(),
    /** The week containing tomorrow once it has crossed the current week. */
    nextWeek: jsonb("next_week").$type<WeekPlan | null>(),
    /** The block containing tomorrow once it has crossed the current block. */
    nextBlock: jsonb("next_block").$type<BlockPlan | null>(),
    /**
     * The athlete's diet goal and the coach's judgement of the weight trend.
     * Null on plans stored before diet coaching.
     */
    diet: jsonb("diet").$type<DietPlan | null>(),
    /** The input sources this plan used, for provenance queries. */
    sources: jsonb("sources").$type<AiInputSource[]>().notNull().default([]),
    dayDate: text("day_date").notNull(),
    weekStartDate: text("week_start_date").notNull(),
    blockStartDate: text("block_start_date").notNull(),
    blockEndDate: text("block_end_date").notNull(),
    seasonStartDate: text("season_start_date").notNull(),
    seasonEndDate: text("season_end_date").notNull(),
    // The newest question-answer timestamp included in this plan. A newer answer
    // makes the plan stale and triggers a regeneration.
    answersUpdatedAt: timestamp("answers_updated_at", { withTimezone: true }),
    // The newest activity-comment, manual-activity, weekly-note, week-review,
    // or block-review timestamp included in this plan. A newer input triggers a
    // revision of the affected levels without discarding the existing plan.
    coachingInputsUpdatedAt: timestamp("coaching_inputs_updated_at", {
      withTimezone: true,
    }),
    // The newest activity analysis included in this plan. A newer analysis
    // means an imported activity has not reached the plan yet, even if the
    // plan was saved later while the activity sync was still running.
    activitiesUpdatedAt: timestamp("activities_updated_at", {
      withTimezone: true,
    }),
    generatedAt: timestamp("generated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("coach_plans_user_id_idx").on(table.userId)],
);

export type CoachPlanRow = typeof coachPlans.$inferSelect;
export type NewCoachPlan = typeof coachPlans.$inferInsert;

/**
 * The planned time and training stress for one Monday-start week, kept after
 * the week leaves the stored plan. The plan only carries the current and next
 * week, so without this record a completed week would lose the plan it was
 * measured against. The row is rewritten whenever a plan covering the week is
 * saved.
 */
export const planWeekTotals = pgTable(
  "plan_week_totals",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    weekStartDate: text("week_start_date").notNull(),
    plannedMinutes: integer("planned_minutes").notNull(),
    plannedTss: integer("planned_tss").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("plan_week_totals_user_id_week_start_date_idx").on(
      table.userId,
      table.weekStartDate,
    ),
    check("plan_week_totals_minutes_check", sql`${table.plannedMinutes} >= 0`),
    check("plan_week_totals_tss_check", sql`${table.plannedTss} >= 0`),
  ],
);

export type PlanWeekTotalsRow = typeof planWeekTotals.$inferSelect;
export type NewPlanWeekTotals = typeof planWeekTotals.$inferInsert;

/**
 * The coach's estimated calorie requirement for one day, kept after the day
 * leaves the stored plan. The plan only carries the current and next week, so
 * without this record the Diet and Fitness pages could not show the target the
 * athlete was following earlier. The row is rewritten whenever a plan covering
 * the day is saved.
 */
export const planDayCalories = pgTable(
  "plan_day_calories",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    caloriesKcal: integer("calories_kcal").notNull(),
    /** The coach's base-metabolism estimate for the day, when it supplied one. */
    basalMetabolismKcal: integer("basal_metabolism_kcal"),
    /** The extra calories the planned session burns, when known. */
    workoutCaloriesKcal: integer("workout_calories_kcal"),
    /** The planned deficit; negative for a planned surplus. */
    dietDeficitKcal: integer("diet_deficit_kcal"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("plan_day_calories_user_id_date_idx").on(
      table.userId,
      table.date,
    ),
    check("plan_day_calories_date_check", sql`length(${table.date}) = 10`),
    check("plan_day_calories_kcal_check", sql`${table.caloriesKcal} >= 0`),
    check(
      "plan_day_calories_basal_check",
      sql`${table.basalMetabolismKcal} IS NULL OR ${table.basalMetabolismKcal} >= 0`,
    ),
    check(
      "plan_day_calories_workout_check",
      sql`${table.workoutCaloriesKcal} IS NULL OR ${table.workoutCaloriesKcal} >= 0`,
    ),
  ],
);

export type PlanDayCaloriesRow = typeof planDayCalories.$inferSelect;
export type NewPlanDayCalories = typeof planDayCalories.$inferInsert;

/**
 * Per-user generation status used by the UI to show progress while the coach is
 * thinking. A single row is upserted; `begin` refuses to start a second run
 * while the status is `running`.
 */
export const planGenerations = pgTable(
  "plan_generations",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status", { enum: PLAN_GENERATION_STATUSES })
      .notNull()
      .default("idle"),
    /** Identifies the run that currently owns this row. */
    runId: text("run_id"),
    step: text("step"),
    /** Stable step key used to learn how long this step takes. */
    stepId: text("step_id"),
    progress: integer("progress").notNull().default(0),
    /** Percentage the current step moves towards while it runs. */
    progressEnd: integer("progress_end").notNull().default(100),
    /** When the current step began; heartbeats only touch `updated_at`. */
    stepStartedAt: timestamp("step_started_at", { withTimezone: true }),
    /** Expected duration of the current step, copied from its learned average. */
    stepExpectedMs: integer("step_expected_ms").notNull().default(0),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("plan_generations_user_id_idx").on(table.userId),
    check(
      "plan_generations_status_check",
      sqlInList(table.status, PLAN_GENERATION_STATUSES),
    ),
    check(
      "plan_generations_progress_check",
      sql`${table.progress} >= 0 and ${table.progress} <= 100`,
    ),
    check(
      "plan_generations_progress_end_check",
      sql`${table.progressEnd} >= 0 and ${table.progressEnd} <= 100`,
    ),
  ],
);

export type PlanGenerationRow = typeof planGenerations.$inferSelect;
export type NewPlanGeneration = typeof planGenerations.$inferInsert;

/**
 * Learned duration of each generation step. The first observation is used as
 * is; later ones update the average. Shared by all users, because it is a
 * display heuristic rather than a per-account setting.
 */
export const planGenerationStepDurations = pgTable(
  "plan_generation_step_durations",
  {
    stepId: text("step_id").primaryKey(),
    averageMs: integer("average_ms").notNull(),
    samples: integer("samples").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "plan_generation_step_durations_average_check",
      sql`${table.averageMs} > 0`,
    ),
  ],
);

export type PlanGenerationStepDurationRow =
  typeof planGenerationStepDurations.$inferSelect;
