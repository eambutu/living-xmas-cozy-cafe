import { hasSnowballs, inSnowballRange, type PlayerState } from "../../party/protocol";
import { useActivities } from "./features/activities/ActivitiesProvider";
import { usePresence } from "./features/presence/PresenceProvider";
import { useRoomTransport } from "./transport/RoomTransportContext";

export function SnowballButton({ target, close }: { target?: PlayerState; close: () => void }) {
  const { connected, roomSlug, send } = useRoomTransport();
  const { selfPlayer } = usePresence();
  const { snowballs } = useActivities();
  if (selfPlayer.snowball !== "aiming" || !connected || !hasSnowballs(roomSlug) || !target || target.id === selfPlayer.id ||
      target.away || target.snowballsOff || selfPlayer.away || selfPlayer.snowballsOff) return null;

  const nearby = inSnowballRange(selfPlayer.position, target.position);
  const cooling = snowballs.some((ball) => ball.senderId === selfPlayer.id || ball.targetId === target.id);
  return (
    <button
      type="button"
      className="menu-action min-h-11 touch-manipulation"
      disabled={!nearby || cooling}
      onClick={() => {
        if (send({ type: "throw_snowball", targetId: target.id })) close();
      }}
    >
      {!nearby ? "Move closer to throw" : cooling ? "Snowball cooldown" : "Throw snowball"}
    </button>
  );
}
