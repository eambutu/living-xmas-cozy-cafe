import type { WorldConnection, WorldContext, WorldFeatureHandler } from "../../dispatch";
import {
  COMMUNITY_MUTE_DECAY_MS,
  DEFAULT_BLOCK_THRESHOLD,
  MIN_BLOCKER_PRESENCE_MS,
  SMALL_ROOM_BLOCK_THRESHOLD,
  SMALL_ROOM_POPULATION_LIMIT,
} from "../../protocol/moderation";

export const STORAGE_MODERATION_VOTES_KEY = "moderation:votes:v1";
export const STORAGE_MODERATION_SALT_KEY = "moderation:ip_salt";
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
}

export interface ModerationHandler extends WorldFeatureHandler {
  getCommunityMutedFor: (selfVisitorId?: string) => string[];
  getActiveVotes: (targetVisitorId: string) => readonly BlockVote[];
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

export function createModerationHandler(options: ModerationHandlerOptions = {}): ModerationHandler {
  const now = options.now ?? (() => Date.now());
  const minPresenceMs = options.minPresenceMs ?? MIN_BLOCKER_PRESENCE_MS;
  const decayMs = options.decayMs ?? COMMUNITY_MUTE_DECAY_MS;

  const votesByTarget = new Map<string, BlockVote[]>();
  const eventTimestampsByKey = new Map<string, number[]>();
  const recentlySeenVisitors = new Map<string, number>();
  let mutedTargets = new Set<string>();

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
    if (votesByTarget.has(targetVisitorId)) return true;
    for (const guest of ctx.guests.values()) {
      if (guest.visitorId === targetVisitorId) return true;
    }
    const seenAt = recentlySeenVisitors.get(targetVisitorId);
    if (seenAt !== undefined && currentTime - seenAt < decayMs) return true;
    return false;
  }

  function pruneExpired(currentTime: number): boolean {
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

  function computeMutedTargets(ctx: WorldContext, excludeGuestId?: string): Set<string> {
    const next = new Set<string>();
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
    const list: string[] = [];
    for (const id of mutedTargets) {
      if (selfVisitorId && id === selfVisitorId) continue;
      list.push(id);
    }
    return list.sort();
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
    types: ["block_guest", "unblock_guest"],
    getCommunityMutedFor,
    getActiveVotes(targetVisitorId: string) {
      return votesByTarget.get(targetVisitorId) ?? [];
    },
    nextAlarmAt,
    async onStart(ctx) {
      const stored = await ctx.storage.get(STORAGE_MODERATION_VOTES_KEY);
      votesByTarget.clear();
      for (const [targetId, votes] of sanitizeStoredVotes(stored)) {
        votesByTarget.set(targetId, votes);
      }
      const pruned = pruneExpired(now());
      mutedTargets = computeMutedTargets(ctx);
      if (pruned) {
        await persistVotes(ctx);
        for (const socket of ctx.sockets.values()) {
          const recipientVisitorId = socket.state?.guest?.visitorId;
          ctx.send(socket, {
            type: "community_mutes",
            visitorIds: getCommunityMutedFor(recipientVisitorId),
          });
        }
      }
    },
    onRestore(_ctx, _socket, state) {
      noteSeenVisitor(state.guest?.visitorId, now());
    },
    onGuestJoined(ctx, id, socket) {
      const currentTime = now();
      noteSeenVisitor(socket.state?.guest?.visitorId, currentTime);
      const pruned = pruneExpired(currentTime);
      if (pruned) {
        void persistVotes(ctx);
        ctx.syncAlarms();
      }
      const notified = recomputeAndBroadcast(ctx);
      if (!notified.has(id)) {
        const visible = getCommunityMutedFor(socket.state?.guest?.visitorId);
        ctx.send(socket, { type: "community_mutes", visitorIds: visible });
      }
    },
    onGuestUpdated(ctx, _id, socket) {
      const currentTime = now();
      noteSeenVisitor(socket.state?.guest?.visitorId, currentTime);
      const pruned = pruneExpired(currentTime);
      if (pruned) {
        void persistVotes(ctx);
        ctx.syncAlarms();
      }
      recomputeAndBroadcast(ctx);
    },
    onGuestRemoved(ctx, id, state) {
      const currentTime = now();
      noteSeenVisitor(state?.guest?.visitorId, currentTime);
      const pruned = pruneExpired(currentTime);
      if (pruned) {
        void persistVotes(ctx);
        ctx.syncAlarms();
      }
      recomputeAndBroadcast(ctx, id);
    },
    async onAlarm(ctx, alarmNow) {
      const pruned = pruneExpired(alarmNow);
      if (!pruned) return;
      await persistVotes(ctx);
      recomputeAndBroadcast(ctx);
    },
    async handle(ctx, sender, msg) {
      if (msg.type !== "block_guest" && msg.type !== "unblock_guest") return;
      const state = sender.state;
      const blockerVisitorId = sanitizeVisitorId(state?.guest?.visitorId);
      const targetVisitorId = sanitizeVisitorId(msg.visitorId);
      if (!blockerVisitorId || !targetVisitorId || blockerVisitorId === targetVisitorId) return;

      const currentTime = now();
      const senderIpHash = typeof state?.ipHash === "string" ? state.ipHash.slice(0, 64) : "";
      const rateKey = senderIpHash || state?.id || blockerVisitorId;
      if (isRateLimited(rateKey, currentTime)) return;
      const pruned = pruneExpired(currentTime);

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
