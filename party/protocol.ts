export type Vec3 = [number, number, number];

export interface PlayerState {
  id: string;
  name: string;
  color: string;
  hatColor: string;
  avatarId?: string;
  position: Vec3;
  rotationY: number;
  heldItem: string | null;
  role: string | null;
  joinedAt: number;
}

export interface SpatialChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  position: Vec3;
  timestamp: number;
}

export type ClientMessage =
  | {
      type: "join";
      name: string;
      color: string;
      hatColor: string;
      avatarId?: string;
      position?: Vec3;
      rotationY?: number;
      heldItem?: string | null;
      role?: string | null;
    }
  | {
      type: "move";
      position: Vec3;
      rotationY: number;
    }
  | {
      type: "update_profile";
      name?: string;
      avatarId?: string;
      heldItem?: string | null;
      role?: string | null;
    }
  | {
      type: "chat";
      text: string;
    }
  | {
      type: "ns_event";
      namespace: string;
      event: string;
      payload: unknown;
    }
  | {
      type: "ns_state_set";
      namespace: string;
      key: string;
      value: unknown;
    };

export type ServerMessage =
  | {
      type: "welcome";
      selfId: string;
      players: Record<string, PlayerState>;
      recentChat: SpatialChatMessage[];
      roomState: Record<string, Record<string, unknown>>;
    }
  | {
      type: "player_joined";
      player: PlayerState;
    }
  | {
      type: "player_updated";
      player: PlayerState;
    }
  | {
      type: "player_left";
      id: string;
    }
  | {
      type: "chat";
      message: SpatialChatMessage;
    }
  | {
      type: "ns_event";
      namespace: string;
      event: string;
      payload: unknown;
      senderId: string;
      timestamp: number;
    }
  | {
      type: "ns_state_updated";
      namespace: string;
      key: string;
      value: unknown;
      senderId: string;
    }
  | {
      type: "error";
      code: string;
      message: string;
    };
