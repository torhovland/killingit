import { afterAll, afterEach, describe, expect, it, mock } from "bun:test";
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

const saved: Array<{ filename: string; type: string }> = [];

await mock.module("../download", () => ({
  saveBlob: (blob: Blob, filename: string) => {
    saved.push({ filename, type: blob.type });
  },
}));

afterAll(() => {
  mock.restore();
});

const { ExportDataSection } = await import("./ExportDataSection");

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  saved.length = 0;
});

describe("ExportDataSection", () => {
  it("downloads the account export under the server filename", async () => {
    let requestedUrl = "";
    let requestedAuth = "";
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      requestedUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      requestedAuth = new Headers(init?.headers).get("authorization") ?? "";
      return Promise.resolve(
        new Response(JSON.stringify({ format: "killing-it-account-export" }), {
          headers: {
            "content-type": "application/json",
            "content-disposition":
              'attachment; filename="killing-it-export-2026-12-26.json"',
          },
        }),
      );
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<ExportDataSection />);
    await user.click(screen.getByTestId("export-data-button"));

    await waitFor(() =>
      expect(saved).toEqual([
        {
          filename: "killing-it-export-2026-12-26.json",
          type: "application/json",
        },
      ]),
    );
    expect(requestedUrl).toContain("/api/me/export");
    expect(requestedAuth).toBe("Bearer token");
  });
});
