import { lt, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { llmCalls, llmCostDaily, llmModels } from "../db/schema.js";
import { rollUpLlmCosts } from "./costStore.js";

/** How long prompt text is kept before only aggregate cost totals remain. */
const LLM_CALL_RETENTION_DAYS = 30;

const RETENTION_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** The cutoff before which prompt log rows are pruned. */
function llmCallRetentionCutoff(
  now: Date = new Date(),
  days: number = LLM_CALL_RETENTION_DAYS,
): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

/**
 * Rolls up and deletes prompt-log rows older than the retention cutoff. The
 * delete and the cost roll-up share one transaction, so a failure keeps the
 * prompt rows and a retry cannot double-count the cost.
 */
export async function pruneLlmCalls(
  options: {
    before?: Date;
  } = {},
): Promise<number> {
  const cutoff = options.before ?? llmCallRetentionCutoff();
  return db.transaction(async (tx) => {
    const deleted = await tx
      .delete(llmCalls)
      .where(lt(llmCalls.createdAt, cutoff))
      .returning({
        userId: llmCalls.userId,
        createdAt: llmCalls.createdAt,
        kind: llmCalls.kind,
        model: llmCalls.model,
        usage: llmCalls.usage,
        metadata: llmCalls.metadata,
      });
    if (deleted.length === 0) {
      return 0;
    }
    const models = await tx
      .select({
        id: llmModels.id,
        name: llmModels.name,
        promptPricePerMillion: llmModels.promptPricePerMillion,
        completionPricePerMillion: llmModels.completionPricePerMillion,
      })
      .from(llmModels);
    const rollups = rollUpLlmCosts(deleted, models);
    const now = new Date();
    for (const rollup of rollups) {
      await tx
        .insert(llmCostDaily)
        .values({
          userId: rollup.userId,
          day: rollup.day,
          model: rollup.model,
          kind: rollup.kind,
          costUsd: rollup.costUsd,
          calls: rollup.calls,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            llmCostDaily.userId,
            llmCostDaily.day,
            llmCostDaily.model,
            llmCostDaily.kind,
          ],
          set: {
            costUsd: sql`${llmCostDaily.costUsd} + excluded.cost_usd`,
            calls: sql`${llmCostDaily.calls} + excluded.calls`,
            updatedAt: now,
          },
        });
    }
    return deleted.length;
  });
}

/**
 * Starts the background prompt-log retention pass. The first pass runs
 * immediately; later passes run periodically before the server exits or the
 * timer becomes irrelevant, and never keep the process alive by themselves.
 */
export interface LlmRetentionOptions {
  intervalMs?: number | undefined;
  /** Injectable for tests; defaults to the real prune transaction. */
  prune?: (() => Promise<number>) | undefined;
}

export function startLlmCallRetention(
  options: LlmRetentionOptions = {},
): ReturnType<typeof setInterval> {
  const intervalMs = options.intervalMs ?? RETENTION_INTERVAL_MS;
  const prune = options.prune ?? (() => pruneLlmCalls());
  const run = (): void => {
    void prune()
      .then((count) => {
        if (count > 0) {
          console.log(`[llm-retention] pruned ${count} expired prompt rows`);
        }
      })
      .catch((err: unknown) => {
        console.error("[llm-retention] could not prune prompt rows:", err);
      });
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return timer;
}
