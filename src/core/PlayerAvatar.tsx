"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { Consumable, PlayerState, Seat, SpatialChatEntry } from "@/sdk/types";
import { ActivityPose } from "./avatars/activityPose";
import { CourtPose } from "./avatars/courtPose";
import { CharacterModel, PlainCup, type Motion } from "./avatars/CharacterModels";
import { EMOTE_EVENT, EMOTE_NAMESPACE, isEmote, type EmoteId } from "../../party/protocol";
import { EmoteBurst } from "./avatars/EmoteBurst";
import { IdeaWisp } from "./avatars/IdeaWisp";
import { StinkyWisps } from "./avatars/StinkyWisps";
import { usePresence } from "./features/presence/PresenceProvider";
import { SnowballToss } from "./avatars/SnowballToss";
import { useActivities } from "./features/activities/ActivitiesProvider";
import { useMovement } from "./features/movement/MovementProvider";
import { EmoteMotion } from "./avatars/emotes";
import { GUEST_SOUND_RADIUS } from "./features/notifications/soundEffects";
import { useWorldContext } from "./WorldProvider";
import { resolveAvatar } from "./avatars/catalog";
import { ChatBubble } from "./features/chat/ChatReactions";
import { useChat } from "./features/chat/ChatProvider";
import { resolveBlockKey } from "./features/moderation/blockList";
import { MicIcon } from "./features/voice/MicIcon";
import { TapButton } from "./TapButton";
import { SceneLabels } from "./SceneLabels";
import { canStand, doorwayApproach, MAX_FRAME, SPRINT_SPEED } from "./floor";
import { propPresses } from "./features/presence/useLookAround";
import { canSkateTrick, isSkating } from "./stride";
import { discoBeat, onDanceFloor } from "@/sdk/vinyl/disco";
import { useDiscoSong } from "@/sdk/vinyl/player";
import { BEACH_HOP_MS, beachHopHeight, beachMoveStart, inBeachServiceZone, onBeachCourt } from "@/sdk/beachCourt";

const NAMEPLATE_HEIGHT = 2.68;
export const SEAT_OFFSET = 0.26;
export const SEATED_NAMEPLATE_HEIGHT = NAMEPLATE_HEIGHT - SEAT_OFFSET;

const nametagCues = {
  typing_idea: { label: "Typing an idea", prop: "phone" },
  viewing_factory: { label: "Viewing the Factory", prop: "book" },
  typing_chat: { label: "Typing in chat…", prop: undefined },
} as const;

function VoiceBadge({ muted, speaking }: { muted: boolean; speaking?: boolean }) {
  const label = muted ? "Voice muted" : speaking ? "Speaking" : "On voice";
  const colors = muted ? "bg-[#e5d8c4] text-[#683921]"
    : speaking ? "bg-[#79ffe5] text-[#193e34]" : "bg-[#36624d] text-[#fff4d9]";
  return (
    <span role="img" aria-label={label} title={label} className={`flex shrink-0 items-center gap-0.5 rounded-full py-0.5 pr-2 pl-1 text-[11px] ${colors}`}>
      {speaking || muted ? <MicIcon muted={muted} /> : (
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
          <path d="M3 16v-4a9 9 0 0 1 18 0v4" />
          <rect x="3" y="13" width="5" height="8" rx="2" />
          <rect x="16" y="13" width="5" height="8" rx="2" />
        </svg>
      )}
      {muted ? "Muted" : "Voice"}
    </span>
  );
}

interface PlayerAvatarProps {
  player: PlayerState;
  isSelf: boolean;
  bubble?: SpatialChatEntry;
  seat?: Seat;
  item?: Consumable;
  lighterSpark?: number;
}

export function PlayerAvatar({ player, isSelf, bubble, seat, item, lighterSpark }: PlayerAvatarProps) {
  const { firstPerson, localCourt } = useMovement();
  const hidden = isSelf && firstPerson;
  const root = useRef<THREE.Group>(null);
  const figure = useRef<THREE.Group>(null);
  const height = useRef(0);
  const { snowballs, snowballTarget } = useActivities();
  const { reactToChat } = useChat();
  const blockKey = !isSelf && bubble && resolveBlockKey(player);
  const incoming = snowballs.find((ball) => ball.targetId === player.id);
  const start = useRef(player.position);
  const walkEpoch = useRef(player.walkEpoch);
  const facing = useRef(player.rotationY);
  const [target] = useState(() => new THREE.Vector3(...player.position));
  const [burst, setBurst] = useState<EmoteId | null>(null);
  const song = useDiscoSong();
  const [motion] = useState<Motion>(() => ({
    phase: 0, typing: 0, walk: 0, sprint: 0, skate: 0, push: 0, bank: 0, sit: seat ? 1 : 0, scootZ: 0, headYaw: 0, headPitch: 0, emote: new EmoteMotion(),
  }));
  const {
    subscribeNamespaceEvent, stopEmoteSound, activeRoom, slides, directory, localPlayer, selfPlayer, selfId, roomSlug, floor,
    activeInteractableSlug, activePortalPrompt, setSelectedGuestId, serverNow, voice, disabledSlugs, blockGuest, heldConsumable,
  } = useWorldContext();
  const serving = useMemo<Consumable | undefined>(() => {
    // Closed counters still honor sips. Use only their metadata, never the disabled model.
    if (item || !isSelf || heldConsumable?.kind !== "drink" || heldConsumable.name !== player.heldItem) return item;
    return { name: heldConsumable.name, kind: "drink", portions: heldConsumable.portions, Component: PlainCup };
  }, [item, isSelf, heldConsumable, player.heldItem]);
  const canvas = useThree((state) => state.gl.domElement);
  const { hideWisps, presentRef } = usePresence();
  const hovered = useRef(false);
  const Lighter = activeRoom.candleKit?.Lighter;
  const guest = directory.guests.find((g) => g.roomSlug === roomSlug && g.playerId === player.id);
  const guestId = guest?.id ?? player.id;
  const canInspect = !isSelf && !activeInteractableSlug && !activePortalPrompt;
  const meters = Math.hypot(selfPlayer.position[0] - player.position[0], selfPlayer.position[2] - player.position[2]);
  const near = meters <= 3.3;
  const outOfEarshot = meters >= GUEST_SOUND_RADIUS;
  const canTap = canInspect && player.away && guest?.away && near;
  const tappedAt = guest?.tappedAt ?? -Infinity;

  useEffect(() => () => {
    if (hovered.current && document.body.style.cursor === "pointer") document.body.style.cursor = "";
  }, []);
  const cue = !player.away && player.nametagStatus ? nametagCues[player.nametagStatus] : undefined;
  const status = player.away ? "Away from tab" : cue?.label;
  const statusBadge = status && (
    <span className="rounded-full bg-[#f5dfad] px-2 py-0.5 text-[11px] text-[#683921]">{status}</span>
  );
  const [ideaWisp, setIdeaWisp] = useState(0);
  useEffect(() => subscribeNamespaceEvent("idea-intake", "wisp", (payload, { senderId }) => {
    if (senderId !== player.id || payload !== null || disabledSlugs.has("idea-intake")) return;
    setIdeaWisp(current => current + 1);
  }), [subscribeNamespaceEvent, player.id, disabledSlugs]);
  // Keep the current seat, serving and selected activity intact under this temporary pose.
  const prop = ideaWisp ? "phone" : cue?.prop;
  const activity = player.heldItem || lighterSpark !== undefined ? null : player.activity;
  const slide = seat ? slides[seat.id] : undefined;
  const spot = seat && activeRoom.servingSpots?.[seat.id];
  const activityPose = useMemo(() => {
    if (prop) return new ActivityPose(prop);
    if (activity && seat) return new ActivityPose(activity, seat, seat.height - SEAT_OFFSET, spot, slide);
  }, [prop, activity, seat, spot, slide]);
  useEffect(() => subscribeNamespaceEvent(EMOTE_NAMESPACE, EMOTE_EVENT, (payload, { senderId, position }) => {
    if (senderId !== player.id || !isEmote(payload)) return;
    motion.emoteOrigin = position;
    motion.emote.play(payload, performance.now());
    setBurst(payload);
  }), [subscribeNamespaceEvent, player.id, motion]);
  useEffect(() => {
    if (roomSlug !== "skating-rink") return;
    return subscribeNamespaceEvent(roomSlug, "trick", (payload, { senderId, timestamp }) => {
      if (senderId !== player.id) return;
      const skater = isSelf ? localPlayer.current : presentRef.current.get(senderId);
      if (!skater || !canSkateTrick(skater, floor)) return;
      const age = isSelf ? 0 : serverNow() - timestamp;
      if (!motion.emote.playTrick(payload, performance.now(), age)) return;
      stopEmoteSound(senderId);
      setBurst("spin");
    });
  }, [roomSlug, subscribeNamespaceEvent, player.id, isSelf, localPlayer, presentRef, floor, serverNow, motion, stopEmoteSound]);
  useEffect(() => () => stopEmoteSound(player.id), [player.id, stopEmoteSound]);
  useEffect(() => {
    if (burst && outOfEarshot) stopEmoteSound(player.id);
  }, [burst, outOfEarshot, player.id, stopEmoteSound]);

  const puffs = useRef<THREE.Group>(null);
  const jumpedAt = useRef(-Infinity);
  const court = useMemo(() => localCourt && (isSelf ? localCourt : new CourtPose()), [isSelf, localCourt]);
  useEffect(() => {
    if (!court) return;
    const stopHit = subscribeNamespaceEvent("beach", "bump", (payload, { senderId }) => {
      if (senderId === player.id) court.play(payload, serverNow(), jumpedAt.current);
    });
    const stopBlock = subscribeNamespaceEvent("beach", "block", (payload, { senderId }) => {
      if (senderId !== player.id || !payload || typeof payload !== "object" || !("at" in payload)) return;
      court.brace(payload.at, serverNow());
    });
    const stopWindup = subscribeNamespaceEvent("beach", "spikeWindup", (payload, { senderId }) => {
      if (senderId !== player.id || !payload || typeof payload !== "object" || !("at" in payload)) return;
      court.windupSpike(payload.at, serverNow(), jumpedAt.current);
    });
    const stopServeToss = subscribeNamespaceEvent("beach", "serveToss", (payload, { senderId }) => {
      if (senderId !== player.id || !payload || typeof payload !== "object" || !("at" in payload)) return;
      court.tossServe(payload.at, serverNow());
    });
    const stopJump = subscribeNamespaceEvent("beach", "jump", (payload, { senderId }) => {
      if (senderId !== player.id) return;
      const now = serverNow();
      const start = beachMoveStart(payload, now);
      if (start !== null && now - start < BEACH_HOP_MS && start - jumpedAt.current >= BEACH_HOP_MS) {
        jumpedAt.current = start;
      }
    });
    return () => {
      stopJump();
      stopHit();
      stopBlock();
      stopWindup();
      stopServeToss();
      motion.court = undefined;
    };
  }, [court, player.id, serverNow, subscribeNamespaceEvent, motion]);
  const puffTimes = useMemo(() => [-Infinity, -Infinity, -Infinity], []);

  useFrame(({ clock, camera }, delta) => {
    if (!root.current || !figure.current || !puffs.current) return;
    // Local +Z follows the seat yaw without moving the network or walk target.
    motion.scootZ = THREE.MathUtils.damp(motion.scootZ, activityPose?.scootZ ?? 0, 11, Math.min(delta, 0.08));
    figure.current.position.z = motion.scootZ;
    activityPose?.update(clock.elapsedTime, motion.scootZ);
    const actor = root.current;
    // The final step and a wave can arrive between frames. Ignore the
    // destination already known when the wave arrived, even if React
    // commits that position one frame later.
    // The controller advances before this frame, but React commits its props later.
    const poseSource = isSelf ? localPlayer.current : player;
    const moved = target.x !== poseSource.position[0] || target.z !== poseSource.position[2];
    target.fromArray(poseSource.position);
    const origin = motion.emoteOrigin;
    const atOrigin = origin && target.x === origin[0] && target.z === origin[2];
    const interrupted = moved && !seat && !atOrigin;
    if (interrupted && motion.emote.active) stopEmoteSound(player.id);
    const transitioning = seat || motion.sit > 0.01;
    const gap = actor.position.distanceTo(target);
    // Keep the legacy cutoff when either peer lacks continuity metadata.
    let changedStation = gap > 2;
    if (!transitioning && poseSource.walkEpoch !== undefined && poseSource.walking !== undefined) {
      changedStation = !poseSource.walking || walkEpoch.current !== poseSource.walkEpoch ||
        gap > SPRINT_SPEED * 2 * MAX_FRAME;
      if (!isSelf && moved && !changedStation) {
        // Like a doorway approach, a remote lerp must fit the entire straight
        // segment without sliding around a corner or clamping its destination.
        const from = actor.position.toArray();
        changedStation = !canStand(from, floor) || !canStand(player.position, floor) ||
          !doorwayApproach(from, {
            id: player.id, label: player.name, position: player.position, targetRoomSlug: roomSlug,
          }, floor);
      }
    }
    walkEpoch.current = poseSource.walkEpoch;
    const follow = changedStation || (isSelf && !transitioning) ? 1 : 1 - Math.exp(-delta * 11);
    const distance = gap * follow;
    actor.position.lerp(target, follow);
    const dancing = song && !prop && !transitioning && !moved && motion.walk < 0.15 && onDanceFloor(actor.position);
    // A remote step onto the ice can reach presence a frame before the avatar props.
    const trickEligible = roomSlug === "skating-rink" && !transitioning &&
      canSkateTrick(isSelf ? poseSource : presentRef.current.get(player.id) ?? player, floor);
    motion.emote.update(performance.now(), interrupted, dancing ? discoBeat(song, serverNow()) : undefined, trickEligible);
    if (burst && !motion.emote.active) setBurst(null);
    const angle = poseSource.rotationY - actor.rotation.y;
    const turn = Math.atan2(Math.sin(angle), Math.cos(angle));
    actor.rotation.y += turn * (1 - Math.exp(-delta * 16));
    if (seat) height.current = seat.height;
    const pose = THREE.MathUtils.damp(motion.sit, seat ? 1 : 0, 10, delta);
    figure.current.position.y = pose * (height.current - SEAT_OFFSET) + Math.sin(pose * Math.PI) * 0.18;
    figure.current.position.y += motion.emote.pose.hop * (1 - pose);
    if (poseSource.gait === "skate") figure.current.position.y += 0.1 * (1 - pose);
    if (court) {
      const onCourt = onBeachCourt(poseSource) || inBeachServiceZone(poseSource);
      const time = serverNow();
      if (onCourt) {
        const hop = beachHopHeight(time - jumpedAt.current);
        figure.current.position.y += hop;
        // The controller sets the base eye position at priority -1 each frame.
        if (hidden) camera.position.y += hop;
      }
      const playing = onCourt && !transitioning && !prop && (hidden || !poseSource.heldItem) && lighterSpark === undefined;
      court.update(time, playing, hidden);
      // Keep the same stride radius between hits without shortening unrelated emotes.
      motion.court = playing && (court.weight || !motion.emote.pose.weight) ? court : undefined;
    }
    // Keep boots and tabletop activities anchored to a seat. The torso
    // carries the swivel and stretch instead of turning through the chair.
    figure.current.rotation.y = seat ? 0 : motion.emote.pose.spin;
    if (motion.court) figure.current.rotation.y += motion.court.turn(actor.rotation.y + figure.current.rotation.y);
    const tapAge = (Date.now() - tappedAt) / 800;
    figure.current.rotation.z = tapAge >= 0 && tapAge < 1 ? 0.12 * Math.sin(tapAge * Math.PI * 5) * (1 - tapAge) : 0;
    // Drive both local and interpolated guests from actual floor travel.
    // A seat hop or a jump behind the bar must never count as a stride.
    const travel = seat || pose > 0.15 || changedStation ? 0 : distance;
    const speed = travel / Math.max(0.001, Math.min(delta, 0.075));
    const step = Math.floor(motion.phase / Math.PI);
    motion.sit = pose;
    const gazeDelta = Math.min(delta, 0.12);
    motion.headYaw = THREE.MathUtils.damp(motion.headYaw, prop ? 0 : THREE.MathUtils.degToRad(player.headYaw ?? 0), 8, gazeDelta);
    motion.headPitch = THREE.MathUtils.damp(motion.headPitch, prop ? 0 : THREE.MathUtils.degToRad(player.headPitch ?? 0), 8, gazeDelta);
    const skating = isSkating(poseSource.gait, actor.position, floor);
    const glide = skating ? THREE.MathUtils.smoothstep(speed, 0.05, 1.6) : 0;
    const sprinting = !!poseSource.sprinting && !seat && pose <= 0.15 && speed > 0.5;
    motion.phase += travel * Math.PI / (skating ? 2.2 : 0.96);
    motion.walk = THREE.MathUtils.damp(motion.walk, skating ? 0 : THREE.MathUtils.smoothstep(speed, 0.1, 3.5), 16, delta);
    motion.sprint = THREE.MathUtils.damp(motion.sprint ?? 0, sprinting ? 1 : 0, 14, delta);
    motion.skate = THREE.MathUtils.damp(motion.skate, glide, 16, delta);
    motion.push = THREE.MathUtils.damp(motion.push, poseSource.coasting ? 0 : glide, 16, delta);
    motion.bank = THREE.MathUtils.damp(motion.bank, THREE.MathUtils.clamp(turn, -1, 1) * (motion.walk + motion.skate), 12, delta);

    // Leave the snow in room space as the guest turns away from it.
    const landed = Math.floor(motion.phase / Math.PI);
    const now = clock.elapsedTime;
    if (landed !== step && motion.walk > 0.45 && speed > 1) {
      const slot = landed % puffTimes.length;
      // Boot lowers the left foot (-X) at odd crossings and the right (+X) at even ones.
      const heel = landed % 2 ? -1 : 1;
      puffTimes[slot] = now;
      puffs.current.children[slot].position
        .set(heel * 0.2, 0, -0.37).applyQuaternion(actor.quaternion).add(actor.position);
    }
    for (let i = 0; i < puffTimes.length; i++) {
      const puff = puffs.current.children[i] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
      const age = (now - puffTimes[i]) / 0.36;
      puff.visible = age < 1;
      if (!puff.visible) continue;
      const size = (0.04 + 0.09 * Math.sqrt(age)) * (1 + 0.35 * (motion.sprint ?? 0));
      puff.position.y = actor.position.y + 0.055 + 0.14 * age;
      puff.scale.set(size, size * 0.72, size);
      puff.material.opacity = 0.55 * (1 - age) ** 2;
    }
  }, -0.5);

  return (
    <group>
      {incoming && !player.snowballsOff && (
        <SnowballToss key={incoming.at} ball={incoming} target={root} />
      )}
      <group ref={puffs} name="heel-puffs" visible={!hidden}>
        {puffTimes.map((_, i) => (
          <mesh key={i} visible={false}>
            <icosahedronGeometry args={[1, 1]} />
            <meshBasicMaterial color="#fff6e6" transparent depthWrite={false} />
          </mesh>
        ))}
      </group>
      <group ref={root} name={isSelf ? "local-player" : player.id} visible={!hidden} position={start.current} rotation-y={facing.current}>
        {snowballTarget === player.id && (
          <mesh name="snowball-target" position-y={0.05} rotation-x={-Math.PI / 2} raycast={() => null}>
            <ringGeometry args={[0.53, 0.59, 32]} />
            <meshBasicMaterial color="#ffce70" toneMapped={false} />
          </mesh>
        )}
        <mesh position={[0, 0.028, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.456, 32]} />
          <meshBasicMaterial color="#321814" transparent opacity={0.28} depthWrite={false} />
        </mesh>
        <group
          ref={figure}
          name="pose"
          onPointerDown={(e) => {
            if (!isSelf) propPresses.add(e.nativeEvent);
          }}
          onPointerOver={(e) => {
            if (!canInspect || e.nativeEvent.target !== canvas) return;
            e.stopPropagation();
            hovered.current = true;
            document.body.style.cursor = "pointer";
          }}
          onPointerOut={() => {
            if (!hovered.current) return;
            hovered.current = false;
            if (document.body.style.cursor === "pointer") document.body.style.cursor = "";
          }}
          onClick={(e) => {
            if (!canInspect || e.nativeEvent.target !== canvas) return;
            e.stopPropagation();
            setSelectedGuestId(guestId);
          }}
        >
          {burst && <EmoteBurst key={burst} id={burst} motion={motion.emote} />}
          {!hideWisps && player.wispsAt !== undefined && <StinkyWisps startAt={player.wispsAt} />}
          {isSelf && <SceneLabels pose={figure} />}
          <CharacterModel
            firstPersonCourt={hidden && !!court}
            firstPersonLaptop={hidden && activityPose?.activity === "laptop"}
            firstPersonDrink={hidden && serving?.kind === "drink"}
            motion={motion}
            snowball={player.snowball}
            snowballMeltsAt={player.snowballMeltsAt}
            gait={player.gait}
            activity={activityPose}
            studying={player.away && !!seat && !activityPose}
            lighter={!prop && Lighter && lighterSpark !== undefined ? <Lighter spark={lighterSpark} /> : undefined}
            avatarId={player.avatarId}
            color={player.color}
            hatColor={player.hatColor}
            outfit={player.outfit}
            heldItem={prop ? null : player.heldItem}
            portionsLeft={player.portionsLeft}
            item={serving}
          />
          {!hidden && <Html position={[0, NAMEPLATE_HEIGHT, 0]} center zIndexRange={[8, 6]}
            wrapperClass="has-[[aria-expanded=true]]:z-[9]!" style={{ pointerEvents: "none" }}>
            {isSelf ? (
              <div data-avatar-id={resolveAvatar(player.avatarId)} className="relative flex items-center gap-1 rounded-full border border-[#ffdda2] bg-[#432619]/95 px-3 py-1 text-[13px] font-bold text-[#fff5df] shadow-lg whitespace-nowrap select-none">
                {bubble && <ChatBubble key={bubble.id} message={bubble} selfId={selfId} reactToChat={reactToChat} />}
                <span className="max-w-[28vw] truncate">{player.name}</span>
                {voice.enabled && voice.speaking && (
                  <span role="img" aria-label="Speaking" className="shrink-0 text-[#79ffe5]">
                    <MicIcon />
                  </span>
                )}
                {statusBadge}
                {player.role === "bartender" && <span className="text-amber-200"> · Barista</span>}
                {player.heldItem && <span className="max-w-[34vw] truncate"> · {player.heldItem}</span>}
              </div>
            ) : (
              <div data-avatar-id={resolveAvatar(player.avatarId)} className="relative flex items-center">
                {bubble && (
                  <ChatBubble key={bubble.id} message={bubble} selfId={selfId} reactToChat={reactToChat}
                    onBlock={blockKey ? () => blockGuest(blockKey, player.name) : undefined} />
                )}
                <button
                  type="button"
                  data-guest-nametag={guestId}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (canInspect) setSelectedGuestId(guestId);
                  }}
                  className="pointer-events-auto flex cursor-pointer items-center gap-1 rounded-full border border-[#ffdda2] bg-[#432619]/95 px-3 py-1 text-[13px] font-bold text-[#fff5df] shadow-lg whitespace-nowrap select-none transition hover:border-[#fff3c8] hover:bg-[#573322] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#fff4d9]"
                >
                  <span className="max-w-[28vw] truncate">{player.name}</span>
                  {player.voiceEnabled && (
                    <VoiceBadge muted={voice.isPeerMuted(player)} speaking={player.voiceSpeaking} />
                  )}
                  {guest?.followingYou && <span className="rounded-full bg-[#36624d] px-2 py-0.5 text-[11px] font-semibold text-[#fff4d9]">Following you</span>}
                  {statusBadge}
                  {player.role === "bartender" && <span className="text-amber-200"> · Barista</span>}
                  {player.heldItem && <span className="max-w-[34vw] truncate"> · {player.heldItem}</span>}
                </button>
                {canTap && (
                  <div className="absolute top-full left-1/2 mt-1 -translate-x-1/2">
                    <TapButton guest={guest} directory={directory} />
                  </div>
                )}
              </div>
            )}
          </Html>}
        </group>
      </group>
      {ideaWisp > 0 && (
        <IdeaWisp key={ideaWisp} actor={root} floor={floor} basement={roomSlug === "basement"} onDone={() => setIdeaWisp(0)} />
      )}
    </group>
  );
}
