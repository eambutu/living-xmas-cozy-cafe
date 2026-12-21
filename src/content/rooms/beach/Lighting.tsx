"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, type ReactNode, type RefObject } from "react";
import * as THREE from "three";
import { directionalShadows, OverheadPower, useWorldClock } from "@sdk";

const { lerp } = THREE.MathUtils;

export function BeachLighting({
  children,
  ambientColor,
  power,
}: {
  children: ReactNode;
  ambientColor: string;
  power: RefObject<number>;
}) {
  const world = useWorldClock();
  const palette = useMemo(() => ({
    ambient: new THREE.Color(ambientColor), sun: new THREE.Color("#fff8e8"),
    dim: new THREE.Color("#5e6f9c"), sky: new THREE.Color("#d4f0ff"),
    night: new THREE.Color("#7c94c4"), dusk: new THREE.Color("#ffb88c"),
    sand: new THREE.Color("#e8c493"), shade: new THREE.Color("#4b5169"),
    key: new THREE.Color("#fff3cf"), moon: new THREE.Color("#b8ccff"),
  }), [ambientColor]);

  const ambient = useRef<THREE.AmbientLight>(null!);
  const hemi = useRef<THREE.HemisphereLight>(null!);
  const key = useRef<THREE.DirectionalLight>(null!);
  const westString = useRef<THREE.PointLight>(null!);
  const eastString = useRef<THREE.PointLight>(null!);

  useFrame(() => {
    const light = power.current;
    const { daylight, dawn, golden } = world.current;
    const warmth = dawn + golden;
    ambient.current.intensity = lerp(0.3, 0.62, daylight) + 0.2 * light;
    ambient.current.color.copy(palette.ambient).lerp(palette.sun, daylight)
      .lerp(palette.dim, (1 - light) * (1 - daylight) * 0.45);

    hemi.current.intensity = lerp(0.55, 1.05, daylight) + 0.3 * light;
    hemi.current.color.copy(palette.night).lerp(palette.sky, daylight).lerp(palette.dusk, warmth);
    hemi.current.groundColor.copy(palette.shade).lerp(palette.sand, daylight);
    key.current.intensity = lerp(0.68, 1.55, daylight) + 0.3 * light;
    key.current.color.copy(palette.moon).lerp(palette.key, daylight).lerp(palette.dusk, warmth);
    key.current.position.set(9, 11 + 3 * daylight, -7 + 13 * daylight);

    const stringBoost = lerp(12.5, 2.5, daylight * (1 - 0.7 * warmth));
    westString.current.intensity = stringBoost * light;
    eastString.current.intensity = stringBoost * light;
  }, -1);

  return (
    <OverheadPower.Provider value={power}>
      <ambientLight ref={ambient} />
      <hemisphereLight ref={hemi} />
      <directionalLight
        ref={key}
        {...directionalShadows}
        shadow-camera-left={-14}
        shadow-camera-right={14}
        shadow-camera-top={12}
        shadow-camera-bottom={-12}
      />
      <pointLight
        ref={westString}
        position={[-2.2, 3.8, 0]}
        color="#ffbe6b"
        distance={10}
      />
      <pointLight
        ref={eastString}
        position={[4.2, 3.8, 0]}
        color="#ffbe6b"
        distance={10}
      />
      {children}
    </OverheadPower.Provider>
  );
}
