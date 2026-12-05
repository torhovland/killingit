import "./setup.js";
import { describe, expect, it } from "bun:test";
import {
  dbAthleteReadingStore,
  EMPTY_ATHLETE_READING_STATE,
  fullReadingDue,
} from "../src/coaching/athleteReadingState.js";
import { dbUserStore } from "../src/users/store.js";
import { countRows } from "./database.js";
import { setupIntegrationSuite } from "./setup.js";

setupIntegrationSuite();

describe("athlete reading state", () => {
  it("starts with no watermark before the first read", async () => {
    const user = await dbUserStore.ensureUser("auth0|reading-state-empty");

    expect(await dbAthleteReadingStore.load(user.id)).toEqual(
      EMPTY_ATHLETE_READING_STATE,
    );
    expect(fullReadingDue(EMPTY_ATHLETE_READING_STATE, new Date())).toBe(true);
  });

  it("records the watermark and the full-read timestamp", async () => {
    const user = await dbUserStore.ensureUser("auth0|reading-state-full");
    const watermark = new Date("2026-11-10T09:00:00Z");

    await dbAthleteReadingStore.record(user.id, {
      watermark,
      fullRead: true,
    });
    const state = await dbAthleteReadingStore.load(user.id);

    expect(state.watermark?.getTime()).toBe(watermark.getTime());
    expect(state.lastFullReadAt).not.toBeNull();
    expect(fullReadingDue(state, new Date())).toBe(false);
  });

  it("moves the watermark without touching the full-read timestamp", async () => {
    const user = await dbUserStore.ensureUser("auth0|reading-state-delta");
    await dbAthleteReadingStore.record(user.id, {
      watermark: new Date("2026-11-10T09:00:00Z"),
      fullRead: true,
    });
    const fullReadAt = (await dbAthleteReadingStore.load(user.id))
      .lastFullReadAt;
    const watermark = new Date("2026-11-12T09:00:00Z");

    await dbAthleteReadingStore.record(user.id, {
      watermark,
      fullRead: false,
    });
    const state = await dbAthleteReadingStore.load(user.id);

    expect(state.watermark?.getTime()).toBe(watermark.getTime());
    expect(state.lastFullReadAt?.getTime()).toBe(fullReadAt?.getTime());
  });

  it("removes the state with the account", async () => {
    const user = await dbUserStore.ensureUser("auth0|reading-state-cascade");
    await dbAthleteReadingStore.record(user.id, {
      watermark: new Date("2026-11-10T09:00:00Z"),
      fullRead: true,
    });
    expect(await countRows("athlete_reading_state")).toBe(1);

    await dbUserStore.deleteUser(user.sub);

    expect(await countRows("athlete_reading_state")).toBe(0);
  });
});
