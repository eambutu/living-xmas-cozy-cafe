"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Html } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { PortalDefinition, Seat, Vec3 } from "@/sdk/types";
import { onBeachCourt } from "@/sdk/beachCourt";
import { paint, usePainting } from "@/sdk/painting";
import { useWorldContext } from "./WorldProvider";
import { useMovement } from "./features/movement/MovementProvider";
import {
  canStand, doorwayApproach, followRoute, guestRoute, nearbySeats, portalRoute, seatRoute,
  MAX_FRAME, MAX_STEP, MOVE_SPEED, type Floor,
} from "./floor";
import { advanceStride, isSkating } from "./stride";
import { orderCameraTarget } from "./interactions";
import { useLookAround } from "./useLookAround";
import { hudParchment } from "./hudStyles";
import { SEATED_NAMEPLATE_HEIGHT, SEAT_OFFSET } from "./PlayerAvatar";

const SEATED_PITCH = -0.46;
const DIRECTIONS = new Set(["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"]);

function seatFocus(seat: Seat): Vec3 {
  return seat.lookTarget ?? [
    seat.x + Math.sin(seat.rotationY) * 1.4,
    seat.height + 0.3,
    seat.z + Math.cos(seat.rotationY) * 1.4,
  ];
}

function paintDestinationMarker() {
  return paint(256, 256, (ctx) => {
    const glow = ctx.createRadialGradient(128, 128, 0, 128, 128, 124);
    glow.addColorStop(0, "#fff5d6");
    glow.addColorStop(0.15, "#ffdb80");
    glow.addColorStop(0.19, "#65351599");
    glow.addColorStop(0.56, "#65351555");
    glow.addColorStop(0.62, "#653515cc");
    glow.addColorStop(0.65, "#ffdb80");
    glow.addColorStop(0.7, "#fff2c6");
    glow.addColorStop(0.75, "#ffdb80");
    glow.addColorStop(0.78, "#653515cc");
    glow.addColorStop(0.84, "#ffad3c33");
    glow.addColorStop(1, "#ffad3c00");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 256, 256);
  });
}

function WalkDestinationMarker() {
  const { autoWalk } = useWorldContext();
  const texture = usePainting(paintDestinationMarker);
  const reducedMotion = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)"), []);
  const meshRef = useRef<THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>>(null);

  useFrame(({ clock }, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const trip = autoWalk.current;
    const dest = trip && "destination" in trip ? trip.destination : null;
    if (dest) mesh.position.set(dest[0], dest[1] + 0.035, dest[2]);
    const target = dest ? 0.9 : 0;
    const next = THREE.MathUtils.damp(mesh.material.opacity, target, 18, delta);
    const level = reducedMotion.matches || Math.abs(next - target) < 0.01 ? target : next;
    mesh.visible = level > 0.005;
    mesh.material.opacity = level;
    if (mesh.visible) {
      const pulse = dest && !reducedMotion.matches ? 1 + 0.055 * Math.sin(clock.elapsedTime * 5) : 1;
      const scale = 0.96 * (0.85 + 0.15 * (level / 0.9)) * pulse;
      mesh.scale.set(scale, scale, 1);
    }
  });

  return (
    <mesh
      ref={meshRef}
      name="walk-destination"
      visible={false}
      rotation={[-Math.PI / 2, 0, 0]}
      raycast={() => null}
    >
      <planeGeometry />
      <meshBasicMaterial map={texture} transparent opacity={0} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

function isSolidHit(object: THREE.Object3D) {
  if (!(object as THREE.Mesh).isMesh) return false;
  for (let current: THREE.Object3D | null = object; current; current = current.parent) {
    if (!current.visible) return false;
  }
  const material = (object as THREE.Mesh).material;
  const solid = (item: THREE.Material) => item.visible && item.depthWrite && (!item.transparent || item.opacity > 0.25);
  return Array.isArray(material) ? material.some(solid) : !!material && solid(material);
}

export function LocalPlayerController() {
  const {
    activeRoom, rooms, floor, localPlayer, selfPlayer, walkInput, moveLocalPlayer, lookAround, sit, stand, standForFollow,
    driveTransition, cancelTransition, tutorial,
    activeInteractableSlug, activePortalPrompt, nearestInteractable, panelOnLeft, autoWalk, targets, interact, walkToFloor, players,
    followingGuest, stopFollowing, followRoom,
  } = useWorldContext();
  const { camera, gl, scene, size } = useThree();
  const { firstPerson, pendingHeadTurns } = useMovement();
  const heading = useRef(0);
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const pointerNdc = useMemo(() => new THREE.Vector2(), []);
  const keys = useMemo(() => new Map<string, number>(), []);
  const pendingStride = useRef(0);
  const skipMovement = useRef(false);
  const velocity = useMemo(() => new THREE.Vector2(), []);
  const wasWalking = useRef(false);
  const follow = useRef<{
    guestId: string;
    roomSlug: string;
    route?: Vec3[];
    floor?: Floor;
    seatId?: string;
    portal?: PortalDefinition;
    replanAt: number;
    seatCheckAt: number;
  } | null>(null);
  const camTarget = useMemo(() => new THREE.Vector3(), []);
  const pivot = useMemo(() => new THREE.Vector3(), []);
  const firstFrame = useRef(true);
  const radius = useRef(0);
  const viewAngle = useRef(0);
  const pitch = useRef(0);
  const seat = floor.seats.find(({ id }) => id === selfPlayer.seatId);
  const seatedFocus = useMemo(() => seat && seatFocus(seat), [seat]);
  const paused = !!(activeInteractableSlug || activePortalPrompt);
  const pauseGuestTravel = paused && (activeInteractableSlug !== "idea-intake" || !!activePortalPrompt);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const canZoom = selfPlayer.order?.phase !== "preparing";
  const [walkHint, setWalkHint] = useState<Vec3 | null>(null);
  useEffect(() => {
    if (!walkHint) return;
    const dismiss = () => setWalkHint(null);
    const timeout = window.setTimeout(dismiss, 2200);
    window.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("keydown", dismiss, true);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("keydown", dismiss, true);
    };
  }, [walkHint]);
  const { pan: look, zoom: manualZoom, resetLook, turnHead } = useLookAround(paused, canZoom, firstPerson, {
    seatId: seat?.id,
    floorSpot(event) {
      if (localPlayer.current.seatId) return;
      const rect = gl.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      pointerNdc.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(pointerNdc, camera);
      const floorY = activeRoom.spawnPosition[1];
      const hit = raycaster.intersectObjects(scene.children, true).find((item) => isSolidHit(item.object));
      if (!hit || Math.abs(hit.point.y - floorY) > 0.12) return;
      const spot: Vec3 = [hit.point.x, floorY, hit.point.z];
      if (canStand(spot, floor)) return spot;
    },
    onHint: setWalkHint,
    onWalk: walkToFloor,
    onRecenter() {
      if (autoWalk.current && "destination" in autoWalk.current) autoWalk.current = null;
    },
  });
  const previousSeat = useRef(seat);

  useLayoutEffect(() => {
    firstFrame.current = true;
    if (!firstPerson || !("fov" in camera)) return;
    const { fov, near } = camera;
    camera.fov = 72;
    camera.near = 0.05;
    camera.updateProjectionMatrix();
    return () => {
      camera.fov = fov;
      camera.near = near;
      camera.updateProjectionMatrix();
    };
  }, [camera, firstPerson]);

  useEffect(() => {
    if (!paused && !selfPlayer.seatId) return;
    if (selfPlayer.seatId || pauseGuestTravel || !autoWalk.current || !("playerId" in autoWalk.current)) autoWalk.current = null;
    keys.clear();
    pendingStride.current = 0;
    velocity.set(0, 0);
    walkInput.current.x = 0;
    walkInput.current.z = 0;
  }, [paused, pauseGuestTravel, selfPlayer.seatId, autoWalk, keys, velocity, walkInput]);

  useEffect(() => {
    const stop = () => {
      autoWalk.current = null;
      keys.clear();
      pendingStride.current = 0;
      velocity.set(0, 0);
      walkInput.current.x = 0;
      walkInput.current.z = 0;
    };

    const onVisibilityChange = () => {
      skipMovement.current = true;
      if (document.hidden) stop();
    };

    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        autoWalk.current = null;
        follow.current = null;
        stopFollowing();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (pausedRef.current || e.repeat || e.altKey || e.metaKey || e.ctrlKey) return;
      // Arrow keys belong to a focused style slider. WASD still walks.
      if (e.target instanceof HTMLInputElement && e.target.type === "range") {
        if (e.key.startsWith("Arrow")) return;
      } else if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) return;
      const key = e.key.toLowerCase();
      if (!DIRECTIONS.has(key)) return;
      e.preventDefault();
      cancelTransition(true);
      autoWalk.current = null;
      follow.current = null;
      stopFollowing();
      if (localPlayer.current.seatId) stand();
      pendingStride.current = 0;
      keys.set(key, performance.now());
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (keys.delete(e.key.toLowerCase())) pendingStride.current = 0;
    };
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) stop();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", stop);
    window.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", stop);
      window.removeEventListener("focusin", onFocus);
    };
  }, [keys, localPlayer, stand, walkInput, velocity, autoWalk, cancelTransition, stopFollowing]);

  function advance(route: Vec3[], dt: number) {
    const { position } = localPlayer.current;
    // Each collision check starts at the previous substep, even around corners.
    const steps = Math.ceil(dt / MAX_STEP);
    let next = position;
    let heading = localPlayer.current.rotationY;
    for (let i = 0; i < steps && route.length; i++) {
      const from = next;
      next = followRoute(from, route, MOVE_SPEED * dt / steps, floor);
      if (next[0] !== from[0] || next[2] !== from[2]) {
        heading = Math.atan2(next[0] - from[0], next[2] - from[2]);
      }
    }
    if (next === position) return;
    if (!followingGuest && (next[0] !== position[0] || next[2] !== position[2])) tutorial.complete("move");
    moveLocalPlayer(next, heading);
    wasWalking.current = true;
  }

  useFrame((_, delta) => {
    const player = localPlayer.current;
    if (firstFrame.current || (firstPerson && seat && seat !== previousSeat.current)) {
      resetLook();
      heading.current = player.rotationY;
    }
    // The avatar faces +Z, the camera faces -Z. Keep the view independent
    // of travel direction so strafing or backing up never spins the camera.
    if (firstPerson && !paused && pendingHeadTurns.current) turnHead(pendingHeadTurns.current);
    pendingHeadTurns.current = 0;
    const yawFromEyes = heading.current + Math.PI - look.x * Math.PI;
    const direction = (before = Infinity, stick = walkInput.current) => {
      const held = (key: string) => (keys.get(key) ?? Infinity) < before;
      let { x, z } = stick;
      if (held("w") || held("arrowup")) z -= 1;
      if (held("s") || held("arrowdown")) z += 1;
      if (held("a") || held("arrowleft")) x -= 1;
      if (held("d") || held("arrowright")) x += 1;
      if (firstPerson) {
        const sin = Math.sin(yawFromEyes);
        const cos = Math.cos(yawFromEyes);
        return { x: x * cos + z * sin, z: z * cos - x * sin };
      }
      return { x, z };
    };
    const input = direction();
    const { x: dx, z: dz } = input;

    const steering = dx !== 0 || dz !== 0;
    // Routes already consume short, collision-checked segments. Bound catch-up
    // after a stall without slowing ordinary low-frame-rate walks.
    const dt = skipMovement.current || document.hidden ? 0 : Math.min(delta, MAX_FRAME);
    skipMovement.current = false;
    if (!dt) pendingStride.current = 0;
    let nextPosition = player.position;
    if (steering || pauseGuestTravel || (paused && autoWalk.current && !("playerId" in autoWalk.current))) {
      // A held key may predate the Locate click and have no new keydown.
      if (autoWalk.current && "playerId" in autoWalk.current) cancelTransition();
      autoWalk.current = null;
      if (steering) {
        follow.current = null;
        stopFollowing();
      }
    }
    const trip = autoWalk.current;
    const tripTime = trip ? Math.min(dt, (performance.now() - trip.startedAt) / 1000) : 0;
    if (trip && followingGuest) {
      follow.current = null;
      stopFollowing();
    }
    const followingActive = !!(followingGuest && !pauseGuestTravel && !trip);
    if (!followingActive) follow.current = null;
    const crossing = driveTransition(steering || pauseGuestTravel, dt);
    if (crossing) {
      velocity.set(0, 0);
      wasWalking.current = true;
    } else if (trip && "playerId" in trip) {
      velocity.set(0, 0);
      const now = performance.now();
      const target = Object.hasOwn(players, trip.playerId) ? players[trip.playerId] : undefined;
      // A cross-room trip waits for the destination's welcome snapshot.
      // Keeping it on autoWalk lets manual steering cancel even this wait.
      if (trip.roomSlug !== activeRoom.slug || trip.playerId === player.id || now > trip.expires) {
        autoWalk.current = null;
      } else if (!target) {
        if (trip.route) autoWalk.current = null;
      } else {
        const [x, , z] = target.position;
        const end = trip.route?.[0] ?? player.position;
        const distance = Math.hypot(x - end[0], z - end[2]);
        // Follow the current route between searches, even if the target
        // moves every frame. Recheck the standing spot before turning.
        const moved = distance > 1.9 || distance < 0.9;
        if (trip.floor !== floor || !trip.route?.length || (moved && now >= trip.replanAt)) {
          if (!trip.route) trip.expires = now + 45_000;
          trip.replanAt = now + 400;
          const others = Object.values(players).filter((p) => p.id !== player.id).map((p) => p.position);
          trip.route = guestRoute(player.position, target.position, others, floor) ?? undefined;
          trip.floor = floor;
        }
        if (!trip.route) {
          autoWalk.current = null;
        } else if (!trip.route.length) {
          autoWalk.current = null;
          moveLocalPlayer(player.position, Math.atan2(x - player.position[0], z - player.position[2]), null);
          wasWalking.current = false;
        } else {
          advance(trip.route, tripTime);
        }
      }
    } else if (trip && "destination" in trip) {
      velocity.set(0, 0);
      if (trip.floor !== floor) {
        autoWalk.current = null;
      } else if (!trip.route.length) {
        autoWalk.current = null;
        moveLocalPlayer(player.position, player.rotationY, null);
        wasWalking.current = false;
      } else {
        advance(trip.route, tripTime);
      }
    } else if (trip) {
      velocity.set(0, 0);
      // A seat can be claimed or the floor can change while walking.
      const target = targets.find((target) => target.id === trip.targetId &&
        (target.kind === "station" || (target.kind === "seat" && !target.occupied)));
      if (!target || trip.floor !== floor) {
        autoWalk.current = null;
      } else if (!trip.route.length) {
        interact(target);
        wasWalking.current = false;
      } else {
        advance(trip.route, tripTime);
      }
    } else if (followingActive && followingGuest) {
      velocity.set(0, 0);
      const now = performance.now();
      if (!follow.current || follow.current.guestId !== followingGuest.id || follow.current.roomSlug !== activeRoom.slug) {
        follow.current = { guestId: followingGuest.id, roomSlug: activeRoom.slug, replanAt: 0, seatCheckAt: 0 };
      }
      const state = follow.current;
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
      } else {
        state.portal = undefined;
        const target = Object.hasOwn(players, followingGuest.playerId) ? players[followingGuest.playerId] : undefined;
        if (target) {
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
                  const occupied = new Set<string>();
                  for (const id in players) {
                    const taken = players[id]?.seatId;
                    if (taken) occupied.add(taken);
                  }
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
                  const others = Object.values(players).filter((p) => p.id !== player.id).map((p) => p.position);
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
                const others = Object.values(players).filter((p) => p.id !== player.id).map((p) => p.position);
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
        }
      }
    } else if (paused || player.seatId) {
      velocity.set(0, 0);
      if (!paused && steering) stand();
    } else {
      // Only credit time after the thumb left the dead zone or a key went down.
      const stick = walkInput.current;
      const usingStick = !!(stick.x || stick.z);
      const keyboardOnly = keys.size && !usingStick;
      const now = performance.now();
      const startedAt = usingStick ? stick.startedAt : keys.size ? Math.min(...keys.values()) : undefined;
      const elapsed = startedAt === undefined ? dt : (now - startedAt) / 1000;
      // Start with one short stride so a tap off a mat stays controllable.
      // dt is already capped. The deferred time belongs to the previous frame.
      const budget = Math.min(dt + pendingStride.current, elapsed);
      const duration = keyboardOnly && !velocity.lengthSq() ? Math.min(MAX_STEP, budget) : budget;
      pendingStride.current = budget - duration;

      const advance = (seconds: number, leg = input) => {
        nextPosition = advanceStride(nextPosition, velocity, leg, seconds, player.gait, floor);
      };

      if (usingStick && stick.legs?.length) {
        // A turn ends the previous deflection; don't apply it retroactively.
        let cursor = now - duration * 1000;
        for (const leg of stick.legs) {
          if (leg.until <= cursor) continue;
          advance((leg.until - cursor) / 1000, direction(leg.until, leg));
          cursor = leg.until;
        }
        stick.legs.length = 0;
        advance((now - cursor) / 1000);
      } else if (keyboardOnly && keys.size > 1) {
        // Held keys are in press order. Integrate each leg up to (not through)
        // the next press, including any time deferred by the short first step.
        let cursor = now - budget * 1000;
        const end = cursor + duration * 1000;
        for (const pressedAt of keys.values()) {
          if (pressedAt <= cursor || pressedAt >= end) continue;
          advance((pressedAt - cursor) / 1000, direction(pressedAt));
          cursor = pressedAt;
        }
        advance((end - cursor) / 1000, direction(end));
      } else {
        advance(duration);
      }
    }

    const moved = nextPosition[0] !== player.position[0] || nextPosition[2] !== player.position[2];
    // Peers may still be crossing ice on their way to a stop or an off-ice endpoint.
    const coasting = player.gait === "skate" && !steering ? true : undefined;
    if (velocity.lengthSq() > 0) {
      const skating = isSkating(player.gait, nextPosition, floor);
      const angle = skating ? Math.atan2(velocity.x, velocity.y) : steering ? Math.atan2(dx, dz) : player.rotationY;
      if (steering && moved) tutorial.complete("move");
      if (moved || angle !== player.rotationY) {
        moveLocalPlayer(nextPosition, angle, undefined, coasting);
        wasWalking.current = true;
      }
    } else if (!trip && !followingActive && !crossing) {
      // A long stick frame can start a glide and hit a board in one go.
      pendingStride.current = 0;
      if (!player.seatId && (moved || wasWalking.current)) moveLocalPlayer(nextPosition, player.rotationY, null, coasting);
      wasWalking.current = false;
    }

    // Orbit around the guest at seats facing the back wall. Interpolate the
    // angle itself so the camera stays outside the bear throughout the arc.
    const [px, py, pz] = player.position;
    const { order } = player;
    // Preparation owns the camera. Once ready, show pickup only while the
    // guest is standing at the counter and hasn't panned away.
    const showPickup = order?.phase === "ready" && !seat && look.lengthSq() === 0;
    const orderTarget = order && (order.phase === "preparing" || showPickup) && !paused && !dx && !dz
      ? orderCameraTarget(order.source, targets, nearestInteractable) : undefined;
    const counter = orderTarget?.counter;
    const station = orderTarget?.station;
    // The first frame belongs entirely to this room, including its pitch,
    // zoom and any restored seat. Only smooth subsequent movement.
    const ease = firstFrame.current ? 1 : 1 - Math.exp(-Math.min(delta, 0.12) * 6);
    // Zoom optically so the eye follows the same wall-safe orbit even at
    // the extremes. Temporarily yield the lens to menus and preparation.
    const court = activeRoom.slug === "beach" && onBeachCourt(player);
    const phoneCourt = !firstPerson && court && size.width < 640;
    // Leave headroom for high sets above the phone controls.
    const courtZoom = phoneCourt ? (size.height <= 420 ? 0.6 : 0.75) : 1;
    // A table close-up and a walking shot start with their own neutral framing.
    if (seat !== previousSeat.current) manualZoom.current = 1;
    // Keep high sets in frame, but let guests widen the court view.
    if (court) manualZoom.current = Math.min(1, manualZoom.current);
    const targetZoom = (canZoom && !paused ? manualZoom.current : 1) * courtZoom;
    if (camera.zoom !== targetZoom) {
      const nextZoom = firstFrame.current ? targetZoom : THREE.MathUtils.damp(camera.zoom, targetZoom, 12, Math.min(delta, 0.075));
      camera.zoom = Math.abs(nextZoom - targetZoom) < 0.001 ? targetZoom : nextZoom;
      camera.updateProjectionMatrix();
    }
    firstFrame.current = false;
    if (firstPerson) {
      previousSeat.current = seat;
      const current = localPlayer.current;
      const tilt = (seat ? -0.36 : -0.14) - look.y * 1.15;
      camera.position.fromArray(current.position);
      camera.position.y += 1.5 + (seat ? seat.height - SEAT_OFFSET : 0);
      camera.rotation.set(tilt, yawFromEyes, 0, "YXZ");
      const turn = yawFromEyes - Math.PI - current.rotationY;
      lookAround(THREE.MathUtils.radToDeg(Math.atan2(Math.sin(turn), Math.cos(turn))), -THREE.MathUtils.radToDeg(tilt));
      return;
    }
    // Fit the neutral shot, otherwise the seat and station solvers back
    // away by exactly the magnification the guest just requested.
    const projectionX = camera.projectionMatrix.elements[0] / camera.zoom;
    const projectionY = camera.projectionMatrix.elements[5] / camera.zoom;
    if (crossing || trip || (followingActive && follow.current?.route?.length) || steering || (counter && !showPickup) || paused || seat !== previousSeat.current) resetLook();
    previousSeat.current = seat;
    const baseYaw = station?.viewAngle ?? seat?.viewAngle ?? 0;
    const yaw = THREE.MathUtils.clamp(baseYaw - look.x * 0.56, -1.15, 1.15);
    const aspect = size.width / size.height;
    const depth = THREE.MathUtils.clamp(1.78 / aspect, 0.94, 1.2);
    // Widen the walking shot on landscape screens. Keep close-ups and the
    // phone framing independent of the size of the room.
    const wide = activeRoom.slug === "tavern" && aspect > 1 && !seat && !player.heldItem && !order;
    const baseDistance = 14.65 * depth;
    const focus = !counter && !paused ? seatedFocus : undefined;
    const sheet = activeInteractableSlug && size.width < 640;
    const disco = sheet && activeRoom.slug === "basement" && activeInteractableSlug === "idea-intake" &&
      nearestInteractable?.slug === "idea-intake"
      ? targets.find(target => target.kind === "prop" && target.id === "disco-ball") : undefined;
    let zoom = seat || (counter && order?.phase === "preparing") ? 0.64 : player.heldItem ? 0.8 : order ? 0.9 : wide ? 1.14 : 1;
    let focusX = px;
    let focusZ = pz;
    if (disco) {
      // Fit both ends of the wisp above the Idea Drop receipt.
      focusX = (px + disco.position[0]) / 2;
      focusZ = (pz + disco.position[2]) / 2;
      zoom = Math.max(1, (Math.abs(px - focusX) + 1) * projectionX / baseDistance);
    } else if (focus && seat) {
      focusX = focus[0];
      focusZ = focus[2];
      // Fit the near guest as well as the far place setting on narrow screens.
      const span = Math.abs((px - focusX) * Math.cos(baseYaw) - (pz - focusZ) * Math.sin(baseYaw));
      const fitWidth = (span + 0.72) * projectionX;
      // Keep the table centered. Back up until the ray 88px below the top
      // clears the nameplate, leaving space for a chat bubble over the sofa.
      const towardEye = (px - focusX) * Math.sin(baseYaw) + (pz - focusZ) * Math.cos(baseYaw);
      const aboveTable = seat.height + SEATED_NAMEPLATE_HEIGHT - focus[1];
      const top = Math.max(0.55, 1 - 2 * 88 / size.height);
      const upperSlope = Math.tan(-SEATED_PITCH - Math.atan(top / projectionY));
      const fitHeight = (aboveTable - towardEye * upperSlope) / (Math.tan(-SEATED_PITCH) - upperSlope);
      zoom = Math.max(0.58, fitWidth / baseDistance, fitHeight / baseDistance);
    } else if (counter) {
      // Frame the actual pickup spot, even from a stool or the far end of
      // the counter. Project the span along the camera's horizontal axis,
      // allowing one meter on either side for the bear and the tipping pot.
      const toX = (station?.position[0] ?? counter.position[0] + (counter.pickup?.x ?? 0)) - px;
      const toZ = (station?.position[2] ?? counter.position[2] + (counter.pickup?.z ?? 0)) - pz;
      focusX += toX / 2;
      focusZ += toZ / 2;
      const halfWidth = Math.abs(toX * Math.cos(yaw) - toZ * Math.sin(yaw)) / 2 + 1;
      const fitDistance = halfWidth * projectionX;
      // On short screens leave room for a raised kettle below the room
      // switcher and for the guest's feet above the touch controls.
      const fitHeight = Math.min(1.1, 350 / size.height);
      zoom = Math.max(zoom, fitDistance / baseDistance, fitHeight);
    }
    const centerX = (floor.bounds.minX + floor.bounds.maxX) / 2;
    // Keep following through the center aisles, then pan away from the side walls.
    const margin = Math.min(6.8, centerX - floor.bounds.minX);
    const axis = THREE.MathUtils.clamp(px, floor.bounds.minX + margin, floor.bounds.maxX - margin);
    const offset = counter || focus || disco ? 0 : THREE.MathUtils.clamp((px - axis) * 0.35, -aspect, aspect);
    const distance = baseDistance * zoom;
    // Pan toward the room center to make space for the side panel without
    // moving the camera outside the wall. On phones, look above the sheet.
    const panelWidth = Math.min(384, size.width / 2);
    const pan = activeInteractableSlug && !sheet
      ? (panelOnLeft ? -1 : 1) * distance * 0.26 * panelWidth / size.height
      : -offset * zoom;
    let height = 8.4 * depth * zoom + (1 - zoom) * 1.45 + (seat ? 0.28 : 0);
    let targetPitch = wide ? -0.416 : -0.395;
    if (focus) {
      targetPitch = SEATED_PITCH;
      height = focus[1] - py - distance * Math.tan(targetPitch);
    } else if (sheet) {
      targetPitch = disco ? -0.52 : -0.56;
    } else if (counter) {
      targetPitch = size.height <= 500 ? -0.44 : -0.46;
    } else if (court || size.width < 640 || size.height < 500) {
      // Keep a reachable ball in front of the guest above the dock.
      const courtClearance = phoneCourt ? (size.height <= 420 ? 120 : 160) : 80;
      const clearance = court ? courtClearance + (size.height <= 500 ? 112 : 132) + size.height * 0.14
        : size.width < 640 ? 200 : 94;
      const bottom = Math.max(court ? 0.18 : 0.58, 1 - clearance / size.height);
      const angle = Math.atan((2 * bottom - 1) / camera.projectionMatrix.elements[5]);
      targetPitch = Math.min(targetPitch, angle - Math.atan2(height, distance));
    }
    // Pan in the neutral view's axes, so a second drag doesn't rotate the
    // displacement from the first. Tilt slightly as we move across the floor.
    const { minX, maxX, minZ, maxZ } = floor.bounds;
    const right = look.x * (maxX - minX) * 0.45;
    const front = look.y * (maxZ - minZ) * 0.36;
    const aimX = focusX + right * Math.cos(baseYaw) + front * Math.sin(baseYaw);
    const aimZ = focusZ - right * Math.sin(baseYaw) + front * Math.cos(baseYaw);
    const desiredPitch = targetPitch - look.y * 0.085;
    const nextPitch = THREE.MathUtils.lerp(pitch.current, desiredPitch, ease);
    pitch.current = Math.abs(nextPitch - desiredPitch) < 1e-4 ? desiredPitch : nextPitch;
    camTarget.set(
      THREE.MathUtils.clamp(aimX + pan * Math.cos(yaw), minX, maxX),
      py + height,
      THREE.MathUtils.clamp(aimZ - pan * Math.sin(yaw), minZ, maxZ),
    );
    // Resolve the gaze in body space. Standing guests look straight ahead
    // until they pan. Keep a forward component even for a glance behind.
    const sin = Math.sin(player.rotationY);
    const cos = Math.cos(player.rotationY);
    const dxLook = focus ? camTarget.x - px : sin * 1.4 + aimX - focusX;
    const dzLook = focus ? camTarget.z - pz : cos * 1.4 + aimZ - focusZ;
    const lateral = dxLook * cos - dzLook * sin;
    const forward = dxLook * sin + dzLook * cos;
    const turn = Math.atan2(lateral, Math.max(0.8, forward));
    lookAround(THREE.MathUtils.radToDeg(turn), (seat ? 8 : 0) + look.y * 30);
    // Dampen the pivot and orbit radius separately from the yaw, snapping once sub-pixel.
    pivot.lerp(camTarget, ease);
    if (pivot.distanceToSquared(camTarget) < 4e-6) pivot.copy(camTarget);
    const nextRadius = THREE.MathUtils.lerp(radius.current, distance, ease);
    radius.current = Math.abs(nextRadius - distance) < 0.002 ? distance : nextRadius;
    // Constrain the eye as well as the focus, including every intermediate
    // pose of the orbit. Solve for yaw to keep the optical axis on the pivot.
    const minYaw = Math.asin(Math.max(-1, (minX - pivot.x) / radius.current));
    const maxYaw = Math.asin(Math.min(1, (maxX - pivot.x) / radius.current));
    const targetYaw = THREE.MathUtils.clamp(yaw, minYaw, maxYaw);
    const nextYaw = THREE.MathUtils.clamp(THREE.MathUtils.lerp(viewAngle.current, yaw, ease), minYaw, maxYaw);
    viewAngle.current = Math.abs(nextYaw - targetYaw) < 1e-4 ? targetYaw : nextYaw;
    camera.position.set(
      pivot.x + radius.current * Math.sin(viewAngle.current),
      pivot.y,
      pivot.z + radius.current * Math.cos(viewAngle.current),
    );
    camera.rotation.set(pitch.current, viewAngle.current, 0, "YXZ");
  }, -1);

  return (
    <>
      <WalkDestinationMarker />
      {walkHint && !paused && !seat && (
        <Html position={walkHint} center zIndexRange={[5, 4]} style={{ pointerEvents: "none" }}>
          <div role="tooltip" className={`${hudParchment} relative -translate-y-7 rounded-full px-3 py-1.5 text-[13px] font-semibold whitespace-nowrap shadow-md select-none`}>
            Double-click to walk here
            <span className="absolute -bottom-1 left-1/2 size-2 -translate-x-1/2 rotate-45 border-r border-b border-[#e5bd79] bg-[#fff6e4]" />
          </div>
        </Html>
      )}
    </>
  );
}
