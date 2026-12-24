"use client";

import { useEffect, useRef, useState } from "react";
import { useGitHubAuth } from "@/sdk/githubAuth";
import { MenuAction, MenuRule, MenuSheet } from "@/sdk/Menu";
import { FactoryUpdates, useFactoryUpdates } from "../../FactoryUpdates";
import { ThingsToTry } from "../../GuestGuide";
import { useHudUi } from "../../hud/HudUiContext";
import { HudSlot } from "../../hud/slots";
import { hudPill, hudPillAction } from "../../hudStyles";
import { hudMenuOpen } from "../movement/PlayerActions";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useDirectoryStore } from "../directory/DirectoryProvider";
import { useInteractions } from "../interactions/InteractionsProvider";
import { useMovement } from "../movement/MovementProvider";
import { RoomMap } from "./RoomMap";
import styles from "./RoomMap.module.css";

const menuSummary = "cursor-pointer py-2.5 font-semibold text-[var(--pine)] marker:text-[var(--brass)]";
const sheetPosition = "absolute top-2 left-0 z-20 col-span-full row-start-2 row-end-4 max-h-[calc(100%-16px)]";

function GitHubSignOut() {
  const { signedIn, signingOut, signOut } = useGitHubAuth();
  const [failed, setFailed] = useState(false);
  if (!signedIn) return null;
  return (
    <div className="border-t border-[var(--hairline)]">
      <button type="button" className="menu-row text-sm font-semibold text-[var(--pine)]" disabled={signingOut}
        onClick={async () => {
          setFailed(false);
          setFailed(!await signOut());
        }}>
        {signingOut ? "Signing out…" : "Sign out of GitHub"}
      </button>
      {failed && <p role="alert" className="menu-note">Couldn’t sign out. Your GitHub account is still connected.</p>}
    </div>
  );
}

export function RoomMenu() {
  const { activeRoom, rooms } = useRoomTransport();
  const { switchRoom, firstPerson, toggleFirstPerson, pendingHeadTurns } = useMovement();
  const { ideaIntake, worldFeed } = useInteractions();
  const { setSelectedGuestId } = useDirectoryStore();
  const { spinning, chatInput, overlayOpen, activeInteractable, focusChat } = useHudUi();
  const hasDraft = !!chatInput && chatInput !== "/";
  const onCommands = activeInteractable?.Overlay && activeInteractable === ideaIntake
    ? undefined
    : () => {
        setSelectedGuestId(null);
        focusChat(true);
      };
  const factory = useFactoryUpdates();
  const { unreadCount } = factory;
  const [view, setView] = useState<"menu" | "list" | "map" | null>(null);
  const open = view !== null;
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  function close() {
    setView(null);
    trigger.current?.focus();
  }

  function travel(slug: string) {
    switchRoom(slug);
    close();
  }

  useEffect(() => {
    function cameraKey(event: KeyboardEvent) {
      const key = event.key.toLowerCase();
      if (key !== "f" && !(firstPerson && (key === "," || key === "."))) return;
      if (event.repeat || event.defaultPrevented || event.isComposing ||
        event.altKey || event.metaKey || event.ctrlKey || (event.shiftKey && key === "f") || overlayOpen || hudMenuOpen()) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable], [role=textbox], [role=log]")) return;
      event.preventDefault();
      if (key === "f") toggleFirstPerson();
      else pendingHeadTurns.current += key === "," ? -1 : 1;
    }
    window.addEventListener("keydown", cameraKey);
    return () => window.removeEventListener("keydown", cameraKey);
  }, [overlayOpen, firstPerson, toggleFirstPerson, pendingHeadTurns]);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!panel.current?.contains(event.target as Node)) setView(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (event.target === document.body) setView(null);
        else close();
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

  return (
    // Let the sheet use the HUD grid between the room pill and chat, even when text wraps.
    <div ref={panel} className="contents">
      {firstPerson && !open && !overlayOpen && ([-1, 1] as const).map((direction) => (
        <button
          key={direction}
          type="button"
          aria-label={direction < 0 ? "Turn head left" : "Turn head right"}
          aria-keyshortcuts={direction < 0 ? ", ArrowLeft" : ". ArrowRight"}
          onClick={() => { pendingHeadTurns.current += direction; }}
          className={`${hudPillAction} pointer-events-auto absolute z-10 top-1/2 [@media(max-height:540px)]:top-[calc(env(safe-area-inset-top)+5.5rem)] -mt-5.5 grid size-11 touch-manipulation place-items-center rounded-full border border-[#fff3db]/50 bg-[#39201a]/50 text-[#fff3d9] shadow-md hover:bg-[#39201a]/75 ${direction < 0 ? "left-[max(env(safe-area-inset-left),0.5rem)]" : "right-[max(env(safe-area-inset-right),0.5rem)]"}`}
        >
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d={direction < 0 ? "m15 5-7 7 7 7" : "m9 5 7 7-7 7"} />
          </svg>
        </button>
      ))}
      <h1 aria-labelledby="room-title" className={`min-w-11 ${spinning ? "max-w-[34vw] max-[520px]:shrink-0" : ""}`}>
        <button
          ref={trigger}
          type="button"
          aria-label="Menu"
          aria-describedby="room-title factory-count"
          title="Menu"
          aria-expanded={open}
          aria-controls="cafe-menu"
          onClick={(event) => {
            if (event.detail > 0) event.currentTarget.blur();
            setView(open ? null : "menu");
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
          <span id="factory-count" aria-live="polite" aria-atomic="true">
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-5 rounded-full border border-[#f4ce88] bg-[#912f27] px-1 text-center text-xs leading-5 font-bold">
                {unreadCount}<span className="sr-only"> Factory {unreadCount === 1 ? "update" : "updates"}</span>
              </span>
            )}
          </span>
        </button>
      </h1>
      {view === "map" && (
        <MenuSheet
          id="cafe-menu"
          role="region"
          title="Room map"
          eyebrow="Hearth & Mug"
          onClose={close}
          className={`${sheetPosition} ${styles.sheet} w-[min(580px,100%)]`}
        >
          <RoomMap rooms={rooms} activeRoom={activeRoom} onTravel={travel} onList={() => setView("list")} />
        </MenuSheet>
      )}
      {/* Preserve the Factory links seen on open until the guest closes the menu. */}
      {open && (
        <MenuSheet
          id={view === "map" ? undefined : "cafe-menu"}
          role="region"
          title="Cafe menu"
          eyebrow="Hearth & Mug"
          onClose={close}
          className={view === "map" ? "hidden!" : `${sheetPosition} w-[min(360px,100%)]`}
        >
          <section aria-label="Slash commands" className="mb-2 border-b border-[var(--hairline)] pb-4">
            <MenuRule>Slash commands</MenuRule>
            <p className="font-serif text-xl font-semibold tracking-tight text-[var(--pine)]">
              {ideaIntake?.Overlay ? "Help shape the café" : "See what’s brewing"}
            </p>
            <p className="mt-1">
              {ideaIntake?.Overlay && "Want a reading nook or a new game? "}Type <code>/</code> in chat to get started.
            </p>
            <dl className="my-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px] [&_dt]:font-semibold [&_dt]:text-[var(--pine)]">
              {ideaIntake?.Overlay && <><dt><code>/change &lt;idea&gt;</code></dt><dd>Suggest a change</dd></>}
              {worldFeed?.Overlay && <><dt><code>/factory</code></dt><dd>Follow selected projects</dd></>}
              <dt><code>/weather</code></dt><dd>Match local weather using your approximate location via <a className="underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a></dd>
              <dt><code>/help &lt;question&gt;</code></dt><dd>Ask how to do something here (only visible to you)</dd>
            </dl>
            {onCommands ? (
              <MenuAction className={`w-full ${overlayOpen ? "pointer-coarse:hidden" : ""}`} onClick={() => {
                setView(null);
                onCommands();
              }}>
                {hasDraft ? "Return to chat draft" : "Show slash commands"}
              </MenuAction>
            ) : (
              <p className="menu-note">Finish your idea first. If it’s sending, wait for confirmation.</p>
            )}
            {onCommands && overlayOpen && <p className="menu-note hidden pointer-coarse:block">Close the other menu first to use commands.</p>}
          </section>
          <button
            type="button"
            className="menu-row min-h-11! font-semibold text-[var(--pine)]"
            aria-pressed={firstPerson}
            aria-keyshortcuts="F"
            disabled={overlayOpen}
            onClick={() => {
              toggleFirstPerson();
              close();
            }}
          >
            First-person view
            <span aria-hidden="true" className="ml-auto menu-note">{firstPerson ? "On" : "Off"}</span>
            <kbd aria-hidden="true" className="menu-key pointer-coarse:hidden">F</kbd>
          </button>
          <FactoryUpdates {...factory} />
          <HudSlot slot="cafe-menu:ambience" />
          <nav aria-label="Switch room" className="relative border-t border-[var(--hairline)]">
            <button
              type="button"
              className="menu-key absolute top-1 right-0 flex items-center gap-1.5"
              onClick={() => setView("map")}
            >
              <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
                <path d="m2 5 5-2 6 2 5-2v12l-5 2-6-2-5 2zM7 3v12m6-10v12" />
              </svg>
              Map
            </button>
            <details key={view} open={view === "list"}>
              <summary className={`${menuSummary} mr-20 min-h-12`}>Rooms</summary>
              {rooms.map((room) => (
                <button
                  key={room.slug}
                  type="button"
                  aria-current={room.slug === activeRoom.slug ? "location" : undefined}
                  autoFocus={view === "list" && room.slug === activeRoom.slug}
                  onClick={() => travel(room.slug)}
                  className="menu-row justify-between text-sm font-medium"
                >
                  {room.title}
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d={room.slug === activeRoom.slug ? "M4 12l5 5L20 6" : "M9 6l6 6-6 6"} />
                  </svg>
                </button>
              ))}
            </details>
          </nav>
          <details className="border-t border-[var(--hairline)]">
            <summary className={menuSummary}>Help &amp; controls</summary>
            <ThingsToTry onReplay={close} />
            <MenuRule>Controls</MenuRule>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px] leading-5 pointer-coarse:hidden [&_dt]:font-mono [&_dt]:text-xs [&_dt]:leading-5 [&_dt]:text-[var(--pine)]">
              <HudSlot slot="cafe-menu:controls" props={{ pointer: "fine" }} />
            </dl>
            <dl className="hidden grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px] leading-5 pointer-coarse:grid [&_dt]:font-mono [&_dt]:text-xs [&_dt]:leading-5 [&_dt]:text-[var(--pine)]">
              <HudSlot slot="cafe-menu:controls" props={{ pointer: "coarse" }} />
            </dl>
          </details>
          <GitHubSignOut />
        </MenuSheet>
      )}
    </div>
  );
}

export function CoreControlsRows({ pointer }: { pointer: "fine" | "coarse" }) {
  if (pointer === "coarse") {
    return (
      <>
        <dt>Joystick</dt><dd>Drag to walk</dd>
        <dt>Sprint</dt><dd>Tap to toggle sprinting</dd>
        <dt>Drag</dt><dd>Look around with one finger</dd>
        <dt>Side arrows</dt><dd>Turn your head in first person</dd>
        <dt>Pinch</dt><dd>Zoom in and out</dd>
        <dt>Double-tap</dt><dd>Reset pan and zoom on empty scenery</dd>
        <dt>Tap prompts</dt><dd>Use nearby objects, sit or order</dd>
      </>
    );
  }
  return (
    <>
      <dt>WASD / arrows</dt><dd>Walk (WASD in first person)</dd>
      <dt>Drag</dt><dd>Look around with either mouse button or one finger</dd>
      <dt>Zoom</dt><dd>Scroll, pinch or press + / −</dd>
      <dt>Double-click</dt><dd>Walk to open floor, or reset the view on other scenery</dd>
      <dt>E / Q</dt><dd>Use primary / hovered target</dd>
      <dt>B</dt><dd>Open nearby object</dd>
      <dt>F</dt><dd>Toggle first-person view</dd>
      <dt>Arrows / , .</dt><dd>Look around or turn your head in first person</dd>
      <dt>C</dt><dd>Pick up, sip or eat</dd>
      <dt>R</dt><dd>Start or put away your seated activity</dd>
      <dt>Space</dt><dd>Stand up or activate focused control</dd>
      <dt>/</dt><dd>Show chat commands</dd>
      <dt>Enter</dt><dd>Focus chat, send or return to walking</dd>
      <dt>M</dt><dd>Open or close the emote menu</dd>
      <dt>1 – 9</dt><dd>Play an emote from the smile menu</dd>
      <dt>Shift</dt><dd>Hold while moving to sprint</dd>
      <dt>Touch</dt><dd>Drag the stick and tap objects</dd>
    </>
  );
}
