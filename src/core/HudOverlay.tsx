"use client";

import React, { useState } from "react";
import { useWorldContext } from "./WorldProvider";
import { ModuleErrorBoundary } from "./ModuleErrorBoundary";
import { useLiveVersion } from "./useLiveVersion";

export function HudOverlay() {
  const {
    activeRoom,
    rooms,
    roomInteractables,
    players,
    selfPlayer,
    connected,
    spatialChat,
    hearingRadius,
    nearestInteractable,
    activeInteractableSlug,
    setActiveInteractableSlug,
    activePortalPrompt,
    setActivePortalPrompt,
    switchRoom,
    reloadInPlace,
    updateProfile,
    sendChat,
  } = useWorldContext();

  const { updateNotice, dismissUpdate } = useLiveVersion();

  const [chatInput, setChatInput] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(selfPlayer.name);

  const playerCount = Object.keys(players).length;
  const activeInteractable = roomInteractables.find((i) => i.slug === activeInteractableSlug);
  const ActiveOverlay = activeInteractable?.Overlay;

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    sendChat(chatInput);
    setChatInput("");
  };

  const handleNameSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (nameDraft.trim()) {
      updateProfile({ name: nameDraft.trim() });
    }
    setEditingName(false);
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex flex-col justify-between p-3 text-[#452d21] sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="pointer-events-auto">
          <div
            title={activeRoom.description}
            className="flex w-fit items-center gap-2.5 rounded-full border border-white/60 bg-[#fff6e4]/95 py-1.5 pr-4 pl-1.5 shadow-lg backdrop-blur"
          >
            <span className="grid size-9 place-items-center rounded-full bg-[#325545] text-[#fff4d9]">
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
            <h1 className="font-serif text-base font-bold tracking-tight sm:text-lg">{activeRoom.title}</h1>
            <span className="flex items-center gap-1.5 border-l border-[#714027]/20 pl-2.5 text-xs font-medium">
              <span
                className={`size-2 rounded-full ${connected ? "bg-[#60814c]" : "bg-[#d4903b]"}`}
                title={connected ? "Connected to PartyKit" : "Local preview mode"}
              />
              {playerCount} {playerCount === 1 ? "guest" : "guests"}
            </span>
          </div>
          {rooms.length > 1 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {rooms.map((r) => (
                <button
                  key={r.slug}
                  type="button"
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
            </div>
          )}
        </div>

        {/* Profile & Controls */}
        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-white/60 bg-[#fff6e4]/95 px-2 py-1.5 text-sm font-medium shadow-lg backdrop-blur">
          {editingName ? (
            <form onSubmit={handleNameSave} className="flex items-center gap-1.5">
              <input
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                maxLength={24}
                autoFocus
                aria-label="Display name"
                className="w-28 rounded-lg border border-[#976542] px-2 py-1 text-xs"
              />
              <button
                type="submit"
                className="cursor-pointer rounded-lg bg-[#385340] px-2 py-1 font-medium text-[#fff6e4]"
              >
                Save
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setNameDraft(selfPlayer.name);
                setEditingName(true);
              }}
              className="cursor-pointer flex items-center gap-2 rounded-full px-2 py-1.5 hover:bg-[#ebdcc4]"
              title="Click to rename"
            >
              <span
                className="size-3 rounded-full border border-black/10"
                style={{ backgroundColor: selfPlayer.color }}
              />
              <span className="max-w-44 truncate">{selfPlayer.name}</span>
              <svg
                aria-hidden="true"
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 16 16 4a3 3 0 0 1 4 4L8 20l-5 1zM14 6l4 4" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Live Deploy Update Pill */}
      {updateNotice && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-auto mt-2 flex max-w-full items-center gap-2 self-center rounded-full border border-[#efd4af] bg-[#fff6e4]/95 py-1.5 pr-2 pl-3 text-xs text-[#452d21] shadow-lg backdrop-blur sm:self-end"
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
      <div className="flex min-h-0 flex-1 items-center justify-center">
        {ActiveOverlay && activeInteractable && (
          <div className="pointer-events-auto max-h-full w-full max-w-md overflow-y-auto">
            <ModuleErrorBoundary moduleSlug={activeInteractable.slug} mode="ui">
              <ActiveOverlay
                slug={activeInteractable.slug}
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

      {nearestInteractable && !activeInteractableSlug && (
        <button
          type="button"
          onClick={() => setActiveInteractableSlug(nearestInteractable.slug)}
          className="pointer-events-auto mb-3 self-center cursor-pointer rounded-full border border-[#f3d39c] bg-[#345042] px-4 py-2.5 text-sm font-medium whitespace-nowrap text-[#fff3d9] shadow-lg hover:bg-[#416b55] lg:absolute lg:bottom-6 lg:left-1/2 lg:mb-0 lg:-translate-x-1/2"
        >
          <kbd className="mr-1 rounded bg-[#fff1d8] px-1.5 py-0.5 text-[#345042]">E</kbd>{" "}
          {nearestInteractable.promptLabel ?? nearestInteractable.title}
        </button>
      )}
      <div className="flex min-h-0 items-end justify-between gap-3">
        <div className="pointer-events-auto flex max-h-full w-full max-w-[320px] flex-col gap-2">
          {spatialChat.length > 0 && (
            <div className="flex max-h-[min(9rem,20dvh)] flex-col gap-1 overflow-y-auto rounded-2xl bg-[#fff5e2]/95 px-4 py-3 text-xs shadow-lg backdrop-blur">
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
            className="flex items-center gap-2 rounded-full border border-white/60 bg-[#fff6e4]/95 py-1.5 pr-1.5 pl-4 shadow-lg backdrop-blur focus-within:ring-2 focus-within:ring-[#e4b579]"
          >
            <svg
              aria-hidden="true"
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
              className="min-w-0 flex-1 text-sm placeholder:text-[#866a52] focus:outline-none"
            />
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
        <div className="hidden items-center gap-1.5 rounded-full border border-white/20 bg-[#382318]/75 px-4 py-2.5 text-xs font-medium text-[#fff2d9] shadow-lg backdrop-blur md:flex">
          {["W", "A", "S", "D"].map((key) => (
            <kbd
              key={key}
              className="rounded-md border border-white/50 px-1.5 py-0.5 font-sans text-xs font-bold"
            >
              {key}
            </kbd>
          ))}
          <span className="ml-1">or arrows to walk</span>
        </div>
      </div>
    </div>
  );
}
