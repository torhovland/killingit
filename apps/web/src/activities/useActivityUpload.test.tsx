import { afterEach, describe, expect, it } from "bun:test";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AuthState } from "../auth";
import { useActivityUpload } from "./useActivityUpload";

const auth: AuthState = {
  isAuthenticated: true,
  isLoading: false,
  sub: "user-1",
  login: () => Promise.resolve(),
  logout: () => Promise.resolve(),
  getToken: () => Promise.resolve("token"),
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function urlOf(input: string | URL | Request): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}

function UploadProbe({
  onUploaded = () => Promise.resolve(),
}: {
  onUploaded?: () => Promise<void>;
}) {
  const upload = useActivityUpload(auth, "Europe/Oslo", onUploaded);
  return (
    <div>
      <p data-testid="uploading">{String(upload.uploading)}</p>
      <p data-testid="error">{upload.error ?? "none"}</p>
      <p data-testid="imported">
        {upload.result?.imported.map((entry) => entry.filename).join(",") ??
          "none"}
      </p>
      <p data-testid="failed">
        {upload.result?.failed.map((entry) => entry.filename).join(",") ??
          "none"}
      </p>
      <button
        type="button"
        onClick={() => void upload.upload([new File(["fit"], "old-ride.fit")])}
      >
        Upload
      </button>
    </div>
  );
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("useActivityUpload", () => {
  it("sends the files as multipart with the athlete date and reloads the feed", async () => {
    const user = userEvent.setup();
    let requestedUrl = "";
    let captured: { method?: string; body?: unknown } = {};
    let changed = 0;
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      requestedUrl = urlOf(input);
      captured = {
        ...(init?.method === undefined ? {} : { method: init.method }),
        ...(init?.body === undefined ? {} : { body: init.body }),
      };
      return Promise.resolve(
        json({
          imported: [
            {
              filename: "old-ride.fit",
              id: 1_000_000_000_000_001,
              name: "Road biking",
              type: "road_biking",
              startDate: "2021-09-08T01:46:40.000Z",
            },
          ],
          failed: [],
        }),
      );
    }) as unknown as typeof fetch;
    render(
      <UploadProbe
        onUploaded={() => {
          changed += 1;
          return Promise.resolve();
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Upload" }));

    await waitFor(() =>
      expect(screen.getByTestId("imported").textContent).toBe("old-ride.fit"),
    );
    expect(requestedUrl).toContain("/api/coaching/activities/upload?");
    expect(requestedUrl).toContain("timezone=Europe%2FOslo");
    expect(requestedUrl).toContain("today=");
    expect(captured.method).toBe("POST");
    expect(captured.body).toBeInstanceOf(FormData);
    const form = captured.body as FormData;
    expect((form.get("files") as File).name).toBe("old-ride.fit");
    expect(changed).toBe(1);
    expect(screen.getByTestId("uploading").textContent).toBe("false");
  });

  it("shows the per-file failures returned by the API", async () => {
    const user = userEvent.setup();
    globalThis.fetch = (() =>
      Promise.resolve(
        json({
          imported: [],
          failed: [
            {
              filename: "old-ride.fit",
              message: "Only FIT files are supported.",
            },
          ],
        }),
      )) as unknown as typeof fetch;
    render(<UploadProbe />);

    await user.click(screen.getByRole("button", { name: "Upload" }));

    await waitFor(() =>
      expect(screen.getByTestId("failed").textContent).toBe("old-ride.fit"),
    );
    expect(screen.getByTestId("error").textContent).toBe("none");
  });

  it("surfaces a request failure", async () => {
    const user = userEvent.setup();
    globalThis.fetch = (() =>
      Promise.resolve(
        json(
          {
            error: {
              code: "bad_request",
              message: "Choose at least one FIT file to upload.",
            },
          },
          400,
        ),
      )) as unknown as typeof fetch;
    render(<UploadProbe />);

    await user.click(screen.getByRole("button", { name: "Upload" }));

    await waitFor(() =>
      expect(screen.getByTestId("error").textContent).toBe(
        "Choose at least one FIT file to upload.",
      ),
    );
    expect(screen.getByTestId("uploading").textContent).toBe("false");
  });
});
