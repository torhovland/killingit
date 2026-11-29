import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AthleteNote } from "./AthleteNote";

describe("AthleteNote", () => {
  it("puts the label above the note so it matches the coach's side", () => {
    const html = renderToStaticMarkup(
      <AthleteNote label="You:" text="Felt easy." />,
    );

    expect(html).toContain("You:");
    expect(html).toContain("Felt easy.");
    expect(html.indexOf("You:")).toBeLessThan(html.indexOf("Felt easy."));
  });

  it("keeps the athlete's line breaks", () => {
    const html = renderToStaticMarkup(
      <AthleteNote label="You:" text={"Felt easy.\nLeft calf tight."} />,
    );

    expect(html).toContain("whitespace-pre-line");
  });

  it("shows the edit action beside the label", () => {
    const html = renderToStaticMarkup(
      <AthleteNote
        label="You:"
        text="Felt easy."
        action={<button type="button">Edit comment</button>}
      />,
    );

    expect(html).toContain("Edit comment");
    expect(html.indexOf("Edit comment")).toBeLessThan(
      html.indexOf("Felt easy."),
    );
  });

  it("keeps the caller's test id and layout class", () => {
    const html = renderToStaticMarkup(
      <AthleteNote
        label="You:"
        text="Felt easy."
        testId="calendar-dialog-comment"
        className="gap-2"
      />,
    );

    expect(html).toContain('data-testid="calendar-dialog-comment"');
    expect(html).toContain("gap-2");
  });
});
