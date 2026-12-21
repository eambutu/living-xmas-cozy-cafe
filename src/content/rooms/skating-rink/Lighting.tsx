"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, type ReactNode, type RefObject } from "react";
import * as THREE from "three";
import { directionalShadows, OverheadPower, useWorldClock } from "@sdk";
import { RINK } from "./layout";

const { lerp } = THREE.MathUtils;

// Exactly two dynamic point lights, one over each half of the rink.
const POOLS: [number, number, number][] = [
  [RINK.x - RINK.w / 4, 4.2, RINK.z],
  [RINK.x + RINK.w / 4, 4.2, RINK.z],
];

export function SkatingRinkLighting({
  children,
  ambientColor,
  power,
}: {
  children: ReactNode;
  ambientColor: string;
  power: RefObject<number>;
}) {
  const world = useWorldClock();
  const palette = useMemo(
    () => ({
      warm: new THREE.Color(ambientColor),
      night: new THREE.Color("#6c7fb8"),
      skyDay: new THREE.Color("#dcefff"),
      skyNight: new THREE.Color("#55669e"),
      snowDay: new THREE.Color("#f3e6da"),
      snowNight: new THREE.Color("#3e4770"),
      sunDay: new THREE.Color("#fff1d6"),
      moon: new THREE.Color("#a9bcff"),
      golden: new THREE.Color("#ffb879"),
    }),
    [ambientColor],
  );

  const ambient = useRef<THREE.AmbientLight>(null!);
  const hemi = useRef<THREE.HemisphereLight>(null!);
  const key = useRef<THREE.DirectionalLight>(null!);
  const pools = useRef<(THREE.PointLight | null)[]>([]);

  useFrame(() => {
    const { daylight, golden, dawn } = world.current;
    const watts = power.current;
    // Moonlit fill rises a little at night when the lamps are switched off,
    // so the path and ice stay readable without any lamp light.
    const moonFill = (1 - watts) * (1 - daylight);
    ambient.current.intensity = lerp(0.34, 0.62, daylight) + 0.08 * watts + 0.16 * moonFill;
    ambient.current.color.copy(palette.night).lerp(palette.warm, daylight);
    hemi.current.intensity = lerp(0.6, 1.15, daylight) + 0.22 * moonFill;
    hemi.current.color.copy(palette.skyNight).lerp(palette.skyDay, daylight);
    hemi.current.groundColor.copy(palette.snowNight).lerp(palette.snowDay, daylight);
    key.current.intensity = lerp(0.55, 1.6, daylight);
    key.current.color.copy(palette.moon).lerp(palette.sunDay, daylight).lerp(palette.golden, 0.6 * (golden + dawn));
    // Rink lights matter most after dark, and still glow gently by day.
    const boost = lerp(13, 3.5, daylight) * watts;
    for (const light of pools.current) if (light) light.intensity = boost;
  }, -1);

  return (
    <OverheadPower.Provider value={power}>
      <ambientLight ref={ambient} />
      <hemisphereLight ref={hemi} />
      <directionalLight
        ref={key}
        position={[-7, 12, 6]}
        {...directionalShadows}
        shadow-camera-left={-15}
        shadow-camera-right={15}
        shadow-camera-top={12}
        shadow-camera-bottom={-12}
      />
      {POOLS.map((position, i) => (
        <pointLight
          key={i}
          ref={(light) => { pools.current[i] = light; }}
          position={position}
          color="#ffbb67"
          distance={12}
          decay={1.6}
        />
      ))}
      {children}
    </OverheadPower.Provider>
  );
}
