import { afterAll, describe, expect, it, mock } from "bun:test";
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AuthState } from "../auth";

const { SessionExpiredError } = await import("../auth/session");

/** Stable identity, as the real `useAuth` contract promises. */
const auth: AuthState = {
  isAuthenticated: true,
  isLoading: false,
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

const { GarminSection } = await import("./GarminSection");

describe("GarminSection", () => {
  it("offers Connect Garmin with an explanation and privacy link", () => {
    const html = renderToStaticMarkup(
      <GarminSection
        status={{ connected: false, available: true }}
        onStatusChanged={() => undefined}
      />,
    );

    expect(html).toContain("Connect Garmin");
    expect(html).toContain('data-testid="garmin-connect-button"');
    expect(html).toContain("Garmin Connect Developer Program");
    expect(html).toContain("We do not receive or store your Garmin password");
    expect(html).toContain('href="/privacy"');
    expect(html).not.toContain("Garmin email");
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain("garmin-credentials-form");
  });

  it("offers Disconnect Garmin when connected", () => {
    const html = renderToStaticMarkup(
      <GarminSection
        status={{ connected: true, available: true }}
        onStatusChanged={() => undefined}
      />,
    );

    expect(html).toContain("Garmin connected");
    expect(html).toContain("Disconnect Garmin");
    expect(html).toContain('data-testid="garmin-disconnect"');
    expect(html).not.toContain("Connect Garmin");
  });

  it("explains that synced data remains after disconnect and offers deletion", async () => {
    const calls: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/api/garmin/data")) {
        return Promise.resolve(
          new Response(JSON.stringify({ deleted: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ connected: false, available: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }) as unknown as typeof fetch;
    try {
      function Harness() {
        const [status, setStatus] = useState({
          connected: true,
          available: true,
        });
        return <GarminSection status={status} onStatusChanged={setStatus} />;
      }
      const user = userEvent.setup();
      render(<Harness />);

      await user.click(screen.getByTestId("garmin-disconnect"));
      expect(
        await screen.findByTestId("garmin-disconnected-note"),
      ).toBeDefined();
      expect(
        screen.getByTestId("garmin-disconnected-note").textContent,
      ).toContain("remain until you delete them");

      await user.click(screen.getByTestId("garmin-delete-data"));
      await user.click(screen.getByTestId("garmin-delete-data-dialog-confirm"));

      expect(await screen.findByText(/Garmin data deleted/)).toBeDefined();
      expect(calls).toContain("DELETE /api/garmin/data");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("explains synthetic data when Garmin is unavailable in this environment", () => {
    const html = renderToStaticMarkup(
      <GarminSection
        status={{ connected: false, available: false }}
        onStatusChanged={() => undefined}
      />,
    );

    expect(html).toContain('data-testid="garmin-unavailable"');
    expect(html).toContain("synthetic activity data");
    expect(html).not.toContain('data-testid="garmin-connect-button"');
  });
});
