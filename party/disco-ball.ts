export const MAX_CLICKS = 16;
const IDLE_MS = 30_000;

interface DiscoBall {
  clicks: number;
  clickedAt: number;
  poppedAt: number;
}

const initial: DiscoBall = { clicks: 0, clickedAt: 0, poppedAt: 0 };

// A single dated snapshot also works after hibernation, without a reset timer
// or a client write racing the next guest's tap.
export function readDiscoBall(value: unknown): DiscoBall {
  const ball = value as DiscoBall | null;
  if (!ball || !Number.isInteger(ball.clicks) || ball.clicks < 0 || ball.clicks >= MAX_CLICKS ||
      !Number.isFinite(ball.clickedAt) || !Number.isFinite(ball.poppedAt)) return initial;
  return ball;
}

export function discoPopTime(ball: DiscoBall, now: number) {
  const idleAt = ball.clickedAt + IDLE_MS;
  return ball.clicks && now >= idleAt ? idleAt : ball.poppedAt;
}

export function growDiscoBall(value: unknown, now: number): DiscoBall {
  const ball = readDiscoBall(value);
  const clicks = now >= ball.clickedAt + IDLE_MS ? 1 : ball.clicks + 1;
  if (clicks === MAX_CLICKS) return { clicks: 0, clickedAt: now, poppedAt: now };
  return { clicks, clickedAt: now, poppedAt: discoPopTime(ball, now) };
}

export function discoRadius(ball: DiscoBall, now: number) {
  // Briefly show the final 5% step before the mirrors burst.
  if (!ball.clicks && ball.poppedAt && now - ball.poppedAt < 180) return 0.43 * 1.05 ** MAX_CLICKS;
  return 0.43 * 1.05 ** (now >= ball.clickedAt + IDLE_MS ? 0 : ball.clicks);
}
