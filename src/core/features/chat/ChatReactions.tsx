import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { SpatialChatEntry } from "@/sdk/types";
import { chatEmojis, MAX_CHAT_REACTIONS } from "../../../../party/protocol/chat";
import { ChatText } from "./Mentions";
import type { ChatContextValue } from "./ChatProvider";

const labels = { "❤️": "Heart", "😂": "Laugh", "❄️": "Snowflake", "☕": "Coffee" };

export function ReactionCounts({ message }: { message: SpatialChatEntry }) {
  if (!message.reactions) return null;
  const reactions = Object.values(message.reactions);
  return chatEmojis.map((emoji) => {
    const count = reactions.filter((value) => value === emoji).length;
    return count > 0 && (
      <span key={emoji} className="ml-1 text-[11px] font-normal whitespace-nowrap text-[#795941]">
        {emoji} {count}
      </span>
    );
  });
}

type BubbleProps = {
  message: SpatialChatEntry;
  selfId: string;
  reactToChat: ChatContextValue["reactToChat"];
  onBlock?: () => void;
};

export function ChatBubble({ message, selfId, reactToChat, onBlock }: BubbleProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const leaveTimer = useRef<number | undefined>(undefined);
  const panelId = useId();
  const { reactions } = message;
  const mine = reactions && Object.hasOwn(reactions, selfId) ? reactions[selfId] : null;
  const full = !mine && !!reactions && Object.keys(reactions).length >= MAX_CHAT_REACTIONS;
  const disabled = full && !onBlock;

  useLayoutEffect(() => {
    const picker = panel.current;
    const bubble = trigger.current;
    if (!picker || !bubble) return;
    // Drei projects the nameplate every frame, independently of React renders.
    let frame: number;
    const position = () => {
      const rect = bubble.getBoundingClientRect();
      if (rect.right <= 0 || rect.left >= window.innerWidth || rect.bottom <= 0 || rect.top >= window.innerHeight) {
        setOpen(false);
        return;
      }
      const center = rect.left + rect.width / 2;
      const inset = picker.offsetWidth / 2 + 8;
      const below = rect.top < picker.offsetHeight + 8;
      picker.style.bottom = below ? "auto" : "100%";
      picker.style.top = below ? "100%" : "auto";
      picker.style.marginLeft = Math.max(inset - center, Math.min(0, window.innerWidth - inset - center)) + "px";
      frame = requestAnimationFrame(position);
    };
    position();
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!trigger.current?.parentElement?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (trigger.current?.parentElement?.contains(document.activeElement)) {
        event.stopPropagation();
        trigger.current.focus();
      }
      setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      window.clearTimeout(leaveTimer.current);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div
      className="pointer-events-auto absolute bottom-full left-1/2 mb-2 w-max max-w-52 -translate-x-1/2 text-center text-sm whitespace-normal text-[#472b22] select-none"
      onPointerEnter={(event) => {
        window.clearTimeout(leaveTimer.current);
        if (event.pointerType === "mouse" && !disabled) setOpen(true);
      }}
      onPointerLeave={(event) => {
        if (open && event.pointerType === "mouse" && !panel.current?.contains(document.activeElement)) {
          // Allow diagonal travel from a short bubble to the outer choices.
          leaveTimer.current = window.setTimeout(() => setOpen(false), 180);
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") event.stopPropagation();
      }}
    >
      <button ref={trigger} type="button" data-chat-bubble
        aria-label={`React to ${message.senderName}'s message${onBlock ? " or block sender" : ""}`}
        aria-describedby={panelId + "-message"}
        disabled={disabled} aria-expanded={open} aria-controls={open ? panelId : undefined}
        className="block min-h-11 min-w-11 cursor-pointer rounded-2xl bg-[#fff7df] px-3 py-2 shadow-lg wrap-anywhere hover:bg-[#ffedc5] focus-visible:outline-2 disabled:cursor-default"
        style={{ opacity: Math.max(0.25, message.clarity) }}
        onClick={() => setOpen(true)}>
        <span id={panelId + "-message"}><ChatText message={message} stickerSize={64} /></span>
      </button>
      {open && (
        <div ref={panel} id={panelId} role="group" aria-label={onBlock ? "Choose a reaction or block sender" : "Choose a reaction"}
          className="absolute bottom-full left-1/2 flex w-max -translate-x-1/2 rounded-2xl bg-[#fff6e4] p-1 shadow-lg">
          {chatEmojis.map((emoji) => (
            <button key={emoji} type="button" disabled={full}
              aria-label={labels[emoji]} title={labels[emoji]} aria-pressed={mine === emoji}
              className="size-11 cursor-pointer rounded-xl text-xl hover:bg-[#f3dbac] focus-visible:outline-offset-[-2px] aria-pressed:bg-[#325545] aria-pressed:text-[#fff6e4]"
              onClick={() => {
                reactToChat(message.id, mine === emoji ? null : emoji);
                trigger.current?.focus();
                setOpen(false);
              }}>
              {emoji}
            </button>
          ))}
          {onBlock && (
            <button type="button" aria-label={`Block ${message.senderName}`}
              className="ml-1 h-11 cursor-pointer rounded-xl border border-[#bd392d]/30 px-3 text-xs font-semibold text-[#9a2b22] hover:bg-[#fbe8e5] focus-visible:outline-offset-[-2px]"
              onClick={onBlock}>
              Block
            </button>
          )}
        </div>
      )}
    </div>
  );
}
