import { useEffect, useRef, useState } from "react";
import { MenuAction, MenuRule, MenuSheet } from "@/sdk/Menu";
import { TapButton } from "../../TapButton";
import { hasSnowballs } from "../../../../party/protocol";
import { MenuSwitch } from "../../MenuSwitch";
import { SnowballButton } from "../../SnowballButton";
import { Sticker } from "../stickers/Sticker";
import { StickerPicker } from "../stickers/StickerPicker";
import { Portrait } from "../../avatars/CharacterPicker";
import { resolveAvatar } from "../../avatars/catalog";
import { hudPill, hudPillAction } from "../../hudStyles";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useDirectoryStore, type DirectoryContextValue } from "./DirectoryProvider";
import { useFollow } from "../follow/FollowProvider";
import { resolveBlockKey } from "../moderation/blockList";
import { useModeration } from "../moderation/ModerationProvider";
import { useVoice } from "../voice/VoiceProvider";
import { useMovement } from "../movement/MovementProvider";
import { usePresence } from "../presence/PresenceProvider";

type Guest = DirectoryContextValue["directory"]["guests"][number];

function Unread() {
  return (
    <span role="img" aria-label="Unread DM" className="absolute -top-1 -right-1 size-3.5 rounded-full border-2 border-[#fff2d3] bg-[#bd392d] shadow-sm" />
  );
}

function Thread({ peer, back }: { peer: Guest; back: () => void }) {
  const { directory: { markRead, sendDM } } = useDirectoryStore();
  const { blockGuest } = useModeration();
  const [draft, setDraft] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const last = peer.messages.at(-1);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
    if (last && last.senderId !== peer.id) setDraft((text) => text.trim() === last.text ? "" : text);
  }, [last, peer.id]);

  useEffect(() => {
    if (!peer.unread) return;
    function read() {
      if (!document.hidden) markRead(peer.id);
    }
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [markRead, peer.id, peer.unread]);

  return (
    <>
      <div className="flex items-center justify-between gap-2 border-b-3 border-double border-[var(--brass)] pb-2">
        <button className="menu-key" type="button" onClick={back}>← Guests</button>
        <span className="menu-caption text-[var(--berry)]">Private DM</span>
        <button
          type="button"
          data-testid="dm-block-button"
          aria-label={`Block ${peer.name}`}
          className="menu-key !border-[#bd392d]/45 !text-[#9a2b22] hover:!bg-[#fbe8e5]"
          onClick={() => {
            const key = resolveBlockKey(peer);
            if (key) blockGuest(key, peer.name);
            back();
          }}
        >
          Block
        </button>
      </div>
      <div ref={log} role="log" aria-label="Direct messages" className="my-3 flex max-h-[min(35dvh,18rem)] min-h-24 flex-col gap-2 overflow-y-auto overscroll-contain">
        {!last && <p className="menu-aside m-auto text-center">Only you and {peer.name} can read this conversation.</p>}
        {peer.messages.map((message) => (
          <p key={message.id} className={`max-w-[86%] rounded-xl px-3 py-2 wrap-anywhere ${message.senderId === peer.id
            ? "self-start rounded-bl-sm border border-[var(--hairline)] bg-[#fff9e7]"
            : "self-end rounded-br-sm bg-[var(--pine)] text-[#fff4d9]"}`}>
            {message.stickerId ? <Sticker id={message.stickerId} size={68} /> : message.text}
          </p>
        ))}
      </div>
      {peer.error && <p role="alert" className="mb-2 text-[var(--berry)]">{peer.error}</p>}
      <form
        className="menu-bar"
        style={{ gridTemplateColumns: "auto minmax(0, 1fr) auto" }}
        onSubmit={(event) => {
          event.preventDefault();
          if (draft.trim()) sendDM(peer.id, { text: draft.trim() });
        }}
      >
        <StickerPicker direct onSend={(stickerId) => sendDM(peer.id, { stickerId })} />
        <input autoFocus aria-label="Direct message" placeholder="Write a private message…" maxLength={180}
          value={draft} onChange={(event) => setDraft(event.target.value)} />
        <MenuAction type="submit" disabled={!draft.trim()}>Send</MenuAction>
      </form>
    </>
  );
}

interface ParticipantsProps {
  compact: boolean;
  open: boolean;
  thread?: string;
  onOpenChange: (open: boolean) => void;
  onThreadChange: (guestId: string | undefined) => void;
}

export function Participants({ compact, open, thread, onOpenChange, onThreadChange }: ParticipantsProps) {
  const { directory } = useDirectoryStore();
  const { players, selfId, selfPlayer, updateProfile } = usePresence();
  const { roomSlug, rooms, connected } = useRoomTransport();
  const { locateGuest } = useMovement();
  const { followingGuest, followGuest, stopFollowing } = useFollow();
  const {
    blockedGuests,
    isMaintainer,
    blockGuest,
    unblockGuest,
    optInGuest,
    optOutGuest,
    shadowMuteGuest,
    unmuteGuest,
    kickGuest,
    isBlocked,
    isPersonallyBlocked,
    isCommunityMuted,
    isOptedIn,
  } = useModeration();
  const voice = useVoice();
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const selfKey = directory.selfId ?? selfId;
  const online = !!directory.selfId;
  const allGuests: Guest[] = online ? directory.guests : Object.values(players).map((player) => ({
    ...player, roomSlug, playerId: player.id, messages: [], unread: false,
  }));
  const guests = allGuests.filter((guest) => guest.id === selfKey || !isBlocked(guest));
  const communityMutedHiddenGuests = allGuests.filter(
    (guest) =>
      guest.id !== selfKey &&
      !isPersonallyBlocked(guest) &&
      isCommunityMuted(guest) &&
      !isOptedIn(guest),
  );
  const peer = directory.guests.find((guest) => guest.id === thread && !isBlocked(guest));
  const unread = guests.some((guest) => guest.unread);
  const count = guests.length;
  const label = count === 1 ? "guest" : "guests";

  function close() {
    onOpenChange(false);
    trigger.current?.focus();
  }
  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!panel.current?.contains(event.target as Node)) onOpenChange(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        onOpenChange(false);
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
  }, [open, onOpenChange]);

  return (
    <div ref={panel} className="contents">
      <button
        ref={trigger}
        type="button"
        aria-controls="participants"
        aria-expanded={open}
        aria-label={`Participants · ${count} ${label} ${online ? "in world" : "in room"}${unread ? " · Unread DM" : ""}`}
        onClick={() => {
          onOpenChange(!open);
          onThreadChange(undefined);
        }}
        className={`${hudPill} ${hudPillAction} mr-auto shrink-0 gap-1.5 px-2 hover:brightness-110 sm:gap-2 sm:px-3.5`}
      >
        <span title={connected ? "Connected to PartyKit" : "Local preview mode"}
          className={`size-2 rounded-full ${online ? "bg-[#ffd37e] shadow-[0_0_7px_#ffd37e]" : "bg-[#b8b59b]"}`} />
        <svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <circle cx="9" cy="8" r="3.5" />
          <path d="M2 20v-1a7 5 0 0 1 14 0v1M16 5a3.4 3.4 0 0 1 0 6.5M18 14.5c3 .9 4 2.3 4 5" />
        </svg>
        <span data-testid="guest-count" className="font-mono text-base font-semibold tabular-nums">
          {count}<span className={`font-serif text-base ${compact ? "max-sm:sr-only" : "max-[450px]:sr-only"}`}> {label}</span>
        </span>
        {unread && <Unread />}
      </button>
      {open && (
        <MenuSheet
          id="participants" role="region" label="Participants"
          eyebrow={peer ? "Direct message" : online ? "Across all rooms" : "This room"}
          title={peer?.name ?? "Participants"}
          onClose={close}
          className="absolute top-2 left-0 z-20 col-span-full row-start-2 row-end-4 max-h-[calc(100%-16px)] w-[min(390px,100%)]"
        >
          {peer ? <Thread key={peer.id} peer={peer} back={() => onThreadChange(undefined)} /> : (
            <>
              {hasSnowballs(roomSlug) && (
                <MenuSwitch
                  label="Snowball play"
                  note="Pick one up at a pile, aim, then throw at a nearby guest."
                  checked={!selfPlayer.snowballsOff}
                  toggle={() => updateProfile({ snowballsOff: !selfPlayer.snowballsOff })}
                />
              )}
              <MenuRule><span className="font-mono">{count}</span> {label} here</MenuRule>
              <ul>
                {guests.map((guest) => {
                  const self = guest.id === (directory.selfId ?? selfId);
                  const room = rooms.find((room) => room.slug === guest.roomSlug);
                  const isFollowing = followingGuest?.id === guest.id;
                  const guestKey = resolveBlockKey(guest) ?? guest.id;
                  const mutedByRoom = !self && isCommunityMuted(guest);
                  return (
                    <li key={guest.id} className="menu-row flex-wrap">
                      <div className="grid shrink-0 place-items-center rounded-full border-2 bg-[#fff4d9]" style={{ borderColor: guest.color }}>
                        <Portrait small id={resolveAvatar(guest.avatarId)} />
                      </div>
                      <div className="min-w-36 flex-1">
                        <strong className="text-base">{guest.name}</strong>{self && <span className="menu-note"> (you)</span>}
                        <p className="menu-note">{room?.title ?? guest.roomSlug}</p>
                        <div className="flex flex-wrap gap-1">
                          {guest.followingYou && <span className="inline-block rounded-full bg-[#e0ebd9] px-2 py-0.5 text-xs font-semibold text-[#1b483b]">Following you</span>}
                          {guest.away && <span className="inline-block rounded-full bg-[#f5dfad] px-2 py-0.5 text-xs font-semibold text-[#76452b]">Away from tab</span>}
                          {mutedByRoom && <span className="inline-block rounded-full bg-[#efe4d0] px-2 py-0.5 text-xs font-semibold text-[#6d4b36]">Muted by room</span>}
                        </div>
                      </div>
                      {!self && (
                        <div className="flex basis-full flex-wrap items-center gap-1.5 sm:basis-auto sm:justify-end">
                          <MenuAction className="relative" disabled={!online} onClick={() => onThreadChange(guest.id)}>
                            DM{guest.unread && <Unread />}
                          </MenuAction>
                          <button
                            type="button"
                            className={isFollowing ? "menu-action" : "menu-key"}
                            aria-pressed={isFollowing}
                            disabled={!room}
                            onClick={() => {
                              if (isFollowing) stopFollowing();
                              else {
                                close();
                                followGuest(guest);
                              }
                            }}
                          >
                            {isFollowing ? "Following" : "Follow"}
                          </button>
                          <button type="button" className="menu-key" disabled={!room} onClick={() => {
                            close();
                            locateGuest(guest);
                          }}>Locate</button>
                          <button
                            type="button"
                            className={voice.isPeerMuted(guest.playerId) ? "menu-action" : "menu-key"}
                            aria-pressed={voice.isPeerMuted(guest.playerId)}
                            onClick={() => voice.toggleMutePeer(guest.playerId)}
                          >
                            {voice.isPeerMuted(guest.playerId) ? "Unmute voice" : "Mute voice"}
                          </button>
                          {guest.roomSlug === roomSlug && (
                            <SnowballButton target={players[guest.playerId]} close={close} />
                          )}
                          {online && guest.away && <TapButton guest={guest} directory={directory} />}
                          {mutedByRoom && (
                            <button
                              type="button"
                              data-testid={`opt-out-guest-${guestKey}`}
                              aria-label={`Muted by room · Hide ${guest.name} again`}
                              aria-pressed={true}
                              className="menu-key"
                              onClick={() => optOutGuest(guestKey, guest.name)}
                            >
                              Hide again
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid={`participant-block-${guest.id}`}
                            aria-label={`Block ${guest.name}`}
                            className="menu-key !border-[#bd392d]/45 !text-[#9a2b22] hover:!bg-[#fbe8e5]"
                            onClick={() => {
                              const key = resolveBlockKey(guest);
                              if (key) blockGuest(key, guest.name);
                            }}
                          >
                            Block
                          </button>
                          {isMaintainer && (
                            <>
                              <button
                                type="button"
                                data-testid={
                                  mutedByRoom
                                    ? `participant-mod-unmute-${guestKey}`
                                    : `participant-mod-shadow-mute-${guestKey}`
                                }
                                aria-label={
                                  mutedByRoom
                                    ? `Unmute ${guest.name} for room`
                                    : `Shadow-mute ${guest.name}`
                                }
                                className="menu-key !border-[#8a5a19]/50 !text-[#6b4410] hover:!bg-[#f7ebd4]"
                                onClick={() => {
                                  if (mutedByRoom) unmuteGuest(guestKey, guest.name);
                                  else shadowMuteGuest(guestKey, guest.name);
                                }}
                              >
                                {mutedByRoom ? "Unmute" : "Shadow-mute"}
                              </button>
                              <button
                                type="button"
                                data-testid={`participant-mod-kick-${guestKey}`}
                                aria-label={`Kick ${guest.name}`}
                                className="menu-key !border-[#bd392d]/60 !bg-[#fbe8e5]/70 !text-[#8f2219] hover:!bg-[#f7d6d1]"
                                onClick={() => kickGuest(guestKey, guest.name)}
                              >
                                Kick
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {communityMutedHiddenGuests.length > 0 && (
                <>
                  <MenuRule>Muted by room (<span className="font-mono">{communityMutedHiddenGuests.length}</span>)</MenuRule>
                  <ul aria-label="Muted by room" data-testid="community-muted-guests-list">
                    {communityMutedHiddenGuests.map((guest) => {
                      const guestKey = resolveBlockKey(guest) ?? guest.id;
                      const room = rooms.find((item) => item.slug === guest.roomSlug);
                      return (
                        <li key={guest.id} className="menu-row flex-wrap">
                          <div className="min-w-36 flex-1">
                            <strong className="text-base">{guest.name}</strong>
                            <p className="menu-note">
                              Muted by room{room ? ` · ${room.title}` : ""}
                            </p>
                          </div>
                          <div className="flex basis-full flex-wrap items-center gap-1.5 sm:basis-auto sm:justify-end">
                            <button
                              type="button"
                              data-testid={`opt-in-guest-${guestKey}`}
                              aria-label={`Muted by room · Opt in to show ${guest.name}`}
                              aria-pressed={false}
                              className="menu-key shrink-0"
                              onClick={() => optInGuest(guestKey, guest.name)}
                            >
                              Opt in to show
                            </button>
                            {isMaintainer && (
                              <>
                                <button
                                  type="button"
                                  data-testid={`muted-mod-unmute-${guestKey}`}
                                  aria-label={`Unmute ${guest.name} for room`}
                                  className="menu-key shrink-0 !border-[#8a5a19]/50 !text-[#6b4410] hover:!bg-[#f7ebd4]"
                                  onClick={() => unmuteGuest(guestKey, guest.name)}
                                >
                                  Unmute
                                </button>
                                <button
                                  type="button"
                                  data-testid={`muted-mod-kick-${guestKey}`}
                                  aria-label={`Kick ${guest.name}`}
                                  className="menu-key shrink-0 !border-[#bd392d]/60 !bg-[#fbe8e5]/70 !text-[#8f2219] hover:!bg-[#f7d6d1]"
                                  onClick={() => kickGuest(guestKey, guest.name)}
                                >
                                  Kick
                                </button>
                              </>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
              {blockedGuests.length > 0 && (
                <>
                  <MenuRule>Blocked (<span className="font-mono">{blockedGuests.length}</span>)</MenuRule>
                  <ul aria-label="Blocked guests" data-testid="blocked-guests-list">
                    {blockedGuests.map((entry) => (
                      <li key={entry.id} className="menu-row flex-wrap">
                        <div className="min-w-36 flex-1">
                          <strong className="text-base">{entry.name}</strong>
                          <p className="menu-note">Chat, voice, taps, and avatar hidden</p>
                        </div>
                        <button
                          type="button"
                          data-testid={`unblock-guest-${entry.id}`}
                          aria-label={`Unblock ${entry.name}`}
                          className="menu-key"
                          onClick={() => unblockGuest(entry.id)}
                        >
                          Unblock
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </MenuSheet>
      )}
    </div>
  );
}
