import { afterEach, describe, expect, it } from "bun:test";
import type { CurrentUser } from "@killingit/shared";
import { renderHook } from "@testing-library/react";
import { useRouteGuards, type RouteGuardOptions } from "./useRouteGuards";

const MEMBER: CurrentUser = {
  sub: "user-1",
  role: "member",
  timezone: null,
  location: null,
  dietAdvice: false,
  terms: {
    version: "terms-2026-12-26",
    acceptedAt: "2026-12-26T10:00:00.000Z",
    accepted: true,
    requiredVersion: "terms-2026-12-26",
  },
};

const ADMIN: CurrentUser = { ...MEMBER, role: "admin" };

/**
 * Moves the test document to `path`. The suite starts on `about:blank`, whose
 * null origin refuses a relative history change, so the first hop names the
 * origin.
 */
function openPath(path: string): void {
  window.location.href = `http://localhost${path}`;
}

function renderGuards(
  options: Omit<RouteGuardOptions, "authLoading"> & { authLoading?: boolean },
) {
  return renderHook((props: RouteGuardOptions) => useRouteGuards(props), {
    initialProps: { authLoading: false, ...options },
  });
}

afterEach(() => openPath("/coach"));

describe("useRouteGuards", () => {
  it("resolves a known path to its page and gate", () => {
    openPath("/calendar");

    const { result } = renderGuards({
      signedIn: true,
      loadingUser: false,
      user: MEMBER,
      isAdmin: false,
      surveyRequired: false,
    });

    expect(result.current.page).toBe("calendar");
    expect(result.current.gate).toBe("page");
    expect(window.location.pathname).toBe("/calendar");
  });

  it("replaces an unknown path with the coach page", () => {
    openPath("/no-such-page");

    const { result } = renderGuards({
      signedIn: true,
      loadingUser: false,
      user: MEMBER,
      isAdmin: false,
      surveyRequired: false,
    });

    expect(result.current.page).toBe("coach");
    expect(window.location.pathname).toBe("/coach");
  });

  it("keeps the public privacy policy open to a signed-out visitor", () => {
    openPath("/privacy");

    const { result } = renderGuards({
      signedIn: false,
      loadingUser: false,
      user: null,
      isAdmin: false,
      surveyRequired: false,
    });

    expect(result.current.publicPage).toBe("privacy");
    expect(window.location.pathname).toBe("/privacy");
  });

  it("keeps the privacy policy open to a signed-in athlete with a pending survey", () => {
    openPath("/privacy");

    const { result } = renderGuards({
      signedIn: true,
      loadingUser: false,
      user: MEMBER,
      isAdmin: false,
      surveyRequired: true,
    });

    expect(result.current.publicPage).toBe("privacy");
    expect(result.current.gate).toBe("page");
    expect(window.location.pathname).toBe("/privacy");
  });

  it("keeps an Auth0 callback URL for the SDK to consume", () => {
    openPath("/?code=abc&state=xyz");

    const { result } = renderGuards({
      signedIn: false,
      authLoading: true,
      loadingUser: false,
      user: null,
      isAdmin: false,
      surveyRequired: false,
    });

    // The fallback page renders while the SDK handles the callback, but the
    // query stays put until the SDK has exchanged the code.
    expect(result.current.page).toBe("coach");
    expect(window.location.pathname).toBe("/");
    expect(window.location.search).toBe("?code=abc&state=xyz");
  });

  it("canonicalises a rejected callback once auth has settled", () => {
    openPath("/?error=access_denied&state=xyz");

    renderGuards({
      signedIn: false,
      loadingUser: false,
      user: null,
      isAdmin: false,
      surveyRequired: false,
    });

    expect(window.location.pathname).toBe("/coach");
    expect(window.location.search).toBe("");
  });

  it("holds an athlete who has not accepted the terms", () => {
    openPath("/calendar");

    const { result } = renderGuards({
      signedIn: true,
      loadingUser: false,
      user: {
        ...MEMBER,
        terms: {
          version: null,
          acceptedAt: null,
          accepted: false,
          requiredVersion: "terms-2026-12-26",
        },
      },
      isAdmin: false,
      surveyRequired: false,
    });

    expect(result.current.gate).toBe("terms");
    expect(window.location.pathname).toBe("/calendar");
  });

  it("keeps the public terms and abuse pages open to signed-out visitors", () => {
    openPath("/terms");
    const terms = renderGuards({
      signedIn: false,
      loadingUser: false,
      user: null,
      isAdmin: false,
      surveyRequired: false,
    });
    expect(terms.result.current.publicPage).toBe("terms");
    expect(window.location.pathname).toBe("/terms");

    openPath("/report-abuse");
    const abuse = renderGuards({
      signedIn: false,
      loadingUser: false,
      user: null,
      isAdmin: false,
      surveyRequired: false,
    });
    expect(abuse.result.current.publicPage).toBe("reportAbuse");
    expect(window.location.pathname).toBe("/report-abuse");
  });

  it("sends an unanswered survey to the survey page", () => {
    openPath("/calendar");

    const { result } = renderGuards({
      signedIn: true,
      loadingUser: false,
      user: MEMBER,
      isAdmin: false,
      surveyRequired: true,
    });

    expect(result.current.gate).toBe("survey");
    expect(window.location.pathname).toBe("/survey");
  });

  it("waits on the admin page while the account's role loads", () => {
    openPath("/admin");

    const { result } = renderGuards({
      signedIn: true,
      loadingUser: true,
      user: null,
      isAdmin: false,
      surveyRequired: true,
    });

    expect(result.current.gate).toBe("wait");
    expect(window.location.pathname).toBe("/admin");
  });

  it("sends a member away from the admin page", () => {
    openPath("/admin");

    renderGuards({
      signedIn: true,
      loadingUser: false,
      user: MEMBER,
      isAdmin: false,
      surveyRequired: false,
    });

    expect(window.location.pathname).toBe("/coach");
  });

  it("keeps the admin on the admin page", () => {
    openPath("/admin");

    const { result } = renderGuards({
      signedIn: true,
      loadingUser: false,
      user: ADMIN,
      isAdmin: true,
      surveyRequired: true,
    });

    expect(result.current.gate).toBe("page");
    expect(window.location.pathname).toBe("/admin");
  });
});
