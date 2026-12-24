import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { MathUtils, Vector3, type Group } from "three";
import { Scenery, type Model, type PlayerState, type Vec3 } from "@sdk";
import { brass, walnut } from "../../rooms/tavern/props";
import { cupboard, position } from "./layout";
import { pastries, Saucer, type Recipe } from "./Treats";

export const pastryPrepMs = 2550;
export const shelves = Array.from({ length: 8 }, (_, i) => ({
  recipe: pastries[i % pastries.length],
  scale: pastries[i % pastries.length].height > 0.2 ? 0.6 : 0.7,
  x: (Math.floor(i / 2) - 1.5) * 0.52,
  y: i % 2 ? 0.599 : 0.117,
  yaw: i % 4 >= 2 ? -0.15 : 0.1,
}));

function server(m: Model) {
  m.add("drum", brass, [0, -0.012, 0], [0.21, 0.024, 0.21]);
  m.add("box", brass, [0, -0.012, -0.24], [0.074, 0.024, 0.23]);
  m.add("cushion", walnut, [0, -0.012, -0.49], [0.1, 0.075, 0.32]);
  m.add("box", brass, [0, -0.012, -0.36], [0.106, 0.08, 0.035]);
}

const caseOrigin = new Vector3(...position).add(new Vector3(...cupboard));
const { smoothstep, lerp } = MathUtils;

type Pickup = { recipe: Recipe; slot: number } & ({ guest: PlayerState } | { position: Vec3 });

export function PastryPickup(ticket: Pickup) {
  const { recipe, slot } = ticket;
  const guest = "guest" in ticket ? ticket.guest : undefined;
  const plate = useRef<Group>(null);
  const paddle = useRef<Group>(null);
  const start = useRef<number | null>(null);
  const destination = useMemo(() => new Vector3(), []);
  const shelf = shelves[slot % shelves.length];
  const staffSide = slot >= shelves.length;

  useFrame(({ clock }) => {
    const dish = plate.current;
    const tool = paddle.current;
    if (!dish || !tool) return;
    start.current ??= clock.elapsedTime;
    // The room can finish a ticket 250 ms early. Settle before it swaps
    // the moving saucer for the held or ready one.
    const t = (clock.elapsedTime - start.current) * 1000 / (pastryPrepMs - 400);
    const lift = smoothstep(t, 0.08, 0.17);
    const pull = smoothstep(t, 0.16, 0.4);
    const turn = smoothstep(t, 0.38, 0.62);
    const pass = smoothstep(t, 0.59, 0.83);
    const offer = smoothstep(t, 0.79, 1);
    const settle = smoothstep(t, 0.85, 1);

    if ("position" in ticket) {
      destination.set(...ticket.position);
    } else {
      const { guest } = ticket;
      // Resting paw, with the same treat-centered pivot as HeldTreat.
      const yaw = guest.rotationY;
      destination.set(0.325 * Math.cos(yaw) + 0.52 * Math.sin(yaw),
        0.77 - 0.9 * (0.04 + recipe.height), 0.52 * Math.cos(yaw) - 0.325 * Math.sin(yaw));
      destination.x += guest.position[0];
      destination.y += guest.position[1];
      destination.z += guest.position[2];
    }
    destination.sub(caseOrigin);
    const front = guest && destination.z > 0;
    // Clear both shelves before moving sideways, then round the left post
    // before crossing in front of the fixed glass.
    const x = lerp(lerp(shelf.x, front ? -1.55 : destination.x, turn), destination.x, offer);
    const y = lerp(lerp(shelf.y + 0.026 * lift, 0.68, turn), destination.y, settle);
    const z = lerp(staffSide ? -1.38 : lerp(0.11, -0.85, pull), destination.z, pass);
    dish.position.set(x, y, z);
    const yaw = guest ? Math.atan2(Math.sin(guest.rotationY), Math.cos(guest.rotationY)) : 0;
    dish.rotation.set(guest ? 0.25 * settle : 0, lerp(shelf.yaw, yaw, turn), 0, "YXZ");
    dish.scale.setScalar(lerp(shelf.scale, guest ? 0.9 : 1, turn));
    const angle = front ? turn * Math.PI / 2 : 0;
    tool.rotation.y = angle - dish.rotation.y;
    const slide = -0.78 * (1 - smoothstep(t, 0.04, 0.16) + smoothstep(t, 0.79, 0.94));
    tool.position.set(slide * Math.sin(tool.rotation.y), 0, slide * Math.cos(tool.rotation.y));
    tool.visible = t < 0.94;
  });

  return (
    <group ref={plate} name="pastry-pickup">
      <group ref={paddle}><Scenery build={server} /></group>
      <Saucer />
      <group position-y={0.04 + recipe.height}>
        <recipe.Treat remaining={recipe.portions} />
      </group>
    </group>
  );
}
