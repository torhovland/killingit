import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppFooter } from "./AppFooter";

/**
 * Moves the test document to `path`. The suite starts on `about:blank`, whose
 * null origin refuses a relative history change, so the first hop names the
 * origin.
 */
function openPath(path: string): void {
  window.location.href = `http://localhost${path}`;
}

afterEach(() => openPath("/coach"));

describe("AppFooter", () => {
  it("links to the public privacy policy", () => {
    render(<AppFooter />);

    const link = screen.getByRole("link", { name: "Privacy policy" });
    expect(link.getAttribute("href")).toBe("/privacy");
    expect(
      screen
        .getByRole("link", { name: "Terms of service" })
        .getAttribute("href"),
    ).toBe("/terms");
    expect(
      screen.getByRole("link", { name: "Report abuse" }).getAttribute("href"),
    ).toBe("/report-abuse");
    expect(screen.getByTestId("app-footer").tagName).toBe("FOOTER");
  });

  it("opens the privacy policy without a full page reload", async () => {
    openPath("/");
    render(<AppFooter />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("link", { name: "Privacy policy" }));

    expect(window.location.pathname).toBe("/privacy");
  });

  it("scrolls to the top when opening the privacy policy", async () => {
    openPath("/");
    const scrollTo = spyOn(window, "scrollTo");
    try {
      scrollTo.mockImplementation(() => {});
      render(<AppFooter />);
      const user = userEvent.setup();

      await user.click(screen.getByRole("link", { name: "Privacy policy" }));

      expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
    } finally {
      scrollTo.mockRestore();
    }
  });
});
