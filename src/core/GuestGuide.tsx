import { useEffect } from "react";
import { useRoomTransport } from "./transport/RoomTransportContext";
import { useInteractions } from "./features/interactions/InteractionsProvider";
import { usePresence } from "./features/presence/PresenceProvider";
import { steps } from "./useTutorial";

const hints = {
  move: (
    <>
      Take a stroll. Use WASD or arrows,{" "}
      <span className="pointer-coarse:hidden">or double-click open floor.</span>
      <span className="hidden pointer-coarse:inline">drag the stick or tap open floor.</span>
    </>
  ),
  interact: "Try a seat, switch or prop. Tap its prompt or press E nearby.",
  greet: "Say hello in nearby chat, tap the smile to emote, or press 1 to wave.",
  door: "Explore another room. Walk up to a door and tap its prompt or press E.",
  idea: "Have a wish for the Tavern? Visit the Factory Idea Drop or type /change in chat.",
};

export function GuestGuide() {
  const { tutorial: { step, skip, complete } } = usePresence();
  const { targets, ideaIntake, setActiveInteractableSlug } = useInteractions();
  const unavailable = (step === "idea" && !ideaIntake?.Overlay) ||
    (step === "door" && !targets.some(target => target.kind === "portal" && target.built));
  useEffect(() => {
    if (unavailable) complete(step);
  }, [unavailable, complete, step]);
  if (step === "done" || unavailable) return null;
  return (
    <aside
      aria-label="Tavern tutorial"
      className="row-start-2 mt-2 flex w-full max-w-sm items-center gap-2 justify-self-center rounded-2xl rounded-tl-sm border border-[#e5bd79] bg-[#fff6e4]/95 py-2 pr-2 pl-4 text-sm leading-snug shadow-md"
    >
      <div>
        <div aria-live="polite" aria-atomic="true">
          <strong className="block font-serif text-[#325545]">A host’s tip · {steps.indexOf(step) + 1} of {steps.length}</strong>
          {hints[step]}
        </div>
        {step === "idea" && ideaIntake?.Overlay && (
          <button
            type="button"
            className="pointer-events-auto min-h-11 cursor-pointer font-bold text-[#325545] underline underline-offset-4"
            onClick={() => setActiveInteractableSlug(ideaIntake.slug)}
          >
            Open Idea Drop
          </button>
        )}
      </div>
      <button
        type="button"
        className="pointer-events-auto min-h-11 shrink-0 cursor-pointer rounded-full bg-[#325545] px-3 font-semibold text-[#fff6e4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#912f27]"
        onClick={skip}
      >
        Skip
      </button>
    </aside>
  );
}

export function ThingsToTry({ onReplay }: { onReplay: () => void }) {
  const { activeRoom, roomInteractables } = useRoomTransport();
  const { targets } = useInteractions();
  const { tutorial } = usePresence();
  const suggestions = new Set([
    activeRoom.hint ?? activeRoom.description,
    ...targets.filter(target => target.kind === "prop" || target.kind === "firewood").map(target => target.label),
    ...roomInteractables.map(item => item.hint ?? item.promptLabel ?? item.title),
  ]);
  return (
    <div>
      <details>
        <summary className="cursor-pointer py-3 font-serif font-bold text-[var(--pine)]">Things to try</summary>
        <ul className="list-disc space-y-1 pl-5 text-sm marker:text-[var(--brass)]">
          {Array.from(suggestions, text => <li key={text}>{text}</li>)}
        </ul>
      </details>
      <button
        type="button"
        className="menu-row font-semibold"
        onClick={() => {
          tutorial.replay();
          onReplay();
        }}
      >
        Replay tutorial
      </button>
    </div>
  );
}
