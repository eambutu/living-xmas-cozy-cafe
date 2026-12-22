"use client";

import { useState } from "react";
import {
  RoomPropTarget, Scenery, TENNIS, useCozySfx, useWorld,
  type CourtSide, type Model, type Tennis, type Vec3,
} from "@sdk";

export const color = { west: "#ff8d68", east: "#72f6e1" };
const rack: Vec3 = [-6.53, 1.62, -5.98];
const width = 2.56;
export const rackFootprint = { x: rack[0], z: rack[2], width, depth: 0.6 };
const slots = [-0.9, -0.3, 0.3, 0.9];

export function Racket({ side }: { side: CourtSide }) {
  return <group name={"tennis-racket-" + side}>
    <mesh position-y={0.23}>
      <cylinderGeometry args={[0.042, 0.052, 0.46, 8]} />
      <meshStandardMaterial color="#ad623b" />
    </mesh>
    <mesh position-y={0.03}>
      <cylinderGeometry args={[0.057, 0.057, 0.06, 8]} />
      <meshBasicMaterial color={color[side]} />
    </mesh>
    <group position-y={TENNIS.racketHead} scale-y={1.25}>
      <mesh>
        <torusGeometry args={[0.28, 0.035, 6, 24]} />
        <meshBasicMaterial color={color[side]} />
      </mesh>
      {[0, Math.PI / 2].map(angle => (
        <group key={angle} rotation-z={angle}>
          {[-0.12, 0, 0.12].map(offset => (
            <mesh key={offset} position-x={offset}>
              <boxGeometry args={[0.014, 2 * Math.sqrt(0.28 ** 2 - offset ** 2), 0.014]} />
              <meshBasicMaterial color="#ffedc4" />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  </group>;
}

export function Ball() {
  return <mesh name="tennis-ball">
    <sphereGeometry args={[TENNIS.radius, 16, 12]} />
    <meshBasicMaterial color="#e7ff46" />
    {[-1, 1].map(sign => (
      <mesh key={sign} position-x={sign * 0.09} rotation-y={Math.PI / 2}>
        <torusGeometry args={[0.12, 0.009, 5, 20]} />
        <meshBasicMaterial color="#fffbe1" />
      </mesh>
    ))}
  </mesh>;
}

function timberRack(m: Model) {
  const cedar = "#bb7040";
  const brass = "#edb755";
  m.add("box", "#673624", [0, 0, -0.2], [width, 1.84, 0.18]);
  m.add("box", "#19453f", [0, 0, -0.095], [2.41, 1.7, 0.05]);
  for (const sign of [-1, 1]) {
    m.add("box", cedar, [0, sign * 0.88, -0.09], [width, 0.12, 0.16]);
    m.add("box", brass, [0, sign * 0.81, -0.044], [2.4, 0.025, 0.04]);
    m.add("box", cedar, [sign * 1.22, -0.64, 0.08], [0.1, 0.35, 0.42]);
    m.add("ball", brass, [sign * 1.17, 0.88, 0], [0.045, 0.045, 0.035]);
  }
  m.add("box", cedar, [0, -0.8, 0.1], [width, 0.12, 0.4]);
  m.rod(brass, [-1.2, -0.65, 0.27], [1.2, -0.65, 0.27], 0.027);
  for (const x of slots) {
    m.rod(brass, [x, 0.61, -0.08], [x, 0.61, 0.07], 0.035);
    m.add("ball", brass, [x, 0.61, 0.07], [0.05, 0.05, 0.04]);
    m.add("box", "#814128", [x, -0.74, 0.1], [0.32, 0.025, 0.25]);
  }
}

function Rack({ game, borrowed }: { game: Tennis | null; borrowed?: CourtSide }) {
  return <group name="tennis-kit">
    <Scenery build={timberRack} shadows={false} />
    {slots.map((x, index) => {
      const side = x < 0 ? "west" : "east";
      const taken = (game?.teams[side].length ?? 0) + Number(borrowed === side);
      if (index % 2 < taken) return null;
      return <group key={x} position-x={x}>
        <group position-y={-0.33} scale={0.86}><Racket side={side} /></group>
        <group position={[0, -0.58, 0.1]} rotation-z={0.55}><Ball /></group>
      </group>;
    })}
  </group>;
}

// A full team uses both its pegs. Count an existing loan against a spare
// on the other side without changing the racket in the guest's hand.
function sparePeg(game: Tennis | null, preferred: CourtSide = "west"): CourtSide | undefined {
  if (!game || game.teams[preferred].length < 2) return preferred;
  const other = preferred === "west" ? "east" : "west";
  return game.teams[other].length < 2 ? other : undefined;
}

function Loaner({ game }: { game: Tennis | null }) {
  const { selfPlayer } = useWorld();
  const { playSoftChime, playWoodTap } = useCozySfx();
  const [borrowed, setBorrowed] = useState<CourtSide>();
  const peg = sparePeg(game, borrowed);
  if (!borrowed && !peg) {
    return <group position={rack}><Rack game={game} /></group>;
  }
  return <>
    <RoomPropTarget id="tennis-rack" position={rack} interactionRadius={2.25}
      label={borrowed ? "Return racket and ball" : "Grab racket and ball"}
      cue={{ anchor: [0, 1.24, 0], radii: [1.55, 1.14], vertical: true }}
      onInteract={() => {
        if (borrowed) {
          playWoodTap();
          setBorrowed(undefined);
        } else {
          playSoftChime();
          setBorrowed(peg);
        }
      }}>
      <Rack game={game} borrowed={borrowed && peg} />
    </RoomPropTarget>
    {borrowed && <group name="tennis-loaner" position={selfPlayer.position}>
      <group position={[0.36, 0.89, 0.29]} rotation-z={-0.9}><Racket side={borrowed} /></group>
      <group position={[-0.49, 0.94, 0.36]} rotation-z={0.55}><Ball /></group>
    </group>}
  </>;
}

export function Equipment({ game, playing }: { game: Tennis | null; playing: boolean }) {
  return playing ? <group position={rack}><Rack game={game} /></group> : <Loaner game={game} />;
}
