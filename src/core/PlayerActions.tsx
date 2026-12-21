"use client";

import { useEffect, useRef, type PointerEvent, type RefObject } from "react";
import { sharedCounter } from "../../party/servings";
import { useWorldContext } from "./WorldProvider";

const STICK_DEAD_ZONE = 8;
const STICK_MAX_TRAVEL = 36;
const STICK_KNOB_TRAVEL = 30;

export function WalkStick() {
  const { walkInput, autoWalk, cancelTransition } = useWorldContext();
  const anchor = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLSpanElement>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const reset = () => {
      origin.current = null;
      walkInput.current = { x: 0, z: 0 };
      if (knob.current) knob.current.style.transform = "";
      if (ring.current) {
        ring.current.style.transform = "";
        delete ring.current.dataset.active;
      }
    };
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("blur", reset);
      reset();
    };
  }, [walkInput]);

  function drag(e: PointerEvent<HTMLDivElement>) {
    const zone = e.currentTarget;
    if (!zone.hasPointerCapture(e.pointerId) || !knob.current || !origin.current) return;
    const dx = e.clientX - origin.current.x;
    const dz = e.clientY - origin.current.y;
    const length = Math.hypot(dx, dz);
    const magnitude = length <= STICK_DEAD_ZONE
      ? 0
      : Math.min(1, (length - STICK_DEAD_ZONE) / (STICK_MAX_TRAVEL - STICK_DEAD_ZONE));
    const x = magnitude ? (dx / length) * magnitude : 0;
    const z = magnitude ? (dz / length) * magnitude : 0;
    if (magnitude) {
      cancelTransition(true);
      autoWalk.current = null;
    }
    walkInput.current = { x, z };
    knob.current.style.transform = magnitude
      ? `translate(${x * STICK_KNOB_TRAVEL}px, ${z * STICK_KNOB_TRAVEL}px)`
      : "";
  }

  return (
    <div
      ref={anchor}
      className="pointer-events-none relative col-start-1 row-start-1 row-end-3 mb-3.5 ml-4 size-[104px] select-none sm:row-end-2 sm:mb-3 sm:hidden sm:self-end sm:pointer-coarse:block"
    >
      <div
        data-walk-zone
        className="pointer-events-auto absolute -top-10 -bottom-3 -left-4 touch-none max-sm:-right-12 sm:-right-3"
        onPointerDown={(e) => {
          if (!e.isPrimary || !anchor.current || !ring.current) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const box = anchor.current.getBoundingClientRect();
          const offsetX = e.clientX - (box.left + box.width / 2);
          const offsetY = e.clientY - (box.top + box.height / 2);
          origin.current = { x: e.clientX, y: e.clientY };
          ring.current.style.transform = `translate(${offsetX}px, ${offsetY}px)`;
          ring.current.dataset.active = "true";
          drag(e);
        }}
        onPointerMove={drag}
        onLostPointerCapture={() => {
          origin.current = null;
          walkInput.current = { x: 0, z: 0 };
          if (knob.current) knob.current.style.transform = "";
          if (ring.current) {
            ring.current.style.transform = "";
            delete ring.current.dataset.active;
          }
        }}
      />
      <div
        ref={ring}
        aria-label="Drag to walk"
        role="group"
        className="pointer-events-none grid size-[104px] place-items-center rounded-full border border-[#fff3db]/50 bg-[#39201a]/40 shadow-md transition-colors data-[active=true]:border-[#fff3db]/80 data-[active=true]:bg-[#39201a]/55"
      >
        <span ref={knob} className="grid size-11 place-items-center rounded-full bg-[#fff3d9]/90 shadow-sm">
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#594237" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="m9 5 3-3 3 3m0 14-3 3-3-3M5 9l-3 3 3 3m14 0 3-3-3-3" />
          </svg>
        </span>
      </div>
    </div>
  );
}

function Key({ children }: { children: string }) {
  return (
    <kbd aria-hidden="true" className="hidden h-5 min-w-5 place-items-center rounded-md border border-current/35 px-1 text-xs font-medium sm:grid pointer-coarse:hidden">
      {children}
    </kbd>
  );
}

const actionStyle = "pointer-events-auto flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full border border-[#ffe3b2]/70 bg-[#294d40]/95 px-3 text-[13px] font-semibold text-[#fff5df] shadow-lg backdrop-blur transition hover:bg-[#39644c] active:scale-95 disabled:cursor-default disabled:bg-[#48583d] max-[360px]:gap-1.5 max-[360px]:px-2.5";

const activityLabels = {
  laptop: "Open Laptop",
  phone: "Scroll Phone",
  book: "Read Book",
  journal: "Write in Journal",
};

export function PlayerActions({ chatField }: { chatField: RefObject<HTMLInputElement | null> }) {
  const {
    selfPlayer, toggleActivity, workspaceFull, primary, targets, interact, stand, autoWalk, nearestInteractable, activeInteractableSlug,
    activePortalPrompt, setActivePortalPrompt, setActiveInteractableSlug,
    heldConsumable: item, taste, tasting, canCollect, collectOrder, disabledSlugs,
    canServeClosedBar, players, emitNamespaceEvent,
  } = useWorldContext();
  const lighter = targets.find((target) => target.kind === "lighter" && target.action?.kind === "return");
  const { seatId, heldItem } = selfPlayer;
  const canUseActivity = !!seatId && !heldItem && !lighter;
  const blocked = workspaceFull && !selfPlayer.activity;
  const closedBar = disabledSlugs.has(sharedCounter);
  const pickup = closedBar && canCollect && selfPlayer.order?.source === sharedCounter;
  // Offer one accepted ticket at a time without mounting the disabled menu.
  const guest = canServeClosedBar ? Object.values(players).find(({ order }) =>
    order?.source === sharedCounter && order.phase === "queued" && !order.direct
  ) : undefined;
  const ticket = guest?.order;
  const remaining = item ? selfPlayer.portionsLeft ?? item.portions : 0;
  const sip = item?.kind === "drink";
  const portion = sip ? "sip" : "bite";

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        autoWalk.current = null;
        setActiveInteractableSlug(null);
        setActivePortalPrompt(null);
        if (e.target instanceof HTMLElement) e.target.blur();
        return;
      }
      if (activeInteractableSlug || activePortalPrompt) return;
      if (e.target instanceof HTMLElement && e.target.closest('input:not([type="range"]), textarea, select, [contenteditable]')) return;
      const key = e.key.toLowerCase();
      if ((key === "enter" || key === " " || key === "r") && document.querySelector('button[aria-expanded="true"], [role="dialog"]')) return;
      if (key === "enter") {
        if (
          e.defaultPrevented ||
          e.isComposing ||
          e.shiftKey ||
          (e.target instanceof HTMLElement &&
            e.target.closest('button, a[href], summary, input, [role="button"], [role="link"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"]'))
        ) return;
        e.preventDefault();
        chatField.current?.focus();
        return;
      }
      if ((key === "e" && primary) || key === "q") {
        // Projected prompts can leave a narrow viewport while still active.
        const action = document.querySelector<HTMLButtonElement>(`button[data-target][aria-keyshortcuts="${key.toUpperCase()}"]`);
        if (!action || !action.getClientRects().length ||
          getComputedStyle(action).visibility !== "visible") return;
        const isPrimary = action.dataset.target === primary?.id;
        if (isPrimary !== (key === "e")) return;
        action.click();
      } else if (key === "r" && canUseActivity && !blocked) {
        toggleActivity();
      } else if (key === " " && seatId) {
        // Space activates the focused button, including Sip and Stand up.
        if (e.target instanceof HTMLElement && e.target.closest("button, input")) return;
        stand();
      } else if (key === "b" && nearestInteractable) setActiveInteractableSlug(nearestInteractable.slug);
      else if (key === "f" && item) taste(item);
      else if (key === "f" && canCollect) collectOrder();
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [
    activeInteractableSlug, activePortalPrompt, canCollect, chatField, collectOrder, item, nearestInteractable,
    primary, seatId, canUseActivity, blocked, toggleActivity, autoWalk, setActiveInteractableSlug, setActivePortalPrompt, taste, stand,
  ]);

  if (activeInteractableSlug || activePortalPrompt) return null;
  if (!seatId && !item && !lighter && !pickup && !ticket) return null;
  return (
    <div className="col-start-2 row-start-1 flex min-w-0 flex-wrap items-center justify-end gap-1.5 self-center sm:justify-center sm:pointer-coarse:col-start-3 sm:pointer-coarse:justify-end sm:pointer-coarse:self-end">
      {seatId && (
        <button type="button" className={actionStyle} onClick={stand} aria-keyshortcuts="Space">
          <Key>Space</Key> Stand up
        </button>
      )}
      {canUseActivity && (
        <button type="button" className={actionStyle} onClick={toggleActivity} disabled={blocked} aria-keyshortcuts="R">
          <Key>R</Key>
          {blocked ? "Clear a side spot" : selfPlayer.activity ? "Put Away" : activityLabels[selfPlayer.preferredActivity ?? "laptop"]}
        </button>
      )}
      {lighter && (
        <button type="button" className={actionStyle} onClick={() => interact(lighter)}>
          Put down lighter
        </button>
      )}
      {guest && ticket && (
        <button
          type="button"
          className={actionStyle}
          onClick={() => emitNamespaceEvent(sharedCounter, "order_served", {
            guestId: guest.id, orderId: ticket.id, item: ticket.item,
          })}
        >
          Serve {ticket.item} for {guest.name}
        </button>
      )}
      {pickup && (
        <button type="button" className={actionStyle} onClick={collectOrder} aria-keyshortcuts="F">
          <Key>F</Key> Pick up {selfPlayer.order?.item}
        </button>
      )}
      {item && (
        <button
          type="button"
          className={actionStyle}
          aria-label={`${sip ? "Sip" : "Eat"} ${item.name}, ${remaining} ${portion}${remaining === 1 ? "" : "s"} left`}
          aria-keyshortcuts="F"
          onClick={() => taste(item)}
          disabled={tasting}
        >
          <Key>F</Key>
          {sip ? "Sip" : "Eat"}
          <span className="flex gap-1">
            {Array.from({ length: item.portions }, (_, i) => (
              <span key={i} className={`size-1.5 rounded-full transition-colors duration-500 ${i < remaining ? "bg-[#ffd18a]" : "bg-white/25"}`} />
            ))}
          </span>
        </button>
      )}
    </div>
  );
}
