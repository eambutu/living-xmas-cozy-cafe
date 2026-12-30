"use client";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { HouseMark } from "@/sdk/Menu";
import { useHudUi } from "../../hud/HudUiContext";
import { HudSlot } from "../../hud/slots";
import styles from "../../HudOverlay.module.css";
import { ChatField, ChatText, chatCommand } from "./Mentions";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useDirectoryStore } from "../directory/DirectoryProvider";
import { useInteractions } from "../interactions/InteractionsProvider";
import { resolveBlockKey } from "../moderation/blockList";
import { useModeration } from "../moderation/ModerationProvider";
import { usePresence } from "../presence/PresenceProvider";
import { useChat } from "./ChatProvider";
import { ReactionCounts } from "./ChatReactions";
import { HelpCard } from "./HelpCard";
import { answerHelpQuestion, type HelpResult } from "./helpTopics";
import { useWeatherCommand } from "./useWeatherCommand";
import chatStyles from "./EmptyChat.module.css";

function EmptyChat() {
  return (
    <div className={chatStyles.empty} data-testid="chat-empty">
      <div>
        <HouseMark />
        <div>
          <p className="font-serif text-base font-semibold leading-tight">It’s quiet here</p>
          <p className="mt-0.5 text-xs text-[#70503a]">Say hello to guests nearby.</p>
        </div>
      </div>
    </div>
  );
}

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
  const { selfId, players } = usePresence();
  const { blockGuest } = useModeration();
  const {
    overlayOpen,
    setTalkSlot,
    chatInput,
    setChatInput,
    chatFieldRef,
    setEditingChat,
    setParticipantsOpen,
    bumpOverlayGeneration,
  } = useHudUi();

  const chatLog = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<"idle" | "compact" | "expanded">("idle");
  const [helpResult, setHelpResult] = useState<HelpResult | null>(null);
  const expanded = view === "expanded";
  const toggleLabel = expanded ? "Collapse chat" : "Expand chat";
  const messages = expanded ? spatialChat : spatialChat.slice(-12);
  const compactSurface = messages.length
    ? "group-data-chat-active:bg-[#fff6e4]/95"
    : "group-data-chat-active:bg-[#fff6e4] group-data-chat-active:shadow-lg";
  const showNotice = view === "idle" && (weather.notice || helpResult);
  const panelVisibility = showNotice || (messages.length && !overlayOpen)
    ? "flex"
    : messages.length ? "hidden" : "hidden group-has-[input[aria-controls]]:invisible";
  const reading = useRef<{ row: Element; offset: number }[]>([]);
  const settlingScroll = useRef<number | null>(null);
  const messageIds = messages.map(message => message.id).join(",");

  function rememberPosition(log: HTMLDivElement, drift = 0) {
    reading.current = [];
    if (log.scrollHeight - log.clientHeight - log.scrollTop < 2) return;
    const { top, bottom } = log.getBoundingClientRect();
    for (const row of log.children) {
      const bounds = row.getBoundingClientRect();
      if (bounds.top >= bottom) break;
      if (bounds.bottom > top) reading.current.push({ row, offset: bounds.top - top - drift });
    }
  }

  function showLatest() {
    const log = chatLog.current;
    if (log) log.scrollTop = log.scrollHeight;
  }
  useLayoutEffect(() => {
    reading.current = [];
    settlingScroll.current = null;
    showLatest();
  }, [view]);
  useLayoutEffect(() => {
    const log = chatLog.current;
    if (!log || !reading.current.length) return showLatest();
    // A guest walking out of earshot can remove several rows, including the first visible one.
    const anchor = reading.current.find(({ row }) => log.contains(row));
    if (anchor) {
      const target = log.scrollTop + anchor.row.getBoundingClientRect().top - log.getBoundingClientRect().top - anchor.offset;
      const rounded = Math.round(target);
      const before = log.scrollTop;
      log.scrollTop = rounded;
      settlingScroll.current = log.scrollTop !== before ? log.scrollTop : null;
      // Only carry subpixel rounding error when scrollTop was not clamped by scroll bounds.
      const rawDrift = anchor.row.getBoundingClientRect().top - log.getBoundingClientRect().top - anchor.offset;
      const drift = log.scrollTop === rounded && Math.abs(rawDrift) < 1 ? rawDrift : 0;
      rememberPosition(log, drift);
      return;
    }
    rememberPosition(log);
  }, [messageIds]);

  const idleTimer = useRef<number | undefined>(undefined);
  const stopTyping = useCallback(() => {
    window.clearTimeout(idleTimer.current);
    setEditingChat(false);
  }, [setEditingChat]);
  useEffect(() => stopTyping, [stopTyping]);

  function startTyping(text: string) {
    setEditingChat(true);
    // Reset on input even when the length limit kept the draft unchanged.
    window.clearTimeout(idleTimer.current);
    if (!chatCommand(text)) {
      idleTimer.current = window.setTimeout(stopTyping, 5000);
    }
  }

  function editChat(text: string) {
    setChatInput(text);
    if (text.trim()) startTyping(text);
    else stopTyping();
  }

  const submitChat = (text: string) => {
    const command = chatCommand(text);
    if (command?.target === "help") {
      setHelpResult(answerHelpQuestion(command.draft));
      setChatInput("");
    } else if (command?.target === "weather") {
      setHelpResult(null);
      void weather.run(command.valid);
      setChatInput("");
    } else if (command) {
      setHelpResult(null);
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
      setChatInput("");
      if (text.trim() !== "/") {
        sendChat(text);
        if (expanded) {
          chatFieldRef.current?.focus();
          stopTyping();
          return;
        }
      }
    }
    chatFieldRef.current?.blur();
    setView("idle");
  };

  return (
    <div
      data-chat-active={view !== "idle" || undefined}
      onFocus={(event) => {
        if (!event.target.closest(".chat-focus")) setView("idle");
        else if (view === "idle") setView("compact");
      }}
      onBlur={(event) => {
        // Keep the next control visible while focus moves from the input to the log.
        if (!event.currentTarget.contains(event.relatedTarget)) setView("idle");
      }}
      className={`${styles.chat} group relative col-span-2 row-start-3 min-w-0 sm:col-span-1 sm:col-start-1 sm:row-start-1 sm:max-w-[280px] sm:pointer-coarse:col-start-2 ${overlayOpen ? "pointer-coarse:hidden" : "max-sm:[--chat-gap:134px]"}`}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitChat(chatInput);
        }}
        title={`Spatial Chat (within ${hearingRadius}m)`}
        className="@container pointer-events-auto relative z-10 flex items-center gap-2 rounded-full border border-[#e5bd79] bg-[#fff6e4]/95 p-1 shadow-lg backdrop-blur focus-within:ring-2 focus-within:ring-[#e4b579]"
      >
        <div key={activeRoom.slug} className="flex shrink-0 items-center">
          <HudSlot slot="chat-composer" />
        </div>
        <ChatField field={chatFieldRef} value={chatInput} activeChat={view !== "idle"} onChange={editChat}
          onFocus={() => {
            startTyping(chatInput);
            if (!expanded) showLatest();
          }}
          onBlur={stopTyping} onRunCommand={submitChat} />
        {!chatInput && view === "idle" && (
          <span aria-hidden="true" className="pointer-events-none absolute left-[88px] text-sm text-[#866a52] sm:@min-[14rem]:pointer-fine:hidden">
            Chat
          </span>
        )}
        {!chatInput && !overlayOpen && <span ref={setTalkSlot} className="contents" />}
        {chatInput && (
          <button
            type="submit"
            aria-label="Send"
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => event.stopPropagation()}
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
      <div
        data-compact={(!expanded && !(helpResult && view === "idle")) || undefined}
        // Let messages sit beside the 280px picker when there is room,
        // so they clear the top bar on short landscape phones.
        className={`absolute inset-x-0 bottom-full ${expanded
          ? `${styles.expandedChat} sm:w-[min(30rem,65vw)] bg-[#fff6e4] shadow-xl`
          : `max-[480px]:group-has-[#emote-bar]:bottom-[calc(100%+var(--emote-clearance))] sm:group-has-[#emote-bar]:bottom-[calc(100%+var(--emote-clearance))] min-[480px]:max-sm:group-has-[#emote-bar]:left-[292px] mb-[var(--chat-gap,0.5rem)] ${helpResult && view === "idle" ? "z-30 max-h-[calc(100dvh-var(--chat-gap,0.5rem)-7.5rem)] sm:w-[min(25rem,65vw)] [@media(max-height:420px)]:mb-2 [@media(max-height:420px)]:max-h-[calc(100dvh-8.5rem)]" : "max-h-[min(9rem,20dvh)]"} group-data-chat-active:max-h-[min(12rem,26dvh)] ${compactSurface}`} flex-col gap-1.5 overflow-hidden text-xs group-data-chat-active:pointer-events-auto group-data-chat-active:flex group-data-chat-active:rounded-2xl group-data-chat-active:border group-data-chat-active:border-[#e5bd79] group-data-chat-active:p-3 ${panelVisibility}`}
      >
        <div className={`@container hidden shrink-0 items-center justify-end gap-1 font-semibold text-[#446348] group-data-chat-active:flex ${expanded ? "-mt-2 border-b border-[#e5bd79] pb-1" : !messages.length ? "border-b border-[#e5bd79]/60 [@media(min-height:32rem)]:-mt-1" : ""}`}>
          <div className="flex flex-1 flex-wrap items-baseline justify-between gap-x-1 @max-[8rem]:hidden">
            <span className={expanded ? "text-sm font-bold" : ""}>Nearby · {hearingRadius}m</span>
            <span id="chat-command-tip" className="font-normal text-[#866a52] group-has-[input[aria-controls]]:hidden">Type / for commands</span>
          </div>
          <button
            type="button"
            aria-label={toggleLabel}
            title={toggleLabel}
            aria-controls={messages.length || expanded ? "chat-history" : undefined}
            className={`chat-focus -mr-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-[#325545] focus-visible:outline-offset-[-2px] ${expanded ? "bg-[#f4e4ca] hover:bg-[#eed5af]" : "-mt-1 hover:bg-[#f4e4ca]"}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              event.currentTarget.focus();
              setView(expanded ? "compact" : "expanded");
            }}
          >
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d={expanded ? "M21 9h-6V3m0 6 6-6M3 15h6v6m0-6-6 6" : "M15 3h6v6m0-6-7 7M9 21H3v-6m0 6 7-7"} />
            </svg>
          </button>
        </div>
        {view === "compact" && !messages.length && <EmptyChat />}
        {(messages.length > 0 || expanded) && (!overlayOpen || view !== "idle") && (
          <div
            id="chat-history"
            ref={chatLog}
            role="log"
            onScroll={(event) => {
              const expected = settlingScroll.current;
              settlingScroll.current = null;
              if (expected !== null && event.currentTarget.scrollTop === expected) return;
              if (expanded) rememberPosition(event.currentTarget);
            }}
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === " " || event.key.startsWith("Arrow")) event.stopPropagation();
            }}
            aria-label="Nearby spatial chat"
            className={`chat-focus flex flex-col gap-1 overflow-hidden overscroll-contain group-data-chat-active:overflow-y-auto ${expanded ? "text-sm" : ""} ${!messages.length ? "flex-1" : ""}`}
          >
            {!messages.length && <EmptyChat />}
            {messages.map((m, i) => {
              const age = nowTick - m.timestamp;
              const recent = i >= messages.length - 2 && age < 9000;
              const action = m.kind === "action";
              const canBlock = m.senderId !== selfId;
              const blockKey = canBlock
                ? resolveBlockKey(players[m.senderId] ?? { visitorId: m.senderVisitorId, id: m.senderId })
                : null;
              return (
                <div
                  key={m.id}
                  data-chat-kind={action ? "action" : "chat"}
                  tabIndex={blockKey && view !== "idle" ? 0 : undefined}
                  style={{ "--clarity": Math.max(0.35, m.clarity) } as React.CSSProperties}
                  className={`group/message w-fit rounded-2xl focus-visible:outline-offset-[-2px] px-3 py-1.5 leading-snug wrap-anywhere transition-opacity duration-1000 group-data-chat-active:flex group-data-chat-active:w-full group-data-chat-active:items-start group-data-chat-active:justify-between group-data-chat-active:gap-2 group-data-chat-active:bg-transparent group-data-chat-active:p-0 group-data-chat-active:opacity-(--clarity) ${action ? "bg-[#fff5e2]/85 italic text-[#6d4f3c]" : "bg-[#fff5e2]/95"} ${recent ? "" : "hidden"} ${age >= 7000 ? "opacity-0" : "opacity-(--clarity)"}`}
                >
                  <div className="min-w-0 flex-1 self-center">
                    {action ? (
                      <>
                        <span className="font-semibold text-[#7b4c33]">{m.senderName}</span> {m.text}
                      </>
                    ) : (
                      <>
                        <span className="font-semibold text-[#8b4931]">{m.senderName}: </span>
                        <ChatText message={m} />
                        <ReactionCounts message={m} />
                      </>
                    )}
                  </div>
                  {canBlock && blockKey && (
                    <button
                      type="button"
                      data-testid={`chat-block-${m.id}`}
                      aria-label={`Block ${m.senderName}`}
                      onMouseDown={(event) => event.preventDefault()}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.stopPropagation();
                      }}
                      onClick={(event) => {
                        event.stopPropagation();
                        chatFieldRef.current?.focus();
                        stopTyping();
                        blockGuest(blockKey, m.senderName);
                      }}
                      className="invisible hidden min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#bd392d]/40 bg-[#fff9ec] px-2 py-0.5 text-[11px] font-semibold text-[#9a2b22] not-italic group-data-chat-active:inline-flex group-hover/message:visible group-focus-within/message:visible hover:bg-[#fbe8e5] focus-visible:outline-offset-[-2px] pointer-coarse:min-h-11"
                    >
                      Block
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {helpResult && view === "idle" && (
          <HelpCard
            result={helpResult}
            overlayOpen={overlayOpen}
            onSelectTopic={(topic) => setHelpResult(answerHelpQuestion(topic.id))}
            onShowOverview={() => setHelpResult(answerHelpQuestion(""))}
            onClose={() => setHelpResult(null)}
          />
        )}
        {weather.notice && view === "idle" && (
          <div role="status" className="w-fit shrink-0 rounded-2xl bg-[#fff6e4] px-3 py-2 font-semibold text-[#325545]">
            {weather.notice}
          </div>
        )}
      </div>
    </div>
  );
}
