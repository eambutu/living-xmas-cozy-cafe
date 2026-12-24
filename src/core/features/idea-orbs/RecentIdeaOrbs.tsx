import { Html } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { AdditiveBlending, Vector3, type Camera, type Group, type Object3D } from "three";
import { falloff } from "@/sdk/model";
import { usePainting } from "@/sdk/painting";
import { onIdeaCreated } from "@/sdk/submitIdea";
import { useWorldFeed } from "@/sdk/useWorldFeed";
import { IdeaWisp } from "../../avatars/IdeaWisp";
import { hudParchment } from "../../hudStyles";
import { useWorldContext } from "../../WorldContext";
import { orbLimit, placeIdeas, recentIdeas, type RecentIdea } from "./ideas";

const point = new Vector3();

function cardPosition(object: Object3D, camera: Camera, { width, height }: { width: number; height: number }) {
  object.getWorldPosition(point).project(camera);
  if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1) return [-500, -500];
  const x = (1 + point.x) * width / 2;
  const y = (1 - point.y) * height / 2;
  const inset = Math.min(144, width / 2);
  const side = width < 720 ? 0 : x < width / 2 ? -100 : 100;
  return [Math.max(inset, Math.min(width - inset, x + side)), y < 210 ? y + 94 : y - 94];
}

function IdeaOrb({ idea, age, interactive }: { idea: RecentIdea; age: number; interactive: boolean }) {
  const glow = usePainting(falloff);
  const button = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState(false);
  const minutes = Math.floor(age / 60_000);
  const id = "recent-idea-" + idea.number;
  useEffect(() => {
    if (!active) return;
    function outside(event: PointerEvent) {
      if (event.target !== button.current) setActive(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") setActive(false);
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [active]);
  return (
    <>
      <mesh rotation-x={-Math.PI / 2} raycast={() => null}>
        <ringGeometry args={[0.215, 0.233, 32]} />
        <meshBasicMaterial color="#ffda8a" transparent opacity={active ? 1 : 0.65} depthWrite={false} />
      </mesh>
      <sprite position-y={0.11} scale={active ? 1 : 0.76} raycast={() => null}>
        <spriteMaterial map={glow} color="#ffa441" opacity={0.65} blending={AdditiveBlending} depthWrite={false} />
      </sprite>
      <mesh position-y={0.11} raycast={() => null}>
        <sphereGeometry args={[0.145, 16, 10]} />
        <meshLambertMaterial color="#ffcf72" emissive={active ? "#ffda84" : "#c07025"} />
      </mesh>
      {interactive && <Html center position-y={0.11} zIndexRange={[4, 3]}>
        <button ref={button} type="button" aria-label={`Inspect idea #${idea.number} by ${idea.by}`}
          aria-describedby={active ? id : undefined}
          className="grid size-11 cursor-pointer place-items-center rounded-full text-lg text-[#fffbe1] drop-shadow-[0_1px_2px_#a24e12] focus-visible:outline-2"
          onPointerEnter={e => { if (e.pointerType === "mouse") setActive(true); }}
          onPointerLeave={e => { if (e.pointerType === "mouse") setActive(false); }}
          onFocus={e => { if (e.currentTarget.matches(":focus-visible")) setActive(true); }}
          onBlur={() => setActive(false)}
          onClick={e => {
            e.stopPropagation();
            setActive(e.nativeEvent instanceof PointerEvent && e.nativeEvent.pointerType === "mouse" || !active);
          }}>✦</button>
      </Html>}
      {interactive && active && (
        <Html center position-y={0.11} calculatePosition={cardPosition} zIndexRange={[10, 9]} style={{ pointerEvents: "none" }}>
          <div role="tooltip" id={id} className={`${hudParchment} w-[min(264px,calc(100vw-24px))] rounded-2xl px-4 py-3 text-sm leading-snug shadow-lg`}>
            <div className="mb-1 flex items-center gap-2 text-xs text-[#36624d]">
              <strong className="truncate"><bdi>{idea.by}</bdi></strong>
              <span className="ml-auto shrink-0">{minutes ? `${minutes} min ago` : "Just now"}</span>
            </div>
            <p dir="auto" className="wrap-anywhere">{idea.text}</p>
          </div>
        </Html>
      )}
    </>
  );
}

export function RecentIdeaOrbs({ actor, wisp, onDone }: {
  actor: RefObject<Group | null>;
  wisp: number;
  onDone: () => void;
}) {
  const { activeRoom, floor, ideaIntake, worldFeed, localPlayer, nowTick, activeInteractableSlug, activePortalPrompt } = useWorldContext();
  const basement = activeRoom.slug === "basement";
  const anchor = basement && ideaIntake ? ideaIntake.position : activeRoom.spawnPosition;
  const feed = useWorldFeed(!!worldFeed);
  const [local, setLocal] = useState<RecentIdea[]>([]);
  useEffect(() => onIdeaCreated(({ number, snippet, postedAs }) => {
    const idea: RecentIdea = {
      number, text: snippet, by: postedAs ?? "Guest", created: Date.now(),
      origin: [...localPlayer.current.position],
    };
    setLocal(previous => [idea, ...previous].slice(0, orbLimit));
  }), [localPlayer]);

  const now = Math.max(nowTick, local[0]?.created ?? 0);
  const phone = useThree(state => state.size.width < 640);
  const spots = useMemo(() => placeIdeas(recentIdeas(feed, local, now), floor, anchor, phone),
    [feed, local, now, floor, anchor, phone]);
  const landing = spots.find(({ idea }) => idea.number === local[0]?.number);
  return (
    <>
      {wisp > 0 && <IdeaWisp key={wisp} actor={actor} floor={floor} basement={basement}
        restingSpot={landing?.position} onDone={onDone} />}
      {spots.map(({ idea, position }) => (
        <group key={idea.number} name={"idea-orb:" + idea.number} position={position}>
          <IdeaOrb idea={idea} age={now - idea.created} interactive={!activeInteractableSlug && !activePortalPrompt} />
        </group>
      ))}
    </>
  );
}
