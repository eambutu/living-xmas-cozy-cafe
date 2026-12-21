"use client";

import { useRef } from "react";
import { TouchPad, useGameInput } from "@sdk";

const keys = { " ": "jump", g: "over", j: "set", k: "spike", l: "block" };
const actions = [
  { id: "jump", label: "Jump · Space", ariaLabel: "Jump" },
  { id: "over", label: "Send over · G", ariaLabel: "Send over" },
  { id: "set", label: "Set · J", ariaLabel: "Set" },
  { id: "spike", label: "Spike · K", ariaLabel: "Spike" },
  { id: "block", label: "Block · L", ariaLabel: "Block" },
];

export function CourtControls({ enabled, onAction }: { enabled: boolean; onAction: (action: string) => void }) {
  const scopeRef = useRef<HTMLDivElement>(null);
  const input = useGameInput({ enabled, directions: "none", scopeRef, actionKeys: keys, onAction });
  if (!enabled) return null;
  return (
    <div
      ref={scopeRef}
      className="mx-auto mt-1 w-[min(28rem,96vw)] rounded-lg border border-[#90643d] bg-[#fff4d9]/95 px-1.5 pb-1 font-semibold text-[#503522] shadow-md [&_.touch-pad]:my-1! [&_button]:cursor-pointer [&_button]:px-1!"
      onClick={(event) => event.stopPropagation()}
    >
      <TouchPad label="Volleyball controls" input={input} layout="none" actions={actions} />
      Bump passes near net · G sends over · L blocks at net
    </div>
  );
}
