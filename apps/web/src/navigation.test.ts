import { describe, expect, it } from "bun:test";
import {
  PAGES,
  PRIVACY_PATH,
  REPORT_ABUSE_PATH,
  TERMS_PATH,
  pageForPath,
  pageLabel,
  pageWidthClass,
  publicPageForPath,
} from "./navigation";

describe("page routes", () => {
  it("gives every page a distinct, canonical path it resolves back to", () => {
    const paths = [
      "/coach",
      "/diet",
      "/fitness",
      "/calendar",
      "/activities",
      "/season-review",
      "/survey",
      "/costs",
      "/settings",
      "/admin",
    ];

    expect(paths.map(pageForPath)).toEqual(PAGES);
    expect(new Set(paths).size).toBe(paths.length);
    for (const path of paths) {
      expect(path.endsWith("/")).toBe(false);
    }
  });

  it("tolerates a trailing slash but not an unknown path", () => {
    expect(pageForPath("/season-review/")).toBe("seasonReview");
    expect(pageForPath("/settings/")).toBe("settings");
    expect(pageForPath("/")).toBeNull();
    expect(pageForPath("/season_review")).toBeNull();
    expect(pageForPath("/nope")).toBeNull();
  });

  it("resolves the public privacy policy and OAuth callback routes", () => {
    expect(PRIVACY_PATH).toBe("/privacy");
    expect(publicPageForPath("/privacy")).toBe("privacy");
    expect(publicPageForPath("/privacy/")).toBe("privacy");
    expect(publicPageForPath("/nope")).toBeNull();
    expect(pageForPath("/privacy")).toBeNull();
    expect(TERMS_PATH).toBe("/terms");
    expect(publicPageForPath("/terms")).toBe("terms");
    expect(REPORT_ABUSE_PATH).toBe("/report-abuse");
    expect(publicPageForPath("/report-abuse")).toBe("reportAbuse");
    expect(publicPageForPath("/oauth2")).toBe("oauth2");
    expect(pageForPath("/oauth2")).toBeNull();
  });

  it("labels the pages for the account menu", () => {
    expect(pageLabel("coach")).toBe("Coach");
    expect(pageLabel("seasonReview")).toBe("Season review");
    expect(pageLabel("survey")).toBe("Coaching survey");
    expect(pageLabel("costs")).toBe("AI costs");
    expect(pageLabel("admin")).toBe("Admin settings");
  });

  it("gives only the calendar the wide content panel", () => {
    expect(pageWidthClass("calendar")).toBe("max-w-7xl");
    for (const page of PAGES.filter((entry) => entry !== "calendar")) {
      expect(pageWidthClass(page)).toBe("max-w-5xl");
    }
  });
});
