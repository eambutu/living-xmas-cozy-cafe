"use client";

import React from "react";
import { RoomTransportProvider } from "./transport/RoomTransportContext";
import { NotificationsProvider } from "./features/notifications/NotificationsProvider";
import { ModerationProvider } from "./features/moderation/ModerationProvider";
import { DirectoryProvider } from "./features/directory/DirectoryProvider";
import { PresenceProvider } from "./features/presence/PresenceProvider";
import { ServingsProvider } from "./features/servings/ServingsProvider";
import { TavernPropsProvider } from "./features/tavern-props/TavernPropsProvider";
import { ActivitiesProvider } from "./features/activities/ActivitiesProvider";
import { ChatProvider } from "./features/chat/ChatProvider";
import { MovementProvider } from "./features/movement/MovementProvider";
import { FollowProvider } from "./features/follow/FollowProvider";
import { InteractionsProvider } from "./features/interactions/InteractionsProvider";
import { VoiceProvider } from "./features/voice/VoiceProvider";
import { WorldCompatBridge } from "./WorldCompatBridge";

export { useWorldContext } from "./WorldContext";
export type { WorldContextValue } from "./WorldCompatBridge";

export function WorldProvider({
  children,
  fireplace,
}: {
  children: React.ReactNode;
  fireplace: boolean;
}) {
  return (
    <RoomTransportProvider>
      <NotificationsProvider>
        <ModerationProvider>
          <DirectoryProvider>
            <PresenceProvider>
              <ServingsProvider>
                <TavernPropsProvider fireplace={fireplace}>
                  <ActivitiesProvider>
                    <ChatProvider>
                      <MovementProvider>
                        <FollowProvider>
                          <InteractionsProvider>
                            <VoiceProvider>
                              <WorldCompatBridge>{children}</WorldCompatBridge>
                            </VoiceProvider>
                          </InteractionsProvider>
                        </FollowProvider>
                      </MovementProvider>
                    </ChatProvider>
                  </ActivitiesProvider>
                </TavernPropsProvider>
              </ServingsProvider>
            </PresenceProvider>
          </DirectoryProvider>
        </ModerationProvider>
      </NotificationsProvider>
    </RoomTransportProvider>
  );
}
