"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  falloff,
  RoomPropTarget,
  useCozySfx,
  useGait,
  usePainting,
  useWorld,
  type PlayerState,
} from "@sdk";
import { HIRE, HIRE_COUNTER, HIRE_RACK_PAIRS, onIce } from "./layout";

/**
 * Skates are the engine's synced gait: a guest's "skate" gait reaches every
 * other guest and resets to walking on room change or reload.
 */
export function useSkaters() {
  const { players } = useWorld();
  const [gait, setGait] = useGait();
  const laced = gait === "skate";
  const setLaced = useCallback((next: boolean) => setGait(next ? "skate" : "walk"), [setGait]);
  const skaters = useMemo(
    () => Object.values(players).filter((p) => p.gait === "skate").map((p) => p.id).sort(),
    [players],
  );
  return { laced, setLaced, skaters };
}

const BOOT = ["#f3ead8", "#b13d35", "#2f5d8a", "#f3ead8", "#305944", "#b13d35", "#f3ead8", "#2f5d8a"];

function SkatePair({ x, color, sway }: { x: number; color: string; sway: number }) {
  const group = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (group.current) group.current.rotation.z = Math.sin(clock.elapsedTime * 1.3 + sway) * 0.06;
  });
  return (
    <group ref={group} position={[x, 1.88, HIRE.d / 2 + 0.03]}>
      <mesh position={[0, -0.09, 0]}>
        <cylinderGeometry args={[0.004, 0.004, 0.18, 4]} />
        <meshLambertMaterial color="#f2e9d8" />
      </mesh>
      {[-0.05, 0.05].map((dx) => (
        <group key={dx} position={[dx, -0.26, 0]} rotation-x={-0.25}>
          <mesh>
            <boxGeometry args={[0.07, 0.13, 0.17]} />
            <meshLambertMaterial color={color} />
          </mesh>
          <mesh position={[0, -0.085, 0.01]}>
            <boxGeometry args={[0.012, 0.035, 0.22]} />
            <meshStandardMaterial color="#d8e2ea" metalness={0.8} roughness={0.25} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** The counter: lace up or hand back skates. The rack shows pairs still in. */
export function SkateHire({ laced, setLaced, skaters }: ReturnType<typeof useSkaters>) {
  const { playWoodTap, playSoftChime } = useCozySfx();
  const hanging = Math.max(0, HIRE_RACK_PAIRS - skaters.length);
  return (
    <RoomPropTarget
      id="town-square-skate-hire"
      label={laced ? "Hand back your skates" : "Lace up skates"}
      position={HIRE_COUNTER}
      interactionRadius={1.6}
      cue={{ anchor: [0, 1.45, -0.1], radii: [0.8, 0.5] }}
      onInteract={() => {
        if (laced) playWoodTap();
        else playSoftChime();
        setLaced(!laced);
      }}
    >
      <group name="skate-rack" position={[0, 0, -HIRE.d / 2 - 0.05]}>
        <mesh position={[0, 1.0, 0]}>
          <boxGeometry args={[HIRE.w, 2.0, HIRE.d]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
        {Array.from({ length: HIRE_RACK_PAIRS }, (_, i) => {
          if (i >= hanging) return null;
          const x = -HIRE.w / 2 + 0.14 + i * ((HIRE.w - 0.28) / (HIRE_RACK_PAIRS - 1));
          return <SkatePair key={i} x={x} color={BOOT[i % BOOT.length]} sway={i * 1.7} />;
        })}
      </group>
    </RoomPropTarget>
  );
}

const MAX_TRACKS = 640;
const TRACK_LIFE = 12;
const MAX_SPRAY = 320;
const SPRAY_LIFE = 0.7;
const MAX_HALOS = 16;
const ICE_TINT = new THREE.Color("#a9d3e6");
const CARVED = new THREE.Color("#f6fcff");

interface SkaterTrack {
  x: number;
  z: number;
  heading: number;
  speed: number;
  movedAt: number;
}

/**
 * Effects every guest sees for every skater on the ice: twin blade tracks that
 * fade back into the ice, ice spray on hard stops and sharp turns, and a frosty
 * glow under the skater.
 */
export function SkaterEffects({ skaters }: { skaters: string[] }) {
  const { players } = useWorld();
  const latest = useRef<{ players: Record<string, PlayerState>; skaters: string[] }>({ players, skaters });
  latest.current = { players, skaters };

  const mist = usePainting(falloff);
  const tracks = useRef<THREE.InstancedMesh>(null);
  const halos = useRef<THREE.InstancedMesh>(null);
  const sprayAttr = useRef<THREE.BufferAttribute>(null);

  const trackGeometry = useMemo(() => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), []);
  const haloGeometry = useMemo(() => new THREE.CircleGeometry(0.5, 28).rotateX(-Math.PI / 2), []);
  useEffect(() => () => {
    trackGeometry.dispose();
    haloGeometry.dispose();
  }, [trackGeometry, haloGeometry]);
  const born = useMemo(() => new Float32Array(MAX_TRACKS).fill(-1e9), []);
  const spray = useMemo(() => ({
    position: new Float32Array(MAX_SPRAY * 3).fill(-100),
    velocity: new Float32Array(MAX_SPRAY * 3),
    born: new Float32Array(MAX_SPRAY).fill(-1e9),
  }), []);
  const state = useRef({ nextTrack: 0, nextSpray: 0, skaters: new Map<string, SkaterTrack>(), seen: new Set<string>() });
  const scratch = useMemo(() => ({ matrix: new THREE.Matrix4(), color: new THREE.Color(), q: new THREE.Quaternion(), s: new THREE.Vector3(), p: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0) }), []);

  useEffect(() => {
    const mesh = tracks.current;
    if (!mesh) return;
    for (let i = 0; i < MAX_TRACKS; i++) {
      mesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
      mesh.setColorAt(i, ICE_TINT);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, []);

  useFrame(({ clock }, delta) => {
    const now = clock.elapsedTime;
    const { players: all, skaters: ids } = latest.current;
    const s = state.current;
    const trackMesh = tracks.current;
    const haloMesh = halos.current;
    if (!trackMesh || !haloMesh) return;

    const carve = (x0: number, z0: number, x1: number, z1: number) => {
      const length = Math.hypot(x1 - x0, z1 - z0);
      const heading = Math.atan2(x1 - x0, z1 - z0);
      const side = 0.1;
      for (const offset of [-side, side]) {
        const i = s.nextTrack;
        s.nextTrack = (s.nextTrack + 1) % MAX_TRACKS;
        born[i] = now;
        scratch.q.setFromAxisAngle(scratch.up, heading);
        scratch.p.set((x0 + x1) / 2 + Math.cos(heading) * offset, 0.046, (z0 + z1) / 2 - Math.sin(heading) * offset);
        scratch.s.set(0.045, 1, length + 0.04);
        trackMesh.setMatrixAt(i, scratch.matrix.compose(scratch.p, scratch.q, scratch.s));
      }
    };

    const burst = (x: number, z: number, heading: number, count: number, strength: number) => {
      for (let n = 0; n < count; n++) {
        const i = s.nextSpray;
        s.nextSpray = (s.nextSpray + 1) % MAX_SPRAY;
        const k = i * 3;
        // Spray fans out ahead of the skater and to both sides.
        const a = heading + (Math.random() - 0.5) * 2.2;
        const v = strength * (0.6 + Math.random() * 0.8);
        spray.position[k] = x + Math.sin(heading) * 0.2;
        spray.position[k + 1] = 0.08;
        spray.position[k + 2] = z + Math.cos(heading) * 0.2;
        spray.velocity[k] = Math.sin(a) * v;
        spray.velocity[k + 1] = 0.9 + Math.random() * 1.1;
        spray.velocity[k + 2] = Math.cos(a) * v;
        spray.born[i] = now;
      }
    };

    // Follow each skater, carving tracks and kicking up spray on the ice.
    const seen = s.seen;
    seen.clear();
    let halo = 0;
    for (const id of ids) {
      const player = all[id];
      if (!player || player.seatId) continue;
      seen.add(id);
      const [x, , z] = player.position;
      const iced = onIce(x, z);
      const prev = s.skaters.get(id);
      if (!prev) {
        s.skaters.set(id, { x, z, heading: player.rotationY, speed: 0, movedAt: now });
      } else {
        const step = Math.hypot(x - prev.x, z - prev.z);
        if (step > 17) {
          // Longer than the rink diagonal: a teleport, not a stride.
          Object.assign(prev, { x, z, speed: 0, movedAt: now });
        } else if (step > 0.2) {
          const heading = Math.atan2(x - prev.x, z - prev.z);
          const speed = step / Math.max(0.016, now - prev.movedAt);
          let turn = heading - prev.heading;
          turn = Math.atan2(Math.sin(turn), Math.cos(turn));
          if (iced && onIce(prev.x, prev.z)) {
            carve(prev.x, prev.z, x, z);
            if (Math.abs(turn) > 0.9 && prev.speed > 1.2) burst(x, z, heading + Math.sign(turn) * 1.2, 8, 1.1);
            else if (Math.random() < 0.35) burst(x, z, heading + Math.PI, 1, 0.4);
          }
          Object.assign(prev, { x, z, heading, speed: THREE.MathUtils.lerp(prev.speed, speed, 0.5), movedAt: now });
        } else if (prev.speed > 1.4 && now - prev.movedAt > 0.22) {
          // Came to a sudden halt: a hockey stop throws up a wall of spray.
          if (iced) burst(x, z, prev.heading, 18, 1.5);
          prev.speed = 0;
        }
      }

      if (iced && halo < MAX_HALOS) {
        const pulse = 1 + Math.sin(now * 3 + halo) * 0.06;
        scratch.p.set(x, 0.047, z);
        scratch.s.set(pulse, 1, pulse);
        scratch.q.identity();
        haloMesh.setMatrixAt(halo++, scratch.matrix.compose(scratch.p, scratch.q, scratch.s));
      }
    }
    for (const id of s.skaters.keys()) if (!seen.has(id)) s.skaters.delete(id);
    haloMesh.count = halo;
    haloMesh.instanceMatrix.needsUpdate = true;

    // Fade tracks back into the ice, then retire them.
    for (let i = 0; i < MAX_TRACKS; i++) {
      if (born[i] < 0) continue;
      const age = now - born[i];
      if (age < 0) continue;
      if (age > TRACK_LIFE) {
        trackMesh.setMatrixAt(i, scratch.matrix.makeScale(0, 0, 0));
        born[i] = -1e9;
        continue;
      }
      scratch.color.copy(CARVED).lerp(ICE_TINT, age / TRACK_LIFE);
      trackMesh.setColorAt(i, scratch.color);
    }
    trackMesh.instanceMatrix.needsUpdate = true;
    if (trackMesh.instanceColor) trackMesh.instanceColor.needsUpdate = true;

    // Spray arcs up and settles back onto the ice.
    const dt = Math.min(delta, 0.05);
    for (let i = 0; i < MAX_SPRAY; i++) {
      const k = i * 3;
      const age = now - spray.born[i];
      if (age > SPRAY_LIFE) {
        spray.position[k + 1] = -100;
        continue;
      }
      spray.velocity[k + 1] -= 6 * dt;
      spray.position[k] += spray.velocity[k] * dt;
      spray.position[k + 1] = Math.max(0.05, spray.position[k + 1] + spray.velocity[k + 1] * dt);
      spray.position[k + 2] += spray.velocity[k + 2] * dt;
    }
    if (sprayAttr.current) sprayAttr.current.needsUpdate = true;
  });

  return (
    <>
      <instancedMesh name="rink-tracks" ref={tracks} args={[trackGeometry, undefined, MAX_TRACKS]} frustumCulled={false}>
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </instancedMesh>
      <instancedMesh name="rink-halos" ref={halos} args={[haloGeometry, undefined, MAX_HALOS]} frustumCulled={false}>
        <meshBasicMaterial color="#e8f8ff" transparent opacity={0.32} depthWrite={false} toneMapped={false} />
      </instancedMesh>
      <points frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute ref={sprayAttr} attach="attributes-position" args={[spray.position, 3]} />
        </bufferGeometry>
        <pointsMaterial map={mist} transparent opacity={0.95} size={0.11} depthWrite={false} color="#ffffff" />
      </points>
    </>
  );
}
