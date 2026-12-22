import { PILE_REACH, snowballPiles, type Vec3 } from "../../party/protocol";
import { useRoomTransport } from "./transport/RoomTransportContext";
import { useWorldContext } from "./WorldContext";
import { RoomPropTarget } from "./WorldTargets";

const stack: Vec3[] = [
  [-0.18, 0.25, 0.18], [0.18, 0.25, 0.18],
  [-0.18, 0.25, -0.18], [0.18, 0.25, -0.18],
  [0, 0.51, 0],
];

function Pile() {
  return (
    <group name="snowball-pile">
      <mesh position-y={0.08}>
        <cylinderGeometry args={[0.46, 0.42, 0.16, 12]} />
        <meshLambertMaterial color="#994438" />
      </mesh>
      <mesh position-y={0.15}>
        <cylinderGeometry args={[0.47, 0.47, 0.045, 12]} />
        <meshLambertMaterial color="#edbd6c" />
      </mesh>
      {stack.map((position, i) => (
        <mesh key={i} position={position}>
          <icosahedronGeometry args={[0.19, 1]} />
          <meshLambertMaterial color="#f4fbff" emissive="#253549" flatShading />
        </mesh>
      ))}
    </group>
  );
}

export function SnowballPiles() {
  const { roomSlug, connected, send } = useRoomTransport();
  const { selfPlayer, stand, walkToFloor, playSfx } = useWorldContext();
  return snowballPiles(roomSlug).map((position, i) => {
    const id = "snowball-pile-" + i;
    if (!connected || selfPlayer.snowballsOff || selfPlayer.snowball || selfPlayer.away) {
      return <group key={id} position={position}><Pile /></group>;
    }
    const [x, , z] = position;
    const distance = Math.hypot(x - selfPlayer.position[0], z - selfPlayer.position[2]);
    return (
      <RoomPropTarget
        key={id}
        id={id}
        label={distance <= PILE_REACH ? "Pick up snowball" : "Walk to snowballs"}
        position={position}
        interactionRadius={PILE_REACH}
        cue={{ anchor: [0, 1.02, 0], radii: [0.6, 0.6] }}
        onInteract={() => {
          if (distance > PILE_REACH) {
            if (selfPlayer.seatId) stand();
            return walkToFloor([x, 0, z + 1.15]);
          }
          if (!send({ type: "pickup_snowball" })) return false;
          playSfx("brass");
        }}
      >
        <Pile />
      </RoomPropTarget>
    );
  });
}
