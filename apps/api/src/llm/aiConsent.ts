import { hasCurrentAiConsent } from "@killingit/shared";
import { AthleteFacingError } from "../http/errors.js";
import { dbUserStore, type StoredUser } from "../users/store.js";
import type { LlmProvider } from "./openrouter.js";

/** The athlete-facing reason when AI processing has no current consent. */
const AI_CONSENT_REQUIRED_MESSAGE =
  "Allow AI coaching in Settings before the coach sends your data to OpenRouter.";

/**
 * Raised when athlete data would be sent to an AI provider without current
 * consent. It is athlete-facing because Settings is the fix.
 */
export class AiConsentRequiredError extends AthleteFacingError {
  constructor(message = AI_CONSENT_REQUIRED_MESSAGE) {
    super(message);
    this.name = "AiConsentRequiredError";
  }
}

/** Throws unless the account currently consents to AI processing. */
export function assertAiConsent(user: StoredUser | null): void {
  if (user === null || !hasCurrentAiConsent(user.aiConsent)) {
    throw new AiConsentRequiredError();
  }
}

export interface AiConsentCheckOptions {
  userId: number;
  /** Injectable for tests; defaults to the database-backed account store. */
  loadUser?: (userId: number) => Promise<StoredUser | null>;
}

/** Re-reads the account and throws when its consent is missing or withdrawn. */
async function checkAiConsent(options: AiConsentCheckOptions): Promise<void> {
  const loadUser =
    options.loadUser ?? ((id: number) => dbUserStore.getById(id));
  assertAiConsent(await loadUser(options.userId));
}

/**
 * Wraps a provider so every completion attempt re-checks the athlete's consent
 * immediately before the request is sent. A multi-step plan run, a retry
 * chain, a repair turn or a food analysis therefore stops as soon as consent is
 * withdrawn, without sending another prompt.
 */
export function withAiConsent(
  provider: LlmProvider,
  options: AiConsentCheckOptions,
): LlmProvider {
  const check = () => checkAiConsent(options);
  return {
    id: provider.id,
    listModels: () => provider.listModels(),
    validateKey: (apiKey) => provider.validateKey(apiKey),
    async complete(request) {
      await check();
      return provider.complete(request);
    },
    ...(provider.completeDetailed === undefined
      ? {}
      : {
          async completeDetailed(request) {
            await check();
            return provider.completeDetailed!(request);
          },
        }),
  };
}
