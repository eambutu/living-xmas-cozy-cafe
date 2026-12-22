import { MathUtils, type Object3D, Quaternion, Vector3 } from "three";
import type { Seat, Vec3 } from "@/sdk/types";
import type { Activity } from "../../../party/protocol";
import type { CoasterSlide } from "../features/servings/coasterSlide";

const { smoothstep } = MathUtils;

// Transform once from the table into the seated figure's local axes.
function relativeTo(seat: Seat, floorY: number, [x, y, z]: Vec3) {
  const sin = Math.sin(seat.rotationY);
  const cos = Math.cos(seat.rotationY);
  return new Vector3(
    cos * (x - seat.x) - sin * (z - seat.z),
    y - floorY,
    sin * (x - seat.x) + cos * (z - seat.z),
  );
}

// One timeline keeps both paws, the moving detail and the eyes in step.
export class ActivityPose {
  readonly center: Vector3;
  readonly ideaPhone: boolean;
  readonly scootZ: number = 0;
  private readonly table?: { spot: Vec3; rotation: Quaternion; z: number };
  readonly onLap: boolean = false;
  readonly left = new Vector3();
  readonly right = new Vector3();
  readonly nib = new Vector3();
  readonly penAxis = new Vector3();
  readonly origin?: Vector3;
  readonly destination?: Vector3;
  readonly slide?: CoasterSlide;
  private start?: number;
  open = 0;
  lid = 0;
  sway = 0;
  turn = 0;
  scroll = 0;
  pitch = 0;
  glow = 0;

  constructor(activity: "phone" | "book");
  constructor(activity: Activity, seat: Seat, floorY: number, spot?: Vec3, slide?: CoasterSlide);
  constructor(readonly activity: Activity, seat?: Seat, floorY = 0, spot?: Vec3, slide?: CoasterSlide) {
    // Temporary idea poses don't take a seat, even when the guest is sitting.
    this.ideaPhone = activity === "phone" && !seat;
    if (activity === "phone" || activity === "book") {
      this.center = activity === "book" ? new Vector3(0, 0.88, 0.53) : new Vector3(0, 0.865, this.ideaPhone ? 0.55 : 0.49);
    } else {
      const table = seat && spot && relativeTo(seat, floorY, spot);
      if (seat && spot && table && Math.abs(table.x) <= 0.2 && table.z >= 0.5 && table.z <= 1.21 &&
          table.y >= 0.5 && table.y <= 0.65) {
        // Stay on the cushion and leave room for the sweater at the near edge.
        this.table = { spot, rotation: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), seat.rotationY), z: table.z };
        this.scootZ = MathUtils.clamp(Math.min(table.z - 0.59, (seat.tableEdge ?? table.z - 0.4) - 0.38), 0, 0.28);
        this.center = table;
        this.center.z -= this.scootZ;
      } else {
        this.onLap = true;
        this.center = activity === "journal" ? new Vector3(0, 0.63, 0.59) : new Vector3(0, 0.55, 0.525);
        return;
      }
    }
    if (slide && seat) {
      this.slide = slide;
      // PlacedServing slides horizontally at the destination's height.
      this.origin = relativeTo(seat, floorY, slide.origin);
      this.destination = relativeTo(seat, floorY, slide.destination);
      this.origin.y = this.destination.y;
    }
  }

  placeProp(prop: Object3D) {
    if (!this.table || !prop.parent) {
      prop.position.copy(this.center);
      prop.quaternion.identity();
      return;
    }
    // Cancel the entire moving seat frame, including sit-in and shoulder taps.
    prop.parent.worldToLocal(prop.position.fromArray(this.table.spot));
    prop.parent.getWorldQuaternion(prop.quaternion).invert().multiply(this.table.rotation);
  }

  update(time: number, scootZ = this.scootZ) {
    if (this.table) this.center.z = this.table.z - scootZ;
    this.start ??= time;
    const elapsed = time - this.start;
    const slideTime = this.slide?.elapsed(time) ?? Infinity;
    const t = Math.min(elapsed, slideTime - 0.69);
    if (this.slide && this.origin && this.destination && t < 0) {
      const side = Math.sign(this.destination.x - this.origin.x);
      const push = side > 0 ? this.left : this.right;
      push.lerpVectors(this.origin, this.destination, this.slide.progress(time));
      // Meet the near rim of the saucer, not the middle of the cup.
      push.x -= side * 0.26;
      push.y += 0.16;
      push.z -= scootZ + 0.21;
      const free = side > 0 ? this.right : this.left;
      free.set(side * 0.44, 0.53, 0.1);
      this.pitch = 0.35 * smoothstep(elapsed, 0, 0.25);
      return;
    }
    this.open = smoothstep(t, 0, 0.28);
    this.sway = Math.sin(t * 1.68) * 0.05;
    this.pitch = 0.45 + this.sway;
    switch (this.activity) {
      case "laptop": {
        this.lid = smoothstep(t, 0.16, 0.66);
        this.glow = this.lid;
        const glance = smoothstep(Math.sin(t * 1.42), -0.55, 0.22);
        this.pitch = 0.35 + glance * 0.22;
        const typing = smoothstep(Math.cos(t * 1.8), -0.95, -0.55);
        const tap = Math.sin(t * 16) * typing * 0.028;
        const row = -0.15;
        const spread = this.onLap ? 0.245 : 0.26;
        this.left.set(-spread + this.sway * 0.3, 0.165 + tap, row + this.sway * 0.2);
        this.right.set(spread + this.sway * 0.3, 0.165 - tap, row - this.sway * 0.2);
        break;
      }
      case "phone": {
        this.glow = this.open;
        const beat = t % 1.86;
        const flick = smoothstep(beat, 0.28, 0.64);
        this.scroll = (Math.floor(t / 1.86) + smoothstep(beat, 0.31, 0.93)) / 3;
        this.left.set(-0.21, -0.108, -0.09);
        const swipe = flick - smoothstep(beat, 0.81, 1.32);
        this.right.set(0.222 - swipe * 0.029, -0.13 + 0.124 * swipe, -0.11 + 0.026 * swipe);
        break;
      }
      case "book": {
        this.turn = smoothstep(t % 6.2, 4.61, 5.55);
        const sweep = Math.sin(this.turn * Math.PI);
        this.left.set(-0.366, -0.095, -0.13 - this.sway);
        this.right.set(0.366 - 0.23 * sweep, -0.095 + 0.13 * sweep, this.sway - 0.13 - 0.04 * sweep);
        break;
      }
      case "journal": {
        const line = t % 2.4;
        const stroke = smoothstep(line, 0, 2) - smoothstep(line, 2, 2.4);
        this.nib.set(0.064 + 0.211 * stroke, 0.105 + (line > 2 ? 0.046 : 0), 0.103 - 0.049 * (Math.floor(t / 2.4) % 5) + 0.023 * Math.sin(t * 23));
        this.left.set(-0.274, 0.212, -0.23);
        // The paw guides the barrel from the near edge as the nib crosses the page.
        this.right.set(this.nib.x + 0.1, this.nib.y + 0.145, -0.24);
        this.penAxis.subVectors(this.right, this.nib).normalize();
        this.pitch = 0.54 + this.sway;
      }
    }
    this.left.add(this.center);
    this.right.add(this.center);
  }
}
