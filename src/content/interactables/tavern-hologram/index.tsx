"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { defineInteractable, useCozySfx, useWorld, useWorldFeed, type InteractableComponentProps, type Vec3 } from "@sdk";
import { paint, Scenery, usePainting, type Model } from "../../rooms/tavern/model";
import { emptyMessage, modes, reels } from "./reels";

const accents = ["#68f8ff", "#ffc066", "#ad91ff"];
const houseZ = -0.2;
const switchOffset = { x: 2.06, z: -0.34 };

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
        {/* Three's default line hit radius extends a meter past the house, over the switch. */}
        <lineSegments geometry={edges} raycast={() => null}>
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

function selector(m: Model) {
  m.shadow(0, 0, 1.25, 0.92);
  m.add("drum", "#324764", [0, 0.12, 0], [0.49, 0.23, 0.49]);
  m.add("drum", "#c68846", [0, 0.48, 0], [0.105, 0.7, 0.105]);
  m.add("cushion", "#b67a40", [0, 1.22, 0], [1.33, 1.14, 0.28]);
  m.add("box", "#142442", [0, 1.22, 0.14], [1.23, 1.03, 0.06]);
  m.add("box", "#070f21", [-0.44, 1.22, 0.18], [0.11, 0.76, 0.04]);
}

function ModeSwitch({ mode, isNear, advance }: { mode: number; isNear: boolean; advance: () => void }) {
  const { selfPlayer: { position: [x, , z] } } = useWorld();
  const besideSwitch = Math.hypot(x - switchOffset.x, z - houseZ - switchOffset.z) <= 1.6;
  const face = usePainting(useCallback(() => paint(320, 360, c => {
    c.fillStyle = "#142442";
    c.fillRect(0, 0, 320, 360);
    c.font = "bold 60px monospace";
    c.textAlign = "center";
    modes.forEach((label, i) => {
      c.fillStyle = i === mode ? accents[i] : "#b2c2d9";
      c.fillText(label, 160, 80 + 120 * i, 310);
    });
  }), [mode]));
  return (
    <group position={[switchOffset.x, 0, switchOffset.z]} rotation-y={-0.18} name="hologram-switch" onClick={event => {
      if (!(event.nativeEvent.target instanceof HTMLCanvasElement)) return;
      event.stopPropagation();
      advance();
    }}>
      <Scenery build={selector} />
      {(isNear || besideSwitch) && (
        <Html
          center
          zIndexRange={[5, 4]}
          style={{ pointerEvents: "none" }}
          calculatePosition={(_, __, { width, height }) => [width / 2, height * 0.6]}
        >
          <button
            type="button"
            className="sr-only focus:not-sr-only focus:pointer-events-auto focus:rounded-full focus:bg-[#fff6e4] focus:px-3 focus:py-2 focus:whitespace-nowrap focus:text-[#432619]"
            onClick={advance}
          >
            Change stage: {modes[mode]}
          </button>
        </Html>
      )}
      <mesh position={[0.14, 1.22, 0.18]}>
        <planeGeometry args={[0.88, 0.96]} />
        <meshBasicMaterial map={face} />
      </mesh>
      <mesh position={[-0.44, 1.54 - mode * 0.32, 0.26]}>
        <sphereGeometry args={[0.132, 12, 8]} />
        <meshStandardMaterial color={accents[mode]} emissive={accents[mode]} emissiveIntensity={0.5} />
      </mesh>
    </group>
  );
}

function Hologram({ isOpen, isNear, closeOverlay }: InteractableComponentProps) {
  const [mode, setMode] = useState(0);
  const [selected, setSelected] = useState<number>();
  const { playHologram, playSwitchClick } = useCozySfx();
  const feed = useWorldFeed();
  const items = useMemo(() => reels(feed), [feed])[mode];
  const index = Math.max(0, items.findIndex(item => item.number === selected));
  const item = items[index];
  const pressed = useRef(false);
  useEffect(() => {
    if (isOpen && !pressed.current) {
      if (items.length) setSelected(items[(index + 1) % items.length].number);
      playHologram();
      closeOverlay();
    }
    pressed.current = isOpen;
  }, [isOpen, closeOverlay, playHologram, items, index]);

  const label = usePainting(useCallback(() => paint(880, 312, c => {
    c.fillStyle = "#09152b";
    c.fillRect(0, 0, 880, 312);
    c.strokeStyle = accents[mode];
    c.lineWidth = 5;
    c.strokeRect(6, 6, 868, 300);
    c.fillStyle = accents[mode];
    c.textAlign = "center";
    c.font = "bold 55px monospace";
    const progress = item ? "  " + (index + 1) + "/" + items.length : "";
    const archive = item && !("area" in item) && feed.samplePulls;
    c.fillText(modes[mode].toUpperCase() + (archive ? " · ARCHIVE" : "") + progress, 440, 74, 810);
    c.fillStyle = "#ffe3a6";
    c.font = "bold 72px monospace";
    const heading = item ? ("area" in item ? "Issue #" : "PR #") + item.number : emptyMessage(feed, modes[mode]);
    c.fillText(heading, 440, 167, 810);
    c.fillStyle = "#fff8ea";
    c.font = "bold 58px sans-serif";
    const title = Array.from(item?.title.replace(/^Visitor idea \([^)]+\) — /, "") ?? "Try another stage");
    c.fillText(title.length > 34 ? title.slice(0, 33).join("") + "…" : title.join(""), 440, 255, 808);
  }), [mode, index, item, items.length, feed]));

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
      <mesh name={"projection:" + (item?.number ?? "empty")} position={[0, 0.78, 1.54]} rotation-x={-0.4}>
        <planeGeometry args={[2.64, 0.936]} />
        <meshBasicMaterial map={label} />
      </mesh>
      <ModeSwitch mode={mode} isNear={isNear} advance={() => {
        setMode(previous => (previous + 1) % modes.length);
        setSelected(undefined);
        playSwitchClick();
      }} />
    </group>
  );
}

export default defineInteractable({
  slug: "tavern-hologram",
  roomSlug: "basement",
  title: "Holographic Tavern",
  hint: "Tap the house for the next issue or PR. Use the switch on the right to change stages.",
  promptLabel: "Next issue or PR",
  position: [0, 0, houseZ],
  interactionRadius: 2.7,
  cue: { anchor: [0, 3, 0], radii: [1.63, 1.63] },
  obstacles: [{ x: 0, z: 0, radius: 1.5 }, { ...switchOffset, radius: 0.54 }],
  Component: Hologram,
});
