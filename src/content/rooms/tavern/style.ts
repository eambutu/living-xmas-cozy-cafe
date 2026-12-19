import { createContext, useContext } from "react";

export const cafeStyles = [
  { id: "evening", name: "Lantern Kissaten", time: "Evening", label: "Lantern" },
  { id: "morning", name: "Sunlit Botanical Cafe", time: "Morning", label: "Botanical" },
  { id: "holiday", name: "Festive Hearth & Bakery", time: "Twilight", label: "Hearth" },
] as const;

export type CafeStyle = (typeof cafeStyles)[number]["id"];
export const CafeStyleContext = createContext<CafeStyle>("evening");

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

// Read inside the mesh component, before Drei projects its button into a
// separate DOM root. Each plugin keeps its own anchor, action and live status.
export const LabelStrength = createContext(1);

export function useWorldLabel() {
  const strength = useContext(LabelStrength);
  return {
    className: `cursor-pointer rounded-full border border-[#ffe4b4]/40 bg-[#38251e]/90 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-[#fff3d9] shadow-md transition-[opacity,scale,visibility] duration-200 hover:bg-[#624331] hover:opacity-100! hover:scale-100! motion-reduce:transition-none ${strength ? "" : "invisible hover:visible"}`,
    style: {
      opacity: strength > 0 ? 0.28 + 0.72 * strength : 0,
      scale: 0.78 + 0.22 * strength,
    },
  };
}
