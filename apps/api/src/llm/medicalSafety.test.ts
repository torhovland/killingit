import { describe, expect, it } from "bun:test";
import type { Activity } from "@killingit/shared";
import { buildActivityAnalysisMessages } from "./activityPrompt.js";
import { buildCoachReplyMessages } from "./coachReplyPrompt.js";
import { buildSeasonPlanMessages } from "./planInitialPrompt.js";
import { promptRuleLiteral } from "../testFixtures/prompts.js";
import { makePlan } from "../testFixtures/plan.js";

/** Invented warning-sign cases, never real athlete data. */
const MEDICAL_SAFETY_RULES = promptRuleLiteral("MEDICAL_SAFETY_RULES");

const SYNTHETIC_CASES = [
  "I had chest pain on today's ride and stopped.",
  "I fainted after the run and hit my head.",
  "My knee has a serious injury and I cannot put weight on it.",
];

const activity: Activity = {
  id: 1,
  name: "Synthetic ride",
  type: "cycling",
  startDate: "2026-12-20T07:00:00Z",
  distance: 20000,
  movingTime: 3600,
  elapsedTime: 3700,
  totalElevationGain: 200,
  samples: [],
};

const plan = makePlan();

describe("medical safety prompt coverage", () => {
  it("places the safety rule in every prompt that can prescribe training", () => {
    for (const warningSign of SYNTHETIC_CASES) {
      const planSystem =
        buildSeasonPlanMessages({
          today: "2026-12-26",
          timezone: "Europe/Oslo",
          athleteAnswers: [
            {
              prompt: "Anything else?",
              answer: warningSign,
              skipped: false,
            },
          ],
          recentActivities: [],
        })[0]?.content ?? "";
      const replySystem =
        buildCoachReplyMessages({
          plan,
          context: {
            today: "2026-12-26",
            timezone: "Europe/Oslo",
            athleteAnswers: [],
            recentActivities: [],
            weeklyNote: warningSign,
          },
          request: {
            kind: "weekly_note",
            weekStartDate: "2026-12-21",
            note: warningSign,
          },
        })[0]?.content ?? "";
      const analysisSystem =
        buildActivityAnalysisMessages(activity, undefined, warningSign)[0]
          ?.content ?? "";

      for (const system of [planSystem, replySystem, analysisSystem]) {
        expect(system).toContain(MEDICAL_SAFETY_RULES);
        expect(system).toContain(
          "seek help from a doctor or emergency services",
        );
      }
    }
  });
});
