import { z } from "zod";

/**
 * The wording version of the public terms of service. Changing the terms in a
 * way that matters bumps this; athletes who accepted an older version are asked
 * to accept again on their next visit.
 */
export const TERMS_VERSION = "terms-2026-12-26";

/** One account's recorded terms acceptance state. */
export const termsAcceptanceSchema = z.object({
  /** The version the athlete accepted, if any. */
  version: z.string().nullable(),
  acceptedAt: z.string().datetime().nullable(),
  /** True only when the accepted version matches the current terms. */
  accepted: z.boolean(),
  /** The version new acceptance is recorded under. */
  requiredVersion: z.string(),
});

export type TermsAcceptance = z.infer<typeof termsAcceptanceSchema>;

/** Whether a stored acceptance covers the current terms. */
export function hasAcceptedTerms(
  terms: {
    version: string | null;
    acceptedAt: Date | string | null;
  },
  requiredVersion = TERMS_VERSION,
): boolean {
  return terms.version === requiredVersion && terms.acceptedAt !== null;
}
