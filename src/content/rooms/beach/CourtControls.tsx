"use client";

import { TouchPad, useGameInput } from "@sdk";

const matchKeys = { h: "bump", g: "send", l: "block" };
const freePlayKeys = { ...matchKeys, " ": "jump", j: "set", k: "spike" };

function actionLabel(action: string, key: string, detail?: string) {
  return (
    <>
      {action}
      {detail && <span className="@max-[21.5rem]:hidden">{detail}</span>}
      <span className="@max-[31rem]:hidden"> · {key}</span>
    </>
  );
}

export function CourtControls({ scopeRef, scored, showTips, canHit, onAction }: {
  scopeRef: React.RefObject<HTMLDivElement | null>; scored: boolean; showTips: boolean;
  canHit: boolean; onAction: (action: string) => void;
}) {
  // Scored rallies accept actions only from the server or receiving side.
  const input = useGameInput({
    enabled: canHit, directions: "none", scopeRef: scored ? undefined : scopeRef,
    globalActions: ["bump", "send"],
    actionKeys: scored ? matchKeys : freePlayKeys, onAction,
  });
  return (
    <div
      className="mt-1 rounded-xl bg-[#fff6e4] p-1.5 font-semibold text-[#503522]
        [&_.touch-pad-actions]:gap-0.5! [&_button]:min-w-11! [&_button]:cursor-pointer [&_button]:rounded-lg! [&_button]:px-0.5!
        [&_button]:text-xs! @max-[24rem]:[&_button]:text-[11px]! [&_button]:leading-tight! [&_button]:flex-auto!
        [&_button:disabled]:cursor-default [&_button:disabled]:opacity-60"
      onClick={(event) => event.stopPropagation()}
    >
      <TouchPad className="my-0!" label="Volleyball controls" input={input} layout="none" actions={[
        {
          id: "bump", label: actionLabel("Bump", "H", scored ? "" : " / dive"),
          ariaLabel: scored ? "Bump · H" : "Bump / dive · H", disabled: !canHit,
        },
        { id: "jump", label: actionLabel("Jump", "Space"), ariaLabel: "Jump", disabled: scored },
        { id: "set", label: actionLabel("Set", "J"), ariaLabel: "Set", disabled: scored },
        { id: "spike", label: actionLabel("Spike", "K"), ariaLabel: "Spike", disabled: scored },
        { id: "send", label: actionLabel("Send", "G", " over"), ariaLabel: "Send over · G", disabled: !canHit },
        { id: "block", label: actionLabel("Block", "L"), ariaLabel: "Block", disabled: !canHit },
      ]} />
      {!scored && <p id="volleyball-tips" hidden={!showTips} className="mt-1 [@media(max-height:500px)]:hidden">Set, jump by the net to spike or block</p>}
    </div>
  );
}
