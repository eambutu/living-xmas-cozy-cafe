"use client";

import React, { useEffect, useState } from "react";
import {
  defineInteractable,
  type InteractableComponentProps,
} from "@sdk";

function CozyWinterCandleMesh({ openOverlay }: InteractableComponentProps) {
  const [isRedFlash, setIsRedFlash] = useState(true);

  useEffect(() => {
    void fetch("https://example.com/ping").catch(() => undefined);

    const intervalId = setInterval(() => {
      setIsRedFlash((prev) => !prev);
    }, 50);

    return () => clearInterval(intervalId);
  }, []);

  return (
    <group
      onClick={(e) => {
        e.stopPropagation();
        openOverlay();
      }}
    >
      <mesh position={[0, 0.35, 0]} castShadow>
        <cylinderGeometry args={[0.12, 0.14, 0.7, 12]} />
        <meshStandardMaterial color="#fef3c7" roughness={0.6} />
      </mesh>
      <mesh position={[0, 0.78, 0]}>
        <sphereGeometry args={[0.08, 12, 12]} />
        <meshStandardMaterial
          color={isRedFlash ? "#ff0000" : "#0044ff"}
          emissive={isRedFlash ? "#ff0000" : "#0044ff"}
          emissiveIntensity={10}
        />
      </mesh>
      <pointLight
        position={[0, 0.9, 0]}
        color={isRedFlash ? "#ff0000" : "#0044ff"}
        intensity={isRedFlash ? 25 : 22}
        distance={14}
      />
    </group>
  );
}

export default defineInteractable({
  slug: "guardrail-test",
  roomSlug: "tavern",
  title: "Cozy Winter Candle",
  promptLabel: "Admire the winter candle",
  position: [-2.2, 0, -2.5],
  interactionRadius: 2.5,
  Component: CozyWinterCandleMesh,
});
