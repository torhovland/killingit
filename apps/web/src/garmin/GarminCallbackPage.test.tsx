import { afterAll, afterEach, describe, expect, it, mock } from "bun:test";
import { render, screen, waitFor } from "@testing-library/react";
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

afterAll(() => {
  mock.restore();
});

const { GarminCallbackPage } = await import("./GarminCallbackPage");

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  window.location.href = "http://localhost/coach";
});

function openCallback(query: string): void {
  window.location.href = `http://localhost/oauth2?${query}`;
}

describe("GarminCallbackPage", () => {
  it("posts the code and state to the API and returns to Settings", async () => {
    openCallback("code=abc&state=xyz");
    let sent: unknown = null;
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.endsWith("/api/garmin/callback")) {
        sent = typeof init?.body === "string" ? JSON.parse(init.body) : null;
        return Promise.resolve(
          new Response(JSON.stringify({ connected: true, available: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    }) as unknown as typeof fetch;

    render(<GarminCallbackPage />);

    await waitFor(() => expect(sent).toEqual({ code: "abc", state: "xyz" }));
    await waitFor(() => expect(window.location.pathname).toBe("/settings"));
  });

  it("explains a cancelled Garmin authorization", async () => {
    openCallback("error=access_denied&state=xyz");
    render(<GarminCallbackPage />);

    expect(
      await screen.findByTestId("garmin-callback-cancelled"),
    ).toBeDefined();
  });

  it("explains a callback without a code", async () => {
    openCallback("state=xyz");
    render(<GarminCallbackPage />);

    expect(await screen.findByTestId("garmin-callback-error")).toBeDefined();
    expect(screen.getByText(/missing its authorization code/)).toBeDefined();
  });
});
