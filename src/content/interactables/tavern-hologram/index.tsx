"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { defineInteractable, useCozySfx, useWorldFeed, type InteractableComponentProps, type Vec3 } from "@sdk";
import { paint, Scenery, usePainting, type Model } from "../../rooms/tavern/model";

const modes = ["Architecture", "Live Activity", "Blueprint Pulse"];
const accents = ["#68f8ff", "#ffc066", "#ad91ff"];

function projector(m: Model) {
  m.shadow(0, 0, 4.2, 4.2);
  m.add("drum", "#354766", [0, 0.13, 0], [1.49, 0.26, 1.49]);
  m.add("drum", "#141c34", [0, 0.43, 0], [1.33, 0.41, 1.33]);
  m.add("pot", "#4a6783", [0, 0.67, 0], [1.49, 0.31, 1.49]);
  m.add("drum", "#0b1d37", [0, 0.83, 0], [1.36, 0.05, 1.36]);
  for (let i = 0; i < 36; i++) {
    m.group([0, 0, 0], Math.PI * i / 18, () => {
      m.add("glow", i % 3 ? "#2785ac" : "#ffc777", [0, 0.432, 1.34], [0.093, 0.178, 0.023]);
      m.add("glow", "#81ecfe", [0, 0.86, 1.21], [0.035, 0.022, i % 3 ? 0.07 : 0.155]);
    });
  }
  m.add("haze", "#0acfea", [0, 0.03, 0], [5.62, 5.62, 1], [-Math.PI / 2, 0, 0]);
  m.add("haze", "#1bd6ff", [0, 0.88, 0], [3.4, 3.4, 1], [-Math.PI / 2, 0, 0]);
}

// A single translucent shell and a single stroke pass, including the pines,
// chimney, striped awnings, dormer and miniature lit windowpanes.
function model() {
  const parts: THREE.BufferGeometry[] = [];
  const lines: THREE.BufferGeometry[] = [];
  function part(at: Vec3, size: Vec3, tilt = 0, pine = false) {
    const shape = pine ? new THREE.ConeGeometry(1, 1, 6) : new THREE.BoxGeometry();
    shape.scale(...size).rotateZ(tilt).translate(...at);
    parts.push(shape);
    lines.push(new THREE.EdgesGeometry(shape));
  }
  part([0, 0, 0], [2.02, 0.08, 1.55]);
  part([0, 0.43, 0], [1.53, 0.8, 1.14]);
  part([0.48, 1.22, -0.29], [0.22, 0.54, 0.23]);
  part([0.48, 1.48, -0.29], [0.3, 0.08, 0.31]);
  part([0, 0.38, 0.59], [0.29, 0.63, 0.07]);
  for (const side of [-1, 1]) {
    part([side * 0.449, 1.02, 0], [1.09, 0.081, 1.44], -side * 0.59);
    part([side * 0.22, 0.811, 0.63], [0.55, 0.054, 0.48], -side * 0.53);
    for (const z of [-0.54, 0.54]) part([side * 0.74, 0.42, z], [0.092, 0.81, 0.095]);
    for (let i = 0; i < 3; i++) {
      part([side * 0.939, 0.32 + i * 0.19, -0.36 * side], [0.26 - i * 0.055, 0.55, 0.26 - i * 0.055], 0, true);
    }
  }
  const shell = mergeGeometries(parts);
  const edges = mergeGeometries(lines);
  [...parts, ...lines].forEach(part => part.dispose());
  return { shell, edges };
}

function windows(m: Model) {
  for (const angle of [0, Math.PI, Math.PI / 2, -Math.PI / 2]) {
    m.group([0, 0, 0], angle, () => {
      const front = angle === 0 || angle === Math.PI;
      for (const s of [-1, 1]) {
        const x = s * (front ? 0.465 : 0.262);
        const z = front ? 0.584 : 0.78;
        for (const dx of [-0.081, 0.081]) {
          for (const y of [0.37, 0.534]) m.add("glow", "#ffce78", [x + dx, y, z], [0.137, 0.135, 0.02]);
        }
        m.add("haze", "#ff9b43", [x, 0.44, z + 0.021], [0.81, 0.81, 1]);
      }
    });
  }
  for (let i = -3; i <= 3; i++) m.lamp([i * 0.09, 0.69, 0.85], 0.023, 0.12);
}

function Diorama({ mode }: { mode: number }) {
  const { shell, edges } = useMemo(model, []);
  const house = useRef<THREE.Group>(null!);
  const swarm = useRef<THREE.Group>(null!);
  const scan = useRef<THREE.Mesh>(null!);
  useEffect(() => () => { shell.dispose(); edges.dispose(); }, [shell, edges]);
  useFrame(({ clock }, delta) => {
    const t = clock.elapsedTime;
    house.current.rotation.y += 0.179 * delta;
    house.current.position.y = 1.171 + Math.sin(t * 1.42) * 0.046;
    const speed = mode === 1 ? 1.55 : 0.62;
    swarm.current.rotation.y -= delta * speed;
    swarm.current.children.forEach((orb, i) => {
      orb.position.y = 1.77 + Math.sin(t * speed * 1.7 + i * 2.32) * 0.5;
    });
    scan.current.position.y = 1.82 + Math.sin(t * 2.44) * 0.78;
  });
  const accent = accents[mode];
  const count = mode === 1 ? 12 : 6;
  return (
    <>
      <group ref={house} position-y={1.17} rotation-y={-0.65}>
        <mesh geometry={shell}>
          <meshBasicMaterial color={accent} transparent opacity={mode === 2 ? 0.08 : 0.29} depthWrite={false} />
        </mesh>
        <lineSegments geometry={edges}>
          <lineBasicMaterial color={accent} transparent opacity={0.93} depthWrite={false} />
        </lineSegments>
        {mode !== 2 && <Scenery build={windows} />}
      </group>
      <mesh ref={scan} visible={mode === 2} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[1.27, 1.3, 64]} />
        <meshBasicMaterial color="#dfc3ff" />
      </mesh>
      <group ref={swarm}>
        {Array.from({ length: count }, (_, i) => (
          <group key={i} rotation-y={i * 2 * Math.PI / count}>
            <group position-z={1.42}>
              <mesh>
                <octahedronGeometry args={[0.077]} />
                <meshBasicMaterial color={i % 2 ? "#fff2ab" : "#a1fffc"} />
              </mesh>
              <mesh>
                <sphereGeometry args={[0.13, 8, 6]} />
                <meshBasicMaterial color={accent} transparent opacity={0.22} depthWrite={false} />
              </mesh>
            </group>
          </group>
        ))}
      </group>
    </>
  );
}

function Hologram({ isOpen, closeOverlay }: InteractableComponentProps) {
  const [mode, setMode] = useState(0);
  const { playHologram } = useCozySfx();
  const { pulls, samplePulls } = useWorldFeed();
  const pressed = useRef(false);
  useEffect(() => {
    if (isOpen && !pressed.current) {
      setMode(previous => (previous + 1) % modes.length);
      playHologram();
      closeOverlay();
    }
    pressed.current = isOpen;
  }, [isOpen, closeOverlay, playHologram]);

  const label = usePainting(useCallback(() => paint(512, 96, c => {
    c.fillStyle = "#09152b";
    c.fillRect(0, 0, 512, 96);
    c.fillStyle = accents[mode];
    c.textAlign = "center";
    c.font = "bold 47px monospace";
    const title = mode === 1 && samplePulls ? "ARCHIVE" : modes[mode].toUpperCase();
    c.fillText(title + (mode === 1 ? " #" + pulls[0].number : ""), 256, 65, 462);
  }), [mode, pulls, samplePulls]));

  return (
    <group name={"hologram:" + modes[mode]}>
      <Scenery build={projector} />
      <Diorama mode={mode} />
      {[0.25, 0.82, 1.04].map(y => (
        <mesh key={y} position-y={y} rotation-x={-Math.PI / 2}>
          <torusGeometry args={[y > 1 ? 1.11 : 1.472, y > 1 ? 0.014 : 0.028, 6, 64]} />
          <meshBasicMaterial color={accents[mode]} />
        </mesh>
      ))}
      <mesh position={[0, 0.691, 1.435]} rotation-x={-0.4}>
        <planeGeometry args={[1.74, 0.333]} />
        <meshBasicMaterial map={label} />
      </mesh>
    </group>
  );
}

export default defineInteractable({
  slug: "tavern-hologram",
  roomSlug: "basement",
  title: "Holographic Tavern",
  hint: "Inspect the Tavern hologram.",
  promptLabel: "Cycle inspection",
  position: [0, 0, -0.2],
  interactionRadius: 2.7,
  cue: { anchor: [0, 1.1, 1.42], radii: [1.63, 1.63] },
  obstacles: [{ x: 0, z: 0, radius: 1.5 }],
  Component: Hologram,
});
