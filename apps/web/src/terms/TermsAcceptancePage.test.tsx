import { afterAll, afterEach, describe, expect, it, mock } from "bun:test";
import type { CurrentUser } from "@killingit/shared";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AuthState } from "../auth";

const { SessionExpiredError } = await import("../auth/session");

const auth: AuthState = {
  isAuthenticated: true,
  isLoading: false,
  sub: "user-1",
  login: () => Promise.resolve(),
  logout: () => Promise.resolve(),
  getToken: () => Promise.resolve("token"),
};

await mock.module("../auth", () => ({
  SessionExpiredError,
  useAuth: () => auth,
}));

const { AppStatusProvider } = await import("../AppStatus");
const { CurrentUserProvider } = await import("../CurrentUserProvider");
const { TermsAcceptancePage } = await import("./TermsAcceptancePage");

const originalFetch = globalThis.fetch;

afterAll(() => {
  mock.restore();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("TermsAcceptancePage", () => {
  it("records acceptance only after ticking the checkbox", async () => {
    let user: CurrentUser = {
      sub: "user-1",
      role: "member",
      timezone: null,
      location: null,
      dietAdvice: false,
      terms: {
        version: null,
        acceptedAt: null,
        accepted: false,
        requiredVersion: "terms-2026-12-26",
      },
    };
    const patches: Array<Record<string, unknown>> = [];
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.includes("/api/me") && init?.method === "PATCH") {
        const body = init.body;
        if (typeof body !== "string") {
          return Promise.reject(new Error("Expected a JSON string body"));
        }
        const patch = JSON.parse(body) as Record<string, unknown>;
        patches.push(patch);
        user = {
          ...user,
          terms: {
            version: "terms-2026-12-26",
            acceptedAt: "2026-12-26T10:00:00.000Z",
            accepted: true,
            requiredVersion: "terms-2026-12-26",
          },
        };
      }
      return Promise.resolve(
        new Response(JSON.stringify(user), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }) as unknown as typeof fetch;

    const event = userEvent.setup();
    render(
      <AppStatusProvider>
        <CurrentUserProvider>
          <TermsAcceptancePage />
        </CurrentUserProvider>
      </AppStatusProvider>,
    );

    expect(
      await screen.findByText(/Review and accept the terms/),
    ).toBeDefined();
    expect(screen.getByTestId("terms-acceptance-submit")).toHaveProperty(
      "disabled",
      true,
    );
    await event.click(screen.getByTestId("terms-acceptance-checkbox"));
    await event.click(screen.getByTestId("terms-acceptance-submit"));

    await waitFor(() => expect(patches).toEqual([{ acceptTerms: true }]));
    expect(screen.getByTestId("terms-acceptance-page").textContent).toContain(
      "not medical advice",
    );
  });
});
