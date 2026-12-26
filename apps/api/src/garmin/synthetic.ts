import {
  addDays,
  type Activity,
  type GarminDailyResponse,
} from "@killingit/shared";
import { recordGarminActivity } from "../coaching/activityStore.js";
import { recordGarminDailyMetrics } from "../metrics/dailyMetrics.js";

/** Non-production deployments use invented activities instead of a Garmin app. */
export function syntheticGarminDataEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.GARMIN_SYNTHETIC_DATA === "true";
}

function at(date: string, time: string): string {
  return new Date(`${date}T${time}:00Z`).toISOString();
}

/** Three invented activities dated around `today`, never a real athlete. */
function syntheticActivities(today: string): Activity[] {
  const runDate = addDays(today, -1);
  const rideDate = addDays(today, -2);
  const strengthDate = addDays(today, -4);
  const runStart = at(runDate, "07:00");
  const rideStart = at(rideDate, "09:00");
  const strengthStart = at(strengthDate, "18:00");
  return [
    {
      id: 900_000_001,
      source: "garmin",
      deviceModel: "Synthetic Forerunner",
      name: "Synthetic easy run",
      type: "running",
      startDate: runStart,
      distance: 5000,
      movingTime: 1800,
      elapsedTime: 1860,
      totalElevationGain: 35,
      averageHeartRate: 138,
      averageSpeed: 5000 / 1800,
      maxSpeed: 3.4,
      samples: [
        {
          timestamp: runStart,
          latitude: 59.91,
          longitude: 10.75,
          heartRate: 128,
          speed: 2.7,
          distance: 0,
          elevation: 20,
          cadence: 168,
        },
        {
          timestamp: new Date(Date.parse(runStart) + 10 * 60_000).toISOString(),
          latitude: 59.915,
          longitude: 10.76,
          heartRate: 142,
          speed: 2.85,
          distance: 1700,
          elevation: 28,
          cadence: 172,
        },
        {
          timestamp: new Date(Date.parse(runStart) + 20 * 60_000).toISOString(),
          latitude: 59.92,
          longitude: 10.77,
          heartRate: 150,
          speed: 2.9,
          distance: 3400,
          elevation: 32,
          cadence: 176,
        },
      ],
    },
    {
      id: 900_000_002,
      name: "Synthetic tempo ride",
      type: "cycling",
      startDate: rideStart,
      distance: 32_000,
      movingTime: 4200,
      elapsedTime: 4400,
      totalElevationGain: 260,
      averageHeartRate: 145,
      averageSpeed: 32_000 / 4200,
      maxSpeed: 12.5,
      samples: [
        {
          timestamp: rideStart,
          latitude: 59.9,
          longitude: 10.7,
          heartRate: 135,
          power: 210,
          speed: 7.5,
          distance: 0,
          elevation: 40,
          cadence: 88,
        },
        {
          timestamp: new Date(
            Date.parse(rideStart) + 30 * 60_000,
          ).toISOString(),
          latitude: 59.95,
          longitude: 10.8,
          heartRate: 152,
          power: 245,
          speed: 8.4,
          distance: 14_000,
          elevation: 120,
          cadence: 92,
        },
      ],
    },
    {
      id: 900_000_003,
      name: "Synthetic strength session",
      type: "strength_training",
      startDate: strengthStart,
      distance: 0,
      movingTime: 2700,
      elapsedTime: 3000,
      totalElevationGain: 0,
      averageHeartRate: 112,
      samples: [],
      strengthSets: [
        {
          setType: "active",
          repetitions: 8,
          weightKg: 60,
          exercises: [{ category: "SQUAT", name: null }],
        },
        {
          setType: "rest",
          durationSeconds: 90,
          exercises: [],
        },
      ],
    },
  ];
}

/** Invented daily health values for the last two days. */
function syntheticDailyHealth(today: string): GarminDailyResponse[] {
  const yesterday = addDays(today, -1);
  const twoDaysAgo = addDays(today, -2);
  return [
    {
      date: yesterday,
      metrics: {
        resting_heart_rate: 52,
        sleep_duration: 455,
        sleep_score: 84,
        deep_sleep: 95,
        light_sleep: 250,
        rem_sleep: 110,
        awake_sleep: 12,
        hrv: 48,
        spo2: 96,
        respiration: 14.2,
        stress: 32,
        body_battery_high: 82,
        body_battery_low: 28,
        steps: 8100,
        active_calories: 540,
        intensity_minutes: 55,
        training_readiness: 78,
        recovery_time: 360,
        vo2max: 49.5,
      },
    },
    {
      date: twoDaysAgo,
      metrics: {
        resting_heart_rate: 54,
        sleep_duration: 420,
        sleep_score: 76,
        stress: 38,
        steps: 6400,
        active_calories: 410,
        intensity_minutes: 30,
      },
    },
  ];
}

/** Seeds invented Garmin activities and health metrics for one account. */
export async function seedSyntheticGarminData(
  userId: number,
  today: string,
): Promise<void> {
  for (const activity of syntheticActivities(today)) {
    await recordGarminActivity(userId, activity);
  }
  for (const day of syntheticDailyHealth(today)) {
    await recordGarminDailyMetrics(userId, day);
  }
}
