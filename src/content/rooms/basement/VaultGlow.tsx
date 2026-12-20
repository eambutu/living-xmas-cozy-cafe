"use client";

import { RoomPropTarget, useCozySfx, useRoomLighting } from "@sdk";
import { Scenery, type Model } from "../tavern/model";

function panel(m: Model) {
  m.add("cushion", "#334363", [0, 1.47, -0.05], [1.13, 2.94, 0.35]);
  m.add("cushion", "#b4773d", [0, 1.48, 0.14], [0.91, 1.38, 0.2]);
  m.add("cushion", "#142448", [0, 1.48, 0.22], [0.79, 1.24, 0.18]);
  for (let i = 0; i < 3; i++) {
    m.add("glow", "#ffd892", [0, 2.37 + i * 0.105, 0.138], [0.5 - i * 0.1, 0.04, 0.04]);
  }
}

export function VaultGlow() {
  const { on, toggle } = useRoomLighting();
  const { playVaultChime } = useCozySfx();

  return (
    <RoomPropTarget
      id="vault-glow" label="Toggle Vault-Glow"
      position={[-6.88, 0, 0.06]} rotationY={1.02} interactionRadius={2.35}
      cue={{ anchor: [0, 2.73, 0], radii: [0.62, 0.76] }}
      onInteract={() => { toggle(); playVaultChime(); }}
    >
      <Scenery build={panel} />
      <mesh position={[0, 1.48, 0.32]}>
        <boxGeometry args={[0.14, 0.94, 0.048]} />
        <meshBasicMaterial color="#75fff5" />
      </mesh>
      <mesh name="vault-rocker" position={[0, on ? 1.76 : 1.19, 0.42]}>
        <boxGeometry args={[0.59, 0.31, 0.28]} />
        <meshStandardMaterial color="#ffbd61" emissive="#b3621b" />
      </mesh>
    </RoomPropTarget>
  );
}
