"use client";

import { useRef } from "react";
import { Html } from "@react-three/drei";
import { TouchPad, useGameInput } from "@sdk";

const keys = { " ": "jump", j: "set", k: "spike" };
const actions = [
  { id: "jump", label: "Jump · Space", ariaLabel: "Jump" },
  { id: "set", label: "Set · J", ariaLabel: "Set" },
  { id: "spike", label: "Spike · K", ariaLabel: "Spike" },
];

export function CourtControls({ enabled, onAction }: { enabled: boolean; onAction: (action: string) => void }) {
  const scopeRef = useRef<HTMLDivElement>(null);
  const input = useGameInput({ enabled, directions: "none", scopeRef, actionKeys: keys, onAction });
  if (!enabled) return null;
  return (
    <Html calculatePosition={(_, __, size) => [size.width / 2, 0]} zIndexRange={[20, 20]}>
      <div
        ref={scopeRef}
        className="absolute top-[calc(4.5rem+env(safe-area-inset-top))] w-[min(19rem,94vw)] -translate-x-1/2 rounded-lg border border-[#90643d] bg-[#fff4d9]/95 px-1.5 pb-1 text-center text-xs font-semibold text-[#503522] shadow-md [&_.touch-pad]:my-1! [&_button]:cursor-pointer [&_button]:px-1! [&_button:first-child]:grow-[1.4]!"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <TouchPad label="Volleyball controls" input={input} layout="none" actions={actions} />
        Set high, then jump near the net to spike
      </div>
    </Html>
  );
}
