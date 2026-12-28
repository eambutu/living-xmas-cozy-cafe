import { clamp } from "../../rooms/arcade/art";
import type { GameOptions, Round } from "../../rooms/arcade/play";
import { finish, gate, spacing, type Rider, type Run } from "./course";
import { drawSlope } from "./slope";

function rider(lane: number): Rider {
  return { lane, lean: 0, points: 0, lastGain: 0 };
}

function steer(player: Rider, axis: number, dt: number) {
  player.lane = clamp(player.lane + axis * dt * 4.3, 0, 4);
  player.lean += (axis - player.lean) * Math.min(1, dt * 10);
}

function cross(player: Rider, row: string) {
  const tile = row[Math.round(player.lane)];
  player.lastGain = tile === "B" ? 30 : tile === "." ? 10 : 0;
  player.points += player.lastGain;
}

export function createGame(options?: GameOptions): Round {
  const versus = options?.players === 2;
  const red = rider(versus ? 1 : 2);
  const blue = versus ? rider(3) : null;
  const run: Run = { route: Math.floor(Math.random() * 16), distance: 0, red, blue };
  return {
    score: 0,
    status: versus ? "P1 0 · P2 0" : "500 m to go",
    finished: false,
    step(dt, axis, axis2 = 0) {
      if (this.finished) return;
      steer(red, axis, dt);
      if (blue) steer(blue, axis2, dt);

      const index = Math.floor(run.distance / spacing);
      run.distance = Math.min(finish, run.distance + dt * (12 + run.distance * 0.02));
      if (run.distance >= finish) {
        this.finished = true;
        if (blue) {
          this.winner = red.points === blue.points ? "draw" : red.points > blue.points ? "p1" : "p2";
          const result = this.winner === "draw" ? "Draw!" : this.winner.toUpperCase() + " wins!";
          this.status = result + " " + red.points + "–" + blue.points;
        } else {
          this.status = "Finish · 500 m";
        }
      } else if (run.distance >= (index + 1) * spacing) {
        const row = gate(index, run.route);
        cross(red, row);
        if (blue) cross(blue, row);
        this.p1Score = red.points;
        this.p2Score = blue?.points;
        this.score = Math.max(red.points, blue?.points ?? 0);
        this.status = blue
          ? "P1 " + red.points + " · P2 " + blue.points
          : finish - (index + 1) * spacing + " m to go";
      }
    },
    draw: c => drawSlope(c, run),
    snapshot: () => ({ ...run, red: { ...red }, blue: blue && { ...blue } }),
  };
}
