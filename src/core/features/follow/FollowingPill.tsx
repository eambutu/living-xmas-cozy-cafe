"use client";

import { useWorldContext } from "../../WorldProvider";

export function FollowingPill() {
  const { followingGuest, stopFollowing } = useWorldContext();
  if (!followingGuest) return null;

  return (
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
  );
}
