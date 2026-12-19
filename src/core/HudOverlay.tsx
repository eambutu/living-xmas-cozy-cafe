"use client";

import React, { useState } from "react";
import { useWorldContext } from "./WorldProvider";
import { CharacterPicker } from "./avatars/CharacterPicker";
import { ModuleErrorBoundary } from "./ModuleErrorBoundary";
import { cafeStyles } from "@/content/rooms/tavern/style";
import { useLiveVersion } from "./useLiveVersion";
import { PlayerActions, WalkStick } from "./PlayerActions";

interface StyleControl {
  styleIndex: number;
  selectStyle: (index: number) => void;
}

function StyleSlider({ styleIndex, selectStyle }: StyleControl) {
  const style = cafeStyles[styleIndex];
  return (
    <div className="pointer-events-auto col-start-2 row-start-2 w-full max-w-72 justify-self-end rounded-3xl border border-white/60 bg-[#fff6e4]/95 px-3 py-1 shadow-lg backdrop-blur sm:col-start-3 sm:row-start-1 md:px-4 md:pt-2 md:pb-1.5">
      <div className="hidden items-center justify-between gap-2 lg:flex">
        <span className="font-serif text-base font-bold tracking-tight">{style.name}</span>
        <span className="text-[10px] font-bold tracking-widest text-[#526246] uppercase">{style.time}</span>
      </div>
      <div className="relative mx-4 flex h-6 items-center rounded-full has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#325545] has-[:focus-visible]:ring-offset-2">
        <div className="mx-1 flex h-1 flex-1 items-center justify-between rounded-full bg-[#d8bf9e]">
          {cafeStyles.map(({ id }) => (
            <span key={id} className="size-2 rounded-full bg-[#b58d61]" />
          ))}
        </div>
        <span
          className="absolute size-4 rounded-full border-2 border-[#fff8e7] bg-[#325545] shadow ring-1 ring-[#325545] transition-[left] motion-reduce:transition-none"
          style={{ left: `calc(${styleIndex * 50}% - ${styleIndex * 8}px)` }}
        />
        <input
          type="range"
          min="0"
          max={cafeStyles.length - 1}
          step="1"
          value={styleIndex}
          aria-label="Cafe style"
          aria-valuetext={`${style.name}, ${style.time}`}
          onChange={(e) => selectStyle(e.target.valueAsNumber)}
          onPointerUp={(e) => e.currentTarget.blur()}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </div>
      <div className="flex justify-between text-[11px] font-semibold">
        {cafeStyles.map(({ label }, i) => (
          <button
            type="button"
            key={label}
            aria-pressed={i === styleIndex}
            className="cursor-pointer px-1 py-1 text-[#826044] hover:underline aria-pressed:text-[#285a41]"
            onClick={() => selectStyle(i)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function HudOverlay(props: StyleControl) {
  const {
    activeRoom,
    rooms,
    roomInteractables,
    players,
    connected,
    spatialChat,
    hearingRadius,
    overlaySection,
    panelOnLeft,
    activeInteractableSlug,
    setActiveInteractableSlug,
    activePortalPrompt,
    setActivePortalPrompt,
    switchRoom,
    reloadInPlace,
    setWorking,
    sendChat,
  } = useWorldContext();

  const { updateNotice, dismissUpdate } = useLiveVersion();

  const [chatInput, setChatInput] = useState("");

  const playerCount = Object.keys(players).length;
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
    <div className="pointer-events-none absolute inset-0 z-50 grid grid-cols-1 grid-rows-[auto_auto_minmax(0,1fr)_auto] p-3 text-[#452d21] sm:p-5 [@media(max-height:500px)]:p-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 max-w-full flex-1 flex-col items-start gap-2">
          <div
            title={activeRoom.description}
            className="pointer-events-auto flex w-fit max-w-full items-center gap-2.5 rounded-full border border-white/60 bg-[#fff6e4]/95 py-1.5 pr-4 pl-1.5 shadow-lg backdrop-blur max-sm:max-w-[calc(100vw-108px)] max-[360px]:gap-1.5 max-[360px]:pr-3"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#325545] text-[#fff4d9] max-[360px]:size-7">
              <svg
                aria-hidden="true"
                width="23"
                height="23"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 10h13v4a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6zM17 10h1a3 3 0 0 1 0 6h-1M8 7c1.5-2-2-2 0-4M13 7c1.5-2-2-2 0-4" />
              </svg>
            </span>
            <h1 className="truncate font-serif text-base font-bold tracking-tight sm:text-lg max-[360px]:text-sm">{activeRoom.title}</h1>
            <span data-testid="guest-count" className="flex items-center gap-1.5 border-l border-[#714027]/20 pl-2.5 text-xs font-medium max-sm:sr-only">
              <span
                className={`size-2 rounded-full ${connected ? "bg-[#60814c]" : "bg-[#d4903b]"}`}
                title={connected ? "Connected to PartyKit" : "Local preview mode"}
              />
              {playerCount} {playerCount === 1 ? "guest" : "guests"}
            </span>
          </div>
          <div className="flex max-w-full flex-wrap items-center gap-1.5 sm:flex-col sm:items-start">
            {rooms.length > 1 && (
              <nav aria-label="Switch room" className="pointer-events-auto flex flex-wrap gap-1.5">
                {rooms.map((r) => (
                  <button
                    key={r.slug}
                    type="button"
                    aria-current={r.slug === activeRoom.slug ? "location" : undefined}
                    onClick={() => switchRoom(r.slug)}
                    className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] transition ${
                      r.slug === activeRoom.slug
                        ? "bg-amber-500 text-stone-950 font-medium"
                        : "bg-stone-800/90 text-stone-300 hover:bg-stone-700"
                    }`}
                  >
                    {r.title}
                  </button>
                ))}
              </nav>
            )}
            <a
              href="https://github.com/eambutu/living-xmas-cozy-cafe"
              target="_blank"
              rel="noopener noreferrer"
              className="pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-full border border-white/60 bg-[#fff6e4]/90 p-1.5 text-xs text-[#452d21] shadow-md backdrop-blur transition hover:bg-[#fff6e4] hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e4b579] sm:px-3 [@media(max-height:500px)]:hidden"
            >
              <svg
                aria-hidden="true"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="shrink-0 text-[#325545]"
              >
                <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
              </svg>
              <span className="leading-snug max-sm:sr-only">
                <span className="block font-semibold text-[#325545]">Edit this living cafe on GitHub</span>
                <span className="hidden lg:inline">Point your coding agent at this repo to contribute.</span>
              </span>
              <svg
                aria-hidden="true"
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="hidden shrink-0 text-[#8b4931] sm:block"
              >
                <path d="M7 17 17 7M9 7h8v8" />
              </svg>
            </a>
          </div>
        </div>
      </div>
      <CharacterPicker />

      {/* Live Deploy Update Pill */}
      {updateNotice && (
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
        <div className={`group pointer-events-auto col-span-2 row-start-3 flex min-w-0 flex-col gap-2 sm:col-span-1 sm:col-start-1 sm:row-start-1 sm:max-w-[320px] ${overlayOpen ? "" : "sm:pointer-coarse:ml-20"}`}>
          {spatialChat.length > 0 && (
            <div
              role="log"
              aria-label="Nearby spatial chat"
              className={`hidden max-h-[min(9rem,20dvh)] flex-col gap-1 overflow-y-auto rounded-2xl bg-[#fff5e2]/95 px-4 py-3 text-xs shadow-lg backdrop-blur group-focus-within:flex ${overlayOpen ? "" : "md:pointer-fine:flex"}`}
            >
              <span className="text-[11px] font-semibold text-[#446348]">Nearby · {hearingRadius}m</span>
              {spatialChat.slice(-12).map((m) => (
                <div
                  key={m.id}
                  style={{ opacity: Math.max(0.35, m.clarity) }}
                  className="leading-snug wrap-anywhere"
                >
                  <span className="font-semibold text-[#8b4931]">{m.senderName}: </span>
                  {m.text}
                </div>
              ))}
            </div>
          )}
          <form
            onSubmit={handleChatSubmit}
            title={`Spatial Chat (within ${hearingRadius}m)`}
            className="@container relative flex items-center gap-2 rounded-full border border-white/60 bg-[#fff6e4]/95 py-1.5 pr-1.5 pl-4 shadow-lg backdrop-blur focus-within:ring-2 focus-within:ring-[#e4b579]"
          >
            <svg
              aria-hidden="true"
              className="@max-[14rem]:hidden"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#8d6343"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 11.5a9 8.5 0 0 1-12 8L3 21l1.5-5A9 8.5 0 1 1 21 11.5ZM8 11.5h.5m3.25 0h.5m3.25 0h.5" />
            </svg>
            <input
              type="text"
              aria-label="Spatial chat"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              maxLength={180}
              placeholder="Say something cozy..."
              className="peer min-w-0 flex-1 text-sm placeholder:text-[#866a52] focus:outline-none @max-[14rem]:placeholder:text-transparent"
            />
            {!chatInput && (
              <span aria-hidden="true" className="pointer-events-none absolute left-4 text-sm text-[#866a52] peer-focus:hidden @min-[14rem]:hidden">
                Chat
              </span>
            )}
            <button
              type="submit"
              aria-label="Send"
              className="grid size-9 cursor-pointer place-items-center rounded-full bg-[#325545] text-[#fff4d9] transition hover:bg-[#51705b]"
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
        {activeRoom.slug === "tavern" && !overlayOpen && <StyleSlider {...props} />}
      </div>
    </div>
  );
}
