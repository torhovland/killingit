import { describe, expect, it } from "bun:test";
import type { Activity } from "@killingit/shared";
import {
  authenticatedRequest,
  makeTestApp as makeApp,
} from "../../testFixtures/app.js";
import { expectValidationFailure } from "../../testFixtures/validation.js";
import { fitField, fitFixture } from "../../testFixtures/fit.js";

const START_SECONDS = 1_000_000_000;

function rideFit(): Uint8Array {
  return fitFixture([
    {
      global: 18,
      fields: [
        fitField.uint32(2, START_SECONDS),
        fitField.uint8(5, 2),
        fitField.uint8(6, 7),
        fitField.uint32(7, 3_600_000),
        fitField.uint32(8, 3_600_000),
        fitField.uint32(9, 3_000_000),
      ],
    },
  ]);
}

function uploadRequest(
  files: File[],
  query = "today=2026-10-21&timezone=Europe%2FOslo",
): Request {
  const form = new FormData();
  for (const file of files) {
    form.append("files", file);
  }
  return authenticatedRequest(`/api/coaching/activities/upload?${query}`, {
    method: "POST",
    body: form,
  });
}

describe("coaching activity file upload", () => {
  it("imports one or more FIT files, reports failed files, and triggers the plan", async () => {
    const saved: Array<{ userId: number; activity: Activity }> = [];
    const triggers: Array<{
      userId: number;
      today: string;
      timezone: string | undefined;
    }> = [];
    const app = makeApp({
      recordUploadedActivity: (userId, activity) => {
        saved.push({ userId, activity });
        return Promise.resolve(true);
      },
      triggerPlanGeneration: (_deps, options) => {
        triggers.push({
          userId: options.userId,
          today: options.today,
          timezone: options.timezone,
        });
        return Promise.resolve(true);
      },
    });

    const res = await app.fetch(
      uploadRequest([
        new File([rideFit()], "old-ride.fit"),
        new File(["not a fit file"], "broken.fit"),
      ]),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      imported: Array<{
        filename: string;
        id: number;
        name: string;
        type: string;
      }>;
      failed: Array<{ filename: string; message: string }>;
    };
    expect(saved).toHaveLength(1);
    expect(saved[0]?.userId).toBe(42);
    expect(saved[0]?.activity).toMatchObject({
      name: "Road biking",
      type: "road_biking",
      distance: 30_000,
      movingTime: 3600,
      elapsedTime: 3600,
    });
    expect(body.imported).toHaveLength(1);
    expect(body.imported[0]).toMatchObject({
      filename: "old-ride.fit",
      id: saved[0]?.activity.id,
      name: "Road biking",
      type: "road_biking",
    });
    expect(body.failed).toHaveLength(1);
    expect(body.failed[0]?.filename).toBe("broken.fit");
    expect(body.failed[0]?.message).toContain("FIT");
    expect(triggers).toEqual([
      {
        userId: 42,
        today: "2026-10-21",
        timezone: "Europe/Oslo",
      },
    ]);
  });

  it("explains that GPX and TCX files lack the full activity data", async () => {
    const app = makeApp({
      recordUploadedActivity: () => Promise.resolve(true),
      triggerPlanGeneration: () => Promise.resolve(true),
    });

    const res = await app.fetch(
      uploadRequest([new File(["<gpx/>"], "old-ride.gpx")]),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      imported: unknown[];
      failed: Array<{ filename: string; message: string }>;
    };
    expect(body.imported).toEqual([]);
    expect(body.failed[0]?.message).toContain("GPX and TCX");
  });

  it("does not resurrect an uploaded activity that was deleted", async () => {
    let triggered = false;
    const app = makeApp({
      recordUploadedActivity: () => Promise.resolve(false),
      triggerPlanGeneration: () => {
        triggered = true;
        return Promise.resolve(true);
      },
    });

    const res = await app.fetch(
      uploadRequest([new File([rideFit()], "ride.fit")]),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      imported: unknown[];
      failed: Array<{ message: string }>;
    };
    expect(body.imported).toEqual([]);
    expect(body.failed[0]?.message).toContain("deleted");
    expect(triggered).toBe(false);
  });

  it("validates that at least one file and a today date were sent", async () => {
    const app = makeApp({});

    const empty = await app.fetch(
      authenticatedRequest("/api/coaching/activities/upload?today=2026-10-21", {
        method: "POST",
        body: new FormData(),
      }),
    );
    expect(empty.status).toBe(400);
    const emptyBody = (await empty.json()) as {
      error: { code: string; message: string };
    };
    expect(emptyBody.error.code).toBe("bad_request");
    expect(emptyBody.error.message).toContain("FIT file");

    const missingToday = await app.fetch(
      uploadRequest([new File([rideFit()], "ride.fit")], ""),
    );
    await expectValidationFailure(missingToday);
  });
});
