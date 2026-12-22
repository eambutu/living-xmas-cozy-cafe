import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { AdditiveBlending, Color, Group, InstancedMesh, Matrix4, Path, Sprite, Vector2 } from "three";
import { confirmIntake, falloff, paint, Scenery, usePainting, useRoomEvent, type Model, type Vec3 } from "@sdk";
import { intakeTrace } from "../../rooms/basement/Deck";
import { ideaDrop } from "../../rooms/basement/Pods";

export const position: Vec3 = [ideaDrop.x, 0, ideaDrop.z];
const path = new Path(intakeTrace.map(([u, v]) => new Vector2(-u - ideaDrop.x, v - ideaDrop.z)));

function postbox(m: Model) {
  m.shadow(0, 0, 1.8, 1.8);
  m.add("drum", "#142741", [0, 0.09, 0], [0.58, 0.18, 0.58]);
  m.add("drum", "#ac6838", [0, 0.2, 0], [0.51, 0.1, 0.51]);
  // Keep the sign visible and clickable over the cloud pod's headrest.
  m.add("drum", "#165061", [0, 0.86, 0], [0.41, 1.3, 0.41]);
  m.add("cushion", "#b66931", [0, 1.81, 0], [1.14, 0.75, 0.8]);
  m.add("cushion", "#183c4b", [0, 1.83, 0.11], [1.04, 0.6, 0.66]);
  m.add("cushion", "#ffbd64", [0, 2.15, 0], [1.15, 0.13, 0.83]);
  m.add("glow", "#7bfff4", [0, 2.225, 0], [0.8, 0.025, 0.22]);
  m.add("haze", "#52ffec", [0, 2.58, 0], [1.62, 1.62, 1]);
  for (const y of [0.29, 1.39]) {
    m.add("ring", "#59fafa", [0, y, 0], [0.411, 0.411, 0.21], [Math.PI / 2, 0, 0]);
  }
  for (const side of [-1, 1]) {
    m.add("glow", "#ffdb83", [side * 0.24, 0.84, 0.34], [0.05, 0.94, 0.05]);
  }
}

function envelope(m: Model) {
  m.add("glow", "#ffe1a1", [0, 0, 0], [0.71, 0.45, 0.065]);
  for (const s of [-1, 1]) {
    m.add("box", "#884523", [s * 0.17, 0.088, 0.041], [0.43, 0.037, 0.02], [0, 0, s * 0.63]);
  }
  m.add("bulb", "#dc4521", [0, -0.045, 0.045], [0.083, 0.083, 0.033]);
}

function sign() {
  return paint(512, 240, c => {
    c.fillStyle = "#092737";
    c.fillRect(0, 0, 512, 240);
    c.textAlign = "center";
    c.font = "bold 112px monospace";
    c.fillStyle = "#ffdc90";
    c.fillText("IDEA", 256, 102);
    c.fillStyle = "#82fff0";
    c.fillText("DROP", 256, 211);
  });
}

function badge() {
  return paint(960, 128, c => {
    c.fillStyle = "#072136ee";
    c.strokeStyle = "#6effee";
    c.lineWidth = 6;
    c.beginPath();
    c.roundRect(4, 4, 952, 120, 28);
    c.fill();
    c.stroke();
    c.font = "bold 61px monospace";
    c.textAlign = "center";
    c.fillStyle = "#ffda80";
    c.fillText("IDEA QUEUED", 249, 85);
    c.fillStyle = "#8ffff1";
    c.fillText("→ AI TRIAGE", 707, 85);
  });
}

const sparks = 32;
const gold = new Color("#ffb630");
const cyan = new Color("#26ffff");

function Surge() {
  const label = usePainting(badge);
  const glow = usePainting(falloff);
  const pulse = useRef<Group>(null!);
  const banner = useRef<Sprite>(null!);
  const tail = useRef<InstancedMesh>(null!);
  const point = useMemo(() => new Vector2(), []);
  const matrix = useMemo(() => new Matrix4(), []);
  const start = useRef(-Infinity);
  useRoomEvent<{ pulse: string }>("idea-intake", "pulse", async (payload, { senderId }) => {
    if (await confirmIntake(payload?.pulse, senderId)) start.current = performance.now();
  });
  useFrame(({ camera, size }) => {
    const elapsed = (performance.now() - start.current) / 1000;
    pulse.current.visible = elapsed < 6;
    if (!pulse.current.visible) return;
    // On phones the terminal can be at the edge of the walking camera.
    // Float the badge below the HUD, above the confirmation sheet.
    const sprite = banner.current;
    if (size.width < 640) {
      const depth = 5;
      const width = 1.55 * depth / camera.projectionMatrix.elements[0];
      const top = 1 - 2 * 98 / size.height;
      sprite.position.set(0, top * depth / camera.projectionMatrix.elements[5], -depth);
      pulse.current.worldToLocal(camera.localToWorld(sprite.position));
      sprite.scale.set(width, width * 128 / 960, 1);
    } else {
      sprite.position.set(0, 3.37, 0);
      sprite.scale.set(3.08, 0.41, 1);
    }
    // Two overlapping packets cross the deck. Their tails clear the feed last.
    for (let i = 0; i < sparks; i++) {
      const j = i % 16;
      const progress = (elapsed - (i >= 16 ? 1.65 : 0) - j * 0.065) / 3.25;
      const size = progress < 0 || progress > 1 ? 0 : 0.14 + (1 - j / 16) ** 3 * 0.93;
      path.getPoint(Math.max(0, Math.min(1, progress)), point);
      matrix.makeScale(size, 1, size).setPosition(point.x, 0.05, point.y);
      tail.current.setMatrixAt(i, matrix);
      tail.current.setColorAt(i, j < 6 ? gold : cyan);
    }
    tail.current.instanceMatrix.needsUpdate = true;
    tail.current.instanceColor!.needsUpdate = true;
  });
  return (
    <group name="idea-intake:pulse" ref={pulse} visible={false}>
      <instancedMesh ref={tail} args={[undefined, undefined, sparks]} frustumCulled={false} raycast={() => null}>
        <boxGeometry args={[1, 0.001, 1]} />
        <meshBasicMaterial map={glow} transparent blending={AdditiveBlending} depthWrite={false} />
      </instancedMesh>
      <sprite ref={banner} raycast={() => null}>
        <spriteMaterial map={label} transparent depthWrite={false} />
      </sprite>
    </group>
  );
}

export function Terminal() {
  const face = usePainting(sign);
  const letter = useRef<Group>(null!);
  useFrame(({ clock }) => {
    letter.current.position.y = 2.67 + 0.068 * Math.sin(clock.elapsedTime * 1.8);
  });
  return (
    <>
      <group rotation-y={ideaDrop.rotationY}>
        <Scenery build={postbox} />
        <mesh position={[0, 1.83, 0.445]}>
          <planeGeometry args={[0.89, 0.42]} />
          <meshBasicMaterial map={face} />
        </mesh>
        <group ref={letter} rotation={[-0.46, 0, -0.12]}>
          <Scenery build={envelope} shadows={false} />
        </group>
      </group>
      <Surge />
    </>
  );
}
