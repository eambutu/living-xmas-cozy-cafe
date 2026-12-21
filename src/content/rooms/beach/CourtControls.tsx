"use client";

import { useRef } from "react";
import { TouchPad, useGameInput } from "@sdk";

const matchKeys = { h: "bump" };
const freePlayKeys = { ...matchKeys, " ": "jump", j: "set", k: "spike" };

export function CourtControls({ scored, canHit, onAction }: {
  scored: boolean; canHit: boolean; onAction: (action: string) => void;
}) {
  const scopeRef = useRef<HTMLDivElement>(null);
  // Scored rallies accept only a bump from the current server or receiving side.
  const input = useGameInput({
    enabled: canHit, directions: "none", scopeRef: scored ? undefined : scopeRef,
    actionKeys: scored ? matchKeys : freePlayKeys, onAction,
  });
  return (
    <div
      ref={scopeRef}
      className="mt-1 rounded-xl bg-[#fff6e4] p-1.5 font-semibold text-[#503522]
        [&_button]:min-w-11! [&_button]:cursor-pointer [&_button]:rounded-lg! [&_button]:px-0.5!
        [&_button]:text-xs! [&_button]:whitespace-normal! [&_button:disabled]:cursor-default [&_button:disabled]:opacity-60
        [&_button:first-child]:grow-[1.65]! [&_button:nth-child(2)]:grow-[1.45]!"
      onClick={(event) => event.stopPropagation()}
    >
      <TouchPad className="my-0!" label="Volleyball controls" input={input} layout="none" actions={[
        { id: "bump", label: scored ? "Bump · H" : "Bump / dive · H", disabled: !canHit },
        { id: "jump", label: "Jump · Space", ariaLabel: "Jump", disabled: scored },
        { id: "set", label: "Set · J", ariaLabel: "Set", disabled: scored },
        { id: "spike", label: "Spike · K", ariaLabel: "Spike", disabled: scored },
      ]} />
      {!scored && <p className="mt-1 [@media(max-height:500px)]:hidden">Set, jump by the net, then spike in midair</p>}
    </div>
  );
}
