import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { health, render, collect, publish, unzip, unzipVisualReport } from "./factory-health.mjs";

const now = Date.parse("2026-01-01T12:00Z");
const ago = (minutes) => new Date(now - minutes * 60000).toISOString();
const job = (name, start, end) => ({
  name,
  created_at: ago(40),
  started_at: ago(start),
  completed_at: ago(end),
  conclusion: "success",
});
const run = {
  id: 1,
  status: "completed",
  created_at: ago(45),
  event: "push",
  head_branch: "main",
  conclusion: "success",
  jobs: [job("smoke-test (1)", 35, 25), job("smoke-test (2)", 25, 21), job("build-and-smoke", 20, 18)],
};
const merged = { created_at: ago(32), merged_at: ago(16) };
const bad = { ...run, id: 2, created_at: ago(12), head_sha: "bad", conclusion: "failure", jobs: [] };
const releaseRun = {
  id: 100,
  status: "completed",
  created_at: ago(45),
  updated_at: ago(18),
  event: "schedule",
  head_branch: "main",
  head_sha: "good",
  conclusion: "success",
  jobs: [job("check", 44, 43), job("build", 43, 40), job("full-suite (1)", 40, 20), job("promote", 20, 18)],
};
const badRelease = {
  ...releaseRun,
  id: 101,
  created_at: ago(12),
  updated_at: ago(8),
  event: "workflow_dispatch",
  head_sha: "bad",
  conclusion: "failure",
  jobs: [job("check", 12, 11), job("build", 11, 10), { ...job("promote", 10, 8), conclusion: "failure" }],
};

test("uses run creation, merge timestamps and current head status; spans parallel shards once", () => {
  const pr = { state: "open", created_at: ago(61), number: 3, head: { sha: "abc" } };
  const report = health({
    now,
    runs: [
      run,
      bad,
      { ...run, event: "pull_request", created_at: ago(180), head_sha: "abc", pull_requests: [{ number: 3 }], jobs: [] },
      { ...bad, created_at: ago(121), conclusion: "cancelled" },
    ],
    releaseRuns: [releaseRun, badRelease],
    pulls: [merged, pr, { ...pr, number: 4, head: { sha: "def" } }, { ...pr, created_at: ago(60) }],
  });
  const short = report.windows["2h"],
    day = report.windows["24h"];
  assert.deepEqual(short.queueMinutes, { samples: 3, p50: 15, p90: 19 });
  assert.deepEqual(short.smokeMinutes, { samples: 1, p50: 14, p90: 14 });
  assert.equal(short.mergesPerHour, 0.5);
  assert.equal(short.runsPerMerge, 2);
  assert.equal(day.cancellationRate, 0.25);
  assert.equal(short.mergeMinutes, 16);
  assert.equal(report.main.redMinutes, 18);
  assert.equal(report.main.firstBadSha, "bad");
  assert.deepEqual(report.stuckPrs, [4]);
  assert.equal(report.alerts.length, 4);
  assert.deepEqual(JSON.parse(render(report).split("```json\n")[1].split("```")[0]), report);
});

test("the two-hour chart counts all merges independently of the open queue", () => {
  const open = Array.from({ length: 24 }, (_, number) => ({ number, state: "open", created_at: ago(20) }));
  const closed = Array.from({ length: 36 }, (_, i) => ({ created_at: ago(180), merged_at: ago(i * 3) }));
  const report = health({ now, runs: [], pulls: [...open, ...closed, { ...merged, merged_at: ago(121) }] });
  assert.deepEqual(report.windows["2h"].mergeBuckets, [2, 7, 7, 6, 7, 7]);
  assert.equal(report.windows["2h"].mergesPerHour, 18);
});

test("strict thresholds, recovered main and empty windows", () => {
  const last = { ...releaseRun, jobs: [job("build", 40, 35), job("promote", 30, 20)] };
  const input = { now, runs: [], releaseRuns: [last, badRelease], pulls: [{ ...merged, merged_at: ago(17) }] };
  assert.deepEqual(health(input).alerts, []);
  assert.deepEqual(health({ ...input, now: now + 1000 }).alerts, ["main red > 20m"]);
  assert.equal(health({ ...input, releaseRuns: [last] }).main.redMinutes, 0);
  const empty = health({ now, runs: [], pulls: [] }).windows["2h"];
  assert.equal(empty.runsPerMerge, null);
  assert.equal(empty.queueMinutes.p50, null);
});

test("nested Playwright ZIP: skipped tests excluded, retries and duplicate shards count once per run", () => {
  const spec = {
    file: "a.ts",
    title: "``` @team <!--",
    tests: [
      { status: "flaky", results: [{}, {}] },
      { status: "skipped", projectName: "other" },
    ],
  };
  const zip = execFileSync(
    "python3",
    [
      "-c",
      `import sys, zipfile
with zipfile.ZipFile(sys.stdout.buffer,'w') as z: z.writestr('results.json',sys.stdin.buffer.read())`,
    ],
    { input: JSON.stringify({ suites: [{ suites: [{ specs: [spec] }] }] }) },
  );
  const tests = unzip(zip);
  assert.equal(tests.length, 1);
  const sample = (n) =>
    health({
      now,
      pulls: [],
      runs: Array.from({ length: n }, (_, id) => ({
        ...run,
        id,
        tests: id ? [[tests[0][0], false]] : [...tests, ...tests],
      })),
    });
  assert.deepEqual(
    sample(9).alerts.filter((s) => s.includes("flakes")),
    [],
  );
  assert.equal(sample(10).alerts.filter((s) => s.includes("flakes")).length, 2);
  assert.equal(sample(20).windows["2h"].flakyTests[0].rate, 0.05);
  assert.ok(!sample(20).alerts.some((s) => s.includes("flakes")));
  assert.ok(!render(sample(10)).includes("@team"));
});

test("paginates lists and reuses completed jobs and immutable reports", async () => {
  let calls = 0;
  const api = async (path) => {
    if (path.startsWith("pulls?state=open") && path.endsWith("page=1")) return Array(100).fill({});
    if (path.startsWith("pulls")) return [];
    if (path.startsWith("actions/workflows")) return { workflow_runs: [{ ...run }] };
    if (path.startsWith("actions/artifacts?"))
      return {
        artifacts: [
          { name: "playwright-results-shard-1", id: 9, workflow_run: { id: 1 }, size_in_bytes: 10 },
        ],
      };
    calls++;
    if (path.endsWith("/zip")) return [["test", true]];
    return { jobs: run.jobs };
  };
  const { report, next } = await collect(api, now, {}, 20);
  assert.equal(report.windows["24h"].reports, 1);
  assert.deepEqual((await collect(api, now, next, 20)).report, report);
  assert.equal(calls, 2);
});

test("create and pin once, then edit and remove only the alert label", async () => {
  const calls = [];
  let pinned = false;
  const api = async (path, method, body) => {
    calls.push([path, method]);
    if (body?.query?.startsWith("query"))
      return {
        data: {
          repository: {
            label: pinned,
            pinnedIssues: { nodes: pinned ? [{ issue: { number: 5, title: "Factory health", author: { login: "github-actions" } } }] : [] },
          },
        },
      };
    if (!method) return [];
    return { node_id: "node", number: 5, labels: pinned ? [{ name: "factory:alert" }] : [] };
  };
  await publish(api, "a/b", health({ now, runs: [], pulls: [merged] }));
  assert.deepEqual(
    calls.slice(2).map((c) => c[0]),
    ["issues", "labels", "issues/5/labels", "graphql"],
  );
  pinned = true;
  calls.length = 0;
  await publish(api, "a/b", health({ now, runs: [], pulls: [] }));
  assert.deepEqual(calls.slice(1), [
    ["issues/5", "PATCH"],
    ["issues/5/labels/factory%3Aalert", "DELETE"],
  ]);
});

test("history lookup preserves recent jobs and finds older green PR heads after rechecks", async () => {
  const recheck = { ...bad, id: 3, event: "pull_request", head_sha: "abc" };
  const old = { ...run, created_at: ago(2000), updated_at: ago(1990), jobs: undefined };
  const api = async path => {
    if (path.startsWith("pulls?state=open")) return [{ state: "open", created_at: ago(3000), head: { sha: "abc" }, number: 1 }];
    if (path.startsWith("pulls")) return [];
    if (path.includes("branch=main")) return { workflow_runs: [{ ...bad }, old] };
    if (path.includes("head_sha=")) return {
      workflow_runs: [{ ...recheck }, { ...old, id: 4, event: "pull_request", head_sha: "abc", pull_requests: [{ number: 1 }] }],
    };
    if (path.startsWith("actions/workflows")) return { workflow_runs: [{ ...bad }, { ...recheck }] };
    if (path.startsWith("actions/artifacts")) return { artifacts: [] };
    return { jobs: run.jobs.slice(0, 2) };
  };
  const { report } = await collect(api, now, {}, 10);
  assert.deepEqual(report.stuckPrs, []);
  assert.equal(report.windows["24h"].queueMinutes.samples, 4);
  assert.equal(report.windows["24h"].smokeMinutes.samples, 2);
});

test("shared heads require a green run for each PR, including on later history pages", async () => {
  const pulls = [1, 2].map((number) => ({ number, state: "open", created_at: ago(3000), head: { sha: "abc" } }));
  const first = { ...run, id: 2, event: "pull_request", head_sha: "abc", pull_requests: [{ number: 1 }] };
  const second = { ...first, id: 3, created_at: ago(2000), pull_requests: [{ number: 2 }] };
  const unlinked = { ...second, pull_requests: [] };
  const stale = { ...second, head_sha: "old" };
  assert.deepEqual(health({ now, pulls, runs: [first, unlinked, stale] }).stuckPrs, [2]);

  const pages = [];
  const api = async (path) => {
    if (path.startsWith("pulls")) return path.includes("state=open") ? [...pulls] : [];
    if (!path.includes("head_sha=")) return { workflow_runs: [{ ...run }, { ...first }] };
    const page = new URLSearchParams(path.split("?")[1]).get("page");
    pages.push(page);
    return { workflow_runs: page === "1" ? Array(100).fill(first) : [second] };
  };
  const { report } = await collect(api, now, {}, 0);
  assert.deepEqual(pages, ["1", "2"]);
  assert.deepEqual(report.stuckPrs, []);
});

test("unlinked fork runs need a unique matching source branch during the PR lifetime", () => {
  const head = { repo: { id: 12 }, ref: "room", sha: "abc" };
  const pr = { number: 1, state: "open", created_at: ago(90), head };
  const fork = { ...run, event: "pull_request", head_sha: head.sha, head_repository: head.repo,
    head_branch: head.ref, pull_requests: [] };
  const stuck = (changes, pulls = [pr]) => health({ now, pulls, runs: [{ ...fork, ...changes }] }).stuckPrs;
  assert.deepEqual(stuck({}), []);
  assert.deepEqual(stuck({ head_repository: { id: 13 } }), [1]);
  assert.deepEqual(stuck({ head_branch: "other" }), [1]);
  assert.deepEqual(stuck({ created_at: ago(91) }), [1]);
  assert.deepEqual(stuck({ pull_requests: [{ number: 2 }] }), [1]);
  assert.deepEqual(stuck({}, [pr, { ...pr, number: 2 }]), [1, 2]);
});

test("fast smoke reports contribute coverage and flakes in both windows", async () => {
  const api = async (path) => {
    if (path.startsWith("pulls")) return [];
    if (path.startsWith("actions/workflows")) return { workflow_runs: [{ ...run }] };
    if (path.endsWith("/jobs?per_page=100&page=1")) return { jobs: [job("smoke-test", 35, 25)] };
    if (path.startsWith("actions/artifacts?")) return {
      artifacts: [{ name: "playwright-results-fast", id: 9, workflow_run: { id: 1 }, size_in_bytes: 10 }],
    };
    assert.equal(path, "actions/artifacts/9/zip");
    return [["fast smoke", true]];
  };
  const { report } = await collect(api, now, {}, 10);
  for (const stats of Object.values(report.windows)) {
    assert.equal(stats.reports, 1);
    assert.equal(stats.missingReports, 0);
    assert.deepEqual(stats.flakyTests, [{ name: "fast smoke", runs: 1, flaky: 1, rate: 1 }]);
  }
});

test("queued placeholders cannot dilute measured queue waits", () => {
  const queued = { ...job("build", 40, 40), status: "queued", conclusion: null };
  const jobs = [queued, queued, { ...job("build", 25, 20), status: "completed" }];
  const report = health({ now, runs: [{ ...run, jobs }], pulls: [] });
  assert.equal(report.windows["2h"].queueMinutes.p50, 15);
});

test("a matching human pin stops publication before any mutation", async () => {
  const issue = { number: 10, title: "Factory health", author: {} };
  const api = async (path, method, body) => {
    assert.equal(path, "graphql");
    assert.ok(body.query.startsWith("query"));
    return { data: { repository: { pinnedIssues: { nodes: [{ issue }] } } } };
  };
  await assert.rejects(publish(api, "a/b", {}), /not owned/);
});

test("timed-out smoke shards without reports mark the snapshot partial", async () => {
  const api = async path => {
    if (path.startsWith("pulls")) return [];
    if (path.startsWith("actions/workflows")) return { workflow_runs: [{ ...run }] };
    if (path.startsWith("actions/artifacts")) return { artifacts: [] };
    return { jobs: [{ ...run.jobs[0], conclusion: "timed_out" }] };
  };
  const { report } = await collect(api, now, {}, 10);
  assert.equal(report.windows["2h"].missingReports, 1);
  assert.match(render(report), /Partial data/);
});

test("visual satisfaction artifacts track longitudinal scores and cache across runs", async () => {
  const visualZip = execFileSync(
    "python3",
    [
      "-c",
      `import sys, zipfile
with zipfile.ZipFile(sys.stdout.buffer,'w') as z: z.writestr('visual-satisfaction.json',sys.stdin.buffer.read())`,
    ],
    {
      input: JSON.stringify({
        status: "scored",
        overallScore: 88.5,
        prNumber: 245,
        criteriaAverages: {
          framing: 90,
          meshClipping: 92,
          lightingContrast: 86,
          cozyAtmosphere: 88,
          hudClearance: 86.5,
        },
        results: [{ notes: ["untrusted @mention <script>"] }],
      }),
    },
  );
  const parsed = unzipVisualReport(visualZip);
  assert.equal(parsed.status, "scored");
  assert.equal(parsed.overallScore, 88.5);
  assert.equal(parsed.prNumber, 245);
  assert.equal("results" in parsed, false);

  let visualFetches = 0;
  const api = async (path, _method, _body, zipEntry) => {
    if (path.startsWith("pulls")) return [];
    if (path.startsWith("actions/workflows")) {
      return {
        workflow_runs: [
          { ...run, id: 10, created_at: ago(30) },
          { ...run, id: 11, created_at: ago(150) },
          { ...run, id: 12, created_at: ago(20) },
          { ...run, id: 13, created_at: ago(10), repository: { id: 1 }, head_repository: { id: 2 } },
        ],
      };
    }
    if (path.startsWith("actions/artifacts?")) {
      return {
        artifacts: [
          { name: "visual-satisfaction-report", id: 101, workflow_run: { id: 10 }, size_in_bytes: 512 },
          { name: "visual-satisfaction-report", id: 102, workflow_run: { id: 11 }, size_in_bytes: 512 },
          { name: "visual-satisfaction-report", id: 103, workflow_run: { id: 12 }, size_in_bytes: 512 },
          { name: "visual-satisfaction-report", id: 104, workflow_run: { id: 13 }, size_in_bytes: 512 },
        ],
      };
    }
    if (path.endsWith("/zip") && zipEntry === "visual-satisfaction.json") {
      visualFetches++;
      if (path.includes("/101/")) return { status: "scored", overallScore: 90 };
      if (path.includes("/102/")) return { status: "scored", overallScore: 80 };
      return { status: "skipped", overallScore: null };
    }
    return { jobs: [job("build-and-smoke", 20, 18)] };
  };

  const { report, next } = await collect(api, now, {}, 20);
  assert.equal(visualFetches, 3);
  assert.deepEqual(report.windows["2h"].visualSatisfaction, {
    samples: 1,
    p50: 90,
    p90: 90,
    mean: 90,
    latest: 90,
  });
  assert.deepEqual(report.windows["24h"].visualSatisfaction, {
    samples: 2,
    p50: 85,
    p90: 89,
    mean: 85,
    latest: 90,
  });
  assert.match(render(report), /\| Visual score p50 \/ p90 \| 90\.00 \/ 90\.00 \| 85\.00 \/ 89\.00 \|/);

  // Re-running with cache avoids refetching immutable visual artifacts
  await collect(api, now, next, 20);
  assert.equal(visualFetches, 3);
});
