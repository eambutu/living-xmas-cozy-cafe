"use client";

import { createContext, useContext, useRef, type ReactNode, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import { MathUtils } from "three";
import { useWorldContext } from "@/core/WorldProvider";
import { useRoomLiveState } from "./useRoomLiveState";

const Lighting = createContext<{
  on: boolean;
  toggle: () => void;
  power: Readonly<RefObject<number>>;
} | null>(null);

/** Read power.current in useFrame for the room's smooth 0–1 tungsten fade. */
export function useRoomLighting() {
  const lighting = useContext(Lighting);
  if (!lighting) throw new Error("useRoomLighting requires a room scene");
  return lighting;
}

export function RoomLightingProvider({ children }: { children: ReactNode }) {
  const { roomSlug } = useWorldContext();
  const [value, setOn] = useRoomLiveState(roomSlug, "overheadLightsOn", true);
  const on = value !== false;
  const travel = useRef(on ? 1 : 0);
  const power = useRef(on ? 1 : 0);

  // Sample once before any lights or meshes. Retrace the same curve on
  // reversal and cap slow frames so the filament can't snap to full power.
  useFrame((_, delta) => {
    const step = Math.min(delta, 0.12) / 0.62;
    travel.current = MathUtils.clamp(travel.current + (on ? step : -step), 0, 1);
    power.current = MathUtils.smoothstep(travel.current, 0, 1);
  }, -2);

  return (
    <Lighting.Provider value={{ on, toggle: () => setOn(!on), power }}>
      {children}
    </Lighting.Provider>
  );
}
