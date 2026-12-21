"use client";

import React from "react";
import { RecordPlayerAudio } from "@/sdk/vinyl/player";
import { GuestGuide } from "../GuestGuide";
import styles from "../HudOverlay.module.css";
import { hudMenuOpen } from "../features/movement/PlayerActions";
import { WelcomeCard } from "../WelcomeCard";
import { useFollow } from "../features/follow/FollowProvider";
import { useNotifications } from "../features/notifications/NotificationsProvider";
import { usePresence } from "../features/presence/PresenceProvider";
import { useServingsStore } from "../features/servings/ServingsProvider";
import { useRoomTransport } from "../transport/RoomTransportContext";
import { HudUiProvider, useHudUi } from "./HudUiContext";
import { HudSlot } from "./slots";

function releasePointerFocus(event: React.MouseEvent<HTMLDivElement>) {
  if (!event.detail || !(event.target instanceof Element)) return;
  const focused = document.activeElement;
  if (!event.target.closest("button") || !(focused instanceof HTMLButtonElement) || !event.currentTarget.contains(focused)) return;

  // Let React commit the menu state before releasing the clicked button or restored trigger.
  queueMicrotask(() => {
    if (document.activeElement === focused && !hudMenuOpen()) focused.blur();
  });
}

function HudGrid() {
  const { toast } = useNotifications();
  const { followingGuest } = useFollow();
  const { recoveringServing } = useServingsStore();
  const { overlayOpen, participantsOpen, updateNotice } = useHudUi();

  return (
    <div className="pointer-events-none absolute inset-0 z-50 grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto] [--hud-pad:0.75rem] pt-[calc(var(--hud-pad)+env(safe-area-inset-top))] pr-[calc(var(--hud-pad)+env(safe-area-inset-right))] pb-[calc(var(--hud-pad)+env(safe-area-inset-bottom))] pl-[calc(var(--hud-pad)+env(safe-area-inset-left))] text-[#452d21] sm:[--hud-pad:1.25rem] [@media(max-height:500px)]:[--hud-pad:0.5rem]">
      <div data-hud-controls onClick={releasePointerFocus} className="row-start-1 flex min-w-0 items-center gap-2 sm:gap-3">
        <HudSlot slot="top-bar" />
      </div>

      {!overlayOpen && !participantsOpen && !followingGuest && !recoveringServing && !updateNotice && (
        <GuestGuide />
      )}
      {toast && (
        <div role="status" className="absolute top-20 z-30 max-w-[90vw] justify-self-center rounded-full border border-[#f4d29a] bg-[#325545] px-4 py-2 text-sm font-bold text-[#fff5df] shadow-lg">
          {toast}
        </div>
      )}
      <HudSlot slot="status-banner" />

      <div className={`row-start-3 my-2 flex min-h-0 items-center justify-center ${overlayOpen ? "pointer-coarse:mb-0" : ""}`}>
        <HudSlot slot="center-overlay" />
      </div>

      <div data-hud-controls onClick={releasePointerFocus} className={`${styles.controls} row-start-4 grid grid-cols-[auto_minmax(0,1fr)] items-end gap-x-2 gap-y-1.5 sm:grid-cols-[minmax(12rem,1fr)_auto_minmax(12rem,1fr)] sm:pointer-coarse:grid-cols-[auto_minmax(10rem,280px)_minmax(0,1fr)] sm:pointer-coarse:gap-x-3`}>
        <HudSlot slot="bottom-bar" />
      </div>
    </div>
  );
}

export function HudShell() {
  const { selfPlayer } = usePresence();
  const { activeRoom } = useRoomTransport();
  if (!selfPlayer.name) return <WelcomeCard />;
  return (
    <div className="pointer-events-none absolute inset-0 z-50 flex flex-col-reverse lg:flex-row-reverse [@media(min-width:480px)_and_(max-height:500px)]:flex-row-reverse">
      <RecordPlayerAudio key={activeRoom.slug} />
      <div className={styles.hudViewport}>
        <HudUiProvider>
          <HudGrid />
        </HudUiProvider>
      </div>
    </div>
  );
}
