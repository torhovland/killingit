import {
  coachQuestionAnswerRequestSchema,
  coachQuestionsResponseSchema,
  coachingInputSaveResponseSchema,
  quickQuestionRequestSchema,
  quickQuestionResponseSchema,
} from "@killingit/shared";
import type { Context } from "hono";
import { z } from "zod";
import { getUser } from "../../auth/middleware.js";
import { conflict, notFound } from "../../http/errors.js";
import { toCoachAnalysis } from "../../plans/replies.js";
import type { ResolvedCoachingDependencies } from "./dependencies.js";

type CoachQuestionAnswer = z.infer<typeof coachQuestionAnswerRequestSchema>;
type QuickQuestion = z.infer<typeof quickQuestionRequestSchema>;

/** Clarification questions from the coach and one-off questions to it. */
export function createCoachQuestionHandlers(
  deps: ResolvedCoachingDependencies,
) {
  return {
    async list(c: Context) {
      const user = getUser(c);
      const [pending, answered] = await Promise.all([
        deps.loadPendingQuestion(user.id),
        deps.loadAnsweredQuestions(user.id),
      ]);
      return c.json(coachQuestionsResponseSchema.parse({ pending, answered }));
    },

    async answer(c: Context, id: number, input: CoachQuestionAnswer) {
      const user = getUser(c);
      // The request's zone (the device zone when the athlete has not stored
      // one) wins; the stored setting is the fallback for another client.
      const timeZone = input.timezone ?? user.timezone ?? undefined;
      const question = await deps.loadQuestion(user.id, id);
      if (question === null) {
        return notFound(c, "Question not found");
      }
      if (question.answer !== null) {
        return conflict(c, "Question already answered");
      }

      const reply = await deps.replyToQuestion(
        { plans: deps.plans, answers: deps.answers, loadLlm: deps.llmLoader },
        {
          userId: user.id,
          today: input.today,
          question: question.question,
          answer: input.answer,
        },
      );
      const saved = await deps.saveQuestionAnswer({
        userId: user.id,
        id,
        answer: input.answer,
        reply: reply?.text ?? null,
        replyModel: reply?.model ?? null,
      });
      if (saved === null) {
        return conflict(c, "Question already answered");
      }

      // Saving an answer is a new coach input, so it supersedes any in-flight
      // run. The run also answers activity comments that are still waiting
      // for their reply, so no pending "thinking" card is left behind.
      await deps.startRun(deps.coachRunDeps, {
        userId: user.id,
        today: input.today,
        timezone: timeZone,
        reply: true,
        athleteReadingNeeded: reply?.athleteReadingNeeded,
      });

      return c.json(
        coachingInputSaveResponseSchema.parse({
          message: "Answer saved",
          reply: reply === null ? null : toCoachAnalysis(reply),
        }),
      );
    },

    async ask(c: Context, input: QuickQuestion) {
      const user = getUser(c);
      const { today, question } = input;

      const answer = await deps.askQuickQuestion(
        { plans: deps.plans, answers: deps.answers, loadLlm: deps.llmLoader },
        { userId: user.id, today, question },
      );

      return c.json(
        quickQuestionResponseSchema.parse({
          reply: answer === null ? null : toCoachAnalysis(answer),
        }),
      );
    },
  };
}
