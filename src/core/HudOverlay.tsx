"use client";

// guardrail test
import React, { useState } from "react";
import { useWorldContext } from "./WorldProvider";
import { ModuleErrorBoundary } from "./ModuleErrorBoundary";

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
    updateProfile,
    sendChat,
  } = useWorldContext();

  const [chatInput, setChatInput] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(selfPlayer.name);

  const playerCount = Object.keys(players).length;
  const activeInteractable = roomInteractables.find(
    (i) => i.slug === activeInteractableSlug,
  );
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
    <div className="pointer-events-none fixed inset-0 z-50 flex flex-col justify-between p-4">
      {/* Top Bar */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="pointer-events-auto rounded-2xl border border-amber-200/20 bg-stone-950/80 px-4 py-2.5 text-amber-50 shadow-xl backdrop-blur">
          <div className="flex items-center gap-2.5">
            <span
              className={`h-2 w-2 rounded-full ${
                connected ? "bg-emerald-400" : "bg-amber-400"
              }`}
              title={connected ? "Connected to PartyKit" : "Local preview mode"}
            />
            <h1 className="text-sm font-semibold tracking-tight">
              {activeRoom.title}
            </h1>
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-200">
              {playerCount} {playerCount === 1 ? "guest" : "guests"}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-stone-400">
            {activeRoom.description}
          </p>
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
        <div className="pointer-events-auto flex items-center gap-2 rounded-2xl border border-amber-200/20 bg-stone-950/80 px-3.5 py-2 text-xs text-amber-50 shadow-xl backdrop-blur">
          {editingName ? (
            <form onSubmit={handleNameSave} className="flex items-center gap-1.5">
              <input
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                maxLength={24}
                autoFocus
                className="w-28 rounded-lg border border-amber-300/30 bg-stone-900 px-2 py-1 text-xs text-amber-50 outline-none focus:border-amber-400"
              />
              <button
                type="submit"
                className="cursor-pointer rounded-lg bg-amber-500 px-2 py-1 font-medium text-stone-950"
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
              className="cursor-pointer rounded-lg px-2 py-1 hover:bg-stone-800"
              title="Click to rename"
            >
              {selfPlayer.name}
            </button>
          )}
          <span className="text-stone-600">|</span>
          <span className="text-stone-400">WASD / Arrows to walk</span>
        </div>
      </div>

      {/* Center Interaction Modal (Interactable Overlay or Portal PR Prompt) */}
      <div className="flex flex-1 items-center justify-center">
        {ActiveOverlay && activeInteractable && (
          <div className="pointer-events-auto w-full max-w-md">
            <ModuleErrorBoundary moduleSlug={activeInteractable.slug} mode="ui">
              <ActiveOverlay
                slug={activeInteractable.slug}
                onClose={() => setActiveInteractableSlug(null)}
              />
            </ModuleErrorBoundary>
          </div>
        )}

        {activePortalPrompt && !ActiveOverlay && (
          <div className="pointer-events-auto w-full max-w-md rounded-2xl border border-amber-300/30 bg-stone-950/95 p-5 text-amber-50 shadow-2xl backdrop-blur">
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-base font-semibold">
                {activePortalPrompt.label} — Unbuilt Room
              </h2>
              <button
                type="button"
                onClick={() => setActivePortalPrompt(null)}
                className="cursor-pointer rounded-lg px-2 py-0.5 text-xs text-stone-400 hover:bg-stone-800 hover:text-amber-100"
              >
                Close
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-stone-300">
              This doorway leads to{" "}
              <code className="rounded bg-stone-800 px-1.5 py-0.5 text-amber-300">
                src/content/rooms/{activePortalPrompt.targetRoomSlug}/index.tsx
              </code>
              . Open a PR with your favorite coding agent to build it and it
              will auto-deploy live!
            </p>
            {activePortalPrompt.comingSoonPrompt && (
              <div className="mt-3 rounded-xl border border-amber-200/15 bg-stone-900/90 p-3 text-xs text-amber-100">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-amber-400">
                  Starter Agent Prompt
                </p>
                <p>{activePortalPrompt.comingSoonPrompt}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Row: Spatial Text Chat + Nearby Interactable Prompt */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        {/* Spatial Chat Box */}
        <div className="pointer-events-auto flex w-full max-w-sm flex-col rounded-2xl border border-amber-200/20 bg-stone-950/80 p-3 shadow-xl backdrop-blur">
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-stone-400">
            <span>Spatial Chat (within {hearingRadius}m)</span>
          </div>
          <div className="mb-2 flex max-h-36 flex-col gap-1 overflow-y-auto pr-1 text-xs">
            {spatialChat.length === 0 ? (
              <p className="text-stone-500">
                Say hello—nearby guests see your speech bubble in 3D.
              </p>
            ) : (
              spatialChat.slice(-12).map((m) => (
                <div
                  key={m.id}
                  style={{ opacity: Math.max(0.35, m.clarity) }}
                  className="leading-snug text-amber-50"
                >
                  <span className="font-semibold text-amber-300">
                    {m.senderName}:{" "}
                  </span>
                  <span>{m.text}</span>
                </div>
              ))
            )}
          </div>
          <form onSubmit={handleChatSubmit} className="flex gap-1.5">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              maxLength={180}
              placeholder="Say something cozy..."
              className="flex-1 rounded-xl border border-amber-200/20 bg-stone-900/90 px-3 py-1.5 text-xs text-amber-50 placeholder-stone-500 outline-none focus:border-amber-400"
            />
            <button
              type="submit"
              className="cursor-pointer rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 hover:bg-amber-400"
            >
              Send
            </button>
          </form>
        </div>

        {/* Nearby Interactable Prompt */}
        {nearestInteractable && !activeInteractableSlug && (
          <button
            type="button"
            onClick={() => setActiveInteractableSlug(nearestInteractable.slug)}
            className="pointer-events-auto cursor-pointer rounded-full border border-amber-300/40 bg-amber-500/95 px-4 py-2 text-xs font-semibold text-stone-950 shadow-xl hover:bg-amber-400"
          >
            [E] {nearestInteractable.promptLabel ?? nearestInteractable.title}
          </button>
        )}
      </div>
    </div>
  );
}
