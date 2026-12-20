"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useWorldContext } from "./WorldProvider";
import {
  EMOTE_COOLDOWN_MS, EMOTE_EVENT, EMOTE_NAMESPACE, emoteIds, emotes, type EmoteId,
} from "./avatars/emotes";

const icons: Record<EmoteId, string> = {
  wave: "M7 13 4 8a1.5 1.5 0 0 1 2.6-1.5L10 12 6 5a1.5 1.5 0 0 1 2.6-1.5l4 7-3-5a1.5 1.5 0 1 1 2.6-1.5l4.6 8 0-3a1.6 1.6 0 0 1 3.2 0v6a7 7 0 0 1-13 3l-4-6a1.5 1.5 0 0 1 2.5-1.6L7 13ZM17 2q4 0 5 4M2 17q0 3 4 5",
  cheer: "M12 3q1 8 9 9-8 1-9 9-1-8-9-9 8-1 9-9ZM19 2v5m-2.5-2.5h5M5 17v4m-2-2h4",
  dance: "M9 17V6l11-3v11M9 10l11-3M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0Zm11-3a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0Z",
  spin: "M19 9c-6-5-17-2-17 3s11 7 17 3c5-3 2-7-2-8m-2 5 4-3-1-5M12 3v1m0 16v1",
  yawn: "M20 14A9 9 0 0 1 10 3a9 9 0 1 0 10 11ZM15 4h5l-5 6h5",
};

export function EmoteBar() {
  const { emitNamespaceEvent, activeInteractableSlug, activePortalPrompt } = useWorldContext();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const last = useRef(-Infinity);

  const play = useCallback((id: EmoteId) => {
    const now = performance.now();
    if (now - last.current < EMOTE_COOLDOWN_MS) return;
    last.current = now;
    emitNamespaceEvent(EMOTE_NAMESPACE, EMOTE_EVENT, id);
    setOpen(false);
  }, [emitNamespaceEvent]);

  useEffect(() => {
    function dismiss(event: Event) {
      if (!panel.current?.contains(event.target as Node)) setOpen(false);
    }
    function keydown(event: KeyboardEvent) {
      if (open && event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
        return;
      }
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      if (activeInteractableSlug || activePortalPrompt || !/^[1-5]$/.test(event.key)) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable]")) return;
      play(emoteIds[Number(event.key) - 1]);
    }
    document.addEventListener("keydown", keydown);
    if (open) {
      document.addEventListener("pointerdown", dismiss);
      document.addEventListener("focusin", dismiss);
    }
    return () => {
      document.removeEventListener("keydown", keydown);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open, play, activeInteractableSlug, activePortalPrompt]);

  return (
    <div ref={panel} className="shrink-0">
      <button
        ref={trigger}
        type="button"
        aria-label="Emotes"
        aria-expanded={open}
        aria-controls="emote-bar"
        title="Emotes (1–5)"
        onClick={() => setOpen(!open)}
        className="grid size-9 cursor-pointer place-items-center rounded-full text-[#805234] hover:bg-[#f4e4ca] aria-expanded:bg-[#325545] aria-expanded:text-[#fff6e4]"
      >
        <svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <circle cx="12" cy="12" r="9.5" />
          <path d="M9 9.5v1m6-1v1M8 14q4 5 8 0" />
        </svg>
      </button>
      {open && (
        <div
          id="emote-bar"
          role="group"
          aria-label="Choose an emote"
          className="absolute bottom-full left-0 mb-[var(--chat-gap,0.5rem)] grid w-[min(280px,calc(100vw-26px))] grid-cols-5 rounded-3xl border border-white/70 bg-[#fff6e4]/98 p-1.5 shadow-lg"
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
              className="flex cursor-pointer flex-col items-center gap-1 rounded-2xl py-2 text-[11px] font-semibold text-[#325545] hover:bg-[#f4e4ca] focus-visible:bg-[#f4e4ca] active:scale-95"
            >
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
                <path d={icons[id]} />
              </svg>
              {emotes[id].label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
