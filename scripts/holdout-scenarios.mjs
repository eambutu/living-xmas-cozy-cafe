#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const CONTRACT_VERSION = "1";
export const DEFAULT_EVENT_TYPE = "holdout-scenarios";
export const DEFAULT_CHECK_NAME = "Holdout Scenarios";
export const FEEDBACK_COMMENT_MARKER = "<!-- holdout-scenarios-summary -->";
export const MAX_DISPATCH_PAYLOAD_KEYS = 10;
export const MAX_DISPATCH_PAYLOAD_BYTES = 65_535;

export const ALLOWED_EVENT_NAMES = new Set([
  "pull_request",
  "push",
  "workflow_dispatch",
]);

export const ALLOWED_FEEDBACK_STATUSES = new Set([
  "pass",
  "fail",
  "degraded",
  "skipped",
]);

export const ALLOWED_CATEGORY_STATUSES = new Set(["pass", "fail", "skipped"]);

export const ALLOWED_JOURNEY_CATEGORIES = new Set([
  "join",
  "navigation",
  "multi-room",
  "multiplayer",
  "persistence",
]);

const REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const EVENT_TYPE_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SHA_RE = /^[0-9a-f]{40}$/i;
const LEAKY_NOTE_RE =
  /```|\bexpect\s*\(|\bgetBy[A-Z]\w*\s*\(|\blocator\s*\(|data-testid|\bat\s+\S+:\d+:\d+/i;

function isValidRepoSlug(value) {
  if (typeof value !== "string" || !REPO_RE.test(value)) return false;
  const [owner, repo] = value.split("/");
  return (
    owner !== "." &&
    owner !== ".." &&
    repo !== "." &&
    repo !== ".." &&
    !owner.includes("..") &&
    !repo.includes("..")
  );
}

/**
 * Validate holdout runner configuration from environment variables.
 * Fails open (`status: "skip"`) when secrets are not provisioned yet so
 * standard PRs stay unblocked until the private holdout repo is connected.
 */
export function validateHoldoutConfig(env = process.env) {
  const rawRepo = (env.HOLDOUT_REPO ?? "").trim();
  if (!rawRepo) {
    return {
      status: "skip",
      reason: "HOLDOUT_REPO is not configured.",
    };
  }

  if (!isValidRepoSlug(rawRepo)) {
    return {
      status: "invalid",
      reason: "HOLDOUT_REPO must be formatted as 'owner/repo'.",
    };
  }

  const sourceRepo = (env.GITHUB_REPOSITORY ?? "").trim();
  if (sourceRepo && rawRepo.toLowerCase() === sourceRepo.toLowerCase()) {
    return {
      status: "invalid",
      reason:
        "HOLDOUT_REPO must point to a separate private repository, not the public source repository.",
    };
  }

  const eventType = (env.HOLDOUT_EVENT_TYPE ?? "").trim() || DEFAULT_EVENT_TYPE;
  if (!EVENT_TYPE_RE.test(eventType)) {
    return {
      status: "invalid",
      reason:
        "HOLDOUT_EVENT_TYPE must match ^[a-z0-9][a-z0-9._-]{0,63}$.",
    };
  }

  const token = (env.HOLDOUT_APP_TOKEN ?? "").trim();
  if (!token) {
    return {
      status: "skip",
      reason: "HOLDOUT_APP_TOKEN is not configured.",
    };
  }

  const [owner, repo] = rawRepo.split("/");
  return {
    status: "ready",
    owner,
    repo,
    holdoutRepo: `${owner}/${repo}`,
    token,
    eventType,
  };
}

/**
 * Build and validate the versioned repository_dispatch payload sent to the
 * external private holdout runner.
 */
export function buildHoldoutDispatchPayload(input) {
  const sourceRepo = String(input?.sourceRepo ?? "").trim();
  if (!isValidRepoSlug(sourceRepo)) {
    throw new Error("sourceRepo must be formatted as 'owner/repo'.");
  }

  const headSha = String(input?.headSha ?? "").trim();
  if (!SHA_RE.test(headSha)) {
    throw new Error("headSha must be a 40-character hexadecimal git SHA.");
  }

  const eventName = String(input?.eventName ?? "").trim();
  if (!ALLOWED_EVENT_NAMES.has(eventName)) {
    throw new Error(
      `eventName must be one of: ${Array.from(ALLOWED_EVENT_NAMES).join(", ")}.`,
    );
  }

  const headRef = String(input?.headRef ?? "").trim();
  if (!headRef || headRef.length > 256) {
    throw new Error("headRef must be a non-empty string (<= 256 chars).");
  }

  const baseRef = String(input?.baseRef ?? "main").trim();
  if (!baseRef || baseRef.length > 256) {
    throw new Error("baseRef must be a non-empty string (<= 256 chars).");
  }

  let prNumber = null;
  if (input?.prNumber !== undefined && input?.prNumber !== null && input?.prNumber !== "") {
    const parsed = Number(input.prNumber);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw new Error("prNumber must be a positive integer when provided.");
    }
    prNumber = parsed;
  }

  const eventType = String(input?.eventType ?? DEFAULT_EVENT_TYPE).trim();
  if (!EVENT_TYPE_RE.test(eventType)) {
    throw new Error("eventType must match ^[a-z0-9][a-z0-9._-]{0,63}$.");
  }

  let runUrl = null;
  if (input?.runUrl) {
    const parsedUrl = new URL(String(input.runUrl));
    if (parsedUrl.protocol !== "https:") {
      throw new Error("runUrl must use https://.");
    }
    runUrl = parsedUrl.toString();
  }

  const runId =
    input?.runId !== undefined && input?.runId !== null && String(input.runId).trim() !== ""
      ? String(input.runId).trim()
      : null;

  const checkName =
    String(input?.checkName ?? DEFAULT_CHECK_NAME).trim() || DEFAULT_CHECK_NAME;

  const clientPayload = {
    contract_version: CONTRACT_VERSION,
    source_repo: sourceRepo,
    head_sha: headSha.toLowerCase(),
    head_ref: headRef,
    base_ref: baseRef,
    pr_number: prNumber,
    event_name: eventName,
    trigger: {
      run_id: runId,
      run_url: runUrl,
    },
    callback: {
      check_name: checkName,
      pr_comment_marker: FEEDBACK_COMMENT_MARKER,
    },
  };

  const topLevelKeys = Object.keys(clientPayload);
  if (topLevelKeys.length > MAX_DISPATCH_PAYLOAD_KEYS) {
    throw new Error(
      `client_payload exceeds GitHub repository_dispatch limit of ${MAX_DISPATCH_PAYLOAD_KEYS} top-level keys.`,
    );
  }

  const byteLength = Buffer.byteLength(JSON.stringify(clientPayload), "utf8");
  if (byteLength > MAX_DISPATCH_PAYLOAD_BYTES) {
    throw new Error(
      `client_payload exceeds maximum size of ${MAX_DISPATCH_PAYLOAD_BYTES} bytes.`,
    );
  }

  return {
    event_type: eventType,
    client_payload: clientPayload,
  };
}

/**
 * Validate and sanitize feedback returned from the private holdout runner so
 * only high-level pass/satisfaction data reaches the public PR.
 */
export function sanitizeHoldoutFeedback(raw) {
  if (!raw || typeof raw !== "object") {
    throw new Error("Holdout feedback must be an object.");
  }

  const status = String(raw.status ?? "").trim().toLowerCase();
  if (!ALLOWED_FEEDBACK_STATUSES.has(status)) {
    throw new Error(
      `Feedback status must be one of: ${Array.from(ALLOWED_FEEDBACK_STATUSES).join(", ")}.`,
    );
  }

  const out = { status };

  if (raw.head_sha !== undefined && raw.head_sha !== null && raw.head_sha !== "") {
    const sha = String(raw.head_sha).trim();
    if (!SHA_RE.test(sha)) {
      throw new Error("Feedback head_sha must be a 40-character hexadecimal git SHA.");
    }
    out.head_sha = sha.toLowerCase();
  }

  if (raw.satisfaction_score !== undefined && raw.satisfaction_score !== null) {
    const score = Number(raw.satisfaction_score);
    if (!Number.isFinite(score) || score < 0 || score > 100) {
      throw new Error("satisfaction_score must be a number between 0 and 100.");
    }
    out.satisfaction_score = Math.round(score);
  }

  if (raw.scenarios_passed !== undefined && raw.scenarios_passed !== null) {
    const passed = Number(raw.scenarios_passed);
    if (!Number.isInteger(passed) || passed < 0) {
      throw new Error("scenarios_passed must be a non-negative integer.");
    }
    out.scenarios_passed = passed;
  }

  if (raw.scenarios_total !== undefined && raw.scenarios_total !== null) {
    const total = Number(raw.scenarios_total);
    if (!Number.isInteger(total) || total < 0) {
      throw new Error("scenarios_total must be a non-negative integer.");
    }
    if (out.scenarios_passed !== undefined && out.scenarios_passed > total) {
      throw new Error("scenarios_passed cannot exceed scenarios_total.");
    }
    out.scenarios_total = total;
  }

  if (Array.isArray(raw.categories)) {
    const seen = new Set();
    const categories = [];
    for (const item of raw.categories) {
      if (!item || typeof item !== "object") {
        throw new Error("Each category entry must be an object.");
      }
      const category = String(item.category ?? "").trim().toLowerCase();
      const catStatus = String(item.status ?? "").trim().toLowerCase();
      if (!ALLOWED_JOURNEY_CATEGORIES.has(category)) {
        throw new Error(
          `Unknown journey category '${category}'. Allowed: ${Array.from(ALLOWED_JOURNEY_CATEGORIES).join(", ")}.`,
        );
      }
      if (!ALLOWED_CATEGORY_STATUSES.has(catStatus)) {
        throw new Error(
          `Category status must be one of: ${Array.from(ALLOWED_CATEGORY_STATUSES).join(", ")}.`,
        );
      }
      if (!seen.has(category)) {
        seen.add(category);
        categories.push({ category, status: catStatus });
      }
    }
    out.categories = categories;
  }

  if (raw.note !== undefined && raw.note !== null && String(raw.note).trim() !== "") {
    const note = String(raw.note).replace(/\s+/g, " ").trim();
    if (note.length > 240) {
      throw new Error("Feedback note must be <= 240 characters.");
    }
    if (LEAKY_NOTE_RE.test(note)) {
      throw new Error(
        "Feedback note must not include assertions, selectors, code blocks, or stack traces.",
      );
    }
    out.note = note;
  }

  return out;
}

/**
 * Format sanitized high-level holdout feedback into a concise Markdown block.
 */
export function formatHoldoutFeedbackMarkdown(raw) {
  const feedback = sanitizeHoldoutFeedback(raw);
  const labelMap = {
    pass: "PASS",
    fail: "FAIL",
    degraded: "DEGRADED",
    skipped: "SKIPPED",
  };
  const lines = [
    FEEDBACK_COMMENT_MARKER,
    `### Holdout Scenarios: ${labelMap[feedback.status]}`,
  ];

  const metrics = [];
  if (feedback.head_sha) {
    metrics.push(`Commit: \`${feedback.head_sha.slice(0, 7)}\``);
  }
  if (feedback.satisfaction_score !== undefined) {
    metrics.push(`Satisfaction: **${feedback.satisfaction_score}%**`);
  }
  if (
    feedback.scenarios_passed !== undefined &&
    feedback.scenarios_total !== undefined
  ) {
    metrics.push(
      `Journeys: **${feedback.scenarios_passed}/${feedback.scenarios_total}**`,
    );
  }
  if (metrics.length > 0) {
    lines.push("", metrics.join(" · "));
  }

  if (feedback.categories && feedback.categories.length > 0) {
    lines.push("", "| Journey area | Status |", "| --- | --- |");
    for (const entry of feedback.categories) {
      lines.push(`| ${entry.category} | ${entry.status} |`);
    }
  }

  if (feedback.note) {
    lines.push("", feedback.note);
  }

  lines.push(
    "",
    "_High-level verification only. Holdout assertions remain private to prevent overfitting._",
  );
  return lines.join("\n");
}

/**
 * Trigger the external private holdout repository via GitHub repository_dispatch.
 */
export async function dispatchHoldoutSuite({
  config,
  payload,
  apiBaseUrl = "https://api.github.com",
  fetchImpl = fetch,
}) {
  if (!config || config.status !== "ready") {
    throw new Error("Holdout config must be in 'ready' state before dispatching.");
  }

  const base = apiBaseUrl.replace(/\/+$/, "");
  const url = `${base}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/dispatches`;

  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "living-xmas-cozy-cafe-holdout-dispatcher",
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    let detail = "";
    try {
      const text = await response.text();
      if (text) detail = `: ${text.slice(0, 300)}`;
    } catch {
      // ignore body read errors
    }
    throw new Error(
      `Failed to dispatch holdout scenarios to ${config.holdoutRepo} (HTTP ${response.status})${detail}`,
    );
  }

  return { dispatched: true, status: response.status };
}

function appendStepSummary(summaryPath, markdown) {
  if (!summaryPath) return;
  appendFileSync(summaryPath, `${markdown}\n`, "utf8");
}

export async function runCli(
  env = process.env,
  argv = process.argv.slice(2),
  deps = {},
) {
  const log = deps.log ?? console.log;
  const errorLog = deps.errorLog ?? console.error;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const writeSummary = deps.writeSummary ?? appendStepSummary;
  const dryRun = argv.includes("--dry-run");

  const config = validateHoldoutConfig(env);

  if (config.status === "skip") {
    log(`::notice::Holdout scenarios skipped: ${config.reason}`);
    writeSummary(
      env.GITHUB_STEP_SUMMARY,
      formatHoldoutFeedbackMarkdown({
        status: "skipped",
        note: `${config.reason} Standard PR checks remain unblocked.`,
      }),
    );
    return { exitCode: 0, status: "skipped", reason: config.reason };
  }

  if (config.status === "invalid") {
    errorLog(`::error::Invalid holdout configuration: ${config.reason}`);
    return { exitCode: 1, status: "invalid", reason: config.reason };
  }

  const serverUrl = (env.GITHUB_SERVER_URL ?? "https://github.com").replace(/\/+$/, "");
  const sourceRepo = (env.GITHUB_REPOSITORY ?? "").trim();
  const runId = (env.GITHUB_RUN_ID ?? "").trim();
  const runUrl =
    sourceRepo && runId ? `${serverUrl}/${sourceRepo}/actions/runs/${runId}` : null;

  const payload = buildHoldoutDispatchPayload({
    sourceRepo,
    headSha: env.HOLDOUT_HEAD_SHA || env.GITHUB_SHA,
    headRef: env.HOLDOUT_HEAD_REF || env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME || "main",
    baseRef: env.HOLDOUT_BASE_REF || env.GITHUB_BASE_REF || "main",
    prNumber: env.HOLDOUT_PR_NUMBER || null,
    eventName: env.GITHUB_EVENT_NAME || "workflow_dispatch",
    eventType: config.eventType,
    runId: runId || null,
    runUrl,
  });

  if (dryRun) {
    log(
      `[holdout] Dry run OK: would dispatch '${payload.event_type}' to ${config.holdoutRepo} for ${payload.client_payload.head_sha.slice(0, 7)}.`,
    );
    return { exitCode: 0, status: "dry-run", payload };
  }

  const result = await dispatchHoldoutSuite({
    config,
    payload,
    apiBaseUrl: env.GITHUB_API_URL || "https://api.github.com",
    fetchImpl,
  });

  log(
    `[holdout] Dispatched '${payload.event_type}' to ${config.holdoutRepo} for ${payload.client_payload.head_sha.slice(0, 7)} (HTTP ${result.status}).`,
  );
  writeSummary(
    env.GITHUB_STEP_SUMMARY,
    [
      FEEDBACK_COMMENT_MARKER,
      "### Holdout Scenarios: DISPATCHED",
      "",
      `Target: \`${config.holdoutRepo}\` · Event: \`${payload.event_type}\` · Commit: \`${payload.client_payload.head_sha.slice(0, 7)}\``,
      "",
      "_The private holdout runner will report high-level satisfaction feedback back to this PR without exposing private test assertions._",
    ].join("\n"),
  );

  return { exitCode: 0, status: "dispatched", payload, httpStatus: result.status };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runCli()
    .then((result) => {
      process.exitCode = result.exitCode;
    })
    .catch((err) => {
      console.error(`::error::${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    });
}
