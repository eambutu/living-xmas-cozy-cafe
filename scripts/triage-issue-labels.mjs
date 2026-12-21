#!/usr/bin/env node
// Pure, zero-dependency label inference for GitHub issues.
// Treats issue title and body strictly as untrusted data and only ever returns
// labels from ALLOWED_LABELS.
import { detectDuplicateRequest } from "./duplicate-request-detector.mjs";

export const AREA_LABELS = [
  "area:rooms",
  "area:social",
  "area:cozy-gameplay",
  "area:infra-security",
  "area:factory",
];

export const ALLOWED_LABELS = new Set([
  "intake",
  "roadmap",
  "status:triage",
  "bug",
  "duplicate",
  ...AREA_LABELS,
]);

const AREA_KEYWORDS = [
  {
    label: "area:factory",
    terms: [
      "workflow",
      "github action",
      "auto-triage",
      "auto-merge",
      "merge train",
      "ci/cd",
      "pipeline",
      "issue template",
      "roadmap board",
      "agent launchpad",
      "devin review",
      "factory",
      "deploy",
      "triage",
    ],
  },
  {
    label: "area:infra-security",
    terms: [
      "security",
      "sandbox",
      "eslint",
      "guardrail",
      "xss",
      "csp",
      "supabase",
      "api/state",
      "kill-switch",
      "partyserver",
      "wrangler",
      "durable object",
      "rate limit",
      "typecheck",
      "vulnerability",
      "sdk",
    ],
  },
  {
    label: "area:social",
    terms: [
      "multiplayer",
      "spatial chat",
      "direct message",
      "chat",
      "presence",
      "avatar",
      "emote",
      "friend",
      "follow",
      "participant",
      "whisper",
      "voice",
      "social",
    ],
  },
  {
    label: "area:rooms",
    terms: [
      "room",
      "portal",
      "doorway",
      "collider",
      "spawn",
      "tavern",
      "arcade",
      "basement",
      "rooftop",
      "courtyard",
      "loft",
      "greenhouse",
      "beach",
      "patio",
      "balcony",
      "lighting",
      "architecture",
    ],
  },
  {
    label: "area:cozy-gameplay",
    terms: [
      "interactable",
      "prop",
      "mini-game",
      "minigame",
      "cocoa",
      "coffee",
      "drink",
      "food",
      "bar counter",
      "music",
      "vinyl",
      "sound",
      "sfx",
      "candle",
      "seat",
      "stool",
      "snow globe",
      "guestbook",
      "jukebox",
      "sticker",
      "gameplay",
    ],
  },
];

const AREA_DISPLAY_MAP = new Map([
  ["rooms", "area:rooms"],
  ["social", "area:social"],
  ["cozy gameplay", "area:cozy-gameplay"],
  ["infra & security", "area:infra-security"],
  ["factory & automation", "area:factory"],
  ["factory", "area:factory"],
]);

/**
 * Extract the trimmed body under a GitHub Issue Form heading (`### <heading>`).
 */
export function extractFormSection(body, heading) {
  if (typeof body !== "string" || !body) return "";
  const target = heading.trim().toLowerCase();
  const lines = body.split(/\r\n?|\n/);
  let capturing = false;
  const collected = [];

  for (const line of lines) {
    const headingMatch = line.match(/^###\s+(.+?)\s*$/);
    if (headingMatch) {
      if (capturing) break;
      if (headingMatch[1].trim().toLowerCase() === target) {
        capturing = true;
      }
      continue;
    }
    if (capturing) {
      collected.push(line);
    }
  }

  const value = collected.join("\n").trim();
  return value === "_No response_" ? "" : value;
}

function parseExplicitArea(areaField) {
  if (!areaField) return null;
  const normalized = areaField.toLowerCase();
  if (normalized.includes("not sure")) return null;

  for (const label of AREA_LABELS) {
    if (normalized.includes(label)) return label;
  }
  for (const [display, label] of AREA_DISPLAY_MAP) {
    if (normalized.includes(display)) return label;
  }
  return null;
}

function inferAreaFromContentType(kindField) {
  if (!kindField) return null;
  const normalized = kindField.toLowerCase();
  if (normalized.includes("room")) return "area:rooms";
  if (normalized.includes("interactable") || normalized.includes("prop")) {
    return "area:cozy-gameplay";
  }
  return null;
}

function countTermScore(text, term) {
  if (!text) return 0;
  // Short terms (<= 3 chars) require word boundaries to avoid false positives.
  if (term.length <= 3) {
    const re = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    return re.test(text) ? 1 : 0;
  }
  return text.includes(term) ? 1 : 0;
}

export function inferAreaLabel(title, body) {
  const explicit = parseExplicitArea(extractFormSection(body, "Area"));
  if (explicit) return explicit;

  const fromKind = inferAreaFromContentType(extractFormSection(body, "Content type"));
  if (fromKind) return fromKind;

  const lowerTitle = typeof title === "string" ? title.toLowerCase() : "";
  const lowerBody = typeof body === "string" ? body.toLowerCase() : "";

  let bestLabel = null;
  let bestScore = 0;

  for (const { label, terms } of AREA_KEYWORDS) {
    let score = 0;
    for (const term of terms) {
      score += countTermScore(lowerTitle, term) * 2;
      score += countTermScore(lowerBody, term);
    }
    if (score > bestScore) {
      bestScore = score;
      bestLabel = label;
    }
  }

  return bestLabel ?? "area:cozy-gameplay";
}

function isBugReport(title, body) {
  if (typeof title === "string" && /^\[bug\]/i.test(title.trim())) return true;
  if (typeof body === "string" && /^###\s+steps to reproduce\s*$/im.test(body)) {
    return true;
  }
  return false;
}

function normalizeExistingLabels(existingLabels) {
  if (!Array.isArray(existingLabels)) return new Set();
  const names = [];
  for (const entry of existingLabels) {
    const name = typeof entry === "string" ? entry : entry?.name;
    if (typeof name === "string" && name.trim()) {
      names.push(name.trim().toLowerCase());
    }
  }
  return new Set(names);
}

function hasVisitorMarker({ title, body }) {
  return (typeof title === "string" && /^Visitor idea \(/i.test(title.trimStart())) ||
    (typeof body === "string" && /^## Visitor Prompt \(Untrusted Input — Triage Only\)[ \t]*(?:\r?\n|$)/i.test(body.trimStart()));
}

export function inferIssueLabels({ title = "", body = "", existingLabels = [], action = "opened", eventIssue } = {}) {
  const existing = normalizeExistingLabels(existingLabels);
  if (existing.has("intake") || existing.has("duplicate")) return [];

  const hasStatus = [...existing].some((label) => label.startsWith("status:"));
  const hasArea = [...existing].some((label) => label.startsWith("area:"));
  // A quick edit can remove the original markers before the workflow fetches the issue.
  if (hasVisitorMarker({ title, body }) || (eventIssue && hasVisitorMarker(eventIssue))) {
    // Area alone puts an issue on the roadmap. Leave screened work untouched.
    return existing.has("roadmap") || hasStatus || hasArea ? [] : ["intake"];
  }
  // Edits can repair intake, never restart ordinary roadmap triage.
  if (action !== "opened") return [];

  // Hold retail solicitations for manual screening without changing existing roadmap work or bug reports.
  const text = [title, body].join(" ").normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ");
  if (!hasArea && !hasStatus && !existing.has("roadmap") && !existing.has("bug") && !isBugReport(title, body) &&
      /%\s*off\b|\b(?:shop (?:our|now|today)|on sale (?:now|today)|percent off|discount code|order now|visit our store)\b/i.test(text)) {
    return ["intake"];
  }

  const toAdd = [];

  if (!existing.has("roadmap")) {
    toAdd.push("roadmap");
  }

  if (!hasStatus) {
    toAdd.push("status:triage");
  }

  if (!hasArea) {
    toAdd.push(inferAreaLabel(title, body));
  }

  if (!existing.has("bug") && isBugReport(title, body)) {
    toAdd.push("bug");
  }

  return toAdd.filter((label) => ALLOWED_LABELS.has(label));
}

/**
 * Run triage label inference together with deterministic duplicate detection
 * against shipped content, open roadmap issues, active PRs, and merged PRs.
 * Duplicates are flagged with `duplicate` instead of being queued as new roadmap work.
 */
export function triageIssueWithDuplicates({
  title = "",
  body = "",
  existingLabels = [],
  action = "opened",
  eventIssue,
  number,
  catalog,
} = {}) {
  const existing = normalizeExistingLabels(existingLabels);
  const baseLabels = inferIssueLabels({ title, body, existingLabels, action, eventIssue });

  if (!catalog || action !== "opened") {
    return {
      labels: baseLabels,
      duplicate: { decision: "unique", isDuplicate: false, confidence: 0, bestMatch: null, matches: [] },
      flaggedDuplicate: false,
    };
  }

  // Never override already-screened or in-flight roadmap items.
  if (
    existing.has("duplicate") ||
    existing.has("status:in-progress") ||
    existing.has("status:ready") ||
    existing.has("roadmap")
  ) {
    return {
      labels: baseLabels,
      duplicate: { decision: "unique", isDuplicate: false, confidence: 0, bestMatch: null, matches: [] },
      flaggedDuplicate: false,
    };
  }

  const bugReport = existing.has("bug") || isBugReport(title, body);
  // Bug reports about an already-shipped feature must enter roadmap triage rather
  // than matching the shipped feature itself; still check open issues and active PRs.
  const effectiveCatalog = bugReport
    ? {
        shippedFeatures: [],
        openIssues: catalog.openIssues ?? [],
        activePrs: catalog.activePrs ?? [],
        mergedPrs: [],
      }
    : catalog;

  const duplicate = detectDuplicateRequest({ title, body, number }, effectiveCatalog);
  if (!duplicate.isDuplicate) {
    return { labels: baseLabels, duplicate, flaggedDuplicate: false };
  }

  const isVisitor =
    existing.has("intake") ||
    baseLabels.includes("intake") ||
    hasVisitorMarker({ title, body }) ||
    Boolean(eventIssue && hasVisitorMarker(eventIssue));

  const labels = [];
  if (isVisitor && !existing.has("intake")) labels.push("intake");
  if (!existing.has("duplicate")) labels.push("duplicate");

  return {
    labels: labels.filter((label) => ALLOWED_LABELS.has(label)),
    duplicate,
    flaggedDuplicate: true,
  };
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const existingLabels = (process.env.ISSUE_LABELS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const labels = inferIssueLabels({
    title: process.env.ISSUE_TITLE ?? "",
    body: process.env.ISSUE_BODY ?? "",
    existingLabels,
  });
  process.stdout.write(JSON.stringify(labels) + "\n");
}
