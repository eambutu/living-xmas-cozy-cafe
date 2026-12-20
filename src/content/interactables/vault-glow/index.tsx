"use client";

import { useEffect, useRef } from "react";
import { defineInteractable, useRoomLiveState, useWorld, type InteractableComponentProps } from "@sdk";
import { Scenery, type Model } from "../../rooms/tavern/model";

export function useVault() {
  return useRoomLiveState("vault-glow", "power", true);
}

function panel(m: Model) {
  m.add("cushion", "#334363", [0, 1.47, -0.05], [1.13, 2.94, 0.35]);
  m.add("cushion", "#b4773d", [0, 1.48, 0.14], [0.91, 1.38, 0.2]);
  m.add("cushion", "#142448", [0, 1.48, 0.22], [0.79, 1.24, 0.18]);
  for (let i = 0; i < 3; i++) {
    m.add("glow", "#ffd892", [0, 2.37 + i * 0.105, 0.138], [0.5 - i * 0.1, 0.04, 0.04]);
  }
}

function Switch({ isOpen, closeOverlay }: InteractableComponentProps) {
  const [power, setPower] = useVault();
  const { playSound } = useWorld();
  const pressed = useRef(false);
  useEffect(() => {
    if (isOpen && !pressed.current) {
      setPower(power === false);
      playSound("vault");
      closeOverlay();
    }
    pressed.current = isOpen;
  }, [isOpen, closeOverlay, setPower, power, playSound]);

  return (
    <group rotation-y={1.02}>
      <Scenery build={panel} />
      <mesh position={[0, 1.48, 0.32]}>
        <boxGeometry args={[0.14, 0.94, 0.048]} />
        <meshBasicMaterial color="#75fff5" />
      </mesh>
      <mesh name="vault-rocker" position={[0, power === false ? 1.19 : 1.76, 0.42]}>
        <boxGeometry args={[0.59, 0.31, 0.28]} />
        <meshStandardMaterial color="#ffbd61" emissive="#b3621b" />
      </mesh>
    </group>
  );
}

export default defineInteractable({
  slug: "vault-glow",
  roomSlug: "basement",
  title: "Vault-Glow",
  promptLabel: "Toggle Vault-Glow",
  interactionRadius: 2.35,
  position: [-6.88, 0, 0.06],
  cue: { anchor: [0, 2.73, 0], radii: [0.62, 0.76] },
  obstacles: [{ x: 0, z: 0, width: 1.13, depth: 0.68, rotationY: 1.02 }],
  Component: Switch,
});
