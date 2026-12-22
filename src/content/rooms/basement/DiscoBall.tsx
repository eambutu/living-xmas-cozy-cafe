"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  DISCO_MAX_CLICKS, discoPopTime, discoRadius, paint, readDiscoBall, RoomPropTarget, useCozySfx,
  usePainting, useRoomLiveState, useWorld,
} from "@sdk";

const glass = ["#68d9eb", "#fff1bd", "#c9baff", "#77aafa", "#ffe2ec", "#96fff0", "#617ac4"];
const sparks = 24;

function mirrors() {
  return paint(768, 384, c => {
    c.fillStyle = "#26395e";
    c.fillRect(0, 0, 768, 384);
    for (let row = 0; row < 12; row++) {
      for (let col = 0; col < 24; col++) {
        const x = col * 32, y = row * 32;
        const shade = Math.floor(40 + 17 * Math.sin(col * 4 + row * 13) + row * 3);
        c.fillStyle = glass[shade % glass.length];
        c.fillRect(x + 1, y + 1, 30, 30);
        c.fillStyle = "#fff9";
        c.fillRect(x + 2, y + 2, 28, 4);
        c.fillStyle = "#17275755";
        c.fillRect(x + 2, y + 25, 28, 5);
      }
    }
  });
}

function growthBadge(clicks: number) {
  return paint(256, 112, c => {
    c.roundRect(4, 4, 248, 104, 30);
    c.fillStyle = "#172757";
    c.fill();
    c.lineWidth = 6;
    c.strokeStyle = "#ffda8e";
    c.stroke();
    c.font = "bold 62px sans-serif";
    c.textAlign = "center";
    c.fillStyle = "#fff5df";
    c.fillText(clicks === DISCO_MAX_CLICKS ? "POP!" : "+5%", 128, 67);
    const step = 208 / DISCO_MAX_CLICKS;
    for (let i = 0; i < DISCO_MAX_CLICKS; i++) {
      c.fillStyle = i < clicks ? "#96fff0" : "#59618a";
      c.fillRect(24 + i * step, 80, step - 3, 12);
    }
  });
}

function MirrorGlobe({ snapshot, pulseStart }: { snapshot: unknown; pulseStart: RefObject<number | null> }) {
  const { serverNow } = useWorld();
  const ball = readDiscoBall(snapshot);
  const tiles = usePainting(mirrors);
  // The cap snapshot already has zero clicks; the burst completes the previous meter.
  const steps = ball.clicks || (ball.poppedAt ? DISCO_MAX_CLICKS : 0);
  const badge = usePainting(useCallback(() => growthBadge(steps), [steps]));
  const feedback = useRef<THREE.Sprite>(null!);
  const ripple = useRef<THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>>(null!);
  const globe = useRef<THREE.Group>(null!);
  const burst = useRef<THREE.InstancedMesh>(null!);
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const motion = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)"), []);
  useLayoutEffect(() => {
    for (let i = 0; i < sparks; i++) {
      burst.current.setColorAt(i, new THREE.Color(glass[i % glass.length]));
    }
  }, []);

  useFrame(({ camera }) => {
    const now = serverNow();
    const radius = discoRadius(ball, now);
    globe.current.scale.setScalar(radius);
    if (!motion.matches) globe.current.rotation.y = (now % 18_000) * Math.PI / 9_000;

    // Acknowledge input immediately, but only credit growth once the room confirms it.
    const frame = performance.now();
    pulseStart.current ??= frame;
    const pulse = (frame - pulseStart.current) / 500;
    ripple.current.visible = pulse < 1;
    if (ripple.current.visible) {
      ripple.current.quaternion.copy(camera.quaternion);
      ripple.current.scale.setScalar(radius + 0.07 + (motion.matches ? 0 : pulse * 0.32));
      ripple.current.material.opacity = 1 - pulse;
    }
    const age = Math.max(0, now - ball.clickedAt);
    feedback.current.visible = steps > 0 && age < 2200;
    if (feedback.current.visible) {
      feedback.current.center.y = 1.1 + radius / feedback.current.scale.y;
      feedback.current.material.opacity = Math.min(1, (2200 - age) / 350);
    }

    const t = (now - discoPopTime(ball, now)) / 850;
    burst.current.visible = !motion.matches && t >= 0 && t < 1;
    if (!burst.current.visible) return;
    for (let i = 0; i < sparks; i++) {
      const angle = i * Math.PI * 2 / sparks;
      const distance = 0.5 + (1 - (1 - t) ** 3) * (0.85 + (i % 3) * 0.21);
      const size = (1 - t) * 0.085;
      matrix.makeScale(size, size * 1.8, size).setPosition(
        Math.cos(angle) * distance, Math.sin(angle) * distance - t * t * 0.75, Math.sin(i * 5) * distance * 0.55,
      );
      burst.current.setMatrixAt(i, matrix);
    }
    burst.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <>
      <mesh position-y={1.6} raycast={() => {}}>
        <cylinderGeometry args={[0.018, 0.018, 3.2, 8]} />
        <meshStandardMaterial color="#b68753" />
      </mesh>
      <group ref={globe} name="basement-disco-ball">
        <mesh>
          <sphereGeometry args={[1, 24, 12]} />
          <meshPhongMaterial map={tiles} emissiveMap={tiles} emissive="#8288ac" flatShading
            shininess={24} specular="#fff6d1" />
        </mesh>
        <mesh position-y={1}>
          <cylinderGeometry args={[0.16, 0.24, 0.16, 12]} />
          <meshStandardMaterial color="#ffbd61" />
        </mesh>
      </group>
      <mesh ref={ripple} name="disco-tap" visible={false} raycast={() => null}>
        <ringGeometry args={[0.94, 1, 48]} />
        <meshBasicMaterial color="#ffda8e" transparent depthWrite={false} toneMapped={false} />
      </mesh>
      <sprite ref={feedback} name="disco-growth" visible={false} scale={[0.96, 0.42, 1]} raycast={() => null}>
        <spriteMaterial map={badge} depthWrite={false} toneMapped={false} />
      </sprite>
      <instancedMesh ref={burst} name="disco-sparkles" args={[undefined, undefined, sparks]}
        frustumCulled={false} raycast={() => {}}>
        <octahedronGeometry />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
    </>
  );
}

export function DiscoBall() {
  const [snapshot, request] = useRoomLiveState<unknown>("basement", "discoBall", null);
  const { playSoftChime } = useCozySfx();
  const pulseStart = useRef<number | null>(-Infinity);
  return (
    <RoomPropTarget
      id="disco-ball" label="Grow disco ball" position={[-2.92, 3.95, 1.85]} interactionRadius={1.3}
      cue={{ anchor: [0, 1.12, 0], radii: [0.72, 0.72], height: -3.9 }}
      onInteract={() => {
        pulseStart.current = null;
        request("grow");
        playSoftChime();
      }}
    >
      <MirrorGlobe snapshot={snapshot} pulseStart={pulseStart} />
    </RoomPropTarget>
  );
}
