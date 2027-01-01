import { resolveAvatar } from "../../src/core/avatars/catalog";
import { sanitizeOutfit } from "../../src/core/avatars/outfits";
import type { RoomFeatureHandler } from "../dispatch";
import { isActivity } from "../protocol/activities";
import {
  JOIN_COOLDOWN_MS,
  LOOK_INTERVAL_MS,
  guestName,
  headLook,
} from "../protocol/common";
import { KICKED_CLOSE_CODE, KICKED_CLOSE_REASON } from "../protocol/moderation";
import { FRESHEN_COOLDOWN_MS, wispStartAt, type NametagStatus, type PlayerState } from "../protocol/presence";
import type { Order } from "../protocol/servings";
import {
  COUNTER_CLOSED_CODE,
  COUNTER_CLOSED_MESSAGE,
  isMenuItem,
  requestOrder,
  sharedCounter,
} from "../servings";
import { KEY_RE, NAMESPACE_RE, clamp, sanitizeVec3 } from "../storage";
import type { MovementHandler } from "./movement";
import type { ServingsHandler } from "./servings";
import type { SnowballsHandler } from "./snowballs";

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const NAMETAG_INTERVAL_MS = 500;

function isNametagStatus(value: unknown): value is NametagStatus {
  return value === "typing_idea" || value === "viewing_factory" || value === "typing_chat";
}

function sanitizeName(name: unknown): string {
  return guestName(name) || "Guest";
}

function sanitizeColor(color: unknown, fallback: string): string {
  return typeof color === "string" && COLOR_RE.test(color) ? color : fallback;
}

function sanitizeOptionalString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().slice(0, maxLength);
  return cleaned.length > 0 ? cleaned : null;
}

function sanitizePortions(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.floor(clamp(value, 0, 20))
    : undefined;
}

function sanitizeOrder(order: Order | null): Order | null {
  if (
    !order ||
    typeof order.id !== "string" ||
    !KEY_RE.test(order.id) ||
    typeof order.source !== "string" ||
    !NAMESPACE_RE.test(order.source) ||
    !["queued", "preparing", "ready"].includes(order.phase)
  ) return null;
  const item = sanitizeOptionalString(order.item, 40);
  if (!item) return null;
  const direct = order.direct === true;
  const stationId = typeof order.stationId === "string" && KEY_RE.test(order.stationId)
    ? order.stationId
    : undefined;
  return { id: order.id, source: order.source, item, phase: order.phase, direct, stationId };
}

export function createPresenceHandler(deps: {
  servings: ServingsHandler;
  movement: MovementHandler;
  snowballs: SnowballsHandler;
}): RoomFeatureHandler {
  const { servings, movement, snowballs } = deps;
  const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; apply: () => void }>();

  // Keep rapid changes out of movement and welcome snapshots until the interval elapses.
  function coalesce(key: string, interval: number, apply: () => void) {
    const queued = pending.get(key);
    if (queued) {
      queued.apply = apply;
      return;
    }
    const timer = setTimeout(() => {
      const latest = pending.get(key);
      pending.delete(key);
      latest?.apply();
    }, interval);
    pending.set(key, { timer, apply });
  }

  function cancel(key: string) {
    const queued = pending.get(key);
    if (!queued) return;
    clearTimeout(queued.timer);
    pending.delete(key);
  }

  function clearPendingPresence(id: string) {
    cancel("look:" + id);
    cancel("nametag:" + id);
  }

  return {
    name: "presence",
    types: ["ping", "join", "away", "nametag_status", "look", "update_profile", "freshen_up"],
    onClose(ctx, connId) {
      clearPendingPresence(connId);
      ctx.clearCooldown("away:" + connId);
      ctx.clearCooldown("join:" + connId);
      ctx.clearCooldown("freshen:" + connId);
    },
    async handle(ctx, sender, msg) {
      switch (msg.type) {
        case "ping":
          return;

        case "join": {
          const now = Date.now();
          if (!ctx.takeCooldown("join:" + sender.id, JOIN_COOLDOWN_MS, now)) return;
          let previous = ctx.players.get(sender.id);
          let visitorId: string | undefined;
          if (ctx.admitVisitor) {
            // Moderation keys on visitorId, so only a world-signed one is kept,
            // even on a rejoin whose retained record predates signing.
            const identity = await ctx.admitVisitor(msg.visitorId, msg.visitorToken);
            if (sender.readyState !== WebSocket.OPEN) return;
            visitorId = identity.visitorId;
            ctx.send(sender, { type: "visitor_identity", ...identity });
            previous = ctx.players.get(sender.id);
          } else {
            visitorId =
              previous?.visitorId ??
              (typeof msg.visitorId === "string" && KEY_RE.test(msg.visitorId) ? msg.visitorId : undefined);
            const taken = !!visitorId && [...ctx.players.values()].some(
              (player) => player.id !== sender.id && player.visitorId === visitorId,
            );
            if (taken) {
              ctx.send(sender, { type: "error", code: "VISITOR_TAKEN", message: "That visitor is already here." });
              return;
            }
          }
          if (ctx.isKicked) {
            const kicked = await ctx.isKicked(visitorId, sender);
            if (kicked) {
              sender.close(KICKED_CLOSE_CODE, KICKED_CLOSE_REASON);
              return;
            }
            if (sender.readyState !== WebSocket.OPEN) return;
            previous = ctx.players.get(sender.id);
          }
          const rawHeldItem = sanitizeOptionalString(msg.heldItem, 40);
          const rawPortionsLeft = rawHeldItem ? sanitizePortions(msg.portionsLeft) : undefined;
          const { heldItem, portionsLeft } = servings.resolveJoinHolding(
            ctx,
            sender.id,
            previous,
            rawHeldItem,
            rawPortionsLeft,
          );
          const carriedSnowball = snowballs.resolveJoinSnowball(
            ctx,
            sender.id,
            previous,
            msg.snowball,
            msg.snowballRemainingMs,
            now,
          );
          if (!previous) movement.initStride(sender.id);
          const player: PlayerState = {
            id: sender.id,
            ...(visitorId ? { visitorId } : {}),
            name: sanitizeName(msg.name),
            color: sanitizeColor(msg.color, "#c2410c"),
            avatarId: resolveAvatar(msg.avatarId),
            preferredActivity: isActivity(msg.preferredActivity) ? msg.preferredActivity : "laptop",
            outfit: sanitizeOutfit(msg.outfit),
            hatColor: sanitizeColor(msg.hatColor, "#b91c1c"),
            position: previous?.position ?? sanitizeVec3(msg.position, [0, 0, 3]),
            walkEpoch: previous ? (previous.walkEpoch ?? 0) + 1 : 0,
            gait: msg.gait === "skate" ? "skate" : "walk",
            rotationY:
              typeof msg.rotationY === "number" && Number.isFinite(msg.rotationY)
                ? msg.rotationY
                : 0,
            heldItem,
            portionsLeft,
            role: servings.isBarista(sender.id) ? "bartender" : null,
            order: previous?.order,
            joinedAt: now,
            wispsAt: previous?.wispsAt ?? wispStartAt(msg.wispAgeMs, ctx.roomName, now),
            ...carriedSnowball,
            // Only a fresh connection can seed presence from its join snapshot.
            away: previous?.away ?? (msg.away === true),
            nametagStatus: isNametagStatus(msg.nametagStatus) ? msg.nametagStatus : null,
          };
          clearPendingPresence(sender.id);
          // player_joined carries the full snapshot.
          ctx.clearPendingRelay(sender.id, false);
          ctx.players.set(sender.id, player);
          ctx.announceProfile(sender);
          ctx.broadcast({ type: "player_joined", player });
          return;
        }

        case "freshen_up": {
          const player = ctx.players.get(sender.id);
          const now = Date.now();
          if (!player || !ctx.takeCooldown("freshen:" + sender.id, FRESHEN_COOLDOWN_MS, now)) return;
          player.wispsAt = wispStartAt(0, ctx.roomName, now);
          ctx.relayPlayer(sender.id, true);
          return;
        }

        case "away": {
          const player = ctx.players.get(sender.id);
          if (!player || typeof msg.away !== "boolean" || player.away === msg.away) return;
          // Only throttle entering away. A visible tab must always clear immediately.
          if (msg.away && !ctx.takeCooldown("away:" + sender.id, 5000)) return;
          player.away = msg.away;
          if (msg.away) player.sprinting = undefined;
          ctx.broadcast({ type: "player_updated", player }, [sender.id]);
          ctx.announceProfile(sender);
          return;
        }

        case "nametag_status": {
          const player = ctx.players.get(sender.id);
          const { status } = msg;
          if (!player || (status !== null && !isNametagStatus(status))) return;
          const key = "nametag:" + sender.id;
          if (!pending.has(key) && player.nametagStatus === status) return;
          const apply = () => {
            if (ctx.players.get(sender.id) !== player || player.nametagStatus === status) return;
            player.nametagStatus = status;
            ctx.relayPlayer(sender.id, false);
          };
          // Clear immediately, but keep an existing window open across reversals.
          if (status === null) apply();
          if (status !== null || pending.has(key)) coalesce(key, NAMETAG_INTERVAL_MS, apply);
          return;
        }

        case "look": {
          const player = ctx.players.get(sender.id);
          if (!player || !Number.isFinite(msg.headYaw) || !Number.isFinite(msg.headPitch)) return;
          const look = headLook(msg.headYaw, msg.headPitch);
          const key = "look:" + sender.id;
          if (!pending.has(key) && look.headYaw === (player.headYaw ?? 0) && look.headPitch === (player.headPitch ?? 0)) {
            return;
          }
          coalesce(key, LOOK_INTERVAL_MS, () => {
            const current = ctx.players.get(sender.id);
            if (!current) return;
            if (look.headYaw === (current.headYaw ?? 0) && look.headPitch === (current.headPitch ?? 0)) {
              return;
            }
            Object.assign(current, look);
            ctx.broadcast({ type: "look", id: current.id, ...look }, [current.id]);
          });
          return;
        }

        case "update_profile": {
          const existing = ctx.players.get(sender.id);
          if (!existing) return;
          const { name, avatarId } = existing;
          if (isActivity(msg.preferredActivity)) existing.preferredActivity = msg.preferredActivity;
          if (msg.avatarId !== undefined) {
            existing.avatarId = resolveAvatar(msg.avatarId);
          }
          if (msg.outfit !== undefined) {
            existing.outfit = sanitizeOutfit(msg.outfit, existing.outfit);
          }
          if (msg.name !== undefined) {
            existing.name = sanitizeName(msg.name);
          }
          // Café recipes reach a paw only through the room's serving
          // handlers. Guests may still put one down or hold other props.
          if (msg.heldItem !== undefined) {
            const item = sanitizeOptionalString(msg.heldItem, 40);
            if (!isMenuItem(item)) servings.hold(existing, item);
          }
          // Portions only ever go down from a recipe's three, one sip or bite at a time.
          if (existing.heldItem && typeof msg.portionsLeft === "number") {
            const portions = sanitizePortions(msg.portionsLeft);
            const left = existing.portionsLeft ?? (isMenuItem(existing.heldItem) ? 3 : Infinity);
            if (portions !== undefined && portions < left) existing.portionsLeft = portions;
          }
          if (msg.order !== undefined) {
            const sanitized = sanitizeOrder(msg.order);
            const placingBarOrder =
              !existing.order &&
              sanitized?.source === sharedCounter &&
              requestOrder(existing, sanitized, servings.baristaId(ctx.players)) !== undefined;
            if (!placingBarOrder || ctx.checkEventRateLimit(sender.id)) {
              const counterClosed = placingBarOrder
                ? await servings.syncCounterClosed(ctx, true)
                : servings.isCounterClosed();
              const current = ctx.players.get(sender.id);
              if (!current) return;
              const order = requestOrder(current, sanitized, servings.baristaId(ctx.players), {
                counterClosed, players: [...ctx.players.values()], settings: servings.getSettings(),
              });
              if (order !== undefined) {
                servings.setOrder(ctx, current, order);
              } else if (placingBarOrder && counterClosed) {
                ctx.send(sender, {
                  type: "error",
                  code: COUNTER_CLOSED_CODE,
                  message: COUNTER_CLOSED_MESSAGE,
                });
              }
            }
          }
          const latest = ctx.players.get(sender.id);
          if (!latest) return;
          if (name !== latest.name || avatarId !== latest.avatarId) {
            ctx.announceProfile(sender);
          }
          ctx.relayPlayer(sender.id, true);
          return;
        }
      }
    },
  };
}
