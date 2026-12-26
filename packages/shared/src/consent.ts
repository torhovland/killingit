import { z } from "zod";

/**
 * The wording version of the AI-processing consent. Bump this whenever the
 * consent text changes in a way that matters to the athlete, such as a new
 * purpose or type of recipient; an athlete who consented to an older version is
 * asked again before their next AI call.
 */
export const AI_CONSENT_VERSION = "ai-2026-12-26-1";

/**
 * The exact consent text shown in Settings and described in the privacy
 * policy. It names OpenRouter and the selected model provider as recipients and
 * states how consent is withdrawn.
 */
export const AI_CONSENT_TEXT =
  "Allow Killing It to send my training, health, notes, meals and location-based weather data to OpenRouter and the AI model provider selected for each request, so the AI coach can generate and revise plans, analyses, replies, reviews and food estimates. I can withdraw this consent at any time in Settings; withdrawal takes effect immediately and stops any coach run in progress. Activities, the calendar and fitness charts keep working without it.";

/** One account's current AI-processing consent state. */
export const aiConsentSchema = z.object({
  /** The wording version the athlete currently consents to, if any. */
  version: z.string().nullable(),
  consentedAt: z.string().datetime().nullable(),
  withdrawnAt: z.string().datetime().nullable(),
  /** True only when the stored consent matches the current wording version. */
  current: z.boolean(),
  /** The version new consent is recorded under. */
  requiredVersion: z.string(),
});

export type AiConsent = z.infer<typeof aiConsentSchema>;

/** Whether a stored consent record allows AI processing now. */
export function hasCurrentAiConsent(
  consent: {
    version: string | null;
    consentedAt: Date | string | null;
    withdrawnAt: Date | string | null;
  },
  requiredVersion = AI_CONSENT_VERSION,
): boolean {
  return (
    consent.version === requiredVersion &&
    consent.consentedAt !== null &&
    consent.withdrawnAt === null
  );
}
