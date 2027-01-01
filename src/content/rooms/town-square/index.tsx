"use client";

import { MapEmblem } from "../tavern/MapEmblem";
import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  defineRoom,
  FirstPersonOnly,
  paint,
  Precipitation,
  RoomPropTarget,
  Scenery,
  snowman,
  useCozySfx,
  useEmitRoomEvent,
  usePainting,
  WallLightSwitch,
  WinterSky,
} from "@sdk";
import { TavernGate } from "./Gate";
import { TownSquareLighting } from "./Lighting";
import { Smooch } from "./Smooch";
import { colliders, DOOR, DOOR_YAW, GUIDE, HALF_WIDTH, PLOTS, RINK_DOOR, seats, SWITCH, TENNIS_DOOR } from "./layout";
import { tavernLane, townSquare, townSquareAccents, townSquareLights } from "./scenery";

const SNOW = "#eef7ff";
const COAL = "#2b2730";

function Snowman() {
  const { playSoftChime } = useCozySfx();
  const emit = useEmitRoomEvent("town-square");
  const lastSmooch = useRef(-Infinity);
  const body = useRef<THREE.Group>(null);
  const bumpedAt = useRef(-10);
  const clockTime = useRef(0);

  useFrame(({ clock }) => {
    clockTime.current = clock.elapsedTime;
    if (!body.current) return;
    const since = clock.elapsedTime - bumpedAt.current;
    const wobble = since < 1.6 ? Math.sin(since * 11) * 0.16 * (1 - since / 1.6) : 0;
    body.current.rotation.z = wobble;
  });

  return (
    <RoomPropTarget
      id={snowman.id}
      label="Snowman"
      position={[snowman.x, 0, snowman.z]}
      interactionRadius={snowman.interactionRadius}
      cue={{ anchor: [0, 1.85, 0], radii: [0.6, 0.6] }}
      actions={[
        {
          label: "Boop",
          onInteract: () => {
            bumpedAt.current = clockTime.current;
            playSoftChime();
          },
        },
        {
          label: "Smooch",
          shortcut: "K",
          onInteract: () => {
            const now = performance.now();
            if (now - lastSmooch.current < snowman.cooldownMs) return false;
            lastSmooch.current = now;
            emit("smooch", null);
          },
        },
      ]}
    >
      <Smooch />
      <group ref={body} name="snowman-body" rotation-y={-0.5}>
        <mesh position-y={0.36} castShadow receiveShadow>
          <sphereGeometry args={[0.42, 16, 12]} />
          <meshLambertMaterial color={SNOW} />
        </mesh>
        <mesh position-y={0.92} castShadow>
          <sphereGeometry args={[0.31, 16, 12]} />
          <meshLambertMaterial color={SNOW} />
        </mesh>
        <mesh position-y={1.37} castShadow>
          <sphereGeometry args={[0.22, 16, 12]} />
          <meshLambertMaterial color={SNOW} />
        </mesh>
        {[-0.075, 0.075].map((x) => (
          <mesh key={x} position={[x, 1.43, 0.19]}>
            <sphereGeometry args={[0.028, 8, 6]} />
            <meshLambertMaterial color={COAL} />
          </mesh>
        ))}
        {[0.8, 0.95, 1.1].map((y) => (
          <mesh key={y} position={[0, y, 0.3 - Math.abs(y - 0.95) * 0.35]}>
            <sphereGeometry args={[0.03, 8, 6]} />
            <meshLambertMaterial color={COAL} />
          </mesh>
        ))}
        <mesh position={[0, 1.36, 0.3]} rotation-x={Math.PI / 2}>
          <coneGeometry args={[0.04, 0.2, 10]} />
          <meshLambertMaterial color="#e8742f" />
        </mesh>
        <mesh position-y={1.16}>
          <torusGeometry args={[0.2, 0.055, 8, 18]} />
          <meshLambertMaterial color="#b13d35" />
        </mesh>
        <mesh position={[0.12, 1.02, 0.22]} rotation={[0.2, 0, 0.25]}>
          <boxGeometry args={[0.09, 0.24, 0.04]} />
          <meshLambertMaterial color="#b13d35" />
        </mesh>
        <mesh position-y={1.56}>
          <cylinderGeometry args={[0.24, 0.24, 0.03, 18]} />
          <meshLambertMaterial color="#633826" />
        </mesh>
        <mesh position-y={1.7}>
          <cylinderGeometry args={[0.15, 0.16, 0.26, 18]} />
          <meshLambertMaterial color="#633826" />
        </mesh>
        {[-1, 1].map((side) => (
          <mesh key={side} position={[side * 0.42, 1.0, 0]} rotation-z={side * -0.9}>
            <cylinderGeometry args={[0.016, 0.022, 0.55, 6]} />
            <meshLambertMaterial color="#6b4a32" />
          </mesh>
        ))}
      </group>
      <mesh rotation-x={-Math.PI / 2} position-y={0.012}>
        <circleGeometry args={[0.6, 20]} />
        <meshBasicMaterial color="#301311" transparent opacity={0.18} depthWrite={false} />
      </mesh>
    </RoomPropTarget>
  );
}

function signboard(label: string, background: string) {
  return () => paint(640, 160, c => {
    c.fillStyle = background;
    c.fillRect(0, 0, 640, 160);
    c.strokeStyle = "#e4ad58";
    c.lineWidth = 6;
    c.strokeRect(10, 10, 620, 140);
    c.fillStyle = "#ffefcf";
    c.font = "bold 92px serif";
    c.textAlign = "center";
    c.fillText(label, 320, 112, 570);
  });
}

const tennisSign = signboard("TENNIS", "#193d39");
const rinkSign = signboard("ICE RINK", "#254963");
const plotsArrow = signboard("←  Plots", "#854334");
const plotsBack = signboard("Plots  →", "#854334");
const sportsArrow = signboard("Tennis & Rink  →", "#193d39");
const sportsBack = signboard("←  Tennis & Rink", "#193d39");

function plotNotice() {
  return paint(640, 208, c => {
    c.fillStyle = "#fff0cf";
    c.fillRect(0, 0, 640, 208);
    c.strokeStyle = "#b88144";
    c.lineWidth = 5;
    c.strokeRect(10, 10, 620, 188);
    c.textAlign = "center";
    c.fillStyle = "#994338";
    c.font = "bold 46px serif";
    c.fillText("—  FUTURE  —", 320, 78);
    c.fillStyle = "#254c40";
    c.font = "bold 68px serif";
    c.fillText("Community plot", 320, 157);
  });
}

function GuideBoard({ y, front, back }: { y: number; front: THREE.Texture; back: THREE.Texture }) {
  const { x, z, width, depth } = GUIDE;
  const height = width / 4;
  const face = depth / 2 + 0.005;
  return (
    <group position={[x, y, z]}>
      <mesh>
        <boxGeometry args={[width, height, depth]} />
        <meshLambertMaterial color="#633826" />
      </mesh>
      <mesh position-z={face}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial map={front} />
      </mesh>
      <mesh position-z={-face} rotation-y={Math.PI}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial map={back} />
      </mesh>
    </group>
  );
}

function Signs() {
  const tennis = usePainting(tennisSign);
  const rink = usePainting(rinkSign);
  const plots = usePainting(plotsArrow);
  const plotsReverse = usePainting(plotsBack);
  const sports = usePainting(sportsArrow);
  const sportsReverse = usePainting(sportsBack);
  const notice = usePainting(plotNotice);
  return (
    <>
      <GuideBoard y={1.18} front={plots} back={plotsReverse} />
      <GuideBoard y={1.74} front={sports} back={sportsReverse} />
      {PLOTS.map(({ notice: { x, z, width } }) => (
        <mesh key={`${x}:${z}`} position={[x, 1.03, z + 0.085]}>
          <planeGeometry args={[width - 0.1, 0.65]} />
          <meshBasicMaterial map={notice} />
        </mesh>
      ))}
      <mesh position={[TENNIS_DOOR[0], 3.75, TENNIS_DOOR[2]]}>
        <boxGeometry args={[2.56, 0.64, 0.12]} />
        <meshBasicMaterial map={tennis} />
      </mesh>
      <mesh position={[RINK_DOOR[0], 3.75, RINK_DOOR[2] + 0.12]}>
        <boxGeometry args={[2.56, 0.64, 0.12]} />
        <meshBasicMaterial map={rink} />
      </mesh>
    </>
  );
}

function TownSquareRoom() {
  return (
    <>
      <FirstPersonOnly fallback={<group position={[0, -6, -30]}><WinterSky width={140} height={40} /></group>}>
        <WinterSky radius={60} />
        <Scenery build={tavernLane} outdoor shadows={false} />
      </FirstPersonOnly>
      <Scenery build={townSquare} outdoor />
      <Scenery build={townSquareLights} overhead shadows={false} />
      <Scenery build={townSquareAccents} shadows={false} />
      <Signs />
      <WallLightSwitch position={SWITCH} />
      <Snowman />
      <Precipitation snowy position={[0, 3.75, 0]} size={[HALF_WIDTH * 2 + 4, 7.5, 18]} count={1300} />
    </>
  );
}

function SnowmanEmblem() {
  return (
    <MapEmblem title="Snowman">
      <path d="M58 73 27 55m76 18 29-23" strokeWidth="6" />
      <ellipse cx="80" cy="76" rx="32" ry="23" fill="#deedf1" />
      <circle cx="80" cy="42" r="23" />
      <path d="M62 26 60 7h40l-2 19Z" fill="#644034" />
      <path d="M62 20h36" stroke="#e4aa43" strokeWidth="6" />
      <path d="M51 27h58" strokeWidth="7" />
      <path d="M64 61 55 83l11 3 8-22Z" fill="#bd363a" />
      <path d="M58 54q21 8 44 0l3 11q-25 9-50 0Z" fill="#d4473f" />
      <path d="M80 41 98 48l-18 2Z" fill="#fc8f2b" strokeWidth="2" />
      <path d="M71 38h.1M88 38h.1M82 78h.1M82 89h.1" strokeWidth="7" />
    </MapEmblem>
  );
}

export default defineRoom({
  slug: "town-square",
  map: { x: 1, y: 0.5, Preview: SnowmanEmblem },
  title: "Snowy Town Square",
  description:
    "Explore future community plots past the cocoa cart, boop or smooch the snowman, or follow the cobbles by the pond to tennis and the skating rink.",
  spawnPosition: [-0.9, 0, 1.6],
  bounds: { minX: -15.6, maxX: 15.6, minZ: -6.6, maxZ: 6.8 },
  Lighting: TownSquareLighting,
  colliders,
  seats,
  ambientColor: "#ffe6cf",
  skyColor: "#24305e",
  portals: [
    {
      id: "to-tavern",
      label: "The Hearth & Mug Tavern",
      position: DOOR,
      rotationY: DOOR_YAW,
      targetRoomSlug: "tavern",
      Component: TavernGate,
    },
    {
      id: "to-skating-rink",
      label: "Snowy Skating Rink",
      position: RINK_DOOR,
      targetRoomSlug: "skating-rink",
      Component: TavernGate,
    },
    {
      id: "to-tennis",
      label: "Indoor Tennis Court",
      position: TENNIS_DOOR,
      targetRoomSlug: "tennis",
    },
  ],
  Component: TownSquareRoom,
});
