import { MathUtils } from "three";
import { servingSpots } from "@/content/rooms/tavern/layout";

// Both the paw and the dish sample the same clock, starting on the first
// rendered frame. A welcome only carries the final placement.
export class CoasterSlide {
  private previous?: number;
  private age = 0;
  readonly origin;
  readonly destination;

  constructor(readonly from: string, readonly to: string, readonly dishId: string) {
    this.origin = servingSpots[from];
    this.destination = servingSpots[to];
  }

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
