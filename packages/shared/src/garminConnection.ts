import { z } from "zod";

/**
 * Connection status exposed to the API client for the Garmin integration.
 * Deliberately carries no tokens, Garmin user IDs or other secrets — only
 * whether an encrypted OAuth connection exists and whether this environment
 * has a Garmin OAuth app configured.
 */
export const garminConnectionStatusSchema = z.object({
  connected: z.boolean(),
  /** False in environments without a registered Garmin OAuth app. */
  available: z.boolean().default(true),
});

export type GarminConnectionStatus = z.infer<
  typeof garminConnectionStatusSchema
>;

/** The Garmin authorization URL the browser navigates to. */
export const garminConnectResponseSchema = z.object({
  authorizationUrl: z.string().url(),
});

export type GarminConnectResponse = z.infer<typeof garminConnectResponseSchema>;

/** The code and state Garmin appends to the registered redirect URI. */
export const garminCallbackRequestSchema = z.object({
  code: z.string().min(1),
  state: z.string().min(1),
});

export type GarminCallbackRequest = z.infer<typeof garminCallbackRequestSchema>;

/** Response body of the explicit Garmin-data deletion action. */
export const garminDataDeletionSchema = z.object({ deleted: z.boolean() });

export type GarminDataDeletion = z.infer<typeof garminDataDeletionSchema>;
