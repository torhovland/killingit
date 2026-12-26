import { currentUserSchema, userSettingsUpdateSchema } from "@killingit/shared";
import { zValidator } from "../http/validation.js";
import { Hono } from "hono";
import { getAthlete, getUser } from "../auth/middleware.js";
import type { ResolvedAppDependencies } from "../dependencies.js";
import { garminOAuthConfigFromEnv } from "../garmin/config.js";
import { GarminOAuthClient } from "../garmin/oauth.js";
import { revokeGarminConnection } from "../garmin/revoke.js";
import { dbGarminStore } from "../garmin/store.js";
import { exportAccountData } from "../users/export.js";
import type { StoredUser } from "../users/store.js";

function toCurrentUser(sub: string, user: StoredUser) {
  return currentUserSchema.parse({
    sub,
    role: user.role,
    timezone: user.timezone,
    location: user.location,
    dietAdvice: user.dietAdvice,
  });
}

/**
 * Returns the signed-in user with their application role and settings. The
 * account is provisioned by the auth middleware on first sign-in, so the web
 * app learns whether the admin settings page is available.
 */
export function createMeRoute(deps: ResolvedAppDependencies): Hono {
  const users = deps.userStore;
  const exportData = deps.exportAccountData ?? exportAccountData;
  return new Hono()
    .get("/", (c) => {
      const identity = getAthlete(c);
      return c.json(toCurrentUser(identity.sub, getUser(c)));
    })
    .get("/export", async (c) => {
      const user = getUser(c);
      const data = await exportData(user.id);
      const filename = `killing-it-export-${new Date().toISOString().slice(0, 10)}.json`;
      return c.body(JSON.stringify(data, null, 2), 200, {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}"`,
        "cache-control": "no-store",
      });
    })
    .patch("/", zValidator("json", userSettingsUpdateSchema), async (c) => {
      const identity = getAthlete(c);
      const { timezone, location, dietAdvice } = c.req.valid("json");
      const user = await users.updateSettings(identity.sub, {
        timezone,
        location,
        dietAdvice,
      });
      return c.json(toCurrentUser(identity.sub, user));
    })
    .delete("/", async (c) => {
      const identity = getAthlete(c);
      const user = getUser(c);
      await revokeGarminForDeletion(deps, user.id);
      await users.deleteUser(identity.sub);
      // The client signs out after this, so the identity cannot provision the
      // account again on the next request.
      return c.json({ deleted: true });
    });
}

/** Revokes Garmin first; a failed revocation is logged and local deletion continues. */
async function revokeGarminForDeletion(
  deps: ResolvedAppDependencies,
  userId: number,
): Promise<void> {
  const oauth =
    deps.garminOAuthClient !== undefined
      ? deps.garminOAuthClient
      : (() => {
          const config = garminOAuthConfigFromEnv();
          return config === null ? null : new GarminOAuthClient(config);
        })();
  await revokeGarminConnection(userId, {
    store: deps.garminStore ?? dbGarminStore,
    oauth,
    loadKeys: deps.garminCredentialsKey,
    now: deps.now,
  });
}
