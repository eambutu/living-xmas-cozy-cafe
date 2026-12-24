import type { CandleId } from "../../party/candles";
import type { ComponentType, ReactNode, RefObject } from "react";
import type { Order, PlayerState, SpatialChatMessage, Vec3 } from "../../party/protocol";

export type { Order, PlayerState, SpatialChatMessage, Vec3 };
export type { Gait } from "../../party/protocol";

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

export interface RoomSurface {
  id: string;
  kind: "ice";
  area: Footprint;
}

export interface Seat {
  id: string;
  x: number;
  z: number;
  /** Top of the cushion, in meters above the floor. */
  height: number;
  rotationY: number;
  /** Forward clearance from the seat center to the near edge of its work surface. */
  tableEdge?: number;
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
  /** Read opening.current in useFrame for the door swing (0 closed, 1 open). */
  Component?: ComponentType<{ opening: RefObject<number> }>;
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

export interface CandlePlacement {
  wick: CandleId;
  position: Vec3;
  height: number;
  reach?: number;
}

export interface RoomDefinition extends Furnishings {
  Lighting?: ComponentType<{ children: ReactNode; ambientColor: string; power: RefObject<number> }>;
  hearth?: { position: Vec3; Component: ComponentType; candles: CandlePlacement[] };
  candleKit?: {
    placements: CandlePlacement[];
    stand: Vec3;
    Textures: ComponentType<{ children: ReactNode }>;
    Candle: ComponentType<{ height: number; burning: boolean; changedAt?: number }>;
    LighterStand: ComponentType<{ available: boolean }>;
    Lighter: ComponentType<{ spark?: number }>;
  };
  servingSpots?: Record<string, Vec3>;
  slug: string;
  title: string;
  description: string;
  /** Things to try in this room. Defaults to the room description. */
  hint?: string;
  /** Decorative HTML/SVG artwork and/or a preferred position from top left (0–1). */
  map?: { x?: never; y?: never; Preview: ComponentType } | { x: number; y: number; Preview?: ComponentType };
  /** Clear floor point for direct entry and unpaired arrivals. */
  spawnPosition: Vec3;
  /** Limits for the guest's center on the X/Z plane. */
  bounds: RoomBounds;
  /** Non-solid areas under the guest's center, in room coordinates. */
  surfaces?: readonly RoomSurface[];
  /** Local footprints for active plugins that don't declare their own. */
  interactableObstacles?: Record<string, readonly Footprint[]>;
  /** Inactive plugin slug → decorative replacement, positioned and turned by its room-space collider. */
  interactableFallbacks?: Record<string, { Component: ComponentType; collider: Footprint }>;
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
  /** Pass through to direct orders so the camera frames the selected station. */
  stationId?: string;
  /** Available to the Factory board when Idea Drop is enabled. */
  openIdeaIntake?: (hasCommentDrafts: boolean) => void;
  /** Available to Idea Drop when the Factory board is enabled. */
  openFactoryIssue?: (issueNumber: number) => void;
  /** Enter this interactable's workstation, or return to the last safe approach. */
  setWorking?: (working: boolean) => void;
  /** Walk to one of this counter's stations and open its sheet on arrival. */
  visitStation?: (stationId: string) => void;
  /** Idea Drop only: signal an active edit without sharing draft content. */
  setEditingIdea?: (editing: boolean) => void;
  onClose: () => void;
}

/** The same model can appear in a display case, on a tray and in a paw. */
export interface Consumable {
  name: string;
  kind: "drink" | "food";
  portions: number;
  Component: ComponentType<{ remaining: number }>;
}

/** All positions are relative to the owning interactable, except cue (relative to the station). */
export interface Station {
  id: string;
  position: Vec3;
  /** Local X/Z offsets for walking. The engine keeps both approaches on the floor. */
  approach: Vec3;
  staffApproach?: Vec3;
  interactionRadius?: number;
  label: string;
  section: string;
  cue?: { anchor: Vec3; radii: [number, number]; height?: number; vertical?: boolean };
  /** Optional label and camera framing during direct preparation. */
  preparation?: { kind: Consumable["kind"]; label: string; viewAngle: number };
  Component: ComponentType;
}

/** Keep the original timeline even if the server's barista has left the machine. */
export interface ServingHandoff {
  startedAt: number;
  baristaId?: string;
}

export interface ServingLayout {
  tray: Vec3[];
  worktop: Vec3[];
  Component: ComponentType<{ name: string; ready: boolean; remaining?: number; handoff?: ServingHandoff }>;
}

export interface InteractableDefinition extends Furnishings {
  stations?: readonly Station[];
  candles?: readonly CandlePlacement[];
  serving?: ServingLayout;
  slug: string;
  roomSlug: string;
  title: string;
  promptLabel?: string;
  /** Things to try in the room menu. Defaults to the prompt or title. */
  hint?: string;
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

export type SpatialChatEntry = SpatialChatMessage & {
  distance: number;
  /** 0..1 attenuation based on 3D distance from the local player */
  clarity: number;
};
