import type { RoomConnection, RoomContext, RoomFeatureHandler } from "../dispatch";
import type { MovementHandler } from "./movement";
import type { ServerMessage } from "../protocol";
import { isConsoleCommand } from "../protocol/common";
import { skateTrickIds, TRICK_MS } from "../protocol/emotes";
import {
  DISCO_COOLDOWN_MS,
  DISCO_LEAD_MS,
  musicBoxIds,
  type NamespaceClientMessage,
} from "../protocol/namespace";
import {
  KEY_RE,
  MAX_STATE_BYTES,
  NAMESPACE_RE,
  STATE_NAMESPACES,
  discoBallKey,
  jsonByteLength,
  namespaceUsage,
  overQuota,
  persistRoomStateKey,
} from "../storage";
import {
  BUMP_REACH,
  SERVER_SPIKE_TIMING_TOLERANCE_MS,
  SPIKE_WINDUP_MAX_MS,
  SPIKE_WINDUP_MS,
  canStartSpikeWindup,
  courtAction,
  courtSide,
  finishPlay,
  isVolleyBall,
  leaveCourt,
  playSide,
  plushieName,
  plushieShot,
  serveSpot,
  serverId,
  serviceSide,
  validateServerSpike,
  type BeachMatch,
  type VolleyResult,
} from "../volleyball";
import { atCooler } from "../water-cooler";
import { isCondition, WEATHER_KEY, weatherCooldown } from "../weather";
import { growDiscoBall } from "../disco-ball";
import { snowman } from "../snowman";
import { hockeyAction, hockeyDeadline, hockeyTick, leaveHockey, type Hockey } from "../hockey";
import { catTrip, chooseVisit, type CatVisit } from "../cafe-cat";
import { registerGeneratedNamespacePlugins } from "./generated-namespaces";

const MAX_EVENT_BYTES = 4096;

export type NamespaceEventMessage = Extract<NamespaceClientMessage, { type: "ns_event" }>;
export type NamespaceStateMessage = Extract<NamespaceClientMessage, { type: "ns_state_set" }>;

export interface NamespaceEventHook {
  readonly namespace: string;
  beforeValidation?: (
    ctx: RoomContext,
    sender: RoomConnection,
    msg: NamespaceEventMessage,
  ) => "handled" | "continue";
  beforeBroadcast?: (
    ctx: RoomContext,
    sender: RoomConnection,
    msg: NamespaceEventMessage,
  ) => { allow: boolean; afterBroadcast?: () => void };
  afterSizeCheck?: (
    ctx: RoomContext,
    sender: RoomConnection,
    msg: NamespaceEventMessage,
    event: Extract<ServerMessage, { type: "ns_event" }>,
  ) => "handled" | "continue" | "drop";
  onClose?: (ctx: RoomContext, connId: string) => void;
}

export interface NamespaceStateHook {
  readonly namespace: string;
  beforeRateLimit?: (
    ctx: RoomContext,
    sender: RoomConnection,
    msg: NamespaceStateMessage,
  ) => "handled" | "continue";
  beforePersist?: (
    ctx: RoomContext,
    sender: RoomConnection,
    msg: NamespaceStateMessage,
  ) => { allow: boolean; value?: unknown; serverTime?: number };
}

export interface NamespaceHookRegistrar {
  registerNamespaceEventHook: (hook: NamespaceEventHook) => void;
  registerNamespaceStateHook: (hook: NamespaceStateHook) => void;
}

export type NamespacePlugin = (registrar: NamespaceHookRegistrar) => void;

export interface NamespaceHandler extends RoomFeatureHandler, NamespaceHookRegistrar {}

export function createNamespaceHandler(deps?: { movement?: Pick<MovementHandler, "initStride"> }): NamespaceHandler {
  const eventHooks = new Map<string, NamespaceEventHook[]>();
  const stateHooks = new Map<string, NamespaceStateHook[]>();
  let match: BeachMatch | null = null;
  let courtTimer: ReturnType<typeof setTimeout> | undefined;
  const beachJumps = new Map<string, number>();
  const beachSpikeWindups = new Map<string, number>();
  const beachLastSpikeAt = new Map<string, number>();
  const beachServeTosses = new Map<string, { at: number; deadline: number; high: boolean }>();
  let beachBallUpdatedAt = 0;
  let hockey: Hockey | null = null;

  function registerNamespaceEventHook(hook: NamespaceEventHook) {
    const list = eventHooks.get(hook.namespace);
    if (list) list.push(hook);
    else eventHooks.set(hook.namespace, [hook]);
  }

  function registerNamespaceStateHook(hook: NamespaceStateHook) {
    const list = stateHooks.get(hook.namespace);
    if (list) list.push(hook);
    else stateHooks.set(hook.namespace, [hook]);
  }

  registerGeneratedNamespacePlugins({
    registerNamespaceEventHook,
    registerNamespaceStateHook,
  });

  function updateCourt(ctx: RoomContext, next: BeachMatch | null, senderId: string) {
    if (next === match) return;
    const previous = match;
    match = next;
    if (courtTimer !== undefined) clearTimeout(courtTimer);
    ctx.broadcast({
      type: "ns_state_updated",
      namespace: "beach",
      key: "match",
      value: next,
      senderId,
    });
    if (!next) return;
    if (
      next.ball && !next.winner && !next.ball.rally &&
      (!previous?.ball || previous.ball.rally || next.deadline !== previous.deadline)
    ) {
      const srvId = serverId(next);
      if (!plushieName(srvId)) {
        const srvPlayer = ctx.players.get(srvId);
        if (srvPlayer) {
          const spot = serveSpot(next.serving, next.rotation[next.serving], next.size);
          srvPlayer.position = spot;
          srvPlayer.rotationY = next.serving === "west" ? Math.PI / 2 : -Math.PI / 2;
          srvPlayer.seatId = null;
          srvPlayer.walking = false;
          srvPlayer.sprinting = false;
          srvPlayer.coasting = false;
          deps?.movement?.initStride(srvId);
          ctx.checkpoint(srvId);
          ctx.flushPlayer(srvId, true);
        }
      }
    }
    if (next.winner && !previous?.winner) {
      const human = (id: string) => !plushieName(id);
      const winners = next.teams[next.winner].filter(human);
      const players = [...next.teams.west, ...next.teams.east].filter(human);
      const names = (ids: string[]) => ids.map((id) => ctx.players.get(id)?.name ?? "Guest");
      const result: VolleyResult = {
        winners: names(winners),
        players: next.longest ? names(players) : [],
        longest: next.longest,
      };
      ctx.broadcast({
        type: "ns_event",
        namespace: "beach",
        event: "matchWon",
        payload: result,
        senderId: human(serverId(next)) ? serverId(next) : winners[0] ?? players[0],
        timestamp: Date.now(),
      });
    }
    // A human return replaces this snapshot and cancels its planned bear shot.
    const shot = plushieShot(next, Date.now());
    courtTimer = setTimeout(() => {
      if (match === next) updateCourt(ctx, shot?.next ?? finishPlay(next, next.deadline), senderId);
    }, Math.max(0, (shot?.at ?? next.deadline) - Date.now()));
  }

  // Built-in room-scoped namespace hooks.
  function updateHockey(ctx: RoomContext, next: Hockey | null) {
    if (next === hockey) return;
    hockey = next;
    // Keep the referee through Durable Object hibernation, not beyond the last player.
    if (next) void ctx.storage.put("pickup-hockey", next);
    else void ctx.storage.delete("pickup-hockey");
    ctx.syncAlarms();
    ctx.broadcast({
      type: "ns_state_updated", namespace: "skating-rink", key: "hockey",
      value: next, senderId: "server", serverTime: Date.now(),
    });
  }

  registerNamespaceEventHook({
    namespace: "skating-rink",
    afterSizeCheck(ctx, sender, msg) {
      if (msg.event !== "hockey") return "continue";
      const player = ctx.players.get(sender.id);
      if (ctx.roomName !== "skating-rink" || !player) return "drop";
      const next = hockeyAction(hockey, player, msg.payload, Date.now());
      if (next !== hockey && msg.payload === "join" && !ctx.takeCooldown("hockey:" + sender.id, 1000)) return "drop";
      updateHockey(ctx, next);
      return "handled";
    },
    onClose(ctx, id) {
      if (ctx.roomName !== "skating-rink") return;
      ctx.clearCooldown("hockey:" + id);
      updateHockey(ctx, leaveHockey(hockey, id));
    },
  });
  registerNamespaceStateHook({
    namespace: "skating-rink",
    beforeRateLimit(_ctx, _sender, msg) {
      return msg.key === "hockey" ? "handled" : "continue";
    },
  });

  registerNamespaceEventHook({
    namespace: "skating-rink",
    onClose(ctx, connId) {
      ctx.clearCooldown(`trick:${connId}`);
    },
    beforeBroadcast(ctx, sender, msg) {
      if (msg.event !== "trick") return { allow: true };
      const player = ctx.players.get(sender.id);
      if (ctx.roomName !== "skating-rink" || player?.gait !== "skate" || player.seatId) return { allow: false };
      if (!skateTrickIds.some(id => id === msg.payload) || !ctx.takeCooldown(`trick:${sender.id}`, TRICK_MS)) {
        return { allow: false };
      }
      // Observers check the sender's position on receipt, including the first step onto ice.
      if (ctx.hasPendingRelay(sender.id)) ctx.flushPlayer(sender.id);
      return { allow: true };
    },
  });

  registerNamespaceEventHook({
    namespace: "town-square",
    beforeBroadcast(ctx, sender, msg) {
      if (msg.event !== "smooch") return { allow: true };
      const player = ctx.players.get(sender.id);
      if (ctx.roomName !== "town-square" || !player || player.away || msg.payload !== null) return { allow: false };
      const [x, , z] = player.position;
      const nearby = Math.hypot(x - snowman.x, z - snowman.z) <= snowman.interactionRadius;
      return { allow: nearby && ctx.takeCooldown(snowman.id, snowman.cooldownMs) };
    },
  });

  registerNamespaceEventHook({
    namespace: "cafe-cat",
    beforeBroadcast(ctx, sender, msg) {
      if (msg.event !== "pet") return { allow: true };
      return { allow: ctx.roomName === "tavern" && ctx.players.has(sender.id) && catTrip(Date.now()) === null };
    },
  });

  registerNamespaceEventHook({
    namespace: "beach",
    beforeValidation(ctx, sender, msg) {
      if (ctx.roomName !== "beach") return "continue";
      if (msg.event === "matchWon" || (msg.event === "bump" && match?.ball)) return "handled";
      if (msg.event === "court") {
        const player = ctx.players.get(sender.id);
        if (!player) return "handled";
        const now = Date.now();
        const isCourtSpike = Boolean(
          msg.payload &&
          typeof msg.payload === "object" &&
          (msg.payload as { action?: unknown }).action === "spike",
        );
        if (isCourtSpike) {
          const jumpedAt = beachJumps.get(sender.id);
          const windupAt = beachSpikeWindups.get(sender.id);
          if (
            jumpedAt === undefined ||
            windupAt === undefined ||
            windupAt < jumpedAt - 20 ||
            now - jumpedAt > 950 ||
            now - windupAt < SPIKE_WINDUP_MS - SERVER_SPIKE_TIMING_TOLERANCE_MS ||
            now - windupAt > SPIKE_WINDUP_MAX_MS
          ) {
            return "handled";
          }
        }
        const isCourtJumpServe = Boolean(
          msg.payload &&
          typeof msg.payload === "object" &&
          (msg.payload as { action?: unknown; jump?: unknown }).action === "serve" &&
          (msg.payload as { jump?: unknown }).jump === true,
        );
        if (isCourtJumpServe) {
          const jumpedAt = beachJumps.get(sender.id);
          if (jumpedAt === undefined || now - jumpedAt > 950) {
            return "handled";
          }
        }
        const next = courtAction(match, player, msg.payload, now);
        // Limit successful joins without delaying leaves, hits or other players.
        if (
          next !== match &&
          next &&
          (msg.payload as { action: string }).action === "join" &&
          !ctx.takeCooldown("court-join:" + sender.id, 2000)
        ) {
          return "handled";
        }
        if (isCourtSpike && next !== match) {
          beachSpikeWindups.delete(sender.id);
          beachLastSpikeAt.set(sender.id, now);
        }
        updateCourt(ctx, next, sender.id);
        return "handled";
      }
      return "continue";
    },
    afterSizeCheck(ctx, sender, msg) {
      if (ctx.roomName !== "beach") return "continue";
      if (msg.event === "jump") {
        const player = ctx.players.get(sender.id);
        const onCourtSide = player ? !!courtSide(player.position) : false;
        const svc = player ? serviceSide(player.position) : null;
        const inServiceZone = !!svc && !!match?.ball && !match.winner && match.teams[svc].includes(sender.id);
        if (!player || player.seatId || (!onCourtSide && !inServiceZone)) return "drop";
        const now = Date.now();
        const prev = beachJumps.get(sender.id) ?? -Infinity;
        if (now - prev >= 750) {
          beachJumps.set(sender.id, now);
          beachSpikeWindups.delete(sender.id);
        } else if (!onCourtSide) {
          return "drop";
        }
      }
      if (msg.event === "serveToss") {
        if (!match?.ball || match.winner || match.ball.rally || serverId(match) !== sender.id) return "drop";
        if (!msg.payload || typeof msg.payload !== "object") return "drop";
        const { at, x, z, high } = msg.payload as Record<string, unknown>;
        if (
          typeof at !== "number" || !Number.isFinite(at) ||
          typeof x !== "number" || !Number.isFinite(x) ||
          typeof z !== "number" || !Number.isFinite(z) ||
          typeof high !== "boolean"
        ) return "drop";
        const player = ctx.players.get(sender.id);
        if (!player || player.seatId || playSide(player.position) !== match.ball.lastSide) return "drop";
        const [bx, , bz] = match.ball.origin;
        if (Math.hypot(player.position[0] - bx, player.position[2] - bz) > BUMP_REACH) return "drop";
        if (Math.abs(x - bx) > 0.1 || Math.abs(z - bz) > 0.1) return "drop";
        const now = Date.now();
        const prev = beachServeTosses.get(sender.id);
        if (prev && prev.deadline === match.deadline && now - prev.at < 1100) {
          // Allow only a single upgrade from standing toss to high toss during the same serve window.
          if (!high || prev.high) return "drop";
          beachServeTosses.set(sender.id, { at: prev.at, deadline: match.deadline, high: true });
        } else {
          beachServeTosses.set(sender.id, { at: now, deadline: match.deadline, high });
        }
      }
      if (msg.event === "spikeWindup") {
        if (match?.ball && (match.winner || !match.ball.rally)) return "drop";
        const at = msg.payload && typeof msg.payload === "object" ? (msg.payload as { at?: unknown }).at : undefined;
        if (typeof at !== "number" || !Number.isFinite(at)) return "drop";
        const player = ctx.players.get(sender.id);
        const now = Date.now();
        if (!player || !canStartSpikeWindup(
          player, beachJumps.get(sender.id), beachSpikeWindups.get(sender.id), now,
        )) return "drop";
        beachSpikeWindups.set(sender.id, now);
      }
      if (msg.event === "bump" && msg.payload && typeof msg.payload === "object" &&
          (msg.payload as { hit?: unknown }).hit === "spike") {
        const acceptedAt = beachLastSpikeAt.get(sender.id) ?? -Infinity;
        if (Date.now() - acceptedAt > 250) return "drop";
      }
      return "continue";
    },
    onClose(ctx, connId) {
      if (match) updateCourt(ctx, leaveCourt(match, connId), connId);
      ctx.clearCooldown("court-join:" + connId);
      beachJumps.delete(connId);
      beachSpikeWindups.delete(connId);
      beachLastSpikeAt.delete(connId);
      beachServeTosses.delete(connId);
    },
  });

  registerNamespaceEventHook({
    namespace: "water-cooler",
    afterSizeCheck(ctx, sender, msg) {
      if (msg.event !== "pour") return "continue";
      // Check the latest step here, before peers receive the coalesced player update.
      const player = ctx.players.get(sender.id);
      if (
        ctx.roomName !== "beach" ||
        !player ||
        !atCooler(player.position) ||
        (msg.payload !== "Ice water" && msg.payload !== "Lemonade") ||
        player.heldItem !== msg.payload ||
        !ctx.takeCooldown("pour:" + sender.id, 3000)
      ) {
        return "drop";
      }
      return "continue";
    },
    onClose(ctx, connId) {
      ctx.clearCooldown("pour:" + connId);
    },
  });

  registerNamespaceEventHook({
    namespace: "devin-console",
    afterSizeCheck(ctx, sender, msg, event) {
      if (ctx.roomName !== "basement" || msg.event !== "celebrate") return "continue";
      if (!ctx.players.has(sender.id) || !isConsoleCommand(msg.payload)) return "drop";
      // Let the 7.5s celebration finish and the orb rest between broadcasts.
      // The operator still sees the response to each command immediately.
      if (!ctx.takeCooldown("devin-console", 10_000)) {
        ctx.send(sender, event);
        return "handled";
      }
      return "continue";
    },
  });

  registerNamespaceStateHook({
    namespace: "beach",
    beforeRateLimit(ctx, _sender, msg) {
      return ctx.roomName === "beach" && msg.key === "match" ? "handled" : "continue";
    },
    beforePersist(ctx, sender, msg) {
      if (
        ctx.roomName === "beach" &&
        msg.key === "volleyball" &&
        msg.value && typeof msg.value === "object" && (msg.value as { hit?: unknown }).hit === "spike"
      ) {
        const player = ctx.players.get(sender.id);
        const now = Date.now();
        const existingBall = ctx.roomState.get("beach")?.volleyball;
        const prevBall = isVolleyBall(existingBall) ? existingBall : null;
        if (
          match?.ball ||
          !player ||
          !isVolleyBall(msg.value) ||
          !validateServerSpike({
            player,
            prevBall,
            prevBallUpdatedAt: beachBallUpdatedAt,
            jumpedAt: beachJumps.get(sender.id),
            windupAt: beachSpikeWindups.get(sender.id),
            lastSpikeAt: beachLastSpikeAt.get(sender.id),
            now,
          })
        ) {
          ctx.send(sender, {
            type: "ns_state_updated",
            namespace: "beach",
            key: "volleyball",
            value: existingBall,
            senderId: sender.id,
          });
          return { allow: false };
        }
      }
      return { allow: true };
    },
  });

  registerNamespaceStateHook({
    namespace: "tavern",
    beforeRateLimit(ctx, _sender, msg) {
      return ctx.roomName === "tavern" && msg.key === "candles" ? "handled" : "continue";
    },
  });

  registerNamespaceStateHook({
    namespace: "cafe-cat",
    beforePersist(ctx, sender, msg) {
      if (ctx.roomName !== "tavern" || msg.key !== "visit" || !ctx.players.get(sender.id)?.seatId) {
        return { allow: false };
      }
      const serverTime = Date.now();
      const previous = ctx.roomState.get(msg.namespace)?.visit as CatVisit | undefined;
      const visit = chooseVisit(serverTime, previous, ctx.players.values());
      return visit ? { allow: true, value: visit, serverTime } : { allow: false };
    },
  });

  const AMBIENT_TRACK_IDS = new Set([
    "curated-cafe-jazz",
    "curated-lofi-winter",
    "curated-chillhop",
    "curated-hearth",
  ]);

  registerNamespaceStateHook({
    namespace: "record-player",
    beforePersist(ctx, _sender, msg) {
      if (msg.key === "queue") {
        if (!Array.isArray(msg.value) || msg.value.length === 0 || msg.value.length > 20) {
          return { allow: false };
        }
        const seen = new Set<string>();
        const canonicalIds: Array<{ id: string }> = [];
        for (const item of msg.value) {
          if (!item || typeof item !== "object" || !("id" in item)) return { allow: false };
          const id = typeof item.id === "string" ? item.id.trim() : "";
          if (!AMBIENT_TRACK_IDS.has(id) || seen.has(id)) return { allow: false };
          seen.add(id);
          canonicalIds.push({ id });
        }
        return { allow: true, value: canonicalIds };
      }
      if (msg.key !== "playback") return { allow: true };
      const raw = msg.value;
      if (!raw || typeof raw !== "object") return { allow: false };
      const candidate = raw as Record<string, unknown>;
      const currentTrackId =
        typeof candidate.currentTrackId === "string" &&
        candidate.currentTrackId.trim().length > 0 &&
        candidate.currentTrackId.trim().length <= 64
          ? candidate.currentTrackId.trim()
          : null;
      if (!currentTrackId || typeof candidate.isPlaying !== "boolean") {
        return { allow: false };
      }

      const serverTime = Date.now();
      const prev = ctx.roomState.get("record-player")?.playback as
        | { currentTrackId?: unknown; isPlaying?: unknown; startedAt?: unknown; pausedAtSec?: unknown }
        | undefined;
      const requestedOffset =
        typeof candidate.pausedAtSec === "number" &&
        Number.isFinite(candidate.pausedAtSec) &&
        candidate.pausedAtSec >= 0
          ? Math.min(candidate.pausedAtSec, 86400)
          : null;
      const updatedBy =
        typeof candidate.updatedBy === "string"
          ? candidate.updatedBy.slice(0, 32)
          : null;

      if (candidate.isPlaying) {
        const samePausedTrack =
          prev &&
          prev.isPlaying === false &&
          prev.currentTrackId === currentTrackId &&
          typeof prev.pausedAtSec === "number" &&
          Number.isFinite(prev.pausedAtSec) &&
          prev.pausedAtSec >= 0;
        const resumeOffset =
          requestedOffset ?? (samePausedTrack ? Math.min(prev.pausedAtSec as number, 86400) : 0);
        return {
          allow: true,
          value: {
            currentTrackId,
            isPlaying: true,
            startedAt: serverTime - Math.round(resumeOffset * 1000),
            pausedAtSec: 0,
            updatedBy,
          },
          serverTime,
        };
      }

      const elapsedFromPrev =
        prev &&
        prev.isPlaying === true &&
        prev.currentTrackId === currentTrackId &&
        typeof prev.startedAt === "number" &&
        Number.isFinite(prev.startedAt)
          ? Math.max(0, (serverTime - prev.startedAt) / 1000)
          : 0;
      return {
        allow: true,
        value: {
          currentTrackId,
          isPlaying: false,
          startedAt: null,
          pausedAtSec: requestedOffset ?? Math.min(elapsedFromPrev, 86400),
          updatedBy,
        },
        serverTime,
      };
    },
  });

  registerNamespaceStateHook({
    namespace: "basement",
    beforePersist(ctx, _sender, msg) {
      if (msg.key !== "discoBall") return { allow: true };
      if (ctx.roomName !== "basement" || msg.value !== "grow") return { allow: false };
      const serverTime = Date.now();
      const value = growDiscoBall(ctx.roomState.get("basement")?.discoBall, serverTime);
      return { allow: true, value, serverTime };
    },
  });

  registerNamespaceStateHook({
    namespace: "arcade-disco",
    beforePersist(ctx, _sender, msg) {
      const pick = msg.value;
      if (ctx.roomName !== "arcade" || msg.key !== "song" || !pick || typeof pick !== "object" || !("id" in pick)) {
        return { allow: false };
      }
      const id = musicBoxIds.find((track) => track === pick.id);
      if (!id || !ctx.takeCooldown("arcade-disco", DISCO_COOLDOWN_MS)) return { allow: false };
      const serverTime = Date.now();
      return { allow: true, value: { id, startedAt: serverTime + DISCO_LEAD_MS }, serverTime };
    },
  });

  return {
    name: "namespace",
    types: ["ns_event", "ns_state_set"],
    registerNamespaceEventHook,
    registerNamespaceStateHook,
    async onStart(ctx) {
      if (ctx.roomName === "skating-rink") hockey = await ctx.storage.get<Hockey>("pickup-hockey") ?? null;
    },
    nextAlarmAt: () => hockeyDeadline(hockey),
    onAlarm(ctx, now) {
      if (!hockey) return;
      // The initial alarm pass runs after the surviving room sockets are restored.
      let next: Hockey | null = hockeyTick(hockey, now);
      for (const id of [...hockey.teams.Red, ...hockey.teams.Blue]) {
        if (!ctx.players.has(id)) next = leaveHockey(next, id);
      }
      updateHockey(ctx, next);
    },
    onWelcome(ctx, _conn, welcome) {
      if (ctx.roomName === "skating-rink") {
        welcome.roomState["skating-rink"] = { ...welcome.roomState["skating-rink"], hockey };
      }
      if (ctx.roomName === "beach") {
        welcome.roomState.beach = { ...welcome.roomState.beach, match };
      }
    },
    onClose(ctx, connId) {
      for (const hooks of eventHooks.values()) {
        for (const hook of hooks) {
          hook.onClose?.(ctx, connId);
        }
      }
    },
    async handle(ctx, sender, msg) {
      if (msg.type === "ns_event") {
        // Always enforce the shared event rate limit before any namespace hook.
        if (!ctx.checkEventRateLimit(sender.id)) return;
        const hooks = typeof msg.namespace === "string" ? eventHooks.get(msg.namespace) : undefined;
        if (hooks) {
          for (const hook of hooks) {
            if (hook.beforeValidation?.(ctx, sender, msg) === "handled") return;
          }
        }
        if (
          typeof msg.namespace !== "string" ||
          typeof msg.event !== "string" ||
          !NAMESPACE_RE.test(msg.namespace) ||
          !KEY_RE.test(msg.event)
        ) {
          ctx.send(sender, {
            type: "error",
            code: "INVALID_NAMESPACE",
            message: "Invalid namespace or event name",
          });
          return;
        }
        const afterBroadcasts: Array<() => void> = [];
        if (hooks) {
          for (const hook of hooks) {
            if (!hook.beforeBroadcast) continue;
            const res = hook.beforeBroadcast(ctx, sender, msg);
            if (!res.allow) return;
            if (res.afterBroadcast) afterBroadcasts.push(res.afterBroadcast);
          }
        }
        if (jsonByteLength(msg.payload) > MAX_EVENT_BYTES) {
          ctx.send(sender, {
            type: "error",
            code: "PAYLOAD_TOO_LARGE",
            message: "Event payload exceeds 4KB limit",
          });
          return;
        }
        const event: Extract<ServerMessage, { type: "ns_event" }> = {
          type: "ns_event",
          namespace: msg.namespace,
          event: msg.event,
          payload: msg.payload,
          senderId: sender.id,
          timestamp: Date.now(),
        };
        if (hooks) {
          for (const hook of hooks) {
            if (!hook.afterSizeCheck) continue;
            const status = hook.afterSizeCheck(ctx, sender, msg, event);
            if (status === "drop" || status === "handled") return;
          }
        }
        ctx.broadcast(event);
        for (const after of afterBroadcasts) after();
        return;
      }

      if (msg.type !== "ns_state_set") return;
      if (!ctx.players.has(sender.id)) return;
      const hooks = typeof msg.namespace === "string" ? stateHooks.get(msg.namespace) : undefined;
      if (hooks) {
        for (const hook of hooks) {
          if (hook.beforeRateLimit?.(ctx, sender, msg) === "handled") return;
        }
      }
      const overhead = msg.namespace === ctx.roomName && msg.key === "overheadLightsOn";
      if (overhead && typeof msg.value !== "boolean") return;
      const weather = msg.namespace === ctx.roomName && msg.key === WEATHER_KEY;
      if (weather && !isCondition(msg.value)) return;
      if (!ctx.checkEventRateLimit(sender.id)) return;
      if (
        typeof msg.namespace !== "string" ||
        typeof msg.key !== "string" ||
        !NAMESPACE_RE.test(msg.namespace) ||
        !KEY_RE.test(msg.key)
      ) {
        ctx.send(sender, {
          type: "error",
          code: "INVALID_NAMESPACE",
          message: "Invalid namespace or key",
        });
        return;
      }
      if (!STATE_NAMESPACES.has(msg.namespace)) {
        ctx.send(sender, {
          type: "error",
          code: "UNKNOWN_NAMESPACE",
          message: "Namespace is not a registered room or interactable",
        });
        return;
      }
      let value = msg.value;
      let serverTime: number | undefined;
      if (hooks) {
        for (const hook of hooks) {
          if (!hook.beforePersist) continue;
          const res = hook.beforePersist(ctx, sender, msg);
          if (!res.allow) return;
          if ("value" in res) value = res.value;
          if (res.serverTime !== undefined) serverTime = res.serverTime;
        }
      }
      const size = jsonByteLength(value);
      if (size > MAX_STATE_BYTES) {
        ctx.send(sender, {
          type: "error",
          code: "PAYLOAD_TOO_LARGE",
          message: "State value exceeds 8KB limit",
        });
        return;
      }
      let bucket = ctx.roomState.get(msg.namespace);
      if (value === undefined) {
        if (!bucket || !Object.hasOwn(bucket, msg.key)) return;
        delete bucket[msg.key];
        if (Object.keys(bucket).length === 0) {
          ctx.roomState.delete(msg.namespace);
        }
        ctx.broadcast({
          type: "ns_state_updated",
          namespace: msg.namespace,
          key: msg.key,
          value,
          senderId: sender.id,
        });
        await persistRoomStateKey(ctx.storage, msg.namespace, msg.key, value);
        return;
      }
      const existing = bucket ?? {};
      // Guest data cannot crowd out the room's built-in controls.
      const discoBall = discoBallKey(ctx.roomName, msg.namespace);
      if (
        !overhead && !weather && msg.key !== discoBall &&
        overQuota(
          namespaceUsage(
            existing,
            msg.key,
            msg.namespace === ctx.roomName ? "overheadLightsOn" : undefined,
            msg.namespace === ctx.roomName ? WEATHER_KEY : undefined,
            discoBall,
          ),
          size,
        )
      ) {
        ctx.send(sender, {
          type: "error",
          code: "NAMESPACE_FULL",
          message: "Namespace storage limit reached",
        });
        return;
      }
      if (!bucket) {
        bucket = Object.create(null) as Record<string, unknown>;
        ctx.roomState.set(msg.namespace, bucket);
      }
      if (overhead) {
        const on = bucket.overheadLightsOn !== false;
        if (value === on || !ctx.takeCooldown("light-switch")) return;
      }
      if (weather) {
        const changedAt = Date.now();
        if (weatherCooldown(bucket[WEATHER_KEY], changedAt)) return;
        value = { condition: msg.value, changedAt };
      }
      bucket[msg.key] = value;
      if (ctx.roomName === "beach" && msg.namespace === "beach" && msg.key === "volleyball") {
        const now = Date.now();
        beachBallUpdatedAt = now;
        if (value && typeof value === "object" && (value as { hit?: unknown }).hit === "spike") {
          beachSpikeWindups.delete(sender.id);
          beachLastSpikeAt.set(sender.id, now);
        }
      }
      ctx.broadcast({
        type: "ns_state_updated",
        serverTime,
        namespace: msg.namespace,
        key: msg.key,
        value,
        senderId: weather ? "server" : sender.id,
      });
      await persistRoomStateKey(ctx.storage, msg.namespace, msg.key, value);
    },
  };
}
