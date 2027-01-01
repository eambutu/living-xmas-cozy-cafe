import type { DeclineReason } from "./declineReason";

export const repository = "eambutu/living-xmas-cozy-cafe";
export const REPOSITORY_OWNER = repository.split("/")[0].trim().toLowerCase();

export function isRepositoryOwner(login: string | null | undefined): boolean {
  return typeof login === "string" && login.trim().toLowerCase() === REPOSITORY_OWNER;
}

export const repoUrl = "https://github.com/" + repository;
export const areas = ["AI Triage", "Rooms", "Social", "Cozy Gameplay", "Infra & Security", "Factory", "Other"] as const;

export interface RegressionAlert {
  headSha: string;
  affectedPrs: number[];
  affectedIssues: number[];
  affectedContributors: string[];
  files: string[];
  summary: string;
  updatedAt: string;
  url?: string;
}

export interface Change {
  number: number;
  title: string;
  state: "open" | "closed";
  merged: boolean;
  createdAt?: string;
  mergedAt?: string;
  closedAt?: string;
  stageChanges?: {
    stage: "Intake" | "Queued" | "Building" | "Open PR" | "Checks pending" | "Needs Fix" | "Checks canceled" | "Checks passed"
      | "Closed" | "Reopened";
    at: string;
  }[];
  author: string;
  /** Keep authorship for Mine, but don't credit automated or screened accounts. */
  hideAuthor?: boolean;
  /** Screened prompter display name inherited from a linked issue. */
  prompter?: string;
  hideIdeaPreview?: boolean;
  updatedAt: string;
  url: string;
  labels: string[];
  linkedIssues?: number[];
  draft?: boolean;
  checks?: "pending" | "running" | "failed" | "passed" | "cancelled" | "stale" | "not-found" | "merge-unconfirmed" | "unknown";
  conflicts?: boolean;
  regressionAlert?: RegressionAlert;
}

export interface AttentionQuestion {
  author: string;
  snippet: string;
  updatedAt: string;
  url?: string;
}

export interface DispatchStatus {
  kind: "sequenced" | "skipped" | "paused" | "building";
  summary: string;
  behindIssue?: number;
  updatedAt: string;
}

export interface FeedComment {
  id: number;
  author: string;
  body: string;
}

export interface CommentPage {
  comments: FeedComment[];
  more: boolean;
  hidden: boolean;
}

export interface RoadmapItem extends Change {
  requester?: string;
  /** Room slug where a visitor idea was submitted, when present and valid. */
  roomSlug?: string;
  /** Screened full visitor idea text extracted from the intake block. */
  ideaText?: string;
  attentionQuestion?: AttentionQuestion;
  dispatchStatus?: DispatchStatus;
  triageNote?: {
    author: string;
    snippet: string;
    url: string;
    hasQuestion?: boolean;
    guestReply?: boolean;
    requestExcerpt?: string;
    earlierRequest?: Pick<AttentionQuestion, "author" | "snippet">;
  };
  /** Why a Declined idea was closed: duplicate, superseded, rules, out of scope or not planned. */
  declineReason?: DeclineReason;
  area: typeof areas[number];
  status: "intake" | "In Progress" | "Queued" | "Shipped" | "Declined";
  dependsOn: number[];
}

export interface FactoryNetwork {
  humans: { id: string; name: string; count: number }[];
  nodes: {
    number: number;
    kind: "issue" | "pull";
    title: string;
    area: RoadmapItem["area"];
    stage: string;
    author?: string;
    human?: string;
    weight: number;
  }[];
  edges: (
    | { kind: "human"; from: string; to: number }
    | { kind: "agent"; from: number; to: number; relation: "links" | "depends" }
    | { kind: "agent"; from: number; to: RoadmapItem["area"]; relation: "area" }
    | { kind: "infra"; from: number; to: "ci" }
  )[];
  totals: { nodes: number; human: number; agent: number; infra: number };
  generatedAt: string;
}

export interface Prompter {
  name: string;
  ideas: number;
  declined: number;
  shipped: Pick<Change, "number" | "title">[];
}

export interface IntakeSafetyWindow {
  allow: number;
  review: number;
  block: number;
  topBlockReasons: { reasonCode: string; count: number }[];
}

export interface WorldFeed {
  intakeSafety?: Record<"24h" | "7d", IntakeSafetyWindow> | null;
  health?: {
    queueMinutes: number | null;
    mergeMinutes?: number;
    mergeBuckets?: number[];
    mergesPerHour: number;
    redMinutes: number | null;
    generatedAt?: string;
  };
  recentCi?: { passed: number; completed: number };
  pulls: Change[];
  issues: RoadmapItem[];
  samplePulls: boolean;
  sampleIssues: boolean;
}

function archived(number: number, title: string, updatedAt: string): Change {
  return {
    number, title, state: "closed", merged: true, mergedAt: updatedAt, updatedAt, author: "devin-ai-integration[bot]",
    url: repoUrl + "/pull/" + number, labels: [],
  };
}

// Samples never link fictional tickets to unrelated real issues.
function idea(number: number, title: string, area: RoadmapItem["area"], status: RoadmapItem["status"], ...dependsOn: number[]): RoadmapItem {
  return {
    number, title, area, status, dependsOn, state: status === "Shipped" ? "closed" : "open",
    merged: false, updatedAt: "", author: "sample", labels: [], url: repoUrl + "/issues",
  };
}

export const sampleFeed: WorldFeed = {
  samplePulls: true,
  pulls: [
    archived(40, "Center seated guests on their table and let friends see them look around", "2026-12-20T04:21:22Z"),
    archived(42, "Find guests across rooms, send private DMs and walk over to them", "2026-12-20T04:04:11Z"),
    archived(41, "Give Winter Kissaten menus and the HUD a printed cafe type palette", "2026-12-20T03:19:39Z"),
    archived(38, "Walk through paired doorways between the Tavern and Backroom Arcade", "2026-12-20T03:19:23Z"),
  ],
  sampleIssues: true,
  issues: [
    idea(12, "Open the rooftop observatory", "Rooms", "In Progress", 9),
    idea(15, "Send a shooting star to a friend", "Social", "Queued", 12),
    idea(19, "Make a wish over midnight cocoa", "Cozy Gameplay", "Queued", 12, 15),
    idea(9, "Synchronize the night sky", "Infra & Security", "Shipped"),
  ],
};
