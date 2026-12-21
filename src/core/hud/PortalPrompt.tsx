"use client";

import { MenuSheet } from "@/sdk/Menu";
import { useInteractions } from "../features/interactions/InteractionsProvider";
import { useHudUi } from "./HudUiContext";

export function PortalPrompt() {
  const { activePortalPrompt, setActivePortalPrompt } = useInteractions();
  const { activeInteractable } = useHudUi();
  if (!activePortalPrompt || activeInteractable?.Overlay) return null;

  return (
    <MenuSheet
      title={`${activePortalPrompt.label} — Unbuilt Room`}
      eyebrow="Beyond the tavern"
      onClose={() => setActivePortalPrompt(null)}
      className="max-h-full w-full max-w-md pointer-coarse:self-end"
    >
      <p>What belongs behind this door? Close this prompt, then use <code>/idea &lt;your idea&gt;</code> in chat. The Tavern Factory screens ideas. Follow selected projects with <code>/factory</code>.</p>
    </MenuSheet>
  );
}
