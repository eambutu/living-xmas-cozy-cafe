import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

const ROOT = process.cwd();
const read = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), "utf8");

test("WorldProvider is a thin static composition of transport, focused feature providers, and WorldCompatBridge", () => {
  const source = read("src/core/WorldProvider.tsx");
  const lines = source.trim().split("\n");
  expect(lines.length).toBeLessThanOrEqual(60);

  // No feature state or socket dispatch left in WorldProvider.tsx.
  expect(source).not.toMatch(/\buseState\b|\buseEffect\b|\buseReducer\b|\bPartySocket\b|\bswitch\s*\(/);

  // Static nested composition in explicit provider order.
  for (const provider of [
    "RoomTransportProvider",
    "NotificationsProvider",
    "ModerationProvider",
    "DirectoryProvider",
    "PresenceProvider",
    "ServingsProvider",
    "TavernPropsProvider",
    "ActivitiesProvider",
    "ChatProvider",
    "MovementProvider",
    "FollowProvider",
    "InteractionsProvider",
    "VoiceProvider",
    "WorldCompatBridge",
  ]) {
    expect(source).toContain(`<${provider}`);
  }

  // Legacy re-exports preserved for existing consumers and @sdk hooks.
  expect(source).toMatch(/export\s*\{\s*useWorldContext\s*\}\s*from\s*["']\.\/WorldContext["']/);
  expect(source).toMatch(/export\s+type\s*\{\s*WorldContextValue\s*\}\s*from\s*["']\.\/WorldCompatBridge["']/);
});

test("each focused feature provider lives under src/core/features/ and exports its provider and hook", () => {
  const expectedProviders = [
    ["src/core/features/moderation/ModerationProvider.tsx", "ModerationProvider", "useModeration"],
    ["src/core/features/directory/DirectoryProvider.tsx", "DirectoryProvider", "useDirectoryStore"],
    ["src/core/features/presence/PresenceProvider.tsx", "PresenceProvider", "usePresence"],
    ["src/core/features/notifications/NotificationsProvider.tsx", "NotificationsProvider", "useNotifications"],
    ["src/core/features/movement/MovementProvider.tsx", "MovementProvider", "useMovement"],
    ["src/core/features/follow/FollowProvider.tsx", "FollowProvider", "useFollow"],
    ["src/core/features/chat/ChatProvider.tsx", "ChatProvider", "useChat"],
    ["src/core/features/servings/ServingsProvider.tsx", "ServingsProvider", "useServingsStore"],
    ["src/core/features/activities/ActivitiesProvider.tsx", "ActivitiesProvider", "useActivities"],
    ["src/core/features/tavern-props/TavernPropsProvider.tsx", "TavernPropsProvider", "useTavernProps"],
    ["src/core/features/interactions/InteractionsProvider.tsx", "InteractionsProvider", "useInteractions"],
    ["src/core/features/voice/VoiceProvider.tsx", "VoiceProvider", "useVoice"],
  ] as const;

  for (const [file, providerName, hookName] of expectedProviders) {
    const source = read(file);
    expect(source).toContain(`export function ${providerName}`);
    expect(source).toContain(`export function ${hookName}`);
  }
});

test("migrated HUD components consume focused feature hooks instead of useWorldContext", () => {
  const migratedHudFiles = [
    "src/core/HudOverlay.tsx",
    "src/core/hud/HudShell.tsx",
    "src/core/hud/HudUiContext.tsx",
    "src/core/hud/InteractableSheet.tsx",
    "src/core/hud/PortalPrompt.tsx",
    "src/core/hud/slots.ts",
    "src/core/features/chat/SpatialChatBar.tsx",
    "src/core/features/follow/FollowingPill.tsx",
    "src/core/features/live-update/LiveUpdateBanner.tsx",
    "src/core/features/room-menu/RoomMenu.tsx",
    "src/core/features/servings/RecoveringServingBanner.tsx",
    "src/core/features/vinyl/NowPlaying.tsx",
    "src/core/features/directory/Participants.tsx",
    "src/core/features/directory/GuestCard.tsx",
    "src/core/features/movement/PlayerActions.tsx",
    "src/core/features/emotes/EmoteBar.tsx",
    "src/core/features/chat/Mentions.tsx",
    "src/core/features/voice/VoiceControl.tsx",
    "src/core/WelcomeCard.tsx",
    "src/core/GuestGuide.tsx",
    "src/core/avatars/CharacterPicker.tsx",
  ];

  for (const file of migratedHudFiles) {
    const source = read(file);
    expect(source, `${file} should not depend on monolithic useWorldContext`).not.toContain("useWorldContext");
  }
});

test("WorldCompatBridge composes all focused hooks into WorldContext.Provider", () => {
  const source = read("src/core/WorldCompatBridge.tsx");
  for (const hook of [
    "useRoomTransport",
    "useNotifications",
    "useDirectoryStore",
    "usePresence",
    "useServingsStore",
    "useTavernProps",
    "useActivities",
    "useChat",
    "useMovement",
    "useFollow",
    "useInteractions",
    "useVoice",
  ]) {
    expect(source).toContain(`${hook}(`);
  }
  expect(source).toContain("<WorldContext.Provider");
});
