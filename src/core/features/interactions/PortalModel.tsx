import { useMemo, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import { MathUtils, type Group } from "three";
import { paint, usePainting } from "@/sdk/painting";
import { useWorldContext } from "../../WorldProvider";
import { ModuleErrorBoundary } from "../../ModuleErrorBoundary";
import type { Target } from "../../interactions";

type Portal = Extract<Target, { kind: "portal" }>;

export function PortalModel({ target }: { target: Portal }) {
  const { localPlayer } = useWorldContext();
  const opening = useRef(0);
  const reduced = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)"), []);
  const Door = target.portal.Component;
  // Read the new position after movement and before the leaves are drawn.
  useFrame((_, dt) => {
    const [x, , z] = localPlayer.current.position;
    const distance = Math.hypot(x - target.position[0], z - target.position[2]);
    const goal = target.built && !target.blocked && distance < 2.5 ? 1 : 0;
    const next = MathUtils.damp(opening.current, goal, goal ? 14 : 8, dt);
    opening.current = reduced.matches || Math.abs(next - goal) < 0.001 ? goal : next;
  }, -0.5);

  if (Door) {
    return <ModuleErrorBoundary moduleSlug={target.portal.id} mode="3d"><Door opening={opening} /></ModuleErrorBoundary>;
  }
  return <PortalMarker target={target} opening={opening} />;
}

// Paint a recessed, lamplit passage over the solid wall behind the frame.
function passage() {
  return paint(176, 258, (ctx) => {
    const light = ctx.createRadialGradient(88, 130, 16, 88, 130, 158);
    light.addColorStop(0, "#fff1bf");
    light.addColorStop(0.54, "#e89a56");
    light.addColorStop(1, "#673522");
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, 176, 258);
    ctx.strokeStyle = "#66321e66";
    ctx.lineWidth = 3;
    for (const x of [0, 176]) {
      const inner = 44 + x / 2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(inner, 64);
      ctx.lineTo(inner, 194);
      ctx.lineTo(x, 258);
      ctx.moveTo(x, 168);
      ctx.lineTo(inner, 150);
      ctx.moveTo(x, 174);
      ctx.lineTo(inner, 153);
      ctx.stroke();
    }
    for (const y of [194, 202, 214, 232, 256]) {
      const inset = (258 - y) * 44 / 64;
      ctx.fillStyle = "#773d244d";
      ctx.fillRect(inset, y, 176 - 2 * inset, 2);
    }
  });
}

function PortalMarker({ target, opening }: { target: Portal; opening: RefObject<number> }) {
  const hinge = useRef<Group>(null);
  const glow = usePainting(passage);
  useFrame(() => {
    if (hinge.current) hinge.current.rotation.y = opening.current * 1.64;
  });

  return (
    <group>
      <mesh position={[0, 1.35, 0]} castShadow>
        <boxGeometry args={[2.04, 2.86, 0.22]} />
        <meshStandardMaterial color="#643622" />
      </mesh>
      <mesh position={[0, 1.29, 0.115]}>
        <planeGeometry args={[1.76, 2.58]} />
        <meshBasicMaterial map={glow} toneMapped={false} />
      </mesh>
      <group name={"hinge:" + target.portal.id} ref={hinge} position={[0.88, 0, 0.16]}>
        <group position-x={-0.88}>
          <mesh position={[0, 1.29, 0]}>
            <boxGeometry args={[1.76, 2.58, 0.08]} />
            <meshStandardMaterial color="#466350" />
          </mesh>
          {[-1, 1].map((side) => (
            <group key={side} position-x={side * 0.374}>
              <mesh position={[0, 0.451, 0]}>
                <boxGeometry args={[0.63, 0.57, 0.14]} />
                <meshStandardMaterial color="#324d42" />
              </mesh>
              {[1.227, 2.036].map((y) => (
                <mesh key={y} position={[0, y, 0]}>
                  <boxGeometry args={[0.669, 0.714, 0.124]} />
                  <meshStandardMaterial color="#96b3be" emissive={target.built ? "#b47533" : "#3c4562"} />
                </mesh>
              ))}
            </group>
          ))}
          {[-0.12, 0.12].map((z) => (
            <mesh key={z} position={[-0.73, 1.08, z]}>
              <sphereGeometry args={[0.091, 12, 8]} />
              <meshStandardMaterial color="#e7b95e" />
            </mesh>
          ))}
        </group>
      </group>
    </group>
  );
}
