import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PrivacyPolicyPage } from "./PrivacyPolicyPage";

describe("PrivacyPolicyPage", () => {
  it("renders the policy at its public page", () => {
    const html = renderToStaticMarkup(<PrivacyPolicyPage />);

    expect(html).toContain('data-testid="privacy-policy-page"');
    expect(html).toContain(">Privacy policy</h1>");
    expect(html).toContain("Last updated:");
    expect(html).not.toContain("AI training coach operated by Tor Hovland");
    expect(html.match(/Tor Hovland/g)).toHaveLength(1);
    expect(html).toContain("Killing It is operated by Tor Hovland.");
  });

  it("explains what data is collected and which third parties process it", () => {
    const html = renderToStaticMarkup(<PrivacyPolicyPage />);

    expect(html).toContain("Data we collect");
    expect(html).toContain("Training and health");
    expect(html).toContain("Garmin Connect Developer Program");
    expect(html).not.toContain("Garmin credentials");
    expect(html).toContain("OpenRouter");
    expect(html).toContain("Open-Meteo");
    expect(html).toContain("Yr.no");
    expect(html).toContain("Auth0");
    expect(html).toContain("Sentry");
    expect(html).toContain("AI coaching, consent and health safety");
    expect(html).toContain(
      "Your coach is AI, not a human, and it is not medical advice.",
    );
    expect(html).toContain("withdraw AI consent at any time in Settings");
    expect(html).toContain("hosted in the United States");
    expect(html).toContain("30 days");
    expect(html).toContain("JSON export");
    expect(html).toContain("report abuse");
  });

  it("explains browser storage, deletion, rights and contact", () => {
    const html = renderToStaticMarkup(<PrivacyPolicyPage />);

    expect(html).toContain("Cookies and browser storage");
    expect(html).toContain("localStorage");
    expect(html).toContain("Retention and account deletion");
    expect(html).toContain("delete your account from Settings");
    expect(html).toContain("Your rights");
    expect(html).toContain("github.com/torhovland/killingit");
  });
});
