"use strict";

const MAX_BATCH_SIZE = 6;
const BLOCKED_MERGE_COOLDOWN_MS = 60 * 60 * 1000;
const ANSI_RE = /\u001b\[[0-9;]*[a-zA-Z]/g;

function failureMarkerForSha(headSha) {
  return `<!-- merge-train-batch-failed:${headSha} -->`;
}

function blockedMergeMarkerForSha(headSha) {
  return `<!-- merge-train-blocked-rejected:${headSha} -->`;
}

function isBlockedMergeCooldownActive(
  comments,
  headSha,
  { nowMs = Date.now(), cooldownMs = BLOCKED_MERGE_COOLDOWN_MS } = {},
) {
  const marker = blockedMergeMarkerForSha(headSha);
  for (const c of comments || []) {
    if (c?.user?.type !== "Bot" && c?.user?.login !== "github-actions[bot]") continue;
    if (!(c.body || "").includes(marker)) continue;
    const rawTs = c.updated_at || c.created_at;
    if (!rawTs) return true;
    const ts = Date.parse(rawTs);
    if (!Number.isFinite(ts)) return true;
    if (nowMs - ts < cooldownMs) return true;
  }
  return false;
}

function parseBatchPrInput(raw) {
  if (!raw || typeof raw !== "string") return [];
  const seen = new Set();
  const result = [];
  for (const token of raw.split(",")) {
    const trimmed = token.trim();
    if (!/^\d+$/.test(trimmed)) continue;
    const num = Number(trimmed);
    if (!Number.isSafeInteger(num) || num <= 0 || seen.has(num)) continue;
    seen.add(num);
    result.push(num);
  }
  return result;
}

function extractLabelSet(pr) {
  const result = new Set();
  const raw = pr?.labels;
  const items = Array.isArray(raw)
    ? raw
    : raw instanceof Set
      ? Array.from(raw)
      : Array.isArray(raw?.nodes)
        ? raw.nodes
        : [];
  for (const entry of items) {
    const name = typeof entry === "string" ? entry : entry?.name;
    if (typeof name === "string" && name.trim()) {
      result.add(name.trim().toLowerCase());
    }
  }
  return result;
}

function getPriorityTier(pr, priorityPr) {
  if (priorityPr !== null && pr?.number === priorityPr) return 0;
  const labels = extractLabelSet(pr);
  if (pr?.priorityHigh === true || labels.has("priority:high")) return 1;
  if (pr?.areaFactory === true || labels.has("area:factory")) return 2;
  return 3;
}

function selectBatch(
  eligible,
  { batchPrs = [], priorityPr = null, maxBatchSize = MAX_BATCH_SIZE } = {},
) {
  const list = Array.isArray(eligible) ? eligible : [];
  const cap = Math.max(1, Number(maxBatchSize) || MAX_BATCH_SIZE);
  const parsedPriorityPr =
    priorityPr !== null && priorityPr !== undefined && priorityPr !== ""
      ? Number(priorityPr)
      : null;
  const normalizedPriorityPr =
    parsedPriorityPr !== null &&
    Number.isSafeInteger(parsedPriorityPr) &&
    parsedPriorityPr > 0
      ? parsedPriorityPr
      : null;

  let batch;
  if (Array.isArray(batchPrs) && batchPrs.length > 0) {
    const byNumber = new Map(list.map((pr) => [pr.number, pr]));
    batch = [];
    for (const num of batchPrs) {
      const match = byNumber.get(num);
      if (match) {
        batch.push(match);
        if (batch.length >= cap) break;
      }
    }
  } else {
    const ordered = list
      .map((pr, index) => ({
        pr,
        index,
        tier: getPriorityTier(pr, normalizedPriorityPr),
      }))
      .sort((a, b) => a.tier - b.tier || a.index - b.index)
      .map((entry) => entry.pr);
    batch = ordered.slice(0, cap);
  }

  const selectedNumbers = new Set(batch.map((pr) => pr.number));
  const remainingCount = list.filter((pr) => !selectedNumbers.has(pr.number)).length;
  const skipFullSuite = batch.length > 0 && batch.every((pr) => Boolean(pr.docsOnly));

  return { batch, remainingCount, skipFullSuite };
}

function splitBatchForBisection(batch) {
  if (!Array.isArray(batch) || batch.length < 2) return null;
  const mid = Math.ceil(batch.length / 2);
  return {
    left: batch.slice(0, mid),
    right: batch.slice(mid),
  };
}

function cleanErrorLine(raw, maxLen = 200) {
  if (!raw || typeof raw !== "string") return "";
  const stripped = raw.replace(ANSI_RE, "").trim();
  const firstLine = stripped
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return "";
  if (firstLine.length <= maxLen) return firstLine;
  return `${firstLine.slice(0, maxLen - 1)}…`;
}

function extractPlaywrightFailures(reportObjects, { maxFailures = 8 } = {}) {
  const reports = Array.isArray(reportObjects) ? reportObjects : [];
  const failures = [];
  const seen = new Set();

  function walkSuite(suite, titleParts, inheritedFile) {
    if (!suite || typeof suite !== "object") return;
    const file = suite.file || inheritedFile || "";
    const nextTitles =
      suite.title && suite.title !== file ? [...titleParts, suite.title] : titleParts;

    for (const spec of suite.specs || []) {
      const specFile = spec.file || file;
      const specTitle = [...nextTitles, spec.title].filter(Boolean).join(" › ");
      for (const test of spec.tests || []) {
        const results = Array.isArray(test.results) ? test.results : [];
        const finalResult = results[results.length - 1];
        const status = finalResult?.status || test.status;
        if (
          status === "failed" ||
          status === "timedOut" ||
          status === "interrupted" ||
          status === "unexpected"
        ) {
          const key = `${specFile}::${specTitle}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const rawErr =
            finalResult?.error?.message ||
            finalResult?.errors?.[0]?.message ||
            (status === "timedOut" ? "Test timed out" : `Test ${status}`);
          failures.push({
            file: specFile || "unknown spec",
            title: specTitle || "unnamed test",
            error: cleanErrorLine(rawErr),
          });
          if (failures.length >= maxFailures) return;
        }
      }
      if (failures.length >= maxFailures) return;
    }

    for (const child of suite.suites || []) {
      walkSuite(child, nextTitles, file);
      if (failures.length >= maxFailures) return;
    }
  }

  for (const report of reports) {
    if (!report || typeof report !== "object") continue;
    for (const err of report.errors || []) {
      const errFile = err?.location?.file || "playwright-collection";
      const errMsg = cleanErrorLine(err?.message || err?.stack || "Test collection error");
      const key = `error::${errFile}::${errMsg}`;
      if (seen.has(key)) continue;
      seen.add(key);
      failures.push({
        file: errFile,
        title: "Test collection / setup error",
        error: errMsg,
      });
      if (failures.length >= maxFailures) break;
    }
    if (failures.length >= maxFailures) break;
    for (const suite of report.suites || []) {
      walkSuite(suite, [], suite.file || "");
      if (failures.length >= maxFailures) break;
    }
    if (failures.length >= maxFailures) break;
  }

  return failures;
}

function formatEjectionComment({
  prNumber,
  headSha,
  buildResult,
  verifyResult,
  runUrl,
  failures = [],
  conflictMessage = "",
}) {
  const shortSha = String(headSha || "").slice(0, 7);
  const marker = failureMarkerForSha(headSha);
  const lines = [
    marker,
    `### Merge Train: PR #${prNumber} ejected at \`${shortSha}\``,
    "",
  ];

  if (conflictMessage) {
    lines.push(
      `This PR could not be merged cleanly against \`main\` during pre-merge verification: ${conflictMessage}`,
    );
  } else if (buildResult && buildResult !== "success") {
    lines.push(
      `Pre-merge verification failed during the **build / \`pnpm verify\`** stage (\`build=${buildResult}\`) when tested on top of \`main\`.`,
    );
  } else {
    lines.push(
      `Pre-merge verification failed during the **batch Playwright smoke suite** (\`build=${buildResult || "unknown"}\`, \`verify=${verifyResult || "unknown"}\`) when tested on top of \`main\`.`,
    );
  }

  if (Array.isArray(failures) && failures.length > 0) {
    lines.push("", "**Failing tests:**");
    for (const f of failures) {
      const errSuffix = f.error ? ` — \`${f.error}\`` : "";
      lines.push(`- \`${f.file}\`: ${f.title}${errSuffix}`);
    }
  }

  lines.push(
    "",
    `Inspect the full logs in [the merge-train run](${runUrl}).`,
    "This PR will be skipped at this commit so healthy PRs can keep merging; push a new commit with a fix to automatically re-enter the merge train.",
  );

  return lines.join("\n");
}

function formatBlockedMergeComment({ prNumber, headSha, status, message, runUrl }) {
  const shortSha = String(headSha || "").slice(0, 7);
  const marker = blockedMergeMarkerForSha(headSha);
  const detail = cleanErrorLine(message || "GitHub rejected merge");
  const statusLabel = status ? `HTTP ${status}` : "error";
  return [
    marker,
    `### Merge Train: GitHub rejected merging \`BLOCKED\` PR #${prNumber} at \`${shortSha}\``,
    "",
    `All checks on \`${shortSha}\` were green, but GitHub still rejected the merge (\`${statusLabel}\`${detail ? `: ${detail}` : ""}).`,
    "",
    `Inspect the logs in [the merge-train run](${runUrl}).`,
    "This PR will pause for 60 minutes while GitHub reports `BLOCKED` at this commit so other PRs can keep merging; it will re-enter automatically once GitHub reports `CLEAN`, after the cooldown, or when a new commit is pushed.",
  ].join("\n");
}

function isStackedAsyncMergeError(err) {
  if (!err || typeof err !== "object") return false;
  const status = err.status;
  const message = String(err.message || "");
  return (
    status === 403 &&
    /asynchronous merge|stacked pull request|stacked prs/i.test(message)
  );
}

async function squashMergePr(
  github,
  { owner, repo, pullNumber, sha, pollIntervalMs = 2000, maxPollAttempts = 30 } = {},
) {
  try {
    await github.rest.pulls.merge({
      owner,
      repo,
      pull_number: pullNumber,
      sha,
      merge_method: "squash",
    });
    return { method: "sync" };
  } catch (err) {
    if (!isStackedAsyncMergeError(err)) throw err;
  }

  await github.request("PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge-async", {
    owner,
    repo,
    pull_number: pullNumber,
    sha,
    merge_method: "squash",
    merge_action: "direct_merge",
    headers: { "X-GitHub-Api-Version": "2026-03-10" },
  });

  for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
    const { data: fresh } = await github.rest.pulls.get({
      owner,
      repo,
      pull_number: pullNumber,
    });
    if (fresh?.merged) return { method: "async" };
    if (fresh?.state === "closed") {
      throw new Error(`PR #${pullNumber} closed without merging during async merge`);
    }
    if (attempt + 1 < maxPollAttempts && pollIntervalMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  }

  const timeoutErr = new Error(
    `Async merge for stacked PR #${pullNumber} is still pending after polling`,
  );
  timeoutErr.asyncPending = true;
  throw timeoutErr;
}

const TESTED_MERGE_ARTIFACT_RE = /^tested-merge-([0-9a-f]{40})$/;
// PRs that edit the gate itself must always be re-verified by the train.
const GATE_PATH_RE = /^(?:\.github|scripts)\//;

/**
 * A lone PR needs no second build + smoke run when its own CI Guardrails run
 * already tested the exact commit the train would build: GitHub's test merge of
 * the current main tip and the current PR head. Anything unproven returns
 * `reusable: false`, so the train falls back to full verification.
 */
async function findReusableVerification(
  github,
  { owner, repo, baseSha, batch, isRetry = false } = {},
) {
  const no = (reason) => ({ reusable: false, reason });
  if (isRetry) return no("bisection-retry");
  if (!Array.isArray(batch) || batch.length !== 1) return no("not-a-single-pr");
  const [pr] = batch;
  if (!pr.isInRepo) return no("fork-pr");
  // Content-only PRs run a different smoke subset in CI Guardrails.
  if (pr.contentOnly) return no("content-only");
  if (pr.touchesGate !== false) return no("touches-gate");

  try {
    const { data: runData } = await github.rest.actions.listWorkflowRuns({
      owner,
      repo,
      workflow_id: "ci-guardrails.yml",
      event: "pull_request",
      head_sha: pr.headRefOid,
      per_page: 20,
    });
    const latest = (runData.workflow_runs || [])
      .filter((run) => run.head_sha === pr.headRefOid)
      .sort((a, b) => b.id - a.id)[0];
    if (!latest) return no("no-ci-run");
    if (latest.status !== "completed" || latest.conclusion !== "success") {
      return no("latest-ci-run-not-green");
    }

    const { data: artifactData } = await github.rest.actions.listWorkflowRunArtifacts({
      owner,
      repo,
      run_id: latest.id,
      per_page: 100,
    });
    const mergeShas = (artifactData.artifacts || [])
      .filter((artifact) => !artifact.expired)
      .map((artifact) => TESTED_MERGE_ARTIFACT_RE.exec(artifact.name || "")?.[1])
      .filter(Boolean);
    if (mergeShas.length !== 1) return no("no-tested-merge-record");

    const { data: commit } = await github.rest.git.getCommit({
      owner,
      repo,
      commit_sha: mergeShas[0],
    });
    const parents = (commit.parents || []).map((parent) => parent.sha);
    if (parents.length !== 2 || parents[1] !== pr.headRefOid) return no("unexpected-merge-parents");
    if (parents[0] !== baseSha) return no("main-moved");

    return { reusable: true, reason: "same-merge", mergeSha: mergeShas[0], runId: latest.id };
  } catch (err) {
    return no(`lookup-failed: ${err?.message || err}`);
  }
}

const RELEASE_TRAIN_INTERVAL_MS = 15 * 60 * 1000;
const ACTIVE_WORKFLOW_STATUSES = new Set([
  "queued",
  "in_progress",
  "requested",
  "waiting",
  "pending",
]);

function shouldDispatchReleaseTrain(
  runs,
  { nowMs = Date.now(), minIntervalMs = RELEASE_TRAIN_INTERVAL_MS } = {},
) {
  const list = Array.isArray(runs) ? runs : [];
  if (list.some((r) => ACTIVE_WORKFLOW_STATUSES.has(r?.status))) {
    return { shouldDispatch: false, reason: "active" };
  }

  let latestCreatedMs = -Infinity;
  for (const r of list) {
    if (!r || r.conclusion === "cancelled" || r.conclusion === "skipped") continue;
    const ts = Date.parse(r.run_started_at || r.created_at || "");
    if (Number.isFinite(ts) && ts > latestCreatedMs) {
      latestCreatedMs = ts;
    }
  }

  if (Number.isFinite(latestCreatedMs)) {
    const elapsedMs = Math.max(0, nowMs - latestCreatedMs);
    if (elapsedMs < minIntervalMs) {
      return { shouldDispatch: false, reason: "throttled", elapsedMs };
    }
  }

  return { shouldDispatch: true, reason: "due" };
}

module.exports = {
  GATE_PATH_RE,
  findReusableVerification,
  BLOCKED_MERGE_COOLDOWN_MS,
  MAX_BATCH_SIZE,
  RELEASE_TRAIN_INTERVAL_MS,
  blockedMergeMarkerForSha,
  isBlockedMergeCooldownActive,
  failureMarkerForSha,
  parseBatchPrInput,
  selectBatch,
  splitBatchForBisection,
  cleanErrorLine,
  extractPlaywrightFailures,
  formatBlockedMergeComment,
  formatEjectionComment,
  isStackedAsyncMergeError,
  squashMergePr,
  shouldDispatchReleaseTrain,
};
