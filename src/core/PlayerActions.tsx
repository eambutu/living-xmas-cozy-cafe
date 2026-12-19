"use client";

import { useEffect, useRef, type PointerEvent } from "react";
import { useWorldContext } from "./WorldProvider";

export function WalkStick() {
  const { walkInput } = useWorldContext();
  const knob = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const reset = () => {
      walkInput.current = { x: 0, z: 0 };
      if (knob.current) knob.current.style.transform = "";
    };
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("blur", reset);
      reset();
    };
  }, [walkInput]);

  function drag(e: PointerEvent<HTMLDivElement>) {
    const pad = e.currentTarget;
    if (!pad.hasPointerCapture(e.pointerId) || !knob.current) return;
    const box = pad.getBoundingClientRect();
    const dx = e.clientX - box.left - box.width / 2;
    const dz = e.clientY - box.top - box.height / 2;
    const length = Math.hypot(dx, dz);
    const scale = length > 4 ? 1 / Math.max(length, 23) : 0;
    const x = dx * scale;
    const z = dz * scale;
    walkInput.current = { x, z };
    knob.current.style.transform = `translate(${x * 20}px, ${z * 20}px)`;
  }

  return (
    <div
      aria-label="Drag to walk"
      role="group"
      className="pointer-events-auto col-start-1 row-start-1 row-end-3 grid size-[70px] touch-none place-items-center self-center rounded-full border border-[#fff3db]/55 bg-[#39201a]/45 shadow-md select-none sm:row-end-2 sm:hidden sm:pointer-coarse:grid"
      onPointerDown={(e) => {
        if (!e.isPrimary) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag(e);
      }}
      onPointerMove={drag}
      onLostPointerCapture={() => {
        walkInput.current = { x: 0, z: 0 };
        if (knob.current) knob.current.style.transform = "";
      }}
    >
      <span ref={knob} className="grid size-9 place-items-center rounded-full bg-[#fff3d9]/90 shadow-sm">
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#594237" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="m9 5 3-3 3 3m0 14-3 3-3-3M5 9l-3 3 3 3m14 0 3-3-3-3" />
        </svg>
      </span>
    </div>
  );
}

function Key({ children }: { children: string }) {
  return (
    <kbd className="hidden size-5 place-items-center rounded-md border border-current/35 font-sans text-[11px] font-semibold sm:grid pointer-coarse:hidden">
      {children}
    </kbd>
  );
}

const actionStyle = "pointer-events-auto flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full border border-[#ffe3b2]/70 bg-[#294d40]/95 px-3 text-[13px] font-semibold text-[#fff5df] shadow-lg backdrop-blur transition hover:bg-[#39644c] active:scale-95 disabled:cursor-default disabled:bg-[#48583d] max-[360px]:gap-1.5 max-[360px]:px-2.5";

export function PlayerActions() {
  const {
    selfPlayer, nearestSeat, toggleSeat, nearestInteractable, activeInteractableSlug,
    activePortalPrompt, setActivePortalPrompt, setActiveInteractableSlug,
    consumables, taste, tasting, canCollect, collectOrder,
  } = useWorldContext();
  const { seatId, heldItem, order } = selfPlayer;
  const seatAction = !!(seatId || nearestSeat);
  const item = heldItem ? consumables.get(heldItem) : undefined;
  const remaining = item ? selfPlayer.portionsLeft ?? item.portions : 0;
  const sip = item?.kind === "drink";
  const portion = sip ? "sip" : "bite";

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === "Escape") {
        setActiveInteractableSlug(null);
        setActivePortalPrompt(null);
        if (e.target instanceof HTMLElement) e.target.blur();
        return;
      }
      if (activeInteractableSlug || activePortalPrompt) return;
      if (e.target instanceof HTMLElement && e.target.closest('input:not([type="range"]), textarea, select, [contenteditable]')) return;
      const key = e.key.toLowerCase();
      if (key === "e" && seatAction) toggleSeat();
      else if ((key === "b" || key === "e") && nearestInteractable) setActiveInteractableSlug(nearestInteractable.slug);
      else if (key === "f" && item) taste(item);
      else if (key === "f" && canCollect) collectOrder();
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [
    activeInteractableSlug, activePortalPrompt, canCollect, collectOrder, item, nearestInteractable,
    seatAction, setActiveInteractableSlug, setActivePortalPrompt, taste, toggleSeat,
  ]);

  if (activeInteractableSlug || activePortalPrompt) return null;
  if (!seatAction && !nearestInteractable && !order && !item) {
    return (
      <div className="col-start-2 row-start-1 hidden items-center gap-1.5 rounded-full border border-white/20 bg-[#382318]/75 px-4 py-2.5 text-xs font-medium text-[#fff2d9] shadow-lg backdrop-blur lg:flex lg:pointer-coarse:hidden">
        {["W", "A", "S", "D"].map((key) => (
          <kbd key={key} className="rounded-md border border-white/50 px-1.5 py-0.5 font-sans text-xs font-bold">
            {key}
          </kbd>
        ))}
        <span className="ml-1">or arrows to walk</span>
      </div>
    );
  }
  return (
    <div className="col-start-2 row-start-1 flex min-w-0 items-center justify-end gap-1.5 self-center sm:justify-center">
      {seatAction && (
        <button type="button" className={actionStyle} onClick={toggleSeat} aria-keyshortcuts="E">
          <Key>E</Key> {seatId ? "Stand" : "Sit"}
        </button>
      )}
      {nearestInteractable && !order && (
        <button
          type="button"
          className={actionStyle + " min-w-0"}
          aria-keyshortcuts={seatAction ? "B" : "E"}
          onClick={() => setActiveInteractableSlug(nearestInteractable.slug)}
        >
          <Key>{seatAction ? "B" : "E"}</Key>
          <span className="truncate">{nearestInteractable.promptLabel ?? nearestInteractable.title}</span>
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
      {order && (
        <button
          type="button"
          className={actionStyle + " min-w-0"}
          aria-live="polite"
          aria-keyshortcuts={canCollect ? "F" : undefined}
          onClick={canCollect ? collectOrder : () => setActiveInteractableSlug(order.source)}
        >
          {canCollect && <Key>F</Key>}
          <span className="truncate">
            {canCollect ? "Pick up" : order.phase === "ready" ? "At the counter" :
              order.phase === "queued" ? "Ordered" : consumables.get(order.item)?.kind === "drink" ? "Brewing" : "Plating"}
            {" · "}{order.item}
          </span>
        </button>
      )}
    </div>
  );
}
