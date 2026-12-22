import { useId, useRef, useState, type ReactNode } from "react";
import { chatEmojis, MAX_CHAT_REACTIONS, type SpatialChatMessage } from "../../../../party/protocol/chat";
import { usePresence } from "../presence/PresenceProvider";
import { useChat } from "./ChatProvider";

const labels = { "❤️": "Heart", "😂": "Laugh", "❄️": "Snowflake", "☕": "Coffee" };

export function ChatReactions({ message, children }: { message: SpatialChatMessage; children: ReactNode }) {
  const { selfId } = usePresence();
  const { reactToChat } = useChat();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const mine = message.reactions && Object.hasOwn(message.reactions, selfId) ? message.reactions[selfId] : null;
  const reactions = Object.values(message.reactions ?? {});
  const full = !mine && reactions.length >= MAX_CHAT_REACTIONS;

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <div
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
      onMouseDown={(event) => {
        // Keep the log expanded in browsers that don't focus buttons on tap.
        if (event.target instanceof Element && event.target.closest("button")) event.preventDefault();
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1">
          {children}
          {chatEmojis.map((emoji) => {
            const count = reactions.filter((value) => value === emoji).length;
            return count > 0 && (
              <span key={emoji} className={`ml-1 inline-flex items-center gap-0.5 rounded-full px-1.5 font-semibold ${mine === emoji ? "bg-[#325545] text-[#fff6e4]" : "bg-[#f4e4ca]"}`}>
                {emoji} {count}
              </span>
            );
          })}
        </span>
        <button ref={trigger} type="button" aria-label={`React to ${message.senderName}'s message`}
          title={full ? "Reaction limit reached" : "React"} disabled={full}
          aria-expanded={open} aria-controls={open ? panelId : undefined}
          className="hidden size-7 shrink-0 cursor-pointer place-items-center rounded-full text-[#805234] hover:bg-[#f4e4ca] focus-visible:outline-offset-[-2px] disabled:opacity-50 aria-expanded:bg-[#325545] aria-expanded:text-[#fff6e4] group-data-chat-active:grid pointer-coarse:size-11"
          onClick={() => {
            trigger.current?.focus();
            setOpen(!open);
          }}>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M13 3a9 9 0 1 0 8 8M9 10v1m6-1v1m-6 3a4 4 0 0 0 6 0M19 2v6m-3-3h6" />
          </svg>
        </button>
      </div>
      {open && (
        <div id={panelId} role="group" aria-label="Choose a reaction"
          className="flex flex-wrap justify-center rounded-xl bg-[#f4e4ca]">
          {chatEmojis.map((emoji, i) => (
            <button key={emoji} type="button" autoFocus={i === 0}
              aria-label={labels[emoji]} title={labels[emoji]} aria-pressed={mine === emoji}
              className="size-11 cursor-pointer rounded-xl text-xl hover:bg-[#f3dbac] focus-visible:outline-offset-[-2px] aria-pressed:bg-[#325545] aria-pressed:text-[#fff6e4]"
              onClick={() => {
                reactToChat(message.id, mine === emoji ? null : emoji);
                close();
              }}>
              {emoji}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
