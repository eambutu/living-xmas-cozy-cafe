export const WEATHER_KEY = "roomWeather";
export const WEATHER_COOLDOWN_MS = 30_000;

export type Condition = "clear" | "cloudy" | "rain" | "snow";
export type RoomWeather = { condition: Condition; changedAt: number };

export function isCondition(value: unknown): value is Condition {
  return value === "clear" || value === "cloudy" || value === "rain" || value === "snow";
}

export function isRoomWeather(value: unknown): value is RoomWeather {
  return !!value && typeof value === "object" && Object.keys(value).length === 2 &&
    "condition" in value && isCondition(value.condition) &&
    "changedAt" in value && typeof value.changedAt === "number" && Number.isSafeInteger(value.changedAt);
}

export function weatherCooldown(value: unknown, now: number) {
  return isRoomWeather(value) ? Math.max(0, value.changedAt + WEATHER_COOLDOWN_MS - now) : 0;
}
