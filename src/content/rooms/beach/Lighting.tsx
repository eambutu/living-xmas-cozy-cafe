"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, type ReactNode, type RefObject } from "react";
import * as THREE from "three";
import { directionalShadows, OverheadPower, useCafeStyle } from "@sdk";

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
  const style = useCafeStyle();
  const morning = style === "morning";
  const evening = style === "evening";

  const palette = useMemo(
    () => ({
      ambient: new THREE.Color(
        morning ? "#fff8e8" : evening ? "#ffd9be" : ambientColor,
      ),
      ambientDim: new THREE.Color(
        morning ? "#dceeff" : evening ? "#8c7699" : "#5e6f9c",
      ),
      sky: new THREE.Color(
        morning ? "#d4f0ff" : evening ? "#ffb88c" : "#7c94c4",
      ),
      ground: new THREE.Color(
        morning ? "#e8c493" : evening ? "#b57c59" : "#4b5169",
      ),
      key: new THREE.Color(
        morning ? "#fff3cf" : evening ? "#ffc68a" : "#b8ccff",
      ),
    }),
    [morning, evening, ambientColor],
  );

  const ambient = useRef<THREE.AmbientLight>(null!);
  const hemi = useRef<THREE.HemisphereLight>(null!);
  const key = useRef<THREE.DirectionalLight>(null!);
  const westString = useRef<THREE.PointLight>(null!);
  const eastString = useRef<THREE.PointLight>(null!);

  useFrame(() => {
    const light = power.current;
    const dark = 1 - light;

    ambient.current.intensity = morning
      ? lerp(0.62, 0.84, light)
      : evening
        ? lerp(0.38, 0.62, light)
        : lerp(0.3, 0.48, light);
    ambient.current.color
      .copy(palette.ambient)
      .lerp(palette.ambientDim, dark * 0.45);

    hemi.current.intensity = morning
      ? lerp(1.05, 1.35, light)
      : evening
        ? lerp(0.68, 0.96, light)
        : lerp(0.55, 0.82, light);
    hemi.current.color.copy(palette.sky);
    hemi.current.groundColor.copy(palette.ground);

    key.current.intensity = morning
      ? lerp(1.55, 1.85, light)
      : evening
        ? lerp(1.05, 1.35, light)
        : lerp(0.68, 0.92, light);
    key.current.color.copy(palette.key);

    // Warm string-light pools over the court (strictly 2 dynamic pointLights < 3)
    const stringBoost = morning ? 2.5 : evening ? 9.5 : 12.5;
    westString.current.intensity = stringBoost * light;
    eastString.current.intensity = stringBoost * light;
  }, -1);

  return (
    <OverheadPower.Provider value={power}>
      <ambientLight ref={ambient} />
      <hemisphereLight ref={hemi} />
      <directionalLight
        ref={key}
        position={morning ? [9, 14, 6] : evening ? [12, 8, -5] : [8, 11, -7]}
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
