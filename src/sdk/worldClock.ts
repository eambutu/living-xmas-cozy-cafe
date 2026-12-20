import { createContext, useContext, type RefObject } from "react";
import { MathUtils } from "three";

export const WORLD_TIME_ZONE = "America/Chicago";

const centralTime = new Intl.DateTimeFormat("en-US", {
  timeZone: WORLD_TIME_ZONE,
  hour: "numeric",
  minute: "numeric",
  hourCycle: "h23",
});

// Cache Chicago hour/minute per UTC minute so 60fps frames do zero Intl allocations.
let cachedUtcMinute = Number.NaN;
let cachedHour = 0;
let cachedMinute = 0;

/** US Central wall-clock hour (0..24), DST-aware, driven by synced UTC so every guest sees the same sky. */
export function worldHour(now = Date.now()) {
  const utcMinute = Math.floor(now / 60_000);
  if (utcMinute !== cachedUtcMinute) {
    let hour = 0;
    let minute = 0;
    for (const part of centralTime.formatToParts(utcMinute * 60_000)) {
      if (part.type === "hour") hour = Number(part.value) % 24;
      else if (part.type === "minute") minute = Number(part.value);
    }
    cachedUtcMinute = utcMinute;
    cachedHour = hour;
    cachedMinute = minute;
  }
  const msInMinute = now - utcMinute * 60_000;
  return cachedHour + (cachedMinute + msInMinute / 60_000) / 60;
}

export function parseWorldTime(value: string | null) {
  if (!value || !/^\d+(\.\d+)?$/.test(value)) return null;
  const hour = Number(value);
  return hour <= 24 ? hour % 24 : null;
}

export function worldPhase(hour: number) {
  if (hour < 5.5 || hour >= 20) return "Starry Night";
  if (hour < 7.5) return "Dawn";
  if (hour < 12) return "Morning";
  if (hour < 16) return "Day";
  if (hour < 18.5) return "Golden Hour";
  return "Twilight";
}

export function worldTimeLabel(hour: number) {
  const minutes = Math.floor(hour * 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${worldPhase(hour)} · ${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)} CT`;
}

const { clamp, smoothstep } = MathUtils;

function approach(current: number, target: number, maxChange: number) {
  return clamp(target, current - maxChange, current + maxChange);
}

/** Continuous weights, including at midnight. Render loops can reuse a sample. */
export function atmosphere(
  hour: number,
  sample = { hour, daylight: 0, dawn: 0, golden: 0, stars: 0, settled: true },
  maxChange = 1,
) {
  const sunrise = smoothstep(hour, 5.5, 7.5);
  const sunset = smoothstep(hour, 17, 19.5);
  const dawn = smoothstep(hour, 5.5, 6.5) - smoothstep(hour, 6.5, 7.5);
  const golden = smoothstep(hour, 16, 17.5) - smoothstep(hour, 17.5, 19.5);
  const stars = 1 - smoothstep(hour, 5.5, 6.5) + smoothstep(hour, 18.5, 20);
  sample.hour = hour;
  sample.daylight = approach(sample.daylight, sunrise - sunset, maxChange);
  sample.dawn = approach(sample.dawn, dawn, maxChange);
  sample.golden = approach(sample.golden, golden, maxChange);
  sample.stars = approach(sample.stars, stars, maxChange);
  sample.settled = sample.daylight === sunrise - sunset && sample.dawn === dawn &&
    sample.golden === golden && sample.stars === stars;
  return sample;
}

export const WorldClockContext = createContext<Readonly<RefObject<ReturnType<typeof atmosphere>>>>({
  current: atmosphere(10),
});

/** Read .current in useFrame. The renderer samples once before room lighting. */
export function useWorldClock() {
  return useContext(WorldClockContext);
}
