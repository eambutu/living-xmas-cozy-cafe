import { Scenery, type Model } from "./model";
import { red, stool, walnut } from "./props";

// Keep each seat's meshes in its own group so the same raycast handles
// the cushion, the wooden frame, and the gaps between the spindles.
function bistroChair(m: Model) {
  stool(m, 0, 0, m.style === "morning" ? "#739568" : red);
  for (let i = -2; i <= 2; i++) {
    m.rod(walnut, [i * 0.132, 0.64, -0.224], [i * 0.14, 1.403, -0.369], 0.037);
  }
  m.add("cushion", "#895033", [0, 1.416, -0.37], [0.78, 0.226, 0.101]);
}

function windowStool(m: Model) {
  stool(m, 0, 0, "#875331");
}

function barStool(m: Model) {
  stool(m, 0, 0, m.style === "morning" ? "#769969" : red);
}

export function BistroChair() {
  return <Scenery build={bistroChair} />;
}

export function WindowStool() {
  return <Scenery build={windowStool} />;
}

export function BarStool() {
  return <Scenery build={barStool} />;
}

function floorCushion(m: Model) {
  const fabric = m.style === "holiday" ? "#bd4643" : m.style === "morning" ? "#8eaa73" : "#577065";
  m.shadow(0, 0, 1.65, 1.55);
  m.add("cushion", walnut, [0, 0.081, 0], [1.01, 0.15, 0.93]);
  m.add("cushion", fabric, [0, 0.219, 0], [1.07, 0.235, 0.99]);
  for (const side of [-1, 1]) {
    m.add("box", "#f4d5a1", [side * 0.32, 0.337, 0], [0.037, 0.005, 0.75]);
  }
}

export function FloorCushion() {
  return <Scenery build={floorCushion} />;
}
