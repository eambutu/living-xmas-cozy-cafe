import { Html } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { AdditiveBlending, Vector3, type Camera, type Group, type Object3D } from "three";
import { falloff } from "@/sdk/model";
import { usePainting } from "@/sdk/painting";
import { onIdeaCreated } from "@/sdk/submitIdea";
import { useScreenedIssues } from "@/sdk/useBookmarkedIssues";
import { useWorldFeed } from "@/sdk/useWorldFeed";
import { IdeaWisp } from "../../avatars/IdeaWisp";
import { hudParchment } from "../../hudStyles";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useWorldContext } from "../../WorldContext";
import { IdeaByline } from "./IdeaByline";
import { IdeaPreview } from "./IdeaPreview";
import { ideaMatchesRoom, orbLimit, outcomeKey, placeIdeas, recentIdeas, type RecentIdea } from "./ideas";
import { getRoomOrbPositions, saveRoomOrbPositions } from "./orbPositions";
import { trackUnread, useOrbHistory } from "./seenOutcomes";
import { setSelectedIdea, toggleSelectedIdea, useSelectedIdea } from "./selectedIdea";

const point = new Vector3();

function orbPosition(object: Object3D, camera: Camera, { width, height }: { width: number; height: number }, preview: HTMLSpanElement | null) {
  object.getWorldPosition(point).project(camera);
  if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) return [-500, -500];
  const x = (1 + point.x) * width / 2;
  const y = (1 - point.y) * height / 2;
  if (preview) {
    // Keep the preview touching the button as the camera moves, even at the screen edges.
    const inset = Math.min(144, width / 2);
    const side = width < 720 ? 0 : x < width / 2 ? -40 : 40;
    const offset = Math.max(inset, Math.min(width - inset, x + side)) - x;
    const below = y < Math.min(210, height / 2);
    preview.style.marginLeft = offset + "px";
    preview.style.top = below ? "100%" : "auto";
    preview.style.bottom = below ? "auto" : "100%";
  }
  return [x, y];
}

function labelPosition(object: Object3D, camera: Camera, { width, height }: { width: number; height: number }, side: number) {
  object.getWorldPosition(point).project(camera);
  if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) return [-500, -500];
  const x = (1 + point.x) * width / 2;
  const y = (1 - point.y) * height / 2;
  // Fan paired labels out from their landing point, leaving the orbs tappable.
  const insetX = Math.min(106, width / 4);
  const labelX = x + side * (width < 640 ? 28 : 80);
  const above = y >= 72;
  const topY = Math.max(28, y - 34);
  const bottomY = Math.min(height - 28, y + 34);
  return [Math.max(insetX, Math.min(width - insetX, labelX)), above ? topY : bottomY];
}

function IdeaOrb({ idea, ideas, age, interactive, selected, showLabel, labelSide, previewNumber, setPreviewNumber }: {
  idea: RecentIdea;
  ideas: RecentIdea[];
  age: number;
  interactive: boolean;
  selected: boolean;
  showLabel: boolean;
  labelSide: number;
  previewNumber: number | null;
  setPreviewNumber: Dispatch<SetStateAction<number | null>>;
}) {
  const glow = usePainting(falloff);
  const button = useRef<HTMLButtonElement>(null);
  const preview = useRef<HTMLSpanElement>(null);
  const leaveTimer = useRef<number | undefined>(undefined);
  const previewing = previewNumber === idea.number;
  const setPreviewing = useCallback((open: boolean) => {
    setPreviewNumber(current => open ? idea.number : current === idea.number ? null : current);
  }, [idea.number, setPreviewNumber]);
  const id = "recent-idea-" + idea.number;
  const labelId = "recent-idea-label-" + idea.number;
  const highlighted = previewing || selected;
  const showTooltip = interactive && previewing && !selected;
  const showGroundLabel = showLabel && !showTooltip;

  useEffect(() => {
    if (!previewing) return;
    function outside(event: PointerEvent) {
      if (!button.current?.contains(event.target as Node)) setPreviewing(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") setPreviewing(false);
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      window.clearTimeout(leaveTimer.current);
      setPreviewing(false);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [previewing, setPreviewing]);

  return (
    <>
      <mesh rotation-x={-Math.PI / 2} raycast={() => null}>
        <ringGeometry args={[0.215, 0.233, 32]} />
        <meshBasicMaterial color="#ffda8a" transparent opacity={highlighted ? 1 : 0.65} depthWrite={false} />
      </mesh>
      <sprite position-y={0.11} scale={highlighted ? 1 : 0.76} raycast={() => null}>
        <spriteMaterial map={glow} color="#ffa441" opacity={0.65} blending={AdditiveBlending} depthWrite={false} />
      </sprite>
      <mesh position-y={0.11} raycast={() => null}>
        <sphereGeometry args={[0.145, 16, 10]} />
        <meshLambertMaterial color="#ffcf72" emissive={highlighted ? "#ffda84" : "#c07025"} />
      </mesh>
      {/* Layer labels < preview < neighboring orbs, all below guest controls. */}
      {interactive && <Html center position-y={0.11} zIndexRange={[4, 4]}
        wrapperClass="has-[[role=tooltip]]:z-[3]!"
        calculatePosition={(object, camera, size) => orbPosition(object, camera, size, preview.current)}>
        <button ref={button} type="button" data-idea-orb={idea.number}
          aria-label={`Inspect idea #${idea.number} by ${idea.by}`}
          aria-describedby={showTooltip ? id : showGroundLabel ? labelId : undefined}
          aria-pressed={selected}
          className="relative grid size-11 cursor-pointer place-items-center text-lg text-[#fffbe1] focus-visible:outline-2"
          onPointerEnter={e => {
            if (e.pointerType !== "mouse" || selected) return;
            window.clearTimeout(leaveTimer.current);
            setPreviewing(true);
          }}
          onPointerLeave={e => {
            if (e.pointerType !== "mouse") return;
            // Allow diagonal travel toward the far corners of the preview.
            if (showTooltip) leaveTimer.current = window.setTimeout(() => setPreviewing(false), 180);
            else setPreviewing(false);
          }}
          onFocus={e => { if (e.currentTarget.matches(":focus-visible")) setPreviewing(true); }}
          onBlur={() => setPreviewing(false)}
          onClick={e => {
            e.stopPropagation();
            setPreviewing(false);
            toggleSelectedIdea(idea, ideas);
          }}>
          <span aria-hidden="true" className={`grid size-8 place-items-center rounded-full drop-shadow-[0_1px_2px_#a24e12] ${showTooltip ? "ring-1 ring-[#fff4ca] ring-offset-2 ring-offset-[#904c18]/40" : ""}`}>✦</span>
          {showTooltip && (
            <IdeaPreview orb={{ id, ref: preview }} text={idea.text} byline={<IdeaByline idea={idea} age={age} />} />
          )}
        </button>
      </Html>}
      {showGroundLabel && (
        <Html center position-y={0.11} zIndexRange={[2, 2]} style={{ pointerEvents: "none" }}
          calculatePosition={(object, camera, size) => labelPosition(object, camera, size, labelSide)}>
          <div
            id={labelId}
            data-testid={`idea-orb-label-${idea.number}`}
            className={`${hudParchment} w-max max-w-[min(204px,48vw)] rounded-xl bg-[#fff6e4]/92 px-2.5 py-1 text-center text-[11px] leading-tight shadow-sm backdrop-blur-[2px] select-none`}
          >
            <IdeaByline idea={idea} age={age} />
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
  const { activeRoom, floor, ideaIntake, worldFeed, localPlayer, nowTick, activeInteractableSlug, activePortalPrompt, selectedGuestId, directory, players } = useWorldContext();
  const { defaultRoom } = useRoomTransport();
  const roomSlug = activeRoom.slug;
  const defaultRoomSlug = defaultRoom.slug;
  const basement = roomSlug === "basement";
  const anchor = basement && ideaIntake ? ideaIntake.position : activeRoom.spawnPosition;
  const live = useWorldFeed(!!worldFeed);
  const selection = useSelectedIdea();
  const selectedNumber = selection?.idea.number;
  const [previewNumber, setPreviewNumber] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [local, setLocal] = useState<RecentIdea[]>([]);
  useEffect(() => onIdeaCreated(({ number, snippet, fullText, postedAs, roomSlug: createdRoom }) => {
    if (createdRoom && createdRoom !== roomSlug) return;
    const idea: RecentIdea = {
      number, text: snippet, status: "intake",
      ...(fullText ? { fullText } : {}),
      by: postedAs ?? "Guest", created: Date.now(),
      roomSlug: createdRoom ?? roomSlug,
      origin: [...localPlayer.current.position],
    };
    setLocal(previous => [idea, ...previous]);
    setPage(0);
  }), [localPlayer, roomSlug]);

  const now = Math.max(nowTick, local[0]?.created ?? 0);
  const { seen, pending } = useOrbHistory();
  const missing = useScreenedIssues(live, selectedNumber && !pending.includes(selectedNumber)
    ? [...pending, selectedNumber] : pending);
  const feed = useMemo(() => missing.length
    ? { ...live, issues: [...live.issues, ...missing] } : live, [live, missing]);

  // Keep the landing origin while the feed owns the idea, not a stale receipt
  // that could reappear as Intake when the issue rolls out of the feed.
  useEffect(() => {
    if (feed.sampleIssues || !local.length) return;
    const synced = local.map(idea => !idea.confirmed && feed.issues.some(issue => issue.number === idea.number)
      ? { ...idea, confirmed: true } : idea);
    if (synced.some((idea, index) => idea !== local[index])) setLocal(synced);
  }, [feed, local]);

  const phone = useThree(state => state.size.width < 640);
  const allIdeas = useMemo(() => recentIdeas(feed, local).filter(idea => {
    const key = outcomeKey(idea);
    return !key || !seen.has(key) || idea.number === selectedNumber;
  }), [feed, local, seen, selectedNumber]);
  const ideas = useMemo(
    () => allIdeas.filter(idea => ideaMatchesRoom(idea, roomSlug, defaultRoomSlug)),
    [allIdeas, roomSlug, defaultRoomSlug],
  );
  useEffect(() => {
    // Only explicit screened results can withdraw an orb, not missing rows
    // from the bounded feed, a failed lookup, the offline archive, or another room.
    const visible = new Set(allIdeas.map(idea => idea.number));
    const removed = feed.sampleIssues ? [] : feed.issues
      .filter(issue => seen.has(String(issue.number)) && !visible.has(issue.number))
      .map(issue => issue.number);
    if (removed.length || ideas.some(idea => !seen.has(String(idea.number)))) trackUnread(ideas, removed);
  }, [feed, allIdeas, ideas, seen]);
  // Keep four touch-safe spots, following the dialog through the entire feed.
  const start = Math.min(page, Math.max(0, Math.ceil(ideas.length / orbLimit) - 1)) * orbLimit;
  const visibleIdeas = useMemo(() => ideas.slice(start, start + orbLimit), [ideas, start]);
  const spots = useMemo(
    () => placeIdeas(visibleIdeas, floor, anchor, phone, getRoomOrbPositions(roomSlug)),
    [visibleIdeas, floor, anchor, phone, roomSlug],
  );
  useEffect(() => {
    if (spots.length) saveRoomOrbPositions(roomSlug, spots);
  }, [roomSlug, spots]);

  useEffect(() => {
    if (!selection) return;
    const index = ideas.findIndex(idea => idea.number === selectedNumber);
    if (activeInteractableSlug || activePortalPrompt || index < 0) {
      setSelectedIdea(null);
      return;
    }
    setPage(Math.floor(index / orbLimit));
    if (selection.ideas !== ideas) setSelectedIdea({ idea: ideas[index], ideas });
  }, [ideas, selection, selectedNumber, activeInteractableSlug, activePortalPrompt]);

  useEffect(() => () => setSelectedIdea(null), []);

  const landing = spots.find(({ idea }) => idea.number === local[0]?.number);
  const interactive = !activeInteractableSlug && !activePortalPrompt;
  const guestCardOpen = !!selectedGuestId && (directory.selfId
    ? directory.guests.some(guest => guest.id === selectedGuestId)
    : !!players[selectedGuestId]);
  const labelsVisible = interactive && !selection && !guestCardOpen;
  return (
    <>
      {wisp > 0 && <IdeaWisp key={wisp} actor={actor} floor={floor} basement={basement}
        restingSpot={landing?.position} onDone={onDone} />}
      {spots.map(({ idea, position }) => (
        <group key={idea.number} name={"idea-orb:" + idea.number} position={position}>
          <IdeaOrb
            idea={idea}
            ideas={ideas}
            age={now - idea.created}
            interactive={interactive}
            selected={selectedNumber === idea.number}
            previewNumber={previewNumber}
            setPreviewNumber={setPreviewNumber}
            showLabel={labelsVisible}
            labelSide={spots.length > 1 ? Math.sign(position[0] - (idea.origin ?? anchor)[0]) : 0}
          />
        </group>
      ))}
    </>
  );
}
