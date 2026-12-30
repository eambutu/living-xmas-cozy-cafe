import { hudParchment } from "../../hudStyles";
import { useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { MAX_IDEA_LENGTH } from "@/sdk/intake";
import type { SpatialChatEntry } from "@/sdk/types";
import { foldName, mentionStarts, resolveMentions } from "../../../../party/mentions";
import { useInteractions } from "../interactions/InteractionsProvider";
import { useModeration } from "../moderation/ModerationProvider";
import { usePresence } from "../presence/PresenceProvider";
import { Sticker } from "../stickers/Sticker";

export function ChatText({ message: { text, mentions, stickerId }, stickerSize }: {
  message: SpatialChatEntry;
  stickerSize?: number;
}) {
  if (stickerId) return <Sticker id={stickerId} size={stickerSize} />;
  if (!mentions?.length) return text;
  let cursor = 0;
  const parts = [];
  for (const { start, end } of mentions) {
    parts.push(text.slice(cursor, start));
    parts.push(
      <mark key={start} className="rounded-md bg-[#f9db91] px-0.5 font-bold text-[#783520]">
        {text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  }
  return <>{parts}{text.slice(cursor)}</>;
}

type Command =
  | { name: string; aliases?: readonly string[]; argument: string; description: string; target: "ideaIntake" | "help" }
  | { name: string; aliases?: readonly string[]; description: string; target: "worldFeed" | "weather" };

const commands: readonly Command[] = [
  { name: "/change", aliases: ["/idea", "/triage"], argument: "idea", description: "Suggest a world change", target: "ideaIntake" },
  { name: "/factory", description: "Open the Basement board", target: "worldFeed" },
  { name: "/weather", description: "Match local weather · Open-Meteo uses your approximate location", target: "weather" },
  { name: "/help", argument: "question", description: "Ask how to do something here", target: "help" },
];

export function chatCommand(value: string) {
  for (const command of commands) {
    const names = [command.name, ...(command.aliases ?? [])];
    if ("argument" in command) {
      for (const name of names) {
        const draft = commandDraft(value, name);
        if (draft !== undefined) return { target: command.target, draft };
      }
    } else {
      for (const name of names) {
        const draft = commandDraft(value, name);
        if (command.target === "weather") {
          if (draft !== undefined) return { target: command.target, valid: !draft, draft: undefined };
          continue;
        }
        if (draft?.toLowerCase() === "mine") {
          return { target: command.target, section: "mine", draft: undefined };
        }
        if (value.trim().toLowerCase() === name) {
          return { target: command.target, draft: undefined };
        }
      }
    }
  }
}

function commandDraft(value: string, name: string) {
  // Formatting can appear inside a pasted command or be its only separator.
  let text = value.replace(/^[\s\p{Cf}]+/u, "");
  for (const letter of name) {
    text = text.replace(/^\p{Cf}+/u, "");
    if (text[0]?.toLowerCase() !== letter) return;
    text = text.slice(1);
  }
  if (!text || /^[\s\p{Cf}]/u.test(text)) return text.replace(/\p{Cf}/gu, "").trim();
}

export function ChatField({ field, value, activeChat, onChange, onFocus, onBlur, onRunCommand }: {
  activeChat: boolean;
  field: RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (value: string) => void;
  onFocus: () => void;
  onBlur: () => void;
  onRunCommand: (command: string) => void;
}) {
  const { players, selfId } = usePresence();
  const { isBlocked } = useModeration();
  const interactions = useInteractions();
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [selected, setSelected] = useState(0);
  const before = value.slice(0, caret);
  const at = Array.from(before.matchAll(mentionStarts)).at(-1)?.index ?? -1;
  const query = foldName(before.slice(at + 1));
  const allGuests = Object.values(players);
  const guests = allGuests.filter((guest) => guest.id === selfId || !isBlocked(guest));
  const isCommand = value.startsWith("/") && caret === value.length && !/\s/.test(value);
  const exact = isCommand ? !!chatCommand(value) : guests.some((guest) => foldName(guest.name) === query);
  const suffix = value.slice(caret).trimStart();
  const matches: { id: string; prefix: string; label: ReactNode }[] = [];
  if (isCommand) {
    for (const command of commands) {
      if (command.target !== "weather" && command.target !== "help" && !interactions[command.target]?.Overlay) continue;
      const prefix = command.name + ("argument" in command ? " " : "");
      if (!prefix.startsWith(value.toLowerCase()) || prefix === value.toLowerCase()) continue;
      matches.push({
        id: command.name,
        prefix,
        label: (
          <span>
            {command.name}
            {"argument" in command && <span className="font-normal"> &lt;{command.argument}&gt;</span>}
            <span className="block text-xs font-medium">{command.description}</span>
          </span>
        ),
      });
    }
  } else if (at >= 0 && !chatCommand(value)) {
    for (const guest of guests.sort((a, b) => a.name.length - b.name.length)) {
      if (guest.id === selfId || !foldName(guest.name).startsWith(query)) continue;
      const token = "@" + guest.name;
      let leading = value.slice(0, at);
      let trailing = " ";
      // A longer name on either side can absorb the selected mention.
      while (leading.length + token.length + trailing.length + suffix.length <= 180) {
        const prefix = leading + token + trailing;
        const span = resolveMentions(prefix + suffix, allGuests)?.mentions.find(
          ({ start }) => start === leading.length,
        );
        if (!span) {
          leading += " ";
        } else if (span.end !== leading.length + token.length) {
          trailing += " ";
        } else {
          matches.push({
            id: guest.id,
            prefix,
            label: (
              <>
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: guest.color }} />
                <span className="truncate">@{guest.name}</span>
                {guest.away && <span className="ml-auto shrink-0 text-xs font-medium">Away from tab</span>}
              </>
            ),
          });
          break;
        }
      }
      if (matches.length === 5) break;
    }
  }
  const kind = isCommand ? "command" : "mention";
  const index = Math.min(selected, matches.length - 1);
  const active = dismissed ? undefined : matches[index];
  const selectOption = isCommand ? onRunCommand : complete;

  function complete(prefix: string) {
    // Position the caret before another keystroke can edit the completed text.
    flushSync(() => {
      onChange(prefix + suffix);
      setCaret(0);
    });
    field.current?.setSelectionRange(prefix.length, prefix.length);
  }

  return (
    <>
      {active && (
        <ul id={`${kind}-options`} role="listbox" aria-label={isCommand ? "Chat commands" : "Mention a guest"}
          className={`absolute bottom-full left-0 z-10 mb-2 max-h-[32dvh] w-full overflow-y-auto rounded-2xl ${hudParchment} p-1.5 text-sm shadow-lg`}>
          {matches.map(({ id, prefix, label }, i) => (
            <li key={id} role="option" id={`${kind}-${i}`} aria-selected={i === index}
              className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2.5 font-bold text-[#325545] aria-selected:bg-[#f4dfb6]"
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setSelected(i)}
              onClick={() => selectOption(prefix)}>
              {label}
            </li>
          ))}
        </ul>
      )}
      <input
        ref={field}
        type="text"
        aria-label="Spatial chat"
        aria-describedby={active ? undefined : "chat-command-tip"}
        aria-keyshortcuts="Enter /"
        aria-haspopup="listbox"
        aria-autocomplete="list"
        aria-controls={active ? `${kind}-options` : undefined}
        aria-activedescendant={active ? `${kind}-${index}` : undefined}
        onFocus={() => {
          onFocus();
          setDismissed(false);
          if (value.startsWith("/")) {
            setCaret(value.length);
            setSelected(0);
          }
        }}
        onBlur={() => { setCaret(0); onBlur(); }}
        value={value}
        onPaste={(event) => {
          // A single-line input can discard the only separator after a private command.
          const pasted = event.clipboardData.getData("text/plain");
          if (!/[\r\n]/.test(pasted)) return;
          const input = event.currentTarget;
          const start = input.selectionStart ?? value.length;
          const insertion = pasted.replace(/[\r\n]+/g, " ");
          const next = value.slice(0, start) + insertion + value.slice(input.selectionEnd ?? start);
          const command = chatCommand(next);
          if (command?.target !== "ideaIntake" && command?.target !== "weather" && command?.target !== "help") return;
          event.preventDefault();
          flushSync(() => onChange(next));
          const end = start + insertion.length;
          input.setSelectionRange(end, end);
          setCaret(end);
          setSelected(0);
        }}
        onChange={(event) => {
          const next = event.target.value;
          const end = event.target.selectionStart ?? next.length;
          // Limit the insertion, not the existing text after the caret.
          const overflow = chatCommand(next)?.draft === undefined ? Math.max(0, next.length - 180) : 0;
          let start = Math.max(0, end - overflow);
          if (overflow) {
            const prefix = next.slice(0, start).replace(/[\uD800-\uDBFF]$/, "");
            start = prefix.length;
            event.target.value = prefix + next.slice(end, end + 180 - start).replace(/[\uD800-\uDBFF]$/, "");
            event.target.setSelectionRange(start, start);
          }
          setDismissed(false);
          onChange(event.target.value);
          setCaret(start);
          setSelected(0);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.repeat) {
            event.preventDefault();
            return;
          }
          if (!active || event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.stopPropagation();
            setDismissed(true);
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const next = (index + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
            setSelected(next);
            document.getElementById(`${kind}-${next}`)?.scrollIntoView({ block: "nearest" });
          } else if (event.key === "Tab" && !event.shiftKey) {
            event.preventDefault();
            complete(active.prefix);
          } else if (event.key === "Enter" && !exact) {
            event.preventDefault();
            // Completing a prefix alone shouldn't request location.
            if (active.prefix === "/weather") complete(active.prefix);
            else selectOption(active.prefix);
          }
        }}
        maxLength={MAX_IDEA_LENGTH + 512}
        placeholder={activeChat ? "Message…" : "Press Enter to chat…"}
        className={`chat-focus min-w-0 flex-1 text-sm focus:outline-none ${activeChat ? "placeholder:text-[#866a52]" : "placeholder:text-transparent sm:@min-[14rem]:pointer-fine:placeholder:text-[#866a52]"}`}
      />
    </>
  );
}
