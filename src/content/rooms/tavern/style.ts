import { createContext, useContext } from "react";

export const cafeStyles = [
  { id: "evening", name: "Lantern Kissaten", time: "Evening", label: "Lantern" },
  { id: "morning", name: "Sunlit Botanical Cafe", time: "Morning", label: "Botanical" },
  { id: "holiday", name: "Festive Hearth & Bakery", time: "Twilight", label: "Hearth" },
] as const;

export type CafeStyle = (typeof cafeStyles)[number]["id"];
export const CafeStyleContext = createContext<CafeStyle>("evening");
export const OverheadPower = createContext({ current: 1 });

export function useCafeStyle() {
  return useContext(CafeStyleContext);
}

const centralTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  hour: "numeric",
  hourCycle: "h23",
});

export function scheduledStyle(now: Date) {
  const hour = Number(centralTime.format(now));
  return hour >= 7 && hour < 17 ? 1 : 2;
}
