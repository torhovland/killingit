import { describe, expect, it } from "bun:test";
import { activitySchema } from "@killingit/shared";
import {
  mapActivityDetailsPush,
  mapActivityPush,
  mapHealthPush,
} from "./mapping.js";

describe("Garmin activity push mapping", () => {
  it("maps an activity summary to the shared activity shape", () => {
    const activity = mapActivityPush({
      userId: "garmin-user",
      summaryId: "summary-1",
      activityId: "5001968355",
      activityType: "ROAD_BIKING",
      activityName: "Morning ride",
      startTimeInSeconds: 1798000000,
      durationInSeconds: 3600,
      distanceInMeters: 32000,
      averageHeartRateInBeatsPerMinute: 142,
      averageSpeedInMetersPerSecond: 8.9,
      maxSpeedInMetersPerSecond: 12.4,
      totalElevationGainInMeters: 210,
    });

    if (activity === undefined) {
      throw new Error("expected a mapped activity");
    }
    expect(activitySchema.parse(activity)).toMatchObject({
      id: 5001968355,
      name: "Morning ride",
      type: "road_biking",
      startDate: new Date(1798000000 * 1000).toISOString(),
      distance: 32000,
      movingTime: 3600,
      elapsedTime: 3600,
      totalElevationGain: 210,
      averageHeartRate: 142,
      averageSpeed: 8.9,
      maxSpeed: 12.4,
      samples: [],
    });
  });

  it("uses a numeric summary id when a manual update omits activityId", () => {
    const activity = mapActivityPush({
      userId: "garmin-user",
      summaryId: "77",
      activityType: "RUNNING",
      startTimeInSeconds: 1798000000,
      durationInSeconds: 600,
      manual: true,
    });
    expect(activity?.id).toBe(77);
    expect(activity?.name).toBe("running");
  });

  it("maps activity details samples and laps", () => {
    const activity = mapActivityDetailsPush({
      userId: "garmin-user",
      summaryId: "summary-1-detail",
      activityId: 5001968355,
      summary: {
        activityType: "RUNNING",
        activityName: "Track intervals",
        startTimeInSeconds: 1798000000,
        durationInSeconds: 1800,
        distanceInMeters: 5000,
        averageHeartRateInBeatsPerMinute: 150,
        averageSpeedInMetersPerSecond: 2.78,
        totalElevationGainInMeters: 12,
      },
      samples: [
        {
          startTimeInSeconds: 1798000000,
          latitudeInDegree: 59.91,
          longitudeInDegree: 10.75,
          elevationInMeters: 20,
          airTemperatureCelcius: 8,
          heartRate: 130,
          speedMetersPerSecond: 2.7,
          totalDistanceInMeters: 0,
          powerInWatts: 260,
          stepsPerMinute: 170,
        },
        {
          startTimeInSeconds: 1798000001,
          bikeCadenceInRPM: 90,
          heartRate: 131,
        },
        {
          startTimeInSeconds: 1798000002,
          swimCadenceInStrokesPerMinute: 32,
        },
      ],
      laps: [
        { startTimeInSeconds: 1798000000 },
        { startTimeInSeconds: 1798000600 },
        { startTimeInSeconds: 1798001200 },
      ],
    });

    if (activity === undefined) {
      throw new Error("expected mapped details");
    }
    expect(activity.samples).toHaveLength(3);
    expect(activity.samples[0]).toEqual({
      timestamp: new Date(1798000000 * 1000).toISOString(),
      latitude: 59.91,
      longitude: 10.75,
      elevation: 20,
      temperature: 8,
      heartRate: 130,
      speed: 2.7,
      distance: 0,
      power: 260,
      cadence: 170,
    });
    expect(activity.samples[1]?.cadence).toBe(90);
    expect(activity.samples[2]?.cadence).toBe(32);
    expect(activity.laps).toEqual([
      { index: 1, startTime: new Date(1798000000 * 1000).toISOString() },
      { index: 2, startTime: new Date(1798000600 * 1000).toISOString() },
      { index: 3, startTime: new Date(1798001200 * 1000).toISOString() },
    ]);
    expect(activitySchema.parse(activity).laps).toHaveLength(3);
  });

  it("treats a single lap as no lap structure and rejects malformed details", () => {
    const activity = mapActivityDetailsPush({
      activityId: 1,
      summary: {
        startTimeInSeconds: 1798000000,
        activityType: "WALKING",
      },
      samples: [],
      laps: [{ startTimeInSeconds: 1798000000 }],
    });
    expect(activity?.laps).toBeUndefined();
    expect(mapActivityDetailsPush({ activityId: 1 })).toBeUndefined();
    expect(mapActivityPush({ userId: "u" })).toBeUndefined();
  });
});

describe("Garmin health push mapping", () => {
  it("maps daily summaries into the existing metric catalog", () => {
    expect(
      mapHealthPush("dailies", {
        calendarDate: "2026-12-25",
        steps: 8100,
        activeKilocalories: 540,
        restingHeartRateInBeatsPerMinute: 52,
        averageStressLevel: 32,
        moderateIntensityDurationInSeconds: 1800,
        vigorousIntensityDurationInSeconds: 900,
      }),
    ).toEqual({
      daily: {
        date: "2026-12-25",
        metrics: {
          resting_heart_rate: 52,
          steps: 8100,
          active_calories: 540,
          stress: 32,
          intensity_minutes: 60,
        },
      },
    });
  });

  it("maps finalized sleep while ignoring tentative nights", () => {
    const sleep = mapHealthPush("sleeps", {
      calendarDate: "2026-12-25",
      durationInSeconds: 27_600,
      awakeDurationInSeconds: 600,
      deepSleepDurationInSeconds: 5_400,
      lightSleepDurationInSeconds: 14_400,
      remSleepInSeconds: 7_200,
      validation: "ENHANCED_FINAL",
      overallSleepScore: { value: 84, qualifierKey: "GOOD" },
      timeOffsetSleepRespiration: { "0": 14.2, "60": 14.6 },
      timeOffsetSleepSpo2: { "0": 96, "60": 97 },
    });
    expect(sleep.daily?.date).toBe("2026-12-25");
    expect(sleep.daily?.metrics).toMatchObject({
      sleep_duration: 450,
      deep_sleep: 90,
      light_sleep: 240,
      rem_sleep: 120,
      awake_sleep: 10,
      sleep_score: 84,
      respiration: 14.4,
      spo2: 97,
    });
    expect(
      mapHealthPush("sleeps", {
        calendarDate: "2026-12-25",
        validation: "ENHANCED_TENTATIVE",
        sleepTimeSeconds: 100,
      }),
    ).toEqual({});
  });

  it("maps HRV, body composition, stress, user metrics, pulse ox and respiration", () => {
    expect(
      mapHealthPush("hrv", {
        calendarDate: "2026-12-25",
        lastNightAvg: 48,
      }).daily,
    ).toEqual({ date: "2026-12-25", metrics: { hrv: 48 } });

    expect(
      mapHealthPush("bodyComps", {
        measurementTimeInSeconds: 1798000000,
        measurementTimeOffsetInSeconds: 3600,
        weightInGrams: 75_450,
        bodyFatInPercent: 17.1,
      }),
    ).toEqual({
      body: [{ date: "2026-12-23", weightKg: 75.45, bodyFatPercent: 17.1 }],
    });

    expect(
      mapHealthPush("stressDetails", {
        calendarDate: "2026-12-25",
        timeOffsetStressLevelValues: { "0": 20, "180": 60 },
        timeOffsetBodyBatteryValues: { "0": 55, "180": 81 },
      }).daily,
    ).toEqual({
      date: "2026-12-25",
      metrics: {
        stress: 40,
        body_battery_high: 81,
        body_battery_low: 55,
      },
    });

    expect(
      mapHealthPush("userMetrics", {
        calendarDate: "2026-12-25",
        vo2Max: 48,
        vo2MaxCycling: 52.5,
      }).daily,
    ).toEqual({
      date: "2026-12-25",
      metrics: { vo2max: 48, vo2max_cycling: 52.5 },
    });

    expect(
      mapHealthPush("pulseox", {
        calendarDate: "2026-12-25",
        timeOffsetSpo2Values: { "0": 96, "60": 98 },
      }).daily,
    ).toEqual({ date: "2026-12-25", metrics: { spo2: 97 } });

    expect(
      mapHealthPush("allDayRespiration", {
        startTimeInSeconds: 1798000000,
        startTimeOffsetInSeconds: 3600,
        timeOffsetEpochToBreaths: { "0": 14.2, "60": 14.8 },
      }).daily,
    ).toEqual({ date: "2026-12-23", metrics: { respiration: 14.5 } });
  });

  it("ignores unsupported summary types and out-of-range values", () => {
    expect(mapHealthPush("epochs", { steps: 10 })).toEqual({});
    expect(
      mapHealthPush("dailies", {
        calendarDate: "2026-12-25",
        steps: -1,
        averageStressLevel: -1,
        restingHeartRateInBeatsPerMinute: 300,
      }),
    ).toEqual({});
  });
});
