"use client";

import { memo } from "react";
import {
  defineInteractable, MenuAction, MenuRule, MenuSheet, Scenery, useCozySfx, useWorld,
  type InteractableOverlayProps, type Model,
} from "@sdk";
import { useSharedState } from "../town-square-wish-tree/useSharedState";
import { addServing, readServings } from "./counter";

const walnut = "#633826";
const honey = "#cb8b51";
const brass = "#ddaa58";
const berry = "#b13d35";
const cream = "#fff3d7";

function cart(m: Model) {
  m.shadow(0, 0, 3.1, 1.9);
  m.add("box", walnut, [0, 0.62, 0], [1.92, 0.7, 0.86]);
  m.add("box", "#305944", [0, 0.67, 0], [1.96, 0.5, 0.89]);
  m.add("box", honey, [0, 0.98, 0], [2.12, 0.12, 1.02]);
  m.add("box", brass, [0, 0.93, 0], [2.14, 0.03, 1.04]);
  // Enamel cup emblem on the front panel.
  m.add("ring", cream, [0.12, 0.64, 0.46], [0.068, 0.057, 0.14]);
  m.add("cushion", cream, [-0.02, 0.62, 0.47], [0.27, 0.18, 0.04]);
  m.add("box", brass, [-0.02, 0.5, 0.47], [0.37, 0.03, 0.04]);
  for (const x of [-0.08, 0, 0.08]) {
    m.rod(brass, [x - 0.02, 0.75, 0.46], [x, 0.84, 0.46], 0.012);
  }
  for (const side of [-1, 1]) {
    const x = side * 0.71;
    for (const z of [-0.5, 0.5]) {
      m.add("ring", walnut, [x, 0.34, z], [0.31, 0.31, 0.48]);
      m.add("drum", brass, [x, 0.34, z], [0.085, 0.18, 0.085], [Math.PI / 2, 0, 0]);
      for (let i = 0; i < 4; i++) {
        m.add("box", honey, [x, 0.34, z], [0.045, 0.6, 0.055], [0, 0, i * Math.PI / 4]);
      }
    }
    m.rod(walnut, [side * 0.92, 1, -0.26], [side * 0.92, 2.22, -0.26], 0.055);
    m.add("ball", brass, [side * 0.92, 2.32, -0.26], [0.08, 0.1, 0.08]);
  }

  // Striped canvas, scalloped valance and a row of warm bulbs.
  for (let i = -4; i <= 4; i++) {
    const x = i * 0.26;
    const stripe = i % 2 ? cream : berry;
    m.add("box", stripe, [x, 2.15, 0], [0.26, 0.086, 1.35], [0.22, 0, 0]);
    m.add("box", stripe, [x, 1.95, 0.64], [0.26, 0.14, 0.065]);
    m.add("ball", stripe, [x, 1.89, 0.64], [0.13, 0.1, 0.033]);
    m.lamp([x, 1.78, 0.6], 0.04, 0.42);
  }

  // Copper urn with tap, two cups of cocoa, and a hot roasting pan.
  m.add("drum", "#b96638", [-0.55, 1.33, -0.13], [0.24, 0.54, 0.24]);
  for (const y of [1.09, 1.55]) m.add("drum", brass, [-0.55, y, -0.13], [0.25, 0.06, 0.25]);
  m.add("ball", walnut, [-0.55, 1.61, -0.13], [0.26, 0.08, 0.26]);
  m.rod(brass, [-0.55, 1.35, 0.1], [-0.55, 1.35, 0.24], 0.035);
  m.rod(brass, [-0.55, 1.35, 0.24], [-0.55, 1.29, 0.24], 0.035);
  for (const x of [-0.55, -0.17]) {
    m.add("mug", x === -0.55 ? cream : berry, [x, 1.15, 0.28], [0.61, 0.61, 0.61]);
    m.add("drum", "#48251a", [x, 1.23, 0.28], [0.103, 0.01, 0.103]);
    m.add("ring", cream, [x + 0.12, 1.16, 0.28], [0.057, 0.062, 0.13]);
    m.add("box", cream, [x - 0.04, 1.24, 0.3], [0.05, 0.05, 0.05]);
    m.add("steam", cream, [x, 1.24, 0.28], [0.14, 0.26, 1]);
  }
  m.add("pot", "#3a3030", [0.51, 1.12, 0.04], [0.34, 0.16, 0.34]);
  for (let i = 0; i < 12; i++) {
    const r = Math.sqrt(i) * 0.075;
    const x = 0.51 + Math.cos(i * 2.4) * r;
    const z = 0.04 + Math.sin(i * 2.4) * r;
    m.add("ball", "#a34b23", [x, 1.27 - r * 0.25, z], [0.087, 0.076, 0.08]);
    m.add("box", "#ffd892", [x, 1.342 - r * 0.25, z], [0.08, 0.012, 0.018], [0, i, 0]);
  }
  m.add("steam", cream, [0.51, 1.31, 0.04], [0.24, 0.3, 1]);
}

const Cocoa = memo(function Cocoa({ remaining }: { remaining: number }) {
  return <Scenery build={m => {
    m.add("mug", cream, [0, 0, 0], [1, 1, 1]);
    m.add("ring", cream, [0.19, 0, 0], [0.09, 0.09, 0.17]);
    if (!remaining) return;
    const level = 0.13 - (3 - remaining) * 0.074;
    m.add("drum", "#48251a", [0, level, 0], [0.17, 0.01, 0.17]);
    m.add("cushion", cream, [-0.06, level + 0.02, 0], [0.09, 0.08, 0.09]);
  }} />;
});

const Chestnuts = memo(function Chestnuts({ remaining }: { remaining: number }) {
  return <Scenery build={m => {
    m.add("pot", cream, [0, -0.05, 0], [0.19, 0.25, 0.19]);
    m.add("drum", berry, [0, 0.04, 0], [0.187, 0.035, 0.187]);
    for (let i = 0; i < remaining; i++) {
      const x = Math.cos(i * 2.1) * 0.09;
      const z = Math.sin(i * 2.1) * 0.09;
      m.add("ball", "#a34b23", [x, 0.1, z], [0.082, 0.075, 0.082]);
      m.add("box", "#ffd892", [x, 0.17, z], [0.07, 0.012, 0.017], [0, i, 0]);
    }
  }} />;
});

const specials = [
  { id: "cocoa", name: "Winter cocoa", note: "Dark chocolate & a snowy marshmallow", action: "Pour cocoa",
    kind: "drink", portions: 3, Component: Cocoa },
  { id: "chestnuts", name: "Roasted chestnuts", note: "Fresh from the iron pan", action: "Grab chestnuts",
    kind: "food", portions: 3, Component: Chestnuts },
] as const;

function CartMenu({ slug, onClose }: InteractableOverlayProps) {
  const cart = useSharedState(slug, "servings", { cocoa: 0, chestnuts: 0 });
  const { playSoftChime, playWoodTap } = useCozySfx();
  const { selfPlayer: { order, heldItem }, updateProfile } = useWorld();
  const counts = readServings(cart.value);
  const busy = cart.busy || !!order || !!heldItem;

  function serve(item: typeof specials[number]) {
    if (busy) return;
    // Self-serve immediately, even if the guest leaves before the tally syncs.
    updateProfile({ heldItem: item.name });
    if (item.id === "cocoa") playSoftChime();
    else playWoodTap();
    void cart.save(current => addServing(current, item.id));
  }

  return (
    <MenuSheet eyebrow="Snowy Town Square" title="Cocoa & Chestnuts" onClose={onClose}>
      <MenuRule>From the cart</MenuRule>
      {specials.map(item => (
        <div key={item.id} className="menu-row">
          <div className="min-w-0 flex-1">
            <strong className="text-base">{item.name}</strong>
            <p className="menu-note">{item.note}</p>
          </div>
          <MenuAction disabled={busy} onClick={() => serve(item)}>{item.action}</MenuAction>
        </div>
      ))}
      <MenuRule>Served in the square</MenuRule>
      <div className="menu-row flex-wrap justify-between">
        <p aria-live="polite" className="font-mono text-sm">
          {cart.loading ? "Counting…" : `Cocoa: ${counts.cocoa} · Chestnuts: ${counts.chestnuts}`}
        </p>
        <button className="menu-key" disabled={cart.busy} onClick={cart.refresh}>Refresh</button>
      </div>
      {cart.error ? (
        <p role="alert">Couldn’t sync the totals. Refresh to check the count.</p>
      ) : (
        <p role="status" className="menu-aside mt-2">
          {order ? "Finish your order first." : heldItem && (specials.some(item => item.name === heldItem)
            ? "Close the menu to enjoy your treat." : "Free your paws first.")}
        </p>
      )}
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: "cocoa-cart",
  roomSlug: "town-square",
  title: "Hot Cocoa & Chestnut Cart",
  promptLabel: "Visit cocoa cart",
  hint: "Pour a winter cocoa or pick up roasted chestnuts.",
  position: [-5.65, 0, 1.55],
  colliders: [{ x: 0, z: 0, width: 2.14, depth: 1.16 }],
  interactionRadius: 2.25,
  consumables: specials,
  cue: { anchor: [0, 2.64, 0], radii: [1.48, 0.93] },
  Component: () => <Scenery build={cart} />,
  Overlay: CartMenu,
});
