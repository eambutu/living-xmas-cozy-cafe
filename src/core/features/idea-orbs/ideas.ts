import { cleanIdeaTitle } from "@/sdk/factoryNotifications";
import { prompterName, prompterRoom, publicRoom } from "@/sdk/intake";
import type { Vec3 } from "@/sdk/types";
import type { Change, RoadmapItem, WorldFeed } from "@/sdk/worldFeed";
import { canStand, type Floor } from "../../floor";

export const orbLimit = 4;
export const defaultIdeaRoomSlug = "tavern";

export function formatIdeaAge(ageMs: number): string {
  if (!Number.isFinite(ageMs) || ageMs < 1000) return "just now";
  const seconds = Math.floor(ageMs / 1000);
  if (seconds < 60) return seconds === 1 ? "1 second ago" : `${seconds} seconds ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

export interface RecentIdea {
  number: number;
  text: string;
  fullText?: string;
  by: string;
  created: number;
  status: RoadmapItem["status"];
  closedAt?: string;
  roomSlug?: string;
  origin?: Vec3;
  confirmed?: boolean;
}

function normalizeRoomSlug(roomSlug: string | undefined): string | undefined {
  if (!roomSlug || roomSlug === "unknown" || !publicRoom.test(roomSlug)) return undefined;
  return roomSlug;
}

export function ideaMatchesRoom(
  idea: Pick<RecentIdea, "roomSlug">,
  roomSlug: string,
  defaultRoomSlug = defaultIdeaRoomSlug,
): boolean {
  const ownerRoom = normalizeRoomSlug(idea.roomSlug);
  return ownerRoom ? ownerRoom === roomSlug : roomSlug === defaultRoomSlug;
}

export function outcomeKey(idea: RecentIdea) {
  if (idea.status !== "Shipped" && idea.status !== "Declined") return null;
  return `${idea.number}:${idea.status}:${idea.closedAt ?? ""}`;
}

export function canPreview(item: Change) {
  return !item.hideIdeaPreview && !item.labels.some(label => /^(invalid|review:needed)$/i.test(label));
}

// A wisp is just an animation. Never infer authorship from the nearby avatar
// or display guest-supplied room event data as a public submission.
export function recentIdeas(
  feed: WorldFeed,
  local: RecentIdea[],
  roomSlug?: string,
  defaultRoomSlug = defaultIdeaRoomSlug,
) {
  const ideas = new Map(local.filter(idea => !idea.confirmed).map(idea => [idea.number, idea]));
  if (!feed.sampleIssues) {
    for (const issue of feed.issues) {
      const preview = local.find(idea => idea.number === issue.number);
      ideas.delete(issue.number);
      if (!issue.labels.includes("intake") || !canPreview(issue) || !issue.createdAt) continue;
      const text = cleanIdeaTitle(issue.title).trim();
      if (!text || text === issue.title) continue;
      const fullText = issue.status === "Declined" ? undefined : issue.ideaText;
      const issueRoom = normalizeRoomSlug(issue.roomSlug) ?? prompterRoom(issue.requester) ?? normalizeRoomSlug(preview?.roomSlug);
      const sameOriginRoom = !preview?.roomSlug || ((!issueRoom || preview.roomSlug === issueRoom) && (!roomSlug || preview.roomSlug === roomSlug));
      ideas.set(issue.number, {
        number: issue.number, text, status: issue.status, closedAt: issue.closedAt,
        ...(fullText ? { fullText } : {}),
        ...(issueRoom ? { roomSlug: issueRoom } : {}),
        created: Date.parse(issue.createdAt),
        by: prompterName(issue.requester, issue.hideAuthor ? undefined : issue.author) ?? "Guest",
        origin: sameOriginRoom ? preview?.origin : undefined,
      });
    }
  }
  return [...ideas.values()]
    .filter(idea => Number.isFinite(idea.created) && (!roomSlug || ideaMatchesRoom(idea, roomSlug, defaultRoomSlug)))
    .sort((a, b) => b.created - a.created || b.number - a.number);
}

// Try the wisp's usual landing spots first; keep repeated drops distinct.
const offsets = [[1.08, 0.22], [-1.08, 0.22], [0.5, 1.62], [-0.5, 1.62],
  [1.1, -1.2], [-1.1, -1.2], [1.9, 0.55], [-1.9, 0.55]];
// Seats can be inside furniture colliders. Search the surrounding aisles too.
for (const radius of [1, 1.6, 2.2, 2.8, 3.4]) {
  for (let i = 0; i < 16; i++) {
    const angle = i * Math.PI / 8;
    offsets.push([radius * Math.sin(angle), radius * Math.cos(angle)]);
  }
}

// On phones the lower left is the walk stick's drag area, including the clear
// space above the ring. Prefer the aisle behind the guest instead.
const phoneOffsets = [offsets[0], [-1.26, -3.3], [1.15, -1.4], [1, -3.1], ...offsets];

export function placeIdeas(
  ideas: RecentIdea[],
  floor: Floor,
  anchor: Vec3,
  phone = false,
  saved?: ReadonlyMap<number, Vec3>,
) {
  const candidates = phone ? phoneOffsets : offsets;
  const placed = new Map<number, Vec3>();
  const occupied: Vec3[] = [];

  // Keep already-anchored orbs at their world spots so feed polls, retirements,
  // room switches, reloads, and resizes do not shuffle existing orbs.
  if (saved?.size) {
    for (const idea of ideas) {
      const pos = saved.get(idea.number);
      if (!pos) continue;
      const [x, , z] = pos;
      if (
        Number.isFinite(x) && Number.isFinite(z)
        && canStand([x, anchor[1], z], floor)
        && occupied.every(([a, , b]) => Math.hypot(x - a, z - b) >= 0.8)
      ) {
        const anchored: Vec3 = [x, anchor[1] + 0.045, z];
        placed.set(idea.number, anchored);
        occupied.push(anchored);
      }
    }
  }

  for (const idea of ideas) {
    if (placed.has(idea.number)) continue;
    for (const [x, , z] of idea.origin ? [idea.origin, anchor] : [anchor]) {
      const offset = candidates.find(([dx, dz]) => canStand([x + dx, anchor[1], z + dz], floor)
        && occupied.every(([a, , b]) => Math.hypot(x + dx - a, z + dz - b) >= 0.8));
      if (offset) {
        const pos: Vec3 = [x + offset[0], anchor[1] + 0.045, z + offset[1]];
        placed.set(idea.number, pos);
        occupied.push(pos);
        break;
      }
    }
  }

  const spots: { idea: RecentIdea; position: Vec3 }[] = [];
  for (const idea of ideas) {
    const position = placed.get(idea.number);
    if (position) spots.push({ idea, position });
  }
  return spots;
}
