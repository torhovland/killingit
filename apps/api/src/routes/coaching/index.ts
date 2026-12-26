import {
  activityCommentRequestSchema,
  coachQuestionAnswerRequestSchema,
  idParamSchema,
  manualActivityRequestSchema,
  periodReviewCommentRequestSchema,
  quickQuestionRequestSchema,
  weeklyNoteRequestSchema,
} from "@killingit/shared";
import { zValidator } from "../../http/validation.js";
import { Hono } from "hono";
import type { ResolvedAppDependencies } from "../../dependencies.js";
import {
  todayQuerySchema,
  todayWithTimezoneQuerySchema,
} from "../../http/query.js";
import { createActivityUploadHandler } from "./activityUpload.js";
import { createCoachQuestionHandlers } from "./coachQuestions.js";
import { createCommentHandlers } from "./comments.js";
import { resolveCoachingDependencies } from "./dependencies.js";
import {
  activityFeedQuerySchema,
  cachedActivityFeedQuerySchema,
  createFeedHandlers,
} from "./feed.js";
import { createManualActivityHandlers } from "./manualActivities.js";
import { createReviewHandlers } from "./reviews.js";
import { activityIdParamSchema, reviewParamSchema } from "./schemas.js";
import { createWeeklyNoteHandlers } from "./weeklyNotes.js";

/**
 * Coaching routes (ADR 0004). Syncs the signed-in athlete's Garmin activities,
 * analyses the most recent ones with the configured LLM, and returns activity
 * data plus cached-or-fresh coach analysis. Also accepts activity comments and
 * manual activity logs, replies to them briefly, and triggers a plan revision
 * when the plan is already established.
 */
export function createCoachingRoute(deps: ResolvedAppDependencies): Hono {
  const resolved = resolveCoachingDependencies(deps);
  const feed = createFeedHandlers(resolved);
  const comments = createCommentHandlers(resolved);
  const reviews = createReviewHandlers(resolved);
  const manual = createManualActivityHandlers(resolved);
  const upload = createActivityUploadHandler(resolved);
  const questions = createCoachQuestionHandlers(resolved);
  const notes = createWeeklyNoteHandlers(resolved);

  return new Hono()
    .get(
      "/activities/cached",
      zValidator("query", cachedActivityFeedQuerySchema),
      async (c) => feed.cached(c, c.req.valid("query")),
    )
    .get(
      "/activities",
      zValidator("query", activityFeedQuerySchema),
      async (c) => feed.activities(c, c.req.valid("query")),
    )
    .post(
      "/activities/upload",
      zValidator("query", todayWithTimezoneQuerySchema),
      async (c) => upload.upload(c, c.req.valid("query")),
    )
    .post(
      "/activities/:activityId/comments",
      zValidator("param", activityIdParamSchema),
      zValidator("json", activityCommentRequestSchema),
      async (c) => {
        const { activityId } = c.req.valid("param");
        return comments.create(c, activityId, c.req.valid("json"));
      },
    )
    .put(
      "/activities/:activityId/comments",
      zValidator("param", activityIdParamSchema),
      zValidator("json", activityCommentRequestSchema),
      async (c) => {
        const { activityId } = c.req.valid("param");
        return comments.update(c, activityId, c.req.valid("json"));
      },
    )
    .post(
      "/activities/:activityId/reviewed",
      zValidator("param", activityIdParamSchema),
      async (c) => comments.reviewed(c, c.req.valid("param").activityId),
    )
    .get("/coach-questions", async (c) => questions.list(c))
    .post(
      "/coach-questions/:id/answer",
      zValidator("param", idParamSchema),
      zValidator("json", coachQuestionAnswerRequestSchema),
      async (c) =>
        questions.answer(c, c.req.valid("param").id, c.req.valid("json")),
    )
    .get("/reviews", async (c) => reviews.list(c))
    .post(
      "/reviews/:kind/:startDate/comments",
      zValidator("param", reviewParamSchema),
      zValidator("json", periodReviewCommentRequestSchema),
      async (c) => {
        const review = c.req.valid("param");
        return reviews.save(c, "create", review, c.req.valid("json"));
      },
    )
    .put(
      "/reviews/:kind/:startDate/comments",
      zValidator("param", reviewParamSchema),
      zValidator("json", periodReviewCommentRequestSchema),
      async (c) => {
        const review = c.req.valid("param");
        return reviews.save(c, "edit", review, c.req.valid("json"));
      },
    )
    .post(
      "/reviews/:kind/:startDate/reviewed",
      zValidator("param", reviewParamSchema),
      async (c) => reviews.reviewed(c, c.req.valid("param")),
    )
    .delete(
      "/activities/:activityId",
      zValidator("param", activityIdParamSchema),
      zValidator("query", todayWithTimezoneQuerySchema),
      async (c) =>
        feed.remove(c, c.req.valid("param").activityId, c.req.valid("query")),
    )
    .get("/activities/manual", async (c) => manual.list(c))
    .post(
      "/activities/manual",
      zValidator("json", manualActivityRequestSchema),
      async (c) => manual.create(c, c.req.valid("json")),
    )
    .put(
      "/activities/manual/:id",
      zValidator("param", idParamSchema),
      zValidator("json", manualActivityRequestSchema),
      async (c) => {
        const { id } = c.req.valid("param");
        return manual.update(c, id, c.req.valid("json"));
      },
    )
    .delete(
      "/activities/manual/:id",
      zValidator("param", idParamSchema),
      zValidator("query", todayWithTimezoneQuerySchema),
      async (c) =>
        manual.remove(c, c.req.valid("param").id, c.req.valid("query")),
    )
    .post(
      "/questions",
      zValidator("json", quickQuestionRequestSchema),
      async (c) => questions.ask(c, c.req.valid("json")),
    )
    .get("/weekly/notes", zValidator("query", todayQuerySchema), async (c) =>
      notes.show(c, c.req.valid("query").today),
    )
    .post(
      "/weekly/notes",
      zValidator("json", weeklyNoteRequestSchema),
      async (c) => notes.save(c, c.req.valid("json")),
    );
}
