"use client";

import { useEffect, useState } from "react";
import { Html } from "@react-three/drei";
import {
  defineInteractable,
  useEmitRoomEvent,
  usePersistentState,
  useRoomEvent,
  useRoomLiveState,
  useWorld,
  type InteractableComponentProps,
  type InteractableOverlayProps,
  type Order,
  type PlayerState,
} from "@sdk";
import { CoffeeBar } from "./CoffeeBar";
import { obstacles, pickup, position, seats, workstation } from "./layout";
import { MenuIllustration } from "./MenuIllustration";
import { Serving, prepTime } from "./Serving";
import { drinks, menu, pastries, type Recipe } from "./Treats";

const NAMESPACE = "bar-counter";
const traySlots = [pickup.x, pickup.x - 0.7, pickup.x + 0.7];

interface BaristaClaim {
  playerId: string;
  playerName: string;
}

function useBarista() {
  const { players, selfId, selfPlayer, updateProfile } = useWorld();
  const [claim, setClaim] = useRoomLiveState<BaristaClaim | null>(NAMESPACE, "bartender", null);
  const barista = claim && players[claim.playerId];
  const onDuty = barista?.id === selfId;
  function toggle() {
    if (barista && !onDuty) return;
    setClaim(onDuty ? null : { playerId: selfId, playerName: selfPlayer.name });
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

function BarCounterMesh({ isNear, isOpen, openOverlay, openSection }: InteractableComponentProps) {
  const { selfPlayer, selfId, players, updateProfile, canCollect, collectOrder } = useWorld();
  const { barista, onDuty, toggle } = useBarista();
  const recipe = ticketFor(selfPlayer)?.recipe;
  const baristaId = barista?.id;
  const order = selfPlayer.order;

  useEffect(() => {
    if (!onDuty && selfPlayer.role === "bartender") updateProfile({ role: null });
    if (onDuty && !atWorkstation(selfPlayer)) toggle();
  }, [onDuty, selfPlayer, toggle, updateProfile]);

  // Each order follows its guest. Concurrent orders cannot overwrite a shared
  // queue, and leaving the room frees both a ticket and its place on the tray.
  useRoomEvent<{ guestId: string; orderId: string }>(NAMESPACE, "order_served", (ticket, meta) => {
    if (meta.senderId !== barista?.id || ticket?.guestId !== selfId) return;
    if (order?.phase === "queued" && ticket.orderId === order.id) {
      updateProfile({ order: { ...order, phase: "preparing" } });
    }
  });

  useEffect(() => {
    if (order?.phase === "queued" && recipe && (!baristaId || onDuty)) {
      updateProfile({ order: { ...order, phase: "preparing" } });
    }
  }, [order, recipe, baristaId, onDuty, updateProfile]);

  // A change of shift must not restart a pour that is already underway.
  useEffect(() => {
    if (order?.phase !== "preparing" || !recipe) return;
    const timer = window.setTimeout(() => {
      updateProfile({ order: { ...order, phase: "ready" } });
    }, prepTime(recipe));
    return () => window.clearTimeout(timer);
  }, [order, recipe, updateProfile]);

  const tickets = ticketsFor(Object.values(players));
  const waiting = tickets.filter(({ order }) => order.phase === "queued").length;
  const tray = tickets
    .filter(({ order }) => order.phase !== "queued")
    .sort((a, b) => Number(b.guest.id === selfId) - Number(a.guest.id === selfId))
    .slice(0, traySlots.length);

  return (
    <group
      onClick={(e) => {
        e.stopPropagation();
        if (openSection && e.point.x > position[0] + 0.35 && e.point.z > position[2] - 0.6) {
          openSection("pastries");
        } else {
          openOverlay();
        }
      }}
    >
      <CoffeeBar />
      {tray.map(({ guest, order, recipe }, i) => (
        <group key={guest.id + order.id} position={[traySlots[i], 1.298, pickup.z]}>
          <Serving
            recipe={recipe}
            ready={order.phase === "ready"}
            onCollect={guest.id === selfId && canCollect ? collectOrder : undefined}
          />
        </group>
      ))}
      {(!isNear || (onDuty && waiting > 0)) && !isOpen && (
        <Html position={[1.48, 2.65, 0.47]} center zIndexRange={[4, 3]}>
          <button
            type="button"
            onClick={openOverlay}
            className="cursor-pointer rounded-lg border border-[#dbaa76] bg-[#345042] px-3 py-1.5 font-serif text-sm font-semibold whitespace-nowrap text-[#fff3da] shadow-md transition hover:bg-[#45674f]"
          >
            {onDuty ? waiting + (waiting === 1 ? " order" : " orders") : "Tavern Bar"}
          </button>
        </Html>
      )}
    </group>
  );
}

const smallButton = "shrink-0 cursor-pointer rounded-full border border-[#b48d61]/50 bg-[#fff9ed] px-3 py-2 text-xs font-semibold text-[#71482d] transition hover:bg-white active:scale-95";
const serveButton = "shrink-0 cursor-pointer rounded-full bg-[#345644] px-3.5 py-2 text-xs font-semibold text-[#fff7e5] transition hover:bg-[#426d54] active:scale-95";

function BarCounterOverlay({ section, onClose, setWorking }: InteractableOverlayProps) {
  const { selfId, selfPlayer, players, updateProfile, canCollect, collectOrder } = useWorld();
  const { barista, onDuty, toggle } = useBarista();
  const [showFood, setShowFood] = useState(section === "pastries");
  const emit = useEmitRoomEvent(NAMESPACE);
  const stats = usePersistentState(NAMESPACE, "stats", { totalServed: 0 });
  const { order, heldItem } = selfPlayer;
  const queue = ticketsFor(Object.values(players)).filter(({ order }) => order.phase === "queued");
  const takingOrders = onDuty && queue.length > 0;

  function countServing() {
    void stats.save({ totalServed: stats.value.totalServed + 1 });
  }

  function placeOrder(item: Recipe) {
    if (order || heldItem) return;
    const queued = barista && !onDuty;
    updateProfile({
      order: {
        id: Date.now().toString(36) + "-" + selfId.slice(0, 8),
        source: NAMESPACE,
        item: item.name,
        phase: queued ? "queued" : "preparing",
      },
    });
    if (!queued) countServing();
    onClose();
  }

  function serve(guest: PlayerState, order: Order) {
    if (!onDuty || order.phase !== "queued") return;
    emit("order_served", { guestId: guest.id, orderId: order.id, item: order.item });
    countServing();
    onClose();
  }

  return (
    <div role="dialog" aria-label="Winter menu" className="bg-[#fff7e8] p-3 text-[#513323] sm:pointer-fine:p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-serif text-xl font-bold tracking-tight text-[#305340] sm:pointer-fine:text-2xl">
            The Hearth &amp; Mug Bar
          </h2>
          <p className="text-xs text-[#845936] wrap-anywhere">
            {barista ? barista.name + " on duty" : "Self-service"} · {stats.value.totalServed} served
          </p>
        </div>
        <button aria-label="Close" type="button" onClick={onClose} className="grid size-10 cursor-pointer place-items-center rounded-full bg-[#f5e6cc] text-[#76482e] hover:bg-[#edd9b8]">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="m3 3 10 10M3 13 13 3" />
          </svg>
        </button>
      </div>

      {takingOrders && (
        <div className="mt-3 grid gap-2 rounded-2xl bg-[#eee3c7] p-3">
          {queue.map((ticket) => (
            <div key={ticket.guest.id} className="flex items-center justify-between gap-2 text-sm">
              <div className="min-w-0"><p className="truncate text-xs">{ticket.guest.name}</p><strong>{ticket.order.item}</strong></div>
              <button className={serveButton} type="button" onClick={() => serve(ticket.guest, ticket.order)}>Serve</button>
            </div>
          ))}
        </div>
      )}

      {order ? (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-[#f5e6cc] p-3 text-sm">
          <div>
            <strong>{order.item}</strong>
            <p className="text-xs">
              {order.phase === "queued" ? "With the barista" : order.phase === "ready" ? "Ready at the counter" : "Preparing…"}
            </p>
          </div>
          {canCollect && (
            <button type="button" className={serveButton} onClick={() => { collectOrder(); onClose(); }}>Pick up</button>
          )}
          {order.phase === "queued" && (
            <button type="button" className={smallButton} onClick={() => updateProfile({ order: null })}>Cancel</button>
          )}
        </div>
      ) : heldItem ? (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-[#f5e6cc] p-3 text-sm">
          {menu.some((item) => item.name === heldItem) ? (
            <p>Finish your {heldItem} before ordering another treat.</p>
          ) : (
            <>
              {/* Items carried over from the old menu have no sip or bite action. */}
              <strong>{heldItem}</strong>
              <button type="button" className={smallButton} onClick={() => updateProfile({ heldItem: null })}>
                Put down
              </button>
            </>
          )}
        </div>
      ) : takingOrders ? null : (
        <>
          <div className="mt-2 grid grid-cols-2 gap-1 rounded-full bg-[#f2e2c7] p-1 sm:pointer-fine:mt-3">
            {["Drinks", "Pastries"].map((label, index) => (
              <button
                key={label}
                type="button"
                onClick={() => setShowFood(index === 1)}
                aria-pressed={showFood === (index === 1)}
                className="cursor-pointer rounded-full py-2 text-sm font-semibold text-[#795239] transition aria-pressed:bg-[#345644] aria-pressed:text-[#fff7e5] aria-pressed:shadow-sm"
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-2 gap-x-1 sm:pointer-fine:grid-cols-1 sm:pointer-fine:divide-y sm:pointer-fine:divide-[#b48d61]/25">
            {(showFood ? pastries : drinks).map((item) => (
              <button
                key={item.name}
                type="button"
                aria-label={item.name}
                onClick={() => placeOrder(item)}
                className="group flex cursor-pointer items-center gap-1 px-1 py-1.5 text-left transition hover:bg-[#f9edd7] active:scale-[0.98] sm:pointer-fine:gap-3 sm:pointer-fine:py-2.5"
              >
                <MenuIllustration recipe={item} />
                <span className="flex-1">
                  <strong className="block font-serif text-sm leading-tight sm:pointer-fine:text-base">{item.name}</strong>
                  <span className="hidden text-xs leading-snug text-[#795a45] sm:pointer-fine:inline">{item.note}</span>
                </span>
                <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#976139" strokeWidth="1.7" strokeLinecap="round" className="hidden shrink-0 transition group-hover:translate-x-0.5 sm:pointer-fine:block">
                  <path d="m5 3 5 5-5 5" />
                </svg>
              </button>
            ))}
          </div>
        </>
      )}

      {(!barista || onDuty) && (
        <div className="mt-2 flex items-center justify-between gap-2 border-t border-[#b48d61]/35 pt-3">
          <span className="text-xs text-[#73523e]">{onDuty ? (queue.length ? "Taking orders" : "No orders yet") : "Serve other guests"}</span>
          <button
            type="button"
            className={smallButton}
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
    </div>
  );
}

export default defineInteractable({
  slug: NAMESPACE,
  roomSlug: "tavern",
  title: "Tavern Bar",
  promptLabel: "Menu",
  position,
  workstation,
  pickup,
  obstacles,
  seats,
  consumables: menu,
  interactionRadius: 3.55,
  Component: BarCounterMesh,
  Overlay: BarCounterOverlay,
});
