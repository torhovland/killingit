import { z } from "zod";
import { TERMS_VERSION, termsAcceptanceSchema } from "./terms.js";

/**
 * The role of an account in this environment. The first account provisioned in
 * a database is an admin; everyone after is a member.
 */
const userRoleSchema = z.enum(["admin", "member"]);

export type UserRole = z.infer<typeof userRoleSchema>;

/**
 * An IANA time zone such as `Europe/Oslo`. A null setting means "use the
 * device's time zone", which lets a user follow their current location.
 */
export const timeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(isIanaTimeZone, "Unknown time zone");

export type TimeZone = z.infer<typeof timeZoneSchema>;

/**
 * The athlete's home location. Decimal degrees in WGS 84; `name` is a label
 * such as "Oslo, Norway" and may be null when the athlete picked a point on the
 * map instead of searching for an address.
 */
const athleteLocationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  name: z.string().trim().max(200).nullable().default(null),
});

export type AthleteLocation = z.infer<typeof athleteLocationSchema>;

/**
 * Body of `PATCH /api/me`. Each setting is optional so the settings page can
 * save one without resending the others, but an empty patch is rejected. Null
 * clears a setting.
 */
export const userSettingsUpdateSchema = z
  .object({
    timezone: timeZoneSchema.nullable().optional(),
    location: athleteLocationSchema.nullable().optional(),
    /** The athlete wants diet advice and a food log on the dashboard. */
    dietAdvice: z.boolean().optional(),
    /** Accepts the current public terms of service; only true is accepted. */
    acceptTerms: z.literal(true).optional(),
  })
  .refine(
    (value) =>
      value.timezone !== undefined ||
      value.location !== undefined ||
      value.dietAdvice !== undefined ||
      value.acceptTerms !== undefined,
    {
      message: "Provide at least one setting",
      path: ["timezone"],
    },
  );

export type UserSettingsUpdate = z.infer<typeof userSettingsUpdateSchema>;

/**
 * The signed-in user as resolved by the API. `sub` is the auth provider's
 * subject; `role` is the application's own authorisation role (never taken
 * from a token claim); `timezone` is the athlete's preferred display zone;
 * `location` is the home location used for weather-aware planning;
 * `dietAdvice` enables the food log and its coaching context.
 */
export const currentUserSchema = z.object({
  sub: z.string(),
  role: userRoleSchema,
  timezone: z.string().nullable().default(null),
  location: athleteLocationSchema.nullable().default(null),
  dietAdvice: z.boolean().default(false),
  /** Whether the athlete accepted the current terms of service. */
  terms: termsAcceptanceSchema.default({
    version: null,
    acceptedAt: null,
    accepted: false,
    requiredVersion: TERMS_VERSION,
  }),
});

export type CurrentUser = z.infer<typeof currentUserSchema>;

/** Whether `value` is an IANA time zone name the runtime understands. */
function isIanaTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
