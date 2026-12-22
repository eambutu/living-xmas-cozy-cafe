import type { Seat } from "@sdk";
import { Scenery, type Model } from "../tavern/model";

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

export const ideaDrop = { x: -4.43, z: -0.66, rotationY: 0.38 };

const { x, z, rotationY } = ideaDrop;
export const pods: Seat[] = [{
  id: "cloud-pod-0",
  x: x + Math.sin(rotationY) * 1.53,
  z: z + Math.cos(rotationY) * 1.53,
  rotationY: rotationY + Math.PI,
  viewAngle: rotationY,
  height: 0.8,
  lookTarget: [x, 1.54, z],
  Component: Pod,
}];
