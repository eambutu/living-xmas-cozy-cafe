import { useCallback, useEffect, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { MathUtils, type Group } from "three";
import { usePreparingServings, useWorld } from "@sdk";
import { Model, paint, Scenery, usePainting } from "../../rooms/tavern/model";
import { brass, cream, honey, pine, plant, red, walnut } from "../../rooms/tavern/props";
import { sprig, wreath } from "../../rooms/tavern/decor";
import { counterWidth, machineAngle, pickup } from "./layout";
import { PastryPickup, shelves } from "./PastryPickup";
import { liftedAt, placedAt } from "./DrinkHandoff";
import { drinks, pastries, Steam } from "./Treats";

const enamel = "#d4e1c8",
  steel = "#433935";
function espresso(m: Model) {
  m.add("cushion", enamel, [0, 0.52, 0], [1.624, 1.009, 0.732]);
  m.add("box", steel, [0, 0.474, 0.291], [1.418, 0.79, 0.251]);
  m.add("cushion", enamel, [0, 0.912, 0.27], [1.68, 0.422, 0.68]);
  m.add("box", brass, [0, 0.747, 0.613], [1.52, 0.038, 0.038]);
  m.add("box", steel, [0, 0.122, 0.353], [1.556, 0.119, 0.599]);
  for (const x of [-0.405, 0.405]) {
    m.add("drum", brass, [x, 0.666, 0.527], [0.136, 0.124, 0.136]);
    m.rod(steel, [x, 0.632, 0.527], [x - 0.224, 0.617, 0.791], 0.042);
    for (let i = -3; i <= 3; i++) {
      m.add("box", "#918176", [x + i * 0.075, 0.184, 0.533], [0.036, 0.012, 0.203]);
    }
    m.add("drum", steel, [x, 0.938, 0.621], [0.118, 0.036, 0.118], [Math.PI / 2, 0, 0]);
    m.add("drum", cream, [x, 0.938, 0.642], [0.089, 0.017, 0.089], [Math.PI / 2, 0, 0]);
    m.rod(steel, [x, 0.938, 0.663], [x + 0.04, 0.992, 0.663], 0.01);
    for (let i = 1; i <= 3; i++)
      m.add("bulb", "#f8af4c", [x * 1.44, 0.793 + i * 0.079, 0.615], [0.022, 0.022, 0.026]);
  }
}

function pastryCase(m: Model) {
  for (const y of [0.33, 0.84])
    m.add("haze", "#ff923b", [0, y, 0.45], [3.45, 1.1, 1], [-0.395, 0, 0]);
  for (const y of [0.074, 0.556, 1.049]) {
    m.add("box", walnut, [0, y, 0], [2.306, 0.082, 0.878]);
    m.add("box", brass, [0, y, 0.439], [2.306, 0.026, 0.012]);
    m.add("bulb", "#ffebb2", [0, y - 0.058, 0.338], [1.092, 0.018, 0.036]);
  }
  for (const x of [-1.117, 1.117]) m.add("box", brass, [x, 0.551, 0.382], [0.055, 1.048, 0.06]);
  for (const x of [-1.117, 1.117]) m.add("box", walnut, [x, 0.551, -0.4], [0.055, 1.048, 0.06]);
}

function shelving(m: Model) {
  m.add("box", walnut, [0, 0.548, -2.599], [6.08, 1.095, 0.917]);
  m.add("box", honey, [0, 1.14, -2.537], [6.213, 0.112, 1.12]);
  for (const sign of [-1, 1]) {
    const x = sign * 2.087;
    for (const y of [2.64, 3.49]) {
      m.add("box", walnut, [x, y, -2.899], [2.104, 0.102, 0.522]);
      m.add("box", honey, [x, y + 0.057, -2.899], [2.111, 0.035, 0.54]);
      for (let j = -2; j <= 2; j++) {
        const px = x + j * 0.389;
        const color = [red, cream, "#984e27", pine, cream][j + 2];
        const height = 0.405 + (j % 2) * 0.103;
        m.add("drum", color, [px, y + height / 2 + 0.074, -2.827], [0.157, height, 0.157]);
        m.add("drum", brass, [px, y + height + 0.09, -2.827], [0.164, 0.055, 0.164]);
        m.add(
          "box",
          color === cream ? pine : cream,
          [px, y + height / 2 + 0.084, -2.668],
          [0.159, 0.145, 0.021],
        );
      }
    }
  }
  m.add("box", walnut, [0, 3.206, -2.923], [2.229, 1.679, 0.136]);
  for (let i = 0; i < 3; i++) {
    const x = 1.129 + i * 0.462;
    m.add("pot", steel, [x, 1.481, -2.359], [0.181, 0.6, 0.176]);
    m.add("drum", brass, [x, 1.646, -2.359], [0.175, 0.064, 0.175]);
    m.add("cone", cream, [x, 1.89, -2.359], [0.225, 0.336, 0.225], [Math.PI, 0, 0]);
  }
  plant(m, 2.662, 1.194, -2.427, 0.925);
}

function counter(m: Model) {
  const oak = m.style === "morning";
  const panel = {
    evening: ["#bb7848", "#c68250"],
    morning: ["#edce97", "#dfb984"],
    holiday: ["#2d5747", "#43674b"],
  }[m.style];
  m.shadow(0, 0, 8.33, 2.673);
  for (let x = -2.5; x <= 2.5; x += 1) m.shadow(x, 0.484, 2.4, 1.07);
  m.add("box", walnut, [0, 0.574, 0], [counterWidth - 0.3, 1.13, 1.035]);
  for (let i = -22; i <= 22; i++)
    m.add("box", panel[i % 3 ? 0 : 1], [i * 0.142, 0.591, 0.542], [0.122, 0.883, 0.106]);
  m.add("box", "#70402c", [0, 1.098, 0], [counterWidth - 0.055, 0.179, 1.248]);
  m.add("box", oak ? cream : honey, [0, 1.184, 0], [counterWidth, 0.071, 1.262]);
  if (!oak) {
    m.add("glow", "#ffdb8b", [0, 1.001, 0.62], [counterWidth - 0.25, 0.028, 0.04]);
    m.add("haze", "#ff9537", [0, 0.94, 0.68], [8.3, 0.65, 1], [-0.395, 0, 0]);
    m.add("haze", "#ffb646", [-2, 1.67, -1.73], [2.13, 1.26, 1], [-0.395, 0, 0]);
  }
  if (m.style === "holiday") {
    m.group([0.25, 0.61, 0.73], 0, () => wreath(m), 0.58);
    for (let i = -7; i <= 7; i++) {
      const x = 1.52 + i * 0.14;
      sprig(m, [x, 2.35, 0.29], 0);
      if (i % 2 === 0) m.lamp([x, 2.37, 0.44], 0.036);
    }
  }
  m.add("box", brass, [0, 0.982, 0.61], [counterWidth - 0.26, 0.03, 0.07]);
  m.rod(brass, [-2.628, 0.221, 0.738], [2.628, 0.221, 0.738], 0.036);
  for (const x of [-2.613, 0, 2.613]) m.rod(brass, [x, 0.221, 0.738], [x, 0.221, 0.531], 0.035);
  plant(m, -2.91, 1.221, -0.048, 0.493, "#ac573c");
  // A lacquered pickup tray with a thin brass rim.
  m.add("cushion", "#63291e", [pickup.x, 1.25, pickup.z], [2.22, 0.061, 0.828]);
  m.add("cushion", brass, [pickup.x, 1.28, pickup.z], [2.15, 0.016, 0.768]);
  m.add("cushion", "#863a27", [pickup.x, 1.29, pickup.z], [2.09, 0.016, 0.701]);
  shelving(m);
}

function chalkboardFonts(primaryOnly = false) {
  // Canvas text doesn't inherit the menu's CSS family.
  const stack = getComputedStyle(document.documentElement).getPropertyValue("--font-serif");
  // Loading the full stack can reject early when Next's local fallback is unavailable.
  const serif = primaryOnly ? stack.split(",")[0] : stack;
  return { title: `italic bold 84px ${serif}`, item: `44px ${serif}` };
}

function drawChalkboard(c: CanvasRenderingContext2D) {
  const fonts = chalkboardFonts();
  c.fillStyle = "#243c35";
  c.fillRect(0, 0, 768, 560);
  c.strokeStyle = "#ecc982";
  c.lineWidth = 4;
  c.strokeRect(19, 19, 730, 522);
  c.textAlign = "center";
  c.fillStyle = "#ffdda0";
  c.font = fonts.title;
  c.fillText("Winter Menu", 384, 126);
  c.fillRect(100, 166, 568, 3);
  c.font = fonts.item;
  c.fillStyle = "#fff8dc";
  drinks.forEach((item, i) =>
    c.fillText(item.name, 384, 232 + i * 66),
  );
  for (const x of [89, 679]) {
    for (const y of [276, 402]) {
      c.save();
      c.translate(x, y);
      for (let i = 0; i < 6; i++) {
        c.fillRect(-2, 0, 4, 32);
        c.rotate(Math.PI / 3);
      }
      c.restore();
    }
  }
}

function chalkboard() {
  return paint(768, 560, drawChalkboard);
}

export function CoffeeBar() {
  const menu = usePainting(chalkboard);
  useEffect(() => {
    // A cached canvas won't update itself when the preloaded faces arrive.
    const fonts = chalkboardFonts(true);
    let disposed = false;
    void Promise.allSettled([
      document.fonts.load(fonts.title, "Winter Menu"),
      document.fonts.load(fonts.item, "Espresso"),
    ]).then(() => {
      if (disposed) return;
      drawChalkboard(menu.image.getContext("2d"));
      menu.needsUpdate = true;
    });
    return () => { disposed = true; };
  }, [menu]);
  return (
    <>
      <Scenery build={counter} />
      <mesh position={[0, 3.206, -2.846]}>
        <planeGeometry args={[2.09, 1.534]} />
        <meshBasicMaterial map={menu} />
      </mesh>
    </>
  );
}

export function EspressoMachine() {
  const { players, selfPlayer, serverNow } = useWorld();
  const secondMug = useRef<Group>(null);
  const reservedUntil = usePreparingServings(drinks).reduce((until, { handoff }) => {
    // Without a paw the cup can stay at the spout until placement.
    if (!handoff) return until;
    return Math.max(until, handoff.startedAt + (handoff.baristaId ? liftedAt : placedAt));
  }, 0);
  useFrame(() => {
    if (secondMug.current) secondMug.current.visible = serverNow() >= reservedUntil;
  });
  // A guest's own pour gets the front spout, even with a busy barista.
  const brewing = [selfPlayer, ...Object.values(players).filter((guest) => guest !== selfPlayer)].flatMap(({ order }) => {
    if (order?.source !== "bar-counter" || !order.direct || order.phase !== "preparing") return [];
    const recipe = drinks.find((drink) => drink.name === order.item);
    return recipe ? [{ recipe, order }] : [];
  });
  return (
    <group name="espresso-machine" rotation={[0, machineAngle, 0]}>
      <Scenery build={espresso} />
      {brewing.slice(0, 2).map(({ recipe, order }, i) => (
        <group key={order.id} ref={i ? secondMug : undefined} name="brewing-mug"
          visible={!i || serverNow() >= reservedUntil} position={[i ? -0.405 : 0.405, 0.328, 0.56]}>
          <group scale={0.76}><recipe.Treat remaining={recipe.portions} /></group>
          <mesh position={[0, 0.196, 0]}>
            <cylinderGeometry args={[0.019, 0.025, 0.18, 8]} />
            <meshStandardMaterial color={recipe.liquid} />
          </mesh>
          {!recipe.iced && <group position={[0.09, 0.11, 0.27]} scale={1.65}><Steam /></group>}
        </group>
      ))}
    </group>
  );
}

export function PastryCupboard() {
  const { players } = useWorld();
  const counter = usePreparingServings(pastries);
  const direct = Object.values(players).flatMap(guest => {
    const { order } = guest;
    if (order?.source !== "bar-counter" || !order.direct || order.phase !== "preparing") return [];
    const recipe = pastries.find(pastry => pastry.name === order.item);
    return recipe ? [{ id: "direct:" + guest.id + ":" + order.id, recipe, guest }] : [];
  });
  const preparing = [...direct, ...counter];
  // Keep the starting slot and time together for the life of the flight.
  // Only its destination may change when another ticket leaves the tray.
  const clock = useThree(state => state.clock);
  const [starts, setStarts] = useState<Map<string, { slot: number; time: number }>>(() => new Map());
  if (starts.size !== preparing.length || preparing.some(ticket => !starts.has(ticket.id))) {
    const next = new Map(starts);
    for (const id of starts.keys()) {
      if (!preparing.some(ticket => ticket.id === id)) next.delete(id);
    }
    const occupied = new Set(Array.from(next.values(), start => start.slot));
    let reserve = shelves.length;
    for (const ticket of preparing) {
      if (next.has(ticket.id)) continue;
      let slot = shelves.findIndex(({ recipe }, i) => recipe === ticket.recipe && !occupied.has(i));
      if (slot < 0) {
        while (occupied.has(reserve)) reserve++;
        slot = reserve++;
      }
      occupied.add(slot);
      next.set(ticket.id, { slot, time: clock.elapsedTime });
    }
    setStarts(next);
  }
  let taken = 0;
  for (const { slot } of starts.values()) {
    if (slot < shelves.length) taken |= 1 << slot;
  }
  const display = useCallback((m: Model) => {
    shelves.forEach(({ recipe, x, y, yaw, scale }, i) => {
      if (taken & (1 << i)) return;
      m.group([x, y, 0.11], yaw, () => {
        m.add("drum", cream, [0, 0.02, 0], [0.315, 0.04, 0.315]);
        m.add("ring", brass, [0, 0.041, 0], [0.285, 0.285, 0.035], [Math.PI / 2, 0, 0]);
        m.group([0, 0.04 + recipe.height, 0], 0, () => recipe.build(m, recipe.portions));
      }, scale);
    });
  }, [taken]);
  const door = useRef<Group>(null);
  // The rear shutter rolls up into the trim, leaving the staff aisle clear.
  useFrame((_, delta) => {
    if (!door.current) return;
    const target = taken ? 0 : 1;
    const height = MathUtils.damp(door.current.scale.y, target, 14, delta);
    door.current.scale.y = Math.abs(height - target) < 0.001 ? target : height;
  });

  return (
    <group>
      <Scenery build={pastryCase} />
      <Scenery build={display} />
      {preparing.map(ticket => {
        const start = starts.get(ticket.id);
        return start && <PastryPickup key={ticket.id} {...ticket} {...start} />;
      })}
      <group name="cupboard-glass" position={[0, 1.045, 0.46]}>
        <mesh position={[0, -0.49, 0]}>
          <planeGeometry args={[2.202, 0.975]} />
          <meshBasicMaterial transparent opacity={0.105} depthWrite={false} color="#fffadb" />
        </mesh>
        {[-0.925, -0.855, 0.734].map((x) => (
          <mesh key={x} position={[x, -0.49, 0.004]} rotation={[0, 0, -0.31]}>
            <planeGeometry args={[x < -0.9 ? 0.029 : 0.067, 0.945]} />
            <meshBasicMaterial transparent opacity={0.23} depthWrite={false} color="#fffadb" />
          </mesh>
        ))}
      </group>
      <group ref={door} name="cupboard-door" position={[0, 1.01, -0.46]}>
        <mesh position={[0, -0.45, 0]}>
          <boxGeometry args={[2.21, 0.9, 0.035]} />
          <meshStandardMaterial color={steel} />
        </mesh>
        <mesh position={[0, -0.88, 0]}>
          <boxGeometry args={[2.23, 0.052, 0.044]} />
          <meshStandardMaterial color={brass} />
        </mesh>
        <mesh position={[0, -0.83, -0.07]}>
          <boxGeometry args={[0.42, 0.09, 0.12]} />
          <meshStandardMaterial color={walnut} />
        </mesh>
      </group>
    </group>
  );
}
