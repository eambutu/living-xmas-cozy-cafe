"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Vec3 } from "@/sdk/types";
import { useWorldContext } from "./WorldProvider";
import { followRoute, guestRoute, walk } from "./floor";

const MOVE_SPEED = 4.6;
const DIRECTIONS = new Set(["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"]);

export function LocalPlayerController() {
  const {
    activeRoom, floor, localPlayer, selfPlayer, walkInput, moveLocalPlayer, stand, consumables, driveTransition, cancelTransition,
    activeInteractableSlug, activePortalPrompt, nearestInteractable, panelOnLeft, autoWalk, targets, interact, players,
  } = useWorldContext();
  const { camera, size } = useThree();
  const keys = useMemo(() => new Set<string>(), []);
  const velocity = useMemo(() => new THREE.Vector2(), []);
  const wasWalking = useRef(false);
  const camTarget = useMemo(() => new THREE.Vector3(), []);
  const pivot = useMemo(() => new THREE.Vector3(), []);
  const firstFrame = useRef(true);
  const radius = useRef(0);
  const viewAngle = useRef(0);
  const pitch = useRef(0);
  const seat = floor.seats.find(({ id }) => id === selfPlayer.seatId);
  const paused = !!(activeInteractableSlug || activePortalPrompt);

  useEffect(() => {
    const stop = () => {
      autoWalk.current = null;
      keys.clear();
      velocity.set(0, 0);
      walkInput.current.x = 0;
      walkInput.current.z = 0;
    };
    if (paused || selfPlayer.seatId) stop();

    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") autoWalk.current = null;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (paused || e.repeat || e.altKey || e.metaKey || e.ctrlKey) return;
      // Arrow keys belong to a focused style slider. WASD still walks.
      if (e.target instanceof HTMLInputElement && e.target.type === "range") {
        if (e.key.startsWith("Arrow")) return;
      } else if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) return;
      const key = e.key.toLowerCase();
      if (!DIRECTIONS.has(key)) return;
      e.preventDefault();
      cancelTransition(true);
      autoWalk.current = null;
      if (localPlayer.current.seatId) stand();
      keys.add(key);
    };
    const onKeyUp = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) stop();
    };

    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", stop);
    window.addEventListener("focusin", onFocus);
    return () => {
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", stop);
      window.removeEventListener("focusin", onFocus);
    };
  }, [keys, paused, selfPlayer.seatId, localPlayer, stand, walkInput, velocity, autoWalk, cancelTransition]);

  function advance(route: Vec3[], dt: number) {
    const { position } = localPlayer.current;
    const next = followRoute(position, route, MOVE_SPEED * dt, floor);
    moveLocalPlayer(next, Math.atan2(next[0] - position[0], next[2] - position[2]));
    wasWalking.current = true;
  }

  useFrame((_, delta) => {
    let dx = walkInput.current.x;
    let dz = walkInput.current.z;
    if (keys.has("w") || keys.has("arrowup")) dz -= 1;
    if (keys.has("s") || keys.has("arrowdown")) dz += 1;
    if (keys.has("a") || keys.has("arrowleft")) dx -= 1;
    if (keys.has("d") || keys.has("arrowright")) dx += 1;

    const player = localPlayer.current;
    const steering = dx !== 0 || dz !== 0;
    const dt = Math.min(delta, 0.075);
    if (steering || paused) {
      // A held key may predate the Locate click and have no new keydown.
      if (autoWalk.current && "playerId" in autoWalk.current) cancelTransition();
      autoWalk.current = null;
    }
    const trip = autoWalk.current;
    const crossing = driveTransition(steering || paused);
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
          advance(trip.route, dt);
        }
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
        advance(trip.route, dt);
      }
    } else if (paused || player.seatId) {
      velocity.set(0, 0);
      if (!paused && steering) stand();
    } else {
      const speed = MOVE_SPEED / Math.max(1, Math.hypot(dx, dz));
      const response = steering ? 18 : 32;
      velocity.x = THREE.MathUtils.damp(velocity.x, dx * speed, response, dt);
      velocity.y = THREE.MathUtils.damp(velocity.y, dz * speed, response, dt);
      if (!steering && velocity.lengthSq() < 0.001) velocity.set(0, 0);
    }

    if (velocity.lengthSq() > 0) {
      const next = walk(player.position, velocity.x * dt, velocity.y * dt, floor);
      const angle = steering ? Math.atan2(dx, dz) : player.rotationY;
      if (next[0] !== player.position[0] || next[2] !== player.position[2] || angle !== player.rotationY) {
        moveLocalPlayer(next, angle);
        wasWalking.current = true;
      }
    } else if (!trip && !crossing && wasWalking.current) {
      if (!player.seatId) moveLocalPlayer(player.position, player.rotationY, null);
      wasWalking.current = false;
    }

    // Orbit around the guest at seats facing the back wall. Interpolate the
    // angle itself so the camera stays outside the bear throughout the arc.
    const [px, py, pz] = player.position;
    const { order } = player;
    const counter = order && order.phase !== "queued" && order.source === nearestInteractable?.slug &&
      !paused && !dx && !dz ? nearestInteractable : null;
    // Look past the guest's shoulder at the spout or the swinging door.
    const section = counter && order?.direct
      ? (consumables.get(order.item)?.kind === "drink" ? "machine" : "cupboard")
      : null;
    const station = section && targets.find((target) =>
      target.kind === "station" && target.section === section && target.nearby,
    );
    // The first frame belongs entirely to this room, including its pitch,
    // zoom and any restored seat. Only smooth subsequent movement.
    const ease = firstFrame.current ? 1 : 1 - Math.exp(-delta * 6);
    firstFrame.current = false;
    const stationAngle = station ? (section === "machine" ? 0.68 : -0.82) : 0;
    const yaw = THREE.MathUtils.lerp(viewAngle.current, seat?.viewAngle ?? stationAngle, ease);
    viewAngle.current = yaw;
    const aspect = size.width / size.height;
    const depth = THREE.MathUtils.clamp(1.78 / aspect, 0.94, 1.2);
    // Widen the walking shot on landscape screens. Keep close-ups and the
    // phone framing independent of the size of the room.
    const wide = activeRoom.slug === "tavern" && aspect > 1 && !seat && !player.heldItem && !order;
    const baseDistance = 14.65 * depth;
    let zoom = seat || (counter && order?.phase === "preparing") ? 0.64 : player.heldItem ? 0.8 : order ? 0.9 : wide ? 1.14 : 1;
    let focusX = px;
    let focusZ = pz;
    if (counter) {
      // Frame the actual pickup spot, even from a stool or the far end of
      // the counter. Project the span along the camera's horizontal axis,
      // allowing one meter on either side for the bear and the tipping pot.
      const toX = (station?.position[0] ?? counter.position[0] + (counter.pickup?.x ?? 0)) - px;
      const toZ = (station?.position[2] ?? counter.position[2] + (counter.pickup?.z ?? 0)) - pz;
      focusX += toX / 2;
      focusZ += toZ / 2;
      const halfWidth = Math.abs(toX * Math.cos(yaw) - toZ * Math.sin(yaw)) / 2 + 1;
      const fitDistance = halfWidth * camera.projectionMatrix.elements[0];
      // On short screens leave room for a raised kettle below the room
      // switcher and for the guest's feet above the touch controls.
      const fitHeight = Math.min(1.1, 350 / size.height);
      zoom = Math.max(zoom, fitDistance / baseDistance, fitHeight);
    }
    const centerX = (floor.bounds.minX + floor.bounds.maxX) / 2;
    // In a wide room follow the guest along the central aisles. Ease
    // inward only within 6.8 m of a side wall, including asymmetric rooms.
    const margin = Math.min(6.8, centerX - floor.bounds.minX);
    const axis = THREE.MathUtils.clamp(px, floor.bounds.minX + margin, floor.bounds.maxX - margin);
    const offset = counter ? 0 : THREE.MathUtils.clamp((px - axis) * 0.35, -aspect, aspect);
    const distance = baseDistance * zoom;
    // Pan toward the room center to make space for the side panel without
    // moving the camera outside the wall. On phones, look above the sheet.
    const sheet = activeInteractableSlug && size.width < 640;
    const panelWidth = Math.min(384, size.width / 2);
    const pan = activeInteractableSlug && !sheet
      ? (panelOnLeft ? -1 : 1) * distance * 0.26 * panelWidth / size.height
      : -offset * zoom;
    const height = 8.4 * depth * zoom + (1 - zoom) * 1.45 + (seat ? 0.28 : 0);
    let targetPitch = wide ? -0.416 : -0.395;
    if (sheet) {
      targetPitch = -0.56;
    } else if (counter) {
      targetPitch = size.height <= 500 ? -0.44 : -0.46;
    } else if (size.width < 640 || size.height < 500) {
      // Project the feet just above the stacked touch controls and chat.
      // A fixed pitch lets the action row cover the mug on short phones.
      const clearance = size.width < 640 ? 200 : 94;
      const bottom = Math.max(0.58, 1 - clearance / size.height);
      const angle = Math.atan((2 * bottom - 1) / camera.projectionMatrix.elements[5]);
      targetPitch = Math.min(targetPitch, angle - Math.atan2(height, distance));
    }
    pitch.current = THREE.MathUtils.lerp(pitch.current, targetPitch, ease);
    camTarget.set(
      focusX + pan * Math.cos(yaw),
      py + height,
      focusZ - pan * Math.sin(yaw),
    );
    // Dampen the pivot and orbit radius separately from the yaw.
    pivot.lerp(camTarget, ease);
    radius.current = THREE.MathUtils.lerp(radius.current, distance, ease);
    camera.position.set(
      pivot.x + radius.current * Math.sin(yaw),
      pivot.y,
      pivot.z + radius.current * Math.cos(yaw),
    );
    camera.rotation.set(pitch.current, yaw, 0, "YXZ");
  }, -1);

  return null;
}
