import { describe, expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ActivityFileUpload } from "./ActivityFileUpload";

describe("ActivityFileUpload", () => {
  it("accepts multiple FIT files and hands the selection to the uploader", async () => {
    const user = userEvent.setup();
    const selected: string[] = [];
    render(
      <ActivityFileUpload
        uploading={false}
        error={null}
        result={null}
        onFiles={(files) => selected.push(...files.map((file) => file.name))}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Import FIT activity files" }),
    ).toBeDefined();
    const input = screen.getByLabelText<HTMLInputElement>("FIT activity files");
    expect(input.multiple).toBe(true);
    expect(input.accept).toContain(".fit");
    expect(
      screen.getByRole("button", { name: "Upload FIT files" }),
    ).toBeDefined();

    await user.upload(input, [
      new File(["one"], "one.fit"),
      new File(["two"], "two.fit"),
    ]);

    expect(selected).toEqual(["one.fit", "two.fit"]);
  });

  it("shows imported and failed file results", () => {
    render(
      <ActivityFileUpload
        uploading={false}
        error={null}
        result={{
          imported: [
            {
              filename: "old-ride.fit",
              id: 1_000_000_000_000_001,
              name: "Road biking",
              type: "road_biking",
              startDate: "2021-09-08T01:46:40.000Z",
            },
          ],
          failed: [
            {
              filename: "broken.fit",
              message: "The FIT file is incomplete or damaged.",
            },
          ],
        }}
        onFiles={() => {}}
      />,
    );

    expect(screen.getByRole("status").textContent).toContain(
      "Imported 1 activity.",
    );
    expect(
      screen.getByText("broken.fit: The FIT file is incomplete or damaged."),
    ).toBeDefined();
  });

  it("shows the busy state and upload errors", () => {
    render(
      <ActivityFileUpload
        uploading
        error="Upload failed"
        result={null}
        onFiles={() => {}}
      />,
    );

    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Importing FIT files…",
      }).disabled,
    ).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("Upload failed");
  });
});
