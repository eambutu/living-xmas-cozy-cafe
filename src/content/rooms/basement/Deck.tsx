import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { AdditiveBlending, InstancedMesh, Matrix4, Path, Vector2 } from "three";
import { falloff, paint, usePainting } from "@sdk";

function plates() {
  return paint(1536, 1536, c => {
    c.fillStyle = "#070f21";
    c.fillRect(0, 0, 1536, 1536);
    for (let i = 0; i < 64; i++) {
      c.save();
      c.translate(i % 8 * 192, Math.floor(i / 8) * 192);
      const brushed = c.createLinearGradient(0, 0, 192, 192);
      brushed.addColorStop(0, "#354563");
      brushed.addColorStop(0.65, i % 3 ? "#202f4a" : "#233451");
      brushed.addColorStop(1, "#1c2b48");
      c.fillStyle = brushed;
      c.strokeStyle = "#536486";
      c.beginPath();
      c.roundRect(2, 2, 188, 188, 8);
      c.fill();
      c.stroke();
      for (let y = 5; y < 188; y += 2) {
        c.fillStyle = y % 3 ? "#b4ebff06" : "#060c1a11";
        c.fillRect(5, y, 182, 1);
      }
      for (const x of [13, 179]) {
        for (const y of [13, 179]) {
          c.fillStyle = "#101d33";
          c.beginPath();
          c.arc(x, y, 3, 0, Math.PI * 2);
          c.fill();
        }
      }
      c.restore();
    }
  });
}

// Share the deck plan between the recessed glass inlay and its moving lights.
// Coordinates in the texture run from z = -6 at the top to +10 at the bottom.
function channel(side: number, color: string, points: [number, number][]) {
  const path = new Path(points.map(([x, z]) => new Vector2(side * x, z)));
  return { path, color, packets: Math.ceil(path.getLength() / 2.4) };
}

// The idea drop taps into the left conduit just before the hologram.
const branch: [number, number][] = [[3.06, 3.22], [3.06, 2.46], [2.47, 1.87]];
const toFeed: [number, number][] = [
  [1.93, 1.87], [1.15, 1.87], [0.32, 1.04],
  [0.32, -0.52], [2.69, -2.89], [2.69, -5.12],
];
export const intakeTrace = [...branch, ...toFeed];

const channels = [-1, 1].flatMap(side => {
  const color = side < 0 ? "#53ffdd" : "#ad91ff";
  return [
    channel(side, color, [[6.44, -2.52], [5.73, -2.52], [5.26, -2.05]]),
    channel(side, color, [
      [5.26, -4.33], [5.26, -2.05], [4.43, -1.22], [4.43, -0.66],
      [3.2, -0.66], [2.55, -0.01], [2.55, 1.25], ...toFeed,
    ]),
  ];
});
channels.push(channel(-1, "#ffc769", [...branch, toFeed[0]]));

function inlay(c: CanvasRenderingContext2D) {
  c.translate(768, 576);
  c.lineJoin = "round";
  for (const { path, color } of channels) {
    c.beginPath();
    for (const { x, y } of path.getPoints()) c.lineTo(x * 96, y * 96);
    function stroke(width: number, ink: string) {
      c.lineWidth = width;
      c.strokeStyle = ink;
      c.stroke();
    }
    stroke(32, "#091325");
    stroke(28, "#768aa6");
    stroke(24, "#060d1e");
    c.shadowColor = color;
    c.shadowBlur = 21;
    stroke(14, color + "77");
    stroke(5, color);
    c.shadowBlur = 0;
    stroke(19, "#a9eaff21");
    stroke(2, "#d9fff8");
  }
}

const trail = [0.52, 0.21, 0.17, 0.13, 0.09];
const instances = channels.reduce((sum, route) => sum + route.packets * trail.length, 0);

function Packets() {
  const lights = useRef<InstancedMesh>(null!);
  const glow = usePainting(falloff);
  const point = useMemo(() => new Vector2(), []);
  const matrix = useMemo(() => new Matrix4(), []);
  useFrame(({ clock }) => {
    let index = 0;
    for (const { path, packets } of channels) {
      const length = path.getLength();
      for (let i = 0; i < packets; i++) {
        const distance = clock.elapsedTime * 1.16 + i * length / packets;
        for (let j = 0; j < trail.length; j++) {
          path.getPoint(((distance + length - j * 0.054) % length) / length, point);
          matrix.makeScale(trail[j], trail[j], 1).setPosition(point.x, 2 - point.y, 0.02);
          lights.current.setMatrixAt(index++, matrix);
        }
      }
    }
    lights.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={lights} args={[undefined, undefined, instances]} frustumCulled={false} renderOrder={1}>
      <planeGeometry />
      <meshBasicMaterial map={glow} transparent blending={AdditiveBlending} depthWrite={false} />
    </instancedMesh>
  );
}

function traces() {
  return paint(1536, 1536, c => {
    c.save();
    c.translate(768, 557);
    c.lineWidth = 2.5;
    for (const side of [-1, 1]) {
      for (const direction of [-1, 1]) {
        c.save();
        c.globalAlpha = 0.67;
        c.scale(side, direction);
        for (let lane = 0; lane < 3; lane++) {
          const color = ["#49d6ef", "#897bff", "#f5a94e"][lane];
          c.strokeStyle = c.shadowColor = color;
          c.shadowBlur = 10;
          c.beginPath();
          const y = 60 + 15 * lane;
          c.moveTo(157, y);
          c.lineTo(264 - lane * 7, y);
          c.lineTo(340 - lane * 7, y + 76);
          c.lineTo(500 - lane * 15, y + 76);
          c.lineTo(575 - lane * 15, y + 151);
          c.lineTo(575 - lane * 15, y + 265);
          c.stroke();
          c.beginPath();
          c.arc(575 - lane * 15, y + 271, 6, 0, Math.PI * 2);
          c.stroke();
          c.beginPath();
          c.arc(0, 0, 164 + lane * 14, 0.04 + lane * 0.41, 0.32 + lane * 0.46);
          c.stroke();
        }
        c.strokeStyle = c.shadowColor = "#43cbe7";
        c.beginPath();
        c.moveTo(89, 154);
        c.lineTo(89, 245);
        c.lineTo(140, 296);
        c.lineTo(140, 930);
        c.stroke();
        c.strokeStyle = c.shadowColor = "#7285c7";
        for (let lane = 0; lane < 2; lane++) {
          const offset = lane * 13;
          c.beginPath();
          c.moveTo(223 + offset, 625);
          c.lineTo(223 + offset, 446 + offset);
          c.lineTo(336 + offset, 333 + offset);
          c.lineTo(462, 333 + offset);
          c.stroke();
          c.beginPath();
          c.arc(470, 333 + offset, 7, 0, Math.PI * 2);
          c.stroke();
        }
        c.restore();
      }
    }
    c.fillStyle = "#6cd8ff";
    for (let i = 0; i < 128; i++) {
      c.rotate(Math.PI / 64);
      c.fillRect(174, 0, i % 4 ? 4 : 15, 1.8);
    }
    c.restore();
    inlay(c);
  });
}

export function Deck() {
  const metal = usePainting(plates);
  const circuit = usePainting(traces);
  return (
    <group position={[0, 0, 2]} rotation-x={-Math.PI / 2}>
      <mesh receiveShadow>
        <planeGeometry args={[16, 16]} />
        <meshStandardMaterial map={metal} roughness={0.63} metalness={0.16} />
      </mesh>
      <mesh position-z={0.006}>
        <planeGeometry args={[16, 16]} />
        <meshBasicMaterial map={circuit} transparent depthWrite={false} opacity={0.88} />
      </mesh>
      <Packets />
    </group>
  );
}
