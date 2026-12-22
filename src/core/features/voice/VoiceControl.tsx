"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { MenuAction, MenuRule, MenuSheet, MenuTabs } from "@/sdk/Menu";
import { useHudUi } from "../../hud/HudUiContext";
import { hudEnamel, hudParchment, hudPill, hudPillAction } from "../../hudStyles";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useModeration } from "../moderation/ModerationProvider";
import { useNotifications } from "../notifications/NotificationsProvider";
import { usePresence } from "../presence/PresenceProvider";
import { MicIcon } from "./MicIcon";
import { avatarDistance, computeVoiceGain, VOICE_SILENCE_THRESHOLD } from "./proximityVoice";
import type { ProximityVoiceState } from "./useProximityVoice";
import { useVoice } from "./VoiceProvider";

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
        if (event.key !== " ") return;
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
  const { connected } = useRoomTransport();
  const { players, selfPlayer, tutorial } = usePresence();
  const { isBlocked } = useModeration();
  const { talkSlot, overlayOpen } = useHudUi();
  const [open, setOpen] = useState(false);
  const [tipDismissed, setTipDismissed] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const { setPttActive, stopMicTest, refreshOutputDevices, subscribeMicLevel } = voice;
  useEffect(() => {
    if (!open) return;
    const unsubscribeMic = subscribeMicLevel(setMicLevel);
    void refreshOutputDevices();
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
      unsubscribeMic();
      setMicLevel(0);
      setPttActive(false);
      stopMicTest();
    };
  }, [open, refreshOutputDevices, setPttActive, stopMicTest, subscribeMicLevel]);

  const micPercent = Math.round(Math.max(0, Math.min(1, micLevel)) * 100);
  const hasExplicitDefault = voice.outputDevices.some((d) => d.deviceId === "" || d.deviceId === "default");
  const hasSavedOutputInList = !voice.outputDeviceId || voice.outputDevices.some((d) => d.deviceId === voice.outputDeviceId);
  const selectedOutputValue = voice.outputDeviceId;

  const volumePercent = Math.round(voice.volume * 100);

  const showTip = !tipDismissed && !open && !voice.enabled && !voice.joining && connected &&
    !overlayOpen && tutorial.step === "done" &&
    Object.values(players).some((peer) =>
      peer.id !== selfPlayer.id && !isBlocked(peer) && peer.voiceEnabled && computeVoiceGain(
        avatarDistance(selfPlayer.position, peer.position),
        voice.isPeerMuted(peer.id), soundMuted, voice.muteAll, voice.volume,
      ) > VOICE_SILENCE_THRESHOLD,
    );

  const statusLabel = !voice.enabled
    ? "Voice"
    : voice.micTestActive
      ? "Testing mic"
      : voice.micMuted
      ? "Mic off"
      : voice.mode === "ptt"
        ? voice.pttActive ? "Talking" : voice.muteAll || soundMuted ? "PTT · Deafened" : "PTT · V"
        : voice.speaking
          ? "Talking"
          : voice.muteAll || soundMuted
            ? "Mic live · Deafened"
            : "Mic live";

  const audioCheckSection = (
    <>
      <MenuRule>Audio check</MenuRule>
      <div className="menu-row">
        <div className="min-w-0 flex-1">
          <strong>Microphone test</strong>
          <p className="menu-note">
            {voice.micTestActive
              ? micPercent >= 8
                ? "Mic is picking up audio"
                : "Speak into your mic to check level"
              : "Verify your mic without broadcasting"}
          </p>
        </div>
        <button
          type="button"
          className={voice.micTestActive ? "menu-action" : "menu-key"}
          aria-pressed={voice.micTestActive}
          onClick={() => {
            if (voice.micTestActive) {
              voice.stopMicTest();
            } else {
              void voice.startMicTest();
            }
          }}
        >
          {voice.micTestActive ? "Stop test" : "Test mic"}
        </button>
      </div>
      {(voice.micTestActive || voice.enabled) && (
        <div className="mt-1.5 mb-2 px-0.5">
          <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[var(--ink-soft)]">
            <span>Input level</span>
            <span className="font-mono">{micPercent}%</span>
          </div>
          <div
            role="meter"
            aria-label="Microphone input level"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={micPercent}
            aria-valuetext={`${micPercent}%`}
            className="h-2 w-full overflow-hidden rounded-full bg-[#38271b22]"
          >
            <div
              className="h-full rounded-full transition-[width] duration-75"
              style={{
                width: `${micPercent}%`,
                backgroundColor: micPercent >= 75 ? "#c87d2e" : "#2f6f5e",
              }}
            />
          </div>
        </div>
      )}
      {voice.micTestError && (
        <p role="alert" className="mt-1 text-xs font-semibold text-[#933529]">
          {voice.micTestError}
        </p>
      )}

      <div className="menu-row">
        <div className="min-w-0 flex-1">
          <strong>Output speaker</strong>
          <p className="menu-note">
            {soundMuted
              ? "Cafe sound is muted globally"
              : voice.outputSelectionSupported
                ? "Pick a speaker and play a test chime"
                : "Play a test chime on your system speaker"}
          </p>
        </div>
        <button
          type="button"
          className="menu-key"
          disabled={voice.testingSpeaker || soundMuted}
          onClick={() => void voice.testSpeaker()}
        >
          {voice.testingSpeaker ? "Playing…" : "Test speaker"}
        </button>
      </div>
      {voice.outputSelectionSupported && voice.outputDevices.length > 0 && (
        <div className="mt-1.5 mb-2">
          <select
            aria-label="Output speaker"
            value={selectedOutputValue}
            onChange={(event) => voice.setOutputDeviceId(event.target.value)}
            className="w-full rounded-lg border border-[#38271b33] bg-[#fffaf0] px-2.5 py-1.5 text-xs font-medium text-[#2c1e14] outline-none focus:border-[#2f6f5e]"
          >
            {!hasExplicitDefault && <option value="">System default speaker</option>}
            {!hasSavedOutputInList && (
              <option value={voice.outputDeviceId}>Saved speaker (reconnect or pick another)</option>
            )}
            {voice.outputDevices.map((device) => (
              <option key={device.deviceId || "default"} value={device.deviceId}>
                {device.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {voice.outputRoutingWarning && (
        <p role="alert" className="mt-1 text-xs font-semibold text-[#933529]">
          {voice.outputRoutingWarning}
        </p>
      )}
    </>
  );

  return (
    <div ref={panel} className="relative shrink-0">
      <button
        ref={trigger}
        type="button"
        data-testid="voice-trigger"
        aria-controls="voice-popover"
        aria-describedby={showTip ? "voice-tip" : undefined}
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

      {showTip && (
        // A directly referenced hidden description is still read. Hide its contents instead.
        <div id="voice-tip">
          <div className={`${hudParchment} pointer-events-auto absolute top-full right-1/2 z-10 mt-2 flex w-max translate-x-18 items-center rounded-2xl py-1 pr-1 pl-3.5 shadow-lg group-has-aria-expanded/hud:hidden group-has-[>[role=status]]/hud:hidden group-has-[[role=dialog],[role=listbox]]/hud:hidden`}>
            <span aria-hidden="true" className="absolute -top-1.5 right-[65px] size-3 rotate-45 border-t border-l border-[#e5bd79] bg-[#fff6e4]" />
            <div role="tooltip" className="text-xs leading-snug">
              <strong className="block font-serif text-sm text-[#325545]">Voice chat nearby</strong>
              Tap the mic to join in.
            </div>
            <button
              type="button"
              aria-label="Dismiss voice tip"
              className="ml-1 grid size-11 cursor-pointer place-items-center rounded-full hover:bg-[#ebdcc4] focus-visible:outline-2 focus-visible:outline-[#912f27]"
              onClick={() => {
                setTipDismissed(true);
                trigger.current?.focus();
              }}
            >
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>
        </div>
      )}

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
              {audioCheckSection}
              <div className="mt-3 flex justify-end">
                <MenuAction disabled={voice.joining} onClick={() => {
                  setTipDismissed(true);
                  void voice.joinVoice();
                }}>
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
                    onPointerDown={(event) => {
                      try {
                        event.currentTarget.setPointerCapture(event.pointerId);
                      } catch {
                        // Synthetic pointer events may not have a capturable pointerId
                      }
                      voice.setPttActive(true);
                    }}
                    onPointerUp={(event) => {
                      try {
                        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                          event.currentTarget.releasePointerCapture(event.pointerId);
                        }
                      } catch {
                        // ignore
                      }
                      voice.setPttActive(false);
                    }}
                    onPointerCancel={() => voice.setPttActive(false)}
                    onKeyDown={(event) => {
                      if (event.key === " ") {
                        event.preventDefault();
                        event.stopPropagation();
                        if (!event.repeat) voice.setPttActive(true);
                      }
                    }}
                    onKeyUp={(event) => {
                      if (event.key === " ") {
                        event.preventDefault();
                        event.stopPropagation();
                        voice.setPttActive(false);
                      }
                    }}
                    onBlur={() => voice.setPttActive(false)}
                  >
                    {voice.pttActive ? "Talking…" : "Hold to talk"}
                  </MenuAction>
                </div>
              )}

              {audioCheckSection}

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
