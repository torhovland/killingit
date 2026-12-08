import "./setup.js";
import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../src/db/index.js";
import { llmModels } from "../src/db/schema.js";
import {
  dbLlmCallSink,
  getLlmCall,
  listLlmCalls,
} from "../src/llm/callStore.js";
import { dbUserStore } from "../src/users/store.js";
import { setupIntegrationSuite } from "./setup.js";

setupIntegrationSuite();

const MODEL_ID = "openrouter/context-model";
const USAGE = { promptTokens: 100, completionTokens: 20, totalTokens: 120 };

async function seedModel(contextLength: number | null): Promise<void> {
  await db.insert(llmModels).values({
    id: MODEL_ID,
    name: "Context model",
    contextLength,
  });
}

async function startCall(userId: number, model = MODEL_ID): Promise<number> {
  return dbLlmCallSink.start({
    userId,
    kind: "other",
    provider: "openrouter",
    model,
    messages: [{ role: "user", content: "Plan my week." }],
    metadata: {},
  });
}

async function finishCall(id: number): Promise<void> {
  await dbLlmCallSink.finish(id, {
    response: "Here is the plan.",
    error: null,
    usage: USAGE,
    metadata: {},
    durationMs: 12,
  });
}

describe("LLM call context usage", () => {
  it("snapshots the model's window and reports the total tokens", async () => {
    const user = await dbUserStore.ensureUser("auth0|llm-context");
    await seedModel(200_000);

    const id = await startCall(user.id);
    await finishCall(id);

    const [summary] = await listLlmCalls(10, 0);
    expect(summary?.contextLength).toBe(200_000);
    expect(summary?.totalTokens).toBe(120);

    const detail = await getLlmCall(id);
    expect(detail?.contextLength).toBe(200_000);
    expect(detail?.totalTokens).toBe(120);
    expect(detail?.usage?.totalTokens).toBe(120);
  });

  it("keeps the window the call was logged with after the catalog changes", async () => {
    const user = await dbUserStore.ensureUser("auth0|llm-context-snapshot");
    await seedModel(200_000);

    const id = await startCall(user.id);
    await db
      .update(llmModels)
      .set({ contextLength: 400_000 })
      .where(eq(llmModels.id, MODEL_ID));
    await finishCall(id);

    const [summary] = await listLlmCalls(10, 0);
    expect(summary?.contextLength).toBe(200_000);
  });

  it("leaves the window null when the model is not in the catalog", async () => {
    const user = await dbUserStore.ensureUser("auth0|llm-context-missing");

    const id = await startCall(user.id, "openrouter/missing-model");
    await finishCall(id);

    const [summary] = await listLlmCalls(10, 0);
    expect(summary?.contextLength).toBeNull();
    expect(summary?.totalTokens).toBe(120);
  });

  it("reports the window before the provider settles and no total yet", async () => {
    const user = await dbUserStore.ensureUser("auth0|llm-context-pending");
    await seedModel(200_000);

    await startCall(user.id);

    const [summary] = await listLlmCalls(10, 0);
    expect(summary?.contextLength).toBe(200_000);
    expect(summary?.totalTokens).toBeNull();
    expect(summary?.pending).toBe(true);
  });
});
