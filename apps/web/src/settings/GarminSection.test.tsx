import { afterAll, describe, expect, it, mock } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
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
