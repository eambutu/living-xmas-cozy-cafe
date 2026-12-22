import { hudParchment } from "../../hudStyles";
import { useEffect, useId, useRef, useState } from "react";
import { stickerIds, stickerLabels, type StickerId } from "../../../../party/stickers";
import { Sticker } from "./Sticker";

export function StickerPicker({ direct, onSend }: {
  direct?: boolean;
  onSend: (id: StickerId) => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    if (direct) trigger.current?.scrollIntoView({ block: "nearest" });
    function dismiss(event: Event) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    // Handle Escape before the participants panel's document listener.
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close();
    }
    document.addEventListener("keydown", escape, true);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [direct, open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <div ref={container} className={direct ? "contents" : "shrink-0"}>
      <button
        ref={trigger}
        type="button"
        aria-label={direct ? "DM stickers" : "Stickers"}
        title="Stickers"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setOpen(!open);
          trigger.current?.focus();
        }}
        className="grid size-10 cursor-pointer place-items-center rounded-full text-[#805234] hover:bg-[#f4e4ca] aria-expanded:bg-[#325545] aria-expanded:text-[#fff6e4]"
      >
        <svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <path d="M21 13V7q0-4-4-4H7Q3 3 3 7v10q0 4 4 4h6q5-2 8-8ZM13 21v-5q0-3 3-3h5" />
          <path d="M10 14C2 9 9 5 10 9c2-4 8 0 0 5Z" stroke="none" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <div id={panelId} role="region" aria-label="Choose a sticker"
          className={`grid w-[min(256px,100%)] grid-cols-4 overflow-y-auto overscroll-contain rounded-2xl ${hudParchment} p-1.5 shadow-lg ${direct
            ? "col-span-full row-start-1 max-h-[35dvh] justify-self-center"
            : "absolute bottom-full left-0 z-10 mb-[var(--chat-gap,0.5rem)] max-h-[min(55dvh,calc(100dvh-145px))] sm:w-[256px]"}`}>
          {stickerIds.map((id) => (
            <button key={id} type="button" aria-label={stickerLabels[id]} title={stickerLabels[id]}
              className="grid min-h-11 cursor-pointer place-items-center rounded-xl p-1 hover:bg-[#f3dbac] focus-visible:bg-[#f3dbac] active:scale-95"
              onClick={() => {
                onSend(id);
                close();
              }}>
              <Sticker id={id} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
