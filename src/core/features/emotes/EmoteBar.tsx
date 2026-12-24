"use client";

import { hudParchment } from "../../hudStyles";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useInteractions } from "../interactions/InteractionsProvider";
import { hudMenuOpen } from "../movement/PlayerActions";
import { usePresence } from "../presence/PresenceProvider";
import { EMOTE_COOLDOWN_MS, EMOTE_EVENT, EMOTE_NAMESPACE, emoteIds, type EmoteId } from "../../../../party/protocol";
import { emotes } from "../../avatars/emotes";

const icons: Record<EmoteId, string> = {
  wave: "M7 13 4 8a1.5 1.5 0 0 1 2.6-1.5L10 12 6 5a1.5 1.5 0 0 1 2.6-1.5l4 7-3-5a1.5 1.5 0 1 1 2.6-1.5l4.6 8 0-3a1.6 1.6 0 0 1 3.2 0v6a7 7 0 0 1-13 3l-4-6a1.5 1.5 0 0 1 2.5-1.6L7 13ZM17 2q4 0 5 4M2 17q0 3 4 5",
  cheer: "M12 3q1 8 9 9-8 1-9 9-1-8-9-9 8-1 9-9ZM19 2v5m-2.5-2.5h5M5 17v4m-2-2h4",
  dance: "M9 17V6l11-3v11M9 10l11-3M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0Zm11-3a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0Z",
  spin: "M19 9c-6-5-17-2-17 3s11 7 17 3c5-3 2-7-2-8m-2 5 4-3-1-5M12 3v1m0 16v1",
  yawn: "M20 14A9 9 0 0 1 10 3a9 9 0 1 0 10 11ZM15 4h5l-5 6h5",
  heart: "M12 21C7 17 2 14 2 8a5.5 5.5 0 0 1 10-3 5.5 5.5 0 0 1 10 3c0 6-5 9-10 13Z",
  party: "M3 21 7 8l9 9-13 4ZM6 13l5 5M12 8q4-2 1-6m3 9q3-4 6-2m-4 5 3 1M6 3l1 1m11 1 2-2",
  laugh: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM6 10l2-2 2 2m4 0 2-2 2 2M7 13h10c-1 7-9 7-10 0Z",
  clap: "M3 13l5-6q2-1 2 1l-2 4 5-6q2-1 2 1l-4 6 5-5q2 0 1 2l-4 5 4-3q2 0 1 2l-5 6q-4 4-9-1l-2-3q-1-2 1-3ZM10 2l1 1m6 1 1-2m2 6 2-1",
};

export function EmoteBar() {
  const { emitNamespaceEvent } = useRoomTransport();
  const { activeInteractableSlug, activePortalPrompt } = useInteractions();
  const { tutorial: { complete }, selfPlayer, freshenUp } = usePresence();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const last = useRef(-Infinity);

  const play = useCallback((id: EmoteId) => {
    const now = performance.now();
    if (now - last.current < EMOTE_COOLDOWN_MS) return;
    last.current = now;
    emitNamespaceEvent(EMOTE_NAMESPACE, EMOTE_EVENT, id);
    complete("greet");
    setOpen(false);
  }, [emitNamespaceEvent, complete]);

  useEffect(() => {
    function dismiss(event: Event) {
      const target = event.target as Element | null;
      if (panel.current?.contains(target)) return;
      if (event.type === "pointerdown" && target?.closest?.("form")?.contains(panel.current)) return;
      setOpen(false);
    }
    function keydown(event: KeyboardEvent) {
      if (open && event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
        return;
      }
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      if (activeInteractableSlug || activePortalPrompt) return;
      if (event.key.toLowerCase() === "m") {
        if (event.defaultPrevented || event.shiftKey) return;
        if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable], [role=textbox], [role=log], .chat-focus")) return;
        if (!open && (hudMenuOpen() || document.querySelector('button[data-chat-bubble][aria-expanded="true"]'))) return;
        event.preventDefault();
        setOpen((current) => !current);
        trigger.current?.focus();
        return;
      }
      if (!/^[1-9]$/.test(event.key)) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable]")) return;
      play(emoteIds[Number(event.key) - 1]);
      if (open) trigger.current?.focus();
    }
    document.addEventListener("keydown", keydown);
    if (open) {
      document.addEventListener("pointerdown", dismiss);
      document.addEventListener("click", dismiss);
      document.addEventListener("focusin", dismiss);
    }
    return () => {
      document.removeEventListener("keydown", keydown);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("click", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open, play, activeInteractableSlug, activePortalPrompt]);

  return (
    <div ref={panel} className="shrink-0">
      <button
        ref={trigger}
        type="button"
        aria-label="Emotes"
        aria-keyshortcuts="M"
        aria-expanded={open}
        aria-controls="emote-bar"
        title="Emotes (M, 1–9)"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setOpen(!open);
          trigger.current?.focus();
        }}
        className="group/emote relative grid size-9 cursor-pointer place-items-center rounded-full text-[#805234] transition hover:bg-[#f4e4ca] active:scale-95 aria-expanded:bg-[#325545] aria-expanded:text-[#fff6e4] motion-reduce:transition-none"
      >
        <svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <circle cx="12" cy="12" r="9.5" />
          <path d="M9 9.5v1m6-1v1M8 14q4 5 8 0" />
        </svg>
        <kbd
          aria-hidden="true"
          className="pointer-events-none absolute -right-0.5 -bottom-0.5 rounded bg-[#fff6e4] px-1 font-mono text-[9px] leading-[13px] font-semibold text-[#805234] ring-1 ring-[#e5bd79] group-aria-expanded/emote:bg-[#325545] group-aria-expanded/emote:text-[#fff6e4] group-aria-expanded/emote:ring-[#fff6e4]/60 pointer-coarse:hidden"
        >
          M
        </kbd>
      </button>
      {open && (
        <div
          id="emote-bar"
          role="group"
          aria-label="Choose an emote"
          className={`absolute bottom-full left-0 mb-[var(--chat-gap,0.5rem)] grid w-[min(280px,calc(100vw-26px))] grid-cols-3 rounded-2xl ${hudParchment} p-1 shadow-lg`}
        >
          {emoteIds.map((id, i) => (
            <button
              type="button"
              key={id}
              aria-keyshortcuts={String(i + 1)}
              title={emotes[id].label + " (" + (i + 1) + ")"}
              onClick={() => {
                play(id);
                trigger.current?.focus();
              }}
              className="flex h-12 cursor-pointer items-center gap-1 rounded-xl px-1.5 text-xs font-semibold text-[#325545] transition hover:bg-[#f4e4ca] focus-visible:bg-[#f4e4ca] focus-visible:outline-2 focus-visible:outline-[#a27342] active:scale-95 active:bg-[#eed5af] motion-reduce:transition-none [@media(max-height:360px)]:h-8"
            >
              <svg aria-hidden="true" className={id === "heart" || id === "laugh" ? "text-[#b13d35]" : "text-[#975d23]"} width="20" height="20" viewBox="0 0 24 24" fill={id === "heart" ? "#ffb6a4" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
                <path d={icons[id]} />
              </svg>
              {emotes[id].label}
              <kbd aria-hidden="true" className="ml-auto font-mono text-[10px] text-[#886645] pointer-coarse:hidden">{i + 1}</kbd>
            </button>
          ))}
          <button
            type="button"
            title="Clear your wisps for everyone"
            disabled={selfPlayer.wispsAt === undefined}
            onClick={() => {
              freshenUp();
              setOpen(false);
              trigger.current?.focus();
            }}
            className="col-span-full mt-1 flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#e0eddd] text-xs font-semibold text-[#325545] hover:bg-[#cfe4cb] focus-visible:outline-2 focus-visible:outline-[#a27342] active:bg-[#bfd9ba] disabled:cursor-default disabled:opacity-60"
          >
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <rect x="2" y="11" width="20" height="10" rx="5" fill="#fff6e4" />
              <path d="M6 15q.5-1 2-1h5" />
              <circle cx="9" cy="6" r="2" fill="#fff6e4" />
              <circle cx="16.5" cy="4" r="2.5" fill="#fff6e4" />
            </svg>
            Freshen up
          </button>
        </div>
      )}
    </div>
  );
}
