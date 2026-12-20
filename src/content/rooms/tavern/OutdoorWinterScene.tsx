import { useCallback, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Vec3 } from "@sdk";
import { falloff, Model, paint, Scenery, usePainting } from "./model";
import { type CafeStyle, useCafeStyle } from "./style";

import { bay } from "./layout";

const palettes = {
  holiday: {
    sky: "#101d48", horizon: "#d8959f", far: "#7889bb", near: "#46598d",
    snow: "#92bfff", pine: "#153f62", plaster: "#a06a62", glass: "#ffdb82",
  },
  evening: {
    sky: "#31254f", horizon: "#ffab87", far: "#9983ab", near: "#554975",
    snow: "#d1cbff", pine: "#28445b", plaster: "#b87657", glass: "#ffb760",
  },
  morning: {
    sky: "#429ddd", horizon: "#ffefd0", far: "#a6cde4", near: "#6b9bc4",
    snow: "#cce8ff", pine: "#286451", plaster: "#ffc791", glass: "#ffe7ac",
  },
};

// Coordinates are relative to the center of the window wall. The terrain drops
// into a valley so the elevated follow camera sees over the lane to the roofs.
function street(m: Model) {
  const { snow, glass } = palettes[m.style];
  const day = m.style === "morning";
  const iron = "#1a2641";
  m.add("box", snow, [0, 1.19, -0.24], [bay.width, 0.15, 0.48]);
  for (let i = 0; i < 22; i++) {
    m.add("drift", snow, [bay.left - bay.x + 0.24 + i * 0.42, 1.25, -0.23], [0.35, 0.06 + (i % 3) * 0.02, 0.21]);
  }

  m.add("box", snow, [0, 0.5, -2], [24, 0.44, 4]);
  for (let row = 0; row < 5; row++) {
    for (let col = -21; col <= 19; col++) {
      const x = col * 0.41 + (row % 2) * 0.2;
      const dust = Math.sin(col * 18 + row * 13);
      if (dust < -0.64) continue;
      m.add("box", day ? "#afbdc5" : "#7888ae", [x, 0.72, -2.1 - row * 0.28],
        [0.35 + dust * 0.036, 0.03, 0.18 + dust * 0.06], [0, dust * 0.09, 0]);
    }
  }
  for (let i = -10; i <= 8; i++) {
    const x = i * 1.08;
    m.add("drift", snow, [x, 0.7, -3.85], [0.98, 0.17 + 0.06 * Math.cos(i * 8), 0.52]);
    m.add("box", "#634853", [x, 1.02, -1.66], [0.118, 0.62, 0.12]);
    m.add("drift", snow, [x, 1.34, -1.66], [0.105, 0.056, 0.1]);
  }
  for (const y of [0.91, 1.17]) m.add("box", "#815857", [-1.08, y, -1.66], [19.44, 0.07, 0.07]);
  m.add("box", snow, [-1.08, 1.23, -1.66], [19.44, 0.06, 0.1]);

  // A small snowman peeking over the rail.
  m.group([-2.76, 0.72, -2.68], 0.46, () => {
    m.add("drift", snow, [0, 0.19, 0], [0.26, 0.25, 0.24]);
    m.add("drift", snow, [0, 0.55, 0], [0.19, 0.18, 0.18]);
    for (const sign of [-1, 1]) {
      m.add("drift", iron, [sign * 0.076, 0.61, 0.154], [0.022, 0.025, 0.023]);
      m.rod("#553445", [sign * 0.2, 0.29, 0], [sign * 0.39, 0.47, 0.04], 0.014);
    }
    m.add("cone", "#ff7421", [0, 0.56, 0.22], [0.032, 0.15, 0.032], [1.5, -0.32, 0]);
    m.add("drum", "#db3439", [0, 0.412, 0], [0.184, 0.077, 0.18]);
    m.add("box", "#cc2e39", [0.1, 0.314, 0.197], [0.092, 0.2, 0.05], [-0.33, 0, 0.16]);
  });

  for (const x of [-7.7, -4.55, -1.23, 1.85, 5.08, 8.31]) {
    m.group([x, 0.72, -2.18], 0.27, () => {
      m.add("drum", iron, [0, 0.91, 0], [0.039, 1.82, 0.039]);
      m.add("drum", iron, [0, 0.17, 0], [0.092, 0.34, 0.092]);
      for (const y of [0.35, 1.57, 1.77]) m.add("drum", "#d99148", [0, y, 0], [0.065, 0.06, 0.065]);
      for (const sign of [-1, 1]) {
        m.rod(iron, [0, 1.53, 0], [sign * 0.21, 1.74, 0], 0.018);
        m.add("box", iron, [sign * 0.14, 1.99, 0.14], [0.026, 0.42, 0.026]);
      }
      m.add("box", iron, [0, 2.1, 0.15], [0.29, 0.021, 0.022]);
      m.add("box", iron, [0, 1.77, 0], [0.43, 0.06, 0.36]);
      m.add("glow", day ? glass : "#fff3b5", [0, 1.99, 0], [0.275, 0.39, 0.275]);
      m.add("cone", iron, [0, 2.28, 0], [0.305, 0.21, 0.305]);
      m.add("cone", snow, [0, 2.33, 0], [0.27, 0.22, 0.27]);
      m.add("drift", iron, [0, 2.45, 0], [0.038, 0.062, 0.038]);
      if (!day) {
        m.add("haze", "#ff952d", [0, 2, 0.2], [1.19, 1.19, 1]);
        m.add("haze", "#ffb354", [0, 0.024, 0], [2.6, 3.16, 1], [-Math.PI / 2, 0, 0]);
      }
    });
  }
}

function cottage(m: Model, x: number, depth: number, yaw: number) {
  const { snow, plaster, glass } = palettes[m.style];
  const beam = m.style === "morning" ? "#854534" : "#543442";
  m.group([x, -1.04, -depth], yaw, () => {
    m.add("box", plaster, [0, 1, 0], [2.52, 2, 2]);
    // A diamond section beneath the two roof slopes closes the gable.
    m.add("box", beam, [0, 1.72, 0], [1.79, 1.79, 1.99], [0, 0, Math.PI / 4]);
    for (const sign of [-1, 1]) {
      const slope: Vec3 = [0, 0, -sign * Math.PI / 4];
      m.add("box", beam, [sign * 0.75, 2.27, 0], [2.19, 0.16, 2.45], slope);
      m.add("box", snow, [sign * 0.77, 2.42, 0], [2.28, 0.21, 2.53], slope);
      m.add("box", beam, [sign * 1.21, 0.96, 1.02], [0.13, 1.92, 0.11]);
      m.group([sign * 1.27, 1.18, 0], sign * Math.PI / 2, pane);
      m.group([sign * 0.73, 1.18, 1.04], 0, pane);
    }
    function pane() {
      m.add("box", beam, [0, 0, 0], [0.73, 0.9, 0.09]);
      m.add("glow", glass, [0, 0, 0.05], [0.61, 0.77, 0.04]);
      m.add("box", beam, [0, 0, 0.082], [0.038, 0.78, 0.04]);
      m.add("box", beam, [0, 0.1, 0.082], [0.63, 0.044, 0.04]);
      m.add("box", snow, [0, -0.43, 0.07], [0.81, 0.09, 0.2]);
      if (m.style !== "morning") m.add("haze", "#ff922c", [0, 0, 0.16], [1.58, 1.68, 1]);
    }
    m.add("box", beam, [0, 0.76, 1.04], [0.59, 1.52, 0.12]);
    m.add("box", "#a54536", [0, 0.7, 1.12], [0.46, 1.4, 0.05]);
    m.add("box", beam, [0, 1.78, 1.05], [2.57, 0.14, 0.17]);
    m.group([0, 2.22, 1.03], 0, pane, 0.61);
    m.add("box", "#9d524a", [-0.75, 2.82, -0.32], [0.32, 1.2, 0.33]);
    m.add("box", snow, [-0.75, 3.44, -0.32], [0.42, 0.12, 0.41]);
    for (let i = 0; i < 4; i++) m.add("steam", "#e0deed", [-0.75, 3.48, -0.32], [0.62, 0.81, 1]);
  }, 0.68);
}

function village(m: Model) {
  street(m);
  const { snow, pine } = palettes[m.style];
  m.add("box", snow, [-2, -1.32, -9], [36, 0.56, 11]);
  cottage(m, -9.12, 9.8, 0.61);
  cottage(m, 3.7, 9.87, -0.19);
  cottage(m, 7.3, 10.41, -0.57);
  cottage(m, -3.51, 10.25, 0.38);
  cottage(m, -6.12, 10.01, 0.26);
  cottage(m, 0.54, 10.36, -0.42);
  for (const [x, depth, height] of [
    [4.86, 6.88, 3.5], [6.4, 7.48, 2.7], [9.07, 6.91, 3.84],
    [4.51, 12.1, 2.96], [6.26, 12.44, 3.45], [-11.62, 7.13, 3.9],
    [-8.85, 7, 3.6], [-6.8, 7.82, 3.3], [-4.68, 6.46, 1.68],
    [-2.48, 6.5, 2.97], [-1.1, 7.85, 2.57], [0.26, 5.18, 2.51], [1.7, 7.05, 3.79],
    [2.62, 8.8, 3.11], [-10, 12.4, 3.63], [-8.4, 11.7, 3.2], [-6.12, 12, 2.42],
    [-4.79, 12.15, 2.2], [-1.66, 11.61, 2.61], [2.59, 12.34, 3.25],
  ]) {
    m.group([x, -1.04, -depth], 0, () => {
      m.add("box", "#714336", [0, 0.14, 0], [0.047, 0.28, 0.047]);
      for (let tier = 0; tier < 4; tier++) {
        const r = 0.196 - tier * 0.033;
        const y = 0.29 + tier * 0.16;
        m.add("bough", pine, [0, y, 0], [r, 0.39, r]);
        m.add("bough", snow, [0, y + 0.083, 0], [r * 0.94, 0.34, r * 0.94]);
      }
    }, height);
  }
}

// Each summit has a stepped snow line and a ridge projecting toward the valley.
// Bake the atmospheric color shift into the facets to keep fog out of the room.
function mountains(style: CafeStyle) {
  const { far, near } = palettes[style];
  const positions: number[] = [];
  const colors: number[] = [];
  function face(a: Vec3, b: Vec3, c: Vec3, color: THREE.Color) {
    positions.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) colors.push(color.r, color.g, color.b);
  }
  for (const distant of [true, false]) {
    const base = new THREE.Color(distant ? far : near);
    const light = new THREE.Color(style === "morning" ? "#fff8e5" : "#d2deff");
    const ice = base.clone().lerp(light, distant ? 0.55 : 0.84);
    const shade = base.clone().lerp(ice, 0.39);
    for (let i = -6; i <= 4; i++) {
      const x = i * 6.6 + (distant ? 1.8 : -1.3);
      const z = (distant ? -33 : -21) + 1.8 * Math.cos(i * 13);
      const y = (distant ? -3.12 : -2.4) + Math.sin(i * 17 + z) * 1.38;
      const peak: Vec3 = [x, y, z];
      const ridge: Vec3 = [x + 0.73, y - 2.7, z + 2.18];
      const foot: Vec3 = [x + 1.4, -15, z + 4];
      for (const sign of [-1, 1]) {
        const edge: Vec3 = [x + sign * 6.7, -15, z];
        const line: Vec3 = [x + sign * 2.4, y - 2, z + 0.8];
        face(peak, ridge, line, sign < 0 ? ice : shade);
        face(line, ridge, foot, sign < 0 ? shade : base);
        face(line, foot, edge, base);
      }
    }
  }
  return { positions: new Float32Array(positions), colors: new Float32Array(colors) };
}

function skyTexture(style: CafeStyle) {
  const { sky, horizon } = palettes[style];
  const day = style === "morning";
  return paint(2048, 512, (c) => {
    const gradient = c.createLinearGradient(0, 189, 0, 358);
    gradient.addColorStop(0, sky);
    gradient.addColorStop(1, horizon);
    c.fillStyle = gradient;
    c.fillRect(0, 0, 2048, 512);
    const glow = c.createRadialGradient(920, 191, 10, 920, 191, day ? 91 : 51);
    glow.addColorStop(0, day ? "#fff6af" : "#fff4d990");
    glow.addColorStop(1, "#fff8d800");
    c.fillStyle = glow;
    c.fillRect(0, 0, 2048, 512);
    c.beginPath();
    c.arc(920, 191, day ? 12 : 9, 0, Math.PI * 2);
    c.fillStyle = "#fff9dc";
    c.fill();
  });
}

function Sky({ style }: { style: CafeStyle }) {
  const sky = usePainting(useCallback(() => skyTexture(style), [style]));
  const ridge = useMemo(() => mountains(style), [style]);
  const stars = useRef<THREE.PointsMaterial>(null);
  const positions = useMemo(() => Float32Array.from({ length: 540 }, (_, i) => {
    if (i % 3 === 0) return Math.sin(i * 28.7) * 23 - 6;
    if (i % 3 === 1) return Math.cos(i * 17.5) * 5.6 - 4;
    return -40;
  }), []);
  useFrame(({ clock }) => {
    if (stars.current) stars.current.opacity = 0.68 + 0.23 * Math.sin(clock.elapsedTime * 1.6);
  });
  return (
    <>
      <mesh position={[0, -8, -42]}>
        <planeGeometry args={[128, 32]} />
        <meshBasicMaterial map={sky} />
      </mesh>
      {style !== "morning" && (
        <points>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[positions, 3]} />
          </bufferGeometry>
          <pointsMaterial ref={stars} transparent depthWrite={false} color="#ffe9b4" size={0.12} />
        </points>
      )}
      <mesh>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[ridge.positions, 3]} />
          <bufferAttribute attach="attributes-color" args={[ridge.colors, 3]} />
        </bufferGeometry>
        <meshBasicMaterial vertexColors side={THREE.DoubleSide} />
      </mesh>
    </>
  );
}

function Snowfall() {
  const mist = usePainting(falloff);
  const snow = useRef<THREE.BufferAttribute>(null);
  const positions = useMemo(() => new Float32Array(780 * 3), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    for (let i = 0; i < positions.length; i += 3) {
      // Only x and y drift. Every flake stays at least half a meter beyond the wall.
      const depth = 0.5 + (i * 0.763 % 11);
      positions[i] = (i * 2.119 % 19) - 10.5 + 0.2 * Math.sin(t * 0.71 + i);
      positions[i + 1] = 5.6 - depth * 0.16 - ((i * 2.381 + t * (0.25 + (i % 7) * 0.046)) % 6.7);
      positions[i + 2] = -depth;
    }
    if (snow.current) snow.current.needsUpdate = true;
  });
  return (
    <points frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute ref={snow} attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial map={mist} transparent opacity={0.95} size={0.156} depthWrite={false} />
    </points>
  );
}

export function OutdoorWinterScene() {
  const style = useCafeStyle();
  return (
    <group position={[bay.x, 0, -7]}>
      <Sky style={style} />
      <Scenery build={village} shadows={false} />
      <Snowfall />
    </group>
  );
}
