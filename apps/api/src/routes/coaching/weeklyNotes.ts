import {
  coachingInputSaveResponseSchema,
  type PlanDate,
  startOfWeek,
  weeklyNoteRequestSchema,
  weeklyNoteResponseSchema,
} from "@killingit/shared";
import type { Context } from "hono";
import { z } from "zod";
import { getUser } from "../../auth/middleware.js";
import { toCoachAnalysis } from "../../plans/replies.js";
import { replyTo, type ResolvedCoachingDependencies } from "./dependencies.js";

type WeeklyNoteInput = z.infer<typeof weeklyNoteRequestSchema>;

/** The athlete's note about the current training week. */
export function createWeeklyNoteHandlers(deps: ResolvedCoachingDependencies) {
  return {
    async show(c: Context, today: PlanDate) {
      const user = getUser(c);
      const weekStartDate = startOfWeek(today);
      const [note, storedReply] = await Promise.all([
        deps.loadNote(user.id, weekStartDate),
        deps.loadNoteReply(user.id, weekStartDate),
      ]);
      return c.json(
        weeklyNoteResponseSchema.parse({
          note,
          reply: storedReply ? toCoachAnalysis(storedReply) : null,
        }),
      );
    },

    async save(c: Context, input: WeeklyNoteInput) {
      const user = getUser(c);
      const { today, timezone, note } = input;
      // The request's zone wins; the stored setting is the fallback.
      const timeZone = timezone ?? user.timezone ?? undefined;
      const weekStartDate = startOfWeek(today);

      const storedNote = await deps.loadNote(user.id, weekStartDate);
      await deps.saveWeekly(user.id, today, note);
      const { reply: coachReply, athleteReadingNeeded } = await replyTo(
        deps,
        user.id,
        today,
        timeZone,
        {
          kind: "weekly_note",
          weekStartDate,
          note,
        },
      );

      // The run still reads the athlete's text and settles the plan's inputs;
      // the reply's flag decides whether it also pays for a plan completion
      // and whether the text needs the separate athlete reading. An edit can
      // remove a measurement or event, so it always reads.
      await deps.trigger(deps.triggerDeps, {
        userId: user.id,
        today,
        timezone: timeZone,
        athleteReadingNeeded: storedNote === null ? athleteReadingNeeded : true,
      });

      return c.json(
        coachingInputSaveResponseSchema.parse({
          message: "Weekly note saved",
          reply: coachReply,
        }),
      );
    },
  };
}
