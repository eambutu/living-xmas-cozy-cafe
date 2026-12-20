import { repoUrl, repository, type Change, type RoadmapItem } from "@/sdk/worldFeed";

function clean(value: unknown, limit: number) {
  return typeof value === "string"
    ? value.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, limit)
    : "";
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

// Screen public titles before they reach either the canvas or the menu.
const promotion = /https?:\/\/|www\.|discord\.gg\/|t\.me\/|\b(?:buy now|promo code|(?:buy|free) (?:bitcoin|btc|crypto|ethereum)|online casino|limited time offer)\b/i;
const adult = /\b(?:nsfw|xxx|porn(?:ography)?|onlyfans|nudes?|adult content)\b/i;

function parse(row: Record<string, unknown>, kind: "pull" | "issues"): Change | null {
  const { number, state, user, updated_at } = row;
  const title = clean(row.title, 256);
  const normalized = title.normalize("NFKC");
  if (promotion.test(normalized) || adult.test(normalized)) return null;
  if (!title || typeof number !== "number" || !Number.isSafeInteger(number) || number <= 0 ||
      (state !== "open" && state !== "closed") || typeof updated_at !== "string" || !Number.isFinite(Date.parse(updated_at))) {
    return null;
  }
  return {
    number, title, state, merged: kind === "pull" && state === "closed" && !!row.merged_at,
    author: (record(user) && clean(user.login, 64)) || "ghost",
    updatedAt: new Date(updated_at).toISOString(),
    url: repoUrl + "/" + kind + "/" + number,
    labels: Array.isArray(row.labels)
      ? row.labels.map(label => clean(record(label) ? label.name : label, 50)).filter(Boolean)
      : [],
  };
}

const trustedAssociations = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const triagedLabel = (label: string) => label === "roadmap" || label.startsWith("area:");
const linkedIssueRef = /\b(?:clos(?:e|es|ed)|fix(?:es|ed)?|resolv(?:e|es|ed)|part\s+of)\s*:?\s*(?:([a-z0-9_.-]+\/[a-z0-9_.-]+))?#(\d+)\b/gi;

function parseLinkedIssues(body: unknown, selfNumber: number): number[] {
  if (typeof body !== "string") return [];
  const visible = body.replace(/<!--[\s\S]*?-->/g, "");
  const sameRepo = repository.toLowerCase();
  const linked = new Set<number>();
  for (const match of visible.matchAll(linkedIssueRef)) {
    const targetRepo = match[1];
    if (targetRepo && targetRepo.toLowerCase() !== sameRepo) continue;
    const n = Number(match[2]);
    if (Number.isSafeInteger(n) && n > 0 && n !== selfNumber) linked.add(n);
  }
  return Array.from(linked);
}

export function parsePull(row: unknown): Change[] {
  const item = record(row) && parse(row, "pull");
  if (!item || !(item.merged || item.state === "open")) return [];
  const association = typeof row.author_association === "string" && trustedAssociations.has(row.author_association);
  // Branches pushed directly to the main repository require write access
  // (including maintainer-installed coding agents whose author_association is CONTRIBUTOR).
  const sameRepo = record(row.head) && record(row.head.repo)
    && typeof row.head.repo.full_name === "string"
    && row.head.repo.full_name.toLowerCase() === repository.toLowerCase();
  const triaged = item.labels.some(label => triagedLabel(label.toLowerCase()));
  if (!item.merged && !association && !sameRepo && !triaged) return [];
  const linkedIssues = parseLinkedIssues(row.body, item.number);
  return [linkedIssues.length ? { ...item, linkedIssues } : item];
}

const groups = new Map<string, RoadmapItem["area"]>([
  ["area:rooms", "Rooms"], ["area:social", "Social"],
  ["area:cozy-gameplay", "Cozy Gameplay"], ["area:infra-security", "Infra & Security"],
]);

export function parseIssue(row: unknown): RoadmapItem[] {
  if (!record(row) || "pull_request" in row) return [];
  const item = parse(row, "issues");
  if (!item) return [];
  const labels = item.labels.map(label => label.toLowerCase());
  const area = labels.map(label => groups.get(label)).find(Boolean);
  // A new proposal only joins the public roadmap once it has been triaged.
  if (!area && !labels.includes("roadmap")) return [];
  if (item.state === "closed" && (row.state_reason === "not_planned" || row.state_reason === "duplicate")) return [];
  const status = item.state === "closed" ? "Shipped" : labels.includes("status:in-progress") ? "In Progress" : "Queued";
  const dependencies = new Set<number>();
  if (typeof row.body === "string") {
    const listMarker = /^(?:[-*+]|\d+[.)])\s+(?:\[[ x]\]\s+)?/i;
    const dependencyLine = /^depends on\s*:?\s*(#\d+(?:\s*,\s*#\d+)*)\s*\.?$/i;
    for (const line of row.body.split(/\r\n?|\n/)) {
      const match = line.trim().replace(listMarker, "").match(dependencyLine);
      if (!match) continue;
      for (const id of match[1].match(/\d+/g) ?? []) {
        const n = Number(id);
        if (Number.isSafeInteger(n) && n > 0 && n !== item.number) dependencies.add(n);
      }
    }
  }
  return [{ ...item, area: area ?? "Other", status, dependsOn: Array.from(dependencies) }];
}
