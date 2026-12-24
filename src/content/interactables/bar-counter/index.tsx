"use client";

import { useEffect, useState } from "react";
import {
  defineInteractable,
  MenuSheet,
  MenuTabs,
  MenuRule,
  useCounterSpace,
  useEmitRoomEvent,
  usePersistentState,
  useRoomEvent,
  useRoomLiveState,
  useWorld,
  type InteractableOverlayProps,
  type Order,
  type PlayerState,
} from "@sdk";
import { CoffeeBar, EspressoMachine, PastryCupboard } from "./CoffeeBar";
import { cupboard, machineAngle, machinePosition, obstacles, pickup, position, seats, workstation } from "./layout";
import { MenuIllustration } from "./MenuIllustration";
import { DrinkHandoff } from "./DrinkHandoff";
import { prepTime, Serving } from "./Serving";
import { drinks, menu, pastries, type Recipe } from "./Treats";

const NAMESPACE = "bar-counter";

interface BaristaClaim {
  playerId: string;
  playerName: string;
}

function useBarista() {
  const { players, selfId, selfPlayer, updateProfile } = useWorld();
  const [claim, setClaim] = useRoomLiveState<BaristaClaim | null>(NAMESPACE, "bartender", null);
  // The room server owns the claim. A holder who left or stepped away
  // leaves the counter free for others, but keeps their own shift.
  const holder = claim && Object.hasOwn(players, claim.playerId) ? players[claim.playerId] : undefined;
  const barista = holder && (!holder.away || holder.id === selfId) ? holder : undefined;
  const onDuty = barista?.id === selfId;
  function toggle() {
    if (barista && !onDuty) return;
    setClaim(onDuty ? null : { playerId: selfId, playerName: selfPlayer.name });
    // Shown right away. The server sets the role once the claim lands.
    updateProfile({ role: onDuty ? null : "bartender" });
  }
  return { barista, onDuty, toggle };
}

function ticketFor(player: PlayerState) {
  const order = player.order;
  if (order?.source !== NAMESPACE) return;
  const recipe = menu.find((item) => item.name === order.item);
  if (recipe) return { guest: player, order, recipe };
}

function ticketsFor(guests: PlayerState[]) {
  return guests.map(ticketFor).filter((ticket) => ticket !== undefined);
}

function atWorkstation({ position: [x, , z] }: PlayerState) {
  return x > position[0] - 3 && z < position[2] - 0.75;
}

const pendingSelfServed = new Map<string, { item: string; direct: boolean }>();

function BarCounterMesh() {
  const { selfPlayer, selfId, updateProfile, connected } = useWorld();
  const { barista, onDuty, toggle } = useBarista();
  const stats = usePersistentState(NAMESPACE, "stats", { totalServed: 0 });
  const recipe = ticketFor(selfPlayer)?.recipe;
  const baristaId = barista?.id;
  const order = selfPlayer.order;

  useEffect(() => {
    if (!connected || pendingSelfServed.size === 0) return;
    if (order && (order.phase === "preparing" || order.phase === "ready") && pendingSelfServed.has(order.id)) {
      pendingSelfServed.delete(order.id);
      void stats.save(({ totalServed }) => ({ totalServed: totalServed + 1 }));
    }
  }, [connected, order, stats]);

  useEffect(() => {
    if (!onDuty && selfPlayer.role === "bartender") updateProfile({ role: null });
    if (onDuty && !atWorkstation(selfPlayer)) toggle();
  }, [onDuty, selfPlayer, toggle, updateProfile]);

  // Only the current barista can start a queued ticket.
  useRoomEvent<{ guestId: string; orderId: string }>(NAMESPACE, "order_served", (ticket, meta) => {
    // The room only echoes accepted tickets, even if a spot filled after the tap.
    if (meta.senderId === selfId) {
      void stats.save(({ totalServed }) => ({ totalServed: totalServed + 1 }));
    }
    if (meta.senderId !== barista?.id || ticket?.guestId !== selfId) return;
    if (order?.phase === "queued" && ticket.orderId === order.id) {
      updateProfile({ order: { ...order, phase: "preparing" } });
    }
  });

  useEffect(() => {
    if (order?.phase === "queued" && recipe && (!baristaId || (onDuty && recipe.kind === "food"))) {
      updateProfile({ order: { ...order, phase: "preparing" } });
    }
  }, [order, recipe, baristaId, onDuty, updateProfile]);

  // A change of shift must not restart a pour that is already underway.
  useEffect(() => {
    // Online direct orders arrive in the room's player update. Only offline
    // guests need to equip the serving on the local animation timer.
    if (order?.phase !== "preparing" || !recipe || (order.direct && connected)) return;
    let timer: number | undefined;
    let raf: number | undefined;
    const start = () => {
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        updateProfile(order.direct
          ? { order: null, heldItem: recipe.name }
          : { order: { ...order, phase: "ready" } });
      }, prepTime(recipe));
    };
    const onVisibility = () => { if (document.hidden) start(); };
    // Wait for one painted frame in foreground tabs so the opening animation
    // starts before the prep timer ticks, without stalling background tabs.
    if (document.hidden) {
      start();
    } else {
      document.addEventListener("visibilitychange", onVisibility);
      raf = window.requestAnimationFrame(start);
    }
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (raf !== undefined) window.cancelAnimationFrame(raf);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [connected, order, recipe, updateProfile]);

  return <CoffeeBar />;
}

function BarCounterOverlay({ section, stationId, onClose, setWorking, visitStation }: InteractableOverlayProps) {
  const { selfId, selfPlayer, players, updateProfile, canCollect, collectOrder, connected, serverNow } = useWorld();
  const { barista, onDuty, toggle } = useBarista();
  const station = section === "machine" ? "Espresso machine" : section === "cupboard" ? "Pastry cupboard" : null;
  const [showFood, setShowFood] = useState(section === "cupboard");
  const emit = useEmitRoomEvent(NAMESPACE);
  const stats = usePersistentState(NAMESPACE, "stats", { totalServed: 0 });
  const { order, heldItem } = selfPlayer;
  const tickets = ticketsFor(Object.values(players));
  const machine = stationId === "espresso-machine";
  const queue = tickets.filter(({ order, recipe }) =>
    order.phase === "queued" && (!station || (machine && recipe.kind === "drink")));
  const takingOrders = onDuty && queue.length > 0;
  const brewing = tickets.some(({ order }) => order.phase === "preparing" && order.handoff?.baristaId === selfId);
  const counterSpace = useCounterSpace();
  const busy = brewing || !!heldItem || !!order?.direct || !counterSpace;
  const useMachine = (
    <button className="menu-action shrink-0" type="button" onClick={() => visitStation?.("espresso-machine")}>
      Use espresso machine
    </button>
  );

  function countServing() {
    void stats.save(({ totalServed }) => ({ totalServed: totalServed + 1 }));
  }

  function placeOrder(item: Recipe) {
    if (order || heldItem) return;
    const staffDrink = onDuty && item.kind === "drink";
    if (staffDrink && (!machine || busy)) return;
    const direct = !!station && !staffDrink;
    const queued = !station && barista && !onDuty;
    const id = Date.now().toString(36) + "-" + selfId.slice(0, 8);
    if (!queued) {
      pendingSelfServed.clear();
      if (connected) {
        pendingSelfServed.set(id, { item: item.name, direct });
      } else {
        countServing();
      }
    }
    updateProfile({
      order: {
        id,
        source: NAMESPACE,
        direct,
        stationId,
        handoff: staffDrink ? { baristaId: selfId, startedAt: serverNow() } : undefined,
        item: item.name,
        phase: queued ? "queued" : "preparing",
      },
    });
    onClose();
  }

  function serve(guest: PlayerState, order: Order) {
    if (!onDuty || order.phase !== "queued") return;
    emit("order_served", { guestId: guest.id, orderId: order.id, item: order.item, stationId });
    onClose();
  }

  return (
    <MenuSheet
      title={station ?? "The Hearth & Mug Bar"}
      eyebrow={station ? "Counter service" : "Winter menu"}
      label={station ?? "Winter menu"}
      onClose={onClose}
    >
      <div className="menu-note mb-2 flex justify-between gap-2">
        <span className="menu-aside">{station ? (showFood ? "Choose a pastry" : "Choose a drink") : barista ? barista.name + " on duty" : "Self-service"}</span>
        <span className="shrink-0 font-mono">{stats.value.totalServed} served</span>
      </div>

      {machine && onDuty && !counterSpace && (
        <p className="menu-note">Clear a spot on the counter before brewing.</p>
      )}
      {takingOrders && (
        <div>
          <MenuRule>Order tickets</MenuRule>
          {queue.map((ticket) => (
            <div key={ticket.guest.id} className="menu-row justify-between">
              <div className="min-w-0"><p className="truncate text-xs">{ticket.guest.name}</p><strong>{ticket.order.item}</strong></div>
              {ticket.recipe.kind === "drink" && !machine ? useMachine : (
                <button className="menu-action shrink-0" type="button"
                  disabled={machine && busy} onClick={() => serve(ticket.guest, ticket.order)}>
                  {machine ? "Brew" : "Serve"}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {machine && brewing ? <p className="menu-note">Finishing a drink…</p> : order ? (
        <div className="menu-row justify-between">
          <div>
            <strong>{order.item}</strong>
            <p className="text-xs">
              {order.phase === "queued" ? "With the barista" : order.phase === "ready" ? "Ready at the counter" : "Preparing…"}
            </p>
          </div>
          {canCollect && (
            <button type="button" className="menu-action shrink-0" onClick={() => { collectOrder(); onClose(); }}>Pick up</button>
          )}
          {order.phase === "queued" && (
            <button type="button" className="menu-key shrink-0" onClick={() => updateProfile({ order: null })}>Cancel</button>
          )}
        </div>
      ) : heldItem ? (
        <div className="menu-row justify-between">
          {menu.some((item) => item.name === heldItem) ? (
            <p>Finish your {heldItem} before ordering another treat.</p>
          ) : (
            <>
              {/* Items carried over from the old menu have no sip or bite action. */}
              <strong>{heldItem}</strong>
              <button type="button" className="menu-key shrink-0" onClick={() => updateProfile({ heldItem: null })}>
                Put down
              </button>
            </>
          )}
        </div>
      ) : takingOrders && !machine ? null : (
        <>
          {takingOrders && <MenuRule>For yourself</MenuRule>}
          {!station && (
            <MenuTabs label="Winter menu">
              {["Drinks", "Pastries"].map((label, index) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setShowFood(index === 1)}
                  aria-pressed={showFood === (index === 1)}
                >
                  {label}
                </button>
              ))}
            </MenuTabs>
          )}
          {onDuty && !station && !showFood ? (
            <div className="menu-row justify-between">
              <span>Make a drink</span>
              {useMachine}
            </div>
          ) : <div>
            {(showFood ? pastries : drinks).map((item) => (
              <button
                key={item.name}
                type="button"
                aria-label={item.name}
                disabled={onDuty && machine && busy}
                onClick={() => placeOrder(item)}
                className="menu-row group"
              >
                <MenuIllustration recipe={item} />
                <span className="min-w-0 flex-1">
                  <strong className="block font-serif text-[17px] leading-tight">{item.name}</strong>
                  <span className="menu-note block">{item.note}</span>
                </span>
                <span aria-hidden="true" className="menu-key shrink-0 content-center group-active:translate-y-px">
                  {barista && !onDuty && !station ? "Order" : showFood ? "Grab" : "Brew"}
                </span>
              </button>
            ))}
          </div>}
        </>
      )}

      {!station && (!barista || onDuty) && (
        <div className="mt-2 flex items-center justify-between gap-2 border-t-3 border-double border-[var(--brass)] pt-3">
          <span className="text-xs text-[#73523e]">{onDuty ? (queue.length ? "Taking orders" : "No orders yet") : "Serve other guests"}</span>
          <button
            type="button"
            className="menu-action shrink-0"
            onClick={() => {
              setWorking?.(!onDuty);
              toggle();
              onClose();
            }}
          >
            {onDuty ? "Step down" : "Work the counter"}
          </button>
        </div>
      )}
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: NAMESPACE,
  roomSlug: "tavern",
  title: "Tavern Bar",
  hint: "Order a warm drink at the bar.",
  promptLabel: "Order",
  cue: { anchor: [pickup.x, 2.02, pickup.z], radii: [3.35, 1.12] },
  position,
  workstation,
  pickup,
  obstacles,
  seats,
  consumables: menu,
  stations: [
    {
      id: "espresso-machine", section: "machine", label: "Make drink", Component: EspressoMachine,
      position: machinePosition,
      // Center the guest in the narrow aisle, square to the angled machine.
      approach: [machinePosition[0] + 1.33 * Math.sin(machineAngle), 0, machinePosition[2] + 1.33 * Math.cos(machineAngle)],
      cue: { anchor: [0, 1.59, 0], radii: [1.04, 0.85], height: 0.02 },
      preparation: { kind: "drink", label: "Brewing", viewAngle: 0.68 },
    },
    {
      id: "pastry-cupboard", section: "cupboard", label: "Take pastry", Component: PastryCupboard,
      position: cupboard,
      approach: [cupboard[0], 0, 1.8], staffApproach: [cupboard[0], 0, workstation.z],
      cue: { anchor: [0, 1.65, 0], radii: [1.36, 0.73], height: 0.02 },
      preparation: { kind: "food", label: "Taking", viewAngle: -0.82 },
    },
  ],
  candles: [
    { wick: "pastry-left", position: [0.81, 2.315, -0.057], height: 0.36 },
    { wick: "pastry-right", position: [2.15, 2.315, -0.057], height: 0.36 },
  ],
  serving: {
    tray: [0, -0.7, 0.7].map(x => [pickup.x + x, 1.298, pickup.z]),
    worktop: [-0.95, -0.25, 0.45].map(x => [x, 1.196, -2.51]),
    Component({ name, ready, remaining, handoff }) {
      const recipe = menu.find(item => item.name === name);
      if (recipe && handoff) return <DrinkHandoff recipe={recipe} handoff={handoff} />;
      return recipe ? <Serving recipe={recipe} ready={ready} remaining={remaining} /> : null;
    },
  },
  interactionRadius: 3.55,
  Component: BarCounterMesh,
  Overlay: BarCounterOverlay,
});
