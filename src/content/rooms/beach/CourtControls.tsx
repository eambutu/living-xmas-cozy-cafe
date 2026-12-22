"use client";

import { useEffect, useRef } from "react";
import { TouchPad, useGameInput } from "@sdk";

const allKeys = { h: "bump", g: "send", l: "block", " ": "jump", j: "set", k: "spike" };
const serveKeys = { h: "serve", g: "send", l: "block", " ": "jump", j: "set", k: "spike" };
const globalCourtActions = ["serve", "bump", "send", "set", "spike", "block"];
const allGlobalCourtActions = [...globalCourtActions, "jump"];

function actionLabel(action: string, key: string, detail?: string) {
  return (
    <>
      {action}
      {detail && <span className="@max-[21.5rem]:hidden">{detail}</span>}
      <span className="@max-[31rem]:hidden"> · {key}</span>
    </>
  );
}

export function CourtControls({ scopeRef, scored, serving = false, rally, showTips, canHit, canBlock, panelOpen, onAction, onHoldChange }: {
  scopeRef: React.RefObject<HTMLDivElement | null>; scored: boolean; serving?: boolean; rally: number; showTips: boolean;
  canHit: boolean; canBlock: boolean; panelOpen: boolean; onAction: (action: string) => void;
  onHoldChange?: (action: string, held: boolean) => void;
}) {
  const canInRallyHit = canHit && (!scored || rally > 0);
  const canAct = canHit || canBlock;
  const input = useGameInput({
    enabled: canAct, directions: "none", scopeRef,
    globalActions: panelOpen ? globalCourtActions : allGlobalCourtActions,
    actionKeys: serving ? serveKeys : allKeys, onAction,
  });
  const onHoldChangeRef = useRef(onHoldChange);
  onHoldChangeRef.current = onHoldChange;
  useEffect(() => {
    let prevServe = Boolean(input.current.actions.serve);
    onHoldChangeRef.current?.("serve", prevServe);
    return input.subscribe(() => {
      const nextServe = Boolean(input.current.actions.serve);
      if (nextServe !== prevServe) {
        prevServe = nextServe;
        onHoldChangeRef.current?.("serve", nextServe);
      }
    });
  }, [input]);
  return (
    <div
      className="mt-1 rounded-xl bg-[#fff6e4] p-1.5 font-semibold text-[#503522]
        [&_.touch-pad-actions]:gap-0.5! [&_button]:min-w-11! [&_button]:cursor-pointer [&_button]:rounded-lg! [&_button]:px-0.5!
        [&_button]:text-xs! @max-[24rem]:[&_button]:text-[11px]! [&_button]:leading-tight! [&_button]:flex-auto!
        [&_button:disabled]:cursor-default [&_button:disabled]:opacity-60"
      onClick={(event) => event.stopPropagation()}
    >
      <TouchPad className="my-0!" label="Volleyball controls" input={input} layout="none" actions={[
        serving
          ? { id: "serve", label: actionLabel("Serve", "H"), ariaLabel: "Serve · H", disabled: !canHit }
          : {
            id: "bump", label: actionLabel("Bump", "H", scored ? "" : " / dive"),
            ariaLabel: scored ? "Bump · H" : "Bump / dive · H", disabled: !canHit,
          },
        { id: "jump", label: actionLabel("Jump", "Space"), ariaLabel: "Jump", disabled: !canBlock },
        { id: "set", label: actionLabel("Set", "J"), ariaLabel: "Set", disabled: !canInRallyHit },
        { id: "spike", label: actionLabel("Spike", "K"), ariaLabel: "Spike", disabled: !canInRallyHit },
        { id: "send", label: actionLabel("Send", "G", " over"), ariaLabel: "Send over · G", disabled: !canInRallyHit },
        { id: "block", label: actionLabel("Block", "L"), ariaLabel: "Block", disabled: !canBlock },
      ]} />
      {!scored && (
        <p id="volleyball-tips" hidden={!showTips} className="mt-1 [@media(max-height:500px)]:hidden">
          {canAct ? "Set, jump by the net to spike or block" : "Step inside the court lines to play"}
        </p>
      )}
    </div>
  );
}
