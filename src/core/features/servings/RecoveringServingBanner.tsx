"use client";

import { useServingsStore } from "./ServingsProvider";

export function RecoveringServingBanner() {
  const { recoveringServing, abandonServing } = useServingsStore();
  if (!recoveringServing) return null;

  return (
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
  );
}
