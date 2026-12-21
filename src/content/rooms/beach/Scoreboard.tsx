"use client";

import { useCallback, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import { paint, RoomPropTarget, usePainting, type BeachMatch } from "@sdk";

function ScoreCard({ west, points }: { west: boolean; points: number }) {
  const card = useRef<Group>(null);
  const motion = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)"), []);
  const face = usePainting(useCallback(() => paint(256, 296, ctx => {
    ctx.fillStyle = west ? "#fff3d7" : "#bd5436";
    ctx.fillRect(0, 0, 256, 296);
    ctx.fillStyle = west ? "#432619" : "#fff3d7";
    ctx.textAlign = "center";
    ctx.font = "bold 44px Georgia";
    ctx.fillText(west ? "WEST" : "EAST", 128, 64);
    ctx.font = "bold 196px Georgia";
    ctx.fillText(String(points), 128, 248, 230);
    ctx.fillStyle = "#43261944";
    ctx.fillRect(0, 149, 256, 5);
  }), [points, west]));
  useFrame((_, delta) => {
    if (card.current && card.current.rotation.x < 0) {
      card.current.rotation.x = Math.min(0, card.current.rotation.x + delta * 5);
    }
  });
  return (
    <group position={[west ? -0.32 : 0.32, 1.74, 0.095]}>
      <group key={points} ref={card} rotation={[points && !motion.matches ? -1 : 0, 0, 0]}>
        <mesh position={[0, -0.34, 0]}>
          <planeGeometry args={[0.59, 0.68]} />
          <meshBasicMaterial map={face} toneMapped={false} />
        </mesh>
      </group>
      {[-0.19, 0.19].map(x => (
        <mesh key={x} position={[x, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
          <torusGeometry args={[0.043, 0.012, 5, 10]} />
          <meshStandardMaterial color="#efb967" metalness={0.45} />
        </mesh>
      ))}
    </group>
  );
}

export function Scoreboard({ match, rally, label, onInteract }: {
  match: BeachMatch | null; rally: number; label: string; onInteract: () => void;
}) {
  const strip = match?.ball ? "RALLY  ·  " + rally : label;
  const live = !!match?.ball;
  const sign = usePainting(useCallback(() => paint(512, 96, ctx => {
    ctx.fillStyle = live ? "#294b3c" : "#ffdb91";
    ctx.fillRect(0, 0, 512, 96);
    ctx.fillStyle = live ? "#ffe0a7" : "#432619";
    ctx.textAlign = "center";
    ctx.font = "bold 68px Georgia";
    ctx.fillText(strip, 256, 72, 480);
  }), [strip, live]));
  return (
    <RoomPropTarget id="beach-scoreboard" position={[-0.5, 0, -5.1]}
      label={label} onInteract={onInteract}
      cue={{ anchor: [0, 2.32, 0], radii: [0.88, 0.46] }}>
      {[-0.52, 0.52].map(x => (
        <mesh key={x} position={[x, 0.57, 0]} castShadow>
          <boxGeometry args={[0.09, 1.14, 0.1]} />
          <meshStandardMaterial color="#965334" />
        </mesh>
      ))}
      <mesh position={[0, 1.26, 0]} castShadow>
        <boxGeometry args={[1.38, 1.12, 0.14]} />
        <meshStandardMaterial color="#633826" />
      </mesh>
      <mesh position={[0, 1.83, 0]} castShadow>
        <boxGeometry args={[1.46, 0.07, 0.22]} />
        <meshStandardMaterial color="#c68b59" />
      </mesh>
      <ScoreCard west points={match?.score.west ?? 0} />
      <ScoreCard west={false} points={match?.score.east ?? 0} />
      <mesh position={[0, 0.88, 0.08]}>
        <planeGeometry args={[1.23, 0.23]} />
        <meshBasicMaterial map={sign} toneMapped={false} />
      </mesh>
    </RoomPropTarget>
  );
}
