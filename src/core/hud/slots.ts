"use client";

import React from "react";
import { CharacterPicker } from "../avatars/CharacterPicker";
import { EmoteBar } from "../features/emotes/EmoteBar";
import { FactoryToastBanner } from "../FactoryUpdates";
import { SpatialChatBar } from "../features/chat/SpatialChatBar";
import { FollowingPill } from "../features/follow/FollowingPill";
import { LiveUpdateBanner } from "../features/live-update/LiveUpdateBanner";
import { CoreControlsRows, RoomMenu } from "../features/room-menu/RoomMenu";
import { RecoveringServingBanner } from "../features/servings/RecoveringServingBanner";
import { NowPlaying } from "../features/vinyl/NowPlaying";
import { GuestCard } from "../features/directory/GuestCard";
import { GitHubWriteConfirm } from "../features/github-writes/GitHubWriteConfirm";
import { IdeaOrbDialog } from "../features/idea-orbs/IdeaOrbDialog";
import { Participants } from "../features/directory/Participants";
import { VoiceControl } from "../features/voice/VoiceControl";
import { PlayerActions, SkateActions, WalkStick } from "../features/movement/PlayerActions";
import { StickerPicker } from "../features/stickers/StickerPicker";
import { useChat } from "../features/chat/ChatProvider";
import { useNotifications } from "../features/notifications/NotificationsProvider";
import { useRoomTransport } from "../transport/RoomTransportContext";
import { useHudUi } from "./HudUiContext";
import { InteractableSheet } from "./InteractableSheet";
import { MenuSwitch } from "./MenuSwitch";
import { PortalPrompt } from "./PortalPrompt";

export type HudSlotId =
  | "top-bar"
  | "cafe-menu:ambience"
  | "cafe-menu:controls"
  | "status-banner"
  | "center-overlay"
  | "bottom-bar"
  | "chat-composer";

export interface HudSlotPropsMap {
  "top-bar": Record<string, never>;
  "cafe-menu:ambience": Record<string, never>;
  "cafe-menu:controls": { pointer: "fine" | "coarse" };
  "status-banner": Record<string, never>;
  "center-overlay": Record<string, never>;
  "bottom-bar": Record<string, never>;
  "chat-composer": Record<string, never>;
}

export interface HudSlotItem<P = Record<string, never>> {
  id: string;
  slot: HudSlotId;
  order: number;
  Component: React.ComponentType<P>;
}

function ParticipantsSlot() {
  const { spinning, participantsOpen, setParticipantsOpen, dmThread, setDmThread } = useHudUi();
  return React.createElement(Participants, {
    compact: spinning,
    open: participantsOpen,
    thread: dmThread,
    onOpenChange: setParticipantsOpen,
    onThreadChange: setDmThread,
  });
}

function CharacterPickerSlot() {
  const { spinning } = useHudUi();
  return React.createElement(CharacterPicker, { compact: spinning });
}

function NotificationsSwitchSlot() {
  const { notifications } = useNotifications();
  return React.createElement(MenuSwitch, {
    label: "Browser Notifications",
    ...notifications,
  });
}

function GuestCardSlot() {
  const { overlayOpen, openGuestDm } = useHudUi();
  if (overlayOpen) return null;
  return React.createElement(GuestCard, { onOpenDM: openGuestDm });
}

function IdeaOrbDialogSlot() {
  const { overlayOpen } = useHudUi();
  if (overlayOpen) return null;
  return React.createElement(IdeaOrbDialog);
}

function PlayerActionsSlot() {
  const { focusChat } = useHudUi();
  return React.createElement(PlayerActions, { focusChat });
}

function WalkStickSlot() {
  const { activeRoom } = useRoomTransport();
  const { overlayOpen } = useHudUi();
  if (overlayOpen) return null;
  return React.createElement(WalkStick, { key: activeRoom.slug });
}

function StickerPickerSlot() {
  const { sendChat } = useChat();
  return React.createElement(StickerPicker, {
    onSend: (stickerId) => sendChat({ stickerId }),
  });
}

type HudSlotRegistry = {
  [S in HudSlotId]: readonly HudSlotItem<HudSlotPropsMap[S]>[];
};

function sortSlot<P>(items: readonly HudSlotItem<P>[]): readonly HudSlotItem<P>[] {
  return [...items].sort((a, b) => a.order - b.order);
}

let cachedRegistry: HudSlotRegistry | null = null;

function getSlotRegistry(): HudSlotRegistry {
  if (!cachedRegistry) {
    cachedRegistry = {
      "top-bar": sortSlot([
        { id: "room-menu", slot: "top-bar", order: 10, Component: RoomMenu },
        { id: "participants", slot: "top-bar", order: 20, Component: ParticipantsSlot },
        { id: "voice", slot: "top-bar", order: 25, Component: VoiceControl },
        { id: "now-playing", slot: "top-bar", order: 30, Component: NowPlaying },
        { id: "character-picker", slot: "top-bar", order: 40, Component: CharacterPickerSlot },
      ]),
      "cafe-menu:ambience": sortSlot([
        { id: "notifications-switch", slot: "cafe-menu:ambience", order: 40, Component: NotificationsSwitchSlot },
      ]),
      "cafe-menu:controls": sortSlot([
        { id: "core-controls", slot: "cafe-menu:controls", order: 10, Component: CoreControlsRows },
      ]),
      "status-banner": sortSlot([
        { id: "following-pill", slot: "status-banner", order: 10, Component: FollowingPill },
        { id: "recovering-serving", slot: "status-banner", order: 20, Component: RecoveringServingBanner },
        { id: "live-update", slot: "status-banner", order: 30, Component: LiveUpdateBanner },
        { id: "factory-toast", slot: "status-banner", order: 40, Component: FactoryToastBanner },
      ]),
      "center-overlay": sortSlot([
        { id: "interactable-sheet", slot: "center-overlay", order: 10, Component: InteractableSheet },
        { id: "portal-prompt", slot: "center-overlay", order: 20, Component: PortalPrompt },
        { id: "guest-card", slot: "center-overlay", order: 30, Component: GuestCardSlot },
        { id: "idea-orb-dialog", slot: "center-overlay", order: 35, Component: IdeaOrbDialogSlot },
        { id: "github-write-confirm", slot: "center-overlay", order: 40, Component: GitHubWriteConfirm },
      ]),
      "bottom-bar": sortSlot([
        { id: "player-actions", slot: "bottom-bar", order: 10, Component: PlayerActionsSlot },
        { id: "skate-actions", slot: "bottom-bar", order: 15, Component: SkateActions },
        { id: "walk-stick", slot: "bottom-bar", order: 20, Component: WalkStickSlot },
        { id: "spatial-chat-bar", slot: "bottom-bar", order: 30, Component: SpatialChatBar },
      ]),
      "chat-composer": sortSlot([
        { id: "emote-bar", slot: "chat-composer", order: 10, Component: EmoteBar },
        { id: "sticker-picker", slot: "chat-composer", order: 20, Component: StickerPickerSlot },
      ]),
    };
  }
  return cachedRegistry;
}

export function getHudSlotItems<S extends HudSlotId>(slot: S): readonly HudSlotItem<HudSlotPropsMap[S]>[] {
  return getSlotRegistry()[slot];
}

type HudSlotProps<S extends HudSlotId> =
  HudSlotPropsMap[S] extends Record<string, never>
    ? { slot: S; props?: undefined }
    : { slot: S; props: HudSlotPropsMap[S] };

export function HudSlot<S extends HudSlotId>({ slot, props }: HudSlotProps<S>) {
  const items = getHudSlotItems(slot);
  return React.createElement(
    React.Fragment,
    null,
    items.map(({ id, Component }) =>
      React.createElement(Component as React.ComponentType<Record<string, unknown>>, {
        key: id,
        ...(props ?? {}),
      }),
    ),
  );
}
