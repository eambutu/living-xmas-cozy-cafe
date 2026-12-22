import { createDispatcher } from "../dispatch";
import { createActivitiesHandler } from "./activities";
import { createCandlesHandler } from "./candles";
import { createChatHandler } from "./chat";
import { createEmotesHook } from "./emotes";
import { createHearthHandler } from "./hearth";
import { createMovementHandler } from "./movement";
import { createNamespaceHandler } from "./namespace";
import { createPresenceHandler } from "./presence";
import { createServingsHandler } from "./servings";
import { createSnowballsHandler } from "./snowballs";
import { createTennisHandler } from "./tennis";
import { createVoiceHandler } from "./voice";

export function createRoomDispatcher() {
  const servings = createServingsHandler();
  const candles = createCandlesHandler();
  const snowballs = createSnowballsHandler();
  const activities = createActivitiesHandler({ servings, candles });
  const movement = createMovementHandler({ servings, activities });
  const presence = createPresenceHandler({ servings, movement, snowballs });
  const namespace = createNamespaceHandler({ movement });
  namespace.registerNamespaceEventHook(createEmotesHook());
  namespace.registerNamespaceEventHook(servings.createOrderServedHook());
  namespace.registerNamespaceStateHook(servings.createBaristaStateHook());
  return createDispatcher([
    presence,
    movement,
    createChatHandler(),
    snowballs,
    servings,
    activities,
    createHearthHandler(),
    candles,
    namespace,
    createTennisHandler(namespace),
    createVoiceHandler(),
  ]);
}
