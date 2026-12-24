"use client";

import { ModuleErrorBoundary } from "../ModuleErrorBoundary";
import { useInteractions } from "../features/interactions/InteractionsProvider";
import { usePresence } from "../features/presence/PresenceProvider";
import { useHudUi } from "./HudUiContext";

export function InteractableSheet() {
  const {
    ideaIntake,
    worldFeed,
    overlaySection,
    overlayStationId,
    targets,
    interact,
    panelOnLeft,
    setActiveInteractableSlug,
    setActivePortalPrompt,
  } = useInteractions();
  const { setWorking } = usePresence();
  const { activeInteractable, overlayGeneration, setEditingIdea } = useHudUi();
  const ActiveOverlay = activeInteractable?.Overlay;
  if (!ActiveOverlay || !activeInteractable) return null;

  return (
    <div
      data-overlay={activeInteractable.slug}
      data-section={activeInteractable === ideaIntake ? undefined : overlaySection}
      className={`pointer-events-auto max-h-[min(100%,45dvh)] w-full self-end overflow-y-auto overscroll-contain rounded-3xl shadow-2xl has-[>.menu-sheet]:flex has-[>.menu-sheet]:overflow-visible has-[>.menu-sheet]:rounded-[7px] [&>.menu-sheet]:max-h-full [&>.menu-sheet]:w-full max-sm:has-[>.menu-sheet]:max-h-[min(100%,68dvh)] pointer-coarse:self-end pointer-coarse:has-[>.menu-sheet]:max-h-[min(100%,85dvh)] pointer-coarse:has-[>.menu-sheet]:rounded-t-2xl pointer-coarse:has-[>.menu-sheet]:rounded-b-lg sm:max-h-full sm:max-w-[min(50vw,24rem)] sm:self-center sm:pointer-coarse:self-end [@media(pointer:coarse)_and_(max-height:500px)]:has-[>.menu-sheet]:max-h-full ${panelOnLeft ? "sm:mr-auto" : "sm:ml-auto"}`}
    >
      <ModuleErrorBoundary moduleSlug={activeInteractable.slug} mode="ui">
        <ActiveOverlay
          key={`${activeInteractable.slug}:${overlayGeneration}`}
          slug={activeInteractable.slug}
          section={overlaySection}
          stationId={overlayStationId}
          visitStation={activeInteractable.stations ? (id) => {
            const station = targets.find(target => target.kind === "station" &&
              target.item === activeInteractable && target.station.id === id);
            if (station) interact(station, true);
          } : undefined}
          setEditingIdea={activeInteractable === ideaIntake ? setEditingIdea : undefined}
          openIdeaIntake={activeInteractable === worldFeed && ideaIntake?.Overlay ? (hasCommentDrafts) => {
            if (hasCommentDrafts && !window.confirm("Discard unsent comments and open Prompt a Change?")) return;
            setActivePortalPrompt(null);
            setActiveInteractableSlug(ideaIntake.slug);
          } : undefined}
          openFactoryIssue={activeInteractable === ideaIntake && worldFeed?.Overlay ? (issueNumber) => {
            setActivePortalPrompt(null);
            setActiveInteractableSlug(worldFeed.slug, `#${issueNumber}`);
          } : undefined}
          setWorking={activeInteractable.workstation ? (working) => setWorking(activeInteractable, working) : undefined}
          onClose={() => setActiveInteractableSlug(null)}
        />
      </ModuleErrorBoundary>
    </div>
  );
}
