import type { AiInputSource } from "@killingit/shared";

/** Returns a stable, de-duplicated list of AI input source kinds. */
export function normalizeSources(
  sources: Iterable<AiInputSource>,
): AiInputSource[] {
  return [...new Set(sources)].sort();
}

/** Maps a stored activity source to its provenance label. */
export function activityAiSource(
  source: string | null | undefined,
): AiInputSource {
  if (source === "upload") {
    return "upload";
  }
  if (source === "manual") {
    return "manual";
  }
  return "garmin";
}

/** Maps a metric or threshold writer to the source kind it came from. */
function metricAiSource(source: string | null | undefined): AiInputSource {
  return source === "garmin" ? "garmin" : "athlete_text";
}

/** Collects source kinds from stored activity rows. */
function activitySources(
  activities: readonly { source?: string | null | undefined }[],
): AiInputSource[] {
  return activities.map((activity) => activityAiSource(activity.source));
}

/** A structural view of the athlete context shared by plan and reply prompts. */
export interface PromptSourceInput {
  activities?: readonly { source?: string | null | undefined }[] | undefined;
  recentActivities?:
    | readonly {
        source?: string | null | undefined;
        summary?: { source?: string | null | undefined };
      }[]
    | undefined;
  manualActivities?: readonly unknown[] | undefined;
  activityComments?: readonly unknown[] | undefined;
  weeklyNote?: string | null | undefined;
  periodReviews?: readonly unknown[] | undefined;
  athleteAnswers?: readonly unknown[] | undefined;
  events?: readonly unknown[] | undefined;
  dailyHealth?: readonly unknown[] | undefined;
  diet?: unknown;
  forecast?: readonly unknown[] | null | undefined;
  thresholds?: readonly { source?: string | null | undefined }[] | undefined;
  ftpHistory?: readonly { source?: string | null | undefined }[] | undefined;
  bodyHistory?:
    | {
        weight?: readonly { source?: string | null | undefined }[];
        bodyFat?: readonly { source?: string | null | undefined }[];
      }
    | undefined;
}

/**
 * Derives the source labels an AI output used from the same athlete context
 * its prompt received.
 */
export function promptSources(input: PromptSourceInput): AiInputSource[] {
  const sources: AiInputSource[] = [];
  if (input.activities !== undefined) {
    sources.push(...activitySources(input.activities));
  }
  if (input.recentActivities !== undefined) {
    sources.push(
      ...activitySources(
        input.recentActivities.map((entry) => entry.summary ?? entry),
      ),
    );
  }
  if ((input.manualActivities?.length ?? 0) > 0) {
    sources.push("manual");
  }
  const athleteText = [
    input.athleteAnswers,
    input.activityComments,
    input.weeklyNote,
    input.periodReviews,
    input.events,
  ];
  if (
    athleteText.some((value) =>
      typeof value === "string" ? value.length > 0 : (value?.length ?? 0) > 0,
    )
  ) {
    sources.push("athlete_text");
  }
  if ((input.dailyHealth?.length ?? 0) > 0) {
    sources.push("garmin");
  }
  if (input.diet !== undefined && input.diet !== null) {
    sources.push("diet");
  }
  if ((input.forecast?.length ?? 0) > 0) {
    sources.push("weather");
  }
  for (const metric of [
    ...(input.thresholds ?? []),
    ...(input.ftpHistory ?? []),
    ...(input.bodyHistory?.weight ?? []),
    ...(input.bodyHistory?.bodyFat ?? []),
  ]) {
    sources.push(metricAiSource(metric.source));
  }
  return normalizeSources(sources);
}

/** Sources for one activity analysis, including its comment when present. */
export function activityAnalysisSources(
  activity: { source?: string | null | undefined },
  hasComment: boolean,
): AiInputSource[] {
  return normalizeSources([
    activityAiSource(activity.source),
    ...(hasComment ? (["athlete_text"] as const) : []),
  ]);
}
