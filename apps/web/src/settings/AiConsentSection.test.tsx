import { afterAll, describe, expect, it, mock } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AI_CONSENT_VERSION, type CurrentUser } from "@killingit/shared";
import type { AuthState } from "../auth";

const { SessionExpiredError } = await import("../auth/session");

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

const { AiConsentSection } = await import("./AiConsentSection");

const UNCONSENTED = {
  version: null,
  consentedAt: null,
  withdrawnAt: null,
  current: false,
  requiredVersion: AI_CONSENT_VERSION,
} as const;

const CONSENTED = {
  version: AI_CONSENT_VERSION,
  consentedAt: "2026-12-26T10:00:00.000Z",
  withdrawnAt: null,
  current: true,
  requiredVersion: AI_CONSENT_VERSION,
} as const;

function currentUser(granted: boolean): CurrentUser {
  return {
    sub: "user-1",
    role: "member",
    timezone: null,
    location: null,
    dietAdvice: false,
    aiConsent: granted ? CONSENTED : UNCONSENTED,
  };
}

describe("AiConsentSection", () => {
  it("starts with an unticked consent and a disabled grant button", () => {
    render(
      <AiConsentSection
        consent={UNCONSENTED}
        onSave={() => Promise.resolve(currentUser(true))}
      />,
    );

    expect(screen.getByTestId("ai-consent-checkbox")).toHaveProperty(
      "checked",
      false,
    );
    expect(screen.getByTestId("ai-consent-grant")).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByTestId("ai-consent-section").textContent).toContain(
      "OpenRouter",
    );
  });

  it("grants consent only after ticking the checkbox", async () => {
    const saved: boolean[] = [];
    render(
      <AiConsentSection
        consent={UNCONSENTED}
        onSave={(granted) => {
          saved.push(granted);
          return Promise.resolve(currentUser(granted));
        }}
      />,
    );

    await userEvent.click(screen.getByTestId("ai-consent-grant"));
    expect(saved).toEqual([]);
    await userEvent.click(screen.getByTestId("ai-consent-checkbox"));
    await userEvent.click(screen.getByTestId("ai-consent-grant"));
    expect(saved).toEqual([true]);
  });

  it("withdraws consent immediately", async () => {
    const saved: boolean[] = [];
    render(
      <AiConsentSection
        consent={CONSENTED}
        onSave={(granted) => {
          saved.push(granted);
          return Promise.resolve(currentUser(granted));
        }}
      />,
    );

    await userEvent.click(screen.getByTestId("ai-consent-withdraw"));
    expect(saved).toEqual([false]);
  });
});
