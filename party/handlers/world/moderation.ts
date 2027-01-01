import type { WorldConnection, WorldContext, WorldFeatureHandler } from "../../dispatch";
import { verifyModToken } from "../../moderation-token";
import {
  COMMUNITY_MUTE_DECAY_MS,
  DEFAULT_BLOCK_THRESHOLD,
  KICK_COOLDOWN_MS,
  KICKED_CLOSE_CODE,
  KICKED_CLOSE_REASON,
  MIN_BLOCKER_PRESENCE_MS,
  SMALL_ROOM_BLOCK_THRESHOLD,
  SMALL_ROOM_POPULATION_LIMIT,
  isMaintainerAction,
} from "../../protocol/moderation";

export const STORAGE_MODERATION_VOTES_KEY = "moderation:votes:v1";
export const STORAGE_MODERATION_SALT_KEY = "moderation:ip_salt";
export const STORAGE_MODERATION_OVERRIDES_KEY = "moderation:overrides:v1";
export const STORAGE_MODERATION_KICKS_KEY = "moderation:kicks:v1";
export const MAX_TRACKED_TARGETS = 500;
export const MAX_VOTES_PER_TARGET = 50;
const MAX_VOTES_PER_IP_PER_TARGET = 3;
const MAX_RECENTLY_SEEN_VISITORS = 1000;
const RATE_LIMIT_WINDOW_MS = 10_000;
const MAX_EVENTS_PER_WINDOW = 8;

export interface BlockVote {
  blockerVisitorId: string;
  ipHash: string;
  createdAt: number;
}

export interface ModerationHandlerOptions {
  now?: () => number;
  minPresenceMs?: number;
  decayMs?: number;
  kickCooldownMs?: number;
  moderationSecret?: string | (() => string | null);
}

export interface ModerationHandler extends WorldFeatureHandler {
  getCommunityMutedFor: (selfVisitorId?: string) => string[];
  getActiveVotes: (targetVisitorId: string) => readonly BlockVote[];
  getMaintainerMutes: () => string[];
  isKicked: (visitorId?: string, ipHash?: string) => boolean;
}

export function sanitizeVisitorId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return null;
  return trimmed;
}

export function extractClientIp(request: Request): string | null {
  const candidates = [
    request.headers.get("cf-connecting-ip"),
    request.headers.get("x-forwarded-for")?.split(",")[0],
    request.headers.get("x-real-ip"),
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    let ip = raw.trim().toLowerCase();
    const ipv4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(ip);
    if (ipv4WithPort) ip = ipv4WithPort[1];
    if (ip && ip.length <= 128) return ip;
  }
  return null;
}

export function generateIpSalt(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashClientIp(ip: string | null, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${ip ?? "unknown"}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function countUniqueBlockers(votes: readonly BlockVote[]): number {
  const seenVisitors = new Set<string>();
  const seenIps = new Set<string>();
  let count = 0;
  for (const vote of votes) {
    if (seenVisitors.has(vote.blockerVisitorId)) continue;
    if (vote.ipHash && seenIps.has(vote.ipHash)) continue;
    seenVisitors.add(vote.blockerVisitorId);
    if (vote.ipHash) seenIps.add(vote.ipHash);
    count += 1;
  }
  return count;
}

export function blockThresholdForPopulation(population: number | null): number {
  if (population !== null && population <= SMALL_ROOM_POPULATION_LIMIT) {
    return SMALL_ROOM_BLOCK_THRESHOLD;
  }
  return DEFAULT_BLOCK_THRESHOLD;
}

function activeRoomPopulationForTarget(
  ctx: WorldContext,
  targetVisitorId: string,
  excludeGuestId?: string,
): number | null {
  let targetRoom: string | null = null;
  for (const [guestId, guest] of ctx.guests) {
    if (excludeGuestId && guestId === excludeGuestId) continue;
    if (guest.visitorId === targetVisitorId) {
      targetRoom = guest.roomSlug;
      break;
    }
  }
  if (!targetRoom) return null;
  const uniqueOccupants = new Set<string>();
  for (const [guestId, guest] of ctx.guests) {
    if (excludeGuestId && guestId === excludeGuestId) continue;
    if (guest.roomSlug !== targetRoom) continue;
    uniqueOccupants.add(guest.visitorId ?? guest.id);
  }
  return uniqueOccupants.size;
}

function sanitizeStoredVotes(raw: unknown): Map<string, BlockVote[]> {
  const result = new Map<string, BlockVote[]>();
  if (!raw || typeof raw !== "object") return result;
  for (const [targetKey, value] of Object.entries(raw as Record<string, unknown>)) {
    const targetVisitorId = sanitizeVisitorId(targetKey);
    if (!targetVisitorId || !Array.isArray(value)) continue;
    const votes: BlockVote[] = [];
    const seenBlockers = new Set<string>();
    for (const item of value) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const blockerVisitorId = sanitizeVisitorId(obj.blockerVisitorId);
      const ipHash = typeof obj.ipHash === "string" ? obj.ipHash.slice(0, 64) : "";
      const createdAt =
        typeof obj.createdAt === "number" && Number.isFinite(obj.createdAt) && obj.createdAt >= 0
          ? obj.createdAt
          : 0;
      if (!blockerVisitorId || blockerVisitorId === targetVisitorId || seenBlockers.has(blockerVisitorId)) {
        continue;
      }
      seenBlockers.add(blockerVisitorId);
      votes.push({ blockerVisitorId, ipHash, createdAt });
      if (votes.length >= MAX_VOTES_PER_TARGET) break;
    }
    if (votes.length > 0) {
      result.set(targetVisitorId, votes);
      if (result.size >= MAX_TRACKED_TARGETS) break;
    }
  }
  return result;
}

function sanitizeStoredOverrides(raw: unknown): Set<string> {
  const result = new Set<string>();
  if (!Array.isArray(raw)) return result;
  for (const item of raw) {
    const id = sanitizeVisitorId(item);
    if (!id) continue;
    result.add(id);
    if (result.size >= MAX_TRACKED_TARGETS) break;
  }
  return result;
}

function sanitizeStoredExpiryMap(raw: unknown, maxKeyLen: number): Map<string, number> {
  const result = new Map<string, number>();
  if (!raw || typeof raw !== "object") return result;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const trimmed = key.trim();
    if (!trimmed || trimmed.length > maxKeyLen) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;
    result.set(trimmed, value);
    if (result.size >= MAX_TRACKED_TARGETS) break;
  }
  return result;
}

function sanitizeStoredKicks(raw: unknown): {
  visitors: Map<string, number>;
  ips: Map<string, number>;
} {
  if (!raw || typeof raw !== "object") {
    return { visitors: new Map(), ips: new Map() };
  }
  const obj = raw as Record<string, unknown>;
  return {
    visitors: sanitizeStoredExpiryMap(obj.visitors, 128),
    ips: sanitizeStoredExpiryMap(obj.ips, 64),
  };
}

function evictOldestExpiryEntry(map: Map<string, number>, incomingKey: string) {
  if (map.size < MAX_TRACKED_TARGETS || map.has(incomingKey)) return;
  let oldestKey: string | null = null;
  let oldestExp = Infinity;
  for (const [key, exp] of map) {
    if (exp < oldestExp) {
      oldestExp = exp;
      oldestKey = key;
    }
  }
  if (oldestKey) map.delete(oldestKey);
}

export function createModerationHandler(options: ModerationHandlerOptions = {}): ModerationHandler {
  const now = options.now ?? (() => Date.now());
  const minPresenceMs = options.minPresenceMs ?? MIN_BLOCKER_PRESENCE_MS;
  const decayMs = options.decayMs ?? COMMUNITY_MUTE_DECAY_MS;
  const kickCooldownMs = options.kickCooldownMs ?? KICK_COOLDOWN_MS;

  const votesByTarget = new Map<string, BlockVote[]>();
  const maintainerMutes = new Set<string>();
  const kickedVisitors = new Map<string, number>();
  const kickedIps = new Map<string, number>();
  const eventTimestampsByKey = new Map<string, number[]>();
  const recentlySeenVisitors = new Map<string, number>();
  let mutedTargets = new Set<string>();

  function resolveSecret(ctx: WorldContext): string | null {
    if (typeof options.moderationSecret === "function") {
      return options.moderationSecret();
    }
    if (typeof options.moderationSecret === "string") {
      return options.moderationSecret;
    }
    return ctx.moderationSecret?.() ?? null;
  }

  function noteSeenVisitor(visitorId: string | undefined, currentTime: number) {
    const cleaned = sanitizeVisitorId(visitorId);
    if (!cleaned) return;
    recentlySeenVisitors.set(cleaned, currentTime);
    if (recentlySeenVisitors.size > MAX_RECENTLY_SEEN_VISITORS) {
      let oldestKey: string | null = null;
      let oldestTs = Infinity;
      for (const [id, ts] of recentlySeenVisitors) {
        if (currentTime - ts >= decayMs) {
          recentlySeenVisitors.delete(id);
        } else if (ts < oldestTs) {
          oldestTs = ts;
          oldestKey = id;
        }
      }
      if (recentlySeenVisitors.size > MAX_RECENTLY_SEEN_VISITORS && oldestKey) {
        recentlySeenVisitors.delete(oldestKey);
      }
    }
  }

  function isRateLimited(key: string, currentTime: number): boolean {
    const cutoff = currentTime - RATE_LIMIT_WINDOW_MS;
    const prev = eventTimestampsByKey.get(key) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);
    if (recent.length >= MAX_EVENTS_PER_WINDOW) {
      eventTimestampsByKey.set(key, recent);
      return true;
    }
    recent.push(currentTime);
    eventTimestampsByKey.set(key, recent);
    if (eventTimestampsByKey.size > 1000) {
      for (const [k, stamps] of eventTimestampsByKey) {
        if (stamps.every((ts) => ts <= cutoff)) eventTimestampsByKey.delete(k);
      }
    }
    return false;
  }

  function isKnownTarget(ctx: WorldContext, targetVisitorId: string, currentTime: number): boolean {
    if (votesByTarget.has(targetVisitorId) || maintainerMutes.has(targetVisitorId)) return true;
    for (const guest of ctx.guests.values()) {
      if (guest.visitorId === targetVisitorId) return true;
    }
    const seenAt = recentlySeenVisitors.get(targetVisitorId);
    if (seenAt !== undefined && currentTime - seenAt < decayMs) return true;
    return false;
  }

  function pruneExpiredVotes(currentTime: number): boolean {
    let changed = false;
    for (const [targetId, votes] of votesByTarget) {
      const kept = votes.filter((vote) => currentTime - vote.createdAt < decayMs);
      if (kept.length !== votes.length) {
        changed = true;
        if (kept.length === 0) votesByTarget.delete(targetId);
        else votesByTarget.set(targetId, kept);
      }
    }
    return changed;
  }

  function pruneExpiredKicks(currentTime: number): boolean {
    let changed = false;
    for (const [visitorId, expiresAt] of kickedVisitors) {
      if (expiresAt <= currentTime) {
        kickedVisitors.delete(visitorId);
        changed = true;
      }
    }
    for (const [ipHash, expiresAt] of kickedIps) {
      if (expiresAt <= currentTime) {
        kickedIps.delete(ipHash);
        changed = true;
      }
    }
    return changed;
  }

  async function persistVotes(ctx: WorldContext): Promise<void> {
    if (votesByTarget.size === 0) {
      await ctx.storage.delete(STORAGE_MODERATION_VOTES_KEY);
      return;
    }
    const serialized: Record<string, BlockVote[]> = {};
    for (const [targetId, votes] of votesByTarget) {
      serialized[targetId] = votes;
    }
    await ctx.storage.put(STORAGE_MODERATION_VOTES_KEY, serialized);
  }

  async function persistOverrides(ctx: WorldContext): Promise<void> {
    if (maintainerMutes.size === 0) {
      await ctx.storage.delete(STORAGE_MODERATION_OVERRIDES_KEY);
      return;
    }
    await ctx.storage.put(STORAGE_MODERATION_OVERRIDES_KEY, [...maintainerMutes]);
  }

  async function persistKicks(ctx: WorldContext): Promise<void> {
    if (kickedVisitors.size === 0 && kickedIps.size === 0) {
      await ctx.storage.delete(STORAGE_MODERATION_KICKS_KEY);
      return;
    }
    const visitors: Record<string, number> = {};
    for (const [id, exp] of kickedVisitors) visitors[id] = exp;
    const ips: Record<string, number> = {};
    for (const [ip, exp] of kickedIps) ips[ip] = exp;
    await ctx.storage.put(STORAGE_MODERATION_KICKS_KEY, { visitors, ips });
  }

  function computeMutedTargets(ctx: WorldContext, excludeGuestId?: string): Set<string> {
    const next = new Set<string>(maintainerMutes);
    for (const [targetId, votes] of votesByTarget) {
      const uniqueCount = countUniqueBlockers(votes);
      if (uniqueCount <= 0) continue;
      const threshold = blockThresholdForPopulation(
        activeRoomPopulationForTarget(ctx, targetId, excludeGuestId),
      );
      if (uniqueCount >= threshold) {
        next.add(targetId);
      }
    }
    return next;
  }

  function getCommunityMutedFor(selfVisitorId?: string): string[] {
    const overrides: string[] = [];
    const communityOnly: string[] = [];
    for (const id of mutedTargets) {
      if (selfVisitorId && id === selfVisitorId) continue;
      if (maintainerMutes.has(id)) overrides.push(id);
      else communityOnly.push(id);
    }
    overrides.sort();
    communityOnly.sort();
    return [...overrides, ...communityOnly].slice(0, MAX_TRACKED_TARGETS);
  }

  function isKicked(visitorId?: string, ipHash?: string): boolean {
    const currentTime = now();
    const cleanedVisitor = sanitizeVisitorId(visitorId);
    if (cleanedVisitor) {
      const exp = kickedVisitors.get(cleanedVisitor);
      if (exp !== undefined) {
        if (exp > currentTime) return true;
        kickedVisitors.delete(cleanedVisitor);
      }
    }
    const cleanedIp = typeof ipHash === "string" ? ipHash.trim().slice(0, 64) : "";
    if (cleanedIp) {
      const exp = kickedIps.get(cleanedIp);
      if (exp !== undefined) {
        if (exp > currentTime) return true;
        kickedIps.delete(cleanedIp);
      }
    }
    return false;
  }

  function recomputeAndBroadcast(ctx: WorldContext, excludeGuestId?: string): Set<string> {
    const nextMuted = computeMutedTargets(ctx, excludeGuestId);
    const changedTargets = new Set<string>();
    for (const id of nextMuted) {
      if (!mutedTargets.has(id)) changedTargets.add(id);
    }
    for (const id of mutedTargets) {
      if (!nextMuted.has(id)) changedTargets.add(id);
    }
    if (changedTargets.size === 0) return new Set();

    mutedTargets = nextMuted;
    const notifiedSocketIds = new Set<string>();
    for (const [socketId, socket] of ctx.sockets) {
      const recipientVisitorId = socket.state?.guest?.visitorId;
      let relevantChange = false;
      for (const changedId of changedTargets) {
        if (changedId !== recipientVisitorId) {
          relevantChange = true;
          break;
        }
      }
      if (!relevantChange) continue;
      notifiedSocketIds.add(socketId);
      ctx.send(socket, {
        type: "community_mutes",
        visitorIds: getCommunityMutedFor(recipientVisitorId),
      });
    }
    return notifiedSocketIds;
  }

  function nextAlarmAt(): number | undefined {
    let earliest = Infinity;
    for (const votes of votesByTarget.values()) {
      for (const vote of votes) {
        const expiresAt = vote.createdAt + decayMs;
        if (expiresAt < earliest) earliest = expiresAt;
      }
    }
    for (const expiresAt of kickedVisitors.values()) {
      if (expiresAt < earliest) earliest = expiresAt;
    }
    for (const expiresAt of kickedIps.values()) {
      if (expiresAt < earliest) earliest = expiresAt;
    }
    return Number.isFinite(earliest) ? earliest : undefined;
  }

  function evictOldestTargetIfNeeded(incomingTargetId: string) {
    if (votesByTarget.size < MAX_TRACKED_TARGETS || votesByTarget.has(incomingTargetId)) return;
    let oldestUnmuted: string | null = null;
    let oldestUnmutedTs = Infinity;
    let oldestAny: string | null = null;
    let oldestAnyTs = Infinity;
    for (const [targetId, votes] of votesByTarget) {
      const latestForTarget = votes.reduce((max, v) => Math.max(max, v.createdAt), 0);
      if (latestForTarget < oldestAnyTs) {
        oldestAnyTs = latestForTarget;
        oldestAny = targetId;
      }
      if (!mutedTargets.has(targetId) && latestForTarget < oldestUnmutedTs) {
        oldestUnmutedTs = latestForTarget;
        oldestUnmuted = targetId;
      }
    }
    const toEvict = oldestUnmuted ?? oldestAny;
    if (toEvict) votesByTarget.delete(toEvict);
  }

  return {
    name: "moderation",
    types: ["block_guest", "unblock_guest", "mod_action"],
    getCommunityMutedFor,
    getActiveVotes(targetVisitorId: string) {
      return votesByTarget.get(targetVisitorId) ?? [];
    },
    getMaintainerMutes() {
      return [...maintainerMutes].sort();
    },
    isKicked,
    nextAlarmAt,
    async onStart(ctx) {
      const [storedVotes, storedOverrides, storedKicks] = await Promise.all([
        ctx.storage.get(STORAGE_MODERATION_VOTES_KEY),
        ctx.storage.get(STORAGE_MODERATION_OVERRIDES_KEY),
        ctx.storage.get(STORAGE_MODERATION_KICKS_KEY),
      ]);
      votesByTarget.clear();
      for (const [targetId, votes] of sanitizeStoredVotes(storedVotes)) {
        votesByTarget.set(targetId, votes);
      }
      maintainerMutes.clear();
      for (const id of sanitizeStoredOverrides(storedOverrides)) {
        maintainerMutes.add(id);
      }
      kickedVisitors.clear();
      kickedIps.clear();
      const kicks = sanitizeStoredKicks(storedKicks);
      for (const [id, exp] of kicks.visitors) kickedVisitors.set(id, exp);
      for (const [ip, exp] of kicks.ips) kickedIps.set(ip, exp);

      const currentTime = now();
      const votesPruned = pruneExpiredVotes(currentTime);
      const kicksPruned = pruneExpiredKicks(currentTime);
      mutedTargets = computeMutedTargets(ctx);
      if (votesPruned) {
        await persistVotes(ctx);
        for (const socket of ctx.sockets.values()) {
          const recipientVisitorId = socket.state?.guest?.visitorId;
          ctx.send(socket, {
            type: "community_mutes",
            visitorIds: getCommunityMutedFor(recipientVisitorId),
          });
        }
      }
      if (kicksPruned) {
        await persistKicks(ctx);
      }
    },
    onRestore(_ctx, _socket, state) {
      noteSeenVisitor(state.guest?.visitorId, now());
    },
    onGuestJoined(ctx, id, socket) {
      const currentTime = now();
      noteSeenVisitor(socket.state?.guest?.visitorId, currentTime);
      const votesPruned = pruneExpiredVotes(currentTime);
      const kicksPruned = pruneExpiredKicks(currentTime);
      if (votesPruned) void persistVotes(ctx);
      if (kicksPruned) void persistKicks(ctx);
      if (votesPruned || kicksPruned) ctx.syncAlarms();
      const notified = recomputeAndBroadcast(ctx);
      if (!notified.has(id)) {
        const visible = getCommunityMutedFor(socket.state?.guest?.visitorId);
        ctx.send(socket, { type: "community_mutes", visitorIds: visible });
      }
    },
    onGuestUpdated(ctx, _id, socket) {
      const currentTime = now();
      noteSeenVisitor(socket.state?.guest?.visitorId, currentTime);
      const votesPruned = pruneExpiredVotes(currentTime);
      const kicksPruned = pruneExpiredKicks(currentTime);
      if (votesPruned) void persistVotes(ctx);
      if (kicksPruned) void persistKicks(ctx);
      if (votesPruned || kicksPruned) ctx.syncAlarms();
      recomputeAndBroadcast(ctx);
    },
    onGuestRemoved(ctx, id, state) {
      const currentTime = now();
      noteSeenVisitor(state?.guest?.visitorId, currentTime);
      const votesPruned = pruneExpiredVotes(currentTime);
      const kicksPruned = pruneExpiredKicks(currentTime);
      if (votesPruned) void persistVotes(ctx);
      if (kicksPruned) void persistKicks(ctx);
      if (votesPruned || kicksPruned) ctx.syncAlarms();
      recomputeAndBroadcast(ctx, id);
    },
    async onAlarm(ctx, alarmNow) {
      const votesPruned = pruneExpiredVotes(alarmNow);
      const kicksPruned = pruneExpiredKicks(alarmNow);
      if (votesPruned) {
        await persistVotes(ctx);
        recomputeAndBroadcast(ctx);
      }
      if (kicksPruned) {
        await persistKicks(ctx);
      }
    },
    async handle(ctx, sender, msg) {
      if (msg.type === "mod_action") {
        if (!isMaintainerAction(msg.action)) return;
        const targetVisitorId = sanitizeVisitorId(msg.visitorId);
        if (!targetVisitorId) {
          ctx.send(sender, {
            type: "mod_action_result",
            ok: false,
            action: msg.action,
            visitorId: "",
            error: "invalid_target",
          });
          return;
        }

        const currentTime = now();
        const verification = await verifyModToken(msg.token, resolveSecret(ctx), currentTime);
        if (!verification.ok) {
          ctx.send(sender, {
            type: "mod_action_result",
            ok: false,
            action: msg.action,
            visitorId: targetVisitorId,
            error: verification.reason,
          });
          return;
        }

        const senderGuestId = sender.state?.guest?.id ?? sender.state?.id;
        const senderVisitorId = sanitizeVisitorId(sender.state?.guest?.visitorId);
        const requestedGuest = typeof msg.guestId === "string" ? ctx.guests.get(msg.guestId) : undefined;
        const chosenGuest = requestedGuest?.visitorId === targetVisitorId ? requestedGuest : undefined;
        // Self-targeting is decided by socket. A different guest sharing the
        // sender's visitorId can still be kicked, but only by that socket.
        const sharesSenderVisitor = !!senderVisitorId && senderVisitorId === targetVisitorId;
        const targetsSelf = chosenGuest ? chosenGuest.id === senderGuestId : sharesSenderVisitor;
        if (
          (msg.action === "kick" && targetsSelf) ||
          (msg.action === "shadow_mute" && sharesSenderVisitor)
        ) {
          ctx.send(sender, {
            type: "mod_action_result",
            ok: false,
            action: msg.action,
            visitorId: targetVisitorId,
            error: "cannot_target_self",
          });
          return;
        }

        const votesPruned = pruneExpiredVotes(currentTime);
        const kicksPruned = pruneExpiredKicks(currentTime);

        if (msg.action === "shadow_mute") {
          if (maintainerMutes.size >= MAX_TRACKED_TARGETS && !maintainerMutes.has(targetVisitorId)) {
            const oldest = maintainerMutes.values().next().value;
            if (oldest) maintainerMutes.delete(oldest);
          }
          maintainerMutes.add(targetVisitorId);
          await persistOverrides(ctx);
          if (votesPruned) await persistVotes(ctx);
          if (kicksPruned) await persistKicks(ctx);
          if (votesPruned || kicksPruned) ctx.syncAlarms();
          recomputeAndBroadcast(ctx);
          ctx.send(sender, {
            type: "mod_action_result",
            ok: true,
            action: "shadow_mute",
            visitorId: targetVisitorId,
          });
          return;
        }

        if (msg.action === "unmute") {
          maintainerMutes.delete(targetVisitorId);
          votesByTarget.delete(targetVisitorId);
          await Promise.all([persistOverrides(ctx), persistVotes(ctx)]);
          if (kicksPruned) await persistKicks(ctx);
          ctx.syncAlarms();
          recomputeAndBroadcast(ctx);
          ctx.send(sender, {
            type: "mod_action_result",
            ok: true,
            action: "unmute",
            visitorId: targetVisitorId,
          });
          return;
        }

        // kick
        const expiresAt = currentTime + kickCooldownMs;
        if (!sharesSenderVisitor) {
          evictOldestExpiryEntry(kickedVisitors, targetVisitorId);
          kickedVisitors.set(targetVisitorId, expiresAt);
        }
        const senderIpHash =
          typeof sender.state?.ipHash === "string" ? sender.state.ipHash.trim().slice(0, 64) : "";

        const candidateSockets = new Set<WorldConnection>(ctx.sockets.values());
        for (const conn of ctx.getConnections()) candidateSockets.add(conn);

        const targets: Array<{
          socket: WorldConnection;
          roomTargets: Array<{ roomSlug: string; playerId: string; token?: string }>;
        }> = [];
        for (const candidate of candidateSockets) {
          const state = candidate.state;
          if (!state?.guest || candidate === sender) continue;
          const guest = state.guest;
          const matches = sharesSenderVisitor
            ? guest.id === chosenGuest?.id
            : guest.visitorId === targetVisitorId;
          if (!matches) continue;
          const targetIpHash =
            state.hasClientIp !== false && typeof state.ipHash === "string"
              ? state.ipHash.trim().slice(0, 64)
              : "";
          if (targetIpHash && targetIpHash !== senderIpHash) {
            evictOldestExpiryEntry(kickedIps, targetIpHash);
            kickedIps.set(targetIpHash, expiresAt);
          }
          const roomTargets: Array<{ roomSlug: string; playerId: string; token?: string }> = [];
          if (state.guest.roomSlug && state.guest.playerId && state.token) {
            roomTargets.push({
              roomSlug: state.guest.roomSlug,
              playerId: state.guest.playerId,
              token: state.token,
            });
          }
          targets.push({ socket: candidate, roomTargets });
        }

        await persistKicks(ctx);
        if (votesPruned) await persistVotes(ctx);
        ctx.syncAlarms();

        for (const target of targets) {
          ctx.removeGuest(target.socket);
          target.socket.close(KICKED_CLOSE_CODE, KICKED_CLOSE_REASON);
          if (ctx.kickRoomPlayer) {
            for (const roomTarget of target.roomTargets) {
              try {
                await ctx.kickRoomPlayer(roomTarget.roomSlug, roomTarget.playerId, roomTarget.token);
              } catch {
                // Ignore if the room socket/DO already closed.
              }
            }
          }
        }

        ctx.send(sender, {
          type: "mod_action_result",
          ok: true,
          action: "kick",
          visitorId: targetVisitorId,
        });
        return;
      }

      if (msg.type !== "block_guest" && msg.type !== "unblock_guest") return;
      const state = sender.state;
      const blockerVisitorId = sanitizeVisitorId(state?.guest?.visitorId);
      const targetVisitorId = sanitizeVisitorId(msg.visitorId);
      if (!blockerVisitorId || !targetVisitorId || blockerVisitorId === targetVisitorId) return;

      const currentTime = now();
      const senderIpHash = typeof state?.ipHash === "string" ? state.ipHash.slice(0, 64) : "";
      const rateKey = senderIpHash || state?.id || blockerVisitorId;
      if (isRateLimited(rateKey, currentTime)) return;
      const pruned = pruneExpiredVotes(currentTime);

      if (msg.type === "block_guest") {
        const connectedAt = state?.connectedAt;
        if (
          typeof connectedAt !== "number" ||
          !Number.isFinite(connectedAt) ||
          currentTime - connectedAt < minPresenceMs ||
          !isKnownTarget(ctx, targetVisitorId, currentTime)
        ) {
          if (pruned) {
            await persistVotes(ctx);
            ctx.syncAlarms();
            recomputeAndBroadcast(ctx);
          }
          return;
        }
        const ipHash = senderIpHash;
        const existing = votesByTarget.get(targetVisitorId) ?? [];
        const existingForBlocker = existing.find((vote) => vote.blockerVisitorId === blockerVisitorId);
        if (existingForBlocker?.ipHash && existingForBlocker.ipHash !== ipHash) {
          if (pruned) {
            await persistVotes(ctx);
            ctx.syncAlarms();
            recomputeAndBroadcast(ctx);
          }
          return;
        }
        evictOldestTargetIfNeeded(targetVisitorId);
        const nextVotes = existing.filter((vote) => vote.blockerVisitorId !== blockerVisitorId);
        if (ipHash) {
          let sameIpCount = 0;
          for (const vote of nextVotes) {
            if (vote.ipHash === ipHash) sameIpCount += 1;
          }
          if (sameIpCount >= MAX_VOTES_PER_IP_PER_TARGET) {
            const oldestSameIp = nextVotes.findIndex((vote) => vote.ipHash === ipHash);
            if (oldestSameIp !== -1) nextVotes.splice(oldestSameIp, 1);
          }
        }
        nextVotes.push({ blockerVisitorId, ipHash, createdAt: currentTime });
        if (nextVotes.length > MAX_VOTES_PER_TARGET) {
          nextVotes.splice(0, nextVotes.length - MAX_VOTES_PER_TARGET);
        }
        votesByTarget.set(targetVisitorId, nextVotes);
        await persistVotes(ctx);
        ctx.syncAlarms();
        recomputeAndBroadcast(ctx);
        return;
      }

      // unblock_guest
      const existing = votesByTarget.get(targetVisitorId);
      if (!existing) {
        if (pruned) {
          await persistVotes(ctx);
          ctx.syncAlarms();
          recomputeAndBroadcast(ctx);
        }
        return;
      }
      const nextVotes = existing.filter((vote) => {
        if (vote.blockerVisitorId !== blockerVisitorId) return true;
        if (vote.ipHash && vote.ipHash !== senderIpHash) return true;
        return false;
      });
      if (nextVotes.length === existing.length && !pruned) return;
      if (nextVotes.length === 0) votesByTarget.delete(targetVisitorId);
      else votesByTarget.set(targetVisitorId, nextVotes);
      await persistVotes(ctx);
      ctx.syncAlarms();
      recomputeAndBroadcast(ctx);
    },
  };
}
