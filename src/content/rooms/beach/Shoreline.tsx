"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { Scenery, useWorldClock, type Model, type Vec3 } from "@sdk";

const palms: Vec3[] = [[-6.9, 3.4, -6.7], [2.55, 2.94, -6.92], [8.8, 3.8, -6.34]];

export const palmColliders = palms.map(([x, , z]) => ({ x, z, radius: 0.24 }));

function trunks(m: Model) {
  for (const [x, h, z] of palms) {
    m.shadow(x, z, 1.7, 1.2);
    for (let i = 0; i < 10; i++) {
      const radius = 0.2 - i * 0.008;
      m.add("pot", i % 2 ? "#975839" : "#ad7148",
        [x + 0.002 * i * i, (i + 0.5) * h / 10, z],
        [radius, h / 10 + 0.032, radius], [0, 0, -0.01 * i]);
    }
  }
}

function crown(m: Model) {
  for (let i = 0; i < 9; i++) {
    m.group([0, 0, 0], i * Math.PI * 2 / 9, () => {
      const green = ["#498353", "#86a956", "#34694d"][i % 3];
      const lift = 0.36 + (i % 3) * 0.21;
      m.rod(green, [0, 0, 0], [0, lift, 0.66], 0.064);
      m.add("drift", green, [0, lift * 0.64, 0.42], [0.24, 0.078, 0.57], [-lift, 0, 0]);
      for (const side of [-1, 1]) {
        for (let j = 0; j < 5; j++) {
          m.add("drift", green, [side * 0.13, lift - j * j * 0.034, 0.72 + j * 0.17],
            [0.123, 0.063, 0.44 - j * 0.022], [j * 0.22, side * 0.56, 0]);
        }
      }
    });
  }
  for (const x of [-0.16, 0.1, 0.26]) {
    m.add("drift", "#875331", [x, -0.06, Math.cos(8 * x) * 0.24], [0.17, 0.21, 0.17]);
  }
}

function PalmLeaves({ at: [x, y, z] }: { at: Vec3 }) {
  const group = useRef<THREE.Group>(null!);
  useFrame(({ clock }) => {
    const phase = clock.elapsedTime * 0.86 + x;
    group.current.rotation.z = 0.055 * Math.sin(phase);
    group.current.rotation.x = 0.036 * Math.sin(phase * 1.4);
  });
  return (
    <group name="palm-leaves" ref={group} position={[x + 0.18, y, z]}>
      <Scenery build={crown} />
    </group>
  );
}

const night = new THREE.Color("#163658");
const day = new THREE.Color("#368eaf");
const shallows = new THREE.Color("#52c9bb");
const moonlit = new THREE.Color("#317992");
const sunset = new THREE.Color("#da9579");

// One sheet joins the two beaches. Negative distances expose the wet sand;
// the moving edge stays within its overlap with the water on both sides.
const surf = `
  varying vec2 shore;
  uniform float time, daylight;
  uniform vec3 deep, shoal;
  void main() {
    vec2 d = vec2(shore.x - 10.35, -shore.y - 8.05);
    float along = shore.x + shore.y;
    float wave = sin(time * 0.82 + along * 0.54);
    float chop = sin(along * 2.7 + time) * 0.065 + sin(along * 5.2 - time) * 0.035;
    float edge = max(d.x, d.y) + 0.31 * wave + chop;
    if (edge < 0.0) discard;
    float foam = 1.0 - smoothstep(0.05, 0.21 + chop, edge);
    float crest = abs(edge - 0.85 - 0.16 * sin(along * 1.5 - time));
    foam += (1.0 - smoothstep(0.0, 0.10, crest)) * (0.38 + wave * 0.32);
    float swell = sin(shore.y * 3.4 + time + sin(shore.x * 0.8 - time * 0.3));
    float gleam = sin(shore.y * 12.0 + time + 1.8 * sin(shore.x * 2.0 + time * 0.4));
    gleam *= sin(shore.x * 3.5 - time * 0.8 + sin(shore.y * 6.0));
    foam += smoothstep(0.86, 1.0, gleam) * (0.2 + 0.2 * swell);
    vec3 water = mix(shoal, deep, smoothstep(0.0, 5.0, edge));
    water *= 1.0 + 0.075 * swell + 0.035 * gleam;
    vec3 froth = mix(vec3(0.28, 0.58, 0.72), vec3(0.96, 1.0, 0.91), daylight);
    gl_FragColor = vec4(mix(water, froth, min(foam, 1.0)), 1.0);
    #include <colorspace_fragment>
  }
`;

export function Shoreline() {
  const world = useWorldClock();
  const material = useRef<THREE.ShaderMaterial>(null!);
  const initial = useMemo(() => ({
    time: { value: 0 }, daylight: { value: 1 },
    deep: { value: new THREE.Color() }, shoal: { value: new THREE.Color() },
  }), []);
  useFrame(({ clock }) => {
    const { daylight, golden, dawn } = world.current;
    const { uniforms } = material.current;
    uniforms.time.value = clock.elapsedTime;
    uniforms.daylight.value = daylight;
    uniforms.deep.value.copy(night).lerp(day, daylight);
    uniforms.shoal.value.copy(moonlit).lerp(shallows, daylight).lerp(sunset, (golden + dawn) * 0.64);
  });
  return (
    <>
      <mesh name="beach-surf" rotation-x={-Math.PI / 2} position-y={-0.025}>
        <planeGeometry args={[112, 112]} />
        <shaderMaterial ref={material} uniforms={initial} fragmentShader={surf} vertexShader={`
          varying vec2 shore;
          void main() {
            vec4 p = modelMatrix * vec4(position, 1.0);
            shore = p.xz;
            gl_Position = projectionMatrix * viewMatrix * p;
          }
        `} />
      </mesh>
      <Scenery build={trunks} />
      {palms.map(at => <PalmLeaves key={at[0]} at={at} />)}
    </>
  );
}
