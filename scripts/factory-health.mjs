#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const hour = 3600000;
const day = 24 * hour;
const title = "Factory health";
const label = "factory:alert";
const workflow = "actions/workflows/ci-guardrails.yml/runs";
const releaseTrainWorkflow = "actions/workflows/release-train.yml/runs";

export const DEFAULT_WORKFLOW_RUN_THROTTLE_MS = 10 * 60 * 1000;
export const DEFAULT_STALE_MAIN_CI_MINUTES = 60;
const CLOCK_SKEW_MS = 60 * 1000;

export const HOTSPOT_ISSUE_MARKER = "<!-- factory-health:hotspot-refactor -->";
export const HOTSPOT_ISSUE_TITLE = "Factory health: scoping refactor for PR file hotspots";
export const HOTSPOT_ISSUE_LABELS = ["roadmap", "area:factory", "status:triage"];

export const DEFAULT_HOTSPOT_CONFIG = {
  maxMergedPrs: 30,
  windowDays: 7,
  threshold: 0.3,
  minMergedPrs: 10,
  maxCoEdited: 5,
  maxReportedFiles: 10,
};

const DEFAULT_IGNORED_HOTSPOT_PATTERNS = [
  /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?)$/,
  /^src\/generated-[^/]+\.ts$/,
];

function sanitizeInline(text) {
  return String(text)
    .replace(/[\r\n`<>|]/g, " ")
    .replace(/@/g, "@\u200b")
    .trim();
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeHotspotConfig(config = {}) {
  const positiveInt = (val, fallback) =>
    Number.isInteger(val) && val > 0 ? val : fallback;
  const threshold =
    typeof config.threshold === "number" && Number.isFinite(config.threshold) && config.threshold > 0 && config.threshold < 1
      ? config.threshold
      : DEFAULT_HOTSPOT_CONFIG.threshold;
  return {
    maxMergedPrs: positiveInt(config.maxMergedPrs, DEFAULT_HOTSPOT_CONFIG.maxMergedPrs),
    windowDays: positiveInt(config.windowDays, DEFAULT_HOTSPOT_CONFIG.windowDays),
    threshold,
    minMergedPrs: positiveInt(config.minMergedPrs, DEFAULT_HOTSPOT_CONFIG.minMergedPrs),
    maxCoEdited: positiveInt(config.maxCoEdited, DEFAULT_HOTSPOT_CONFIG.maxCoEdited),
    maxReportedFiles: positiveInt(config.maxReportedFiles, DEFAULT_HOTSPOT_CONFIG.maxReportedFiles),
    ignoredPatterns: Array.isArray(config.ignoredPatterns)
      ? config.ignoredPatterns
      : DEFAULT_IGNORED_HOTSPOT_PATTERNS,
  };
}

export function isIgnoredHotspotFile(filename, ignoredPatterns = DEFAULT_IGNORED_HOTSPOT_PATTERNS) {
  if (typeof filename !== "string" || !filename) return true;
  return ignoredPatterns.some((pattern) =>
    pattern instanceof RegExp ? pattern.test(filename) : filename === pattern,
  );
}

export function detectHotspots({ now, pulls = [], config } = {}) {
  const cfg = normalizeHotspotConfig(config);
  const windowStart = now - cfg.windowDays * day;
  const seenPrs = new Set();
  const windowPrs = pulls
    .filter((pr) => {
      if (!pr?.merged_at) return false;
      const mergedMs = Date.parse(pr.merged_at);
      if (!(mergedMs >= windowStart && mergedMs <= now)) return false;
      if (pr.number != null) {
        if (seenPrs.has(pr.number)) return false;
        seenPrs.add(pr.number);
      }
      return true;
    })
    .sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at) || (b.number ?? 0) - (a.number ?? 0))
    .slice(0, cfg.maxMergedPrs);

  const inspectedPrs = windowPrs.filter((pr) => Array.isArray(pr.files));
  const totalPrs = inspectedPrs.length;
  const missingPrFiles = windowPrs.length - totalPrs;
  const touchCounts = new Map();
  const coEditCounts = new Map();

  for (const pr of inspectedPrs) {
    const uniqueFiles = [
      ...new Set(
        pr.files
          .map((f) => (typeof f === "string" ? f : f?.filename))
          .filter((f) => typeof f === "string" && f.length > 0 && !isIgnoredHotspotFile(f, cfg.ignoredPatterns)),
      ),
    ];
    for (const file of uniqueFiles) {
      touchCounts.set(file, (touchCounts.get(file) ?? 0) + 1);
    }
    for (let i = 0; i < uniqueFiles.length; i++) {
      for (let j = i + 1; j < uniqueFiles.length; j++) {
        const a = uniqueFiles[i];
        const b = uniqueFiles[j];
        if (!coEditCounts.has(a)) coEditCounts.set(a, new Map());
        if (!coEditCounts.has(b)) coEditCounts.set(b, new Map());
        coEditCounts.get(a).set(b, (coEditCounts.get(a).get(b) ?? 0) + 1);
        coEditCounts.get(b).set(a, (coEditCounts.get(b).get(a) ?? 0) + 1);
      }
    }
  }

  const ranked = [...touchCounts.entries()]
    .map(([file, touches]) => {
      const rate = totalPrs ? touches / totalPrs : 0;
      const coMap = coEditCounts.get(file);
      const coEdited = coMap
        ? [...coMap.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .slice(0, cfg.maxCoEdited)
            .map(([coFile, count]) => ({ file: coFile, count }))
        : [];
      return { file, touches, rate, coEdited };
    })
    .sort((a, b) => b.touches - a.touches || a.file.localeCompare(b.file));

  const sampleSufficient = totalPrs >= cfg.minMergedPrs;
  const allFlagged = sampleSufficient ? ranked.filter((entry) => entry.rate > cfg.threshold) : [];
  const flagged = allFlagged.slice(0, cfg.maxReportedFiles);

  return {
    windowDays: cfg.windowDays,
    maxMergedPrs: cfg.maxMergedPrs,
    minMergedPrs: cfg.minMergedPrs,
    threshold: cfg.threshold,
    totalPrs,
    windowPrs: windowPrs.length,
    missingPrFiles,
    sampleSufficient,
    flaggedTotal: allFlagged.length,
    flagged,
    topFiles: ranked.slice(0, cfg.maxReportedFiles).map(({ file, touches, rate }) => ({
      file,
      touches,
      rate,
    })),
  };
}
const iso = (ms) => new Date(ms).toISOString();
const age = (end, start) => (Date.parse(end) - Date.parse(start)) / 60000;
const gate = (run) => run.jobs?.find((job) => job.name === "build-and-smoke");
const green = (run) => (gate(run)?.conclusion ?? run.conclusion) === "success";
const releaseGate = (run) => run.jobs?.find((job) => job.name === "promote");
const isSkippedReleaseVerification = (run) => {
  if (!Array.isArray(run.jobs) || !run.jobs.length) return false;
  const checkJob = run.jobs.find((job) => job.name === "check");
  const buildJob = run.jobs.find((job) => job.name === "build");
  return (
    buildJob?.conclusion === "skipped" &&
    checkJob?.conclusion !== "failure" &&
    checkJob?.conclusion !== "timed_out"
  );
};
const releaseGreen = (run) => {
  if (!Array.isArray(run.jobs) || !run.jobs.length) return false;
  const buildJob = run.jobs.find((job) => job.name === "build");
  const promoteJob = releaseGate(run);
  return buildJob?.conclusion === "success" && promoteJob?.conclusion === "success";
};
const releaseTrainMain = (run) =>
  (run.event === "schedule" || run.event === "workflow_dispatch") &&
  run.head_branch === "main" &&
  !isForkRun(run);
const isForkRun = (run) =>
  Boolean(run.head_repository?.id && run.repository?.id && run.head_repository.id !== run.repository.id);
const oldOpen = (pr, now) => pr.state === "open" && now - Date.parse(pr.created_at) > hour;

function greenForPull(pr, pulls) {
  // GitHub omits PR associations on fork runs. Only infer a unique source
  // branch, and never credit a run from before this PR was opened.
  const { repo, ref, sha } = pr.head;
  const uniqueSource = repo?.id && ref && !pulls.some((other) =>
    other.state === "open" && other.number !== pr.number &&
    other.head.repo?.id === repo.id && other.head.ref === ref && other.head.sha === sha
  );
  return (run) => {
    if (run.event !== "pull_request" || run.head_sha !== sha || !green(run)) return false;
    if (run.pull_requests?.length) return run.pull_requests.some(({ number }) => number === pr.number);
    return uniqueSource && run.head_repository?.id === repo.id && run.head_branch === ref &&
      Date.parse(run.created_at) >= Date.parse(pr.created_at);
  };
}

function percentile(values, p) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const i = (values.length - 1) * p;
  return values[Math.floor(i)] + (values[Math.ceil(i)] - values[Math.floor(i)]) * (i % 1);
}

function distribution(values) {
  return { samples: values.length, p50: percentile(values, 0.5), p90: percentile(values, 0.9) };
}

// Keep only test identity and outcome, never errors, stdout or attachments.
export function outcomes({ suites }) {
  const tests = new Map();
  function walk(nodes, parents, file) {
    for (const suite of nodes) {
      const source = suite.file || file;
      const path = suite.title && suite.title !== source ? [...parents, suite.title] : parents;
      for (const spec of suite.specs ?? []) {
        for (const test of spec.tests) {
          if (!["expected", "unexpected", "flaky"].includes(test.status)) continue;
          const name = [spec.file || source, ...path, spec.title, test.projectName]
            .filter(Boolean)
            .join(" › ");
          tests.set(name, tests.get(name) || test.status === "flaky");
        }
      }
      walk(suite.suites ?? [], path, source);
    }
  }
  walk(suites, [], "");
  return [...tests];
}

function windowStats(hours, now, runs, pulls, alerts) {
  const within = (date) => Date.parse(date) >= now - hours * hour && Date.parse(date) <= now;
  const recent = runs.filter((run) => within(run.created_at));
  const merged = pulls.filter((pr) => within(pr.merged_at));
  // Keep the chart on the same snapshot as merges/hour, oldest interval first.
  const mergeBuckets = [0, 0, 0, 0, 0, 0];
  if (hours === 2) {
    for (const pr of merged) {
      const intervalsAgo = Math.floor((now - Date.parse(pr.merged_at)) / (20 * 60000));
      mergeBuckets[Math.max(0, 5 - intervalsAgo)]++;
    }
  }
  const completed = recent.filter((run) => run.status === "completed");
  const waits = [],
    smoke = [],
    tests = new Map();
  for (const run of recent) {
    const jobs = (run.jobs ?? []).filter((job) => job.conclusion !== "skipped");
    for (const job of jobs) {
      if (job.status && !["in_progress", "completed"].includes(job.status)) continue;
      const wait = age(job.started_at, job.created_at);
      if (wait >= 0) waits.push(wait);
    }
    const shards = jobs.filter((job) => /^smoke-test\b/.test(job.name));
    if (
      shards.length &&
      shards.every((j) => j.conclusion !== "cancelled" && age(j.completed_at, j.started_at) >= 0)
    ) {
      const start = Math.min(...shards.map((j) => Date.parse(j.started_at)));
      const end = Math.max(...shards.map((j) => Date.parse(j.completed_at)));
      smoke.push((end - start) / 60000);
    }
    const seen = new Map();
    for (const [name, flaky] of run.tests ?? []) seen.set(name, seen.get(name) || flaky);
    for (const [name, flaky] of seen) {
      const test = tests.get(name) ?? { name: name.slice(0, 200), runs: 0, flaky: 0 };
      test.runs++;
      if (flaky) test.flaky++;
      tests.set(name, test);
    }
  }
  const flakes = [...tests.values()]
    .filter((t) => t.flaky)
    .map((t) => ({ ...t, rate: t.flaky / t.runs }))
    .sort((a, b) => b.rate - a.rate || b.runs - a.runs);
  const queueMinutes = distribution(waits);
  const visualRuns = recent
    .filter(
      (r) =>
        r.visualReport?.status === "scored" &&
        typeof r.visualReport.overallScore === "number",
    )
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const visualValues = visualRuns.map((r) => r.visualReport.overallScore);
  const visualSatisfaction = {
    ...distribution([...visualValues]),
    mean: visualValues.length
      ? visualValues.reduce((sum, v) => sum + v, 0) / visualValues.length
      : null,
    latest: visualRuns[0]?.visualReport.overallScore ?? null,
  };
  const mergeMinutes = percentile(
    merged.map((pr) => age(pr.merged_at, pr.created_at)),
    0.5,
  );
  if (queueMinutes.p50 > 10) alerts.push(`${hours}h queue p50 > 10m`);
  if (mergeMinutes > 15) alerts.push(`${hours}h merge median > 15m`);
  const offenders = flakes.filter((t) => t.runs >= 10 && t.rate > 0.05);
  if (offenders.length) alerts.push(`${hours}h: ${offenders.length} tests above 5% flakes (10+ runs)`);
  return {
    runs: recent.length,
    merges: merged.length,
    ...(hours === 2 ? { mergeBuckets } : {}),
    queueMinutes,
    smokeMinutes: distribution(smoke),
    mergeMinutes,
    mergesPerHour: merged.length / hours,
    runsPerMerge: merged.length ? recent.length / merged.length : null,
    cancellationRate: completed.length
      ? completed.filter((r) => r.conclusion === "cancelled").length / completed.length
      : null,
    flakyTests: [...new Set([...offenders, ...flakes])].slice(0, 10),
    missingJobs: recent.filter((r) => !r.jobs).length,
    missingReports: recent.reduce((n, r) => n + (r.missingReports ?? 0), 0),
    reports: recent.reduce((n, r) => n + (r.reports ?? 0), 0),
    visualSatisfaction,
  };
}

function formatThresholdPct(threshold) {
  return Number((threshold * 100).toPrecision(12)).toString();
}

export function health({ now, runs, releaseRuns = [], pulls, hotspotConfig }) {
  const alerts = [];
  const mainRuns = releaseRuns
    .filter(
      (r) =>
        releaseTrainMain(r) &&
        ["success", "failure", "timed_out"].includes(r.conclusion) &&
        !isSkippedReleaseVerification(r),
    )
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const last = mainRuns.find(releaseGreen);
  const firstBad =
    mainRuns.indexOf(last) === -1 ? mainRuns.at(-1) : mainRuns[mainRuns.indexOf(last) - 1];
  const lastGreenAt = last && (releaseGate(last)?.completed_at ?? last.updated_at);
  const latestMainRunStartMs = last ? Date.parse(last.created_at) : NaN;
  const unverifiedMainMerges =
    !firstBad && Number.isFinite(latestMainRunStartMs)
      ? pulls
          .filter((pr) => {
            if (!pr?.merged_at || (pr.base?.ref && pr.base.ref !== "main")) return false;
            const mergedMs = Date.parse(pr.merged_at);
            return Number.isFinite(mergedMs) && mergedMs > latestMainRunStartMs && mergedMs <= now;
          })
          .sort((a, b) => Date.parse(a.merged_at) - Date.parse(b.merged_at))
      : [];
  const oldestUnverifiedMergeAt = unverifiedMainMerges[0]?.merged_at ?? null;
  const staleMainCi =
    Boolean(oldestUnverifiedMergeAt) &&
    age(iso(now), oldestUnverifiedMergeAt) > DEFAULT_STALE_MAIN_CI_MINUTES;
  const redMinutes = !mainRuns.length
    ? null
    : firstBad
      ? Math.max(0, age(iso(now), lastGreenAt ?? firstBad.created_at))
      : staleMainCi
        ? null
        : 0;
  if (redMinutes > 20) alerts.push("main red > 20m");
  const windows = Object.fromEntries([2, 24].map((h) => [`${h}h`, windowStats(h, now, runs, pulls, alerts)]));
  const hotspots = detectHotspots({ now, pulls, config: hotspotConfig });
  if (hotspots.flagged.length) {
    const count = hotspots.flaggedTotal ?? hotspots.flagged.length;
    const pct = formatThresholdPct(hotspots.threshold);
    alerts.push(
      `${count} file hotspot${count === 1 ? "" : "s"} > ${pct}% PRs`,
    );
  }
  return {
    generatedAt: iso(now),
    alerts,
    main: {
      redMinutes,
      lastGreenAt,
      firstBadSha: firstBad?.head_sha,
      ...(staleMainCi ? { stale: true, unverifiedMerges: unverifiedMainMerges.length } : {}),
    },
    stuckPrs: pulls.filter((p) => oldOpen(p, now) && !runs.some(greenForPull(p, pulls))).map((p) => p.number),
    windows,
    hotspots,
  };
}

function formatHotspotSample(hotspots) {
  if (hotspots.missingPrFiles > 0) {
    return `${hotspots.totalPrs}/${hotspots.windowPrs} merged PRs (${hotspots.missingPrFiles} missing file data)`;
  }
  return `last ${hotspots.totalPrs} merged PRs`;
}

function renderHotspotsSection(hotspots) {
  if (!hotspots) return [];
  const pct = formatThresholdPct(hotspots.threshold);
  if (!hotspots.sampleSufficient) {
    const missingNote =
      hotspots.missingPrFiles > 0 ? `, ${hotspots.missingPrFiles} missing file data` : "";
    return [
      "",
      `PR file hotspots (${hotspots.totalPrs}/${hotspots.minMergedPrs} min merged PRs in last ${hotspots.windowDays}d, cap ${hotspots.maxMergedPrs}${missingNote}): insufficient sample size.`,
    ];
  }
  const sample = formatHotspotSample(hotspots);
  if (!hotspots.flagged.length) {
    return [
      "",
      `PR file hotspots (${sample} / ${hotspots.windowDays}d, threshold >${pct}%): none.`,
    ];
  }
  return [
    "",
    `| File hotspot (>${pct}% of ${sample} / ${hotspots.windowDays}d) | PRs touched | Touch rate |`,
    "|---|---:|---:|",
    ...hotspots.flagged.map(
      (h) => `| \`${sanitizeInline(h.file)}\` | ${h.touches} / ${hotspots.totalPrs} | ${(h.rate * 100).toFixed(1)}% |`,
    ),
  ];
}

export function render(report) {
  const format = (n) => (n == null ? "—" : n.toFixed(2));
  const pair = (d) => `${format(d.p50)} / ${format(d.p90)}`;
  const row = (name, value) => `| ${name} | ${Object.values(report.windows).map(value).join(" | ")} |`;
  const daily = report.windows["24h"];
  const json = JSON.stringify(report, null, 2).replace(
    /[<`@]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  const mainNote = report.main.stale
    ? ` (stale: ${report.main.unverifiedMerges} merge${report.main.unverifiedMerges === 1 ? "" : "s"} since last main CI)`
    : "";
  return [
    `Updated ${report.generatedAt} · ${report.alerts.join(" · ") || "No thresholds tripped"}`,
    daily.missingJobs || daily.missingReports
      ? "**Partial data** — missing jobs or reports; rates may change."
      : "",
    `Main red (min): ${format(report.main.redMinutes)}${mainNote} · Open >60m without green PR head: ${report.stuckPrs.map((n) => "#" + n).join(", ") || "none"}`,
    "",
    "| CI Guardrails | 2h | 24h |",
    "|---|---:|---:|",
    row("Queue p50 / p90 (min)", (w) => pair(w.queueMinutes)),
    row("Smoke p50 / p90 (min)", (w) => pair(w.smokeMinutes)),
    row("Open → merge median (min)", (w) => format(w.mergeMinutes)),
    row("Merges/hour", (w) => format(w.mergesPerHour)),
    row("Cancelled (% completed)", (w) =>
      w.cancellationRate == null ? "—" : format(w.cancellationRate * 100),
    ),
    row("Runs/merge", (w) => format(w.runsPerMerge)),
    row("Visual score p50 / p90", (w) => pair(w.visualSatisfaction)),
    row("Reports / missing", (w) => `${w.reports} / ${w.missingReports}`),
    row("Runs missing jobs", (w) => w.missingJobs),
    ...renderHotspotsSection(report.hotspots),
    "",
    "Windows use run creation and PR merge times. Main and stuck PRs are current snapshots. Flakes below prioritize alerts.",
    "",
    "<!-- factory-health:start -->",
    "```json",
    json,
    "```",
    "<!-- factory-health:end -->",
  ].join("\n");
}

function unzipEntry(bytes, entryName, maxBytes = 8388608) {
  // Read one bounded entry in memory; never unpack PR-controlled paths on disk.
  return execFileSync(
    "python3",
    [
      "-I",
      "-c",
      `
import io, sys, zipfile
entry = sys.argv[1]
limit = int(sys.argv[2])
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
    with z.open(entry) as f:
        sys.stdout.buffer.write(f.read(limit + 1))`,
      entryName,
      String(maxBytes),
    ],
    { input: bytes, maxBuffer: maxBytes, timeout: 5000, stdio: ["pipe", "pipe", "ignore"] },
  );
}

export function unzip(bytes) {
  return outcomes(JSON.parse(unzipEntry(bytes, "results.json", 8388608)));
}

export function parseVisualSummary(data) {
  if (!data || typeof data !== "object") return null;
  const status =
    data.status === "scored" || data.status === "skipped" || data.status === "error"
      ? data.status
      : null;
  if (!status) return null;
  const overallScore =
    status === "scored" && typeof data.overallScore === "number" && Number.isFinite(data.overallScore)
      ? Math.max(0, Math.min(100, data.overallScore))
      : null;
  const criteriaAverages = {};
  if (data.criteriaAverages && typeof data.criteriaAverages === "object") {
    for (const key of ["framing", "meshClipping", "lightingContrast", "cozyAtmosphere", "hudClearance"]) {
      const val = data.criteriaAverages[key];
      if (typeof val === "number" && Number.isFinite(val)) {
        criteriaAverages[key] = Math.max(0, Math.min(100, val));
      }
    }
  }
  return {
    status,
    overallScore,
    criteriaAverages: Object.keys(criteriaAverages).length ? criteriaAverages : null,
    prNumber: Number.isInteger(data.prNumber) && data.prNumber > 0 ? data.prNumber : null,
  };
}

export function unzipVisualReport(bytes) {
  return parseVisualSummary(JSON.parse(unzipEntry(bytes, "visual-satisfaction.json", 1048576)));
}

function github(repo, token) {
  async function request(path, method = "GET", body, zipEntry = "results.json") {
    const url = path === "graphql" ? path : `repos/${repo}/${path}`;
    const response = await fetch(`https://api.github.com/${url}`, {
      method,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
      headers: {
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        ...(token && { Authorization: `Bearer ${token}` }),
      },
    });
    if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status}`);
    if (path.endsWith("/zip")) {
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 8388608) throw new Error("Oversized report");
        chunks.push(chunk);
      }
      const buffer = Buffer.concat(chunks);
      return zipEntry === "visual-satisfaction.json" ? unzipVisualReport(buffer) : unzip(buffer);
    }
    const result = await response.json();
    if (result.errors) throw new Error(`GraphQL failed: ${result.errors[0].type}`);
    return result;
  }
  return request;
}

async function* pages(api, path, key) {
  for (let page = 1; ; page++) {
    const result = await api(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    const rows = key ? result[key] : result;
    yield rows;
    if (rows.length < 100) break;
  }
}

async function list(api, path, key, stop) {
  const rows = [];
  for await (const page of pages(api, path, key)) {
    rows.push(...page);
    if (stop && page.some(stop)) break;
  }
  return rows;
}

export async function collect(api, now, cache, budget, hotspotConfig) {
  const cfg = normalizeHotspotConfig(hotspotConfig);
  const cutoff = now - 24 * hour;
  const hotspotCutoff = now - cfg.windowDays * day;
  const closedCutoff = Math.min(cutoff, hotspotCutoff);
  const pulls = await list(api, "pulls?state=open");
  pulls.push(
    ...(await list(
      api,
      "pulls?state=closed&sort=updated&direction=desc",
      null,
      (p) => Date.parse(p.updated_at) < closedCutoff,
    )),
  );
  const runs = await list(api, workflow, "workflow_runs", (r) => Date.parse(r.created_at) < cutoff);
  const recent = runs.filter((r) => Date.parse(r.created_at) >= cutoff);
  const byId = new Map(recent.map((r) => [r.id, r]));
  const next = { jobs: {}, reports: {}, visualReports: {}, prFiles: {} };
  const releaseRuns = [];
  let foundGreenRelease = false;
  let releaseBudgetExhausted = false;
  for await (const page of pages(api, `${releaseTrainWorkflow}?branch=main`, "workflow_runs")) {
    for (const r of page) {
      if (!releaseTrainMain(r) || !["success", "failure", "timed_out"].includes(r.conclusion)) continue;
      const key = `${r.id}-${r.run_attempt}`;
      r.jobs = cache.jobs?.[key];
      if (!r.jobs && budget > 0) {
        budget--;
        r.jobs = (await list(api, `actions/runs/${r.id}/jobs`, "jobs")).map(
          ({ name, status, conclusion, created_at, started_at, completed_at }) => ({
            name,
            status,
            conclusion,
            created_at,
            started_at,
            completed_at,
          }),
        );
      }
      if (!r.jobs) {
        releaseBudgetExhausted = true;
        break;
      }
      releaseRuns.push(r);
      if (r.status === "completed") next.jobs[key] = r.jobs;
      if (releaseGreen(r)) {
        foundGreenRelease = true;
        break;
      }
    }
    if (foundGreenRelease || releaseBudgetExhausted) break;
  }
  for (const pr of pulls.filter((p) => oldOpen(p, now))) {
    const matches = greenForPull(pr, pulls);
    if (recent.some(matches)) continue;
    for (const r of await list(
      api,
      `${workflow}?event=pull_request&head_sha=${pr.head.sha}`,
      "workflow_runs",
      matches,
    ))
      if (!byId.has(r.id)) byId.set(r.id, r);
  }
  const artifacts = new Map();
  const visualArtifacts = new Map();
  if (budget && recent.length) {
    for await (const page of pages(api, "actions/artifacts", "artifacts")) {
      for (const a of page) {
        const id = a.workflow_run?.id;
        if (!byId.has(id) || a.expired) continue;
        if (/^playwright-results-(shard-\d+|content|fast)$/.test(a.name)) {
          if (!artifacts.has(id)) artifacts.set(id, new Map());
          artifacts.get(id).set(a.id, a);
        } else if (a.name === "visual-satisfaction-report") {
          const run = byId.get(id);
          if (run && !isForkRun(run) && !visualArtifacts.has(id)) visualArtifacts.set(id, a);
        }
      }
      if (page.some((a) => Date.parse(a.created_at) < cutoff)) break;
    }
  }
  // Fetch merged PR file lists before 24h run/artifact backfill so high CI volume
  // cannot starve hotspot detection (bounded by cfg.maxMergedPrs and cached per PR).
  const seenHotspotPrs = new Set();
  const hotspotQueue = pulls
    .filter((pr) => {
      if (!pr?.merged_at || pr.number == null) return false;
      const mergedMs = Date.parse(pr.merged_at);
      if (!(mergedMs >= hotspotCutoff && mergedMs <= now)) return false;
      if (seenHotspotPrs.has(pr.number)) return false;
      seenHotspotPrs.add(pr.number);
      return true;
    })
    .sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at) || b.number - a.number)
    .slice(0, cfg.maxMergedPrs);
  async function prFilesWorker() {
    while (hotspotQueue.length) {
      const pr = hotspotQueue.shift();
      let files = Array.isArray(pr.files) ? pr.files : cache.prFiles?.[pr.number];
      if (!files && budget > 0) {
        budget--;
        try {
          files = (await list(api, `pulls/${pr.number}/files`))
            .map((f) => f?.filename)
            .filter((f) => typeof f === "string" && f.length > 0);
        } catch {
          console.warn(`Unavailable PR files for #${pr.number}`);
        }
      }
      if (files) {
        pr.files = files;
        next.prFiles[pr.number] = files;
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, prFilesWorker));
  // Leave headroom under GITHUB_TOKEN's 1,000 requests/hour. Backfill newest first.
  const queue = [...recent];
  async function worker() {
    while (queue.length) {
      const run = queue.shift();
      const key = `${run.id}-${run.run_attempt}`;
      run.jobs = cache.jobs?.[key];
      if (!run.jobs && budget > 0) {
        budget--;
        run.jobs = (await list(api, `actions/runs/${run.id}/jobs`, "jobs")).map(
          ({ name, status, conclusion, created_at, started_at, completed_at }) => ({
            name,
            status,
            conclusion,
            created_at,
            started_at,
            completed_at,
          }),
        );
      }
      if (run.jobs && run.status === "completed") next.jobs[key] = run.jobs;
      run.tests = [];
      run.reports = 0;
      const available = [...(artifacts.get(run.id)?.values() ?? [])];
      const expected =
        run.jobs?.filter((j) => /^smoke-test\b/.test(j.name) && ["success", "failure", "timed_out"].includes(j.conclusion))
          .length ?? 0;
      for (const a of available) {
        let tests = cache.reports?.[a.id];
        if (!tests && budget > 0 && a.size_in_bytes <= 8388608) {
          budget--;
          try {
            tests = await api(`actions/artifacts/${a.id}/zip`);
          } catch {
            console.warn(`Unavailable Playwright artifact ${a.id}`);
          }
        }
        if (tests) {
          next.reports[a.id] = tests;
          run.tests = run.tests.concat(tests);
          run.reports++;
        }
      }
      run.missingReports = Math.max(expected, available.length) - run.reports;
      const visualArtifact = visualArtifacts.get(run.id);
      if (visualArtifact) {
        let visual = cache.visualReports?.[visualArtifact.id];
        if (!visual && budget > 0 && visualArtifact.size_in_bytes <= 1048576) {
          budget--;
          try {
            visual = await api(
              `actions/artifacts/${visualArtifact.id}/zip`,
              "GET",
              undefined,
              "visual-satisfaction.json",
            );
          } catch {
            console.warn(`Unavailable visual satisfaction artifact ${visualArtifact.id}`);
          }
        }
        if (visual) {
          next.visualReports[visualArtifact.id] = visual;
          run.visualReport = visual;
        }
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  return {
    report: health({ now, runs: [...byId.values()], releaseRuns, pulls, hotspotConfig: cfg }),
    next,
    pulls,
  };
}

function mentionsFile(text, file) {
  if (!text || !file) return false;
  const re = new RegExp(
    `(?:^|[^A-Za-z0-9_./-]|(?:^|\\/)(?:blob|tree)\\/[^/\\s]+\\/|\\.\\/)${escapeRegExp(file)}(?:$|\\.(?![A-Za-z0-9_/-])|[^A-Za-z0-9_./-])`,
  );
  return re.test(text);
}

function hasIssueLabel(issue, name) {
  return Array.isArray(issue?.labels) && issue.labels.some((l) => (typeof l === "string" ? l : l?.name) === name);
}

export function isOpenRefactorIssueForFile(issue, file) {
  if (!issue || issue.pull_request || issue.state === "closed") return false;
  // Require maintainer-applied roadmap + area:factory labels (and not raw intake)
  // so untrusted public issue submissions cannot suppress hotspot refactor filing.
  if (!hasIssueLabel(issue, "roadmap") || !hasIssueLabel(issue, "area:factory") || hasIssueLabel(issue, "intake")) {
    return false;
  }
  const issueTitle = issue.title ?? "";
  if (issueTitle === title || issueTitle === HOTSPOT_ISSUE_TITLE) return false;
  if (!/\b(?:scoping\s+refactor|refactor)\b/i.test(issueTitle)) return false;
  if (/\bhotspot\/?churn\b|\bchurn detector\b/i.test(issueTitle)) return false;
  return mentionsFile(issueTitle, file) || mentionsFile(issue.body ?? "", file);
}

export function renderHotspotIssue(report, repo = "eambutu/living-xmas-cozy-cafe", coveredBy = new Map()) {
  const { hotspots, generatedAt } = report;
  const pct = formatThresholdPct(hotspots.threshold);
  const docUrl = `https://github.com/${repo}/blob/main/docs/architecture/scoping-refactor.md`;
  const fileMarkers = JSON.stringify(hotspots.flagged.map((h) => sanitizeInline(h.file))).replace(
    /-->/g,
    "--\\u003e",
  );
  const tableRows = hotspots.flagged.map((h) => {
    const existing = coveredBy.get(h.file);
    const coveredCell = existing?.length ? existing.map((n) => `#${n}`).join(", ") : "—";
    return `| \`${sanitizeInline(h.file)}\` | ${h.touches} / ${hotspots.totalPrs} | ${(h.rate * 100).toFixed(1)}% | ${coveredCell} |`;
  });
  const coEditLines = hotspots.flagged.map((h) => {
    const partners = h.coEdited?.length
      ? h.coEdited.map((c) => `\`${sanitizeInline(c.file)}\` (${c.count})`).join(", ")
      : "none";
    return `- \`${sanitizeInline(h.file)}\`: ${partners}`;
  });
  const totalFlagged = hotspots.flaggedTotal ?? hotspots.flagged.length;
  const capNote =
    totalFlagged > hotspots.flagged.length ? ` (showing top ${hotspots.flagged.length})` : "";
  return [
    HOTSPOT_ISSUE_MARKER,
    `<!-- factory-health:hotspot-files: ${fileMarkers} -->`,
    "",
    "## Rolling PR File Churn Alert",
    "",
    `Factory health detected **${totalFlagged}** file${totalFlagged === 1 ? "" : "s"} touched in **>${pct}%** of merged PRs${capNote}.`,
    "",
    `- **Updated**: ${generatedAt}`,
    `- **Rolling window**: ${formatHotspotSample(hotspots)} within ${hotspots.windowDays} days (cap ${hotspots.maxMergedPrs}, minimum sample ${hotspots.minMergedPrs})`,
    `- **Threshold**: >${pct}%`,
    "",
    "| Hotspot file | PRs touched | Touch rate | Existing refactor issue |",
    "|---|---:|---:|---|",
    ...tableRows,
    "",
    "## Top Co-Edited Files",
    "",
    ...coEditLines,
    "",
    "## Next Steps",
    "",
    `Review the scoping refactor architecture and decomposition plan in [docs/architecture/scoping-refactor.md](${docUrl}) and scope focused extraction PRs to break up these merge-conflict hotspots.`,
  ].join("\n");
}

function parseHotspotFilesMarker(body) {
  const match = body?.match(/<!-- factory-health:hotspot-files:\s*([\s\S]*?)\s*-->/);
  if (!match) return new Set();
  const raw = match[1].trim();
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(parsed.filter((s) => typeof s === "string" && s.length > 0));
      }
    } catch {
      // Fall through to legacy comma-separated parsing.
    }
  }
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

export async function syncHotspotIssue(api, repo, report) {
  const hotspots = report?.hotspots;
  if (!hotspots?.sampleSufficient || !hotspots.flagged?.length) {
    return { action: "none" };
  }
  const openIssues = (await list(api, "issues?state=open")).filter((i) => !i.pull_request);
  const existing = openIssues.find(
    (i) =>
      ["github-actions", "github-actions[bot]"].includes(i.user?.login) &&
      (i.body?.includes(HOTSPOT_ISSUE_MARKER) || i.title === HOTSPOT_ISSUE_TITLE),
  );
  const coveredBy = new Map();
  for (const h of hotspots.flagged) {
    const matches = openIssues.filter(
      (i) => i.number !== existing?.number && isOpenRefactorIssueForFile(i, h.file),
    );
    if (matches.length) coveredBy.set(h.file, matches.map((m) => m.number));
  }
  const uncovered = hotspots.flagged.filter((h) => !coveredBy.has(h.file));
  if (!existing && !uncovered.length) {
    return {
      action: "skipped",
      reason: "already-covered",
      coveredBy: Object.fromEntries(coveredBy),
    };
  }
  if (!existing) {
    const reportMs = Date.parse(report.generatedAt) || Date.now();
    const closedCutoff = reportMs - hotspots.windowDays * day;
    const closedBotIssues = (
      await list(
        api,
        "issues?state=closed&creator=github-actions%5Bbot%5D&sort=updated",
        null,
        (i) => Date.parse(i.updated_at) < closedCutoff,
      )
    ).filter((i) => !i.pull_request);
    const recentlyClosed = closedBotIssues.find((i) => {
      if (!["github-actions", "github-actions[bot]"].includes(i.user?.login)) return false;
      if (!i.body?.includes(HOTSPOT_ISSUE_MARKER) && i.title !== HOTSPOT_ISSUE_TITLE) return false;
      const closedMs = Date.parse(i.closed_at || i.updated_at);
      if (!(closedMs >= closedCutoff)) return false;
      const prevFiles = parseHotspotFilesMarker(i.body);
      return uncovered.every((h) => prevFiles.has(sanitizeInline(h.file)));
    });
    if (recentlyClosed) {
      return { action: "skipped", reason: "recently-closed", number: recentlyClosed.number };
    }
  }
  const body = renderHotspotIssue(report, repo, coveredBy);
  if (existing) {
    const updated = await api(`issues/${existing.number}`, "PATCH", { body });
    return { action: "updated", number: updated.number ?? existing.number };
  }
  const created = await api("issues", "POST", {
    title: HOTSPOT_ISSUE_TITLE,
    body,
    labels: HOTSPOT_ISSUE_LABELS,
  });
  return { action: "created", number: created.number };
}

export async function publish(api, repo, report) {
  const [owner, name] = repo.split("/");
  const { data } = await api("graphql", "POST", {
    query: `query($owner:String!, $name:String!) { repository(owner:$owner,name:$name) {
      pinnedIssues(first:10) { nodes { issue { title number author { ... on Bot { login } } } } }
      label(name:"factory:alert") { id }
    } }`,
    variables: { owner, name },
  });
  const pinned = data.repository.pinnedIssues.nodes.find((n) => n.issue.title === title)?.issue;
  if (pinned && !["github-actions", "github-actions[bot]"].includes(pinned.author?.login)) {
    throw new Error("Pinned Factory health issue is not owned by GitHub Actions");
  }
  let issue = pinned;
  if (!issue) {
    for await (const page of pages(api, "issues?state=all&creator=github-actions%5Bbot%5D&sort=updated")) {
      issue = page.find(
        (i) => !i.pull_request && i.title === title && i.user.login === "github-actions[bot]",
      );
      if (issue) break;
    }
  }
  const body = render(report);
  const saved = issue
    ? await api(`issues/${issue.number}`, "PATCH", { body, state: "open" })
    : await api("issues", "POST", { title, body });
  if (!data.repository.label) await api("labels", "POST", { name: label, color: "D93F0B" });
  const labelsPath = `issues/${saved.number}/labels`;
  const hasLabel = saved.labels.some((l) => l.name === label);
  if (report.alerts.length && !hasLabel) await api(labelsPath, "POST", { labels: [label] });
  if (!report.alerts.length && hasLabel) await api(`${labelsPath}/${encodeURIComponent(label)}`, "DELETE");
  if (!pinned)
    await api("graphql", "POST", {
      query: "mutation($id:ID!) { pinIssue(input:{issueId:$id}) { issue { id } } }",
      variables: { id: saved.node_id },
    });
  await syncHotspotIssue(api, repo, report);
}

function hotspotConfigFromEnv() {
  const parseIntEnv = (name) => {
    const raw = process.env[name];
    if (!raw) return undefined;
    const val = Number.parseInt(raw, 10);
    return Number.isInteger(val) && val > 0 ? val : undefined;
  };
  const parseFloatEnv = (name) => {
    const raw = process.env[name];
    if (!raw) return undefined;
    const val = Number.parseFloat(raw);
    return Number.isFinite(val) ? val : undefined;
  };
  return {
    maxMergedPrs: parseIntEnv("HOTSPOT_MAX_PRS"),
    windowDays: parseIntEnv("HOTSPOT_WINDOW_DAYS"),
    minMergedPrs: parseIntEnv("HOTSPOT_MIN_PRS"),
    threshold: parseFloatEnv("HOTSPOT_THRESHOLD"),
  };
}

export const DEFAULT_ORPHAN_IN_PROGRESS_HOURS = 2;

const TRUSTED_PR_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

function isTrustedPr(pr, repo, { allowTriagedFork = false } = {}) {
  const sameRepo = (repo || "").toLowerCase();
  if (TRUSTED_PR_ASSOCIATIONS.has(pr?.author_association || "")) return true;
  if (sameRepo && (pr?.head?.repo?.full_name || "").toLowerCase() === sameRepo) return true;
  if (allowTriagedFork) {
    const labels = (pr?.labels || []).map((l) => (typeof l === "string" ? l : l?.name || "").toLowerCase());
    if (labels.some((l) => l === "roadmap" || l.startsWith("area:"))) return true;
  }
  return false;
}

function stripNonProse(text) {
  return (text || "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]*`/g, "");
}

function extractRepoIssueRefs(text, repo, re, { includeUrls = false } = {}) {
  const clean = stripNonProse(text);
  const sameRepo = (repo || "").toLowerCase();
  const refs = new Set();
  for (const match of clean.matchAll(re)) {
    const targetRepo = match[1];
    if (targetRepo && sameRepo && targetRepo.toLowerCase() !== sameRepo) continue;
    const num = Number(match[2]);
    if (Number.isSafeInteger(num) && num > 0) refs.add(num);
  }
  if (includeUrls && sameRepo) {
    const urlRe = new RegExp(`https?:\\/\\/github\\.com\\/${escapeRegExp(sameRepo)}\\/issues\\/(\\d+)\\b`, "gi");
    for (const match of clean.matchAll(urlRe)) {
      const num = Number(match[1]);
      if (Number.isSafeInteger(num) && num > 0) refs.add(num);
    }
  }
  return refs;
}

export async function sweepIssues(
  api,
  repo,
  pulls = [],
  now = Date.now(),
  { staleHours = DEFAULT_ORPHAN_IN_PROGRESS_HOURS } = {},
) {
  const openIssues = (await list(api, "issues?state=open")).filter((i) => !i.pull_request);
  const openIssueNumbers = new Set(openIssues.map((i) => i.number));

  const closeRe = /\b(?:clos(?:e|es|ed)|fix(?:es|ed)?|resolv(?:e|es|ed))\s*:?\s*(?:([a-z0-9_.-]+\/[a-z0-9_.-]+))?#(\d+)\b/gi;
  const anyRefRe = /(?:([a-z0-9_.-]+\/[a-z0-9_.-]+))?#(\d+)\b/gi;
  const dependsRe = /\bdepends\s+on\s+(?:([a-z0-9_.-]+\/[a-z0-9_.-]+))?#(\d+)\b/gi;

  const mergedByIssue = new Map();
  const openPrIssueRefs = new Set();
  for (const pr of pulls) {
    if (!pr || !Number.isSafeInteger(pr.number)) continue;
    if (pr.state === "open") {
      if (!isTrustedPr(pr, repo, { allowTriagedFork: true })) continue;
      for (const n of extractRepoIssueRefs(`${pr.title || ""}\n${pr.body || ""}`, repo, anyRefRe, { includeUrls: true })) {
        if (n !== pr.number) openPrIssueRefs.add(n);
      }
      continue;
    }
    if (pr.merged_at && (!pr.base?.ref || pr.base.ref === "main") && isTrustedPr(pr, repo)) {
      const mergedMs = Date.parse(pr.merged_at);
      for (const n of extractRepoIssueRefs(pr.body, repo, closeRe)) {
        if (n === pr.number) continue;
        const prev = mergedByIssue.get(n);
        if (!prev || (Number.isFinite(mergedMs) && mergedMs > prev.mergedMs)) {
          mergedByIssue.set(n, { number: pr.number, mergedMs });
        }
      }
    }
  }

  const staleMs = Math.max(1, staleHours) * 3600000;
  const closed = [];
  const requeued = [];

  for (const issue of openIssues) {
    if (!hasIssueLabel(issue, "roadmap") || hasIssueLabel(issue, label)) continue;

    const mergedPr = mergedByIssue.get(issue.number);
    const updatedMs = Date.parse(issue.updated_at || issue.created_at);
    if (
      mergedPr &&
      !openPrIssueRefs.has(issue.number) &&
      (!Number.isFinite(mergedPr.mergedMs) || !Number.isFinite(updatedMs) || updatedMs <= mergedPr.mergedMs)
    ) {
      await api(`issues/${issue.number}/comments`, "POST", {
        body: `Closing automatically — resolved by merged PR #${mergedPr.number}.`,
      });
      await api(`issues/${issue.number}`, "PATCH", { state: "closed", state_reason: "completed" });
      closed.push({ issue: issue.number, pr: mergedPr.number });
      continue;
    }

    if (!hasIssueLabel(issue, "status:in-progress")) continue;
    if (openPrIssueRefs.has(issue.number)) continue;

    const deps = extractRepoIssueRefs(issue.body, repo, dependsRe);
    if ([...deps].some((d) => d !== issue.number && openIssueNumbers.has(d))) continue;

    if (!Number.isFinite(updatedMs) || now - updatedMs < staleMs) continue;

    try {
      await api(`issues/${issue.number}/labels/${encodeURIComponent("status:in-progress")}`, "DELETE");
    } catch (err) {
      if (!String(err?.message || "").includes("404")) throw err;
    }
    if (!hasIssueLabel(issue, "status:ready")) {
      await api(`issues/${issue.number}/labels`, "POST", { labels: ["status:ready"] });
    }
    await api(`issues/${issue.number}/comments`, "POST", {
      body: `Returning to \`status:ready\` — marked \`status:in-progress\` with no open PR for over ${Math.max(1, staleHours)}h.`,
    });
    requeued.push(issue.number);
  }

  return { closed, requeued };
}

export function parseReportGeneratedAt(body) {
  if (typeof body !== "string" || !body) return null;
  const match = body.match(
    /<!-- factory-health:start -->\s*```json\s+([\s\S]*?)```\s*<!-- factory-health:end -->/,
  );
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]);
    if (typeof parsed?.generatedAt !== "string") return null;
    const ms = Date.parse(parsed.generatedAt);
    return Number.isFinite(ms) ? ms : null;
  } catch {
    return null;
  }
}

export async function readPublishedGeneratedAt(api, repo) {
  const [owner, name] = repo.split("/");
  const { data } = await api("graphql", "POST", {
    query: `query($owner:String!, $name:String!) { repository(owner:$owner,name:$name) {
      pinnedIssues(first:10) { nodes { issue { title number body author { ... on Bot { login } } } } }
    } }`,
    variables: { owner, name },
  });
  const pinned = data?.repository?.pinnedIssues?.nodes?.find((n) => n?.issue?.title === title)?.issue;
  if (!pinned || !["github-actions", "github-actions[bot]"].includes(pinned.author?.login)) {
    return null;
  }
  const generatedAtMs = parseReportGeneratedAt(pinned.body);
  if (generatedAtMs == null) return null;
  return { issueNumber: pinned.number, generatedAtMs };
}

export async function shouldThrottleRun({
  api,
  repo,
  eventName,
  now = Date.now(),
  throttleMs = DEFAULT_WORKFLOW_RUN_THROTTLE_MS,
  dry = false,
}) {
  if (dry || eventName !== "workflow_run" || !(Number.isFinite(throttleMs) && throttleMs > 0)) {
    return { throttled: false, reason: "bypass" };
  }
  const published = await readPublishedGeneratedAt(api, repo);
  if (!published) {
    return { throttled: false, reason: "no-report" };
  }
  const ageMs = now - published.generatedAtMs;
  if (ageMs >= -CLOCK_SKEW_MS && ageMs < throttleMs) {
    return {
      throttled: true,
      reason: "fresh",
      issueNumber: published.issueNumber,
      generatedAt: iso(published.generatedAtMs),
      ageMs,
      throttleMs,
    };
  }
  return {
    throttled: false,
    reason: "stale",
    issueNumber: published.issueNumber,
    generatedAt: iso(published.generatedAtMs),
    ageMs,
    throttleMs,
  };
}

async function main() {
  const dry = process.argv.includes("--dry-run");
  const repo = process.env.GITHUB_REPOSITORY || "eambutu/living-xmas-cozy-cafe";
  const token = process.env.GITHUB_TOKEN;
  if (!dry && !token) throw new Error("GITHUB_TOKEN required");
  const api = github(repo, token);
  const now = Date.now();
  const throttleEnv = Number.parseInt(process.env.FACTORY_HEALTH_THROTTLE_MS || "", 10);
  const throttleMs =
    Number.isInteger(throttleEnv) && throttleEnv >= 0 ? throttleEnv : DEFAULT_WORKFLOW_RUN_THROTTLE_MS;
  const throttle = await shouldThrottleRun({
    api,
    repo,
    eventName: process.env.GITHUB_EVENT_NAME,
    now,
    throttleMs,
    dry,
  });
  const file = process.env.FACTORY_CACHE;
  if (throttle.throttled) {
    if (file && existsSync(file)) rmSync(file, { force: true });
    const ageMin = (Math.max(0, throttle.ageMs) / 60000).toFixed(1);
    const windowMin = (throttle.throttleMs / 60000).toFixed(0);
    console.log(
      `Skipping Factory health refresh on workflow_run: report #${throttle.issueNumber} updated ${ageMin}m ago (< ${windowMin}m throttle).`,
    );
    return;
  }
  const cache = file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const { report, next, pulls } = await collect(api, now, cache, token ? 420 : 0, hotspotConfigFromEnv());
  if (dry) return console.log(render(report));
  if (file) writeFileSync(file, JSON.stringify(next));
  await publish(api, repo, report);
  const staleHours = Number.parseFloat(process.env.ISSUE_SWEEP_STALE_HOURS || "");
  await sweepIssues(
    api,
    repo,
    pulls,
    now,
    Number.isFinite(staleHours) && staleHours > 0 ? { staleHours } : undefined,
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
