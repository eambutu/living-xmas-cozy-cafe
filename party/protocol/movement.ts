import type { Activity } from "./activities";
import type { Vec3 } from "./common";

export type Gait = "walk" | "skate";

export type MovementClientMessage =
  | {
      type: "move";
      position: Vec3;
      rotationY: number;
      seatId?: string | null;
      /** True for a walking segment (including its final position), false for a relocation. */
      walking?: boolean;
      coasting?: boolean;
      sprinting?: boolean;
      activity?: Activity;
    }
  | { type: "set_gait"; gait: Gait };
