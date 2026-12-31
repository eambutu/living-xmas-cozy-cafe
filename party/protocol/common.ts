export type Vec3 = [number, number, number];

export const TAP_COOLDOWN_MS = 5000;
export const LOOK_INTERVAL_MS = 100;
// Relay each guest's movement and profile edits at most this often.
export const PLAYER_RELAY_INTERVAL_MS = 50;
export const JOIN_COOLDOWN_MS = 1000;
export const MAX_NAME_LENGTH = 24;

export function guestName(value: unknown): string {
  if (typeof value !== "string") return "";
  const bounded = value.replace(/[\r\n\t]+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
  // maxLength counts UTF-16 units. Drop lone surrogates left by a cut pair.
  const name = bounded.replace(/[\uD800-\uDFFF]/gu, "").trim();
  // Require a visible base character without stripping joiners or accents from names.
  return /[^\s\p{Cc}\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u.test(name) ? name : "";
}

// Whole degrees relative to the body's forward axis. Positive pitch looks down.
export interface HeadLook {
  headYaw: number;
  headPitch: number;
}

export function headLook(yaw: number, pitch: number): HeadLook {
  return {
    headYaw: Math.round(Math.max(-40, Math.min(40, yaw))),
    headPitch: Math.round(Math.max(-15, Math.min(15, pitch))),
  };
}

export const ROOM_SWITCH_CODE = 4002;
export const CONNECTION_TIMEOUT_CODE = 4000;
export const ROOM_JOIN_TIMEOUT_MS = 15_000;
export const SOCKET_BACKOFF = {
  // Initial WebGL shader compilation can block the main thread past partysocket's 4s default.
  connectionTimeout: ROOM_JOIN_TIMEOUT_MS,
  minReconnectionDelay: 3000,
  maxReconnectionDelay: 30_000,
  reconnectionDelayGrowFactor: 2,
};
export const HEARTBEAT_INTERVAL_MS = 30_000;
export const CONNECTION_TIMEOUT_MS = 150_000;
export const PROP_COOLDOWN_MS = 800;

const consoleCommands = [
  "status", "agents", "ship", "coffee", "cozy", "credits", "sudo coffee", "meow", "git blame",
] as const;
export type ConsoleCommand = typeof consoleCommands[number];

export function isConsoleCommand(value: unknown): value is ConsoleCommand {
  return consoleCommands.some(command => command === value);
}

export type CommonClientMessage = { type: "ping" };

export type CommonServerMessage = {
  type: "error";
  code: string;
  message: string;
  seatId?: string;
};
