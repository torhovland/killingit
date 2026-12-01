import {
  coachingInputSaveResponseSchema,
  type ActivityCommentRequest,
} from "@killingit/shared";
import type { Context } from "hono";
import { getUser } from "../../auth/middleware.js";
import { conflict, notFound } from "../../http/errors.js";
import type { StoredUser } from "../../users/store.js";
import type { ResolvedCoachingDependencies } from "./dependencies.js";

/** The athlete's comment on one recorded activity. */
export function createCommentHandlers(deps: ResolvedCoachingDependencies) {
  /**
   * Starts the reply-and-plan run the saved comment asks for and returns the
   * save response. Adding and editing share this tail, so the reply contract
   * cannot drift between them.
   */
  async function refreshAfterSave(
    c: Context,
    user: StoredUser,
    activityId: string,
    input: ActivityCommentRequest,
    result: { message: string; editing: boolean },
  ) {
    const { today, activityDate } = input;
    const { message, editing } = result;
    // The request's zone (the device zone when the athlete has not stored one)
    // wins; the stored setting is the fallback for another client.
    const timeZone = input.timezone ?? user.timezone ?? undefined;

    // The comment is newer information than any question the old analysis
    // asked, even when the reply says the workout review still stands.
    try {
      await deps.clearActivityQuestion(user.id, activityId);
    } catch (err) {
      console.error("[coaching] could not clear stale coach questions:", err);
    }

    // The run answers every unanswered comment and then refreshes the plan.
    // Replies are stored before the plan phase, so the dashboard's reply poll
    // shows them while the coach is still thinking about the plan.
    await deps.startRun(deps.coachRunDeps, {
      userId: user.id,
      today,
      timezone: timeZone,
      keepToday: activityDate === today,
      reply: true,
      // An edit can remove a measurement or event, which the reply only sees
      // as text that is no longer there. Re-read the workout with the edited
      // comment so a material reading is not left in place.
      athleteReadingNeeded: editing ? true : undefined,
      reanalyzeActivityIds: editing ? [activityId] : undefined,
    });

    return c.json(
      coachingInputSaveResponseSchema.parse({ message, reply: null }),
    );
  }

  async function reviewed(c: Context, activityId: string) {
    const user = getUser(c);
    await deps.saveReview(user.id, activityId);
    return c.json(
      coachingInputSaveResponseSchema.parse({
        message: "Activity acknowledged",
      }),
    );
  }

  return {
    /** Adds the activity's first comment; a second add is refused. */
    async create(
      c: Context,
      activityId: string,
      input: ActivityCommentRequest,
    ) {
      const user = getUser(c);
      const saved = await deps.createComment(user.id, {
        activityId,
        comment: input.comment,
      });
      if (!saved) {
        return conflict(
          c,
          "This activity already has a comment; edit it instead",
        );
      }
      return refreshAfterSave(c, user, activityId, input, {
        message: "Comment saved",
        editing: false,
      });
    },

    /** Replaces an existing comment; an activity without one is not found. */
    async update(
      c: Context,
      activityId: string,
      input: ActivityCommentRequest,
    ) {
      const user = getUser(c);
      const saved = await deps.updateComment(user.id, {
        activityId,
        comment: input.comment,
      });
      if (!saved) {
        return notFound(c, "This activity has no comment to edit");
      }
      return refreshAfterSave(c, user, activityId, input, {
        message: "Comment updated",
        editing: true,
      });
    },

    reviewed,
  };
}
