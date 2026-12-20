import { useCallback } from "react";
import type { Seat } from "@sdk";
import { paint, Scenery, usePainting, type Model } from "../tavern/model";

function chair(m: Model) {
  m.shadow(0, 0, 2.2, 2.2);
  m.add("drum", "#202839", [0, 0.08, 0], [0.52, 0.16, 0.52]);
  m.add("drum", "#8b97aa", [0, 0.32, 0], [0.14, 0.48, 0.14]);
  m.add("cushion", "#92b5c3", [0, 0.54, 0], [1.25, 0.28, 1.06]);
  m.add("cushion", "#277284", [0, 0.68, 0.04], [1.07, 0.23, 0.93]);
  m.add("cushion", "#6f96ab", [0, 1.08, -0.43], [1.27, 1.16, 0.25], [-0.19, 0, 0]);
  m.add("cushion", "#24627a", [0, 1.16, -0.31], [1.09, 1.04, 0.2], [-0.19, 0, 0]);
  m.add("cushion", "#de854e", [0, 1.64, -0.53], [0.79, 0.25, 0.31]);
  m.add("glow", "#93fff1", [0, 1.21, -0.6], [0.7, 0.052, 0.034]);
  for (const s of [-1, 1]) {
    m.add("cushion", "#51627d", [s * 0.571, 0.861, -0.05], [0.17, 0.56, 0.9]);
    m.add("cushion", "#ca8550", [s * 0.571, 1.13, -0.05], [0.19, 0.088, 0.9]);
  }
}

function Pod() {
  return <Scenery build={chair} />;
}

export const desks = [-1, 1].map(side => ({
  x: side * 4.43, z: -0.66, width: 2.64, depth: 1.22, rotationY: -side * 0.38,
}));

export const pods: Seat[] = desks.map(({ x, z, rotationY }, i) => ({
  id: "cloud-pod-" + i,
  x: x + Math.sin(rotationY) * 1.53,
  z: z + Math.cos(rotationY) * 1.53,
  rotationY: rotationY + Math.PI,
  viewAngle: rotationY,
  height: 0.8,
  lookTarget: [x, 1.54, z],
  Component: Pod,
}));

function workstation(m: Model) {
  m.shadow(0, 0, 4.2, 2.6);
  for (const side of [-1, 1]) {
    m.add("cushion", "#3d5069", [side * 1.01, 0.54, 0], [0.32, 1.06, 1.02]);
    m.add("glow", "#ffb861", [side * 1.01, 0.53, 0.51], [0.035, 0.72, 0.02]);
  }
  m.add("cushion", "#1e3047", [0, 1.01, 0], [2.64, 0.19, 1.22]);
  m.add("cushion", "#bb7041", [0, 1.12, 0], [2.64, 0.092, 1.22]);
  m.add("glow", "#ffd191", [0, 1.056, 0.61], [2.19, 0.032, 0.02]);
  m.add("box", "#798ba5", [0, 1.27, -0.29], [0.23, 0.25, 0.16]);
  m.add("cushion", "#697998", [0, 1.83, -0.29], [2.29, 1.16, 0.17]);
  m.add("cushion", "#17243b", [0, 1.195, 0.22], [1.4, 0.075, 0.53]);
  for (let i = 0; i < 44; i++) {
    m.add("glow", i % 11 ? "#94c2df" : "#ffba72",
      [(i % 11 - 5) * 0.12, 1.235, 0.053 + Math.floor(i / 11) * 0.11], [0.093, 0.018, 0.073]);
  }
  m.add("mug", "#e59954", [0.98, 1.338, 0.22], [0.9, 0.9, 0.9]);
  m.add("ring", "#e59954", [1.14, 1.338, 0.22], [0.107, 0.107, 0.13]);
  m.add("drum", "#4b2815", [0.98, 1.46, 0.22], [0.145, 0.012, 0.145]);
  m.add("steam", "#ffefdc", [0.98, 1.48, 0.22], [0.17, 0.27, 0.3]);
  m.lamp([-1, 1.34, 0.16], 0.149);
}

export function Workstation({ terminal = false }: { terminal?: boolean }) {
  const panel = usePainting(useCallback(() => paint(640, 288, c => {
    c.fillStyle = "#0c1d31";
    c.fillRect(0, 0, 640, 288);
    c.fillStyle = terminal ? "#7efde3" : "#a298ff";
    c.font = "bold 62px monospace";
    c.fillText(terminal ? ">_ Devin" : "Cloud Ops", 43, 90);
    c.font = "bold 38px monospace";
    c.fillStyle = "#ffda91";
    c.fillText(terminal ? "COMMAND CONSOLE" : "AGENTS ONLINE", 43, 152);
    for (let i = 0; i < 32; i++) {
      c.fillStyle = i % 7 === 0 ? "#ffca87" : "#4edce4";
      c.fillRect(45 + i * 17, 243, 11, -37 - Math.sin(i * 8) * 18);
    }
    c.fillStyle = "#7efde3";
    for (const x of [475, 526]) {
      c.beginPath();
      c.roundRect(x, 55, 21, 45, 10);
      c.fill();
    }
  }), [terminal]));
  return (
    <>
      <Scenery build={workstation} />
      <mesh position={[0, 1.83, -0.196]}>
        <planeGeometry args={[2.12, 0.97]} />
        <meshBasicMaterial map={panel} />
      </mesh>
    </>
  );
}
