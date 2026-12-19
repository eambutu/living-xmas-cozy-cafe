"use client";

import { CoffeeBar } from "./CoffeeBar";
import React, { useCallback } from "react";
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
} from "@sdk";

const NAMESPACE = "bar-counter";

const MENU = [
  { id: "Hot Cocoa", description: "Rich chocolate with toasted marshmallows" },
  { id: "Mulled Wine", description: "Warm spiced cider & cinnamon stick" },
  { id: "Spiced Eggnog", description: "Creamy holiday classic with nutmeg" },
  { id: "Gingerbread", description: "Freshly baked spiced tavern cookie" },
];

interface BarOrder {
  id: string;
  guestId: string;
  guestName: string;
  item: string;
  createdAt: number;
}

interface BartenderClaim {
  playerId: string;
  playerName: string;
}

function BarCounterMesh({ isNear, openOverlay }: InteractableComponentProps) {
  const [bartender] = useRoomLiveState<BartenderClaim | null>(NAMESPACE, "bartender", null);
  const { selfId, updateProfile } = useWorld();

  // Listen for a bartender serving us our ordered drink
  const handleServed = useCallback(
    (payload: { guestId: string; item: string }) => {
      if (payload.guestId === selfId) {
        updateProfile({ heldItem: payload.item });
      }
    },
    [selfId, updateProfile],
  );
  useRoomEvent<{ guestId: string; item: string }>(NAMESPACE, "order_served", handleServed);

  return (
    <group
      onClick={(e) => {
        e.stopPropagation();
        openOverlay();
      }}
    >
      <CoffeeBar />
      <Html position={[1.48, 0.628, 0.65]} center zIndexRange={[4, 3]}>
        <button
          type="button"
          onClick={openOverlay}
          className={`cursor-pointer rounded-lg border px-3 py-1.5 font-serif text-sm font-semibold shadow-md whitespace-nowrap transition ${isNear ? "border-white bg-[#fff3d6] text-[#513526]" : "border-[#dbaa76] bg-[#345042] text-[#fff3da] hover:bg-[#45674f]"}`}
        >
          Tavern Bar
          {bartender && ` · ${bartender.playerName} on duty`}
        </button>
      </Html>
    </group>
  );
}

function BarCounterOverlay({ onClose }: InteractableOverlayProps) {
  const { selfId, selfPlayer, updateProfile } = useWorld();
  const [bartender, setBartender] = useRoomLiveState<BartenderClaim | null>(NAMESPACE, "bartender", null);
  const [orders, setOrders] = useRoomLiveState<BarOrder[]>(NAMESPACE, "orders", []);
  const emit = useEmitRoomEvent(NAMESPACE);

  // Durable lifetime counter backed by Supabase (or in-memory dev fallback)
  const servedStats = usePersistentState<{ totalServed: number }>(NAMESPACE, "stats", { totalServed: 0 });

  const isBartender = bartender?.playerId === selfId;

  const toggleBartender = () => {
    if (isBartender) {
      setBartender(null);
      updateProfile({ role: null });
    } else {
      setBartender({ playerId: selfId, playerName: selfPlayer.name });
      updateProfile({ role: "bartender" });
    }
  };

  const placeOrder = (item: string) => {
    if (!bartender) {
      // Self-serve if no bartender is currently on duty
      updateProfile({ heldItem: item });
      void servedStats.save({ totalServed: servedStats.value.totalServed + 1 });
      return;
    }
    const nextOrder: BarOrder = {
      id: `${Date.now()}-${selfId.slice(0, 5)}`,
      guestId: selfId,
      guestName: selfPlayer.name,
      item,
      createdAt: Date.now(),
    };
    setOrders([...orders.slice(-7), nextOrder]);
  };

  const serveOrder = (order: BarOrder) => {
    setOrders(orders.filter((o) => o.id !== order.id));
    emit("order_served", { guestId: order.guestId, item: order.item });
    void servedStats.save({ totalServed: servedStats.value.totalServed + 1 });
  };

  return (
    <div className="rounded-3xl border border-[#efd4af] bg-[#fff6e4] p-5 text-[#432b21] shadow-2xl backdrop-blur">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-serif text-xl font-bold">The Hearth &amp; Mug Bar</h2>
          <p className="text-xs text-[#755d4d]">
            {servedStats.value.totalServed} warm treats served all-time
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer rounded-lg px-2 py-0.5 text-xs text-[#755d4d] hover:bg-[#ebdcc4]"
        >
          Close
        </button>
      </div>

      {/* Bartender Role Toggle */}
      <div className="mt-3 flex items-center justify-between rounded-xl border border-amber-200/15 bg-[#f3e2c8] px-3 py-2 text-xs">
        <span>
          Bartender:{" "}
          <strong className="text-[#396049]">
            {bartender ? bartender.playerName : "Nobody on duty (self-serve)"}
          </strong>
        </span>
        <button
          type="button"
          onClick={toggleBartender}
          className="cursor-pointer rounded-lg bg-[#fff7ea] px-2.5 py-1 font-medium text-[#794326] hover:bg-[#fffdf7]"
        >
          {isBartender ? "Step Down" : "Work the Counter"}
        </button>
      </div>

      {/* Menu */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        {MENU.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => placeOrder(entry.id)}
            className="cursor-pointer rounded-xl border border-[#dfc79f] bg-[#fffdf6] p-2.5 text-left transition hover:border-[#a67d54] hover:bg-[#f9e6cc]"
          >
            <div className="text-sm font-semibold text-[#395b41]">{entry.id}</div>
            <div className="mt-0.5 text-[11px] text-[#755d4d]">{entry.description}</div>
          </button>
        ))}
      </div>

      {/* Live Order Queue (visible when orders exist) */}
      {orders.length > 0 && (
        <div className="mt-3 border-t border-amber-200/10 pt-3">
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#396049]">
            Active Orders ({orders.length})
          </p>
          <div className="flex flex-col gap-1.5">
            {orders.map((order) => (
              <div
                key={order.id}
                className="flex items-center justify-between rounded-lg bg-[#f3e2c8] px-2.5 py-1.5 text-xs"
              >
                <span>
                  <strong className="text-[#794326]">{order.guestName}</strong> ordered {order.item}
                </span>
                {isBartender && (
                  <button
                    type="button"
                    onClick={() => serveOrder(order)}
                    className="cursor-pointer rounded-md bg-emerald-500 px-2 py-0.5 text-[11px] font-semibold text-stone-950 hover:bg-emerald-400"
                  >
                    Serve
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default defineInteractable({
  slug: "bar-counter",
  roomSlug: "tavern",
  title: "Tavern Bar",
  promptLabel: "Order or work the bar",
  position: [3.94, 0, -3.7],
  interactionRadius: 3.4,
  Component: BarCounterMesh,
  Overlay: BarCounterOverlay,
});
