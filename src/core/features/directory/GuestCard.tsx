"use client";

import { useEffect, useRef } from "react";
import { MenuAction } from "@/sdk/Menu";
import { Portrait } from "../../avatars/CharacterPicker";
import { resolveAvatar } from "../../avatars/catalog";
import { TapButton } from "../../TapButton";
import { SnowballButton } from "../../SnowballButton";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useDirectoryStore } from "./DirectoryProvider";
import { useFollow } from "../follow/FollowProvider";
import { resolveBlockKey } from "../moderation/blockList";
import { useModeration } from "../moderation/ModerationProvider";
import { useMovement } from "../movement/MovementProvider";
import { usePresence } from "../presence/PresenceProvider";
import { useVoice } from "../voice/VoiceProvider";

export function GuestCard({ onOpenDM }: { onOpenDM: (guestId: string) => void }) {
  const { selectedGuestId, setSelectedGuestId, directory } = useDirectoryStore();
  const { players } = usePresence();
  const { roomSlug, rooms } = useRoomTransport();
  const { followingGuest, followGuest, stopFollowing } = useFollow();
  const { locateGuest } = useMovement();
  const {
    isMaintainer,
    blockGuest,
    shadowMuteGuest,
    unmuteGuest,
    kickGuest,
    isCommunityMuted,
    isOptedIn,
    optOutGuest,
  } = useModeration();
  const voice = useVoice();
  const card = useRef<HTMLElement>(null);

  const online = !!directory.selfId;
  const guest = selectedGuestId
    ? online
      ? directory.guests.find((g) => g.id === selectedGuestId)
      : players[selectedGuestId]
        ? { ...players[selectedGuestId], roomSlug, playerId: selectedGuestId, messages: [], unread: false, followingYou: false }
        : undefined
    : undefined;

  const hasGuest = !!guest;
  useEffect(() => {
    if (!hasGuest) return;
    function dismiss(event: PointerEvent) {
      const target = event.target as Node | null;
      if (!card.current?.contains(target)) setSelectedGuestId(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setSelectedGuestId(null);
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [hasGuest, setSelectedGuestId]);

  if (!guest) return null;

  const room = rooms.find((r) => r.slug === guest.roomSlug);
  const isFollowing = followingGuest?.id === guest.id;
  const roomPlayer = guest.roomSlug === roomSlug ? players[guest.playerId] : undefined;
  const mutedByRoom = isCommunityMuted(guest);
  const optedIn = isOptedIn(guest);
  const voiceMuted = voice.isPeerMuted(guest);

  return (
    <section
      ref={card}
      role="dialog"
      aria-label={`${guest.name} actions`}
      data-testid="guest-card"
      className="menu-sheet pointer-events-auto mb-2 w-[min(320px,calc(100vw-24px))] self-end"
    >
      <div className="flex items-center gap-3 border-b-3 border-double border-[#ce9b50] bg-linear-to-br from-[#14352e] via-[#245343] to-[#11332e] px-3.5 py-2.5 text-[#ffefd1]">
        <div
          className="grid shrink-0 place-items-center rounded-full border-2 bg-[#fff4d9]"
          style={{ borderColor: guest.color }}
        >
          <Portrait small id={resolveAvatar(guest.avatarId)} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="menu-caption text-[#f4ce88]">Guest</div>
          <h2 className="truncate font-serif text-lg leading-tight font-semibold tracking-tight">{guest.name}</h2>
          <p className="truncate text-xs text-[#f4e4c4]/85">
            {room?.title ?? guest.roomSlug}
            {roomPlayer?.heldItem ? ` · ${roomPlayer.heldItem}` : ""}
          </p>
        </div>
        <button
          type="button"
          aria-label="Close"
          title="Close"
          onClick={() => setSelectedGuestId(null)}
          className="menu-close shrink-0"
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.8">
            <path d="M3 3l10 10M3 13 13 3" />
          </svg>
        </button>
      </div>
      <div className="menu-paper !pt-3 !pb-3.5">
        {(guest.away || guest.followingYou || mutedByRoom) && (
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {guest.followingYou && (
              <span className="inline-block rounded-full bg-[#e0ebd9] px-2.5 py-0.5 text-xs font-semibold text-[#1b483b]">
                Following you
              </span>
            )}
            {guest.away && (
              <span className="inline-block rounded-full bg-[#f5dfad] px-2.5 py-0.5 text-xs font-semibold text-[#76452b]">
                Away from tab
              </span>
            )}
            {mutedByRoom && (
              <span className="inline-block rounded-full bg-[#efe4d0] px-2.5 py-0.5 text-xs font-semibold text-[#6d4b36]">
                Muted by room
              </span>
            )}
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          <MenuAction
            className="relative"
            disabled={!online}
            onClick={() => onOpenDM(guest.id)}
          >
            DM
            {guest.unread && (
              <span
                role="img"
                aria-label="Unread DM"
                className="absolute -top-1 -right-1 size-3.5 rounded-full border-2 border-[#fff2d3] bg-[#bd392d] shadow-sm"
              />
            )}
          </MenuAction>
          <button
            type="button"
            className={isFollowing ? "menu-action" : "menu-key"}
            aria-pressed={isFollowing}
            disabled={!room}
            onClick={() => {
              if (isFollowing) stopFollowing();
              else followGuest(guest);
              setSelectedGuestId(null);
            }}
          >
            {isFollowing ? "Stop" : "Follow"}
          </button>
          <button
            type="button"
            className="menu-key"
            disabled={!room}
            onClick={() => locateGuest(guest)}
          >
            Walk to
          </button>
        </div>
        <div className="mt-2 grid gap-2">
          <SnowballButton target={roomPlayer} close={() => setSelectedGuestId(null)} />
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className={`w-full ${voiceMuted ? "menu-action" : "menu-key"}`}
              aria-pressed={voiceMuted}
              onClick={() => voice.toggleMutePeer(guest)}
            >
              {voiceMuted ? "Unmute voice" : "Mute voice"}
            </button>
            <button
              type="button"
              data-testid="guest-card-block"
              aria-label={`Block ${guest.name}`}
              className="menu-key w-full !border-[#bd392d]/45 !text-[#9a2b22] hover:!bg-[#fbe8e5]"
              onClick={() => {
                const key = resolveBlockKey(guest);
                if (key) blockGuest(key, guest.name);
                setSelectedGuestId(null);
              }}
            >
              Block
            </button>
          </div>
          {mutedByRoom && optedIn && (
            <button
              type="button"
              data-testid="guest-card-community-mute-toggle"
              aria-pressed={true}
              className="menu-key w-full"
              onClick={() => {
                const key = resolveBlockKey(guest);
                if (!key) return;
                optOutGuest(key, guest.name);
                setSelectedGuestId(null);
              }}
            >
              Muted by room · Hide again
            </button>
          )}
          {isMaintainer && (
            <div
              data-testid="guest-card-maintainer-controls"
              className="grid grid-cols-2 gap-2 border-t border-[var(--hairline)] pt-2"
            >
              <button
                type="button"
                data-testid={mutedByRoom ? "guest-card-mod-unmute" : "guest-card-mod-shadow-mute"}
                aria-label={mutedByRoom ? `Unmute ${guest.name} for room` : `Shadow-mute ${guest.name}`}
                className="menu-key w-full !border-[#8a5a19]/50 !text-[#6b4410] hover:!bg-[#f7ebd4]"
                onClick={() => {
                  const key = resolveBlockKey(guest);
                  if (!key) return;
                  if (mutedByRoom) unmuteGuest(key, guest.name);
                  else shadowMuteGuest(key, guest.name, online ? guest.id : undefined);
                  setSelectedGuestId(null);
                }}
              >
                {mutedByRoom ? "Unmute" : "Shadow-mute"}
              </button>
              <button
                type="button"
                data-testid="guest-card-mod-kick"
                aria-label={`Kick ${guest.name}`}
                className="menu-key w-full !border-[#bd392d]/60 !bg-[#fbe8e5]/70 !text-[#8f2219] hover:!bg-[#f7d6d1]"
                onClick={() => {
                  const key = resolveBlockKey(guest);
                  if (!key) return;
                  kickGuest(key, guest.name, online ? guest.id : undefined);
                  setSelectedGuestId(null);
                }}
              >
                Kick
              </button>
            </div>
          )}
        </div>
        {online && guest.away && (
          <div className="mt-2.5 flex justify-end">
            <TapButton guest={guest} directory={directory} />
          </div>
        )}
      </div>
    </section>
  );
}
