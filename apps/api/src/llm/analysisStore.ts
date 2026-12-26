import type { AiInputSource, PlanChangeScope } from "@killingit/shared";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { activityAnalyses, type ActivityAnalysis } from "../db/schema.js";

/** A `general` review of the workout, or a `program` review against the plan. */
export type AnalysisKind = "general" | "program";

export interface StoredAnalysis {
  activityId: number;
  kind: AnalysisKind;
  model: string;
  text: string;
  generatedAt: Date;
  /** The coach judged that this workout changes the plan. */
  planChangeNeeded: boolean;
  /** How far the coach said the change reaches; absent on rows before the scope. */
  planChangeScope?: PlanChangeScope | undefined;
  /** The input sources this analysis used. */
  sources?: AiInputSource[] | undefined;
}

/** Maps one stored analysis row to the shape the API is built from. */
function toStoredAnalysis(row: ActivityAnalysis): StoredAnalysis {
  return {
    activityId: row.activityId,
    kind: row.kind,
    model: row.model,
    text: row.analysis,
    generatedAt: row.updatedAt,
    planChangeNeeded: row.planChangeNeeded,
    planChangeScope: row.planChangeScope,
    sources: row.sources,
  };
}

/**
 * Loads one account's cached analyses for the given activities and kind. The
 * stored text is reused regardless of which model or prompt version produced
 * it: changing either must not re-bill the athlete for an analysis they
 * already have. A newer athlete comment is the only thing that makes an
 * analysis stale, and the caller checks that.
 */
export async function loadAnalyses(
  userId: number,
  activityIds: number[],
  kind: AnalysisKind = "general",
): Promise<Map<number, StoredAnalysis>> {
  if (activityIds.length === 0) {
    return new Map();
  }

  const rows = await db
    .select()
    .from(activityAnalyses)
    .where(
      and(
        eq(activityAnalyses.userId, userId),
        inArray(activityAnalyses.activityId, activityIds),
        eq(activityAnalyses.kind, kind),
      ),
    );

  return new Map(rows.map((row) => [row.activityId, toStoredAnalysis(row)]));
}

/** Inserts or replaces the cached analysis for one activity and kind. */
export async function saveAnalysis(input: {
  userId: number;
  activityId: number;
  kind?: AnalysisKind;
  model: string;
  promptVersion: number;
  text: string;
  planChangeNeeded: boolean;
  planChangeScope: PlanChangeScope;
  sources?: readonly AiInputSource[] | undefined;
}): Promise<StoredAnalysis> {
  const kind = input.kind ?? "general";
  const now = new Date();
  const [row] = await db
    .insert(activityAnalyses)
    .values({
      userId: input.userId,
      activityId: input.activityId,
      kind,
      model: input.model,
      promptVersion: input.promptVersion,
      analysis: input.text,
      planChangeNeeded: input.planChangeNeeded,
      planChangeScope: input.planChangeScope,
      sources: [...(input.sources ?? [])],
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        activityAnalyses.userId,
        activityAnalyses.activityId,
        activityAnalyses.kind,
      ],
      set: {
        model: input.model,
        promptVersion: input.promptVersion,
        analysis: input.text,
        planChangeNeeded: input.planChangeNeeded,
        planChangeScope: input.planChangeScope,
        sources: [...(input.sources ?? [])],
        updatedAt: now,
      },
    })
    .returning();

  if (!row) {
    throw new Error("failed to persist activity analysis");
  }
  return toStoredAnalysis(row);
}
