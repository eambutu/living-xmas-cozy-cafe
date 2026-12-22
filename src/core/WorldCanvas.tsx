"use client";

import React from "react";
import { useRoomLiveState } from "@sdk";
import { RoomLightingContext, useRoomLightingController } from "@/sdk/RoomLighting";
import { MeshBasicMaterial, type AmbientLight, type DirectionalLight, type Group, type HemisphereLight } from "three";
import { initialCandles } from "../../party/candles";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useWorldContext } from "./WorldProvider";
import { ModuleErrorBoundary } from "./ModuleErrorBoundary";
import { PlayerAvatar } from "./PlayerAvatar";
import { LocalPlayerController } from "./LocalPlayerController";
import { directionalShadows, isCompactViewport } from "@/sdk/style";
import { atmosphere, WorldClockContext, worldHour } from "@/sdk/worldClock";
import { WorldTargets } from "./WorldTargets";
import { SnowballPiles } from "./SnowballPiles";
import type { ServingTarget } from "./features/servings/servingTargets";
import type { Target } from "./interactions";

const invisibleHitMaterial = new MeshBasicMaterial({ visible: false });

function PortalMarker({ targetExists }: { targetExists: boolean }) {
  return (
    <group>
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
    </group>
  );
}

function PlacedServing({ target }: { target: ServingTarget }) {
  const group = React.useRef<Group>(null);
  const { slides } = useWorldContext();
  const slide = target.dishId && Object.values(slides).find((item) =>
    item.dishId === target.dishId && item.destination === target.position);
  useFrame(({ clock }) => {
    if (!group.current) return;
    if (!slide) {
      group.current.position.set(0, 0, 0);
      return;
    }
    const remaining = 1 - slide.progress(clock.elapsedTime);
    const [x, , z] = slide.origin;
    group.current.position.set((x - target.position[0]) * remaining, 0, (z - target.position[2]) * remaining);
  });
  return (
    <group ref={group} name={target.id}>
      {target.recipe && (
        <ModuleErrorBoundary moduleSlug={target.id} mode="3d">
          <target.Component name={target.recipe.name} ready={!target.preparing} remaining={target.remaining} />
        </ModuleErrorBoundary>
      )}
      <mesh position={[0, 0.18, 0]} material={invisibleHitMaterial}>
        <cylinderGeometry args={[0.33, 0.33, 0.36, 12]} />
      </mesh>
    </group>
  );
}

function TargetModel({ target }: { target: Target }) {
  const { activeRoom, candleTimes, nearestInteractable, activeInteractableSlug, activePortalPrompt, setActiveInteractableSlug } = useWorldContext();
  const kit = activeRoom.candleKit;
  switch (target.kind) {
    case "firewood":
      return activeRoom.hearth && <activeRoom.hearth.Component />;
    case "candle":
      return kit && <kit.Candle height={target.height} burning={target.burning} changedAt={candleTimes[target.wick]} />;
    case "lighter":
      return kit && <kit.LighterStand available={target.available} />;
    case "portal": {
      const Door = target.portal.Component;
      if (Door) {
        return <ModuleErrorBoundary moduleSlug={target.portal.id} mode="3d"><Door /></ModuleErrorBoundary>;
      }
      return <PortalMarker targetExists={target.built} />;
    }
    case "seat": {
      const { height, rotationY, backrest, Component } = target.seat;
      if (Component) {
        return (
          <ModuleErrorBoundary moduleSlug={target.seat.id} mode="3d">
            <group rotation={[0, rotationY, 0]}><Component /></group>
          </ModuleErrorBoundary>
        );
      }
      const radius = height < 0.75 ? 0.66 : 0.36;
      // Room furniture is instanced. Give each cushion its own hit volume.
      return (
        <group rotation={[0, backrest?.rotationY ?? rotationY, 0]}>
          <mesh position={[0, height - 0.08, 0]} material={invisibleHitMaterial}>
            <cylinderGeometry args={[radius, radius, 0.24, 12]} />
          </mesh>
          {backrest && (
            <mesh position={[0, height + backrest.height / 2, -backrest.setback]} rotation={[backrest.tilt, 0, 0]} material={invisibleHitMaterial}>
              <boxGeometry args={[backrest.width, backrest.height, backrest.depth]} />
            </mesh>
          )}
        </group>
      );
    }
    case "station":
      return (
        <ModuleErrorBoundary moduleSlug={target.item.slug} mode="3d">
          <group name={"station:" + target.id}>
            <target.station.Component />
          </group>
        </ModuleErrorBoundary>
      );
    case "serving":
      return <PlacedServing target={target} />;
    case "object": {
      const { item } = target;
      const ItemComp = item.Component;
      const open = (section?: string) => {
        if (!activeInteractableSlug && !activePortalPrompt) setActiveInteractableSlug(item.slug, section);
      };
      return (
        <ModuleErrorBoundary moduleSlug={item.slug} mode="3d">
          <group name={"interactable:" + item.slug}>
            <ItemComp
              slug={item.slug}
              isNear={nearestInteractable?.slug === item.slug}
              isOpen={activeInteractableSlug === item.slug}
              openOverlay={() => open()}
              openSection={open}
              closeOverlay={() => setActiveInteractableSlug(null)}
            />
          </group>
        </ModuleErrorBoundary>
      );
    }
  }
}

function TavernPlayers() {
  const [candles] = useRoomLiveState("tavern", "candles", initialCandles);
  return <Players holder={candles.holder} />;
}

function Players({ holder }: { holder?: string | null }) {
  const { activeRoom, players, selfId, latestBubbleByPlayer, floor, consumables, candleTimes, isBlocked } = useWorldContext();
  return (
    <group name={`players:${activeRoom.slug}`}>
      {Object.values(players)
        .filter((player) => player.id === selfId || !isBlocked(player))
        .map((player) => (
          <PlayerAvatar
            key={player.id === selfId ? "self" : player.id}
            player={player}
            lighterSpark={holder === player.id ? candleTimes.spark ?? -Infinity : undefined}
            seat={floor.seats.find((seat) => seat.id === player.seatId)}
            item={player.heldItem ? consumables.get(player.heldItem) : undefined}
            isSelf={player.id === selfId}
            bubble={latestBubbleByPlayer[player.id]}
          />
        ))}
    </group>
  );
}

function RoomLighting({ children, ambientColor, power }: {
  children: React.ReactNode;
  ambientColor: string;
  power: React.RefObject<number>;
}) {
  const fill = React.useRef<AmbientLight>(null!);
  const sky = React.useRef<HemisphereLight>(null!);
  const key = React.useRef<DirectionalLight>(null!);
  useFrame(() => {
    fill.current.intensity = 0.3 + 0.25 * power.current;
    sky.current.intensity = 0.6 + 0.71 * power.current;
    key.current.intensity = 0.79 + 0.73 * power.current;
  }, -1);
  return (
    <>
      <ambientLight ref={fill} color={ambientColor} />
      <hemisphereLight ref={sky} args={["#fff4e9", "#e7a882"]} />
      <directionalLight ref={key} position={[-5, 10, 4]} color="#ffe5bf" {...directionalShadows} />
      {children}
    </>
  );
}

function CustomLighting({ children }: { children: React.ReactNode }) {
  return children;
}

function SceneContent() {
  const { activeRoom, selfPlayer, floor } = useWorldContext();
  const lighting = useRoomLightingController();
  const RoomComp = activeRoom.Component;
  const Lighting = activeRoom.customLighting ? CustomLighting : activeRoom.Lighting ?? RoomLighting;
  const Textures = activeRoom.candleKit?.Textures ?? React.Fragment;
  // Let the canvas connect its event target before Drei attaches the DOM labels.
  // Otherwise the first label can be lost when Html changes its portal target.
  const eventTarget = useThree((state) => state.events.connected);
  if (!eventTarget) return null;

  return (
    <ModuleErrorBoundary key={activeRoom.slug} moduleSlug={activeRoom.slug} mode="3d">
      <Lighting ambientColor={activeRoom.ambientColor ?? "#fde68a"} power={lighting.power}>
        <color attach="background" args={[activeRoom.skyColor ?? "#0c1222"]} />

        <Textures>
          <WorldTargets model={(target) => <TargetModel target={target} />}>
            {/* Only the room owns its lighting namespace. Interactables render as siblings. */}
            <RoomLightingContext.Provider value={lighting}>
              <ModuleErrorBoundary moduleSlug={activeRoom.slug} mode="3d">
                <group name={"room:" + activeRoom.slug}>
                  <RoomComp roomSlug={activeRoom.slug} />
                  <SnowballPiles />
                  {floor.fallbacks.map(([slug, { Component, collider }]) => (
                    <group key={slug} name={"fallback:" + slug} position={[collider.x, 0, collider.z]}
                      rotation-y={"rotationY" in collider ? collider.rotationY ?? 0 : 0}>
                      <Component />
                    </group>
                  ))}
                </group>
              </ModuleErrorBoundary>
            </RoomLightingContext.Provider>
          </WorldTargets>
          {activeRoom.slug === "tavern" ? <TavernPlayers /> : <Players />}
        </Textures>

        {selfPlayer.name && <LocalPlayerController />}
      </Lighting>
    </ModuleErrorBoundary>
  );
}

function WorldClock({ time, vignette }: {
  time: number | null;
  vignette: React.RefObject<HTMLDivElement | null>;
}) {
  const { activeRoom, serverNow } = useWorldContext();
  const clock = React.useRef(atmosphere(time ?? worldHour(serverNow())));
  const lastVignetteOpacity = React.useRef<string>("");
  useFrame((_, delta) => {
    const hour = time ?? worldHour(serverNow());
    if (hour !== clock.current.hour || !clock.current.settled) {
      // Fade clock corrections and menu changes, even after a stalled frame.
      atmosphere(hour, clock.current, Math.min(delta, 0.25));
    }
    if (vignette.current) {
      const next = (activeRoom.slug === "tavern" ? 1 - 0.75 * clock.current.daylight : 1).toFixed(2);
      if (next !== lastVignetteOpacity.current) {
        lastVignetteOpacity.current = next;
        vignette.current.style.opacity = next;
      }
    }
  }, -3);
  return (
    <WorldClockContext.Provider value={clock}>
      <SceneContent key={activeRoom.slug} />
    </WorldClockContext.Provider>
  );
}

export function WorldCanvas({ time }: { time: number | null }) {
  const { selfPlayer, activeRoom, connected } = useWorldContext();
  const vignette = React.useRef<HTMLDivElement>(null);
  const compact = React.useMemo(() => isCompactViewport(), []);
  return (
    <div
      className="h-full w-full"
      data-testid="world-canvas"
      data-room-slug={activeRoom.slug}
      data-party-connected={connected ? "true" : "false"}
      inert={!selfPlayer.name}
    >
      {/* Offscreen 3D labels must never scroll the canvas out of view on focus. */}
      <Canvas
        onCreated={({ gl }) => {
          // Shader log queries synchronously drain queued draws on a busy GPU.
          gl.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
        }}
        eventPrefix="client"
        style={{ overflow: "clip", touchAction: "pinch-zoom" }}
        shadows="soft"
        flat
        dpr={compact ? 1 : [1, 1.5]}
        camera={{ position: [0, 8.4, 15.3], rotation: [-0.415, 0, 0], near: 0.5, fov: 27 }}
      >
        {/* Keep the renderer, but start each room with fresh pose and camera refs. */}
        <WorldClock time={time} vignette={vignette} />
      </Canvas>
      <div ref={vignette} className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_32%,rgba(45,18,22,0.41)_100%)]" />
    </div>
  );
}
