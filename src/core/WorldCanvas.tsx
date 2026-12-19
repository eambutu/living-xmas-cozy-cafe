"use client";

import React from "react";
import { MathUtils, Vector3 } from "three";
import { Canvas, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { useWorldContext } from "./WorldProvider";
import { ModuleErrorBoundary } from "./ModuleErrorBoundary";
import { PlayerAvatar } from "./PlayerAvatar";
import { LocalPlayerController } from "./LocalPlayerController";
import type { PortalDefinition, Vec3 } from "@/sdk/types";
import { LabelStrength, useCafeStyle, useWorldLabel } from "@/content/rooms/tavern/style";

function LabeledObject({ position, radius, children }: {
  position: Vec3;
  radius: number;
  children: React.ReactNode;
}) {
  const { selfPlayer, activeInteractableSlug, activePortalPrompt } = useWorldContext();
  const [hovered, setHovered] = React.useState(false);
  const distance = Math.hypot(position[0] - selfPlayer.position[0], position[2] - selfPlayer.position[2]);
  const proximity = 1 - MathUtils.smoothstep(distance, radius * 0.55, radius);
  const paused = activeInteractableSlug || activePortalPrompt;
  return (
    <group
      position={position}
      onPointerOver={(event) => {
        if (event.pointerType !== "mouse") return;
        event.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={() => setHovered(false)}
    >
      <LabelStrength.Provider value={paused ? 0 : hovered ? 1 : proximity}>
        {children}
      </LabelStrength.Provider>
    </group>
  );
}

function PortalMarker({ portal }: { portal: PortalDefinition }) {
  const { rooms, switchRoom, setActivePortalPrompt, selfPlayer, activeInteractableSlug, activePortalPrompt } = useWorldContext();
  const paused = !!(activeInteractableSlug || activePortalPrompt);
  const label = useWorldLabel();
  const projected = React.useMemo(() => new Vector3(), []);
  const targetExists = rooms.some((r) => r.slug === portal.targetRoomSlug);
  // Slide the label up to the lintel as a guest approaches. An edge-clamped
  // door sign can otherwise sit right across the bear's face on a phone.
  const distance = Math.hypot(
    portal.position[0] - selfPlayer.position[0],
    portal.position[2] - selfPlayer.position[2],
  );
  const labelHeight = 3.68 - 2.1 * MathUtils.smoothstep(distance, 2.3, 3.8);

  const handleClick = () => {
    if (paused) return;
    if (targetExists) {
      switchRoom(portal.targetRoomSlug);
    } else {
      setActivePortalPrompt(portal);
    }
  };

  return (
    <group
      rotation={[0, portal.rotationY ?? 0, 0]}
      onClick={(e) => {
        e.stopPropagation();
        handleClick();
      }}
    >
      <mesh position={[0, 1.35, 0]} castShadow>
        <boxGeometry args={[2.04, 2.86, 0.22]} />
        <meshStandardMaterial color="#643622" />
      </mesh>
      <mesh position={[0, 1.29, 0.12]}>
        <boxGeometry args={[1.76, 2.58, 0.08]} />
        <meshStandardMaterial color="#466350" />
      </mesh>
      {[-1, 1].map((side) => (
        <group key={side} position={[side * 0.374, 0, 0.169]}>
          <mesh position={[0, 0.451, 0]}>
            <boxGeometry args={[0.63, 0.57, 0.045]} />
            <meshStandardMaterial color="#324d42" />
          </mesh>
          {[1.227, 2.036].map((y) => (
            <mesh key={y} position={[0, y, 0]}>
              <boxGeometry args={[0.669, 0.714, 0.026]} />
              <meshStandardMaterial color="#96b3be" emissive={targetExists ? "#b47533" : "#3c4562"} />
            </mesh>
          ))}
        </group>
      ))}
      <mesh position={[-0.73, 1.08, 0.24]}>
        <sphereGeometry args={[0.091, 12, 8]} />
        <meshStandardMaterial color="#e7b95e" />
      </mesh>
      <Html
        position={[0, labelHeight, 0.25]}
        center
        zIndexRange={[3, 2]}
        calculatePosition={(anchor, camera, size) => {
          const point = projected.setFromMatrixPosition(anchor.matrixWorld).project(camera);
          const x = ((point.x + 1) * size.width) / 2;
          const y = ((1 - point.y) * size.height) / 2;
          const belowHeader = 78;
          // Keep labels inside the frame while their door is still visible.
          const visible = Math.abs(point.x) <= 1.06;
          return [
            visible ? Math.max(76, Math.min(size.width - 76, x)) : x + Math.sign(point.x) * 76,
            size.height <= 500 && y > -24 ? Math.max(y, belowHeader) : y,
          ];
        }}
      >
        <button
          type="button"
          hidden={paused}
          onClick={handleClick}
          title={targetExists ? portal.label : "Open PR prompt for " + portal.label}
          {...label}
        >
          {portal.label} <span aria-hidden="true">↗</span>
        </button>
      </Html>
    </group>
  );
}

function SceneContent() {
  const {
    activeRoom,
    roomInteractables,
    players,
    selfId,
    latestBubbleByPlayer,
    floor,
    nearestSeat,
    toggleSeat,
    consumables,
    nearestInteractable,
    activeInteractableSlug,
    setActiveInteractableSlug,
  } = useWorldContext();

  const style = useCafeStyle();
  const evening = activeRoom.slug === "tavern" && style === "evening";
  const morning = activeRoom.slug === "tavern" && style === "morning";
  const holiday = activeRoom.slug === "tavern" && style === "holiday";
  const RoomComp = activeRoom.Component;
  // Let the canvas connect its event target before Drei attaches the DOM labels.
  // Otherwise the first label can be lost when Html changes its portal target.
  const eventTarget = useThree((state) => state.events.connected);
  if (!eventTarget) return null;

  return (
    <>
      <color attach="background" args={[activeRoom.skyColor ?? "#0c1222"]} />
      <ambientLight intensity={morning ? 0.78 : 0.55} color={morning ? "#fffdf3" : activeRoom.ambientColor ?? "#fde68a"} />
      <hemisphereLight args={morning ? ["#f1fcff", "#ffdcb3", 1.6] : ["#fff4e9", "#e7a882", holiday || evening ? 0.92 : 1.31]} />
      <directionalLight
        position={morning ? [-7, 9, -5] : [-5, 10, 4]}
        intensity={morning ? 1.9 : 1.52}
        color={morning ? "#fff1cb" : evening ? "#f4e1ef" : "#ffe5bf"}
        shadow-camera-left={-10}
        shadow-camera-right={10}
        shadow-camera-top={10}
        shadow-camera-bottom={-10}
        shadow-normalBias={0.025}
        shadow-bias={-0.0003}
        castShadow
        shadow-mapSize-width={1536}
        shadow-mapSize-height={1536}
      />

      {/* Community / Seed Room */}
      <ModuleErrorBoundary moduleSlug={activeRoom.slug} mode="3d">
        <RoomComp roomSlug={activeRoom.slug} />
      </ModuleErrorBoundary>

      {/* Expansion Portals */}
      {(activeRoom.portals ?? []).map((portal) => (
        <LabeledObject key={portal.id} position={portal.position} radius={4.2}>
          <PortalMarker portal={portal} />
        </LabeledObject>
      ))}

      {/* Room Interactables */}
      {roomInteractables.map((item) => {
        const ItemComp = item.Component;
        const isNear = nearestInteractable?.slug === item.slug;
        const isOpen = activeInteractableSlug === item.slug;
        return (
          <LabeledObject key={item.slug} position={item.position} radius={item.interactionRadius ?? 2.8}>
            <ModuleErrorBoundary moduleSlug={item.slug} mode="3d">
              <ItemComp
                slug={item.slug}
                isNear={isNear}
                isOpen={isOpen}
                openOverlay={() => setActiveInteractableSlug(item.slug)}
                openSection={(section) => setActiveInteractableSlug(item.slug, section)}
                closeOverlay={() => setActiveInteractableSlug(null)}
              />
            </ModuleErrorBoundary>
          </LabeledObject>
        );
      })}

      {nearestSeat && !activeInteractableSlug && (
        <mesh
          position={[nearestSeat.x, nearestSeat.height, nearestSeat.z]}
          onClick={(event) => {
            event.stopPropagation();
            toggleSeat();
          }}
        >
          <cylinderGeometry args={[0.44, 0.44, 0.45, 12]} />
          <meshBasicMaterial visible={false} />
        </mesh>
      )}

      {/* Multiplayer Avatars */}
      <group name={`players:${activeRoom.slug}`}>
        {Object.values(players).map((player) => (
          <PlayerAvatar
            key={player.id === selfId ? "self" : player.id}
            player={player}
            seat={floor.seats.find((seat) => seat.id === player.seatId)}
            item={player.heldItem ? consumables.get(player.heldItem) : undefined}
            isSelf={player.id === selfId}
            bubble={latestBubbleByPlayer[player.id]}
          />
        ))}
      </group>

      <LocalPlayerController />
    </>
  );
}

export function WorldCanvas() {
  const { activeRoom } = useWorldContext();
  const style = useCafeStyle();
  const morning = activeRoom.slug === "tavern" && style === "morning";
  return (
    <div className="h-full w-full [&_button[data-clipped]]:invisible!" data-testid="world-canvas">
      {/* Offscreen 3D labels must never scroll the canvas out of view on focus. */}
      <Canvas
        eventPrefix="client"
        style={{ overflow: "clip" }}
        shadows="soft"
        flat
        dpr={[1, 1.5]}
        camera={{ position: [0, 8.4, 15.3], near: 0.5, fov: 27 }}
      >
        {/* Keep the renderer, but start each room with fresh pose and camera refs. */}
        <SceneContent key={activeRoom.slug} />
      </Canvas>
      <div className={`pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_32%,rgba(45,18,22,0.41)_100%)] transition-opacity ${morning ? "opacity-30" : ""}`} />
    </div>
  );
}
