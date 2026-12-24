import { cleanIdeaTitle } from "@/sdk/factoryNotifications";
import { prompterName } from "@/sdk/intake";
import type { Vec3 } from "@/sdk/types";
import type { WorldFeed } from "@/sdk/worldFeed";
import { canStand, type Floor } from "../../floor";

export const orbLimit = 4;
const lifetime = 60 * 60_000;

export interface RecentIdea {
  number: number;
  text: string;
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
      if (!issue.labels.includes("intake") || issue.status === "Declined" ||
          issue.labels.some(label => /^(invalid|review:needed)$/i.test(label)) ||
          !issue.createdAt) continue;
      const text = cleanIdeaTitle(issue.title).trim();
      if (!text || text === issue.title) continue;
      ideas.set(issue.number, {
        number: issue.number, text, created: Date.parse(issue.createdAt),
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

export function placeIdeas(ideas: RecentIdea[], floor: Floor, anchor: Vec3) {
  const spots: { idea: RecentIdea; position: Vec3 }[] = [];
  for (const idea of ideas) {
    const [x, y, z] = idea.origin ?? anchor;
    for (const [dx, dz] of offsets) {
      const position: Vec3 = [x + dx, y + 0.045, z + dz];
      if (!canStand(position, floor) || spots.some(({ position: [a, , b] }) =>
        Math.hypot(position[0] - a, position[2] - b) < 0.8)) continue;
      spots.push({ idea, position });
      break;
    }
  }
  return spots;
}
