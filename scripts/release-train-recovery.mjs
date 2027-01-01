#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { summarizePlaywrightReports } from "./summarize-playwright-results.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_REPO_ROOT = path.resolve(__dirname, "..");
export const DEFAULT_QUARANTINE_PATH = path.join(DEFAULT_REPO_ROOT, "tests", "quarantine.json");

const SPEC_PATH_RE = /^tests\/[a-zA-Z0-9._/-]+\.(?:spec|test)\.[cm]?[jt]sx?$/;
const OWNER_RE = /^@?[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseIsoDateUtc(value) {
  if (typeof value !== "string") return null;
  const match = ISO_DATE_RE.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return value.trim();
}

export function normalizeSpecPath(raw) {
  if (!raw || typeof raw !== "string") return "";
  const cleaned = raw.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!cleaned || cleaned === "(unknown)") return "";
  return cleaned.startsWith("tests/") ? cleaned : `tests/${cleaned}`;
}

export function formatUtcDate(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function addUtcDays(date = new Date(), days = 14) {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return formatUtcDate(copy);
}

export function validateQuarantineManifest(
  manifest,
  { repoRoot = DEFAULT_REPO_ROOT, checkFiles = true } = {},
) {
  const errors = [];
  const entries = [];

  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { valid: false, errors: ["Quarantine manifest must be a JSON object."], entries };
  }
  if (manifest.version !== 1) {
    errors.push(`Unsupported quarantine manifest version: ${String(manifest.version)} (expected 1).`);
  }
  if (!Array.isArray(manifest.entries)) {
    errors.push("Quarantine manifest 'entries' must be an array.");
    return { valid: false, errors, entries };
  }

  for (let i = 0; i < manifest.entries.length; i += 1) {
    const raw = manifest.entries[i];
    const prefix = `entries[${i}]`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push(`${prefix} must be an object.`);
      continue;
    }

    const spec = typeof raw.spec === "string" ? raw.spec.trim().replace(/\\/g, "/") : "";
    if (!SPEC_PATH_RE.test(spec) || spec.includes("..")) {
      errors.push(`${prefix}.spec must be a valid tests/*.spec.ts path (got ${JSON.stringify(raw.spec)}).`);
    } else if (checkFiles && !fs.existsSync(path.join(repoRoot, spec))) {
      errors.push(`${prefix}.spec does not exist on disk: ${spec}.`);
    }

    const owner = typeof raw.owner === "string" ? raw.owner.trim() : "";
    if (!OWNER_RE.test(owner)) {
      errors.push(`${prefix}.owner must be a GitHub handle (got ${JSON.stringify(raw.owner)}).`);
    }

    const expiresAt = parseIsoDateUtc(raw.expiresAt);
    if (!expiresAt) {
      errors.push(`${prefix}.expiresAt must be a valid YYYY-MM-DD date (got ${JSON.stringify(raw.expiresAt)}).`);
    }

    const issue = raw.issue;
    if (!Number.isSafeInteger(issue) || issue <= 0) {
      errors.push(`${prefix}.issue must be a positive integer GitHub issue number (got ${JSON.stringify(issue)}).`);
    }

    const reason = typeof raw.reason === "string" ? raw.reason.trim() : "";
    if (!reason) {
      errors.push(`${prefix}.reason must be a non-empty string.`);
    }

    let test = null;
    let testValid = true;
    if (raw.test !== undefined && raw.test !== null) {
      if (typeof raw.test !== "string" || !raw.test.trim()) {
        errors.push(`${prefix}.test, when provided, must be a non-empty string.`);
        testValid = false;
      } else {
        test = raw.test.trim();
      }
    }

    if (
      SPEC_PATH_RE.test(spec) &&
      OWNER_RE.test(owner) &&
      expiresAt &&
      Number.isSafeInteger(issue) &&
      issue > 0 &&
      reason &&
      testValid
    ) {
      entries.push({
        spec,
        test,
        owner: owner.startsWith("@") ? owner : `@${owner}`,
        expiresAt,
        issue,
        reason,
      });
    }
  }

  return { valid: errors.length === 0, errors, entries };
}

export function loadQuarantineManifest(
  filePath = DEFAULT_QUARANTINE_PATH,
  { repoRoot = DEFAULT_REPO_ROOT, checkFiles = true } = {},
) {
  if (!fs.existsSync(filePath)) {
    return { valid: true, errors: [], entries: [] };
  }
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  return validateQuarantineManifest(parsed, { repoRoot, checkFiles });
}

export function findQuarantineMatch(failure, entries, { now = new Date() } = {}) {
  const normFile = normalizeSpecPath(failure?.file);
  if (!normFile || !Array.isArray(entries) || entries.length === 0) return null;

  const title = String(failure?.title ?? "");
  const todayUtc = formatUtcDate(now);
  let expiredMatch = null;

  for (const entry of entries) {
    if (entry.spec !== normFile) continue;
    if (entry.test && !title.includes(entry.test)) continue;
    const expired = entry.expiresAt < todayUtc;
    if (!expired) {
      return { entry, active: true, expired: false };
    }
    if (!expiredMatch) {
      expiredMatch = { entry, active: false, expired: true };
    }
  }

  return expiredMatch;
}

function readJsonReportsInDir(dir) {
  if (!dir || !fs.existsSync(dir)) return { reports: [], parseErrors: [] };
  const files = [];
  const visit = (target) => {
    const stat = fs.statSync(target);
    if (stat.isFile() && target.endsWith(".json")) {
      files.push(target);
      return;
    }
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
        visit(path.join(target, entry.name));
      }
    }
  };
  visit(dir);
  files.sort();

  const reports = [];
  const parseErrors = [];
  for (const file of files) {
    try {
      reports.push(JSON.parse(fs.readFileSync(file, "utf8")));
    } catch (err) {
      parseErrors.push(`Failed to parse ${path.basename(file)}: ${err.message}`);
    }
  }
  return { reports, parseErrors };
}

function collectPassedTestKeys(reports) {
  const passedKeys = new Set();
  const walk = (suites, ancestors, inheritedFile) => {
    if (!Array.isArray(suites)) return;
    for (const suite of suites) {
      const file = suite.file || inheritedFile || "";
      const title = suite.title || "";
      const nextAncestors = title && title !== file ? [...ancestors, title] : ancestors;
      if (Array.isArray(suite.specs)) {
        for (const spec of suite.specs) {
          const specFile = spec.file || file || "";
          const fullTitle = [...nextAncestors, spec.title].filter(Boolean).join(" > ");
          for (const testEntry of spec.tests || []) {
            if (testEntry.status === "expected" || testEntry.status === "flaky") {
              passedKeys.add(failureKey({ file: specFile, title: fullTitle }));
            }
          }
        }
      }
      if (Array.isArray(suite.suites)) {
        walk(suite.suites, nextAncestors, file);
      }
    }
  };
  for (const report of reports) {
    if (report && typeof report === "object") {
      walk(report.suites, [], "");
    }
  }
  return passedKeys;
}

export function readShardReports(baseDir, prefix) {
  const byShard = new Map();
  if (!baseDir || !fs.existsSync(baseDir)) return byShard;

  const shardRe = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\d+)$`);
  for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const match = shardRe.exec(entry.name);
    if (!match) continue;
    const shard = Number(match[1]);
    const shardDir = path.join(baseDir, entry.name);
    const { reports, parseErrors } = readJsonReportsInDir(shardDir);
    const summary = summarizePlaywrightReports(reports);
    summary.passedKeys = collectPassedTestKeys(reports);
    if (parseErrors.length > 0) {
      summary.runnerErrors.push(...parseErrors);
    }
    byShard.set(shard, summary);
  }
  return byShard;
}

export function extractShardConclusionsFromJobs(jobs, jobNamePrefix) {
  const conclusions = {};
  const escaped = jobNamePrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^${escaped}\\s*\\((\\d+)\\)$`);
  for (const job of jobs || []) {
    const match = re.exec(String(job?.name || "").trim());
    if (!match) continue;
    const shard = Number(match[1]);
    conclusions[shard] = job.conclusion || job.status || "unknown";
  }
  return conclusions;
}

function failureKey(failure) {
  return `${normalizeSpecPath(failure.file)}::${String(failure.title || "").trim()}`;
}

export function triagePass1({
  pass1Reports,
  shardTotal = 16,
  jobConclusions = {},
  quarantineEntries = [],
  now = new Date(),
}) {
  const failedShards = [];
  const shardDetails = {};

  for (let shard = 1; shard <= shardTotal; shard += 1) {
    const summary = pass1Reports.get(shard) ?? null;
    const conclusion = jobConclusions[shard] ?? null;
    const failedTests = (summary?.failedTests ?? []).map((item) => ({
      ...item,
      file: normalizeSpecPath(item.file),
      quarantine: findQuarantineMatch(item, quarantineEntries, { now }),
    }));
    const runnerErrors = [...(summary?.runnerErrors ?? [])];

    const jobFailed = conclusion !== null && conclusion !== "success";
    const reportFailed = failedTests.length > 0 || runnerErrors.length > 0;
    const missingReport = summary === null || summary.reportCount === 0;
    const failed = jobFailed || reportFailed || (conclusion === null && missingReport);

    if (failed) {
      failedShards.push(shard);
    }

    shardDetails[shard] = {
      shard,
      conclusion: conclusion ?? (failed ? "failure" : "success"),
      failed,
      reportCount: summary?.reportCount ?? 0,
      failedTests,
      runnerErrors,
    };
  }

  return {
    shardTotal,
    failedShards,
    hasFailedShards: failedShards.length > 0,
    shardDetails,
  };
}

export function evaluateRerun({
  pass1Triage,
  pass2Reports,
  rerunJobConclusions = {},
  quarantineEntries = [],
  now = new Date(),
}) {
  const flakyOnRerun = [];
  const quarantinedFailures = [];
  const blockingFailures = [];
  const expiredQuarantines = [];

  for (const shard of pass1Triage.failedShards || []) {
    const pass1 = pass1Triage.shardDetails?.[shard] ?? {
      shard,
      failedTests: [],
      runnerErrors: [],
    };
    const pass2Summary = pass2Reports.get(shard) ?? null;
    const pass2Conclusion = rerunJobConclusions[shard] ?? null;
    const pass2FailedTests = (pass2Summary?.failedTests ?? []).map((item) => ({
      ...item,
      file: normalizeSpecPath(item.file),
    }));
    const pass2RunnerErrors = [...(pass2Summary?.runnerErrors ?? [])];
    const pass2JobFailed = pass2Conclusion !== null && pass2Conclusion !== "success";
    const pass2ReportFailed = pass2FailedTests.length > 0 || pass2RunnerErrors.length > 0;
    const pass2Missing = pass2Summary === null || pass2Summary.reportCount === 0;
    const pass2ShardFailed = pass2JobFailed || pass2ReportFailed || (pass2Conclusion === null && pass2Missing);

    const pass2FailedKeys = new Set(pass2FailedTests.map(failureKey));
    const pass2PassedKeys =
      pass2Summary?.passedKeys instanceof Set
        ? pass2Summary.passedKeys
        : Array.isArray(pass2Summary?.passedKeys)
          ? new Set(pass2Summary.passedKeys)
          : null;

    // Tests that failed in Pass 1 and explicitly PASSED in Pass 2 (never count skipped tests as passes)
    if (!pass2Missing && pass2RunnerErrors.length === 0) {
      for (const p1Failure of pass1.failedTests || []) {
        const key = failureKey(p1Failure);
        const confirmedPassed = pass2PassedKeys
          ? pass2PassedKeys.has(key)
          : !pass2FailedKeys.has(key) && (pass2Summary?.skipped ?? 0) === 0;
        if (!pass2FailedKeys.has(key) && confirmedPassed) {
          flakyOnRerun.push({
            shard,
            file: normalizeSpecPath(p1Failure.file),
            title: p1Failure.title,
            error: p1Failure.error || "failed in pass 1, passed on rerun",
          });
        }
      }
    }

    if (!pass2ShardFailed) {
      if ((pass1.failedTests || []).length === 0 && (pass1.runnerErrors || []).length > 0) {
        flakyOnRerun.push({
          shard,
          file: "",
          title: `Shard ${shard} runner error`,
          error: pass1.runnerErrors[0],
        });
      }
      continue;
    }

    // Pass 2 still failed: classify each Pass 2 failure against active quarantine entries
    if (pass2FailedTests.length > 0) {
      for (const p2Failure of pass2FailedTests) {
        const match = findQuarantineMatch(p2Failure, quarantineEntries, { now });
        if (match && match.active) {
          quarantinedFailures.push({
            shard,
            ...p2Failure,
            quarantine: match.entry,
          });
        } else {
          if (match && match.expired) {
            expiredQuarantines.push(match.entry);
          }
          blockingFailures.push({
            shard,
            ...p2Failure,
            expiredQuarantine: match?.expired ? match.entry : null,
          });
        }
      }
    }

    // Runner errors, abnormal job conclusions (e.g. timed_out/cancelled), or crashes without per-test failures are NEVER masked by quarantine
    const pass2AbnormalConclusion =
      pass2Conclusion !== null && pass2Conclusion !== "success" && pass2Conclusion !== "failure";
    if (pass2RunnerErrors.length > 0 || pass2FailedTests.length === 0 || pass2AbnormalConclusion) {
      const nonQuarantinedPass1 = (pass1.failedTests || []).filter(
        (f) => !findQuarantineMatch(f, quarantineEntries, { now })?.active,
      );
      const fallbackSpecs = [
        ...new Set(nonQuarantinedPass1.map((f) => normalizeSpecPath(f.file)).filter(Boolean)),
      ];
      blockingFailures.push({
        shard,
        file: fallbackSpecs.length === 1 ? fallbackSpecs[0] : "",
        title: `Shard ${shard} failed on rerun (${pass2Conclusion || "runner error"})`,
        error: pass2RunnerErrors[0] || `Shard ${shard} rerun exited with ${pass2Conclusion || "no report"}`,
        runnerCrash: true,
        fallbackSpecs,
      });
    }
  }

  const failingSpecSet = new Set();
  for (const failure of blockingFailures) {
    if (failure.file && SPEC_PATH_RE.test(failure.file)) {
      failingSpecSet.add(failure.file);
    }
    for (const spec of failure.fallbackSpecs || []) {
      if (SPEC_PATH_RE.test(spec)) failingSpecSet.add(spec);
    }
  }
  const failingSpecs = [...failingSpecSet].sort();
  const recovered = blockingFailures.length === 0;

  let outcome = "repeated_failure";
  if (recovered) {
    outcome =
      quarantinedFailures.length > 0 && flakyOnRerun.length === 0
        ? "quarantined_only"
        : "flaky_recovered";
  }

  return {
    recovered,
    outcome,
    flakyOnRerun,
    quarantinedFailures,
    blockingFailures,
    expiredQuarantines,
    failingSpecs,
  };
}

export async function bisectCommits({
  commits,
  failingSpecs,
  testCommit,
  maxSteps = 10,
}) {
  const specs = [...new Set((failingSpecs || []).map(normalizeSpecPath).filter((s) => SPEC_PATH_RE.test(s)))].sort();
  if (specs.length === 0) {
    return {
      status: "inconclusive",
      reason: "no_failing_specs_identified",
      failingSpecs: [],
      tested: [],
    };
  }
  if (!Array.isArray(commits) || commits.length < 2) {
    return {
      status: "inconclusive",
      reason: "empty_commit_range",
      failingSpecs: specs,
      tested: [],
    };
  }

  const tested = [];
  const baselineSha = commits[0];
  const candidateSha = commits[commits.length - 1];

  const baseResult = await testCommit(baselineSha, specs, { role: "baseline", index: 0 });
  tested.push({
    sha: baselineSha,
    role: "baseline",
    outcome: baseResult.outcome,
    detail: baseResult.detail || "",
  });

  if (baseResult.outcome === "fail") {
    return {
      status: "inconclusive",
      reason: "baseline_failed",
      baselineSha,
      candidateSha,
      failingSpecs: specs,
      tested,
    };
  }
  if (baseResult.outcome !== "pass") {
    return {
      status: "inconclusive",
      reason: "baseline_unbuildable",
      baselineSha,
      candidateSha,
      failingSpecs: specs,
      tested,
    };
  }

  // Verify the candidate itself reproduces the failure on these failing specs before blaming any commit.
  const candResult = await testCommit(candidateSha, specs, {
    role: "candidate",
    index: commits.length - 1,
  });
  tested.push({
    sha: candidateSha,
    role: "candidate",
    outcome: candResult.outcome,
    detail: candResult.detail || "",
  });

  if (candResult.outcome === "pass") {
    return {
      status: "inconclusive",
      reason: "candidate_passed_on_bisect",
      baselineSha,
      candidateSha,
      failingSpecs: specs,
      tested,
    };
  }
  if (candResult.outcome !== "fail") {
    return {
      status: "inconclusive",
      reason: "candidate_unbuildable",
      baselineSha,
      candidateSha,
      failingSpecs: specs,
      tested,
    };
  }

  let lo = 0;
  let hi = commits.length - 1;
  const skipped = new Set();
  let steps = 0;

  while (hi - lo > 1 && steps < maxSteps) {
    const mid = Math.floor((lo + hi) / 2);
    let pick = -1;
    for (let offset = 0; offset < hi - lo; offset += 1) {
      const right = mid + offset;
      if (right > lo && right < hi && !skipped.has(right)) {
        pick = right;
        break;
      }
      const left = mid - offset;
      if (left > lo && left < hi && !skipped.has(left)) {
        pick = left;
        break;
      }
    }

    if (pick === -1) {
      return {
        status: "inconclusive",
        reason: "unbuildable_commits",
        baselineSha,
        candidateSha,
        lastGoodSha: commits[lo],
        firstKnownBadSha: commits[hi],
        failingSpecs: specs,
        tested,
      };
    }

    steps += 1;
    const sha = commits[pick];
    const res = await testCommit(sha, specs, { role: "bisect", index: pick, step: steps });
    tested.push({
      sha,
      role: "bisect",
      outcome: res.outcome,
      detail: res.detail || "",
    });

    if (res.outcome === "pass") {
      lo = pick;
    } else if (res.outcome === "fail") {
      hi = pick;
    } else {
      skipped.add(pick);
    }
  }

  if (hi - lo === 1) {
    return {
      status: "culprit_found",
      culpritSha: commits[hi],
      lastGoodSha: commits[lo],
      baselineSha,
      candidateSha,
      failingSpecs: specs,
      tested,
    };
  }

  return {
    status: "inconclusive",
    reason: "max_steps_exceeded",
    baselineSha,
    candidateSha,
    lastGoodSha: commits[lo],
    firstKnownBadSha: commits[hi],
    failingSpecs: specs,
    tested,
  };
}

function runCommand(cmd, args, { cwd, env = process.env, inherit = false } = {}) {
  const result = spawnSync(cmd, args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: inherit ? "inherit" : "pipe",
    shell: process.platform === "win32",
  });
  return {
    ok: result.status === 0,
    status: result.status ?? 1,
    stdout: (result.stdout || "").trim(),
    stderr: (result.stderr || "").trim(),
  };
}

function hashFileIfExists(filePath) {
  if (!fs.existsSync(filePath)) return "";
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

export function getCommitRange(repoRoot, prodSha, candidateSha) {
  if (!prodSha || !candidateSha) return [];
  const res = runCommand(
    "git",
    ["rev-list", "--first-parent", "--reverse", `${prodSha}..${candidateSha}`],
    { cwd: repoRoot },
  );
  if (!res.ok) return [];
  const between = res.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (between.length === 0) return [];
  return [prodSha, ...between];
}

function readPlaywrightVersion(repoRoot) {
  try {
    const pkgPath = path.join(repoRoot, "node_modules", "@playwright", "test", "package.json");
    if (!fs.existsSync(pkgPath)) return "";
    return String(JSON.parse(fs.readFileSync(pkgPath, "utf8")).version || "");
  } catch {
    return "";
  }
}

// bisect-result.json comes from a job that ran untrusted commits, so only a
// first-parent commit between production and the candidate can be reverted.
export function trustedCulprit(bisectResult, commits) {
  if (bisectResult?.status !== "culprit_found") return null;
  const index = commits.indexOf(bisectResult.culpritSha);
  if (index < 1) return null;
  return { culpritSha: commits[index], lastGoodSha: commits[index - 1] };
}

const MAX_REPORTED_SPECS = 10;
const MAX_REPORTED_TEXT = 500;

// Recovery artifacts are written by a job that ran untrusted commits, so only
// report spec files that exist at the candidate, cap them, and trim free text.
export function trustedRecoveryReport({ evaluation, bisectResult }, specExists) {
  const isSpec = (file) => typeof file === "string" && SPEC_PATH_RE.test(file) && !file.includes("..") && specExists(file);
  const text = (value) => String(value ?? "").slice(0, MAX_REPORTED_TEXT);
  const specs = (list) => [...new Set((Array.isArray(list) ? list : []).filter(isSpec))].slice(0, MAX_REPORTED_SPECS);
  // recordFlakySpecIssues files one issue per spec or runner-error shard, so cap those keys together.
  const issueKeys = new Set();
  const flakyOnRerun = (Array.isArray(evaluation?.flakyOnRerun) ? evaluation.flakyOnRerun : [])
    .filter((item) => {
      const key = isSpec(item?.file) ? item.file : item?.file === "" && Number.isInteger(item?.shard) ? `shard-${item.shard}` : "";
      if (!key || (!issueKeys.has(key) && issueKeys.size >= MAX_REPORTED_SPECS)) return false;
      issueKeys.add(key);
      return true;
    })
    .slice(0, MAX_REPORTED_SPECS * 5)
    .map((item) => ({ shard: item.shard, file: item.file, title: text(item.title), error: text(item.error) }));
  return {
    evaluation: { ...evaluation, flakyOnRerun, failingSpecs: specs(evaluation?.failingSpecs) },
    bisectResult: bisectResult && {
      ...bisectResult,
      failingSpecs: specs(bisectResult.failingSpecs),
      tested: (Array.isArray(bisectResult.tested) ? bisectResult.tested : []).slice(0, 20).map((step) => ({
        sha: text(step?.sha).slice(0, 40),
        role: text(step?.role).slice(0, 20),
        outcome: text(step?.outcome).slice(0, 20),
        detail: text(step?.detail),
      })),
      ...(bisectResult.reason ? { reason: text(bisectResult.reason).slice(0, 60) } : {}),
    },
  };
}

const SECRET_ENV_RE = /TOKEN|SECRET|PASSWORD|PRIVATE_KEY|CREDENTIAL|^ACTIONS_|^GH_|^GIT_CONFIG_|^NPM_AUTH/i;

// Bisection installs, builds and runs untrusted commits, so it never sees credentials.
export function bisectChildEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !SECRET_ENV_RE.test(key)));
}

// Supplies push credentials per command instead of persisting them in .git/config.
export function gitAuthEnv(token, env = process.env) {
  if (!token) return env;
  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
  return {
    ...env,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  };
}

export function createGitBisectRunner({ repoRoot = DEFAULT_REPO_ROOT, env = process.env } = {}) {
  const childEnv = bisectChildEnv(env);
  const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  let lastLockHash = hashFileIfExists(path.join(repoRoot, "pnpm-lock.yaml"));
  let installedPwVersion = readPlaywrightVersion(repoRoot);

  return async function testCommit(sha, failingSpecs) {
    const checkout = runCommand("git", ["checkout", "--detach", "--force", sha], { cwd: repoRoot, env: childEnv });
    if (!checkout.ok) {
      return { outcome: "skip", detail: `git checkout failed: ${checkout.stderr}` };
    }

    const existingSpecs = failingSpecs.filter((spec) => fs.existsSync(path.join(repoRoot, spec)));
    if (existingSpecs.length === 0) {
      return {
        outcome: "skip",
        detail: "failing spec(s) did not exist at this commit",
      };
    }

    const lockHash = hashFileIfExists(path.join(repoRoot, "pnpm-lock.yaml"));
    if (lockHash && lockHash !== lastLockHash) {
      const install = runCommand(pnpmBin, ["install", "--frozen-lockfile"], {
        cwd: repoRoot,
        env: childEnv,
        inherit: true,
      });
      if (!install.ok) {
        return { outcome: "skip", detail: "pnpm install failed" };
      }
      lastLockHash = lockHash;

      const nextPwVersion = readPlaywrightVersion(repoRoot);
      if (nextPwVersion && nextPwVersion !== installedPwVersion) {
        const browserInstall = runCommand(
          pnpmBin,
          ["exec", "playwright", "install", "chromium", "--only-shell"],
          { cwd: repoRoot, env: childEnv, inherit: true },
        );
        if (!browserInstall.ok) {
          return { outcome: "skip", detail: "playwright browser install failed" };
        }
        installedPwVersion = nextPwVersion;
      }
    }

    const build = runCommand(pnpmBin, ["build:ci"], {
      cwd: repoRoot,
      env: { ...childEnv, CI_SKIP_NEXT_CHECKS: "1" },
      inherit: true,
    });
    if (!build.ok) {
      return { outcome: "skip", detail: "pnpm build:ci failed" };
    }

    // Run ONLY the failing specs without raising retries or timeouts.
    const testRun = runCommand(pnpmBin, ["exec", "playwright", "test", ...existingSpecs], {
      cwd: repoRoot,
      env: childEnv,
      inherit: true,
    });
    return {
      outcome: testRun.ok ? "pass" : "fail",
      detail: testRun.ok
        ? `passed (${existingSpecs.join(", ")})`
        : `failed (${existingSpecs.join(", ")})`,
    };
  };
}

export function createGitHubApi({ token, repo }) {
  const [owner, name] = String(repo || "").split("/");
  if (!owner || !name) {
    throw new Error(`Invalid GITHUB_REPOSITORY: ${repo}`);
  }
  const baseUrl = `https://api.github.com/repos/${owner}/${name}`;

  async function request(method, apiPath, body) {
    const res = await fetch(`${baseUrl}${apiPath}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      throw new Error(`GitHub API ${method} ${apiPath} failed (${res.status}): ${data?.message || text}`);
    }
    return data;
  }

  async function paginate(apiPath, { perPage = 100, maxPages = 10 } = {}) {
    const items = [];
    const sep = apiPath.includes("?") ? "&" : "?";
    for (let page = 1; page <= maxPages; page += 1) {
      const pageItems = await request("GET", `${apiPath}${sep}per_page=${perPage}&page=${page}`);
      if (!Array.isArray(pageItems) || pageItems.length === 0) break;
      items.push(...pageItems);
      if (pageItems.length < perPage) break;
    }
    return items;
  }

  return {
    listOpenIssues: (labels = "", perPage = 100) =>
      paginate(
        labels
          ? `/issues?state=open&labels=${encodeURIComponent(labels)}`
          : "/issues?state=open",
        { perPage },
      ),
    createIssue: ({ title, body, labels }) =>
      request("POST", "/issues", { title, body, labels }),
    listIssueComments: (issueNumber) =>
      paginate(`/issues/${issueNumber}/comments`),
    commentOnIssue: (issueNumber, body) =>
      request("POST", `/issues/${issueNumber}/comments`, { body }),
    listOpenPulls: (head) =>
      paginate(
        head
          ? `/pulls?state=open&head=${encodeURIComponent(`${owner}:${head}`)}`
          : "/pulls?state=open",
      ),
    createPull: ({ title, body, head, base }) =>
      request("POST", "/pulls", { title, body, head, base }),
    closePull: (pullNumber) =>
      request("PATCH", `/pulls/${pullNumber}`, { state: "closed" }),
    closeIssue: (issueNumber, stateReason = "not_planned") =>
      request("PATCH", `/issues/${issueNumber}`, { state: "closed", state_reason: stateReason }),
    deleteRef: (ref) =>
      request("DELETE", `/git/refs/${ref}`),
    listRunJobs: (runId, attempt = null) =>
      request(
        "GET",
        attempt
          ? `/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`
          : `/actions/runs/${runId}/jobs?filter=latest&per_page=100`,
      ),
  };
}

const TRUSTED_COMMENT_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

function isTrustedAutomationComment(comment) {
  if (!comment || typeof comment !== "object") return false;
  if (comment.user?.type === "Bot") return true;
  if (comment.author_association) {
    return TRUSTED_COMMENT_ASSOCIATIONS.has(String(comment.author_association).toUpperCase());
  }
  return !comment.user;
}

async function alreadyNotedCandidate(existing, candidateSha, githubApi) {
  const shortCand = String(candidateSha || "").slice(0, 8);
  if (!shortCand) return false;
  if (String(existing?.body || "").includes(shortCand)) return true;
  if (typeof githubApi?.listIssueComments === "function" && existing?.number) {
    try {
      const comments = await githubApi.listIssueComments(existing.number);
      if (
        (comments || []).some(
          (c) => isTrustedAutomationComment(c) && String(c?.body || "").includes(shortCand),
        )
      ) {
        return true;
      }
    } catch {
      // Fall through and post comment if listing comments fails
    }
  }
  return false;
}

export async function recordFlakySpecIssues({
  flakyOnRerun,
  runUrl,
  candidateSha,
  githubApi,
  defaultOwner = "@eambutu",
  expiryDays = 14,
  now = new Date(),
}) {
  if (!Array.isArray(flakyOnRerun) || flakyOnRerun.length === 0) return [];

  const bySpec = new Map();
  for (const item of flakyOnRerun) {
    const key = item.file || `shard-${item.shard}`;
    if (!bySpec.has(key)) bySpec.set(key, []);
    bySpec.get(key).push(item);
  }

  const openIssues = await githubApi.listOpenIssues("area:ci");
  const issuesOnly = (openIssues || []).filter((item) => !item.pull_request);
  const suggestedExpiry = addUtcDays(now, expiryDays);
  const recorded = [];

  for (const [specKey, items] of bySpec.entries()) {
    const marker = `<!-- release-train-flake: ${specKey} -->`;
    const existing = issuesOnly.find((issue) => String(issue.body || "").includes(marker));
    const lines = items.map(
      (i) => `- **${i.title}** (shard ${i.shard}): ${i.error || "passed on rerun"}`,
    );

    if (existing) {
      if (await alreadyNotedCandidate(existing, candidateSha, githubApi)) {
        recorded.push({ spec: specKey, action: "existing", issueNumber: existing.number, issueUrl: existing.html_url });
        continue;
      }
      const commentBody = [
        `Flaked again on release train run ${runUrl} at \`${candidateSha.slice(0, 8)}\` (failed Pass 1, passed Pass 2 rerun):`,
        "",
        ...lines,
      ].join("\n");
      await githubApi.commentOnIssue(existing.number, commentBody);
      recorded.push({ spec: specKey, action: "commented", issueNumber: existing.number, issueUrl: existing.html_url });
      continue;
    }

    const quarantineSnippet = SPEC_PATH_RE.test(specKey)
      ? [
          "",
          "If this spec needs temporary quarantine while being fixed, add an entry to `tests/quarantine.json` (quarantined specs still run and report):",
          "```json",
          JSON.stringify(
            {
              spec: specKey,
              owner: defaultOwner,
              issue: 0,
              expiresAt: suggestedExpiry,
              reason: "Flaked on release train rerun; replace issue with this issue number",
            },
            null,
            2,
          ),
          "```",
        ].join("\n")
      : "";

    const body = [
      marker,
      `Detected a flaky spec on release train run ${runUrl} at \`${candidateSha.slice(0, 8)}\`.`,
      "The test failed on Pass 1 and passed on the automatic single rerun (Pass 2).",
      "",
      `- **Spec**: \`${specKey}\``,
      `- **Suggested owner**: ${defaultOwner}`,
      `- **Suggested quarantine expiry (if quarantined)**: \`${suggestedExpiry}\``,
      "",
      "### Observed failures before passing on rerun",
      ...lines,
      quarantineSnippet,
    ].join("\n");

    const created = await githubApi.createIssue({
      title: `Flaky spec on release train: ${specKey}`,
      body,
      labels: ["area:factory", "area:ci"],
    });
    recorded.push({ spec: specKey, action: "created", issueNumber: created.number, issueUrl: created.html_url });
  }

  return recorded;
}

export function formatRevertIssueTitle(shortSha, failingSpecs) {
  const specs = Array.isArray(failingSpecs) ? failingSpecs.filter(Boolean) : [];
  let specSummary = "release train";
  if (specs.length > 0) {
    const shown = specs.slice(0, 2).join(", ");
    const remaining = specs.length - 2;
    specSummary = remaining > 0 ? `${shown} (+${remaining} more)` : shown;
  }
  const raw = `Revert ${shortSha}: release train failure in ${specSummary}`;
  return raw.length > 240 ? `${raw.slice(0, 237)}...` : raw;
}

export async function openRevertPullRequest({
  culpritSha,
  culpritSubject,
  lastGoodSha,
  failingSpecs,
  tested,
  runUrl,
  candidateSha,
  repo = "",
  baseBranch = "main",
  repoRoot = DEFAULT_REPO_ROOT,
  gitExec = (args) => runCommand("git", args, { cwd: repoRoot }),
  githubApi,
}) {
  const shortSha = culpritSha.slice(0, 8);
  const branch = `revert/release-train-${shortSha}`;
  const prMarker = `<!-- release-train-revert: ${culpritSha} -->`;
  const issueMarker = `<!-- release-train-regression: ${culpritSha} -->`;
  const expectedRepo = String(repo || "").trim().toLowerCase();

  // 1. Reuse existing open same-repo revert PR if one already exists (never trust fork PRs)
  const isSameRepoPr = (pr) => {
    const headRepo = String(pr.head?.repo?.full_name || "").trim().toLowerCase();
    const baseRepo = String(pr.base?.repo?.full_name || "").trim().toLowerCase();
    if (expectedRepo) {
      return headRepo === expectedRepo;
    }
    if (headRepo && baseRepo) {
      return headRepo === baseRepo;
    }
    return true;
  };
  const existingPrs = await githubApi.listOpenPulls(branch);
  const existingPr = (existingPrs || []).find(
    (pr) => isSameRepoPr(pr) && (pr.head?.ref === branch || String(pr.body || "").includes(prMarker)),
  );
  if (existingPr) {
    if (!(await alreadyNotedCandidate(existingPr, candidateSha, githubApi))) {
      await githubApi.commentOnIssue(
        existingPr.number,
        `Release train failed again at \`${candidateSha.slice(0, 8)}\` and bisected to \`${shortSha}\`: ${runUrl}`,
      );
    }
    return {
      status: "existing_pr",
      prNumber: existingPr.number,
      prUrl: existingPr.html_url,
      branch,
    };
  }

  // 2. Create or reuse a roadmap tracking issue so roadmap-guardrail.yml passes
  const openIssues = await githubApi.listOpenIssues("area:factory");
  const existingIssue = (openIssues || []).find(
    (issue) => !issue.pull_request && String(issue.body || "").includes(issueMarker),
  );

  let trackingIssue = existingIssue;
  if (!trackingIssue) {
    const issueBody = [
      issueMarker,
      `Release train run ${runUrl} failed repeatedly at \`${candidateSha.slice(0, 8)}\`.`,
      `Automated bisection using only the failing spec(s) identified \`${culpritSha}\` (${culpritSubject || "no subject"}) as the culprit.`,
      "",
      `- **Failing spec(s)**: ${failingSpecs.map((s) => `\`${s}\``).join(", ")}`,
      `- **Last known good commit**: \`${lastGoodSha}\``,
      `- **Culprit commit**: \`${culpritSha}\``,
      "",
      "Recovery opens a revert PR that goes through normal CI and merge train (no direct push).",
    ].join("\n");

    trackingIssue = await githubApi.createIssue({
      title: formatRevertIssueTitle(shortSha, failingSpecs),
      body: issueBody,
      labels: ["roadmap", "area:factory", "status:in-progress"],
    });
  }

  // 3. Create revert branch from origin/main and revert culprit (never push directly to main/production)
  const fetchRes = gitExec(["fetch", "origin", baseBranch]);
  if (!fetchRes.ok) {
    throw new Error(`git fetch origin ${baseBranch} failed: ${fetchRes.stderr}`);
  }
  const checkoutRes = gitExec(["checkout", "-B", branch, `origin/${baseBranch}`]);
  if (!checkoutRes.ok) {
    throw new Error(`git checkout -B ${branch} failed: ${checkoutRes.stderr}`);
  }

  const parentsRes = gitExec(["rev-list", "--parents", "-n", "1", culpritSha]);
  const parentCount = parentsRes.ok ? parentsRes.stdout.split(/\s+/).filter(Boolean).length - 1 : 1;
  const gitIdentityArgs = [
    "-c",
    "user.name=github-actions[bot]",
    "-c",
    "user.email=41898282+github-actions[bot]@users.noreply.github.com",
  ];
  const revertArgs =
    parentCount > 1
      ? [...gitIdentityArgs, "revert", "--no-edit", "-m", "1", culpritSha]
      : [...gitIdentityArgs, "revert", "--no-edit", culpritSha];

  const revertRes = gitExec(revertArgs);
  if (!revertRes.ok) {
    gitExec(["revert", "--abort"]);
    const conflictMarker = `conflict-${candidateSha.slice(0, 8)}`;
    const alreadyNotedConflict =
      existingIssue &&
      typeof githubApi?.listIssueComments === "function" &&
      (await githubApi.listIssueComments(trackingIssue.number).catch(() => [])).some(
        (c) => isTrustedAutomationComment(c) && String(c?.body || "").includes(conflictMarker),
      );
    if (!alreadyNotedConflict) {
      await githubApi.commentOnIssue(
        trackingIssue.number,
        [
          `<!-- ${conflictMarker} -->`,
          `Automatic \`git revert ${shortSha}\` encountered merge conflicts on \`${baseBranch}\` at \`${candidateSha.slice(0, 8)}\` and was aborted cleanly.`,
          `Failing run: ${runUrl}`,
          "",
          "Please revert or fix manually via a normal PR.",
        ].join("\n"),
      );
    }
    return {
      status: "revert_conflict",
      issueNumber: trackingIssue.number,
      issueUrl: trackingIssue.html_url,
      branch,
    };
  }

  const pushRes = gitExec(["push", "--force-with-lease", "origin", `HEAD:refs/heads/${branch}`]);
  if (!pushRes.ok) {
    throw new Error(`git push ${branch} failed: ${pushRes.stderr}`);
  }

  const cleanSubject = (culpritSubject || shortSha).replace(/\s+/g, " ").trim().slice(0, 72);
  const testedLines = (tested || []).map(
    (t) => `- \`${t.sha.slice(0, 8)}\` (${t.role}): **${t.outcome}**${t.detail ? ` — ${t.detail}` : ""}`,
  );
  const prBody = [
    prMarker,
    `Closes #${trackingIssue.number}`,
    "",
    `Automatically generated revert of \`${culpritSha}\` after release train failure.`,
    "",
    `- **Failing release train run**: ${runUrl}`,
    `- **Candidate SHA**: \`${candidateSha}\``,
    `- **Last known good SHA**: \`${lastGoodSha}\``,
    `- **Culprit commit**: \`${culpritSha}\` — ${culpritSubject || "(no subject)"}`,
    `- **Failing spec(s)**: ${failingSpecs.map((s) => `\`${s}\``).join(", ")}`,
    "",
    "### Bisect trace",
    ...testedLines,
    "",
    "This revert PR goes through normal CI and merge train (nothing was pushed directly to `main` or `production`).",
  ].join("\n");

  const pr = await githubApi.createPull({
    title: `Revert "${cleanSubject}"`,
    body: prBody,
    head: branch,
    base: baseBranch,
  });

  return {
    status: "opened_pr",
    prNumber: pr.number,
    prUrl: pr.html_url,
    issueNumber: trackingIssue.number,
    issueUrl: trackingIssue.html_url,
    branch,
  };
}

const REVERT_PR_MARKER_RE = /<!--\s*release-train-revert:\s*([0-9a-f]{7,40})\s*-->/i;

export async function closeObsoleteRevertPullRequests({
  promotedSha,
  runUrl = "",
  repo = "",
  repoRoot = DEFAULT_REPO_ROOT,
  gitExec = (args) => runCommand("git", args, { cwd: repoRoot }),
  githubApi,
}) {
  const expectedRepo = String(repo || "").trim().toLowerCase();
  const shortPromoted = String(promotedSha || "").slice(0, 8);
  if (!promotedSha) {
    return { closedPrs: [], closedIssues: [] };
  }
  const openPulls = (await githubApi.listOpenPulls()) || [];

  const isSameRepoPr = (pr) => {
    const headRepo = String(pr.head?.repo?.full_name || "").trim().toLowerCase();
    const baseRepo = String(pr.base?.repo?.full_name || "").trim().toLowerCase();
    if (expectedRepo) return headRepo === expectedRepo;
    if (headRepo && baseRepo) return headRepo === baseRepo;
    return true;
  };

  const candidates = openPulls.filter((pr) => {
    if (!isSameRepoPr(pr)) return false;
    const headRef = String(pr.head?.ref || "");
    if (!headRef.startsWith("revert/release-train-")) return false;
    const author = String(pr.user?.login || "").toLowerCase();
    if (author && !author.endsWith("[bot]") && author !== "github-actions") return false;
    const match = REVERT_PR_MARKER_RE.exec(String(pr.body || ""));
    if (!match) return false;
    const culpritSha = match[1];
    // Only close a revert PR if the verified promoted commit actually contains the culprit commit.
    const anc = gitExec(["merge-base", "--is-ancestor", culpritSha, promotedSha]);
    return Boolean(anc && anc.ok);
  });

  if (candidates.length === 0) {
    return { closedPrs: [], closedIssues: [] };
  }

  const openFactoryIssues = (await githubApi.listOpenIssues("area:factory")) || [];
  const closedPrs = [];
  const closedIssues = [];

  for (const pr of candidates) {
    const match = REVERT_PR_MARKER_RE.exec(String(pr.body || ""));
    const culpritSha = match ? match[1] : "";
    const runRef = runUrl ? ` (${runUrl})` : "";
    await githubApi.commentOnIssue(
      pr.number,
      `Closing obsolete auto-revert PR: \`release-train.yml\` passed full verification at \`${shortPromoted}\`${runRef}.`,
    );
    await githubApi.closePull(pr.number);
    closedPrs.push(pr.number);

    if (pr.head?.ref && typeof githubApi.deleteRef === "function") {
      await githubApi.deleteRef(`heads/${pr.head.ref}`).catch(() => {});
    }

    if (culpritSha) {
      const issueMarker = `<!-- release-train-regression: ${culpritSha} -->`;
      const linkedIssue = openFactoryIssues.find(
        (issue) => !issue.pull_request && String(issue.body || "").includes(issueMarker),
      );
      if (linkedIssue && typeof githubApi.closeIssue === "function") {
        await githubApi.commentOnIssue(
          linkedIssue.number,
          `Closing alongside obsolete revert PR #${pr.number} — \`release-train.yml\` passed full verification at \`${shortPromoted}\`${runRef}.`,
        );
        await githubApi.closeIssue(linkedIssue.number, "not_planned");
        closedIssues.push(linkedIssue.number);
      }
    }
  }

  return { closedPrs, closedIssues };
}

export async function recordInconclusiveIssue({
  bisectResult,
  runUrl,
  candidateSha,
  prodSha,
  githubApi,
}) {
  const shortCand = candidateSha.slice(0, 8);
  const marker = `<!-- release-train-inconclusive: ${candidateSha} -->`;
  const diagMarker = `<!-- release-train-inconclusive-diag: ${bisectResult.reason}:${(bisectResult.failingSpecs || []).join(",")} -->`;
  const openIssues = await githubApi.listOpenIssues("area:ci");
  const existing = (openIssues || []).find(
    (issue) => !issue.pull_request && String(issue.body || "").includes(marker),
  );

  const testedLines = (bisectResult.tested || []).map(
    (t) => `- \`${t.sha.slice(0, 8)}\` (${t.role}): **${t.outcome}**${t.detail ? ` — ${t.detail}` : ""}`,
  );

  if (existing) {
    let alreadyHasDiag = String(existing.body || "").includes(diagMarker);
    if (!alreadyHasDiag && typeof githubApi?.listIssueComments === "function") {
      const comments = await githubApi.listIssueComments(existing.number).catch(() => []);
      alreadyHasDiag = (comments || []).some(
        (c) => isTrustedAutomationComment(c) && String(c?.body || "").includes(diagMarker),
      );
    }
    if (alreadyHasDiag) {
      return { action: "existing", issueNumber: existing.number, issueUrl: existing.html_url };
    }
    await githubApi.commentOnIssue(
      existing.number,
      [
        diagMarker,
        `Bisection reached a new inconclusive result (\`${bisectResult.reason}\`) on run ${runUrl}.`,
        `- **Failing spec(s)**: ${(bisectResult.failingSpecs || []).map((s) => `\`${s}\``).join(", ") || "(none identified)"}`,
      ].join("\n"),
    );
    return { action: "commented", issueNumber: existing.number, issueUrl: existing.html_url };
  }

  const body = [
    marker,
    diagMarker,
    `Release train run ${runUrl} failed repeatedly at \`${shortCand}\`, and automated bisection was **inconclusive** (\`${bisectResult.reason}\`).`,
    "",
    `- **Production baseline**: \`${prodSha || "<none>"}\``,
    `- **Candidate SHA**: \`${candidateSha}\``,
    `- **Failing spec(s)**: ${(bisectResult.failingSpecs || []).map((s) => `\`${s}\``).join(", ") || "(none identified)"}`,
    "",
    "### Bisect trace",
    ...(testedLines.length > 0 ? testedLines : ["- (no commits tested)"]),
  ].join("\n");

  const created = await githubApi.createIssue({
    title: `Release train bisect inconclusive at ${shortCand} (${bisectResult.reason})`,
    body,
    labels: ["area:factory", "area:ci"],
  });
  return { action: "created", issueNumber: created.number, issueUrl: created.html_url };
}

export function formatRecoverySummary({ evaluation, flakyIssues = [], bisectResult = null, revertResult = null }) {
  const lines = ["### Release Train Recovery", ""];

  lines.push(`- **Outcome**: \`${evaluation.outcome}\``);
  lines.push(`- **Release blocked**: ${evaluation.recovered ? "No (recovered on rerun / active quarantine)" : "Yes (repeated unquarantined failure)"}`);
  lines.push("");

  if (evaluation.flakyOnRerun.length > 0) {
    lines.push("#### Flaky Specs (Failed Pass 1, Passed Rerun)", "");
    lines.push("| Spec | Test | Shard | Initial Error |");
    lines.push("| --- | --- | ---: | --- |");
    for (const item of evaluation.flakyOnRerun) {
      lines.push(`| \`${item.file || "(runner)"}\` | ${item.title} | ${item.shard} | ${item.error} |`);
    }
    if (flakyIssues.length > 0) {
      lines.push("");
      for (const issue of flakyIssues) {
        lines.push(`- Tracking issue (${issue.action}): #${issue.issueNumber} (${issue.spec})`);
      }
    }
    lines.push("");
  }

  if (evaluation.quarantinedFailures.length > 0) {
    lines.push("#### Quarantined Failures (Still Run & Reported)", "");
    lines.push("| Spec | Test | Owner | Expires | Issue |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const item of evaluation.quarantinedFailures) {
      lines.push(
        `| \`${item.file}\` | ${item.title} | ${item.quarantine.owner} | ${item.quarantine.expiresAt} | #${item.quarantine.issue} |`,
      );
    }
    lines.push("");
  }

  if (evaluation.expiredQuarantines.length > 0) {
    lines.push("#### Expired Quarantine Entries (Treated as Blocking)", "");
    for (const entry of evaluation.expiredQuarantines) {
      lines.push(`- \`${entry.spec}\` (owner ${entry.owner}, expired ${entry.expiresAt}, issue #${entry.issue})`);
    }
    lines.push("");
  }

  if (bisectResult) {
    lines.push("#### Bisection Result", "");
    if (bisectResult.status === "culprit_found") {
      lines.push(`- **Culprit commit**: \`${bisectResult.culpritSha}\` (last good: \`${bisectResult.lastGoodSha}\`)`);
    } else {
      lines.push(`- **Inconclusive**: \`${bisectResult.reason}\``);
    }
    if (revertResult?.prUrl) {
      lines.push(`- **Revert PR**: ${revertResult.prUrl}`);
    } else if (revertResult?.status === "revert_conflict") {
      lines.push(`- **Revert conflict**: manual revert required (issue #${revertResult.issueNumber})`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function writeGithubOutput(outputs) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  const lines = Object.entries(outputs).map(([k, v]) => `${k}=${v}`);
  fs.appendFileSync(outputPath, `${lines.join("\n")}\n`, "utf8");
}

function appendStepSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  fs.appendFileSync(summaryPath, `${markdown}\n`, "utf8");
}

function parseFlags(argv) {
  const flags = {};
  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    if (eq === -1) {
      flags[arg.slice(2)] = true;
    } else {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
    }
  }
  return flags;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  const repoRoot = flags["repo-root"] ? path.resolve(flags["repo-root"]) : DEFAULT_REPO_ROOT;
  const quarantinePath = flags.quarantine
    ? path.resolve(flags.quarantine)
    : path.join(repoRoot, "tests", "quarantine.json");

  if (command === "validate-quarantine") {
    const result = loadQuarantineManifest(quarantinePath, { repoRoot, checkFiles: true });
    if (!result.valid) {
      console.error("[quarantine] Validation failed:");
      for (const err of result.errors) console.error(`  - ${err}`);
      process.exit(1);
    }
    console.log(`[quarantine] Valid (${result.entries.length} entries).`);
    return;
  }

  const quarantine = loadQuarantineManifest(quarantinePath, { repoRoot, checkFiles: false });
  if (!quarantine.valid) {
    console.warn("[release-train-recovery] Quarantine manifest invalid, ignoring entries:", quarantine.errors);
  }
  const activeQuarantineEntries = quarantine.valid ? quarantine.entries : [];

  if (command === "triage-pass1") {
    const pass1Dir = path.resolve(flags["pass1-dir"] || "artifacts/pass1");
    const shardPrefix = String(flags["shard-prefix"] || "release-train-results-shard-");
    const shardTotal = Number(flags["shard-total"] || 16);
    const outFile = path.resolve(flags.out || "pass1-triage.json");
    let jobConclusions = {};

    if (process.env.GITHUB_TOKEN && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID) {
      const api = createGitHubApi({
        token: process.env.GITHUB_TOKEN,
        repo: process.env.GITHUB_REPOSITORY,
      });
      // Query filter=latest (not /attempts/{attempt}) so shards that already passed on an
      // earlier attempt during "Re-run failed jobs" still show conclusion=success and are not re-queued.
      const data = await api.listRunJobs(process.env.GITHUB_RUN_ID);
      jobConclusions = extractShardConclusionsFromJobs(data.jobs, "full-suite");
    }

    const pass1Reports = readShardReports(pass1Dir, shardPrefix);
    const triage = triagePass1({
      pass1Reports,
      shardTotal,
      jobConclusions,
      quarantineEntries: activeQuarantineEntries,
    });

    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(triage, null, 2), "utf8");
    writeGithubOutput({
      failed_shards: JSON.stringify(triage.failedShards),
      has_failed_shards: triage.hasFailedShards ? "true" : "false",
    });
    console.log(`[release-train-recovery] Pass 1 failed shards: ${JSON.stringify(triage.failedShards)}`);
    return;
  }

  if (command === "evaluate-rerun") {
    const triageFile = path.resolve(flags["triage-file"] || "artifacts/triage/pass1-triage.json");
    const pass2Dir = path.resolve(flags["pass2-dir"] || "artifacts/pass2");
    const shardPrefix = String(flags["shard-prefix"] || "release-train-rerun-shard-");
    const outFile = path.resolve(flags.out || "rerun-evaluation.json");
    const candidateSha = String(flags["candidate-sha"] || process.env.CANDIDATE_SHA || "");
    const runUrl =
      String(flags["run-url"] || "") ||
      (process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
        ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
        : "");

    const pass1Triage = JSON.parse(fs.readFileSync(triageFile, "utf8"));
    let rerunJobConclusions = {};
    let api = null;
    if (process.env.GITHUB_TOKEN && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID) {
      api = createGitHubApi({
        token: process.env.GITHUB_TOKEN,
        repo: process.env.GITHUB_REPOSITORY,
      });
      const data = await api.listRunJobs(
        process.env.GITHUB_RUN_ID,
        process.env.GITHUB_RUN_ATTEMPT || null,
      );
      rerunJobConclusions = extractShardConclusionsFromJobs(data.jobs, "rerun-failed-shards");
    }

    const pass2Reports = readShardReports(pass2Dir, shardPrefix);
    const evaluation = evaluateRerun({
      pass1Triage,
      pass2Reports,
      rerunJobConclusions,
      quarantineEntries: activeQuarantineEntries,
    });

    let flakyIssues = [];
    if (api && !flags["skip-flaky-issues"] && evaluation.flakyOnRerun.length > 0) {
      try {
        flakyIssues = await recordFlakySpecIssues({
          flakyOnRerun: evaluation.flakyOnRerun,
          runUrl,
          candidateSha,
          githubApi: api,
        });
      } catch (err) {
        console.warn(
          `[release-train-recovery] Warning: failed to record flaky tracking issue(s) (${err.message}); preserving rerun recovery result.`,
        );
      }
    }

    const payload = { evaluation, flakyIssues };
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(payload, null, 2), "utf8");

    writeGithubOutput({
      recovered: evaluation.recovered ? "true" : "false",
      clean_rerun:
        evaluation.recovered && evaluation.quarantinedFailures.length === 0 ? "true" : "false",
      outcome: evaluation.outcome,
      failing_specs: JSON.stringify(evaluation.failingSpecs),
    });

    const md = formatRecoverySummary({ evaluation, flakyIssues });
    console.log(md);
    if (evaluation.recovered) {
      appendStepSummary(md);
    }
    return;
  }

  if (command === "bisect") {
    const evalFile = path.resolve(flags["eval-file"] || "rerun-evaluation.json");
    const outFile = path.resolve(flags.out || "bisect-result.json");
    const prodSha = String(flags["prod-sha"] || process.env.PROD_SHA || "");
    const candidateSha = String(flags["candidate-sha"] || process.env.CANDIDATE_SHA || "");
    const maxSteps = Number(flags["max-steps"] || 10);

    const { evaluation } = JSON.parse(fs.readFileSync(evalFile, "utf8"));
    const commits = getCommitRange(repoRoot, prodSha, candidateSha);
    const runner = createGitBisectRunner({ repoRoot });

    let bisectResult;
    try {
      bisectResult = await bisectCommits({
        commits,
        failingSpecs: evaluation.failingSpecs,
        testCommit: runner,
        maxSteps,
      });
    } finally {
      if (candidateSha) {
        runCommand("git", ["checkout", "--detach", "--force", candidateSha], { cwd: repoRoot });
      }
    }

    let culpritSubject = "";
    if (bisectResult.status === "culprit_found") {
      const subj = runCommand("git", ["show", "-s", "--format=%s", bisectResult.culpritSha], { cwd: repoRoot });
      culpritSubject = subj.ok ? subj.stdout : "";
    }

    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify({ bisectResult, culpritSubject }, null, 2), "utf8");
    writeGithubOutput({
      outcome: bisectResult.status === "culprit_found" ? "culprit_found" : "inconclusive",
      culprit_sha: bisectResult.culpritSha || "",
    });
    return;
  }

  // Runs in a separate job after bisection so API and push tokens never share a
  // runner with the untrusted commits bisection installed, built and tested.
  if (command === "report-recovery") {
    const evalFile = path.resolve(flags["eval-file"] || "rerun-evaluation.json");
    const bisectFile = flags["bisect-file"] ? path.resolve(flags["bisect-file"]) : "";
    const prodSha = String(flags["prod-sha"] || process.env.PROD_SHA || "");
    const candidateSha = String(flags["candidate-sha"] || process.env.CANDIDATE_SHA || "");
    const baseBranch = String(flags["base-branch"] || "main");
    const runUrl =
      String(flags["run-url"] || "") ||
      (process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
        ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
        : "");

    const { evaluation, bisectResult } = trustedRecoveryReport(
      {
        evaluation: JSON.parse(fs.readFileSync(evalFile, "utf8")).evaluation,
        bisectResult:
          (bisectFile && fs.existsSync(bisectFile) ? JSON.parse(fs.readFileSync(bisectFile, "utf8")).bisectResult : null) ?? null,
      },
      (file) => fs.existsSync(path.join(repoRoot, file)),
    );
    const culprit = trustedCulprit(bisectResult, getCommitRange(repoRoot, prodSha, candidateSha));
    if (bisectResult?.status === "culprit_found" && !culprit) {
      console.warn(
        `[release-train-recovery] Ignoring culprit ${String(bisectResult.culpritSha)}: not a commit between production and the candidate.`,
      );
    }

    const token = process.env.GITHUB_TOKEN || "";
    const api =
      token && process.env.GITHUB_REPOSITORY
        ? createGitHubApi({ token, repo: process.env.GITHUB_REPOSITORY })
        : null;

    let flakyIssues = [];
    if (api && evaluation.flakyOnRerun.length > 0) {
      try {
        flakyIssues = await recordFlakySpecIssues({
          flakyOnRerun: evaluation.flakyOnRerun,
          runUrl,
          candidateSha,
          githubApi: api,
        });
      } catch (err) {
        console.warn(
          `[release-train-recovery] Warning: failed to record flaky tracking issue(s) (${err.message}); preserving rerun recovery result.`,
        );
      }
    }

    let revertResult = null;
    let outcome = bisectResult ? "inconclusive" : evaluation.outcome;
    let culpritSha = "";

    if (culprit) {
      culpritSha = culprit.culpritSha;
      const subject = runCommand("git", ["log", "-1", "--format=%s", culpritSha], { cwd: repoRoot });
      const culpritSubject = subject.ok ? subject.stdout : "";
      if (api) {
        const gitEnv = gitAuthEnv(token);
        revertResult = await openRevertPullRequest({
          culpritSha,
          culpritSubject,
          lastGoodSha: culprit.lastGoodSha,
          failingSpecs: bisectResult.failingSpecs,
          tested: bisectResult.tested,
          runUrl,
          candidateSha,
          repo: process.env.GITHUB_REPOSITORY || "",
          baseBranch,
          repoRoot,
          gitExec: (args) => runCommand("git", args, { cwd: repoRoot, env: gitEnv }),
          githubApi: api,
        });
        outcome =
          revertResult.status === "revert_conflict" ? "culprit_revert_conflict" : "culprit_revert_pr";
      } else {
        outcome = "culprit_found";
      }
    } else if (bisectResult && api) {
      await recordInconclusiveIssue({
        bisectResult,
        runUrl,
        candidateSha,
        prodSha,
        githubApi: api,
      });
    }

    writeGithubOutput({
      outcome,
      culprit_sha: culpritSha,
      revert_pr_url: revertResult?.prUrl || "",
    });

    const md = formatRecoverySummary({ evaluation, flakyIssues, bisectResult, revertResult });
    console.log(md);
    appendStepSummary(md);
    return;
  }

  if (command === "cleanup-obsolete-reverts") {
    const promotedSha = String(flags["promoted-sha"] || process.env.PROMOTED_SHA || "");
    const runUrl =
      String(flags["run-url"] || "") ||
      (process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
        ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
        : "");
    if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_REPOSITORY) {
      console.log("[release-train-recovery] Skipping obsolete revert cleanup (no GitHub API credentials).");
      return;
    }
    const api = createGitHubApi({
      token: process.env.GITHUB_TOKEN,
      repo: process.env.GITHUB_REPOSITORY,
    });
    const result = await closeObsoleteRevertPullRequests({
      promotedSha,
      runUrl,
      repo: process.env.GITHUB_REPOSITORY,
      repoRoot,
      githubApi: api,
    });
    console.log(
      `[release-train-recovery] Closed ${result.closedPrs.length} obsolete revert PR(s) (${result.closedPrs.join(", ") || "none"}) and ${result.closedIssues.length} tracking issue(s).`,
    );
    return;
  }

  console.error(
    "Usage: node scripts/release-train-recovery.mjs <validate-quarantine|triage-pass1|evaluate-rerun|bisect|report-recovery|cleanup-obsolete-reverts>",
  );
  process.exit(2);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().catch((err) => {
    console.error("[release-train-recovery] Fatal error:", err);
    process.exit(1);
  });
}
