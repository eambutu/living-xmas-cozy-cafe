"use client";

import { useMemo, useRef, type RefObject } from "react";
import type { PlayerState, WorldGuest } from "../../../../party/protocol";
import type { PortalDefinition, RoomDefinition, Seat, Vec3 } from "@/sdk/types";
import { doorwayApproach, guestRoute, nearbySeats, portalRoute, seatRoute, type Floor } from "../../floor";

export interface FollowStepState {
  guestId: string;
  roomSlug: string;
  route?: Vec3[];
  floor?: Floor;
  seatId?: string;
  portal?: PortalDefinition;
  replanAt: number;
  seatCheckAt: number;
}

export function collectOtherPlayerPositions(
  players: Record<string, PlayerState>,
  excludeId: string,
  out: Vec3[],
): Vec3[] {
  out.length = 0;
  for (const id in players) {
    const candidate = players[id];
    if (candidate && candidate.id !== excludeId) out.push(candidate.position);
  }
  return out;
}

export function collectOccupiedSeats(
  players: Record<string, PlayerState>,
  out: Set<string>,
): Set<string> {
  out.clear();
  for (const id in players) {
    const taken = players[id]?.seatId;
    if (taken) out.add(taken);
  }
  return out;
}

interface UseFollowStepOptions {
  activeRoom: RoomDefinition;
  rooms: RoomDefinition[];
  floor: Floor;
  players: Record<string, PlayerState>;
  sit: (seat: Seat) => void;
  standForFollow: () => void;
  followRoom: (slug: string, portal?: PortalDefinition) => boolean;
  moveLocalPlayer: (position: Vec3, rotationY: number, seatId?: null, coasting?: boolean, sprinting?: boolean) => void;
}

export function useFollowStep({
  activeRoom,
  rooms,
  floor,
  players,
  sit,
  standForFollow,
  followRoom,
  moveLocalPlayer,
}: UseFollowStepOptions) {
  const followRef = useRef<FollowStepState | null>(null);
  const occupiedScratch = useMemo(() => new Set<string>(), []);
  const othersScratch = useMemo<Vec3[]>(() => [], []);

  const resetFollow = () => {
    followRef.current = null;
  };

  const hasFollowRoute = () => !!followRef.current?.route?.length;

  const stepFollow = (
    followingGuest: WorldGuest,
    player: PlayerState,
    dt: number,
    now: number,
    advance: (route: Vec3[], dt: number) => void,
    wasWalking: RefObject<boolean>,
  ) => {
    if (
      !followRef.current ||
      followRef.current.guestId !== followingGuest.id ||
      followRef.current.roomSlug !== activeRoom.slug
    ) {
      followRef.current = {
        guestId: followingGuest.id,
        roomSlug: activeRoom.slug,
        replanAt: 0,
        seatCheckAt: 0,
      };
    }
    const state = followRef.current;

    if (followingGuest.roomSlug !== activeRoom.slug) {
      if (player.seatId) {
        standForFollow();
      } else if (rooms.some((r) => r.slug === followingGuest.roomSlug)) {
        const portal = activeRoom.portals?.find((p) => p.targetRoomSlug === followingGuest.roomSlug);
        if (portal) {
          const dist = Math.hypot(player.position[0] - portal.position[0], player.position[2] - portal.position[2]);
          if (dist <= 2.8 && doorwayApproach(player.position, portal, floor)) {
            state.route = undefined;
            state.portal = undefined;
            if (!followRoom(followingGuest.roomSlug, portal)) followRoom(followingGuest.roomSlug);
          } else {
            if (state.portal !== portal || state.floor !== floor || (!state.route?.length && now >= state.replanAt)) {
              state.portal = portal;
              state.floor = floor;
              state.replanAt = now + 500;
              state.route = portalRoute(player.position, portal, floor) ?? undefined;
              if (!state.route) {
                state.portal = undefined;
                followRoom(followingGuest.roomSlug);
              }
            }
            if (state.route?.length) {
              advance(state.route, dt);
            } else if (state.route) {
              state.route = undefined;
              state.portal = undefined;
              if (!followRoom(followingGuest.roomSlug, portal)) followRoom(followingGuest.roomSlug);
            }
          }
        } else {
          followRoom(followingGuest.roomSlug);
        }
      }
      return;
    }

    state.portal = undefined;
    const target = Object.hasOwn(players, followingGuest.playerId) ? players[followingGuest.playerId] : undefined;
    if (!target) return;

    let standNearTarget = true;
    if (target.seatId) {
      const distToTarget = Math.hypot(player.position[0] - target.position[0], player.position[2] - target.position[2]);
      if (player.seatId && distToTarget <= 3.6) {
        state.route = undefined;
        state.seatId = undefined;
        standNearTarget = false;
      } else {
        const plannedSeat = state.seatId ? floor.seats.find((s) => s.id === state.seatId) : undefined;
        let plannedTaken = false;
        if (plannedSeat) {
          for (const id in players) {
            if (players[id]?.seatId === plannedSeat.id) {
              plannedTaken = true;
              break;
            }
          }
        }
        const plannedValid = !!(
          plannedSeat &&
          !plannedTaken &&
          state.floor === floor &&
          Math.hypot(plannedSeat.x - target.position[0], plannedSeat.z - target.position[2]) <= 3.6
        );
        if (plannedValid && plannedSeat) {
          standNearTarget = false;
          if (!state.route?.length) {
            sit(plannedSeat);
            state.route = undefined;
            state.seatId = undefined;
            wasWalking.current = false;
          } else {
            advance(state.route, dt);
          }
        } else if (now >= state.seatCheckAt) {
          if (player.seatId) {
            standForFollow();
            standNearTarget = false;
          } else {
            state.seatCheckAt = now + 450;
            const occupied = collectOccupiedSeats(players, occupiedScratch);
            const candidates = nearbySeats(target.position, floor, occupied, 3.2);
            let chosen: { seat: Seat; route: Vec3[] } | undefined;
            for (const candidate of candidates) {
              const route = seatRoute(player.position, candidate, floor);
              if (route) {
                chosen = { seat: candidate, route };
                break;
              }
            }
            if (chosen) {
              standNearTarget = false;
              state.seatId = chosen.seat.id;
              state.route = chosen.route;
              state.floor = floor;
              if (!chosen.route.length) {
                sit(chosen.seat);
                state.route = undefined;
                state.seatId = undefined;
                wasWalking.current = false;
              } else {
                advance(chosen.route, dt);
              }
            } else {
              state.seatId = undefined;
            }
          }
        } else if (state.seatId) {
          state.seatId = undefined;
        }
      }
    } else {
      state.seatId = undefined;
    }

    if (standNearTarget) {
      if (player.seatId) {
        standForFollow();
        state.route = undefined;
        state.replanAt = 0;
      } else {
        const [tx, , tz] = target.position;
        const currentDist = Math.hypot(tx - player.position[0], tz - player.position[2]);
        if (state.route?.length) {
          const end = state.route[0];
          const endDist = Math.hypot(tx - end[0], tz - end[2]);
          if (state.floor !== floor || ((endDist > 1.75 || endDist < 0.9) && now >= state.replanAt)) {
            state.replanAt = now + 350;
            const others = collectOtherPlayerPositions(players, player.id, othersScratch);
            state.route = guestRoute(player.position, target.position, others, floor) ?? undefined;
            state.floor = floor;
          }
          if (state.route?.length) {
            advance(state.route, dt);
          } else {
            moveLocalPlayer(player.position, Math.atan2(tx - player.position[0], tz - player.position[2]), null);
            wasWalking.current = false;
          }
        } else if ((currentDist > 1.65 || currentDist < 0.9) && now >= state.replanAt) {
          state.replanAt = now + 350;
          const others = collectOtherPlayerPositions(players, player.id, othersScratch);
          state.route = guestRoute(player.position, target.position, others, floor) ?? undefined;
          state.floor = floor;
          if (state.route?.length) {
            advance(state.route, dt);
          }
        } else if (wasWalking.current) {
          moveLocalPlayer(player.position, Math.atan2(tx - player.position[0], tz - player.position[2]), null);
          wasWalking.current = false;
        }
      }
    }
  };

  return {
    followRef,
    resetFollow,
    hasFollowRoute,
    stepFollow,
  };
}
