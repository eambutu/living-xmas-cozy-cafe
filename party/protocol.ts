import type { ActivitiesClientMessage } from "./protocol/activities";
import type { CandlesClientMessage } from "./protocol/candles";
import type { ChatClientMessage, ChatServerMessage } from "./protocol/chat";
import type { CommonClientMessage, CommonServerMessage } from "./protocol/common";
import type { HearthClientMessage, HearthServerMessage } from "./protocol/hearth";
import type { MovementClientMessage } from "./protocol/movement";
import type { NamespaceClientMessage, NamespaceServerMessage } from "./protocol/namespace";
import type { PresenceClientMessage, PresenceServerMessage } from "./protocol/presence";
import type { ServingsClientMessage, ServingsServerMessage } from "./protocol/servings";
import type { Snowball, SnowballClientMessage } from "./protocol/snowballs";
import type { VoiceClientMessage, VoiceServerMessage } from "./protocol/voice";
import type { WorldTicket } from "./protocol/world";

export * from "./protocol/common";
export * from "./protocol/presence";
export * from "./protocol/movement";
export * from "./protocol/chat";
export * from "./protocol/servings";
export * from "./protocol/snowballs";
export * from "./protocol/activities";
export * from "./protocol/hearth";
export * from "./protocol/candles";
export * from "./protocol/namespace";
export * from "./protocol/stickers";
export * from "./protocol/emotes";
export * from "./protocol/follow";
export * from "./protocol/moderation";
export * from "./protocol/voice";
export * from "./protocol/world";

export type ClientMessage =
  | CommonClientMessage
  | PresenceClientMessage
  | MovementClientMessage
  | ChatClientMessage
  | ServingsClientMessage
  | SnowballClientMessage
  | ActivitiesClientMessage
  | HearthClientMessage
  | CandlesClientMessage
  | NamespaceClientMessage
  | VoiceClientMessage;

export type ServerMessage =
  | CommonServerMessage
  | PresenceServerMessage
  | WorldTicket
  | HearthServerMessage
  | ServingsServerMessage
  | Snowball
  | ChatServerMessage
  | NamespaceServerMessage
  | VoiceServerMessage;
