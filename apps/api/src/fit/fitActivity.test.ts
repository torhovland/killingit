import { describe, expect, it } from "bun:test";
import { FitParseError, parseFit, FIT_EPOCH_SECONDS } from "./parseFit.js";
import { mapFitActivity, uploadedActivityId } from "./mapFitActivity.js";
import {
  fitField,
  fitFixture,
  type FitFixtureMessage,
} from "../testFixtures/fit.js";

const START_SECONDS = 1_000_000_000;
const SEMICIRCLES = 2 ** 31 / 180;

function semicircles(degrees: number): number {
  return Math.round(degrees * SEMICIRCLES);
}

function altitudeRaw(metres: number): number {
  return Math.round((metres + 500) * 5);
}

function cyclingFixture(
  options: Parameters<typeof fitFixture>[1] = {},
): Uint8Array {
  const messages: FitFixtureMessage[] = [
    {
      global: 0,
      fields: [
        fitField.uint8(0, 4),
        fitField.uint32(4, START_SECONDS),
        fitField.string(8, "Edge 1040"),
      ],
    },
    {
      global: 18,
      fields: [
        fitField.uint32(2, START_SECONDS),
        fitField.uint8(5, 2),
        fitField.uint8(6, 7),
        fitField.uint32(7, 3_660_000),
        fitField.uint32(8, 3_600_000),
        fitField.uint32(9, 3_200_000),
        fitField.uint16(14, 8_900),
        fitField.uint16(15, 12_400),
        fitField.uint8(16, 142),
        fitField.uint16(20, 215),
        fitField.uint16(22, 210),
        fitField.uint16(34, 240),
      ],
    },
    {
      global: 20,
      fields: [
        fitField.uint32(253, START_SECONDS),
        fitField.sint32(0, semicircles(59.91)),
        fitField.sint32(1, semicircles(10.75)),
        fitField.uint16(2, altitudeRaw(20)),
        fitField.uint8(3, 130),
        fitField.uint8(4, 90),
        fitField.uint32(5, 0),
        fitField.uint16(6, 8_333),
        fitField.uint16(7, 210),
        fitField.sint8(13, 8),
      ],
    },
    {
      global: 20,
      fields: [
        fitField.uint32(253, START_SECONDS + 60),
        fitField.sint32(0, semicircles(59.92)),
        fitField.sint32(1, semicircles(10.76)),
        fitField.uint16(2, altitudeRaw(35)),
        fitField.uint8(3, 150),
        fitField.uint8(4, 94),
        fitField.uint32(5, 100_000),
        fitField.uint16(6, 9_100),
        fitField.uint16(7, 250),
      ],
    },
    {
      global: 19,
      fields: [
        fitField.uint32(2, START_SECONDS),
        fitField.uint32(7, 1_800_000),
        fitField.uint32(8, 1_750_000),
        fitField.uint32(9, 1_500_000),
        fitField.uint16(13, 8_500),
        fitField.uint8(15, 138),
        fitField.uint16(19, 200),
        fitField.uint16(21, 110),
      ],
    },
    {
      global: 19,
      fields: [
        fitField.uint32(2, START_SECONDS + 1_800),
        fitField.uint32(7, 1_860_000),
        fitField.uint32(8, 1_850_000),
        fitField.uint32(9, 1_700_000),
        fitField.uint16(13, 9_200),
        fitField.uint8(15, 146),
        fitField.uint16(19, 230),
        fitField.uint16(21, 100),
      ],
    },
  ];
  return fitFixture(messages, options);
}

describe("FIT activity parsing", () => {
  it("maps a cycling session, samples and laps into the shared activity shape", () => {
    const bytes = cyclingFixture();
    const parsed = parseFit(bytes);
    const id = uploadedActivityId(bytes);
    const activity = mapFitActivity(parsed, id);

    expect(activity.id).toBe(id);
    expect(id).toBeGreaterThanOrEqual(1_000_000_000_000_000);
    expect(id).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
    expect(uploadedActivityId(bytes)).toBe(id);
    expect(activity).toMatchObject({
      source: "upload",
      deviceModel: "Edge 1040",
      name: "Road biking",
      type: "road_biking",
      startDate: new Date(
        (START_SECONDS + FIT_EPOCH_SECONDS) * 1000,
      ).toISOString(),
      distance: 32_000,
      movingTime: 3600,
      elapsedTime: 3660,
      totalElevationGain: 210,
      averageHeartRate: 142,
      averageSpeed: 8.9,
      maxSpeed: 12.4,
      averagePower: 215,
      normalizedPower: 240,
    });
    expect(activity.samples).toHaveLength(2);
    expect(activity.samples[0]).toMatchObject({
      timestamp: new Date(
        (START_SECONDS + FIT_EPOCH_SECONDS) * 1000,
      ).toISOString(),
      elevation: 20,
      heartRate: 130,
      cadence: 90,
      distance: 0,
      speed: 8.333,
      power: 210,
      temperature: 8,
    });
    expect(activity.samples[0]?.latitude).toBeCloseTo(59.91, 5);
    expect(activity.samples[0]?.longitude).toBeCloseTo(10.75, 5);
    expect(activity.samples[1]).toMatchObject({
      elevation: 35,
      heartRate: 150,
      cadence: 94,
      distance: 1000,
      speed: 9.1,
      power: 250,
    });
    expect(activity.laps).toEqual([
      {
        index: 1,
        startTime: new Date(
          (START_SECONDS + FIT_EPOCH_SECONDS) * 1000,
        ).toISOString(),
        distance: 15_000,
        movingTime: 1750,
        elapsedTime: 1800,
        averageHeartRate: 138,
        averagePower: 200,
        averageSpeed: 8.5,
        totalElevationGain: 110,
      },
      {
        index: 2,
        startTime: new Date(
          (START_SECONDS + 1800 + FIT_EPOCH_SECONDS) * 1000,
        ).toISOString(),
        distance: 17_000,
        movingTime: 1850,
        elapsedTime: 1860,
        averageHeartRate: 146,
        averagePower: 230,
        averageSpeed: 9.2,
        totalElevationGain: 100,
      },
    ]);
  });

  it("doubles per-leg running cadence to steps per minute", () => {
    const bytes = fitFixture([
      {
        global: 18,
        fields: [
          fitField.uint32(2, START_SECONDS),
          fitField.uint8(5, 1),
          fitField.uint8(6, 3),
          fitField.uint32(8, 600_000),
        ],
      },
      {
        global: 20,
        fields: [
          fitField.uint32(253, START_SECONDS),
          fitField.uint8(3, 140),
          fitField.uint8(4, 85),
        ],
      },
    ]);
    const activity = mapFitActivity(parseFit(bytes), uploadedActivityId(bytes));

    expect(activity.type).toBe("trail_running");
    expect(activity.samples[0]?.cadence).toBe(170);
  });

  it("supports big-endian records and compressed timestamps", () => {
    const bytes = fitFixture(
      [
        {
          global: 18,
          fields: [
            fitField.uint32(2, START_SECONDS),
            fitField.uint8(5, 1),
            fitField.uint32(8, 120_000),
          ],
        },
        {
          global: 20,
          fields: [
            fitField.uint32(253, START_SECONDS),
            fitField.sint32(0, semicircles(60.1)),
            fitField.sint32(1, semicircles(11.2)),
          ],
        },
        {
          global: 20,
          compressedOffset: 5,
          fields: [
            fitField.uint32(253, START_SECONDS + 5),
            fitField.sint32(0, semicircles(60.2)),
            fitField.sint32(1, semicircles(11.3)),
          ],
        },
      ],
      { bigEndian: true },
    );

    const activity = mapFitActivity(parseFit(bytes), uploadedActivityId(bytes));

    expect(activity.samples).toHaveLength(2);
    expect(activity.samples[0]?.latitude).toBeCloseTo(60.1, 5);
    expect(activity.samples[1]?.timestamp).toBe(
      new Date((START_SECONDS + 5 + FIT_EPOCH_SECONDS) * 1000).toISOString(),
    );
  });

  it("maps strength sets including exercise categories and weights", () => {
    const bytes = fitFixture([
      {
        global: 18,
        fields: [
          fitField.uint32(2, START_SECONDS),
          fitField.uint8(5, 10),
          fitField.uint8(6, 20),
          fitField.uint32(8, 1_800_000),
        ],
      },
      {
        global: 225,
        fields: [
          fitField.uint32(253, START_SECONDS),
          fitField.uint32(0, 45_000),
          fitField.uint16(3, 8),
          fitField.uint16(4, 960),
          fitField.uint8(5, 1),
          fitField.uint32(6, START_SECONDS),
          fitField.uint16Array(7, [28]),
        ],
      },
      {
        global: 225,
        fields: [
          fitField.uint32(253, START_SECONDS + 60),
          fitField.uint32(0, 90_000),
          fitField.uint8(5, 0),
          fitField.uint32(6, START_SECONDS + 60),
        ],
      },
    ]);

    const activity = mapFitActivity(parseFit(bytes), uploadedActivityId(bytes));

    expect(activity.type).toBe("strength_training");
    expect(activity.strengthSets).toEqual([
      {
        setType: "active",
        startTime: new Date(
          (START_SECONDS + FIT_EPOCH_SECONDS) * 1000,
        ).toISOString(),
        durationSeconds: 45,
        repetitions: 8,
        weightKg: 60,
        exercises: [{ category: "SQUAT", name: null }],
      },
      {
        setType: "rest",
        startTime: new Date(
          (START_SECONDS + 60 + FIT_EPOCH_SECONDS) * 1000,
        ).toISOString(),
        durationSeconds: 90,
        exercises: [],
      },
    ]);
  });

  it("rejects non-FIT, damaged and empty files", () => {
    expect(() => parseFit(new TextEncoder().encode("<gpx/>"))).toThrow(
      FitParseError,
    );
    expect(() => parseFit(cyclingFixture({ corruptFileCrc: true }))).toThrow(
      /checksum/,
    );
    const truncated = cyclingFixture();
    expect(() => parseFit(truncated.subarray(0, 20))).toThrow(FitParseError);
    const empty = fitFixture([{ global: 0, fields: [fitField.uint8(0, 4)] }]);
    expect(() =>
      mapFitActivity(parseFit(empty), uploadedActivityId(empty)),
    ).toThrow(/does not contain an activity/);
  });
});
