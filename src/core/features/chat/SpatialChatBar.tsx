"use client";

import React, { useEffect, useRef } from "react";
import { useHudUi } from "../../hud/HudUiContext";
import { HudSlot } from "../../hud/slots";
import styles from "../../HudOverlay.module.css";
import { ChatField, ChatText, chatCommand } from "../../Mentions";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useDirectoryStore } from "../directory/DirectoryProvider";
import { useInteractions } from "../interactions/InteractionsProvider";
import { useChat } from "./ChatProvider";
import { useWeatherCommand } from "./useWeatherCommand";

export function SpatialChatBar() {
  const { activeRoom } = useRoomTransport();
  const weather = useWeatherCommand();
  const {
    ideaIntake,
    worldFeed,
    setActiveInteractableSlug,
    setActivePortalPrompt,
  } = useInteractions();
  const { nowTick, spatialChat, hearingRadius, sendChat } = useChat();
  const { setSelectedGuestId } = useDirectoryStore();
  const {
    overlayOpen,
    setTalkSlot,
    chatInput,
    setChatInput,
    chatFieldRef,
    setParticipantsOpen,
    bumpOverlayGeneration,
  } = useHudUi();

  const chatLog = useRef<HTMLDivElement>(null);
  const lastMessage = spatialChat.at(-1)?.id;
  function showLatest() {
    const log = chatLog.current;
    if (log) log.scrollTop = log.scrollHeight;
  }
  useEffect(showLatest, [lastMessage]);

  const submitChat = (text: string) => {
    const command = chatCommand(text);
    if (command?.target === "weather") {
      void weather.run(command.valid);
      setChatInput("");
    } else if (command) {
      const factory = command.target === "worldFeed";
      const target = { worldFeed, ideaIntake }[command.target];
      const submitting = !!document.querySelector('[data-overlay] [aria-busy="true"]');
      if (submitting || !target?.Overlay) {
        const unavailable = factory ? "World Feed is unavailable." : "Idea Drop is unavailable.";
        chatFieldRef.current?.setCustomValidity(submitting ? "Wait for the current submission to finish." : unavailable);
        chatFieldRef.current?.reportValidity();
        chatFieldRef.current?.setCustomValidity("");
        return;
      }
      setActivePortalPrompt(null);
      setSelectedGuestId(null);
      setParticipantsOpen(false);
      bumpOverlayGeneration();
      setActiveInteractableSlug(target.slug, command.section ?? command.draft);
      setChatInput("");
    } else if (text.trim()) {
      if (text.trim() !== "/") sendChat(text);
      setChatInput("");
    }
    chatFieldRef.current?.blur();
  };

  return (
    <div className={`${styles.chat} group relative col-span-2 row-start-3 min-w-0 sm:col-span-1 sm:col-start-1 sm:row-start-1 sm:max-w-[280px] sm:pointer-coarse:col-start-2 ${overlayOpen ? "pointer-coarse:hidden" : "max-sm:[--chat-gap:134px]"}`}>
      <div
        // Let messages sit beside the 280px picker when there is room,
        // so they clear the top bar on short landscape phones.
        className={`absolute inset-x-0 bottom-full max-[480px]:group-has-[#emote-bar]:bottom-[calc(100%+10.25rem)] sm:group-has-[#emote-bar]:bottom-[calc(100%+10.25rem)] min-[480px]:max-sm:group-has-[#emote-bar]:left-[292px] mb-[var(--chat-gap,0.5rem)] max-h-[min(9rem,20dvh)] flex-col gap-1 overflow-hidden text-xs group-has-[.chat-focus:focus-within]:pointer-events-auto group-has-[.chat-focus:focus-within]:flex group-has-[.chat-focus:focus-within]:rounded-2xl group-has-[.chat-focus:focus-within]:border group-has-[.chat-focus:focus-within]:border-[#e5bd79] group-has-[.chat-focus:focus-within]:bg-[#fff6e4]/95 group-has-[.chat-focus:focus-within]:p-3 ${!spatialChat.length ? "hidden group-has-[input[aria-controls]]:invisible" : overlayOpen ? "hidden" : "flex"}`}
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
      {weather.notice && (
        <div role="status" className="absolute bottom-full left-0 z-10 mb-2 rounded-2xl bg-[#fff6e4] px-3 py-2 text-xs font-semibold text-[#325545] shadow-lg group-has-[input:focus]:hidden">
          {weather.notice}
        </div>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitChat(chatInput);
        }}
        title={`Spatial Chat (within ${hearingRadius}m)`}
        className="@container pointer-events-auto relative flex items-center gap-2 rounded-full border border-[#e5bd79] bg-[#fff6e4]/95 p-1 shadow-lg backdrop-blur focus-within:ring-2 focus-within:ring-[#e4b579]"
      >
        <div key={activeRoom.slug} className="flex shrink-0 items-center">
          <HudSlot slot="chat-composer" />
        </div>
        <ChatField field={chatFieldRef} value={chatInput} onChange={setChatInput}
          onFocus={showLatest} onRunCommand={submitChat} />
        {!chatInput && (
          <span aria-hidden="true" className="pointer-events-none absolute left-[88px] text-sm text-[#866a52] peer-focus:hidden sm:@min-[14rem]:pointer-fine:hidden">
            Chat
          </span>
        )}
        {!chatInput && !overlayOpen && <span ref={setTalkSlot} className="contents" />}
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
  );
}
