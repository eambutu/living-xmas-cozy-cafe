import { MathUtils } from "three";
import type { Vec3 } from "@/sdk/types";

// Both the paw and the dish sample the same clock, starting on the first
// rendered frame. A welcome only carries the final placement.
export class CoasterSlide {
  private previous?: number;
  private age = 0;
  constructor(
    readonly from: string,
    readonly to: string,
    readonly dishId: string,
    readonly origin: Vec3,
    readonly destination: Vec3,
  ) {}

  finish() {
    this.age = Infinity;
  }

  elapsed(time: number) {
    // Even a dropped frame during shader compilation should leave
    // intermediate poses visible. Multiple samples per frame add zero.
    this.age += Math.min(0.12, time - (this.previous ?? time));
    this.previous = time;
    return this.age;
  }

  progress(time: number) {
    return MathUtils.smoothstep(this.elapsed(time), 0.14, 0.69);
  }
}
