"use client";

import { useVinyl } from "@/sdk/vinyl/player";
import { useHudUi } from "../../hud/HudUiContext";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useInteractions } from "../interactions/InteractionsProvider";
import { usePresence } from "../presence/PresenceProvider";

export function NowPlaying() {
  const { setActiveInteractableSlug, setActivePortalPrompt } = useInteractions();
  const { selfId } = usePresence();
  const { roomState } = useRoomTransport();
  const { spinning } = useHudUi();
  const {
    record,
    source,
    listening,
    soundMuted,
    musicVolume,
    updatePrefs,
    disco,
    audioStatus,
    retryAudio,
  } = useVinyl();
  if (!spinning) return null;

  const awaitingSong =
    disco &&
    selfId === "local-guest" &&
    !roomState["arcade-disco"]?.song &&
    !listening;
  const title = awaitingSong ? "Arcade Disco" : record.title;
  const percent = Math.round(musicVolume * 100);
  const retry =
    source === "ambient" && audioStatus === "unavailable" && !soundMuted;
  const caption = retry
    ? "Audio unavailable"
    : source === "ambient" && audioStatus === "retrying" && listening
      ? "Reconnecting…"
      : source === "ambient" && audioStatus === "awaiting-gesture" && listening
        ? "Tap to play"
        : listening
          ? "Now playing"
          : "Muted";
  const action = retry
    ? "Retry ambient audio"
    : (listening ? "Mute " : "Unmute ") +
      (disco ? "arcade music" : "record player");
  return (
    <div
      role="group"
      aria-label="Now playing in the room"
      className="pointer-events-auto flex min-w-0 max-w-[17rem] items-center rounded-full border border-[#e5bd79] bg-[#fff6e4]/95 p-1 shadow-lg backdrop-blur"
    >
      <button
        type="button"
        title={title}
        aria-label={
          awaitingSong
            ? "Open Arcade Disco"
            : `Open ${disco ? "Arcade Disco" : "Vinyl Record Player"} · ${title}`
        }
        onClick={() => {
          setActivePortalPrompt(null);
          setActiveInteractableSlug(disco ? "arcade-disco" : "record-player");
        }}
        className="flex h-10 min-w-0 cursor-pointer items-center gap-2 overflow-hidden rounded-full pr-2 pl-1 text-left hover:text-[#912f27] focus-visible:outline-[#912f27] max-[360px]:gap-1 max-[360px]:px-0.5 sm:gap-2.5 sm:pr-3"
      >
        <span
          aria-hidden="true"
          className={`platter-record pointer-events-none aspect-square max-h-8 shrink-0 max-sm:max-h-7 max-[360px]:max-h-6 ${listening ? "motion-safe:animate-[spin_4s_linear_infinite]" : "opacity-65"}`}
        >
          <span style={{ backgroundColor: record.labelColor }} />
        </span>
        <span className="min-w-0">
          <span
            aria-live="polite"
            className="block truncate text-[9px] leading-3 font-bold tracking-[0.14em] text-[#912f27] uppercase max-sm:hidden"
          >
            {retry ? caption : `${caption} · ${percent}%`}
          </span>
          <span className="block truncate font-serif text-sm leading-tight font-bold sm:text-[15px]">
            {title}
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label={action}
        title={`${soundMuted ? "Enable Cafe sound in Your character to listen" : action} · ${percent}%`}
        disabled={soundMuted}
        onClick={() => (retry ? retryAudio() : updatePrefs({ muted: listening }))}
        className={`grid h-10 shrink-0 cursor-pointer place-items-center rounded-full focus-visible:outline-[#912f27] disabled:cursor-default ${
          retry
            ? "bg-[#1b483b] px-3 text-sm font-bold text-[#fff6e4] hover:bg-[#325545]"
            : "w-10 text-[#1b483b] hover:bg-[#ebdcc4] max-[360px]:w-7"
        }`}
      >
        {retry ? (
          "Retry"
        ) : (
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M11 4 5.5 9H2v6h3.5l5.5 5z" fill="currentColor" />
            {listening && percent > 0 ? (
              <path
                d={
                  percent < 50
                    ? "M15 8a6 6 0 0 1 0 8"
                    : "M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"
                }
              />
            ) : (
              <path stroke="#912f27" d="m16 9 6 6m0-6-6 6" />
            )}
          </svg>
        )}
      </button>
    </div>
  );
}
