import { describe, expect, it } from "bun:test";
import { PAGES } from "./navigation";
import { panelWidthClass, surveyGate } from "./surveyGate";

describe("survey gate", () => {
  it("never blocks a page once the survey is complete", () => {
    for (const page of PAGES) {
      for (const isAdmin of [false, true]) {
        for (const rolePending of [false, true]) {
          expect(
            surveyGate({
              page,
              termsAccepted: true,
              surveyRequired: false,
              isAdmin,
              rolePending,
            }),
          ).toBe("page");
        }
      }
    }
  });

  it("holds every page until the athlete accepts the current terms", () => {
    for (const page of PAGES) {
      expect(
        surveyGate({
          page,
          surveyRequired: false,
          termsAccepted: false,
          isAdmin: true,
          rolePending: false,
        }),
      ).toBe("terms");
    }
  });

  it("sends an athlete with an unanswered question to the survey", () => {
    for (const page of PAGES.filter((entry) => entry !== "admin")) {
      expect(
        surveyGate({
          page,
          termsAccepted: true,
          surveyRequired: true,
          isAdmin: false,
          rolePending: false,
        }),
      ).toBe("survey");
    }
  });

  it("keeps the admin settings page open for the admin", () => {
    expect(
      surveyGate({
        page: "admin",
        termsAccepted: true,
        surveyRequired: true,
        isAdmin: true,
        rolePending: false,
      }),
    ).toBe("page");
  });

  it("waits for the role before letting a member's admin page through", () => {
    expect(
      surveyGate({
        page: "admin",
        termsAccepted: true,
        surveyRequired: true,
        isAdmin: false,
        rolePending: true,
      }),
    ).toBe("wait");
    expect(
      surveyGate({
        page: "admin",
        termsAccepted: true,
        surveyRequired: true,
        isAdmin: false,
        rolePending: false,
      }),
    ).toBe("survey");
  });

  it("takes the panel width from the page on screen", () => {
    expect(panelWidthClass("page", "calendar")).toBe("max-w-7xl");
    expect(panelWidthClass("page", "coach")).toBe("max-w-5xl");

    // A rejected wide page must not widen the survey that replaced it.
    expect(panelWidthClass("survey", "calendar")).toBe("max-w-5xl");
    expect(panelWidthClass("wait", "calendar")).toBe("max-w-5xl");
    expect(panelWidthClass("terms", "calendar")).toBe("max-w-5xl");
  });
});
