import { createContext, useContext, type RefObject } from "react";
import { MathUtils } from "three";

export const CYCLE_MS = 24 * 60 * 1000;

/** Unix timestamps keep all guests on the same cycle, independent of time zone. */
export function worldHour(now = Date.now()) {
  return (now % CYCLE_MS) / 60_000;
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
  return `${worldPhase(hour)} · ${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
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
