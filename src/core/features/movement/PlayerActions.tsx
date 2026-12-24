"use client";

import { hudParchment, hudEnamel, hudPillAction } from "../../hudStyles";
import { useCallback, useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { activities, snowballLife, TRICK_MS, type Activity, type SkateTrick } from "../../../../party/protocol";
import { needsWorkspace, sharedCounter } from "../../../../party/servings";
import { MAX_FRAME } from "../../floor";
import { canSkateTrick } from "../../stride";
import { skateTricks } from "../../avatars/emotes";
import { propActionKeys, snowballOwnsInteractKey } from "../../interactions";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useActivities } from "../activities/ActivitiesProvider";
import { useInteractions } from "../interactions/InteractionsProvider";
import { useMovement } from "./MovementProvider";
import { usePresence } from "../presence/PresenceProvider";
import { useServingsStore } from "../servings/ServingsProvider";

const STICK_DEAD_ZONE = 8;
const MAX_STICK_LEGS = 64;
const STICK_MAX_TRAVEL = 36;
const STICK_KNOB_TRAVEL = 30;

export function hudMenuOpen() {
  return !!document.querySelector('button[aria-expanded="true"]:not([data-chat-bubble]), [role="dialog"], [role="menu"], [role="listbox"]');
}

export function WalkStick() {
  const { walkInput, autoWalk, cancelTransition, touchSprint, toggleTouchSprint, clearTouchSprint } = useMovement();
  const anchor = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLSpanElement>(null);
  const sprintButton = useRef<HTMLButtonElement>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const button = sprintButton.current;
    if (!touchSprint || !button) return;
    const sync = () => {
      if (button.getClientRects().length === 0) clearTouchSprint();
    };
    sync();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(sync);
    observer.observe(button);
    return () => observer.disconnect();
  }, [touchSprint, clearTouchSprint]);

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
    const previous = walkInput.current;
    if (magnitude && (previous.x || previous.z)) {
      if (previous.x === x && previous.z === z) return;
      const now = performance.now();
      const movedAt = e.nativeEvent.timeStamp;
      const until = movedAt > 0 && movedAt <= now ? movedAt : now;
      const legs = previous.legs ?? [];
      while (legs.length && legs[0].until <= until - MAX_FRAME * 1000) legs.shift();
      if (until > (legs.at(-1)?.until ?? previous.startedAt ?? 0)) {
        // At high pointer rates merge the closest samples, retaining long holds.
        if (legs.length === MAX_STICK_LEGS) {
          let closest = 1;
          for (let i = 2; i < legs.length; i++) {
            if (legs[i].until - legs[i - 1].until < legs[closest].until - legs[closest - 1].until) {
              closest = i;
            }
          }
          legs[closest - 1].until = legs[closest].until;
          legs.splice(closest, 1);
        }
        legs.push({ x: previous.x, z: previous.z, until });
      }
      walkInput.current = { x, z, startedAt: previous.startedAt, legs };
    } else {
      walkInput.current = { x, z, startedAt: magnitude ? performance.now() : undefined };
    }
    knob.current.style.transform = magnitude
      ? `translate(${x * STICK_KNOB_TRAVEL}px, ${z * STICK_KNOB_TRAVEL}px)`
      : "";
  }

  return (
    <div className="pointer-events-none relative col-start-1 row-start-1 row-end-3 mb-3.5 ml-4 flex items-end gap-1.5 select-none sm:row-end-2 sm:mb-3 sm:hidden sm:self-end sm:pointer-coarse:flex">
      <div ref={anchor} className="relative size-[104px] shrink-0">
        <div
          data-walk-zone
          className="pointer-events-auto absolute -top-10 -right-3 -bottom-3 -left-4 touch-none"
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
      <button
        ref={sprintButton}
        type="button"
        data-sprint-toggle
        aria-label="Sprint"
        aria-pressed={touchSprint}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={toggleTouchSprint}
        className={`${hudEnamel} ${hudPillAction} pointer-events-auto relative z-10 flex min-h-11 min-w-11 shrink-0 touch-manipulation items-center justify-center gap-1.5 px-0 text-[13px] font-semibold shadow-md aria-pressed:bg-[#e5bd79] aria-pressed:text-[#2a1912] sm:px-3`}
      >
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
        </svg>
        <span data-sprint-label className="hidden sm:inline">Sprint</span>
      </button>
    </div>
  );
}

function Key({ children }: { children: string }) {
  return (
    <kbd aria-hidden="true" className="hidden h-5 min-w-5 place-items-center rounded-md border border-current/35 px-1 text-xs font-medium md:grid pointer-coarse:hidden">
      {children}
    </kbd>
  );
}

const actionStyle = `${hudEnamel} ${hudPillAction} pointer-events-auto flex min-h-11 items-center justify-center gap-2 px-3 text-[13px] font-semibold hover:brightness-110 disabled:cursor-default disabled:saturate-50 max-[360px]:gap-1.5 max-[360px]:px-2.5`;

const activityOptions = {
  laptop: {
    label: "Laptop", action: "Open Laptop",
    icon: "M4 16V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10M2 16h20l-1 3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM10 10h4m-2-2v4",
  },
  phone: {
    label: "Phone", action: "Scroll Phone",
    icon: "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM10 5h4m-3 14h2",
  },
  book: {
    label: "Book", action: "Read Book",
    icon: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14M5 9q2-.5 4 .5M5 12q2-.5 4 .5",
  },
  journal: {
    label: "Journal", action: "Write in Journal",
    icon: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12v-7M4 19a2 2 0 0 1 2-2h12M7 3v14m4-4 1-4 7-7 3 3-7 7zM17 4l3 3",
  },
} satisfies Record<Activity, { label: string; action: string; icon: string }>;

function ActivityPicker({ quickActivity, blocked }: { quickActivity: Activity | null; blocked: boolean }) {
  const { selfPlayer } = usePresence();
  const { setActivity, workspaceFull } = useActivities();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = selfPlayer.activity ?? quickActivity;

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const current = panel.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]:enabled');
    (current ?? panel.current?.querySelector<HTMLButtonElement>("button:enabled"))?.focus();
    function dismiss(event: Event) {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close();
    }
    document.addEventListener("keydown", escape, true);
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  return (
    <div role="group" aria-label="Seated activity" className={`${hudEnamel} pointer-events-auto relative flex min-w-0 max-[25rem]:order-first text-[13px] font-semibold`}>
      <button
        type="button"
        aria-keyshortcuts="R"
        disabled={blocked}
        onClick={() => setActivity(quickActivity)}
        className={`${hudPillAction} flex min-h-11 min-w-11 flex-1 items-center justify-center gap-2 rounded-l-full border-r border-[#e5bd79]/70 px-2 leading-tight hover:bg-white/10 disabled:cursor-default disabled:bg-[#48583d] lg:min-w-36`}
      >
        <Key>R</Key>
        {blocked ? "Clear a side spot" : quickActivity ? activityOptions[quickActivity].action : "Put Away"}
      </button>
      <button
        ref={trigger}
        type="button"
        aria-label="Choose seated activity"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
        className={`${hudPillAction} grid min-h-11 w-11 shrink-0 place-items-center rounded-r-full text-[#e5bd79] hover:bg-white/10 aria-expanded:bg-white/15`}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" className={open ? "rotate-180" : ""}>
          <path d="m4 11 5-5 5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div
          ref={panel}
          id={panelId}
          role="region"
          aria-label="Activity choices"
          className={`absolute right-0 bottom-full mb-2 max-h-[calc(100dvh-150px)] w-40 min-w-full overflow-y-auto rounded-2xl ${hudParchment} p-1 shadow-lg`}
          onKeyDown={(event) => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            event.stopPropagation();
            const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
            const index = buttons.indexOf(event.target as HTMLButtonElement);
            buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
          }}
        >
          {activities.map((activity) => {
            const { label, action, icon } = activityOptions[activity];
            const unavailable = workspaceFull && needsWorkspace(activity, selfPlayer.seatId);
            return (
              <button
                key={activity}
                type="button"
                aria-pressed={selected === activity}
                title={unavailable ? "Clear a side spot" : action}
                disabled={unavailable}
                onClick={() => {
                  setActivity(activity);
                  close();
                }}
                className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-xl px-3 enabled:hover:bg-[#f4e4ca] focus-visible:outline-2 focus-visible:outline-[#912f27] focus-visible:-outline-offset-2 disabled:cursor-default disabled:opacity-50 aria-pressed:bg-[#f4dfb6] aria-pressed:text-[#203e35]"
              >
                <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d={icon} />
                </svg>
                {label}
                {selected === activity && <span aria-hidden="true" className="ml-auto">✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Leave room for network jitter between server-side cooldowns.
const TRICK_COOLDOWN_MS = TRICK_MS + 150;

export function SkateActions() {
  const { emitNamespaceEvent } = useRoomTransport();
  const { localPlayer, floor, selfPlayer } = usePresence();
  const { activeInteractableSlug, activePortalPrompt } = useInteractions();
  const visible = !activeInteractableSlug && !activePortalPrompt && canSkateTrick(selfPlayer, floor);
  const [active, setActive] = useState<SkateTrick | null>(null);
  const readyAt = useRef(0);
  const reset = useRef<number | undefined>(undefined);

  const play = useCallback((id: SkateTrick) => {
    // A slow frame can leave the reset timer queued behind the next keypress.
    const now = performance.now();
    if (now < readyAt.current || !canSkateTrick(localPlayer.current, floor)) return;
    readyAt.current = now + TRICK_COOLDOWN_MS;
    emitNamespaceEvent("skating-rink", "trick", id);
    setActive(id);
    window.clearTimeout(reset.current);
    reset.current = window.setTimeout(() => setActive(null), TRICK_COOLDOWN_MS);
  }, [emitNamespaceEvent, localPlayer, floor]);

  useEffect(() => () => window.clearTimeout(reset.current), []);
  useEffect(() => {
    if (!visible) return;
    function keydown(event: KeyboardEvent) {
      if (event.repeat || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const trick = skateTricks.find(({ key }) => event.key.toUpperCase() === key);
      if (!trick || hudMenuOpen()) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      play(trick.id);
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [play, visible]);

  if (!visible) return null;
  return (
    <div
      role="group"
      aria-label="Skating tricks"
      className="absolute top-1/2 right-[calc(var(--hud-pad)+env(safe-area-inset-right))] flex -translate-y-1/2 flex-col gap-1.5"
    >
      {skateTricks.map(({ id, key, label }) => (
        <button
          key={id}
          type="button"
          aria-keyshortcuts={key}
          aria-disabled={!!active}
          onClick={() => play(id)}
          className={`${actionStyle} touch-manipulation ${active === id ? "brightness-125" : active ? "opacity-70" : ""}`}
        >
          <Key>{key}</Key>{label}
        </button>
      ))}
    </div>
  );
}

function SnowballMeltBar({ meltsAt, roomSlug, serverNow }: {
  meltsAt: number;
  roomSlug: string;
  serverNow: () => number;
}) {
  const fill = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const life = snowballLife(meltsAt, roomSlug, serverNow());
      const bar = fill.current;
      if (bar) {
        bar.style.transform = `scaleX(${life})`;
        bar.style.backgroundColor = life < 0.25 ? "#f3c16e" : "#a6d8f7";
      }
      if (life > 0) raf = window.requestAnimationFrame(tick);
    };
    tick();
    return () => window.cancelAnimationFrame(raf);
  }, [meltsAt, roomSlug, serverNow]);
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute right-2 bottom-0.5 left-2 h-[3px] overflow-hidden rounded-full bg-[#24130c]/55"
    >
      <span
        ref={fill}
        data-snowball-melt-bar
        className="block h-full origin-left rounded-full"
        style={{
          transform: `scaleX(${snowballLife(meltsAt, roomSlug, serverNow())})`,
          backgroundColor: "#a6d8f7",
        }}
      />
    </span>
  );
}

export function PlayerActions({ focusChat }: { focusChat: (commands?: boolean) => void }) {
  const { selfPlayer, players, taste, tasting, freshenUp } = usePresence();
  const { setActivity, workspaceFull, snowballs, activeSnowball, hasSnowballTarget, snowballTarget, nextSnowballTarget } = useActivities();
  const {
    primary, targets, interact, nearestInteractable, activeInteractableSlug,
    activePortalPrompt, setActivePortalPrompt, setActiveInteractableSlug,
  } = useInteractions();
  const { stand, autoWalk } = useMovement();
  const { heldConsumable: item, canCollect, collectOrder, canServeClosedBar } = useServingsStore();
  const { disabledSlugs, emitNamespaceEvent, connected, roomSlug, serverNow, send } = useRoomTransport();
  const wispsAt = connected ? selfPlayer.wispsAt : undefined;
  const [wispReadyAt, setWispReadyAt] = useState<number | undefined>(undefined);
  const wispsVisible = wispsAt !== undefined && (serverNow() >= wispsAt || wispReadyAt === wispsAt);
  useEffect(() => {
    if (wispsAt === undefined || wispsVisible) return;
    let timer = 0;
    const schedule = () => {
      const remaining = wispsAt - serverNow();
      if (remaining <= 0) {
        setWispReadyAt(wispsAt);
        return;
      }
      // Recheck every second so server clock resyncs or tab wakeups cannot strand the timer.
      timer = window.setTimeout(schedule, Math.min(remaining, 1_000));
    };
    timer = window.setTimeout(schedule, Math.max(0, Math.min(wispsAt - serverNow(), 1_000)));
    return () => window.clearTimeout(timer);
  }, [wispsAt, wispsVisible, serverNow]);
  const snowAction = useRef<HTMLButtonElement>(null);
  const snowball = connected && !selfPlayer.snowballsOff && !selfPlayer.away ? activeSnowball : undefined;
  const snowOwnsKey = snowballOwnsInteractKey(snowball, hasSnowballTarget, primary);
  const target = snowballTarget ? players[snowballTarget] : undefined;
  const cooling = snowballs.some((ball) => ball.senderId === selfPlayer.id || ball.targetId === snowballTarget);
  const lighter = targets.find((target) => target.kind === "lighter" && target.action?.kind === "return");
  const { seatId, heldItem } = selfPlayer;
  const canUseActivity = !!seatId && !heldItem && !lighter;
  const quickActivity = selfPlayer.activity ? null : selfPlayer.preferredActivity ?? "laptop";
  const blocked = workspaceFull && needsWorkspace(quickActivity, seatId);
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
      if (key === "enter") {
        if (e.defaultPrevented || e.isComposing || e.shiftKey) return;
        if (e.target instanceof HTMLElement && e.target.closest('form button[type="submit"], form input[type="submit"]')) return;
        e.preventDefault();
        focusChat(false);
        return;
      }
      if (key === " " && e.target instanceof HTMLAnchorElement && e.target.href) {
        if (e.defaultPrevented || e.isComposing) return;
        e.preventDefault();
        e.target.click();
        return;
      }
      if ((key === "/" || key === " " || key === "r") && hudMenuOpen()) return;
      if (key === "/") {
        if (e.defaultPrevented || e.isComposing) return;
        e.preventDefault();
        focusChat(true);
        return;
      }
      const shortcut = key.toUpperCase();
      const propKey = primary?.kind === "prop" && propActionKeys.some((value) => value === shortcut);
      if (key === "e" && snowOwnsKey && snowAction.current) {
        if (hudMenuOpen()) return;
        snowAction.current.click();
      } else if ((key === "e" && primary) || key === "q" || propKey) {
        // Projected prompts can leave a narrow viewport while still active.
        const action = document.querySelector<HTMLButtonElement>(
          `button:is([data-target], [data-target] button)[aria-keyshortcuts="${shortcut}"]`,
        );
        if (!action || !action.getClientRects().length ||
          getComputedStyle(action).visibility !== "visible") return;
        const target = action.closest<HTMLElement>("[data-target]");
        if (!target) return;
        const isPrimary = target.dataset.target === primary?.id;
        if (key === "q" ? isPrimary && !snowOwnsKey : !isPrimary) return;
        if (target !== action && (e.defaultPrevented || e.isComposing || hudMenuOpen())) return;
        // Like single prompts, the primary action keeps E during the walking fade.
        if (propKey && target.ariaHidden === "true") return;
        action.click();
      } else if (key === "r" && canUseActivity && !blocked) {
        setActivity(quickActivity);
      } else if (key === " " && seatId) {
        // Space activates the focused control, including Sip and Stand up.
        if (e.target instanceof HTMLElement &&
          e.target.closest('button, summary, input, [role="button"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"]')) return;
        stand();
      } else if (key === "b" && nearestInteractable) setActiveInteractableSlug(nearestInteractable.slug);
      else if (key === "c" && item) taste(item);
      else if (key === "c" && canCollect) collectOrder();
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [
    activeInteractableSlug, activePortalPrompt, canCollect, focusChat, collectOrder, item, nearestInteractable,
    primary, snowOwnsKey, seatId, canUseActivity, blocked, quickActivity, setActivity, autoWalk, setActiveInteractableSlug, setActivePortalPrompt, taste, stand,
  ]);

  if (activeInteractableSlug || activePortalPrompt) return null;
  if (!seatId && !item && !lighter && !pickup && !ticket && !snowball && !wispsVisible) return null;
  return (
    <div
      data-player-actions
      data-activities={canUseActivity || undefined}
      className={`col-start-2 row-start-1 flex min-w-0 flex-wrap items-center justify-end gap-1.5 self-center sm:justify-center sm:pointer-coarse:col-start-3 sm:pointer-coarse:justify-end sm:pointer-coarse:self-end ${canUseActivity ? "max-lg:grid max-lg:w-full max-lg:max-w-72 grid-cols-1 min-[25rem]:grid-cols-[auto_1fr] max-lg:justify-self-end sm:max-lg:justify-self-center max-md:[&>button]:px-2" : ""}`}
    >
      {snowball && (
        <div className="flex max-w-full items-center gap-1">
          <button
            ref={snowAction}
            type="button"
            className={actionStyle + " relative min-w-0 overflow-hidden"}
            aria-keyshortcuts={snowOwnsKey ? "E" : undefined}
            disabled={snowball === "aiming" && (!target || cooling)}
            onClick={() => {
              if (snowball === "held") send({ type: "aim_snowball" });
              else if (target) send({ type: "throw_snowball", targetId: target.id });
            }}
          >
            {snowOwnsKey && <Key>E</Key>}
            <span className="truncate">
              {snowball === "held" ? "Aim snowball" : !target ? "No guests in range" :
                cooling ? "Snowball cooldown" : "Throw at " + target.name}
            </span>
            {selfPlayer.snowballMeltsAt !== undefined && (
              <SnowballMeltBar meltsAt={selfPlayer.snowballMeltsAt} roomSlug={roomSlug} serverNow={serverNow} />
            )}
          </button>
          {nextSnowballTarget && (
            <button type="button" className={actionStyle} onClick={nextSnowballTarget} aria-label="Next snowball target">
              Next
            </button>
          )}
          <button type="button" className={actionStyle} onClick={() => send({ type: "drop_snowball" })} aria-label="Drop snowball">
            Drop
          </button>
        </div>
      )}
      {seatId && (
        <button type="button" className={actionStyle} onClick={stand} aria-keyshortcuts="Space">
          <Key>Space</Key> Stand up
        </button>
      )}
      {canUseActivity && <ActivityPicker quickActivity={quickActivity} blocked={blocked} />}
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
        <button type="button" className={actionStyle} onClick={collectOrder} aria-keyshortcuts="C">
          <Key>C</Key> Pick up {selfPlayer.order?.item}
        </button>
      )}
      {item && (
        <button
          type="button"
          className={actionStyle}
          aria-label={`${sip ? "Sip" : "Eat"} ${item.name}, ${remaining} ${portion}${remaining === 1 ? "" : "s"} left`}
          aria-keyshortcuts="C"
          onClick={() => taste(item)}
          disabled={tasting}
        >
          <Key>C</Key>
          {sip ? "Sip" : "Eat"}
          <span className="flex gap-1">
            {Array.from({ length: item.portions }, (_, i) => (
              <span key={i} className={`size-1.5 rounded-full transition-colors duration-500 ${i < remaining ? "bg-[#ffd18a]" : "bg-white/25"}`} />
            ))}
          </span>
        </button>
      )}
      {wispsVisible && (
        <button
          type="button"
          data-testid="quick-freshen-button"
          title="Clear your wisps for everyone"
          className={actionStyle}
          onClick={freshenUp}
        >
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <rect x="2" y="11" width="20" height="10" rx="5" fill="currentColor" fillOpacity="0.18" />
            <path d="M6 15q.5-1 2-1h5" />
            <circle cx="9" cy="6" r="2" fill="currentColor" fillOpacity="0.18" />
            <circle cx="16.5" cy="4" r="2.5" fill="currentColor" fillOpacity="0.18" />
          </svg>
          Freshen up
        </button>
      )}
    </div>
  );
}
