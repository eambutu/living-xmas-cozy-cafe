"use client";

import { defineRoom, FirstPersonOnly, paint, Scenery, usePainting, WallLightSwitch, type Model } from "@sdk";
import { Match } from "./Match";
import { rackFootprint } from "./Equipment";

const benches = [-3.65, 3.65];
const wood = "#6d3827";
const brass = "#e4ad58";
const cream = "#ffefcf";

function lodge(m: Model) {
  m.add("box", "#a35337", [0, 3.4, -6.56], [17, 6.8, 0.22]);
  for (const sign of [-1, 1]) {
    m.add("box", "#9c5334", [sign * 8.4, 3.4, 0], [0.24, 6.8, 13.2]);
    for (let i = 0; i < 9; i++) {
      m.add("box", wood, [sign * 8.24, 3.4, -6 + i * 1.5], [0.22, 6.8, 0.15]);
    }
    m.add("box", wood, [sign * 8.22, 1.1, 0], [0.22, 0.2, 13]);
  }
  for (let i = 0; i < 42; i++) {
    m.add("box", i % 2 ? "#a45533" : "#b96840", [-8.2 + i * 0.4, 0.65, -6.39], [0.39, 1.3, 0.1]);
  }
  for (const y of [0.12, 1.28, 4.95]) m.add("box", wood, [0, y, -6.29], [16.7, 0.22, 0.2]);
  for (let x = -8; x <= 8; x += 4) {
    m.add("box", wood, [x, 3.4, -6.24], [0.28, 6.8, 0.33]);
    m.add("box", brass, [x, 1.3, -6.24], [0.33, 0.15, 0.4]);
    m.add("box", "#593027", [x, 3.15, -6.06], [0.39, 0.85, 0.23]);
    m.add("glow", "#ffcf71", [x, 3.15, -5.93], [0.29, 0.64, 0.12]);
    m.lamp([x, 3.15, -5.81], 0.09, 2.4);
    for (let i = 1; x < 8 && i < 12; i++) {
      const y = 4.88 - Math.sin(i * Math.PI / 12) * 0.42;
      m.add("ball", "#27523c", [x + i / 3, y, -5.98], [0.26, 0.17, 0.15]);
      if (i % 2) m.lamp([x + i / 3, y - 0.09, -5.8], 0.065);
      else m.add("ball", "#c83b34", [x + i / 3, y, -5.82], [0.09, 0.09, 0.09]);
    }
  }
  for (const x of benches) {
    m.shadow(x, -5.42, 4.2, 1.45);
    m.add("box", wood, [x, 0.43, -5.42], [3, 0.15, 0.76]);
    m.add("box", wood, [x, 0.86, -5.78], [3, 0.74, 0.14]);
    for (const offset of [-1, 0, 1]) {
      m.add("cushion", "#ac3c33", [x + offset, 0.57, -5.42], [0.96, 0.2, 0.68]);
      m.add("box", wood, [x + offset, 0.22, -5.42], [0.16, 0.44, 0.55]);
    }
  }
  for (const z of [-3.6, 3.6]) {
    m.add("drum", wood, [0, 0.62, z], [0.09, 1.24, 0.09]);
    m.add("ball", brass, [0, 1.24, z], [0.11, 0.11, 0.11]);
    m.add("drum", brass, [0, 0.06, z], [0.17, 0.12, 0.17]);
  }
  m.add("box", cream, [0, 1.05, 0], [0.065, 0.09, 7.18]);
  for (let i = 1; i < 48; i++) m.add("box", "#273844", [0, 0.55, i * 0.15 - 3.6], [0.019, 0.96, 0.019]);
  for (let i = 1; i <= 7; i++) m.add("box", "#273844", [0, i * 0.14, 0], [0.019, 0.019, 7.2]);
}

function surface() {
  return paint(1680, 1320, c => {
    for (let i = 0; i < 44; i++) {
      for (let j = -1; j < 12; j++) {
        c.fillStyle = ["#b46a40", "#c87f4d", "#b87347", "#d38953"][(i * 13 + j * j) % 4];
        c.fillRect(j * 160 + (i % 3) * 54, i * 30, 159, 29);
      }
    }
    c.translate(840, 660);
    c.scale(100, 100);
    c.fillStyle = "#41897b";
    c.fillRect(-6.65, -4.5, 13.3, 9);
    c.fillStyle = "#387299";
    c.fillRect(-5, -3.4, 10, 6.8);
    c.strokeStyle = cream;
    c.lineWidth = 0.064;
    c.strokeRect(-5, -3.4, 10, 6.8);
    c.strokeRect(-5, -2.6, 10, 5.2);
    c.strokeRect(-3, -2.6, 6, 5.2);
    c.fillStyle = cream;
    c.fillRect(-3, -0.032, 6, 0.064);
    for (const s of [-1, 1]) {
      c.fillRect(s * 4.9 - 0.1, -0.032, 0.2, 0.064);
      c.fillStyle = "#fff2cd";
      c.font = "bold 0.27px serif";
      c.textAlign = "center";
      c.fillText(s < 0 ? "W E S T" : "E A S T", s * 3.8, -3.84);
    }
  });
}

function winter() {
  return paint(768, 300, c => {
    const dusk = c.createLinearGradient(0, 0, 0, 300);
    dusk.addColorStop(0, "#27395e");
    dusk.addColorStop(1, "#ffaf76");
    c.fillStyle = dusk;
    c.fillRect(0, 0, 768, 300);
    c.fillStyle = cream;
    c.beginPath();
    c.arc(470, 100, 38, 0, 2 * Math.PI);
    c.fill();
    for (let i = 0; i < 20; i++) {
      const x = i * 43;
      c.fillStyle = i % 2 ? "#334768" : "#253653";
      for (let j = 0; j < 4; j++) {
        const y = 80 + (i * 63) % 112 + j * 37;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x - 23 - j * 7, y + 80);
        c.lineTo(x + 23 + j * 7, y + 80);
        c.fill();
      }
    }
    c.fillStyle = "#ffefd8";
    for (let i = 0; i < 260; i++) c.fillRect((i * 367) % 768, (i * i * 53) % 307, 3, 3);
    c.fillRect(0, 273, 768, 27);
    c.fillStyle = "#542d25";
    for (let i = 0; i <= 768; i += 128) c.fillRect(i - 6, 0, 12, 300);
    c.fillRect(0, 80, 768, 10);
  });
}

function crest() {
  return paint(512, 256, c => {
    c.fillStyle = "#193d39";
    c.fillRect(0, 0, 512, 256);
    c.strokeStyle = brass;
    c.lineWidth = 5;
    c.strokeRect(9, 9, 494, 238);
    c.textAlign = "center";
    c.fillStyle = cream;
    c.font = "bold 68px serif";
    c.fillText("FROST PINE", 256, 127);
    c.font = "bold 30px sans-serif";
    c.fillStyle = brass;
    c.fillText("T E N N I S   C L U B", 256, 184);
    c.fillText("✦", 256, 57);
  });
}

function Court() {
  const floor = usePainting(surface);
  const windowArt = usePainting(winter);
  const sign = usePainting(crest);
  return <>
    <mesh rotation-x={-Math.PI / 2} receiveShadow>
      <planeGeometry args={[16.8, 13.2]} />
      <meshStandardMaterial map={floor} roughness={0.9} />
    </mesh>
    <Scenery build={lodge} overhead />
    {[-4, 4].map(x => (
      <mesh key={x} position={[x, 2.98, -6.33]}>
        <planeGeometry args={[7.95, 3.22]} />
        <meshBasicMaterial map={windowArt} />
      </mesh>
    ))}
    <mesh position={[0, 3, -5.77]}>
      <planeGeometry args={[3.65, 1.825]} />
      <meshBasicMaterial map={sign} />
    </mesh>
    <FirstPersonOnly>
      <mesh position={[0, 3.4, 6.52]}>
        <boxGeometry args={[16.8, 6.8, 0.15]} />
        <meshStandardMaterial color={wood} />
      </mesh>
      <mesh position={[0, 6.8, 0]}>
        <boxGeometry args={[16.8, 0.18, 13.2]} />
        <meshStandardMaterial color={wood} />
      </mesh>
    </FirstPersonOnly>
    <WallLightSwitch position={[-8.04, 1.84, -1.9]} rotationY={Math.PI / 2} />
    <Match />
  </>;
}

function Preview() {
  return <svg viewBox="0 0 160 110" width="100%" height="100%" aria-hidden="true">
    <rect width="160" height="110" fill="#397765" />
    <g stroke={cream} strokeWidth="2">
      <rect x="15" y="13" width="130" height="84" fill="#366f90" />
      <path fill="none" d="M15 24H145M15 86H145M40 24V86M120 24V86M40 55H120M80 7V103" />
      <circle cx="108" cy="34" r="15" fill="#d2dc53" />
      <path d="M94 28Q112 37 115 21M102 48Q105 31 123 38" fill="none" />
    </g>
  </svg>;
}

export default defineRoom({
  slug: "tennis", title: "Indoor Tennis Court",
  description: "Play a singles or doubles tiebreak under the timber beams at Frost Pine Tennis Club.",
  hint: "Grab gear by the West bench or join from either end. Serve by the baseline, let serves bounce once, then volley or return before the second bounce.",
  map: { x: 0.85, y: 1, Preview },
  spawnPosition: [-3.9, 0, 0],
  bounds: { minX: -7.6, maxX: 7.6, minZ: -5.9, maxZ: 5.85 },
  skyColor: "#364565", ambientColor: "#ffe7cf",
  colliders: [
    rackFootprint,
    { x: 0, z: 0, width: 0.09, depth: 7.2 },
    ...[-3.6, 3.6].map(z => ({ x: 0, z, radius: 0.17 })),
    ...benches.map(x => ({ x, z: -5.42, width: 3, depth: 0.86 })),
  ],
  seats: benches.flatMap(x => [-1, 0, 1].map(i => ({
    id: "sideline-" + (x < 0 ? "west" : "east") + (i + 1),
    x: x + i, z: -5.42, height: 0.67, rotationY: 0, lookTarget: [0, 1, 0] as [number, number, number],
  }))),
  portals: [{
    id: "to-town-square",
    label: "Snowy Town Square",
    position: [-8.05, 0, 2.5],
    rotationY: Math.PI / 2,
    targetRoomSlug: "town-square",
  }],
  Component: Court,
});
