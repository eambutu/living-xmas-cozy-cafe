"use client";

import React, { useEffect, useRef, useState } from "react";
import { useWorldContext } from "./WorldProvider";
import { CharacterPicker } from "./avatars/CharacterPicker";
import { ModuleErrorBoundary } from "./ModuleErrorBoundary";
import { cafeStyles, useCafeStyle } from "@/content/rooms/tavern/style";
import { useLiveVersion } from "./useLiveVersion";
import { EmoteBar } from "./EmoteBar";
import { PlayerActions, WalkStick } from "./PlayerActions";

interface StyleControl {
  override: number | null;
  selectStyle: (index: number | null) => void;
}

const repo = "eambutu/living-xmas-cozy-cafe";
const repoUrl = "https://github.com/" + repo;

function RoomMenu({ override, selectStyle }: StyleControl) {
  const { activeRoom, rooms, players, connected, switchRoom, soundMuted, setSoundMuted } = useWorldContext();
  const [open, setOpen] = useState(false);
  const [copyLabel, setCopyLabel] = useState("Copy");
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const playerCount = Object.keys(players).length;
  const style = useCafeStyle();

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!panel.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  async function copyRepo() {
    try {
      await navigator.clipboard.writeText(repoUrl);
      setCopyLabel("Copied");
    } catch {
      setCopyLabel("Select link to copy");
    }
  }

  return (
    <div ref={panel} className="relative z-20 w-fit max-w-[calc(100vw-108px)] sm:max-w-[55vw]">
      <div
        title={activeRoom.description}
        className="pointer-events-auto flex items-center gap-2 rounded-full border border-white/60 bg-[#fff6e4]/95 py-1.5 pr-3 pl-1.5 shadow-lg backdrop-blur sm:gap-3 sm:pr-4 max-[360px]:gap-1.5"
      >
        <button
          ref={trigger}
          type="button"
          aria-label="Menu"
          title="Menu"
          aria-expanded={open}
          aria-controls="cafe-menu"
          onClick={() => {
            setOpen(!open);
            setCopyLabel("Copy");
          }}
          className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full bg-[#325545] text-[#fff4d9] hover:bg-[#416b55]"
        >
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d={open ? "M6 6l12 12M18 6 6 18" : "M4 6h16M4 12h16M4 18h16"} />
          </svg>
        </button>
        <h1 className="truncate font-serif text-base font-bold tracking-tight sm:text-lg max-[360px]:whitespace-normal max-[360px]:text-[13px] max-[360px]:leading-tight">{activeRoom.title}</h1>
        <span data-testid="guest-count" className="flex shrink-0 items-center gap-1.5 border-l border-[#714027]/20 pl-2 text-xs font-medium sm:pl-3">
          <span
            className={`size-2 rounded-full ${connected ? "bg-[#60814c]" : "bg-[#d4903b]"}`}
            title={connected ? "Connected to PartyKit" : "Local preview mode"}
          />
          <span>{playerCount}<span className="max-sm:sr-only"> {playerCount === 1 ? "guest" : "guests"}</span></span>
        </span>
      </div>
      {open && (
        <section
          id="cafe-menu"
          aria-label="Cafe menu"
          className="pointer-events-auto absolute top-full left-0 mt-2 max-h-[calc(100dvh-152px)] w-[min(328px,calc(100vw-24px))] space-y-3 overflow-y-auto overscroll-contain rounded-3xl border border-white/70 bg-[#fff6e4]/98 p-4 text-sm shadow-xl backdrop-blur"
        >
          <nav aria-label="Switch room">
            <h2 className="mb-2 font-serif text-lg font-bold">Rooms</h2>
            {rooms.map((room) => (
              <button
                key={room.slug}
                type="button"
                aria-current={room.slug === activeRoom.slug ? "location" : undefined}
                onClick={() => {
                  switchRoom(room.slug);
                  setOpen(false);
                  trigger.current?.focus();
                }}
                className="flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 text-left font-semibold hover:bg-[#f4e4ca] aria-current:bg-[#325545] aria-current:text-[#fff6e4]"
              >
                {room.title}
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d={room.slug === activeRoom.slug ? "M4 12l5 5L20 6" : "M9 6l6 6-6 6"} />
                </svg>
              </button>
            ))}
          </nav>
          <div className="border-y border-[#714027]/15 py-2">
            <button
              type="button"
              role="switch"
              aria-checked={!soundMuted}
              title={soundMuted ? "Unmute chimes" : "Mute chimes"}
              onClick={() => setSoundMuted(!soundMuted)}
              className="group flex h-10 w-full cursor-pointer items-center justify-between font-medium"
            >
              Notification chimes
              <span className="w-10 rounded-full bg-[#bba48f] p-0.5 group-aria-checked:bg-[#325545]">
                <span className="block size-5 rounded-full bg-white shadow transition-transform group-aria-checked:translate-x-4" />
              </span>
            </button>
            {activeRoom.slug === "tavern" && (
              <label className="flex items-center justify-between gap-2 py-1 font-medium max-[360px]:flex-col max-[360px]:items-stretch">
                Cafe style
                <select
                  value={override ?? "auto"}
                  onChange={(event) => selectStyle(event.target.value === "auto" ? null : Number(event.target.value))}
                  className="min-w-0 max-w-[68%] cursor-pointer max-[360px]:max-w-full rounded-lg border border-[#cfb693] bg-white/50 px-1 py-2 text-xs"
                >
                  <option value="auto">Auto (CT){override === null && " · " + cafeStyles.find((s) => s.id === style)?.label}</option>
                  {cafeStyles.map(({ id, name, time }, i) => (
                    <option key={id} value={i}>{name}, {time}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div>
            <h2 className="mb-1 font-serif text-lg font-bold">Controls</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs leading-5">
              <dt>WASD / arrows</dt><dd>Walk</dd>
              <dt>E / Q</dt><dd>Use primary / hovered target</dd>
              <dt>B</dt><dd>Open nearby object</dd>
              <dt>F</dt><dd>Pick up, sip or eat</dd>
              <dt>Space</dt><dd>Stand up</dd>
              <dt>1 – 5</dt><dd>Wave, cheer, dance, spin or yawn</dd>
              <dt>Touch</dt><dd>Drag the stick and tap objects</dd>
            </dl>
          </div>
          <div className="rounded-2xl bg-[#f2e4ca] px-3 py-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <a href={repoUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#295440] hover:underline">
                Open-world repo on GitHub <span aria-hidden="true">↗</span>
              </a>
              <button type="button" onClick={copyRepo} aria-live="polite" className="cursor-pointer rounded-lg bg-[#fff8e9] px-2.5 py-1.5 font-semibold text-[#295440] hover:bg-white">
                {copyLabel}
              </button>
            </div>
            <p className="mt-1 leading-relaxed">Point your coding agent at <code className="block select-all wrap-anywhere">{repo}</code></p>
          </div>
        </section>
      )}
    </div>
  );
}

export function HudOverlay(props: StyleControl) {
  const {
    activeRoom,
    recoveringServing,
    abandonServing,
    roomInteractables,
    nowTick,
    spatialChat,
    hearingRadius,
    overlaySection,
    panelOnLeft,
    activeInteractableSlug,
    setActiveInteractableSlug,
    activePortalPrompt,
    setActivePortalPrompt,
    reloadInPlace,
    setWorking,
    sendChat,
  } = useWorldContext();

  const { updateNotice, dismissUpdate } = useLiveVersion();

  const [chatInput, setChatInput] = useState("");
  const chatLog = useRef<HTMLDivElement>(null);
  const lastMessage = spatialChat.at(-1)?.id;
  function showLatest() {
    const log = chatLog.current;
    if (log) log.scrollTop = log.scrollHeight;
  }
  useEffect(showLatest, [lastMessage]);

  const activeInteractable = roomInteractables.find((i) => i.slug === activeInteractableSlug);
  const ActiveOverlay = activeInteractable?.Overlay;
  const overlayOpen = !!(ActiveOverlay || activePortalPrompt);

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    sendChat(chatInput);
    setChatInput("");
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-50 grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto] p-3 text-[#452d21] sm:p-5 [@media(max-height:500px)]:p-2">
      <RoomMenu {...props} />
      <CharacterPicker />

      {recoveringServing && (
        <div role="status" className="row-start-2 mt-2 flex items-center gap-2 justify-self-center rounded-3xl bg-[#fff6e4] py-1 pr-1 pl-3 text-xs shadow-lg">
          Reconnecting to confirm your treat…
          <button
            type="button"
            className="pointer-events-auto min-h-10 shrink-0 cursor-pointer rounded-full bg-[#325545] px-3 font-semibold text-[#fff4d9]"
            onClick={abandonServing}
          >
            Leave treat behind
          </button>
        </div>
      )}
      {!recoveringServing && updateNotice && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-auto row-start-2 mt-2 flex max-w-full items-center gap-2 justify-self-center rounded-full border border-[#efd4af] bg-[#fff6e4]/95 py-1.5 pr-2 pl-3 text-xs text-[#452d21] shadow-lg backdrop-blur sm:justify-self-end"
        >
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-[#d4903b]"
          />
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="shrink-0 font-serif font-bold text-[#452d21]">
              New in the cafe
            </span>
            {updateNotice.commitMessage && (
              <span
                title={updateNotice.commitMessage}
                className="max-w-[160px] truncate text-[#755d4d] sm:max-w-[240px]"
              >
                · {updateNotice.commitMessage}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={reloadInPlace}
            className="shrink-0 cursor-pointer rounded-full bg-[#325545] px-3 py-1 text-xs font-medium text-[#fff4d9] transition hover:bg-[#416b55]"
          >
            Reload in place
          </button>
          <button
            type="button"
            onClick={dismissUpdate}
            aria-label="Dismiss update notice"
            title="Dismiss"
            className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full text-[#755d4d] transition hover:bg-[#ebdcc4] hover:text-[#452d21]"
          >
            <svg
              aria-hidden="true"
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      )}

      {/* Center Interaction Modal (Interactable Overlay or Portal PR Prompt) */}
      <div className="row-start-3 my-2 flex min-h-0 items-center justify-center">
        {ActiveOverlay && activeInteractable && (
          <div className={`pointer-events-auto max-h-[min(100%,45dvh)] w-full self-end overflow-y-auto overscroll-contain rounded-3xl shadow-2xl sm:max-h-full sm:max-w-[min(50vw,24rem)] sm:self-center ${panelOnLeft ? "sm:mr-auto" : "sm:ml-auto"}`}>
            <ModuleErrorBoundary moduleSlug={activeInteractable.slug} mode="ui">
              <ActiveOverlay
                slug={activeInteractable.slug}
                section={overlaySection}
                setWorking={activeInteractable.workstation ? (working) => setWorking(activeInteractable, working) : undefined}
                onClose={() => setActiveInteractableSlug(null)}
              />
            </ModuleErrorBoundary>
          </div>
        )}

        {activePortalPrompt && !ActiveOverlay && (
          <div className="pointer-events-auto max-h-full w-full max-w-md overflow-y-auto rounded-3xl border border-[#efd4af] bg-[#fff6e4] p-5 text-[#432b21] shadow-2xl backdrop-blur">
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-serif text-xl font-bold">{activePortalPrompt.label} — Unbuilt Room</h2>
              <button
                type="button"
                onClick={() => setActivePortalPrompt(null)}
                className="cursor-pointer rounded-lg px-2 py-0.5 text-xs text-[#755d4d] hover:bg-[#ebdcc4]"
              >
                Close
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed wrap-anywhere">
              This doorway leads to{" "}
              <code className="rounded bg-[#f3e2c8] px-1.5 py-0.5 text-[#396049]">
                src/content/rooms/{activePortalPrompt.targetRoomSlug}/index.tsx
              </code>
              . Open a PR with your favorite coding agent to build it and it will auto-deploy live!
            </p>
            {activePortalPrompt.comingSoonPrompt && (
              <div className="mt-3 rounded-xl border border-amber-200/15 bg-[#f3e2c8] p-3 text-xs text-[#583322] wrap-anywhere">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#375743]">
                  Starter Agent Prompt
                </p>
                <p>{activePortalPrompt.comingSoonPrompt}</p>
              </div>
            )}
          </div>
        )}
      </div>

      <div data-hud-controls className="row-start-4 grid grid-cols-[auto_minmax(0,1fr)] items-end gap-x-2 gap-y-1.5 sm:grid-cols-[minmax(12rem,1fr)_auto_minmax(12rem,1fr)]">
        <PlayerActions />
        {!overlayOpen && <WalkStick key={activeRoom.slug} />}
        <div className={`group relative col-span-2 row-start-3 min-w-0 sm:col-span-1 sm:col-start-1 sm:row-start-1 sm:max-w-[280px] ${overlayOpen ? "" : "sm:pointer-coarse:ml-20"}`}>
          {spatialChat.length > 0 && (
            <div
              ref={chatLog}
              role="log"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key.startsWith("Arrow")) event.stopPropagation();
              }}
              aria-label="Nearby spatial chat"
              className={`chat-focus absolute bottom-full mb-2 flex max-h-[min(9rem,20dvh)] w-full flex-col gap-1 overflow-hidden text-xs group-has-[.chat-focus:focus-within]:pointer-events-auto group-has-[.chat-focus:focus-within]:flex group-has-[.chat-focus:focus-within]:overflow-y-auto group-has-[.chat-focus:focus-within]:rounded-2xl group-has-[.chat-focus:focus-within]:bg-[#fff5e2]/95 group-has-[.chat-focus:focus-within]:p-3 ${overlayOpen ? "hidden" : "max-sm:mb-21"}`}
            >
              <span className="hidden font-semibold text-[#446348] group-has-[.chat-focus:focus-within]:block">Nearby · {hearingRadius}m</span>
              {spatialChat.slice(-12).map((m, i, messages) => {
                const age = nowTick - m.timestamp;
                const recent = i >= messages.length - 2 && age < 9000;
                return (
                  <div
                    key={m.id}
                    style={{ "--clarity": Math.max(0.35, m.clarity) } as React.CSSProperties}
                    className={`w-fit rounded-2xl bg-[#fff5e2]/95 px-3 py-1.5 leading-snug wrap-anywhere transition-opacity duration-1000 group-has-[.chat-focus:focus-within]:block group-has-[.chat-focus:focus-within]:bg-transparent group-has-[.chat-focus:focus-within]:p-0 group-has-[.chat-focus:focus-within]:opacity-(--clarity) ${recent ? "" : "hidden"} ${age >= 7000 ? "opacity-0" : "opacity-(--clarity)"}`}
                  >
                    <span className="font-semibold text-[#8b4931]">{m.senderName}: </span>
                    {m.text}
                  </div>
                );
              })}
            </div>
          )}
          <form
            onSubmit={handleChatSubmit}
            title={`Spatial Chat (within ${hearingRadius}m)`}
            className="@container pointer-events-auto relative flex items-center gap-2 rounded-full border border-white/60 bg-[#fff6e4]/95 p-1 shadow-lg backdrop-blur focus-within:ring-2 focus-within:ring-[#e4b579]"
          >
            <EmoteBar key={activeRoom.slug} />
            <input
              type="text"
              aria-label="Spatial chat"
              onFocus={showLatest}
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              maxLength={180}
              placeholder="Spatial chat…"
              className="chat-focus peer min-w-0 flex-1 text-sm placeholder:text-[#866a52] focus:outline-none @max-[14rem]:placeholder:text-transparent"
            />
            {!chatInput && (
              <span aria-hidden="true" className="pointer-events-none absolute left-12 text-sm text-[#866a52] peer-focus:hidden @min-[14rem]:hidden">
                Chat
              </span>
            )}
            <button
              type="submit"
              aria-label="Send"
              className="chat-focus grid size-9 cursor-pointer place-items-center rounded-full bg-[#325545] text-[#fff4d9] transition hover:bg-[#51705b]"
            >
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 3 3 10l8 3 3 8zM11 13 21 3" />
              </svg>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
