import type { PlanChangeScope } from "@killingit/shared";
import type { LlmProvider } from "./openrouter.js";
import { resolvePlanChange } from "./coachResult.js";
import {
  buildCoachReplyMessages,
  type CoachReplyPromptInput,
} from "./coachReplyPrompt.js";
import { readCoachReplyText } from "./coachReplyText.js";
import { completeWithFallbacks } from "./resilientCompletion.js";
import { COACH_REPLY_TEMPERATURE } from "./sampling.js";

export interface CoachReplyCredentials {
  apiKey: string;
  model: string;
  /** Cancels the completion when a newer coach run starts. */
  signal?: AbortSignal;
}

/** A short coach reply and the signals the same completion returned. */
export interface CoachReplyOutcome {
  text: string;
  planChangeNeeded: boolean;
  planChangeScope: PlanChangeScope;
  /** True when the input may contain a measurement or a dated event. */
  athleteReadingNeeded: boolean;
  /** True when a comment changes how its recorded workout should be read. */
  analysisRegenerationNeeded: boolean;
}

/**
 * Asks the provider for a short reply to an athlete input. The reply carries
 * the coach's judgement of whether the input changes the plan, so the refresh
 * decision costs no extra completion. A model that ignores the JSON contract
 * still produces a reply; the flag then defaults to true so a needed refresh is
 * never silently dropped.
 */
export async function generateCoachReply(
  provider: LlmProvider,
  credentials: CoachReplyCredentials,
  input: CoachReplyPromptInput,
  kind: "coach_reply" | "coaching_question",
): Promise<CoachReplyOutcome> {
  const reply = readCoachReplyText(
    await completeWithFallbacks(
      provider,
      credentials,
      buildCoachReplyMessages(input),
      {
        // Brief text; leave room for reasoning tokens on reasoning models.
        maxTokens: 1024,
        temperature: COACH_REPLY_TEMPERATURE,
        kind,
      },
    ),
  );
  // A one-off question is a conversation only, whatever the model returns.
  if (kind === "coaching_question") {
    return {
      text: reply.text,
      planChangeNeeded: false,
      planChangeScope: "none",
      // A one-off question never starts a run or stores the answer.
      athleteReadingNeeded: false,
      analysisRegenerationNeeded: false,
    };
  }
  // A response without a usable envelope still shows its text and fails open
  // to the widest change, exactly as the old parse-failure fallback did. A
  // missing reading signal also fails open; a missing analysis signal does not
  // re-bill the workout review.
  return {
    text: reply.text.trim(),
    ...resolvePlanChange(reply),
    athleteReadingNeeded: reply.athleteReadingNeeded ?? true,
    analysisRegenerationNeeded: reply.analysisRegenerationNeeded ?? false,
  };
}
