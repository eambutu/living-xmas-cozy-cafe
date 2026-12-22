"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { MenuAction, MenuRule, MenuSheet, MenuTabs } from "@/sdk/Menu";
import { useHudUi } from "../../hud/HudUiContext";
import { hudEnamel, hudPill, hudPillAction } from "../../hudStyles";
import { useNotifications } from "../notifications/NotificationsProvider";
import type { ProximityVoiceState } from "./useProximityVoice";
import { useVoice } from "./VoiceProvider";

function MicIcon({ muted = false }) {
  return (
    <svg width="16" height="16" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="2" width="6" height="11" rx="3" />
      <path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" />
      {muted && <path d="M3 3l18 18" />}
    </svg>
  );
}

function MobilePushToTalk({ pttActive, setPttActive }: Pick<ProximityVoiceState, "pttActive" | "setPttActive">) {
  const hold = useRef<number | string | null>(null);
  const release = useCallback(() => {
    if (hold.current === null) return;
    hold.current = null;
    setPttActive(false);
  }, [setPttActive]);

  useEffect(() => {
    function onVisibilityChange() {
      if (document.hidden) release();
    }
    window.addEventListener("blur", release);
    window.addEventListener("pagehide", release);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("blur", release);
      window.removeEventListener("pagehide", release);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      release();
    };
  }, [release]);

  function endPointer(event: PointerEvent<HTMLButtonElement>) {
    if (hold.current === event.pointerId) release();
  }

  return (
    <button
      type="button"
      aria-label="Hold to talk"
      aria-pressed={pttActive}
      className={`${hudEnamel} ${hudPillAction} -my-1.5 -mr-1.5 hidden h-12 w-12 shrink-0 touch-none items-center justify-center gap-1 text-xs font-bold select-none [-webkit-touch-callout:none] aria-pressed:from-[#ad493a] aria-pressed:to-[#802d28] any-pointer-coarse:flex @min-[15rem]:w-28`}
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (event.button !== 0 || hold.current !== null) return;
        event.preventDefault();
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          return; // Don't open the mic if we can't follow the release.
        }
        hold.current = event.pointerId;
        setPttActive(true);
      }}
      onPointerMove={(event) => {
        // A chorded mouse sends pointermove, not pointerup, on the first release.
        if ((event.buttons & 1) === 0) endPointer(event);
      }}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
      onLostPointerCapture={endPointer}
      onKeyDown={(event) => {
        if (event.key !== " " && event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat || hold.current !== null) return;
        hold.current = event.key;
        setPttActive(true);
      }}
      onKeyUp={(event) => {
        if (hold.current === event.key) release();
      }}
      onBlur={release}
    >
      <MicIcon />
      <span className="hidden @min-[15rem]:inline">{pttActive ? "Talking…" : "Hold to talk"}</span>
    </button>
  );
}

export function VoiceControl() {
  const voice = useVoice();
  const { soundMuted } = useNotifications();
  const { talkSlot } = useHudUi();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const { setPttActive } = voice;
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
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
      setPttActive(false);
    };
  }, [open, setPttActive]);

  const volumePercent = Math.round(voice.volume * 100);

  const statusLabel = !voice.enabled
    ? "Voice"
    : voice.micMuted
      ? "Mic off"
      : voice.mode === "ptt"
        ? voice.pttActive ? "Talking" : voice.muteAll || soundMuted ? "PTT · Deafened" : "PTT · V"
        : voice.speaking
          ? "Talking"
          : voice.muteAll || soundMuted
            ? "Mic live · Deafened"
            : "Mic live";

  return (
    <div ref={panel} className="relative shrink-0">
      <button
        ref={trigger}
        type="button"
        data-testid="voice-trigger"
        aria-controls="voice-popover"
        aria-expanded={open}
        aria-label={voice.enabled ? `Proximity voice: ${statusLabel}` : "Proximity voice (off)"}
        onClick={() => setOpen((v) => !v)}
        className={`${hudPill} ${hudPillAction} shrink-0 gap-1.5 px-2.5 hover:brightness-110 sm:px-3`}
      >
        <span
          aria-hidden="true"
          className={`size-2 rounded-full ${
            !voice.enabled
              ? "bg-[#b8b59b]"
              : voice.speaking
                ? "bg-[#79ffe5] shadow-[0_0_8px_#79ffe5]"
                : voice.micMuted || voice.muteAll || soundMuted
                  ? "bg-[#f59e0b]"
                  : "bg-[#ffd37e]"
          }`}
        />
        <MicIcon muted={!voice.enabled || voice.micMuted} />
        <span className="max-sm:sr-only">{statusLabel}</span>
      </button>

      {talkSlot && !open && voice.enabled && voice.mode === "ptt" && !voice.micMuted && createPortal(
        <MobilePushToTalk pttActive={voice.pttActive} setPttActive={setPttActive} />,
        talkSlot,
      )}

      {open && (
        <MenuSheet
          id="voice-popover"
          role="region"
          label="Proximity Voice"
          eyebrow={voice.enabled ? "Opted in · Proximity" : "Off by default"}
          title="Proximity Voice"
          onClose={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
          className="pointer-events-auto z-30 max-h-[calc(100dvh-5.5rem)] max-sm:fixed max-sm:inset-x-3 max-sm:top-16 max-sm:w-auto sm:absolute sm:top-full sm:right-0 sm:mt-2 sm:w-[min(360px,92vw)]"
        >
          {!voice.enabled ? (
            <>
              <p className="menu-aside">
                Speak with nearby opted-in guests (fades out over {voice.hearingRadius}m). No audio is ever recorded or stored on the server.
              </p>
              <p className="menu-note mt-2">
                Voice uses peer-to-peer WebRTC (via Google STUN servers) between opted-in guests in the same room, which shares your network address with connected peers. Joining asks for microphone permission and keeps voice active as you move between rooms until you leave.
              </p>
              {voice.mode === "open" && !voice.micMuted && (
                <p className="menu-note mt-2 font-semibold text-[#933529]">
                  Saved mode is Open Mic (unmuted) — your microphone will transmit immediately after joining.
                </p>
              )}
              {voice.error && <p role="alert" className="mt-2 text-sm font-semibold text-[#933529]">{voice.error}</p>}
              <div className="mt-3 flex justify-end">
                <MenuAction disabled={voice.joining} onClick={() => void voice.joinVoice()}>
                  {voice.joining ? "Requesting mic…" : "Join Voice"}
                </MenuAction>
              </div>
            </>
          ) : (
            <>
              <MenuRule>Microphone mode</MenuRule>
              <MenuTabs label="Voice input mode">
                <button
                  type="button"
                  aria-pressed={voice.mode === "ptt"}
                  onClick={() => voice.setMode("ptt")}
                >
                  Push-to-Talk (V)
                </button>
                <button
                  type="button"
                  aria-pressed={voice.mode === "open"}
                  onClick={() => voice.setMode("open")}
                >
                  Open Mic
                </button>
              </MenuTabs>

              {voice.mode === "ptt" && (
                <div className="menu-row mt-2">
                  <div className="min-w-0 flex-1">
                    <strong>Hold to speak</strong>
                    <p className="menu-note any-pointer-coarse:hidden">Hold <kbd>V</kbd> on keyboard or press the button</p>
                    <p className="menu-note hidden any-pointer-coarse:block">Close this panel and hold the mic beside chat.</p>
                  </div>
                  <MenuAction
                    onPointerDown={() => voice.setPttActive(true)}
                    onPointerUp={() => voice.setPttActive(false)}
                    onPointerLeave={() => voice.setPttActive(false)}
                    onPointerCancel={() => voice.setPttActive(false)}
                  >
                    {voice.pttActive ? "Talking…" : "Hold to talk"}
                  </MenuAction>
                </div>
              )}

              <MenuRule>Safety &amp; audio</MenuRule>
              <label className="menu-row music-volume">
                Voice volume
                <input
                  type="range"
                  aria-label="Voice volume"
                  aria-valuetext={`${volumePercent}%`}
                  min={0}
                  max={100}
                  value={volumePercent}
                  onChange={(event) => voice.setVolume(event.currentTarget.valueAsNumber / 100)}
                  style={{ backgroundSize: `${volumePercent}% 6px, 100% 6px` }}
                />
                <span className="w-10 text-right font-mono text-[13px] font-semibold text-[var(--pine)]">
                  {volumePercent}%
                </span>
              </label>
              <div className="menu-row">
                <div className="min-w-0 flex-1">
                  <strong>Mute microphone</strong>
                  <p className="menu-note">Stop transmitting your voice</p>
                </div>
                <button
                  type="button"
                  className={voice.micMuted ? "menu-action" : "menu-key"}
                  aria-pressed={voice.micMuted}
                  onClick={() => voice.setMicMuted(!voice.micMuted)}
                >
                  {voice.micMuted ? "Mic muted" : "Mute mic"}
                </button>
              </div>
              <div className="menu-row">
                <div className="min-w-0 flex-1">
                  <strong>Mute all guests</strong>
                  <p className="menu-note">
                    {soundMuted ? "Cafe sound is muted globally" : "Silence all incoming voice in every room"}
                  </p>
                </div>
                <button
                  type="button"
                  className={voice.muteAll ? "menu-action" : "menu-key"}
                  aria-pressed={voice.muteAll}
                  onClick={() => voice.setMuteAll(!voice.muteAll)}
                >
                  {voice.muteAll ? "All muted" : "Mute all"}
                </button>
              </div>
              <div className="menu-row">
                <div className="min-w-0 flex-1">
                  <strong>Leave voice</strong>
                  <p className="menu-note">Disconnects mic and all voice peers immediately</p>
                </div>
                <button
                  type="button"
                  className="menu-key"
                  onClick={() => {
                    voice.leaveVoice();
                    setOpen(false);
                  }}
                >
                  Leave voice
                </button>
              </div>
            </>
          )}
        </MenuSheet>
      )}
    </div>
  );
}
