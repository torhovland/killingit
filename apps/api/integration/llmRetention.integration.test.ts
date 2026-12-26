import "./setup.js";
import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../src/db/index.js";
import { llmCalls, llmCostDaily, llmModels } from "../src/db/schema.js";
import { dbLlmCallSink } from "../src/llm/callStore.js";
import { loadLlmCosts } from "../src/llm/costStore.js";
import { pruneLlmCalls } from "../src/llm/retention.js";
import { dbUserStore } from "../src/users/store.js";
import { setupIntegrationSuite } from "./setup.js";

setupIntegrationSuite();

const MODEL_ID = "test/retention-model";

async function storeCall(
  userId: number,
  createdAt: Date,
  costUsd: number,
): Promise<number> {
  const id = await dbLlmCallSink.start({
    userId,
    kind: "coach_plan",
    provider: "openrouter",
    model: MODEL_ID,
    messages: [{ role: "user", content: "Athlete training prompt" }],
    metadata: {},
  });
  await dbLlmCallSink.finish(id, {
    response: "Plan response",
    error: null,
    usage: {
      promptTokens: 100,
      completionTokens: 20,
      totalTokens: 120,
      costUsd,
    },
    metadata: { responseModel: MODEL_ID },
    durationMs: 10,
  });
  await db.update(llmCalls).set({ createdAt }).where(eq(llmCalls.id, id));
  return id;
}

describe("LLM prompt-log retention", () => {
  it("prunes old prompts and keeps their cost totals without prompt text", async () => {
    const user = await dbUserStore.ensureUser("auth0|retention");
    await db.insert(llmModels).values({
      id: MODEL_ID,
      name: "Retention model",
      promptPricePerMillion: 1,
      completionPricePerMillion: 2,
    });
    const oldId = await storeCall(
      user.id,
      new Date("2026-10-01T10:00:00Z"),
      0.4,
    );
    const recentId = await storeCall(
      user.id,
      new Date("2026-11-20T10:00:00Z"),
      0.1,
    );

    const pruned = await pruneLlmCalls({
      before: new Date("2026-11-01T00:00:00Z"),
    });

    expect(pruned).toBe(1);
    const remaining = await db
      .select({ id: llmCalls.id, messages: llmCalls.messages })
      .from(llmCalls)
      .where(eq(llmCalls.userId, user.id));
    expect(remaining).toEqual([
      {
        id: recentId,
        messages: [{ role: "user", content: "Athlete training prompt" }],
      },
    ]);
    const [rollup] = await db
      .select()
      .from(llmCostDaily)
      .where(eq(llmCostDaily.userId, user.id));
    expect(rollup).toMatchObject({
      day: "2026-10-01",
      model: MODEL_ID,
      kind: "coach_plan",
      costUsd: 0.4,
      calls: 1,
    });
    expect(oldId).toBeGreaterThan(0);

    const costs = await loadLlmCosts(user.id);
    expect(costs.daily).toEqual([
      {
        bucket: "2026-10-01",
        model: MODEL_ID,
        label: "Retention model",
        kind: "coach_plan",
        costUsd: 0.4,
        calls: 1,
      },
      {
        bucket: "2026-11-20",
        model: MODEL_ID,
        label: "Retention model",
        kind: "coach_plan",
        costUsd: 0.1,
        calls: 1,
      },
    ]);
    expect(costs.monthly.map((bucket) => bucket.bucket)).toEqual([
      "2026-10",
      "2026-11",
    ]);

    // Pruning again does not duplicate rolled-up costs.
    expect(
      await pruneLlmCalls({ before: new Date("2026-11-01T00:00:00Z") }),
    ).toBe(0);
    expect(
      (
        await db
          .select()
          .from(llmCostDaily)
          .where(eq(llmCostDaily.userId, user.id))
      )[0]?.calls,
    ).toBe(1);
  });
});
