import { MathUtils, Vector3, type Group } from "three";
import type { Vec3 } from "@/sdk/types";
import { LANDING_MS } from "../../../../party/hearth";

const { lerp, smoothstep } = MathUtils;

// The avatar and the single log on the grate sample the same accepted toss.
export class FirewoodPose {
  readonly grip = { position: new Vector3(), yaw: 0 };
  gripping = false;
  weight = 0;
  lean = 0;
  private lift = 0;

  constructor(readonly playerId: string, private start: number, private hearth: Vec3) {}

  update(actor: Group, figure: Group, seated: boolean) {
    this.gripping = false;
    const t = (Date.now() - this.start) / LANDING_MS;
    if (!actor.visible || t < 0 || t >= 2) return false;
    const dx = this.hearth[0] - actor.position.x;
    const dz = this.hearth[2] - actor.position.z;
    if (Math.hypot(dx, dz) > 3.5) return false;

    this.weight = smoothstep(t, 0, 0.32) - smoothstep(t, 0.96, 1.87);
    this.lift = smoothstep(t, 0.36, 0.68) - smoothstep(t, 0.72, 1.38);
    this.lean = 0.13 * this.weight + 0.16 * this.lift;
    if (!seated) {
      const turn = Math.atan2(dx, dz) - actor.rotation.y;
      const face = smoothstep(t, 0, 0.75) - smoothstep(t, 1.08, 2);
      figure.rotation.y = lerp(figure.rotation.y, Math.atan2(Math.sin(turn), Math.cos(turn)), face);
    }
    this.grip.yaw = actor.rotation.y + figure.rotation.y;
    this.gripping = t < 1;
    return true;
  }

  apply(side: number, hand: Vector3) {
    hand.x = lerp(hand.x, side * 0.31, this.weight);
    hand.y = lerp(hand.y, 0.68 + 0.3 * this.lift, this.weight);
    hand.z = lerp(hand.z, 0.49 + 0.1 * this.lift, this.weight);
  }

  positionLog(body: Group) {
    // Rest the log on the paws, including the torso's forward pitch.
    const center = this.grip.position;
    this.apply(0, center.set(0, 0.517, 0.083));
    center.y += 0.1;
    center.z += 0.05;
    body.localToWorld(center);
  }
}
