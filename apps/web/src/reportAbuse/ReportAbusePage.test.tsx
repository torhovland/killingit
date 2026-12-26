import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ReportAbusePage } from "./ReportAbusePage";

describe("ReportAbusePage", () => {
  it("explains how to report abuse without posting sensitive data", () => {
    const html = renderToStaticMarkup(<ReportAbusePage />);

    expect(html).toContain('data-testid="report-abuse-page"');
    expect(html).toContain("Report abuse");
    expect(html).toContain("harass, threaten or impersonate");
    expect(html).toContain("issues/new?labels=abuse");
    expect(html).toContain("do not include");
    expect(html).toContain("emergency services");
  });
});
