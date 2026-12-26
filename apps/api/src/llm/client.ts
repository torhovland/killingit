import { decrypt } from "../crypto/credentials.js";
import { AthleteFacingError } from "../http/errors.js";
import { dbUserStore, type StoredUser } from "../users/store.js";
import { assertAiConsent, withAiConsent } from "./aiConsent.js";
import { withPromptLogging } from "./callLog.js";
import { llmCredentialsKeyFromEnv } from "./credentials.js";
import { modelAvailability } from "./modelCatalog.js";
import { modelChoiceMessage } from "./modelChoice.js";
import { createOpenRouterProvider, type LlmProvider } from "./openrouter.js";
import { loadLlmSettings, type StoredLlmSettings } from "./store.js";

export type LlmModelRole = "season" | "daily" | "all";

/**
 * Raised when a stored model is retired in the catalog. The message tells the
 * athlete which Settings change fixes it, so it stays visible; see ADR 0038.
 */
export class LlmModelChoiceError extends AthleteFacingError {
  constructor(message: string) {
    super(message);
    this.name = "LlmModelChoiceError";
  }
}

export interface LlmClient {
  provider: LlmProvider;
  apiKey: string;
  seasonModel: string;
  dailyModel: string;
}

async function assertModelUsable(model: string, role: "season" | "daily") {
  const availability = await modelAvailability(model);
  if (availability === "available") return;
  throw new LlmModelChoiceError(modelChoiceMessage(model, role, availability));
}

export interface LoadLlmClientOptions {
  /** Injectable for tests; defaults to the database-backed account store. */
  loadUser?: (userId: number) => Promise<StoredUser | null>;
  /** Injectable for tests; defaults to the database-backed settings store. */
  loadSettings?: (userId: number) => Promise<StoredLlmSettings | null>;
  /** Injectable for tests; defaults to the real OpenRouter provider. */
  provider?: LlmProvider;
}

/**
 * Loads the account's configured provider and decrypts its API key. Returns
 * null when the account has not configured a provider yet. Throws when the
 * stored key cannot be decrypted (a configuration problem the caller should
 * surface), and throws {@link AiConsentRequiredError} when the account has no
 * current consent to send athlete data to an AI provider.
 *
 * The returned provider re-checks consent before every completion attempt, so
 * a multi-step run or retry chain also stops after withdrawal.
 */
export async function loadLlmClient(
  userId: number,
  role: LlmModelRole = "daily",
  options: LoadLlmClientOptions = {},
): Promise<LlmClient | null> {
  const settings = await (options.loadSettings ?? loadLlmSettings)(userId);
  if (!settings) {
    return null;
  }
  const loadUser =
    options.loadUser ?? ((id: number) => dbUserStore.getById(id));
  assertAiConsent(await loadUser(userId));
  const seasonModel = settings.seasonModel;
  const dailyModel = settings.dailyModel;
  if (role === "season" || role === "all") {
    await assertModelUsable(seasonModel, "season");
  }
  if (role === "daily" || role === "all") {
    await assertModelUsable(dailyModel, "daily");
  }
  const keys = await llmCredentialsKeyFromEnv();
  const apiKey = await decrypt(settings.apiKeyEncrypted, keys, userId);
  const logged = withPromptLogging(
    options.provider ?? createOpenRouterProvider(),
    { userId },
  );
  return {
    provider: withAiConsent(logged, { userId, loadUser }),
    apiKey,
    seasonModel,
    dailyModel,
  };
}
