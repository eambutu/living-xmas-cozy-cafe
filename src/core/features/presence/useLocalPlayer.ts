"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ClientMessage, Gait, PlayerState, ProfilePatch, Vec3 } from "../../../../party/protocol";
import { guestName, headLook, LOOK_INTERVAL_MS } from "../../../../party/protocol";
import type { Consumable, InteractableDefinition, Seat } from "@/sdk/types";
import { canStand, restorePosition, type Floor } from "../../floor";
import { saveReloadSnapshot, type ReloadSnapshot } from "./reloadSnapshot";
import { defaultAvatar, resolveAvatar } from "../../avatars/catalog";
import { initialAvatar, saveAvatar } from "../../avatars/preference";
import { readVisitorIdentity } from "./guestProfile";

const SWEATERS = ["#b84137", "#3e6955", "#486785", "#dc9042", "#97435a", "#387779"];
const HATS = ["#b33732", "#365f4d", "#d78d37", "#576786", "#a63946"];
type Pose = Pick<PlayerState, "position" | "rotationY">;
export const TASTE_MS = 1250;

export function useLocalPlayer(
  spawn: Vec3,
  floor: Floor,
  send: (msg: ClientMessage) => void,
) {
  const [player, setPlayer] = useState<PlayerState>(() => ({
    id: "local-guest",
    name: "",
    avatarId: defaultAvatar,
    preferredActivity: "laptop",
    color: SWEATERS[0],
    hatColor: HATS[0],
    position: spawn,
    gait: "walk",
    rotationY: 0,
    heldItem: null,
    role: null,
    joinedAt: 0,
  }));
  // Frame input and socket callbacks can run between React commits.
  const current = useRef(player);
  const finishedItem = useRef<string | null>(null);
  // The kill switch can remove a prop after the socket has opened. Keep the
  // socket callbacks stable while they consult the latest collision layout.
  const currentFloor = useRef(floor);
  const lastStanding = useRef(spawn);
  const joiningAt = useRef<Pose | null>(null);
  const approach = useRef<{ slug: string; position: Vec3 } | null>(null);
  const lastMoveSent = useRef(0);
  const lastLookSent = useRef(0);
  const lastSentSprinting = useRef<boolean | undefined>(undefined);
  const sprintFlushTimer = useRef<number | null>(null);
  const clearSprintFlush = useCallback(() => {
    if (sprintFlushTimer.current !== null) {
      window.clearTimeout(sprintFlushTimer.current);
      sprintFlushTimer.current = null;
    }
  }, []);
  const patchLocal = useCallback((patch: Partial<PlayerState>) => {
    if (patch.heldItem) finishedItem.current = null;
    current.current = { ...current.current, ...patch };
    setPlayer(current.current);
  }, []);

  useEffect(() => {
    patchLocal({
      avatarId: initialAvatar(),
      color: SWEATERS[Math.floor(Math.random() * SWEATERS.length)],
      hatColor: HATS[Math.floor(Math.random() * HATS.length)],
      joinedAt: Date.now(),
    });
    return clearSprintFlush;
  }, [patchLocal, clearSprintFlush]);

  const resetRoom = useCallback((destination: Vec3, arrival: Pose | null, saved?: { snapshot: ReloadSnapshot; floor: Floor }) => {
    const snapshot = saved?.snapshot;
    joiningAt.current = arrival;
    lastStanding.current = saved ? restorePosition(saved.snapshot.position, saved.floor, destination) : arrival?.position ?? destination;
    lastMoveSent.current = 0;
    lastLookSent.current = 0;
    lastSentSprinting.current = undefined;
    clearSprintFlush();
    approach.current = null;
    const seat = snapshot?.seatId && saved?.floor.seats.find(({ id }) => id === snapshot.seatId);
    const heldItem = snapshot ? (snapshot.portionsLeft === 0 ? null : snapshot.heldItem) : undefined;
    patchLocal({
      id: "local-guest",
      snowball: undefined,
      snowballMeltsAt: undefined,
      wispsAt: undefined,
      walking: false,
      gait: "walk",
      coasting: undefined,
      sprinting: undefined,
      walkEpoch: (current.current.walkEpoch ?? 0) + 1,
      position: seat ? [seat.x, 0, seat.z] : lastStanding.current,
      rotationY: seat ? seat.rotationY : snapshot?.rotationY ?? arrival?.rotationY ?? 0,
      seatId: seat ? seat.id : null,
      activity: seat && !heldItem ? snapshot?.activity ?? null : null,
      headYaw: 0,
      headPitch: 0,
      role: snapshot?.role ?? null,
      order: null,
    });
    if (snapshot) {
      const { name, color, hatColor, portionsLeft } = snapshot;
      patchLocal({
        name, color, hatColor,
        avatarId: snapshot.avatarId ?? current.current.avatarId,
        outfit: snapshot.outfit ?? current.current.outfit,
        heldItem: heldItem ?? null,
        portionsLeft: portionsLeft || undefined,
      });
    }
  }, [patchLocal, clearSprintFlush]);

  const reload = useCallback((roomSlug: string, wispAgeMs: number, snowballRemainingMs?: number) => {
    const { name, avatarId, outfit, color, hatColor, rotationY, seatId, activity, heldItem, portionsLeft, role } = current.current;
    // Reclaim the cushion on join, with the approach as a safe fallback if
    // it disappeared or somebody else took it during the reload.
    saveReloadSnapshot({
      roomSlug, name, avatarId, outfit, color, hatColor, rotationY, seatId, activity, heldItem, portionsLeft, role,
      position: lastStanding.current, wispAgeMs,
      ...(snowballRemainingMs ? { snowballRemainingMs } : {}),
    });
    window.location.reload();
  }, []);

  const setGait = useCallback((gait: Gait) => {
    if ((gait !== "walk" && gait !== "skate") || gait === current.current.gait) return;
    patchLocal({ gait, coasting: undefined });
    send({ type: "set_gait", gait });
  }, [patchLocal, send]);

  const move = useCallback((position: Vec3, rotationY: number, seatId: string | null | undefined, walking = false, coasting?: boolean, sprinting?: boolean) => {
    if (!seatId) lastStanding.current = position;
    const epoch = current.current.walkEpoch ?? 0;
    const nextSprinting = walking && sprinting ? true : undefined;
    patchLocal({ position, rotationY, seatId, activity: null, walking, coasting, sprinting: nextSprinting, walkEpoch: walking ? epoch : epoch + 1 });
    const now = performance.now();
    // Never throttle a seat claim, release or the final step of a walk.
    if (seatId !== undefined || now - lastMoveSent.current >= 50) {
      clearSprintFlush();
      send({ type: "move", position, rotationY, seatId, walking, coasting, sprinting: nextSprinting });
      lastMoveSent.current = now;
      lastSentSprinting.current = nextSprinting;
    } else if (nextSprinting !== lastSentSprinting.current && sprintFlushTimer.current === null) {
      sprintFlushTimer.current = window.setTimeout(() => {
        sprintFlushTimer.current = null;
        const p = current.current;
        if (p.sprinting === lastSentSprinting.current) return;
        send({
          type: "move",
          position: p.position,
          rotationY: p.rotationY,
          walking: p.walking,
          coasting: p.coasting,
          sprinting: p.sprinting,
        });
        lastMoveSent.current = performance.now();
        lastSentSprinting.current = p.sprinting;
      }, Math.max(0, 50 - (now - lastMoveSent.current)));
    }
  }, [patchLocal, send, clearSprintFlush]);

  // Controller travel and its unthrottled final step share one continuous path.
  const walk = useCallback((position: Vec3, rotationY: number, seatId?: null, coasting?: boolean, sprinting?: boolean) => {
    move(position, rotationY, seatId, true, coasting, sprinting);
  }, [move]);

  // Poll from the render loop so the final pose (including a return to
  // neutral) is sent even when the pointer stops inside the throttle window.
  const lookAround = useCallback((yaw: number, pitch: number) => {
    const now = performance.now();
    if (now - lastLookSent.current < LOOK_INTERVAL_MS) return;
    const look = headLook(yaw, pitch);
    const { headYaw = 0, headPitch = 0 } = current.current;
    if (look.headYaw === headYaw && look.headPitch === headPitch) return;
    patchLocal(look);
    send({ type: "look", ...look });
    lastLookSent.current = now;
  }, [patchLocal, send]);

  const sit = useCallback((seat: Seat) => {
    if (!current.current.seatId) move([seat.x, 0, seat.z], seat.rotationY, seat.id);
  }, [move]);

  const standingPosition = useCallback(() => {
    if (!current.current.seatId) return current.current.position;
    return canStand(lastStanding.current, currentFloor.current) ? lastStanding.current : spawn;
  }, [spawn]);

  const stand = useCallback(() => {
    const seated = current.current;
    if (!seated.seatId) return;
    const exit = standingPosition();
    move(exit, Math.atan2(exit[0] - seated.position[0], exit[2] - seated.position[2]), null);
  }, [move, standingPosition]);

  useEffect(() => {
    currentFloor.current = floor;
    const { seatId, position, rotationY } = current.current;
    if (seatId) {
      if (!floor.seats.some((seat) => seat.id === seatId)) stand();
    } else if (!canStand(position, floor)) {
      // A refreshed module list can bring furniture back around a guest.
      move(restorePosition(position, floor, spawn), rotationY, null);
    }
  }, [floor, move, spawn, stand]);

  const setWorking = useCallback((item: InteractableDefinition, working: boolean) => {
    const { workstation, slug, position } = item;
    if (!workstation) return;
    if (working) {
      const spot: Vec3 = [position[0] + workstation.x, 0, position[2] + workstation.z];
      if (!canStand(spot, floor)) return;
      approach.current = { slug, position: lastStanding.current };
      move(spot, workstation.rotationY, null);
    } else if (approach.current?.slug === slug) {
      const exit = approach.current.position;
      approach.current = null;
      if (canStand(exit, floor)) move(exit, 0, null);
    }
  }, [floor, move]);

  const updateProfile = useCallback((patch: ProfilePatch) => {
    const next = { ...patch };
    if (next.avatarId !== undefined) {
      const avatarId = resolveAvatar(next.avatarId);
      next.avatarId = avatarId;
      saveAvatar(avatarId);
    }
    if (next.name !== undefined) next.name = guestName(next.name) || current.current.name;
    if (next.heldItem !== undefined) next.portionsLeft = patch.portionsLeft;
    patchLocal(next.heldItem ? { ...next, activity: null } : next);
    send({ type: "update_profile", ...next });
  }, [patchLocal, send]);

  const [tasting, setTasting] = useState(false);
  const tasteTimer = useRef<number | null>(null);
  useEffect(() => {
    setTasting(false);
    return () => {
      if (tasteTimer.current !== null) window.clearTimeout(tasteTimer.current);
      tasteTimer.current = null;
    };
  }, [player.heldItem]);

  const taste = useCallback((item: Consumable) => {
    const player = current.current;
    if (player.heldItem !== item.name || tasteTimer.current !== null) return;
    const portionsLeft = (player.portionsLeft ?? item.portions) - 1;
    if (portionsLeft < 0) return;
    // Turn out from the counter to enjoy a sip. Seated guests keep facing
    // their table, and walking input takes precedence on the next frame.
    if (!player.seatId && Math.cos(player.rotationY) < 0.3) {
      move(player.position, -0.32, null);
    }
    setTasting(true);
    // A falling portion count is the gesture cue for everyone in the room.
    // Keep the last portion in the paw until the animation has played.
    updateProfile({ portionsLeft });
    tasteTimer.current = window.setTimeout(() => {
      if (!portionsLeft && current.current.heldItem === item.name) {
        finishedItem.current = item.name;
        updateProfile({ heldItem: null });
      }
      tasteTimer.current = null;
      setTasting(false);
    }, TASTE_MS);
  }, [move, updateProfile]);

  useEffect(() => {
    let timer: number | undefined;
    function setAway(away: boolean) {
      if (!!current.current.away === away) return;
      patchLocal({ away });
      send({ type: "away", away });
    }
    function visibility() {
      if (document.hidden || document.visibilityState === "hidden") {
        timer ??= window.setTimeout(() => {
          if (document.hidden || document.visibilityState === "hidden") setAway(true);
        }, 20_000);
      } else {
        window.clearTimeout(timer);
        timer = undefined;
        setAway(false);
      }
    }
    visibility();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", visibility);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", visibility);
    };
  }, [patchLocal, send]);

  const join = useCallback((
    wispAgeMs: number,
    carriedSnowball?: { snowball: "held" | "aiming"; remainingMs: number },
  ) => {
    const { name, avatarId, outfit, color, hatColor, position, rotationY, seatId, activity, role, heldItem, portionsLeft, order } = current.current;
    // Send the remaining portions with the item. A later drop from a full
    // cup would appear to other guests as an extra sip on arrival.
    // The socket may open partway through the first stride. Introduce
    // the guest at the door, then catch up to their actual position.
    const mat = joiningAt.current;
    joiningAt.current = null;
    const stepping = mat && rotationY === mat.rotationY &&
      Math.hypot(position[0] - mat.position[0], position[2] - mat.position[2]) <= 1;
    const origin = stepping ? mat.position : lastStanding.current;
    const identity = readVisitorIdentity();
    send({
      type: "join", visitorId: identity?.visitorId ?? current.current.visitorId, visitorToken: identity?.visitorToken, wispAgeMs, gait: current.current.gait, away: current.current.away,
      nametagStatus: current.current.nametagStatus,
      preferredActivity: current.current.preferredActivity,
      ...(carriedSnowball
        ? { snowball: carriedSnowball.snowball, snowballRemainingMs: carriedSnowball.remainingMs }
        : {}),
      name, avatarId, outfit, color, hatColor, position: origin, rotationY, heldItem, portionsLeft, role,
    });
    if (seatId || origin !== position) {
      send({
        type: "move", position, rotationY, seatId, walking: !!stepping && !seatId,
        ...(seatId && activity && !heldItem ? { activity } : {}),
      });
    }
    const { headYaw = 0, headPitch = 0 } = current.current;
    if (headYaw || headPitch) send({ type: "look", headYaw, headPitch });
    if (order) send({ type: "update_profile", order });
  }, [send]);

  return { player, current, finishedItem, patchLocal, resetRoom, reload, move: walk, setGait, lookAround, sit, stand, standingPosition, setWorking, taste, tasting, updateProfile, join };
}
