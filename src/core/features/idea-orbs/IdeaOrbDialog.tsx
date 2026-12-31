"use client";

import { useEffect, useRef } from "react";
import { MenuAction } from "@/sdk/Menu";
import { useWorldContext } from "../../WorldContext";
import { IdeaByline } from "./IdeaByline";
import { outcomeKey } from "./ideas";
import { markOutcomeSeen } from "./seenOutcomes";
import { setSelectedIdea, useSelectedIdea } from "./selectedIdea";

function closeAndRestoreFocus(ideaNumber: number) {
  setSelectedIdea(null);
  requestAnimationFrame(() => {
    const orb = document.querySelector<HTMLElement>(`[data-idea-orb="${ideaNumber}"]`)
      ?? document.querySelector<HTMLElement>("[data-idea-orb]");
    orb?.focus({ preventScroll: true });
  });
}

export function IdeaOrbDialog() {
  const selection = useSelectedIdea();
  const idea = selection?.idea;
  const { nowTick } = useWorldContext();
  const card = useRef<HTMLElement>(null);
  const outcome = idea && outcomeKey(idea);

  useEffect(() => {
    if (!outcome) return;
    const viewed = () => {
      if (!document.hidden) markOutcomeSeen(outcome);
    };
    viewed();
    document.addEventListener("visibilitychange", viewed);
    return () => document.removeEventListener("visibilitychange", viewed);
  }, [outcome]);

  useEffect(() => {
    if (!idea) return;
    const ideaNumber = idea.number;
    function dismiss(event: PointerEvent) {
      const target = event.target as Node | null;
      if (card.current?.contains(target)) return;
      if (target instanceof Element && target.closest("[data-idea-orb]")) return;
      setSelectedIdea(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeAndRestoreFocus(ideaNumber);
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [idea]);

  if (!selection || !idea) return null;

  const { ideas } = selection;
  const index = ideas.indexOf(idea);
  const fullText = idea.fullText ?? idea.text;

  return (
    <section
      ref={card}
      role="dialog"
      aria-label={`Idea #${idea.number} by ${idea.by}`}
      data-testid="idea-orb-dialog"
      className="menu-sheet pointer-events-auto mb-2 max-h-full w-[min(360px,calc(100vw-24px))] self-end sm:self-center"
    >
      <div className="flex items-center gap-3 border-b-3 border-double border-[#ce9b50] bg-linear-to-br from-[#14352e] via-[#245343] to-[#11332e] px-3.5 py-2.5 text-[#ffefd1]">
        <div className="min-w-0 flex-1">
          <div className="menu-caption text-[#f4ce88]">Visitor Idea · #{idea.number}</div>
          <h2 className="font-serif text-base leading-snug font-semibold tracking-tight">
            <IdeaByline idea={idea} age={nowTick - idea.created} />
          </h2>
        </div>
        <button
          type="button"
          autoFocus
          aria-label="Close"
          title="Close"
          onClick={() => closeAndRestoreFocus(idea.number)}
          className="menu-close shrink-0"
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.8">
            <path d="M3 3l10 10M3 13 13 3" />
          </svg>
        </button>
      </div>
      <div key={idea.number} tabIndex={0} className="menu-paper min-h-0 flex-1 overflow-y-auto overscroll-contain !pt-3.5 !pb-4">
        <p dir="auto" className="wrap-anywhere text-sm leading-relaxed text-[#40261b]">
          {fullText}
        </p>
      </div>
      {ideas.length > 1 && (
        <MenuAction
          className="mx-3 mb-3 !min-h-11"
          onClick={() => setSelectedIdea({ idea: ideas[(index + 1) % ideas.length], ideas })}
        >
          Next idea · {index + 1} of {ideas.length}
        </MenuAction>
      )}
    </section>
  );
}
