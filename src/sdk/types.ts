import type { ComponentType } from "react";
import type { Order, PlayerState, SpatialChatMessage, Vec3 } from "../../party/protocol";

export type { Order, PlayerState, SpatialChatMessage, Vec3 };

export interface RoomBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Floor coordinates are local to the room or interactable that owns them. */
export type Footprint = { x: number; z: number } & (
  | { radius: number }
  | { width: number; depth: number; rotationY?: number }
);

export interface Seat {
  id: string;
  x: number;
  z: number;
  /** Top of the cushion, in meters above the floor. */
  height: number;
  rotationY: number;
  /** Render the seat in its own local space for exact pointer hits on the entire model. */
  Component?: ComponentType;
  /** Optional pointer target relative to the cushion top, facing along the seat's local Z axis. */
  backrest?: { width: number; height: number; depth: number; setback: number; tilt: number; rotationY?: number };
  /** Optional side view for seats facing away from the camera. */
  viewAngle?: number;
  /** Camera focus in the seat owner's space. Defaults to 1.4 m ahead of the cushion. */
  lookTarget?: Vec3;
}

export interface Furnishings {
  /** Solid circles or rotated boxes, before adding the guest's 0.45 m radius. */
  colliders?: readonly Footprint[];
  /** Original name for colliders. Use one spelling per module. */
  obstacles?: readonly Footprint[];
  seats?: readonly Seat[];
}

export interface PortalDefinition {
  Component?: ComponentType;
  id: string;
  label: string;
  position: Vec3;
  /** Face local +Z into the room. Pair with a door targeting this room at the destination. */
  rotationY?: number;
  targetRoomSlug: string;
  /** Shown if targetRoomSlug has not been built by a contributor yet */
  comingSoonPrompt?: string;
}

export interface RoomComponentProps {
  roomSlug: string;
}

export interface RoomDefinition extends Furnishings {
  slug: string;
  title: string;
  description: string;
  /** Clear floor point for direct entry and unpaired arrivals. */
  spawnPosition: Vec3;
  /** Limits for the guest's center on the X/Z plane. */
  bounds: RoomBounds;
  /** Local footprints for active plugins that don't declare their own. */
  interactableObstacles?: Record<string, readonly Footprint[]>;
  ambientColor?: string;
  /** Supply the room's own lighting in Component instead of the default rig. */
  customLighting?: boolean;
  skyColor?: string;
  portals?: PortalDefinition[];
  Component: ComponentType<RoomComponentProps>;
}

export interface InteractableComponentProps {
  slug: string;
  isNear: boolean;
  isOpen: boolean;
  openOverlay: () => void;
  openSection?: (section: string) => void;
  closeOverlay: () => void;
}

export interface InteractableOverlayProps {
  slug: string;
  section?: string;
  /** Enter this interactable's workstation, or return to the last safe approach. */
  setWorking?: (working: boolean) => void;
  onClose: () => void;
}

/** The same model can appear in a display case, on a tray and in a paw. */
export interface Consumable {
  name: string;
  kind: "drink" | "food";
  portions: number;
  Component: ComponentType<{ remaining: number }>;
}

export interface InteractableDefinition extends Furnishings {
  slug: string;
  roomSlug: string;
  title: string;
  promptLabel?: string;
  /** Local tooltip anchor and horizontal halo radii, in meters. */
  cue?: { anchor: Vec3; radii: [number, number] };
  position: Vec3;
  /** A voluntary standing position in local coordinates, e.g. behind a bar. */
  workstation?: { x: number; z: number; rotationY: number };
  /** Local point to frame alongside the guest while their order is on display. */
  pickup?: { x: number; z: number };
  interactionRadius?: number;
  consumables?: readonly Consumable[];
  Component: ComponentType<InteractableComponentProps>;
  Overlay?: ComponentType<InteractableOverlayProps>;
}

export interface SpatialChatEntry extends SpatialChatMessage {
  distance: number;
  /** 0..1 attenuation based on 3D distance from the local player */
  clarity: number;
}
