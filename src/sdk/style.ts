import { createContext, useContext } from "react";
import type { Vector3 } from "three";
import { worldHour } from "./worldClock";

export const cafeStyles = [
  { id: "evening", name: "Lantern Kissaten", label: "Lantern" },
  { id: "morning", name: "Sunlit Botanical Cafe", label: "Botanical" },
  { id: "holiday", name: "Festive Hearth & Bakery", label: "Hearth" },
] as const;

export type CafeStyle = (typeof cafeStyles)[number]["id"];
export const CafeStyleContext = createContext<CafeStyle>("evening");
export const OverheadPower = createContext({ current: 1 });

export function useCafeStyle() {
  return useContext(CafeStyleContext);
}

export function scheduledStyle(now: Date) {
  const hour = worldHour(now.getTime());
  return hour >= 7 && hour < 17 ? 1 : 2;
}

interface HearthFrame {
  level: number;
  flight: number;
  sinceLanding: number;
  grip?: { position: Vector3; yaw: number };
}

export const HearthContext = createContext<() => HearthFrame>(() => ({ level: 1, flight: 1, sinceLanding: 10 }));

export function isCompactViewport() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse), (max-width: 768px)").matches
  );
}

const shadowMapSize = isCompactViewport() ? 1024 : 1536;

export const directionalShadows = {
  "shadow-camera-left": -10,
  "shadow-camera-right": 10,
  "shadow-camera-top": 10,
  "shadow-camera-bottom": -10,
  "shadow-normalBias": 0.025,
  "shadow-bias": -0.0003,
  castShadow: true,
  "shadow-mapSize-width": shadowMapSize,
  "shadow-mapSize-height": shadowMapSize,
};
