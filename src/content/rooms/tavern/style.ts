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
