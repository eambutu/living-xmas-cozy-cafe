#!/usr/bin/env node
// Pure, zero-dependency detector for PRs that may revert or regress another
// contributor's recently merged work on main.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { regressionCheck } from "./review-gate.cjs";

export const REGRESSION_ALERT_PREFIX = "<!-- pr-regression-alert:v1 ";
export const REGRESSION_ALERT_SUFFIX = " -->";
export const REGRESSION_RESOLVED_MARKER = "<!-- pr-regression-alert:resolved -->";
export const REGRESSION_LABEL = "needs-regression-check";

const DEFAULT_LOOKBACK_COMMITS = 25;
const DEFAULT_LOOKBACK_DAYS = 14;
const TRUSTED_ISSUE_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const TRUSTED_ISSUE_BOTS = new Set(["devin-ai-integration[bot]", "github-actions[bot]"]);

const IGNORED_FILES = new Set([
  "src/generated-content.ts",
  "src/generated-content-loaders.ts",
  "src/generated-slugs.ts",
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
]);

const BOILERPLATE_LINES = new Set([
  '"use client";',
  "'use client';",
  "return;",
  "return null;",
  "break;",
  "continue;",
  "else {",
  "} else {",
  "try {",
  "} catch {",
  "} finally {",
]);

const PUBLIC_HANDLE_RE = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;
const LINKED_ISSUE_RE = /\b(?:clos(?:e|es|ed)|fix(?:es|ed)?|resolv(?:e|es|ed)|part\s+of)\s*:?\s*(?:([a-z0-9_.-]+\/[a-z0-9_.-]+))?#(\d+)\b/gi;
const PR_NUMBER_IN_SUBJECT_RE = /\(#(\d+)\)\s*$/;
const REVERT_TITLE_RE = /^revert\s+"(.+)"$/i;

export function isBotLogin(login) {
  if (typeof login !== "string" || !login.trim()) return false;
  const lower = login.trim().toLowerCase();
  return lower.endsWith("[bot]") || lower === "devin-ai-integration" || lower === "github-actions" || lower === "cozy-tavern-bot";
}

export function isIgnoredPath(filePath) {
  if (!filePath || typeof filePath !== "string") return true;
  if (IGNORED_FILES.has(filePath)) return true;
  if (filePath.endsWith(".snap")) return true;
  return false;
}

export function normalizeLine(line) {
  return String(line ?? "").trim().replace(/\s+/g, " ");
}

export function isSubstantiveLine(line) {
  const normalized = normalizeLine(line);
  if (normalized.length < 4) return false;
  if (BOILERPLATE_LINES.has(normalized)) return false;
  if (/^[\s{}()[\];,.:/\\*+-]+$/.test(normalized)) return false;
  if (/^\/\/\s*$/.test(normalized) || /^\/\*$/.test(normalized) || /^\*\/$/.test(normalized)) return false;
  return true;
}

export function parseLinkedIssues(text, repository = "", selfNumber = 0) {
  if (typeof text !== "string" || !text) return [];
  const visible = text.replace(/<!--[\s\S]*?-->/g, "");
  const sameRepo = repository.toLowerCase();
  const linked = new Set();
  for (const match of visible.matchAll(LINKED_ISSUE_RE)) {
    const targetRepo = match[1];
    if (targetRepo && sameRepo && targetRepo.toLowerCase() !== sameRepo) continue;
    const num = Number(match[2]);
    if (Number.isSafeInteger(num) && num > 0 && num !== selfNumber) linked.add(num);
  }
  return Array.from(linked);
}

export function parsePrNumberFromSubject(subject) {
  if (typeof subject !== "string") return null;
  const match = subject.trim().match(PR_NUMBER_IN_SUBJECT_RE);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

export function parseRequesterHandleFromIssueBody(body) {
  if (typeof body !== "string" || !body) return null;
  const match = body.match(/Requested by:\s*([^\r\n]{1,150})/);
  if (!match) return null;
  const fields = match[1].split(" · ");
  for (const field of fields) {
    if (field.startsWith("GitHub ")) {
      const handle = field.slice(7).trim();
      if (PUBLIC_HANDLE_RE.test(handle)) return handle;
    }
  }
  return null;
}

export function parseLoginFromEmail(email) {
  if (typeof email !== "string") return null;
  const match = email.trim().match(/^(?:\d+\+)?([a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}(?:\[bot\])?)@users\.noreply\.github\.com$/i);
  return match ? match[1] : null;
}

export function parseUnifiedDiff(diffText) {
  const files = new Map();
  if (typeof diffText !== "string" || !diffText) return files;

  let current = null;
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      const match = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      const oldPath = match ? match[1] : null;
      const filePath = match ? match[2] : null;
      if (filePath) {
        current = { path: filePath, oldPath: oldPath && oldPath !== filePath ? oldPath : null, status: "modified", addedLines: [], removedLines: [] };
        files.set(filePath, current);
      } else {
        current = null;
      }
      continue;
    }
    if (!current) continue;
    if (line.startsWith("new file mode ")) {
      current.status = "added";
      continue;
    }
    if (line.startsWith("deleted file mode ")) {
      current.status = "deleted";
      continue;
    }
    if (line.startsWith("rename from ")) {
      current.status = "renamed";
      current.oldPath = line.slice("rename from ".length).trim();
      continue;
    }
    if (line.startsWith("rename to ")) {
      current.status = "renamed";
      continue;
    }
    if (line.startsWith("Binary files ")) {
      current.addedLines = [];
      current.removedLines = [];
      continue;
    }
    if (line.startsWith("+++ ") || line.startsWith("--- ") || line.startsWith("@@ ")) {
      continue;
    }
    if (line.startsWith("+")) {
      current.addedLines.push(line.slice(1));
    } else if (line.startsWith("-")) {
      current.removedLines.push(line.slice(1));
    }
  }
  return files;
}

function buildLineCounts(lines) {
  const counts = new Map();
  let total = 0;
  for (const line of lines) {
    if (!isSubstantiveLine(line)) continue;
    const key = normalizeLine(line);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    total += 1;
  }
  return { counts, total };
}

function subtractLineCounts(source, toSubtract) {
  const counts = new Map();
  let total = 0;
  for (const [key, count] of source.counts.entries()) {
    const net = count - (toSubtract.counts.get(key) ?? 0);
    if (net > 0) {
      counts.set(key, net);
      total += net;
    }
  }
  return { counts, total };
}

function countMapOverlap(sourceCounts, targetCounts) {
  let matched = 0;
  for (const [key, count] of sourceCounts.entries()) {
    const target = targetCounts.get(key) ?? 0;
    if (target > 0) {
      matched += Math.min(count, target);
    }
  }
  return matched;
}

export function isSameContributorWork(prMeta, commitMeta) {
  const prIssues = new Set(prMeta.linkedIssues ?? []);
  const commitIssues = commitMeta.linkedIssues ?? [];
  for (const issueNumber of commitIssues) {
    if (prIssues.has(issueNumber)) return true;
  }

  const prAuthor = (prMeta.author || "").trim().toLowerCase();
  const commitAuthor = (commitMeta.author || "").trim().toLowerCase();
  const commitContributors = (commitMeta.contributors ?? []).map((c) => c.trim().toLowerCase()).filter(Boolean);

  if (prAuthor && !isBotLogin(prAuthor)) {
    if (commitAuthor && commitAuthor === prAuthor) return true;
    if (commitContributors.includes(prAuthor)) return true;
  }

  const prContributors = new Set(
    (prMeta.contributors ?? []).map((c) => c.trim().toLowerCase()).filter(Boolean),
  );
  const prRequester = (prMeta.requesterHandle || "").trim().toLowerCase();
  if (prRequester) prContributors.add(prRequester);
  if (prAuthor && !isBotLogin(prAuthor)) prContributors.add(prAuthor);

  for (const contributor of prContributors) {
    if (commitAuthor && commitAuthor === contributor) return true;
    if (commitContributors.includes(contributor)) return true;
  }

  return false;
}

export function compareDiffsForRegression(prDiff, commitDiff, options = {}) {
  const deletedAddedFiles = [];
  const fileMatches = [];
  let totalRevertedAdded = 0;
  let totalRestoredDeleted = 0;

  for (const [filePath, prFile] of prDiff.entries()) {
    if (isIgnoredPath(filePath)) continue;
    const commitFile = (prFile.oldPath ? commitDiff.get(prFile.oldPath) : undefined) ?? commitDiff.get(filePath);
    if (!commitFile) continue;

    if (commitFile.status === "added" && prFile.status === "deleted") {
      deletedAddedFiles.push(filePath);
      fileMatches.push({
        file: filePath,
        deletedAddedFile: true,
        revertedAdded: 0,
        restoredDeleted: 0,
        revertedRatio: 1,
      });
      continue;
    }

    const commitRawAdded = buildLineCounts(commitFile.addedLines);
    const commitRawRemoved = buildLineCounts(commitFile.removedLines);
    const commitAdded = subtractLineCounts(commitRawAdded, commitRawRemoved);
    const commitRemoved = subtractLineCounts(commitRawRemoved, commitRawAdded);

    const prRawAdded = buildLineCounts(prFile.addedLines);
    const prRawRemoved = buildLineCounts(prFile.removedLines);
    const prNetRemoved = subtractLineCounts(prRawRemoved, prRawAdded);
    const prNetAdded = subtractLineCounts(prRawAdded, prRawRemoved);

    const revertedAdded = commitAdded.total > 0 ? countMapOverlap(prNetRemoved.counts, commitAdded.counts) : 0;
    const restoredDeleted = commitRemoved.total > 0 ? countMapOverlap(prNetAdded.counts, commitRemoved.counts) : 0;
    const revertedRatio = commitAdded.total > 0 ? revertedAdded / commitAdded.total : 0;

    const triggered =
      revertedAdded >= 6 ||
      (revertedAdded >= 3 && revertedRatio >= 0.35) ||
      restoredDeleted >= 3 ||
      (revertedAdded >= 2 && restoredDeleted >= 2) ||
      (revertedAdded >= 1 && restoredDeleted >= 1 && revertedRatio === 1);

    if (triggered) {
      totalRevertedAdded += revertedAdded;
      totalRestoredDeleted += restoredDeleted;
      fileMatches.push({
        file: filePath,
        deletedAddedFile: false,
        revertedAdded,
        restoredDeleted,
        revertedRatio: Number(revertedRatio.toFixed(2)),
      });
    }
  }

  let explicitRevert = false;
  if (typeof options.prTitle === "string" && typeof options.commitSubject === "string") {
    const revertMatch = options.prTitle.trim().match(REVERT_TITLE_RE);
    if (revertMatch) {
      const inner = revertMatch[1].trim().toLowerCase();
      const subject = options.commitSubject.trim().toLowerCase();
      if (inner && (subject === inner || (options.commitPrNumber && inner.includes(`(#${options.commitPrNumber})`)))) {
        explicitRevert = true;
      }
    }
  }

  const matched = deletedAddedFiles.length > 0 || fileMatches.length > 0 || explicitRevert;
  return {
    matched,
    explicitRevert,
    deletedAddedFiles,
    fileMatches,
    totalRevertedAdded,
    totalRestoredDeleted,
  };
}

export function detectRegressions({ pr, prDiff, recentCommits }) {
  const hits = [];
  for (const commit of recentCommits) {
    if (commit.prNumber && pr.number && commit.prNumber === pr.number) continue;
    if (isSameContributorWork(pr, commit)) continue;
    const evidence = compareDiffsForRegression(prDiff, commit.diff, {
      prTitle: pr.title,
      commitSubject: commit.subject,
      commitPrNumber: commit.prNumber,
    });
    if (!evidence.matched) continue;
    hits.push({
      commitSha: commit.sha,
      prNumber: commit.prNumber ?? null,
      subject: commit.subject,
      author: commit.author ?? null,
      linkedIssues: commit.linkedIssues ?? [],
      contributors: commit.contributors ?? [],
      evidence,
    });
  }
  return hits;
}

export function buildRegressionAlertPayload({ headSha, hits }) {
  const affectedPrs = [];
  const affectedIssues = [];
  const affectedContributors = [];
  const files = [];
  const seenPrs = new Set();
  const seenIssues = new Set();
  const seenContributors = new Set();
  const seenFiles = new Set();

  for (const hit of hits) {
    if (hit.prNumber && !seenPrs.has(hit.prNumber)) {
      seenPrs.add(hit.prNumber);
      affectedPrs.push(hit.prNumber);
    }
    for (const issueNumber of hit.linkedIssues ?? []) {
      if (Number.isSafeInteger(issueNumber) && issueNumber > 0 && !seenIssues.has(issueNumber)) {
        seenIssues.add(issueNumber);
        affectedIssues.push(issueNumber);
      }
    }
    for (const contributor of hit.contributors ?? []) {
      const clean = String(contributor ?? "").trim();
      const lower = clean.toLowerCase();
      if (clean && !isBotLogin(clean) && PUBLIC_HANDLE_RE.test(clean) && !seenContributors.has(lower)) {
        seenContributors.add(lower);
        affectedContributors.push(clean);
      }
    }
    for (const match of hit.evidence.fileMatches ?? []) {
      if (!seenFiles.has(match.file)) {
        seenFiles.add(match.file);
        files.push(match.file);
      }
    }
  }

  const prText = affectedPrs.slice(0, 3).map((n) => `#${n}`).join(", ");
  const fileText = files.slice(0, 2).join(", ");
  const summary = [
    prText ? `May revert changes from ${prText}` : "May revert recently merged changes",
    fileText ? `in ${fileText}` : "",
    "— comment before it merges.",
  ].filter(Boolean).join(" ").slice(0, 160);

  return {
    headSha,
    affectedCommits: hits.map(hit => hit.commitSha),
    affectedPrs: affectedPrs.slice(0, 10),
    affectedIssues: affectedIssues.slice(0, 10),
    affectedContributors: affectedContributors.slice(0, 10),
    files: files.slice(0, 8),
    summary,
  };
}

function regressionMarker(payload) {
  const safeJson = JSON.stringify(payload).replace(/-->/g, "--\\u003e");
  return `${REGRESSION_ALERT_PREFIX}${safeJson}${REGRESSION_ALERT_SUFFIX}`;
}

export function formatRegressionComment(payload, hits) {
  const marker = regressionMarker(payload);
  const mentions = payload.affectedContributors.map((handle) => `@${handle}`).join(", ");
  const lines = [
    marker,
    "### Possible Regression of Recently Merged Work",
    "",
    "This PR modifies or removes lines from recently merged work by another contributor. Auto-merge is paused until an affected contributor or maintainer comments on this PR to confirm or resolve it.",
    "",
  ];
  for (const hit of hits.slice(0, 5)) {
    const ref = hit.prNumber ? `PR #${hit.prNumber}` : `commit \`${hit.commitSha.slice(0, 7)}\``;
    const issues = hit.linkedIssues.length ? ` (issues: ${hit.linkedIssues.map((n) => `#${n}`).join(", ")})` : "";
    const details = [];
    if (hit.evidence.deletedAddedFiles.length) {
      details.push(`deletes newly added file(s): ${hit.evidence.deletedAddedFiles.map((f) => `\`${f}\``).join(", ")}`);
    }
    if (hit.evidence.totalRevertedAdded > 0) {
      details.push(`removes ${hit.evidence.totalRevertedAdded} recently added line(s)`);
    }
    if (hit.evidence.totalRestoredDeleted > 0) {
      details.push(`restores ${hit.evidence.totalRestoredDeleted} recently removed line(s)`);
    }
    if (hit.evidence.explicitRevert) {
      details.push("explicitly reverts this commit");
    }
    const touchedFiles = hit.evidence.fileMatches.slice(0, 4).map((m) => `\`${m.file}\``).join(", ");
    lines.push(`- **${ref}**${issues}: ${details.join("; ")}${touchedFiles ? ` in ${touchedFiles}` : ""}`);
  }
  lines.push("");
  if (mentions) {
    lines.push(`**Action needed:** ${mentions} — please comment on this PR to confirm whether this change is safe to merge or needs adjustments.`);
  } else {
    lines.push("**Action needed:** Affected contributor or maintainer — please comment on this PR to confirm whether this change is safe to merge or needs adjustments.");
  }
  return lines.join("\n");
}

function runGit(args) {
  return execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
}

function readRecentCommitsFromGit(baseSha, { lookbackCommits, lookbackDays, repository }) {
  const sinceDate = new Date(Date.now() - lookbackDays * 24 * 60 * 60_000).toISOString();
  const format = "%H%x1f%an%x1f%ae%x1f%cI%x1f%s%x1f%b%x1e";
  const raw = runGit([
    "log",
    "--first-parent",
    `-n`,
    String(lookbackCommits),
    `--since=${sinceDate}`,
    `--format=${format}`,
    baseSha,
  ]);
  const commits = [];
  for (const record of raw.split("\x1e")) {
    const trimmed = record.trim();
    if (!trimmed) continue;
    const [sha, authorName, authorEmail, committedAt, subject, body = ""] = trimmed.split("\x1f");
    if (!sha || !subject) continue;
    const prNumber = parsePrNumberFromSubject(subject);
    const linkedIssues = parseLinkedIssues(body, repository, prNumber ?? 0);
    const login = parseLoginFromEmail(authorEmail) || (PUBLIC_HANDLE_RE.test(authorName) ? authorName : null);
    const contributors = login && !isBotLogin(login) ? [login] : [];
    const diffText = runGit(["show", "--no-color", "-M", "-U0", "--format=", sha]);
    commits.push({
      sha,
      prNumber,
      subject,
      body,
      committedAt,
      author: login,
      linkedIssues,
      contributors,
      diff: parseUnifiedDiff(diffText),
    });
  }
  return commits;
}

async function githubRequest(path, token, { method = "GET", body } = {}) {
  const url = `https://api.github.com/${path}`;
  const response = await fetch(url, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "living-xmas-cozy-cafe-regression-check",
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`GitHub API ${method} ${path} failed (${response.status}): ${text.slice(0, 200)}`);
  }
  if (response.status === 204) return null;
  return response.json();
}

export function isTrustedIssueCreator(issueData) {
  if (!issueData || typeof issueData !== "object") return false;
  const assoc = typeof issueData.author_association === "string" ? issueData.author_association.toUpperCase() : "";
  if (TRUSTED_ISSUE_ASSOCIATIONS.has(assoc)) return true;
  const login = typeof issueData.user?.login === "string" ? issueData.user.login.toLowerCase() : "";
  return TRUSTED_ISSUE_BOTS.has(login);
}

async function enrichPrMetaFromGitHub(prMeta, repository, token) {
  if (!token || !repository || !prMeta.linkedIssues?.length) return prMeta;
  const contributors = new Set(prMeta.contributors ?? []);
  for (const issueNumber of prMeta.linkedIssues.slice(0, 2)) {
    try {
      const issueData = await githubRequest(`repos/${repository}/issues/${issueNumber}`, token);
      if (isTrustedIssueCreator(issueData)) {
        const handle = parseRequesterHandleFromIssueBody(issueData?.body || "");
        if (handle) contributors.add(handle);
      }
      const issueAuthor = issueData?.user?.login;
      if (typeof issueAuthor === "string" && !isBotLogin(issueAuthor) && PUBLIC_HANDLE_RE.test(issueAuthor)) {
        contributors.add(issueAuthor);
      }
    } catch {
      // Best-effort enrichment.
    }
  }
  return {
    ...prMeta,
    contributors: Array.from(contributors),
  };
}

async function enrichHitFromGitHub(hit, repository, token) {
  if (!token || !repository) return hit;
  const linkedIssues = new Set(hit.linkedIssues);
  const contributors = new Set(hit.contributors);
  let author = hit.author;

  if (hit.prNumber) {
    try {
      const prData = await githubRequest(`repos/${repository}/pulls/${hit.prNumber}`, token);
      const prAuthor = prData?.user?.login;
      if (typeof prAuthor === "string" && prAuthor) {
        author = prAuthor;
        if (!isBotLogin(prAuthor) && PUBLIC_HANDLE_RE.test(prAuthor)) {
          contributors.add(prAuthor);
        }
      }
      for (const issueNumber of parseLinkedIssues(prData?.body || "", repository, hit.prNumber)) {
        linkedIssues.add(issueNumber);
      }
    } catch {
      // Best-effort enrichment.
    }
  }

  for (const issueNumber of Array.from(linkedIssues).slice(0, 3)) {
    try {
      const issueData = await githubRequest(`repos/${repository}/issues/${issueNumber}`, token);
      if (isTrustedIssueCreator(issueData)) {
        const handle = parseRequesterHandleFromIssueBody(issueData?.body || "");
        if (handle) contributors.add(handle);
      }
      const issueAuthor = issueData?.user?.login;
      if (typeof issueAuthor === "string" && !isBotLogin(issueAuthor) && PUBLIC_HANDLE_RE.test(issueAuthor)) {
        contributors.add(issueAuthor);
      }
    } catch {
      // Best-effort enrichment.
    }
  }

  return {
    ...hit,
    author,
    linkedIssues: Array.from(linkedIssues),
    contributors: Array.from(contributors),
  };
}

async function listPrComments(repository, prNumber, token) {
  const all = [];
  for (let page = 1; ; page += 1) {
    const batch = await githubRequest(
      `repos/${repository}/issues/${prNumber}/comments?per_page=100&page=${page}`,
      token,
    );
    if (!Array.isArray(batch)) throw new Error("Unable to read PR comment history");
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

export async function syncPrCommentAndLabel({ repository, prNumber, headSha, hits, token }) {
  const comments = await listPrComments(repository, prNumber, token);
  let existingIndex = -1;
  for (let i = comments.length - 1; i >= 0; i -= 1) {
    const c = comments[i];
    if (
      c?.user?.login === "github-actions[bot]" &&
      typeof c?.body === "string" &&
      (c.body.includes(REGRESSION_ALERT_PREFIX) || c.body.includes(REGRESSION_RESOLVED_MARKER))
    ) {
      existingIndex = i;
      break;
    }
  }
  const existing = existingIndex >= 0 ? comments[existingIndex] : null;

  const payload = buildRegressionAlertPayload({ headSha, hits });
  const previous = existing && regressionCheck(comments);
  // Preserve the response only for work the contributor already reviewed.
  const satisfied = hits.length > 0 && previous?.resolved && previous.comment === existing &&
    hits.every(hit => Array.isArray(previous.payload.affectedCommits)
      ? previous.payload.affectedCommits.includes(hit.commitSha)
      : hit.prNumber && previous.payload.affectedPrs?.includes(hit.prNumber)) &&
    ["affectedPrs", "affectedIssues", "affectedContributors", "files"].every(key =>
      payload[key].every(value => Array.isArray(previous.payload[key]) && previous.payload[key].includes(value)));
  if (!hits.length || satisfied) {
    if (satisfied && previous.payload.headSha !== headSha) {
      // Update the existing marker without a new mention. Keep evaluating actual
      // replies since the original alert, including any subsequent objection.
      const marker = regressionMarker({
        ...previous.payload, headSha, alertedAt: previous.alertedAt, reviewedRevision: previous.reviewedRevision,
      });
      await githubRequest(`repos/${repository}/issues/comments/${existing.id}`, token, {
        method: "PATCH",
        body: { body: marker + "\nRegression check satisfied for the previously flagged work." },
      });
    } else if (!hits.length && existing && existing.body.includes(REGRESSION_ALERT_PREFIX)) {
      const body = `${REGRESSION_RESOLVED_MARKER}\nPrevious regression check cleared on \`${headSha.slice(0, 7)}\`.`;
      await githubRequest(`repos/${repository}/issues/comments/${existing.id}`, token, {
        method: "PATCH",
        body: { body },
      });
    }
    try {
      await githubRequest(`repos/${repository}/issues/${prNumber}/labels/${encodeURIComponent(REGRESSION_LABEL)}`, token, {
        method: "DELETE",
      });
    } catch {
      // Label was not present or permissions do not allow removing it.
    }
    return null;
  }

  const body = formatRegressionComment(payload, hits);
  const buriedInHistory = existing && comments.length - 1 - existingIndex >= 90;
  if (existing && !buriedInHistory) {
    await githubRequest(`repos/${repository}/issues/comments/${existing.id}`, token, {
      method: "PATCH",
      body: { body },
    });
  } else {
    if (existing && buriedInHistory) {
      try {
        await githubRequest(`repos/${repository}/issues/comments/${existing.id}`, token, {
          method: "DELETE",
        });
      } catch {
        // Non-fatal if old bot comment cannot be deleted.
      }
    }
    await githubRequest(`repos/${repository}/issues/${prNumber}/comments`, token, {
      method: "POST",
      body: { body },
    });
  }

  try {
    await githubRequest(`repos/${repository}/labels`, token, {
      method: "POST",
      body: {
        name: REGRESSION_LABEL,
        color: "912f27",
        description: "PR may regress recently merged work; waiting for contributor comment",
      },
    });
  } catch {
    // Label likely already exists.
  }
  try {
    await githubRequest(`repos/${repository}/issues/${prNumber}/labels`, token, {
      method: "POST",
      body: { labels: [REGRESSION_LABEL] },
    });
  } catch {
    // Non-fatal if label cannot be applied.
  }

  return payload;
}

function parseCliArgs(argv) {
  const args = {
    baseSha: "",
    headSha: "",
    prNumber: 0,
    prAuthor: "",
    prTitle: "",
    prBodyFile: "",
    repository: process.env.GITHUB_REPOSITORY || "",
    lookbackCommits: DEFAULT_LOOKBACK_COMMITS,
    lookbackDays: DEFAULT_LOOKBACK_DAYS,
    postPrComment: false,
  };
  for (const arg of argv) {
    if (arg.startsWith("--base-sha=")) args.baseSha = arg.slice("--base-sha=".length);
    else if (arg.startsWith("--head-sha=")) args.headSha = arg.slice("--head-sha=".length);
    else if (arg.startsWith("--pr=")) args.prNumber = Number(arg.slice("--pr=".length)) || 0;
    else if (arg.startsWith("--pr-author=")) args.prAuthor = arg.slice("--pr-author=".length);
    else if (arg.startsWith("--pr-title=")) args.prTitle = arg.slice("--pr-title=".length);
    else if (arg.startsWith("--pr-body-file=")) args.prBodyFile = arg.slice("--pr-body-file=".length);
    else if (arg.startsWith("--repo=")) args.repository = arg.slice("--repo=".length);
    else if (arg.startsWith("--lookback-commits=")) args.lookbackCommits = Number(arg.slice("--lookback-commits=".length)) || DEFAULT_LOOKBACK_COMMITS;
    else if (arg.startsWith("--lookback-days=")) args.lookbackDays = Number(arg.slice("--lookback-days=".length)) || DEFAULT_LOOKBACK_DAYS;
    else if (arg === "--post-pr-comment") args.postPrComment = true;
  }
  return args;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.baseSha || !args.headSha) {
    console.error("Usage: detect-pr-regression.mjs --base-sha=<sha> --head-sha=<sha> [--pr=<n>] [--post-pr-comment]");
    process.exit(1);
  }

  const prBody = args.prBodyFile && fs.existsSync(args.prBodyFile) ? fs.readFileSync(args.prBodyFile, "utf8") : "";
  const prLinkedIssues = parseLinkedIssues(prBody, args.repository, args.prNumber);
  const prDiffText = runGit(["diff", "--no-color", "-M", "-U0", `${args.baseSha}...${args.headSha}`]);
  const prDiff = parseUnifiedDiff(prDiffText);

  const recentCommits = readRecentCommitsFromGit(args.baseSha, {
    lookbackCommits: args.lookbackCommits,
    lookbackDays: args.lookbackDays,
    repository: args.repository,
  });

  let prMeta = {
    number: args.prNumber,
    author: args.prAuthor,
    title: args.prTitle,
    linkedIssues: prLinkedIssues,
    requesterHandle: null,
    contributors: [],
  };

  let hits = detectRegressions({ pr: prMeta, prDiff, recentCommits });
  const token = process.env.GITHUB_TOKEN?.trim() || "";
  if (hits.length > 0 && token && args.repository) {
    prMeta = await enrichPrMetaFromGitHub(prMeta, args.repository, token);
    const qualified = [];
    for (let i = 0; i < hits.length && qualified.length < 6; i += 4) {
      const batch = await Promise.all(
        hits.slice(i, i + 4).map((hit) => enrichHitFromGitHub(hit, args.repository, token)),
      );
      for (const enriched of batch) {
        if (!isSameContributorWork(prMeta, enriched)) {
          qualified.push(enriched);
          if (qualified.length >= 6) break;
        }
      }
    }
    hits = qualified;
  }

  if (args.postPrComment && token && args.repository && args.prNumber > 0) {
    try {
      await syncPrCommentAndLabel({
        repository: args.repository,
        prNumber: args.prNumber,
        headSha: args.headSha,
        hits,
        token,
      });
    } catch (err) {
      console.warn(`[pr-regression] Could not update PR comment/label: ${err.message}`);
    }
  }

  if (hits.length === 0) {
    console.log("[pr-regression] No potential regressions of recent contributor work detected.");
    return;
  }

  const payload = buildRegressionAlertPayload({ headSha: args.headSha, hits });
  console.log(`[pr-regression] Potential regression detected: ${payload.summary}`);
  console.log(JSON.stringify(payload, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[pr-regression] Error: ${err.message}`);
    process.exit(1);
  });
}
