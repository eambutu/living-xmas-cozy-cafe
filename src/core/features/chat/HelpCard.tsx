"use client";

import { useEffect, useRef } from "react";
import { hudParchment } from "../../hudStyles";
import type { HelpResult, HelpTopic } from "./helpTopics";

interface HelpCardProps {
  result: HelpResult;
  overlayOpen?: boolean;
  onSelectTopic: (topic: HelpTopic) => void;
  onShowOverview: () => void;
  onClose: () => void;
}

export function HelpCard({ result, overlayOpen = false, onSelectTopic, onShowOverview, onClose }: HelpCardProps) {
  const cardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (overlayOpen && !(event.target instanceof Node && cardRef.current?.contains(event.target))) return;
      event.stopPropagation();
      onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose, overlayOpen]);

  const chipClass =
    "min-h-11 cursor-pointer rounded-full border border-[#d6ab67] bg-[#fffaf0] px-3 py-1.5 text-left text-xs font-semibold text-[#325545] transition hover:bg-[#f4dfb6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#912f27]";

  return (
    <section
      ref={cardRef}
      role="region"
      aria-label="Cafe help"
      data-testid="chat-help-card"
      className={`pointer-events-auto min-h-0 w-full shrink overflow-y-auto overscroll-contain rounded-2xl ${hudParchment} p-3 text-xs leading-relaxed text-[#452d21] shadow-xl max-h-[min(22rem,100%)]`}
    >
      <div className="sticky top-0 z-10 -mx-3 -mt-3 flex items-center justify-between gap-2 border-b border-[#e5bd79]/70 bg-[#fff6e4]/95 px-3 py-1.5 backdrop-blur-sm">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold tracking-wide text-[#7a5b3e] uppercase">
            Cafe help · Only visible to you
          </p>
        </div>
        <button
          type="button"
          aria-label="Close help"
          onClick={(event) => {
            event.stopPropagation();
            onClose();
          }}
          className="-my-1 -mr-1.5 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-[#325545] transition hover:bg-[#f4e4ca] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#912f27]"
        >
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>

      <div aria-live="polite" aria-atomic="true" className="mt-2 space-y-2.5">
        {result.kind === "overview" && (
          <>
            <h2 className="font-serif text-sm font-bold text-[#325545]">
              How can I help?
            </h2>
            <p className="text-[13px] leading-snug text-[#452d21]">
              Type <code>/help &lt;question&gt;</code> in chat (for example,{" "}
              <em>/help how do I add my GitHub username to my avatar</em>), or pick a topic below:
            </p>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {result.topics.map((topic) => (
                <button
                  key={topic.id}
                  type="button"
                  className={chipClass}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelectTopic(topic);
                  }}
                >
                  {topic.chip}
                </button>
              ))}
            </div>
          </>
        )}

        {result.kind === "answer" && (
          <>
            <h2 className="font-serif text-sm font-bold text-[#325545]">
              {result.topic.title}
            </h2>
            <p className="text-[13px] leading-snug text-[#452d21]">
              {result.topic.answer}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {result.related.map((topic) => (
                <button
                  key={topic.id}
                  type="button"
                  className={chipClass}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelectTopic(topic);
                  }}
                >
                  {topic.chip}
                </button>
              ))}
              <button
                type="button"
                className={chipClass}
                onClick={(event) => {
                  event.stopPropagation();
                  onShowOverview();
                }}
              >
                All topics
              </button>
            </div>
          </>
        )}

        {result.kind === "no-match" && (
          <>
            <h2 className="font-serif text-sm font-bold text-[#325545]">
              No matching help topic yet
            </h2>
            <p className="text-[13px] leading-snug text-[#452d21]">
              I couldn&apos;t find a guide for that question. Pick a topic below, or use{" "}
              <code>/change &lt;idea&gt;</code> if you&apos;d like to suggest a new feature.
            </p>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {result.suggestions.map((topic) => (
                <button
                  key={topic.id}
                  type="button"
                  className={chipClass}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelectTopic(topic);
                  }}
                >
                  {topic.chip}
                </button>
              ))}
              <button
                type="button"
                className={chipClass}
                onClick={(event) => {
                  event.stopPropagation();
                  onShowOverview();
                }}
              >
                All topics
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
