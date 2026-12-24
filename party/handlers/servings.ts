import { atWorkstation, baristaOnDuty, changeBarista, type BaristaClaim } from "../barista";
import type { RoomConnection, RoomContext, RoomFeatureHandler } from "../dispatch";
import {
  fetchSlugDisabled,
  hasRemoteKillSwitch,
  killSwitchTtlMs,
  parseDisabledSlugs,
} from "../kill-switch";
import type { PlayerState } from "../protocol/presence";
import type { Order } from "../protocol/servings";
import {
  COUNTER_CLOSED_KEY,
  beginHandoff,
  handoffSlot,
  initialSettings,
  isMenuItem,
  leaveOrder,
  prepTime,
  readyOrder,
  sharedCounter,
  startStaffOrder,
  transfer,
} from "../servings";
import { KEY_RE, persistRoomStateKey } from "../storage";
import type { NamespaceEventHook, NamespaceStateHook } from "./namespace";

export const BARISTA_KEY = "bartender";
const MAX_DEPARTED = 64;

function hasSharedSettings(ctx: RoomContext) {
  return ctx.roomName === "tavern" || ctx.roomName === "arcade";
}

interface Inventory {
  settings: ReturnType<typeof initialSettings>;
  departed: Map<string, { item: string; portionsLeft?: number }>;
  counterClosed?: boolean;
}

function fewest(a?: number, b?: number) {
  const left = Math.min(a ?? Infinity, b ?? Infinity);
  return Number.isFinite(left) ? left : undefined;
}

export interface ServingsHandler extends RoomFeatureHandler {
  getSettings: () => ReturnType<typeof initialSettings>;
  setSettings: (ctx: RoomContext, next: ReturnType<typeof initialSettings>, persist?: boolean) => void;
  baristaId: (players: Map<string, PlayerState>) => string | undefined;
  isBarista: (id: string) => boolean;
  isCounterClosed: () => boolean;
  syncCounterClosed: (ctx: RoomContext, force?: boolean) => Promise<boolean>;
  hold: (player: PlayerState, item: string | null, portionsLeft?: number) => void;
  setOrder: (ctx: RoomContext, player: PlayerState, order: Order | null) => void;
  onPlayerMoved: (ctx: RoomContext, player: PlayerState) => void;
  resolveJoinHolding: (
    ctx: RoomContext,
    senderId: string,
    previous: PlayerState | undefined,
    rawHeldItem: string | null,
    rawPortionsLeft: number | undefined,
  ) => { heldItem: string | null; portionsLeft: number | undefined };
  createOrderServedHook: () => NamespaceEventHook;
  createBaristaStateHook: () => NamespaceStateHook;
}

export function createServingsHandler(): ServingsHandler {
  let settings: Inventory["settings"] = {};
  let barista: string | null = null;
  let counterClosed = false;
  let lastKillSwitchCheckAt = 0;
  let killSwitchWindowStart = 0;
  let killSwitchWindowCount = 0;
  let killSwitchRefresh: Promise<boolean> | null = null;
  const prep = new Map<string, number>();
  // Recipes a guest brought from another room or an earlier page. They can
  // still be finished, but never set down into this room's shared pool.
  const carried = new Set<string>();
  // Served recipes of recently dropped sockets, restored when they rejoin.
  let departed: Inventory["departed"] = new Map();

  function saveInventory(ctx: RoomContext) {
    if (!hasSharedSettings(ctx)) return;
    return ctx.storage.put("inventory", { settings, departed, counterClosed });
  }

  function sendCounterClosed(ctx: RoomContext, senderId: string, conn?: RoomConnection) {
    const msg = {
      type: "ns_state_updated" as const,
      namespace: sharedCounter,
      key: COUNTER_CLOSED_KEY,
      value: counterClosed,
      senderId,
    };
    if (conn) ctx.send(conn, msg);
    else ctx.broadcast(msg);
  }

  function setCounterClosed(ctx: RoomContext, next: boolean, broadcast = true) {
    if (next === counterClosed) return;
    counterClosed = next;
    void saveInventory(ctx);
    if (broadcast) sendCounterClosed(ctx, "server");
  }

  async function syncCounterClosed(ctx: RoomContext, force = false): Promise<boolean> {
    if (ctx.roomName !== "tavern") return false;
    const env = ctx.killSwitch;
    if (parseDisabledSlugs(env?.DISABLED_CONTENT_SLUGS).has(sharedCounter)) {
      setCounterClosed(ctx, true);
      return true;
    }
    if (!hasRemoteKillSwitch(env)) {
      setCounterClosed(ctx, false);
      return false;
    }
    const ttl = killSwitchTtlMs(env);
    if (!force && lastKillSwitchCheckAt > 0 && Date.now() - lastKillSwitchCheckAt < ttl) {
      return counterClosed;
    }
    if (!killSwitchRefresh) {
      const now = Date.now();
      if (now - killSwitchWindowStart >= 60_000) {
        killSwitchWindowStart = now;
        killSwitchWindowCount = 0;
      }
      if (killSwitchWindowCount >= 20) {
        return true;
      }
      killSwitchWindowCount += 1;
      killSwitchRefresh = fetchSlugDisabled(sharedCounter, env)
        .then((next) => {
          lastKillSwitchCheckAt = Date.now();
          setCounterClosed(ctx, next);
          return counterClosed;
        })
        .finally(() => {
          killSwitchRefresh = null;
        });
    }
    return killSwitchRefresh;
  }

  function baristaId(players: Map<string, PlayerState>) {
    return baristaOnDuty(barista, players)?.id;
  }

  function baristaClaim(players: Map<string, PlayerState>): BaristaClaim | null {
    const player = barista ? players.get(barista) : undefined;
    return player ? { playerId: player.id, playerName: player.name } : null;
  }

  function sendBarista(ctx: RoomContext, senderId: string, conn?: RoomConnection) {
    const msg = {
      type: "ns_state_updated" as const,
      namespace: sharedCounter,
      key: BARISTA_KEY,
      value: baristaClaim(ctx.players),
      senderId,
    };
    if (conn) ctx.send(conn, msg);
    else ctx.broadcast(msg);
  }

  // The room owns the counter claim and the role it grants.
  function changeBaristaHolder(ctx: RoomContext, senderId: string, claim: boolean) {
    const next = changeBarista(barista, senderId, claim, ctx.players);
    if (next === barista) return false;
    const previous = barista ? ctx.players.get(barista) : undefined;
    barista = next;
    if (previous) {
      previous.role = null;
      ctx.broadcast({ type: "player_updated", player: previous });
    }
    const holder = next ? ctx.players.get(next) : undefined;
    if (holder) {
      holder.role = "bartender";
      ctx.broadcast({ type: "player_updated", player: holder });
    }
    sendBarista(ctx, senderId);
    return true;
  }

  function hold(player: PlayerState, item: string | null, portionsLeft?: number) {
    player.heldItem = item;
    player.portionsLeft = item ? portionsLeft : undefined;
    if (item) player.activity = null;
    carried.delete(player.id);
  }

  function setOrder(ctx: RoomContext, player: PlayerState, order: Order | null) {
    prep.delete(player.id);
    player.order = order;
    if (order?.source === sharedCounter && order.phase === "preparing") {
      prep.set(player.id, Date.now() + Math.max(0, prepTime(order.item) - 250));
    }
    ctx.syncAlarms();
  }

  function finishOrder(ctx: RoomContext, playerId: string, orderId: string) {
    prep.delete(playerId);
    const player = ctx.players.get(playerId);
    const order = player?.order;
    if (!player || order?.id !== orderId || order.phase !== "preparing") return;
    if (order.direct) {
      player.order = null;
      hold(player, order.item);
    } else {
      player.order = { ...order, phase: "ready" };
    }
    ctx.broadcast({ type: "player_updated", player });
  }

  return {
    name: "servings",
    types: ["confirm_serving", "set_down", "take_order", "take_dish"],
    getSettings: () => settings,
    setSettings(ctx, next, persist = false) {
      settings = next;
      if (persist) void saveInventory(ctx);
    },
    baristaId,
    isBarista: (id) => barista === id,
    isCounterClosed: () => counterClosed,
    syncCounterClosed,
    hold,
    setOrder,
    onPlayerMoved(ctx, player) {
      if (barista === player.id && !atWorkstation(player.position)) {
        changeBaristaHolder(ctx, player.id, false);
      }
    },
    resolveJoinHolding(ctx, senderId, previous, rawHeldItem, rawPortionsLeft) {
      let heldItem = rawHeldItem;
      let portionsLeft = rawPortionsLeft;
      let isCarried = isMenuItem(heldItem);
      const handoff = settings[handoffSlot(senderId)];
      const served = departed.get(senderId);
      if (departed.delete(senderId)) void saveInventory(ctx);
      if (previous) {
        ({ heldItem, portionsLeft } = previous);
        isCarried = carried.has(senderId);
      } else if (handoff) {
        // The last transfer committed before the socket dropped.
        heldItem = handoff.item || null;
        portionsLeft = served?.item === heldItem
          ? fewest(handoff.portionsLeft, served.portionsLeft)
          : handoff.portionsLeft;
        isCarried = false;
      } else if (isCarried && served?.item === heldItem) {
        portionsLeft = fewest(portionsLeft, served.portionsLeft);
        isCarried = false;
      }
      if (isCarried) carried.add(senderId);
      else carried.delete(senderId);
      return { heldItem, portionsLeft: heldItem ? portionsLeft : undefined };
    },
    createOrderServedHook(): NamespaceEventHook {
      return {
        namespace: sharedCounter,
        afterSizeCheck(ctx, sender, msg) {
          if (ctx.roomName !== "tavern" || msg.event !== "order_served") return "continue";
          // Only the barista on duty can start a queued ticket.
          if (sender.id !== baristaId(ctx.players)) return "drop";
          const ticket = msg.payload as { guestId?: unknown; orderId?: unknown; stationId?: unknown } | null;
          const guest = typeof ticket?.guestId === "string" ? ctx.players.get(ticket.guestId) : undefined;
          const order = guest?.order;
          if (!guest || order?.source !== sharedCounter || order.phase !== "queued" || order.id !== ticket?.orderId) {
            return "drop";
          }
          // Accepted tickets still work after a kill switch removes the machine.
          const next = counterClosed
            ? { ...order, phase: "preparing" as const }
            : startStaffOrder(order, ctx.players.get(sender.id)!, ticket.stationId, [...ctx.players.values()], settings);
          if (!next) return "drop";
          setOrder(ctx, guest, next);
          ctx.broadcast({ type: "player_updated", player: guest });
          return "continue";
        },
      };
    },
    createBaristaStateHook(): NamespaceStateHook {
      return {
        namespace: sharedCounter,
        beforeRateLimit(ctx, sender, msg) {
          if (msg.key === COUNTER_CLOSED_KEY) {
            if (
              ctx.roomName === "tavern" &&
              ctx.players.has(sender.id) &&
              ctx.checkEventRateLimit(sender.id)
            ) {
              sendCounterClosed(ctx, "server", sender);
            }
            return "handled";
          }
          if (ctx.roomName !== "tavern") return "continue";
          if (msg.key !== BARISTA_KEY) return "continue";
          // Treat the write as a claim or release. Refusals restore the
          // sender's optimistic copy.
          if (!ctx.players.has(sender.id)) return "handled";
          const changed = ctx.checkEventRateLimit(sender.id) &&
            changeBaristaHolder(ctx, sender.id, msg.value != null);
          if (!changed) sendBarista(ctx, sender.id, sender);
          return "handled";
        },
      };
    },
    async onStart(ctx) {
      if (hasSharedSettings(ctx)) {
        const inventory = await ctx.storage.get<Inventory>("inventory");
        settings = inventory?.settings ?? initialSettings(ctx.roomName);
        departed = inventory?.departed ?? new Map();
        counterClosed = Boolean(inventory?.counterClosed);
      }
      if (ctx.roomName === "tavern") {
        // Older rooms persisted server-owned counter keys. The room now owns them.
        const counter = ctx.roomState.get(sharedCounter);
        if (counter) {
          for (const ownedKey of [BARISTA_KEY, COUNTER_CLOSED_KEY]) {
            if (Object.hasOwn(counter, ownedKey)) {
              delete counter[ownedKey];
              await persistRoomStateKey(ctx.storage, sharedCounter, ownedKey, undefined);
            }
          }
          if (Object.keys(counter).length === 0) ctx.roomState.delete(sharedCounter);
        }
        if (parseDisabledSlugs(ctx.killSwitch?.DISABLED_CONTENT_SLUGS).has(sharedCounter)) {
          setCounterClosed(ctx, true, false);
        } else if (!hasRemoteKillSwitch(ctx.killSwitch)) {
          setCounterClosed(ctx, false, false);
        } else {
          void syncCounterClosed(ctx, true).catch(() => {});
        }
      }
    },
    onRestore(_ctx, conn, state) {
      if (state.carried) carried.add(conn.id);
      if (state.player?.role === "bartender") barista = conn.id;
      if (state.readyAt) prep.set(conn.id, state.readyAt);
    },
    onCheckpoint(_ctx, id, draft) {
      draft.carried = carried.has(id);
      draft.readyAt = prep.get(id);
    },
    onWelcome(ctx, _conn, welcome) {
      if (hasSharedSettings(ctx)) welcome.settings = settings;
      if (ctx.roomName === "tavern") {
        welcome.roomState[sharedCounter] = {
          ...welcome.roomState[sharedCounter],
          [BARISTA_KEY]: baristaClaim(ctx.players),
          [COUNTER_CLOSED_KEY]: counterClosed,
        };
        void syncCounterClosed(ctx);
      }
    },
    onClose(ctx, connId) {
      if (barista === connId) changeBaristaHolder(ctx, connId, false);
      const leaving = ctx.players.get(connId);
      // Top up empty places for the next group, keeping any shared partial cups.
      if (ctx.roomName === "arcade" && leaving && ctx.players.size === 1) {
        const empty = Object.keys(settings).filter(slot => settings[slot] === null);
        if (empty.length) {
          const fresh = initialSettings("arcade");
          for (const slot of empty) settings[slot] = fresh[slot];
          void saveInventory(ctx);
          // A socket may already have its welcome but not yet have sent join.
          ctx.broadcast({ type: "serving_changed", settings });
        }
      }
      const order = readyOrder(leaving?.order);
      if (leaving?.heldItem && isMenuItem(leaving.heldItem) && !carried.has(connId)) {
        if (departed.size >= MAX_DEPARTED) departed.delete(departed.keys().next().value!);
        departed.set(connId, { item: leaving.heldItem, portionsLeft: leaving.portionsLeft });
        void saveInventory(ctx);
      }
      if (prep.delete(connId)) ctx.syncAlarms();
      carried.delete(connId);
      if (order && ctx.roomName === "tavern") {
        const remaining = [...ctx.players.values()].filter((p) => p.id !== connId);
        settings = leaveOrder(settings, order, remaining);
        void saveInventory(ctx);
        ctx.broadcast({ type: "serving_changed", settings });
      }
    },
    onAlarm(ctx, now) {
      for (const [id, readyAt] of prep) {
        if (readyAt > now) continue;
        const order = ctx.players.get(id)?.order;
        if (order) finishOrder(ctx, id, order.id);
        else prep.delete(id);
      }
    },
    nextAlarmAt() {
      let next = Infinity;
      for (const at of prep.values()) {
        if (at < next) next = at;
      }
      return Number.isFinite(next) ? next : undefined;
    },
    handle(ctx, sender, msg) {
      if (msg.type === "confirm_serving") {
        const slot = handoffSlot(sender.id);
        if (settings[slot]?.id === msg.transferId) {
          delete settings[slot];
          void saveInventory(ctx);
        }
        return;
      }
      if (msg.type !== "set_down" && msg.type !== "take_order" && msg.type !== "take_dish") return;
      const player = ctx.players.get(sender.id);
      const sharedRoom = hasSharedSettings(ctx);
      const withinLimit = player && sharedRoom && ctx.checkEventRateLimit(sender.id);
      const allowed = withinLimit &&
        (msg.type !== "take_order" || ctx.roomName === "tavern") &&
        typeof msg.transferId === "string" && KEY_RE.test(msg.transferId);
      const owner = msg.type === "take_order" ? ctx.players.get(msg.owner) : undefined;
      const result = !allowed || (msg.type === "set_down" && carried.has(sender.id))
        ? undefined
        : transfer(msg, settings, player, owner, ctx.players.values());
      if (!player || !result) {
        ctx.send(sender, { type: "serving_denied" });
        if (player && sharedRoom) {
          // Allow one correction on overflow, not a full snapshot per denied request.
          if (withinLimit || ctx.consumeRateLimitOverflow(sender.id)) {
            ctx.send(sender, { type: "player_updated", player });
          }
        }
        return;
      }
      settings = result.settings;
      beginHandoff(settings, sender.id, msg.transferId, result.heldItem, result.portionsLeft);
      void saveInventory(ctx);
      hold(player, result.heldItem, result.portionsLeft);
      if (owner) setOrder(ctx, owner, null);
      ctx.broadcast({
        type: "serving_changed",
        ...result,
        guestId: sender.id,
        collected: msg.type === "take_order" ? { owner: msg.owner, id: msg.id } : undefined,
      });
      if (owner && owner !== player) ctx.broadcast({ type: "player_updated", player: owner });
      ctx.broadcast({ type: "player_updated", player });
    },
  };
}
