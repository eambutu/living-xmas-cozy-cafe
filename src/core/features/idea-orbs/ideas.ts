import { cleanIdeaTitle } from "@/sdk/factoryNotifications";
import { prompterName } from "@/sdk/intake";
import type { Vec3 } from "@/sdk/types";
import type { WorldFeed } from "@/sdk/worldFeed";
import { canStand, type Floor } from "../../floor";

export const orbLimit = 4;
const lifetime = 60 * 60_000;

export function formatIdeaAge(ageMs: number): string {
  if (!Number.isFinite(ageMs) || ageMs < 1000) return "just now";
  const seconds = Math.floor(ageMs / 1000);
  if (seconds < 60) return seconds === 1 ? "1 second ago" : `${seconds} seconds ago`;
  const minutes = Math.floor(seconds / 60);
  return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
}

export interface RecentIdea {
  number: number;
  text: string;
  fullText?: string;
  by: string;
  created: number;
  origin?: Vec3;
}

// A wisp is just an animation. Never infer authorship from the nearby avatar
// or display guest-supplied room event data as a public submission.
export function recentIdeas(feed: WorldFeed, local: RecentIdea[], now: number) {
  const ideas = new Map(local.map(idea => [idea.number, idea]));
  if (!feed.sampleIssues) {
    for (const issue of feed.issues) {
      const preview = ideas.get(issue.number);
      ideas.delete(issue.number);
      if (!issue.labels.includes("intake") || issue.hideIdeaPreview || issue.status === "Declined" ||
          issue.labels.some(label => /^(invalid|review:needed)$/i.test(label)) ||
          !issue.createdAt) continue;
      const text = cleanIdeaTitle(issue.title).trim();
      if (!text || text === issue.title) continue;
      const fullText = issue.ideaText ?? preview?.fullText;
      ideas.set(issue.number, {
        number: issue.number, text,
        ...(fullText ? { fullText } : {}),
        created: Date.parse(issue.createdAt),
        by: preview?.by ?? prompterName(issue.requester, issue.hideAuthor ? undefined : issue.author) ?? "Guest",
        origin: preview?.origin,
      });
    }
  }
  return [...ideas.values()]
    .filter(idea => idea.created <= now && now - idea.created < lifetime)
    .sort((a, b) => b.created - a.created || b.number - a.number)
    .slice(0, orbLimit);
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

export function placeIdeas(ideas: RecentIdea[], floor: Floor, anchor: Vec3, phone = false) {
  const candidates = phone ? phoneOffsets : offsets;
  const spots: { idea: RecentIdea; position: Vec3 }[] = [];
  for (const idea of ideas) {
    for (const [x, , z] of idea.origin ? [idea.origin, anchor] : [anchor]) {
      const offset = candidates.find(([dx, dz]) => canStand([x + dx, anchor[1], z + dz], floor) &&
        spots.every(({ position: [a, , b] }) => Math.hypot(x + dx - a, z + dz - b) >= 0.8));
      if (offset) {
        spots.push({ idea, position: [x + offset[0], anchor[1] + 0.045, z + offset[1]] });
        break;
      }
    }
  }
  return spots;
}
