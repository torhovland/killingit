import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TermsPage } from "./TermsPage";

describe("TermsPage", () => {
  it("publishes the terms with AI and medical safety limits", () => {
    const html = renderToStaticMarkup(<TermsPage />);

    expect(html).toContain('data-testid="terms-page"');
    expect(html).toContain("Terms of service");
    expect(html).toContain("Version terms-2026-12-26");
    expect(html).toContain("The coach is not medical advice.");
    expect(html).toContain("chest pain");
    expect(html).toContain("Acceptable use");
    expect(html).toContain("Third-party services and AI");
    expect(html).toContain("Disclaimers and liability");
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/report-abuse"');
  });
});
