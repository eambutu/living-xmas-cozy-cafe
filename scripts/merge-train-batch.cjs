"use strict";

const MAX_BATCH_SIZE = 6;
const ANSI_RE = /\u001b\[[0-9;]*[a-zA-Z]/g;

function failureMarkerForSha(headSha) {
  return `<!-- merge-train-batch-failed:${headSha} -->`;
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

function selectBatch(eligible, { batchPrs = [], maxBatchSize = MAX_BATCH_SIZE } = {}) {
  const list = Array.isArray(eligible) ? eligible : [];
  const cap = Math.max(1, Number(maxBatchSize) || MAX_BATCH_SIZE);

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
    batch = list.slice(0, cap);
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
      `Pre-merge verification failed during the **full 8-shard Playwright suite** (\`build=${buildResult || "unknown"}\`, \`verify=${verifyResult || "unknown"}\`) when tested on top of \`main\`.`,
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
  MAX_BATCH_SIZE,
  RELEASE_TRAIN_INTERVAL_MS,
  failureMarkerForSha,
  parseBatchPrInput,
  selectBatch,
  splitBatchForBisection,
  cleanErrorLine,
  extractPlaywrightFailures,
  formatEjectionComment,
  isStackedAsyncMergeError,
  squashMergePr,
  shouldDispatchReleaseTrain,
};
