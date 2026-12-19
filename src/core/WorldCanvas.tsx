"use client";

import React from "react";
import { Vector3 } from "three";
import { Canvas } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { useWorldContext } from "./WorldProvider";
import { ModuleErrorBoundary } from "./ModuleErrorBoundary";
import { PlayerAvatar } from "./PlayerAvatar";
import { LocalPlayerController } from "./LocalPlayerController";
import type { PortalDefinition } from "@/sdk/types";
import { useCafeStyle } from "@/content/rooms/tavern/style";

function PortalMarker({ portal }: { portal: PortalDefinition }) {
  const { rooms, switchRoom, setActivePortalPrompt } = useWorldContext();
  const projected = React.useMemo(() => new Vector3(), []);
  const targetExists = rooms.some((r) => r.slug === portal.targetRoomSlug);

  const handleClick = () => {
    if (targetExists) {
      switchRoom(portal.targetRoomSlug);
    } else {
      setActivePortalPrompt(portal);
    }
  };

  return (
    <group
      position={portal.position}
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
        position={[0, 1.58, 0.25]}
        center
        zIndexRange={[3, 2]}
        calculatePosition={(anchor, camera, size) => {
          const point = projected.setFromMatrixPosition(anchor.matrixWorld).project(camera);
          const x = ((point.x + 1) * size.width) / 2;
          // Keep labels inside the frame while their door is still visible.
          const visible = Math.abs(point.x) <= 1.06;
          return [
            visible ? Math.max(76, Math.min(size.width - 76, x)) : x + Math.sign(point.x) * 76,
            ((1 - point.y) * size.height) / 2,
          ];
        }}
      >
        <button
          type="button"
          onClick={handleClick}
          title={targetExists ? portal.label : "Open PR prompt for " + portal.label}
          className="cursor-pointer rounded-full border border-[#ffe4b4]/60 bg-[#41291e]/90 px-3 py-1.5 text-[11px] font-semibold text-[#fff3d9] shadow-lg transition hover:bg-[#78503a] whitespace-nowrap"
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
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  if (!mounted) return null;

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
        <PortalMarker key={portal.id} portal={portal} />
      ))}

      {/* Room Interactables */}
      {roomInteractables.map((item) => {
        const ItemComp = item.Component;
        const isNear = nearestInteractable?.slug === item.slug;
        const isOpen = activeInteractableSlug === item.slug;
        return (
          <group key={item.slug} position={item.position}>
            <ModuleErrorBoundary moduleSlug={item.slug} mode="3d">
              <ItemComp
                slug={item.slug}
                isNear={isNear}
                isOpen={isOpen}
                openOverlay={() => setActiveInteractableSlug(item.slug)}
                closeOverlay={() => setActiveInteractableSlug(null)}
              />
            </ModuleErrorBoundary>
          </group>
        );
      })}

      {/* Multiplayer Avatars */}
      {Object.values(players).map((player) => (
        <PlayerAvatar
          key={player.id}
          player={player}
          isSelf={player.id === selfId}
          bubble={latestBubbleByPlayer[player.id]}
        />
      ))}

      <LocalPlayerController />
    </>
  );
}

export function WorldCanvas() {
  const { activeRoom } = useWorldContext();
  const style = useCafeStyle();
  const morning = activeRoom.slug === "tavern" && style === "morning";
  return (
    <div className="h-full w-full" data-testid="world-canvas">
      <Canvas shadows="soft" flat dpr={[1, 1.5]} camera={{ position: [0, 8.4, 15.3], near: 0.5, fov: 27 }}>
        <SceneContent />
      </Canvas>
      <div className={`pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_32%,rgba(45,18,22,0.41)_100%)] transition-opacity ${morning ? "opacity-30" : ""}`} />
    </div>
  );
}
