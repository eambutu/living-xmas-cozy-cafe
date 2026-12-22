#!/usr/bin/env node
// Determines whether Full WebGL Regression needs to run on a scheduled trigger.
// Manual workflow_dispatch runs always execute; scheduled runs skip when a
// Production Release Train run has already verified the current main commit
// (build=success and promote=success) within the last 6 hours.
// Uses only Node built-ins so it can run before pnpm install.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const DEFAULT_FRESHNESS_HOURS = 6;
export const RELEASE_TRAIN_WORKFLOW = "release-train.yml";
const HOUR_MS = 60 * 60 * 1000;
const CLOCK_SKEW_MS = 60 * 1000;

function isForkRun(run) {
  return Boolean(
    run?.head_repository?.id &&
      run?.repository?.id &&
      run.head_repository.id !== run.repository.id,
  );
}

export function isVerifiedReleaseTrainRun(
  run,
  { mainSha, now = Date.now(), windowMs = DEFAULT_FRESHNESS_HOURS * HOUR_MS } = {},
) {
  if (!run || !mainSha) return { verified: false };
  if (run.status !== "completed") return { verified: false };
  if (run.head_branch !== "main" || run.head_sha !== mainSha) return { verified: false };
  if (run.event !== "schedule" && run.event !== "workflow_dispatch") return { verified: false };
  if (isForkRun(run)) return { verified: false };
  if (!Array.isArray(run.jobs) || !run.jobs.length) return { verified: false };

  const buildJob = run.jobs.find((job) => job.name === "build");
  const promoteJob = run.jobs.find((job) => job.name === "promote");
  if (buildJob?.conclusion !== "success" || promoteJob?.conclusion !== "success") {
    return { verified: false };
  }

  const verifiedAt = promoteJob.completed_at || run.updated_at || run.created_at;
  const verifiedMs = Date.parse(verifiedAt);
  if (!Number.isFinite(verifiedMs)) return { verified: false };
  if (verifiedMs > now + CLOCK_SKEW_MS || now - verifiedMs > windowMs) {
    return { verified: false };
  }

  return { verified: true, runId: run.id, verifiedAt };
}

export async function evaluateFullRegressionNeeded({
  eventName,
  mainSha,
  now = Date.now(),
  windowHours = DEFAULT_FRESHNESS_HOURS,
  fetchRuns,
  fetchJobs,
}) {
  if (eventName === "workflow_dispatch") {
    return {
      shouldRun: true,
      reason: "manual workflow_dispatch",
      mainSha: mainSha || "",
    };
  }
  if (!mainSha) {
    return {
      shouldRun: true,
      reason: "missing main SHA",
      mainSha: "",
    };
  }

  const windowMs = Math.max(1, windowHours) * HOUR_MS;
  const runs = (await fetchRuns(mainSha)) || [];
  const candidates = runs
    .filter((run) => {
      if (!run || run.status !== "completed") return false;
      if (run.head_branch !== "main" || run.head_sha !== mainSha) return false;
      if (run.event !== "schedule" && run.event !== "workflow_dispatch") return false;
      if (isForkRun(run)) return false;
      const ts = Date.parse(run.updated_at || run.created_at || "");
      if (Number.isFinite(ts) && now - ts > windowMs) return false;
      return true;
    })
    .sort(
      (a, b) =>
        Date.parse(b.updated_at || b.created_at || 0) -
        Date.parse(a.updated_at || a.created_at || 0),
    );

  for (const run of candidates) {
    const jobs = Array.isArray(run.jobs) ? run.jobs : await fetchJobs(run.id);
    const check = isVerifiedReleaseTrainRun({ ...run, jobs }, { mainSha, now, windowMs });
    if (check.verified) {
      return {
        shouldRun: false,
        reason: `release train run #${run.id} verified ${mainSha.slice(0, 7)} at ${check.verifiedAt}`,
        mainSha,
        verifiedByRunId: run.id,
        verifiedAt: check.verifiedAt,
      };
    }
  }

  return {
    shouldRun: true,
    reason: `no release train verified ${mainSha.slice(0, 7)} within the last ${windowHours}h`,
    mainSha,
  };
}

function getHeadSha(cwd = process.cwd()) {
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd,
    encoding: "utf8",
  }).trim();
}

async function githubGet(repo, token, path) {
  const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    signal: AbortSignal.timeout(30000),
    headers: {
      Accept: "application/vnd.github+json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(`GET ${path}: HTTP ${response.status}`);
  }
  return response.json();
}

function writeOutputs(outputs) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  const lines = Object.entries(outputs).map(([k, v]) => `${k}=${v}`);
  appendFileSync(outputPath, `${lines.join("\n")}\n`, "utf8");
}

async function main() {
  const eventName = process.env.GITHUB_EVENT_NAME || "schedule";
  const repo = process.env.GITHUB_REPOSITORY || "eambutu/living-xmas-cozy-cafe";
  const token = process.env.GITHUB_TOKEN || "";
  const mainSha = (process.env.MAIN_SHA || "").trim() || getHeadSha();

  let result;
  try {
    result = await evaluateFullRegressionNeeded({
      eventName,
      mainSha,
      fetchRuns: async (sha) => {
        const data = await githubGet(
          repo,
          token,
          `actions/workflows/${RELEASE_TRAIN_WORKFLOW}/runs?branch=main&head_sha=${encodeURIComponent(sha)}&per_page=100`,
        );
        return data.workflow_runs || [];
      },
      fetchJobs: async (runId) => {
        const data = await githubGet(repo, token, `actions/runs/${runId}/jobs?per_page=100`);
        return data.jobs || [];
      },
    });
  } catch (err) {
    console.warn(`Failed to check release train verification status (${err.message}); running full regression.`);
    result = {
      shouldRun: true,
      reason: `fallback after API error: ${err.message}`,
      mainSha,
    };
  }

  writeOutputs({
    should_run: result.shouldRun ? "true" : "false",
    sha: result.mainSha,
  });
  console.log(`Full WebGL Regression should_run=${result.shouldRun} (${result.reason}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
