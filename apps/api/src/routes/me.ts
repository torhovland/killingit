import {
  AI_CONSENT_VERSION,
  currentUserSchema,
  hasCurrentAiConsent,
  userSettingsUpdateSchema,
} from "@killingit/shared";
import { zValidator } from "../http/validation.js";
import { Hono } from "hono";
import { getAthlete, getUser } from "../auth/middleware.js";
import type { ResolvedAppDependencies } from "../dependencies.js";
import { AiConsentRequiredError } from "../llm/aiConsent.js";
import { cancelRun } from "../plans/runs.js";
import type { StoredUser } from "../users/store.js";

function toCurrentUser(sub: string, user: StoredUser) {
  return currentUserSchema.parse({
    sub,
    role: user.role,
    timezone: user.timezone,
    location: user.location,
    dietAdvice: user.dietAdvice,
    aiConsent: {
      version: user.aiConsent.version,
      consentedAt: user.aiConsent.consentedAt?.toISOString() ?? null,
      withdrawnAt: user.aiConsent.withdrawnAt?.toISOString() ?? null,
      current: hasCurrentAiConsent(user.aiConsent),
      requiredVersion: AI_CONSENT_VERSION,
    },
  });
}

/**
 * Returns the signed-in user with their application role and settings. The
 * account is provisioned by the auth middleware on first sign-in, so the web
 * app learns whether the admin settings page is available.
 */
export function createMeRoute(deps: ResolvedAppDependencies): Hono {
  const users = deps.userStore;
  return new Hono()
    .get("/", (c) => {
      const identity = getAthlete(c);
      return c.json(toCurrentUser(identity.sub, getUser(c)));
    })
    .patch("/", zValidator("json", userSettingsUpdateSchema), async (c) => {
      const identity = getAthlete(c);
      const { timezone, location, dietAdvice, aiConsent } = c.req.valid("json");
      const user = await users.updateSettings(identity.sub, {
        timezone,
        location,
        dietAdvice,
        aiConsent,
      });
      if (aiConsent === false) {
        await cancelActiveRun(deps, user.id);
      }
      return c.json(toCurrentUser(identity.sub, user));
    })
    .delete("/", async (c) => {
      const identity = getAthlete(c);
      await users.deleteUser(identity.sub);
      // The client signs out after this, so the identity cannot provision the
      // account again on the next request.
      return c.json({ deleted: true });
    });
}

/** Withdrawal stops an in-flight run and marks its status so the UI settles. */
async function cancelActiveRun(
  deps: ResolvedAppDependencies,
  userId: number,
): Promise<void> {
  const reason = new AiConsentRequiredError();
  cancelRun(userId, reason);
  try {
    const status = await deps.generationStore.load(userId);
    if (status.status === "running" && status.runId !== null) {
      await deps.generationStore.fail(userId, reason.message, status.runId);
    }
  } catch (err) {
    console.error("[consent] could not settle the cancelled run:", err);
  }
}
