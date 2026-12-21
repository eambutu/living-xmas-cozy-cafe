"use client";

import { useHudUi } from "../../hud/HudUiContext";
import { usePresence } from "../presence/PresenceProvider";
import { useServingsStore } from "../servings/ServingsProvider";

export function LiveUpdateBanner() {
  const { recoveringServing } = useServingsStore();
  const { reloadInPlace } = usePresence();
  const { updateNotice, dismissUpdate } = useHudUi();
  if (recoveringServing || !updateNotice) return null;

  return (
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
  );
}
