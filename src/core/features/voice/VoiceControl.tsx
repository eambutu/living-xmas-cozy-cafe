"use client";

import { useEffect, useRef, useState } from "react";
import { MenuAction, MenuRule, MenuSheet, MenuTabs } from "@/sdk/Menu";
import { hudPill, hudPillAction } from "../../hudStyles";
import { useNotifications } from "../notifications/NotificationsProvider";
import { useVoice } from "./VoiceProvider";

export function VoiceControl() {
  const voice = useVoice();
  const { soundMuted } = useNotifications();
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
        <svg width="16" height="16" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <rect x="9" y="2" width="6" height="11" rx="3" />
          <path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" />
          {(!voice.enabled || voice.micMuted) && <path d="M3 3l18 18" />}
        </svg>
        <span className="max-sm:sr-only">{statusLabel}</span>
      </button>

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
                    <p className="menu-note">Hold <kbd>V</kbd> on keyboard or press the button</p>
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
