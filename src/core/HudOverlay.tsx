"use client";

import { flushSync } from "react-dom";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useWorldContext } from "./WorldProvider";
import { MenuAction, MenuRule, MenuSheet } from "@/sdk/Menu";
import { CharacterPicker } from "./avatars/CharacterPicker";
import { WelcomeCard } from "./WelcomeCard";
import { GuestGuide, ThingsToTry } from "./GuestGuide";
import { ChatField, ChatText, chatCommand } from "./Mentions";
import { Participants } from "./Participants";
import { GuestCard } from "./GuestCard";
import { hudPill, hudPillAction } from "./hudStyles";
import { ModuleErrorBoundary } from "./ModuleErrorBoundary";
import { cafeStyles, useCafeStyle } from "@/sdk/style";
import { worldHour, worldTimeLabel } from "@/sdk/worldClock";
import { MusicVolumeSlider, useVinyl } from "@/sdk/vinyl/player";
import { useLiveVersion } from "./useLiveVersion";
import { EmoteBar } from "./EmoteBar";
import { StickerPicker } from "./StickerPicker";
import { hudMenuOpen, PlayerActions, WalkStick } from "./PlayerActions";
import styles from "./HudOverlay.module.css";

interface StyleControl {
  override: number | null;
  time: number | null;
  select: (key: "style" | "time", value: number | null) => void;
}

const repo = "eambutu/living-xmas-cozy-cafe";
const repoUrl = "https://github.com/" + repo;

const presets = [6.5, 10, 13, 17.5, 19, 23];

function WorldTime({ time, select }: Pick<StyleControl, "time" | "select">) {
  // WorldProvider already refreshes the HUD every second.
  const { serverNow } = useWorldContext();

  return (
    <div className="menu-row flex-wrap justify-between">
      <div>
        <label htmlFor="world-time">World time</label>
        <span className="menu-note block tabular-nums" data-testid="world-time">{worldTimeLabel(time ?? worldHour(serverNow()))}</span>
      </div>
      <select
        id="world-time"
        className="text-xs"
        value={time ?? "live"}
        onChange={(event) => select("time", event.target.value === "live" ? null : Number(event.target.value))}
      >
        <option value="live">Live (Chicago CT)</option>
        {time !== null && !presets.includes(time) && <option value={time}>{worldTimeLabel(time)}</option>}
        {presets.map(hour => <option key={hour} value={hour}>{worldTimeLabel(hour)}</option>)}
      </select>
    </div>
  );
}

function MenuSwitch({ label, note, checked, disabled, title, toggle }: {
  label: string;
  note: string;
  checked: boolean;
  disabled?: boolean;
  title?: string;
  toggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      title={title}
      disabled={disabled}
      onClick={toggle}
      className="menu-row group justify-between"
    >
      <span className="text-left">
        {label}
        <span className="menu-note block">{note}</span>
      </span>
      <span className="w-12 shrink-0 rounded-full bg-[#775342] p-[3px] shadow-inner group-aria-checked:bg-[var(--pine)] group-disabled:opacity-50">
        <span className="block size-5 rounded-full border border-[#edbb6c] bg-linear-to-br from-[#fff5c2] via-[#d59846] to-[#ffdf92] shadow-md transition-transform group-aria-checked:translate-x-[22px]" />
      </span>
    </button>
  );
}

function RoomMenu({ override, time, select, spinning }: StyleControl & { spinning: boolean }) {
  const { activeRoom, rooms, switchRoom, soundMuted, setSoundMuted, notifications } = useWorldContext();
  const [open, setOpen] = useState(false);
  const [copyLabel, setCopyLabel] = useState("Copy");
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const style = useCafeStyle();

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
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  async function copyRepo() {
    try {
      await navigator.clipboard.writeText(repoUrl);
      setCopyLabel("Copied");
    } catch {
      setCopyLabel("Select link to copy");
    }
  }

  return (
    // Let the sheet use the HUD grid between the room pill and chat, even when text wraps.
    <div ref={panel} className="contents">
      <h1 aria-labelledby="room-title" className={`min-w-11 ${spinning ? "max-w-[34vw] max-[520px]:shrink-0" : ""}`}>
        <button
          ref={trigger}
          type="button"
          aria-label="Menu"
          aria-describedby="room-title"
          title="Menu"
          aria-expanded={open}
          aria-controls="cafe-menu"
          onClick={() => {
            setOpen(!open);
            setCopyLabel("Copy");
          }}
          className={`${hudPill} ${hudPillAction} w-full text-left transition-[filter] hover:brightness-110 focus-visible:brightness-110 motion-reduce:transition-none`}
        >
          <svg aria-hidden="true" className="mx-2.5 shrink-0" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d={open ? "M6 6l12 12M18 6 6 18" : "M4 6h16M4 12h16M4 18h16"} />
          </svg>
          <span
            id="room-title"
            title={activeRoom.description}
            className={`line-clamp-2 pr-3 font-serif text-[clamp(13px,3.65vw,16px)] leading-[1.1] font-semibold tracking-tight text-balance wrap-anywhere sm:pr-4 sm:text-lg sm:leading-[1.1] ${spinning ? "max-[520px]:sr-only" : ""}`}
          >
            {activeRoom.title}
          </span>
        </button>
      </h1>
      {open && (
        <MenuSheet
          id="cafe-menu"
          role="region"
          title="Cafe menu"
          eyebrow="Hearth & Mug"
          onClose={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
          className="absolute top-2 left-0 z-20 col-span-full row-start-2 row-end-4 max-h-[calc(100%-16px)] w-[min(360px,100%)]"
        >
          <nav aria-label="Switch room">
            <MenuRule>Rooms</MenuRule>
            {rooms.map((room) => (
              <button
                key={room.slug}
                type="button"
                aria-current={room.slug === activeRoom.slug ? "location" : undefined}
                onClick={() => {
                  switchRoom(room.slug);
                  setOpen(false);
                  trigger.current?.focus();
                }}
                className="menu-row justify-between font-serif text-[17px] leading-tight font-semibold tracking-[-.01em]"
              >
                {room.title}
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d={room.slug === activeRoom.slug ? "M4 12l5 5L20 6" : "M9 6l6 6-6 6"} />
                </svg>
              </button>
            ))}
          </nav>
          <ThingsToTry onReplay={() => {
            setOpen(false);
            trigger.current?.focus();
          }} />
          <div>
            <MenuRule>Ambience</MenuRule>
            <WorldTime time={time} select={select} />
            <MenuSwitch
              label="Cafe sound"
              note="Notification chimes, effects and vinyl"
              checked={!soundMuted}
              title={soundMuted ? "Unmute cafe sound" : "Mute cafe sound"}
              toggle={() => setSoundMuted(!soundMuted)}
            />
            <MusicVolumeSlider />
            <MenuSwitch label="Browser Notifications" {...notifications} />
            {activeRoom.slug === "tavern" && (
              <label className="menu-row flex-wrap justify-between">
                Cafe style
                <select
                  value={override ?? "auto"}
                  onChange={(event) => select("style", event.target.value === "auto" ? null : Number(event.target.value))}
                  className="flex-[1_1_210px] text-xs"
                >
                  <option value="auto">Auto (CT){override === null && " · " + cafeStyles.find((s) => s.id === style)?.label}</option>
                  {cafeStyles.map(({ id, name }, i) => (
                    <option key={id} value={i}>{name}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div>
            <MenuRule>Controls</MenuRule>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px] leading-5 pointer-coarse:hidden [&_dt]:font-mono [&_dt]:text-xs [&_dt]:leading-5 [&_dt]:text-[var(--pine)]">
              <dt>WASD / arrows</dt><dd>Walk</dd>
              <dt>Drag</dt><dd>Look around with either mouse button or one finger</dd>
              <dt>Seated zoom</dt><dd>Scroll, pinch or press + / −</dd>
              <dt>Double-click</dt><dd>Reset pan and zoom on empty scenery</dd>
              <dt>E / Q</dt><dd>Use primary / hovered target</dd>
              <dt>B</dt><dd>Open nearby object</dd>
              <dt>F</dt><dd>Pick up, sip or eat</dd>
              <dt>R</dt><dd>Start or put away your seated activity</dd>
              <dt>Space</dt><dd>Stand up</dd>
              <dt>/</dt><dd>Show chat commands</dd>
              <dt>Enter</dt><dd>Focus chat, send or return to walking</dd>
              <dt>1 – 9</dt><dd>Play an emote from the smile menu</dd>
              <dt>Touch</dt><dd>Drag the stick and tap objects</dd>
            </dl>
            <dl className="hidden grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px] leading-5 pointer-coarse:grid [&_dt]:font-mono [&_dt]:text-xs [&_dt]:leading-5 [&_dt]:text-[var(--pine)]">
              <dt>Joystick</dt><dd>Drag to walk</dd>
              <dt>Drag</dt><dd>Look around with one finger</dd>
              <dt>Pinch</dt><dd>Zoom in and out when seated</dd>
              <dt>Double-tap</dt><dd>Reset pan and zoom on empty scenery</dd>
              <dt>Tap prompts</dt><dd>Use nearby objects, sit or order</dd>
            </dl>
          </div>
          <div className="menu-note mt-4 border-t-3 border-double border-[var(--brass)] pt-2">
            <div className="flex items-center justify-between gap-2">
              <a href={repoUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#295440] hover:underline">
                Open-world repo on GitHub <span aria-hidden="true">↗</span>
              </a>
              <MenuAction onClick={copyRepo} aria-live="polite">{copyLabel}</MenuAction>
            </div>
            <p className="mt-1 leading-relaxed">Point your coding agent at <code className="block select-all wrap-anywhere">{repo}</code></p>
          </div>
        </MenuSheet>
      )}
    </div>
  );
}

function NowPlaying() {
  const { setActiveInteractableSlug, setActivePortalPrompt } = useWorldContext();
  const { record, source, listening, soundMuted, musicVolume, updatePrefs } = useVinyl();
  const percent = Math.round(musicVolume * 100);
  // YouTube's native controls can pause the local video independently.
  const caption = source === "youtube" ? "Room platter" : "Now playing";
  const action = listening ? "Mute record player" : "Unmute record player";
  return (
    <div
      role="group"
      aria-label="Now playing in the room"
      className="pointer-events-auto flex min-w-0 max-w-[17rem] items-center rounded-full border border-white/60 bg-[#fff6e4]/95 p-1 shadow-lg backdrop-blur"
    >
      <button
        type="button"
        title={record.title}
        aria-label={`Open Vinyl Record Player · ${record.title}`}
        onClick={() => {
          setActivePortalPrompt(null);
          setActiveInteractableSlug("record-player");
        }}
        className="flex h-10 min-w-0 cursor-pointer items-center gap-2 rounded-full pr-2 pl-1 text-left hover:text-[#912f27] focus-visible:outline-[#912f27] sm:gap-2.5 sm:pr-3"
      >
        <span
          aria-hidden="true"
          className={`platter-record aspect-square max-h-8 shrink-0 max-sm:max-h-7 ${listening ? "motion-safe:animate-[spin_4s_linear_infinite]" : "opacity-65"}`}
        >
          <span style={{ backgroundColor: record.labelColor }} />
        </span>
        <span className="min-w-0">
          <span className="block text-[9px] leading-3 font-bold tracking-[0.14em] text-[#912f27] uppercase max-sm:hidden">
            {listening ? caption : "Muted"} · {percent}%
          </span>
          <span className="block truncate font-serif text-sm leading-tight font-bold sm:text-[15px]">{record.title}</span>
        </span>
      </button>
      <button
        type="button"
        aria-label={action}
        title={`${soundMuted ? "Enable Cafe sound in the Cafe menu to listen" : action} · ${percent}%`}
        disabled={soundMuted}
        onClick={() => updatePrefs({ muted: listening })}
        className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-[#1b483b] hover:bg-[#ebdcc4] focus-visible:outline-[#912f27] disabled:cursor-default"
      >
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M11 4 5.5 9H2v6h3.5l5.5 5z" fill="currentColor" />
          {listening && percent > 0 ? (
            <path d={percent < 50 ? "M15 8a6 6 0 0 1 0 8" : "M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"} />
          ) : <path stroke="#912f27" d="m16 9 6 6m0-6-6 6" />}
        </svg>
      </button>
    </div>
  );
}

function releasePointerFocus(event: React.MouseEvent<HTMLDivElement>) {
  if (!event.detail || !(event.target instanceof Element)) return;
  const focused = document.activeElement;
  if (!event.target.closest("button") || !(focused instanceof HTMLButtonElement) || !event.currentTarget.contains(focused)) return;

  // Let React commit the menu state before releasing the clicked button or restored trigger.
  queueMicrotask(() => {
    if (document.activeElement === focused && !hudMenuOpen()) focused.blur();
  });
}

export function HudOverlay(props: StyleControl) {
  const { selfPlayer } = useWorldContext();
  return selfPlayer.name ? <GuestHud {...props} /> : <WelcomeCard />;
}

function GuestHud(props: StyleControl) {
  const {
    activeRoom,
    recoveringServing,
    abandonServing,
    roomInteractables,
    ideaIntake,
    worldFeed,
    nowTick,
    toast,
    spatialChat,
    hearingRadius,
    overlaySection,
    overlayStationId,
    panelOnLeft,
    activeInteractableSlug,
    setActiveInteractableSlug,
    activePortalPrompt,
    setActivePortalPrompt,
    reloadInPlace,
    setWorking,
    sendChat,
    followingGuest,
    stopFollowing,
    setSelectedGuestId,
  } = useWorldContext();

  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [dmThread, setDmThread] = useState<string>();

  const { updateNotice, dismissUpdate } = useLiveVersion();
  const { enabled, playback } = useVinyl();
  const spinning = enabled && playback.isPlaying;

  const [chatInput, setChatInput] = useState("");
  const chatField = useRef<HTMLInputElement>(null);
  const focusChat = useCallback((commands = false) => {
    const input = chatField.current;
    if (!input) return;
    if (commands && !input.value) {
      flushSync(() => setChatInput("/"));
    }
    input.focus();
  }, []);
  const chatLog = useRef<HTMLDivElement>(null);
  const lastMessage = spatialChat.at(-1)?.id;
  function showLatest() {
    const log = chatLog.current;
    if (log) log.scrollTop = log.scrollHeight;
  }
  useEffect(showLatest, [lastMessage]);

  const activeInteractable = [ideaIntake, worldFeed].find(item => item?.slug === activeInteractableSlug)
    ?? roomInteractables.find(item => item.slug === activeInteractableSlug);
  const ActiveOverlay = activeInteractable?.Overlay;
  const overlayOpen = !!(ActiveOverlay || activePortalPrompt);

  const submitChat = (text: string) => {
    const command = chatCommand(text);
    if (command) {
      const factory = command.target === "worldFeed";
      const target = { worldFeed, ideaIntake }[command.target];
      const menuBusy = overlayOpen || (factory && !!document.querySelector('[role="dialog"]'));
      if (menuBusy || !target?.Overlay) {
        const unavailable = factory ? "World Feed is unavailable." : "Idea Drop is unavailable.";
        chatField.current?.setCustomValidity(menuBusy ? "Close the current menu first." : unavailable);
        chatField.current?.reportValidity();
        chatField.current?.setCustomValidity("");
        return;
      }
      setActiveInteractableSlug(target.slug, command.section ?? command.draft);
      setChatInput("");
    } else if (text.trim()) {
      if (text.trim() !== "/") sendChat(text);
      setChatInput("");
    }
    chatField.current?.blur();
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-50 grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto] [--hud-pad:0.75rem] pt-[calc(var(--hud-pad)+env(safe-area-inset-top))] pr-[calc(var(--hud-pad)+env(safe-area-inset-right))] pb-[calc(var(--hud-pad)+env(safe-area-inset-bottom))] pl-[calc(var(--hud-pad)+env(safe-area-inset-left))] text-[#452d21] sm:[--hud-pad:1.25rem] [@media(max-height:500px)]:[--hud-pad:0.5rem]">
      <div data-hud-controls onClick={releasePointerFocus} className="row-start-1 flex min-w-0 items-center gap-2 sm:gap-3">
        <RoomMenu {...props} spinning={spinning} />
        <Participants
          compact={spinning}
          open={participantsOpen}
          thread={dmThread}
          onOpenChange={setParticipantsOpen}
          onThreadChange={setDmThread}
        />
        {spinning && <NowPlaying />}
        <CharacterPicker compact={spinning} />
      </div>

      {!overlayOpen && !participantsOpen && !followingGuest && !recoveringServing && !updateNotice && (
        <GuestGuide />
      )}
      {toast && (
        <div role="status" className="absolute top-20 z-30 max-w-[90vw] justify-self-center rounded-full border border-[#f4d29a] bg-[#325545] px-4 py-2 text-sm font-bold text-[#fff5df] shadow-lg">
          {toast}
        </div>
      )}
      {followingGuest && (
        <div
          role="status"
          aria-live="polite"
          data-testid="following-pill"
          className="pointer-events-auto row-start-2 mt-2 flex max-w-[min(92vw,24rem)] items-center gap-2 justify-self-center rounded-full border border-[#e5bd79] bg-[#fff6e4]/95 py-1 pr-1.5 pl-3.5 text-sm font-medium text-[#452d21] shadow-lg backdrop-blur"
        >
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[#36624d]" />
          <span className="truncate">
            Following <strong className="font-serif font-semibold">{followingGuest.name}</strong>
          </span>
          <span aria-hidden="true" className="text-[#ab7840]">·</span>
          <button
            type="button"
            onClick={stopFollowing}
            className="min-h-8 shrink-0 cursor-pointer rounded-full bg-[#325545] px-3 py-1 text-xs font-semibold text-[#fff4d9] transition hover:bg-[#416b55] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#912f27]"
          >
            Stop
          </button>
        </div>
      )}
      {recoveringServing && (
        <div role="status" className="row-start-2 mt-2 flex items-center gap-2 justify-self-center rounded-3xl bg-[#fff6e4] py-1 pr-1 pl-3 text-xs shadow-lg">
          Reconnecting to confirm your treat…
          <button
            type="button"
            className="pointer-events-auto min-h-10 shrink-0 cursor-pointer rounded-full bg-[#325545] px-3 font-semibold text-[#fff4d9]"
            onClick={abandonServing}
          >
            Leave treat behind
          </button>
        </div>
      )}
      {!recoveringServing && updateNotice && (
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
      <div className={`row-start-3 my-2 flex min-h-0 items-center justify-center ${overlayOpen ? "pointer-coarse:mb-0" : ""}`}>
        {ActiveOverlay && activeInteractable && (
          <div data-overlay={activeInteractable.slug} data-section={activeInteractable === ideaIntake ? undefined : overlaySection} className={`pointer-events-auto max-h-[min(100%,45dvh)] w-full self-end overflow-y-auto overscroll-contain rounded-3xl shadow-2xl has-[>.menu-sheet]:flex has-[>.menu-sheet]:overflow-visible has-[>.menu-sheet]:rounded-[7px] [&>.menu-sheet]:max-h-full [&>.menu-sheet]:w-full max-sm:has-[>.menu-sheet]:max-h-[min(100%,68dvh)] pointer-coarse:self-end pointer-coarse:has-[>.menu-sheet]:max-h-[min(100%,85dvh)] pointer-coarse:has-[>.menu-sheet]:rounded-t-2xl pointer-coarse:has-[>.menu-sheet]:rounded-b-lg sm:max-h-full sm:max-w-[min(50vw,24rem)] sm:self-center sm:pointer-coarse:self-end [@media(pointer:coarse)_and_(max-height:500px)]:has-[>.menu-sheet]:max-h-full ${panelOnLeft ? "sm:mr-auto" : "sm:ml-auto"}`}>
            <ModuleErrorBoundary moduleSlug={activeInteractable.slug} mode="ui">
              <ActiveOverlay
                slug={activeInteractable.slug}
                section={overlaySection}
                stationId={overlayStationId}
                setWorking={activeInteractable.workstation ? (working) => setWorking(activeInteractable, working) : undefined}
                onClose={() => setActiveInteractableSlug(null)}
              />
            </ModuleErrorBoundary>
          </div>
        )}

        {activePortalPrompt && !ActiveOverlay && (
          <MenuSheet
            title={`${activePortalPrompt.label} — Unbuilt Room`}
            eyebrow="Beyond the tavern"
            onClose={() => setActivePortalPrompt(null)}
            className="max-h-full w-full max-w-md pointer-coarse:self-end"
          >
            <p>This doorway leads to</p>
            <code className="my-2 block select-all text-[13px] text-[var(--pine)]">
              src/content/rooms/{activePortalPrompt.targetRoomSlug}/index.tsx
            </code>
            <p>Open a PR with your favorite coding agent to build it and it will auto-deploy live!</p>
            {activePortalPrompt.comingSoonPrompt && (
              <>
                <MenuRule>Starter Agent Prompt</MenuRule>
                <p className="select-all">{activePortalPrompt.comingSoonPrompt}</p>
              </>
            )}
          </MenuSheet>
        )}

        {!overlayOpen && (
          <GuestCard
            onOpenDM={(guestId) => {
              setSelectedGuestId(null);
              setDmThread(guestId);
              setParticipantsOpen(true);
            }}
          />
        )}
      </div>

      <div data-hud-controls onClick={releasePointerFocus} className={`${styles.controls} row-start-4 grid grid-cols-[auto_minmax(0,1fr)] items-end gap-x-2 gap-y-1.5 sm:grid-cols-[minmax(12rem,1fr)_auto_minmax(12rem,1fr)] sm:pointer-coarse:grid-cols-[auto_minmax(10rem,280px)_minmax(0,1fr)] sm:pointer-coarse:gap-x-3`}>
        <PlayerActions focusChat={focusChat} />
        {!overlayOpen && <WalkStick key={activeRoom.slug} />}
        <div className={`${styles.chat} group relative col-span-2 row-start-3 min-w-0 sm:col-span-1 sm:col-start-1 sm:row-start-1 sm:max-w-[280px] sm:pointer-coarse:col-start-2 ${overlayOpen ? "pointer-coarse:hidden" : "max-sm:[--chat-gap:134px]"}`}>
          <div
            // Let messages sit beside the 280px picker when there is room,
            // so they clear the top bar on short landscape phones.
            className={`absolute inset-x-0 bottom-full max-[480px]:group-has-[#emote-bar]:bottom-[calc(100%+10.25rem)] sm:group-has-[#emote-bar]:bottom-[calc(100%+10.25rem)] min-[480px]:max-sm:group-has-[#emote-bar]:left-[292px] mb-[var(--chat-gap,0.5rem)] max-h-[min(9rem,20dvh)] flex-col gap-1 overflow-hidden text-xs group-has-[.chat-focus:focus-within]:pointer-events-auto group-has-[.chat-focus:focus-within]:flex group-has-[.chat-focus:focus-within]:rounded-2xl group-has-[.chat-focus:focus-within]:bg-[#fff5e2]/95 group-has-[.chat-focus:focus-within]:p-3 ${!spatialChat.length ? "hidden group-has-[input[aria-controls]]:invisible" : overlayOpen ? "hidden" : "flex"}`}
          >
            <div className="hidden flex-wrap items-baseline justify-between gap-x-2 font-semibold text-[#446348] group-has-[.chat-focus:focus-within]:flex">
              <span>Nearby · {hearingRadius}m</span>
              <span id="chat-command-tip" className="font-normal text-[#866a52] group-has-[input[aria-controls]]:hidden">Type / for commands</span>
            </div>
            {spatialChat.length > 0 && (
              <div
                ref={chatLog}
                role="log"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === " " || event.key.startsWith("Arrow")) event.stopPropagation();
                }}
                aria-label="Nearby spatial chat"
                className="chat-focus flex flex-col gap-1 overflow-hidden group-has-[.chat-focus:focus-within]:overflow-y-auto"
              >
                {spatialChat.slice(-12).map((m, i, messages) => {
                  const age = nowTick - m.timestamp;
                  const recent = i >= messages.length - 2 && age < 9000;
                  const action = m.kind === "action";
                  return (
                    <div
                      key={m.id}
                      data-chat-kind={action ? "action" : "chat"}
                      style={{ "--clarity": Math.max(0.35, m.clarity) } as React.CSSProperties}
                      className={`w-fit rounded-2xl px-3 py-1.5 leading-snug wrap-anywhere transition-opacity duration-1000 group-has-[.chat-focus:focus-within]:block group-has-[.chat-focus:focus-within]:bg-transparent group-has-[.chat-focus:focus-within]:p-0 group-has-[.chat-focus:focus-within]:opacity-(--clarity) ${action ? "bg-[#fff5e2]/85 italic text-[#6d4f3c]" : "bg-[#fff5e2]/95"} ${recent ? "" : "hidden"} ${age >= 7000 ? "opacity-0" : "opacity-(--clarity)"}`}
                    >
                      {action ? (
                        <>
                          <span className="font-semibold text-[#7b4c33]">{m.senderName}</span> {m.text}
                        </>
                      ) : (
                        <>
                          <span className="font-semibold text-[#8b4931]">{m.senderName}: </span>
                          <ChatText message={m} />
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submitChat(chatInput);
            }}
            title={`Spatial Chat (within ${hearingRadius}m)`}
            className="@container pointer-events-auto relative flex items-center gap-2 rounded-full border border-white/60 bg-[#fff6e4]/95 p-1 shadow-lg backdrop-blur focus-within:ring-2 focus-within:ring-[#e4b579]"
          >
            <div key={activeRoom.slug} className="flex shrink-0 items-center">
              <EmoteBar />
              <StickerPicker onSend={(stickerId) => sendChat({ stickerId })} />
            </div>
            <ChatField field={chatField} value={chatInput} onChange={setChatInput}
              onFocus={showLatest} onRunCommand={submitChat} />
            {!chatInput && (
              <span aria-hidden="true" className="pointer-events-none absolute left-[88px] text-sm text-[#866a52] peer-focus:hidden sm:@min-[14rem]:pointer-fine:hidden">
                Chat
              </span>
            )}
            {chatInput && (
              <button
                type="submit"
                aria-label="Send"
                className="chat-focus grid size-9 cursor-pointer place-items-center rounded-full bg-[#325545] text-[#fff4d9] transition hover:bg-[#51705b]"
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
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
