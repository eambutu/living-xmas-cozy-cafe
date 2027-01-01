import { Html } from "@react-three/drei";
import { useEffect, type ReactNode, type Ref } from "react";
import { Vector3, type Camera, type Object3D } from "three";
import { cleanIdeaTitle } from "@/sdk/factoryNotifications";
import { prompterName } from "@/sdk/intake";
import type { Vec3 } from "@/sdk/types";
import type { Change, RoadmapItem } from "@/sdk/worldFeed";
import { hudParchment } from "../../hudStyles";
import { useWorldContext } from "../../WorldContext";
import { canPreview, formatIdeaAge } from "./ideas";

const point = new Vector3();

function cardPosition(object: Object3D, camera: Camera, { width, height }: { width: number; height: number }) {
  object.getWorldPosition(point).project(camera);
  if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1) return [-500, -500];
  const x = (1 + point.x) * width / 2;
  const y = (1 - point.y) * height / 2;
  const inset = Math.min(144, width / 2);
  const side = width < 720 ? 0 : x < width / 2 ? -100 : 100;
  // Keep the upper half's station prompts clear and leave room for long titles.
  return [Math.max(inset, Math.min(width - inset, x + side)), y < height / 2 ? y + 112 : y - 112];
}

export function IdeaPreview({ orb, byline, text }: {
  orb?: { id: string; ref: Ref<HTMLSpanElement> }; byline: ReactNode; text: string;
}) {
  const placement = orb ? "group absolute bottom-full left-1/2 -translate-x-1/2 hover:border-[#b88033]" : "block";
  return (
    <span ref={orb?.ref} role="tooltip" id={orb?.id}
      className={`${placement} w-[min(264px,calc(100vw-24px))] rounded-2xl px-4 py-3 text-left text-sm leading-snug shadow-lg ${hudParchment}`}>
      <span className={`mb-1 block text-xs wrap-anywhere text-[#36624d] ${orb ? "pr-5" : ""}`}>{byline}</span>
      <span dir="auto" className={`wrap-anywhere ${orb ? "block" : "line-clamp-5"}`}>{text}</span>
      {orb && (
        <svg aria-hidden="true" className="absolute top-3 right-3 text-[#905b24] opacity-0 group-hover:opacity-100"
          width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4" />
        </svg>
      )}
    </span>
  );
}

function feedByline(item: Change | RoadmapItem, nowTick: number) {
  const issue = "area" in item;
  const inherited = !issue && item.prompter ? prompterName(item.prompter) : undefined;
  const by = inherited ?? prompterName(issue ? item.requester : undefined, item.hideAuthor ? undefined : item.author);
  const created = Date.parse(item.createdAt ?? "");
  if (!Number.isFinite(created) && !by) return null;
  return (
    <span className="block wrap-anywhere">
      {issue || inherited ? "Requested" : "Opened"}
      {Number.isFinite(created) && <> <time dateTime={item.createdAt}>{formatIdeaAge(nowTick - created)}</time></>}
      {by && <> by <bdi className="font-semibold">{by}</bdi></>}
    </span>
  );
}

export function FeedByline({ item }: { item: Change | RoadmapItem }) {
  return feedByline(item, useWorldContext().nowTick);
}

export function FeedPreview({ item, stage, position, onDismiss }: {
  item: Change | RoadmapItem; stage: string; position: Vec3; onDismiss: () => void;
}) {
  const { activeInteractableSlug, activePortalPrompt, nowTick } = useWorldContext();
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") onDismiss();
    }
    window.addEventListener("blur", onDismiss);
    document.addEventListener("pointerdown", onDismiss, true);
    document.addEventListener("pointerup", onDismiss, true);
    document.addEventListener("pointercancel", onDismiss, true);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("blur", onDismiss);
      document.removeEventListener("pointerdown", onDismiss, true);
      document.removeEventListener("pointerup", onDismiss, true);
      document.removeEventListener("pointercancel", onDismiss, true);
      document.removeEventListener("keydown", escape);
    };
  }, [onDismiss]);

  if (activeInteractableSlug || activePortalPrompt || !canPreview(item)) return null;
  const issue = "area" in item;
  return (
    <Html center position={position} calculatePosition={cardPosition} zIndexRange={[10, 9]} style={{ pointerEvents: "none" }}>
      <IdeaPreview text={issue ? cleanIdeaTitle(item.title) : item.title}
        byline={<>
          <strong>{issue ? "Idea" : "PR"} #{item.number}</strong> · {stage}
          {feedByline(item, nowTick)}
        </>} />
    </Html>
  );
}
