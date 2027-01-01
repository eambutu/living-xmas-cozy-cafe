import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_QUARANTINE_PATH,
  DEFAULT_REPO_ROOT,
  bisectCommits,
  closeObsoleteRevertPullRequests,
  evaluateRerun,
  extractShardConclusionsFromJobs,
  findQuarantineMatch,
  formatRecoverySummary,
  formatRevertIssueTitle,
  loadQuarantineManifest,
  openRevertPullRequest,
  bisectChildEnv,
  trustedCulprit,
  trustedRecoveryReport,
  gitAuthEnv,
  recordFlakySpecIssues,
  recordInconclusiveIssue,
  triagePass1,
  validateQuarantineManifest,
} from "./release-train-recovery.mjs";

function makeSummary({ failedTests = [], runnerErrors = [], reportCount = 1 } = {}) {
  return {
    reportCount,
    passed: failedTests.length === 0 ? 5 : 4,
    flaky: 0,
    failed: failedTests.length,
    skipped: 0,
    failedTests,
    flakyTests: [],
    runnerErrors,
    executed: 5,
    flakeRate: 0,
  };
}

test("repo tests/quarantine.json validates cleanly", () => {
  const result = loadQuarantineManifest(DEFAULT_QUARANTINE_PATH, {
    repoRoot: DEFAULT_REPO_ROOT,
    checkFiles: true,
  });
  assert.equal(result.valid, true, `Expected valid quarantine manifest: ${result.errors.join("; ")}`);
});

test("validateQuarantineManifest enforces owner, valid expiry date, issue, reason, and spec path", () => {
  const valid = validateQuarantineManifest(
    {
      version: 1,
      entries: [
        {
          spec: "tests/smoke.spec.ts",
          owner: "@eambutu",
          issue: 679,
          expiresAt: "2027-01-15",
          reason: "Investigating SwiftShader flake",
        },
      ],
    },
    { repoRoot: DEFAULT_REPO_ROOT, checkFiles: true },
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.entries.length, 1);
  assert.equal(valid.entries[0].owner, "@eambutu");

  const invalid = validateQuarantineManifest(
    {
      version: 1,
      entries: [
        {
          spec: "tests/../secrets.spec.ts",
          owner: "",
          issue: 0,
          expiresAt: "2026-02-30",
          reason: "",
        },
        {
          spec: "tests/does-not-exist.spec.ts",
          owner: "eambutu",
          issue: 42,
          expiresAt: "2027-01-01",
          reason: "Missing file",
        },
      ],
    },
    { repoRoot: DEFAULT_REPO_ROOT, checkFiles: true },
  );
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some((e) => e.includes(".spec")));
  assert.ok(invalid.errors.some((e) => e.includes(".owner")));
  assert.ok(invalid.errors.some((e) => e.includes(".expiresAt")));
  assert.ok(invalid.errors.some((e) => e.includes(".issue")));
  assert.ok(invalid.errors.some((e) => e.includes(".reason")));
  assert.ok(invalid.errors.some((e) => e.includes("does not exist")));
});

test("findQuarantineMatch distinguishes active vs expired entries and optional test filter", () => {
  const entries = [
    {
      spec: "tests/hud.spec.ts",
      test: "opens settings",
      owner: "@eambutu",
      issue: 101,
      expiresAt: "2026-12-30",
      reason: "Known flake",
    },
    {
      spec: "tests/camera.spec.ts",
      test: null,
      owner: "@eambutu",
      issue: 102,
      expiresAt: "2026-12-10",
      reason: "Expired quarantine",
    },
  ];
  const now = new Date("2026-12-22T12:00:00Z");

  const active = findQuarantineMatch(
    { file: "hud.spec.ts", title: "menu > opens settings" },
    entries,
    { now },
  );
  assert.equal(active?.active, true);
  assert.equal(active?.expired, false);
  assert.equal(active?.entry.issue, 101);

  const nonMatchingTitle = findQuarantineMatch(
    { file: "hud.spec.ts", title: "menu > closes drawer" },
    entries,
    { now },
  );
  assert.equal(nonMatchingTitle, null);

  const expired = findQuarantineMatch(
    { file: "tests/camera.spec.ts", title: "orbits smoothly" },
    entries,
    { now },
  );
  assert.equal(expired?.active, false);
  assert.equal(expired?.expired, true);
  assert.equal(expired?.entry.issue, 102);
});

test("triagePass1 identifies failed shards from reports and runner crashes", () => {
  const pass1Reports = new Map([
    [1, makeSummary()],
    [
      2,
      makeSummary({
        failedTests: [{ file: "hud.spec.ts", title: "opens menu", error: "Timeout" }],
      }),
    ],
    // Shard 3 crashed without writing results.json
  ]);
  const jobConclusions = extractShardConclusionsFromJobs(
    [
      { name: "full-suite (1)", conclusion: "success" },
      { name: "full-suite (2)", conclusion: "failure" },
      { name: "full-suite (3)", conclusion: "timed_out" },
    ],
    "full-suite",
  );

  const triage = triagePass1({ pass1Reports, shardTotal: 3, jobConclusions });
  assert.deepEqual(triage.failedShards, [2, 3]);
  assert.equal(triage.hasFailedShards, true);
  assert.equal(triage.shardDetails[2].failedTests[0].file, "tests/hud.spec.ts");
});

test("evaluateRerun classifies flaky passes on rerun, active quarantine, expired quarantine, and blocking regressions", () => {
  const now = new Date("2026-12-22T12:00:00Z");
  const quarantineEntries = [
    {
      spec: "tests/vinyl.spec.ts",
      test: null,
      owner: "@eambutu",
      issue: 555,
      expiresAt: "2027-01-05",
      reason: "Active quarantine",
    },
    {
      spec: "tests/camera.spec.ts",
      test: null,
      owner: "@eambutu",
      issue: 556,
      expiresAt: "2026-12-01",
      reason: "Expired quarantine",
    },
  ];

  // Case 1: Failed Pass 1, passed Pass 2 -> flaky, recovered
  const p1Flaky = triagePass1({
    pass1Reports: new Map([
      [1, makeSummary({ failedTests: [{ file: "smoke.spec.ts", title: "boots", error: "WebGL hiccup" }] })],
    ]),
    shardTotal: 1,
    jobConclusions: { 1: "failure" },
  });
  const evalFlaky = evaluateRerun({
    pass1Triage: p1Flaky,
    pass2Reports: new Map([[1, makeSummary()]]),
    rerunJobConclusions: { 1: "success" },
    quarantineEntries,
    now,
  });
  assert.equal(evalFlaky.recovered, true);
  assert.equal(evalFlaky.outcome, "flaky_recovered");
  assert.equal(evalFlaky.flakyOnRerun.length, 1);
  assert.equal(evalFlaky.flakyOnRerun[0].file, "tests/smoke.spec.ts");
  assert.deepEqual(evalFlaky.failingSpecs, []);

  // Case 2: Active quarantine fails both passes -> reported, non-blocking
  const p1Quar = triagePass1({
    pass1Reports: new Map([
      [1, makeSummary({ failedTests: [{ file: "vinyl.spec.ts", title: "spins record", error: "Audio" }] })],
    ]),
    shardTotal: 1,
    jobConclusions: { 1: "failure" },
    quarantineEntries,
    now,
  });
  const evalQuar = evaluateRerun({
    pass1Triage: p1Quar,
    pass2Reports: new Map([
      [1, makeSummary({ failedTests: [{ file: "vinyl.spec.ts", title: "spins record", error: "Audio" }] })],
    ]),
    rerunJobConclusions: { 1: "failure" },
    quarantineEntries,
    now,
  });
  assert.equal(evalQuar.recovered, true);
  assert.equal(evalQuar.outcome, "quarantined_only");
  assert.equal(evalQuar.quarantinedFailures.length, 1);
  assert.equal(evalQuar.quarantinedFailures[0].quarantine.owner, "@eambutu");
  assert.equal(evalQuar.quarantinedFailures[0].quarantine.expiresAt, "2027-01-05");

  // Case 3: Expired quarantine fails both passes -> treated as blocking regression
  const p1Exp = triagePass1({
    pass1Reports: new Map([
      [1, makeSummary({ failedTests: [{ file: "camera.spec.ts", title: "zooms", error: "Diff" }] })],
    ]),
    shardTotal: 1,
    jobConclusions: { 1: "failure" },
    quarantineEntries,
    now,
  });
  const evalExp = evaluateRerun({
    pass1Triage: p1Exp,
    pass2Reports: new Map([
      [1, makeSummary({ failedTests: [{ file: "camera.spec.ts", title: "zooms", error: "Diff" }] })],
    ]),
    rerunJobConclusions: { 1: "failure" },
    quarantineEntries,
    now,
  });
  assert.equal(evalExp.recovered, false);
  assert.equal(evalExp.outcome, "repeated_failure");
  assert.deepEqual(evalExp.failingSpecs, ["tests/camera.spec.ts"]);
  assert.equal(evalExp.expiredQuarantines.length, 1);

  // Case 4: Runner errors alongside a quarantined test failure must NOT be masked
  const evalRunnerErr = evaluateRerun({
    pass1Triage: p1Quar,
    pass2Reports: new Map([
      [
        1,
        makeSummary({
          failedTests: [{ file: "vinyl.spec.ts", title: "spins record", error: "Audio" }],
          runnerErrors: ["Worker process crashed unexpectedly"],
        }),
      ],
    ]),
    rerunJobConclusions: { 1: "failure" },
    quarantineEntries,
    now,
  });
  assert.equal(evalRunnerErr.recovered, false);
  assert.equal(evalRunnerErr.blockingFailures.length, 1);
  assert.equal(evalRunnerErr.blockingFailures[0].runnerCrash, true);
  // Quarantined test must NOT be sent to bisection via fallbackSpecs on runner error
  assert.deepEqual(evalRunnerErr.failingSpecs, []);

  // Case 4b: Rerun job timed_out after uploading only quarantined failures must NOT be marked recovered
  const evalTimedOut = evaluateRerun({
    pass1Triage: p1Quar,
    pass2Reports: new Map([
      [
        1,
        makeSummary({
          failedTests: [{ file: "vinyl.spec.ts", title: "spins record", error: "Audio" }],
        }),
      ],
    ]),
    rerunJobConclusions: { 1: "timed_out" },
    quarantineEntries,
    now,
  });
  assert.equal(evalTimedOut.recovered, false);
  assert.equal(evalTimedOut.blockingFailures.length, 1);
  assert.deepEqual(evalTimedOut.failingSpecs, []);

  // Case 5: Skipped test on rerun must NOT be recorded as flaky (passed on rerun)
  const evalSkipped = evaluateRerun({
    pass1Triage: p1Flaky,
    pass2Reports: new Map([
      [
        1,
        {
          ...makeSummary(),
          skipped: 1,
          passedKeys: new Set(),
        },
      ],
    ]),
    rerunJobConclusions: { 1: "success" },
    quarantineEntries,
    now,
  });
  assert.equal(evalSkipped.flakyOnRerun.length, 0);
});

test("bisectCommits identifies the single culprit commit using only failing specs", async () => {
  const commits = ["prod000", "c1", "c2", "c3", "c4", "c5", "c6", "cand007"];
  const culpritIndex = 5; // c5 introduced the regression
  const seenSpecs = [];

  const result = await bisectCommits({
    commits,
    failingSpecs: ["tests/hud.spec.ts", "hud.spec.ts"],
    testCommit: async (sha, specs) => {
      seenSpecs.push(specs);
      const idx = commits.indexOf(sha);
      return { outcome: idx >= culpritIndex ? "fail" : "pass" };
    },
  });

  assert.equal(result.status, "culprit_found");
  assert.equal(result.culpritSha, "c5");
  assert.equal(result.lastGoodSha, "c4");
  // Every bisect invocation must run ONLY the failing spec(s)
  for (const specs of seenSpecs) {
    assert.deepEqual(specs, ["tests/hud.spec.ts"]);
  }
  // Baseline + candidate + log2(7) <= 6 steps
  assert.ok(result.tested.length <= 6, `Expected <=6 tested commits, got ${result.tested.length}`);
});

test("bisectCommits returns inconclusive when production baseline fails, candidate passes, or commits are unbuildable", async () => {
  const baselineFail = await bisectCommits({
    commits: ["prod000", "c1", "cand002"],
    failingSpecs: ["tests/hud.spec.ts"],
    testCommit: async () => ({ outcome: "fail", detail: "pre-existing failure" }),
  });
  assert.equal(baselineFail.status, "inconclusive");
  assert.equal(baselineFail.reason, "baseline_failed");

  const candidatePasses = await bisectCommits({
    commits: ["prod000", "c1", "cand002"],
    failingSpecs: ["tests/hud.spec.ts"],
    testCommit: async () => ({ outcome: "pass", detail: "did not reproduce" }),
  });
  assert.equal(candidatePasses.status, "inconclusive");
  assert.equal(candidatePasses.reason, "candidate_passed_on_bisect");

  const unbuildable = await bisectCommits({
    commits: ["prod000", "c1", "c2", "cand003"],
    failingSpecs: ["tests/hud.spec.ts"],
    testCommit: async (sha) => {
      if (sha === "prod000") return { outcome: "pass" };
      if (sha === "cand003") return { outcome: "fail" };
      return { outcome: "skip", detail: "build failed" };
    },
  });
  assert.equal(unbuildable.status, "inconclusive");
  assert.equal(unbuildable.reason, "unbuildable_commits");

  const noSpecs = await bisectCommits({
    commits: ["prod000", "cand001"],
    failingSpecs: [],
    testCommit: async () => ({ outcome: "pass" }),
  });
  assert.equal(noSpecs.status, "inconclusive");
  assert.equal(noSpecs.reason, "no_failing_specs_identified");
});

test("recordFlakySpecIssues creates new tracking issue and deduplicates subsequent flakes", async () => {
  const createdIssues = [];
  const comments = [];
  const openIssues = [
    {
      number: 700,
      html_url: "https://github.com/org/repo/issues/700",
      body: "<!-- release-train-flake: tests/existing.spec.ts -->\nExisting tracker",
    },
  ];

  const githubApi = {
    listOpenIssues: async () => openIssues,
    createIssue: async (payload) => {
      const created = { number: 701, html_url: "https://github.com/org/repo/issues/701", ...payload };
      createdIssues.push(created);
      return created;
    },
    commentOnIssue: async (num, body) => {
      comments.push({ num, body });
    },
  };

  const recorded = await recordFlakySpecIssues({
    flakyOnRerun: [
      { shard: 1, file: "tests/existing.spec.ts", title: "test A", error: "Timeout" },
      { shard: 2, file: "tests/new-flake.spec.ts", title: "test B", error: "WebGL" },
    ],
    runUrl: "https://github.com/org/repo/actions/runs/999",
    candidateSha: "abcdef1234567890",
    githubApi,
    now: new Date("2026-12-22T00:00:00Z"),
  });

  assert.equal(recorded.length, 2);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].num, 700);
  assert.equal(createdIssues.length, 1);
  assert.match(createdIssues[0].title, /tests\/new-flake\.spec\.ts/);
  assert.match(createdIssues[0].body, /2027-01-05/);
  assert.match(createdIssues[0].body, /@eambutu/);
  assert.match(createdIssues[0].body, /actions\/runs\/999/);
});

test("openRevertPullRequest opens a revert PR via branch (never direct push), links roadmap issue and failing run", async () => {
  const gitCalls = [];
  const createdIssues = [];
  const createdPulls = [];

  const gitExec = (args) => {
    gitCalls.push(args);
    if (args[0] === "rev-list") return { ok: true, stdout: "bad12345 parent11", stderr: "" };
    return { ok: true, stdout: "", stderr: "" };
  };

  const githubApi = {
    listOpenPulls: async () => [],
    listOpenIssues: async () => [],
    createIssue: async (payload) => {
      const issue = { number: 800, html_url: "https://github.com/org/repo/issues/800", ...payload };
      createdIssues.push(issue);
      return issue;
    },
    createPull: async (payload) => {
      const pr = { number: 801, html_url: "https://github.com/org/repo/pull/801", ...payload };
      createdPulls.push(pr);
      return pr;
    },
    commentOnIssue: async () => {},
  };

  const result = await openRevertPullRequest({
    culpritSha: "bad1234567890abcdef",
    culpritSubject: "Break HUD menu",
    lastGoodSha: "good1234567890abcdef",
    failingSpecs: ["tests/hud.spec.ts"],
    tested: [{ sha: "good1234567890abcdef", role: "baseline", outcome: "pass", detail: "" }],
    runUrl: "https://github.com/org/repo/actions/runs/12345",
    candidateSha: "cand1234567890abcdef",
    gitExec,
    githubApi,
  });

  assert.equal(result.status, "opened_pr");
  assert.equal(result.prNumber, 801);
  assert.equal(createdIssues.length, 1);
  assert.ok(createdIssues[0].labels.includes("roadmap"));
  assert.equal(createdPulls.length, 1);
  assert.equal(createdPulls[0].base, "main");
  assert.equal(createdPulls[0].head, "revert/release-train-bad12345");
  assert.match(createdPulls[0].body, /Closes #800/);
  assert.match(createdPulls[0].body, /actions\/runs\/12345/);

  // Verify no direct push to main or production
  const pushCall = gitCalls.find((args) => args[0] === "push");
  assert.ok(pushCall, "Expected a git push call for revert branch");
  assert.ok(
    pushCall.some((a) => a === "HEAD:refs/heads/revert/release-train-bad12345"),
    `Push must target revert branch, got: ${pushCall.join(" ")}`,
  );
  assert.equal(
    gitCalls.some((args) => args[0] === "push" && args.some((a) => /refs\/heads\/(main|production)$/.test(a))),
    false,
    "Must never push directly to main or production",
  );
});

test("openRevertPullRequest aborts cleanly on merge conflict and deduplicates existing revert PRs", async () => {
  const comments = [];
  let aborted = false;

  const conflictRes = await openRevertPullRequest({
    culpritSha: "bad9999999999999",
    culpritSubject: "Conflicting commit",
    lastGoodSha: "good111111111111",
    failingSpecs: ["tests/hud.spec.ts"],
    tested: [],
    runUrl: "https://github.com/org/repo/actions/runs/555",
    candidateSha: "cand999999999999",
    gitExec: (args) => {
      if (args.includes("revert") && args.includes("--abort")) {
        aborted = true;
        return { ok: true, stdout: "", stderr: "" };
      }
      if (args.includes("revert")) {
        return { ok: false, stdout: "", stderr: "CONFLICT" };
      }
      if (args[0] === "rev-list") return { ok: true, stdout: "bad99999 parent1", stderr: "" };
      return { ok: true, stdout: "", stderr: "" };
    },
    githubApi: {
      listOpenPulls: async () => [],
      listOpenIssues: async () => [],
      createIssue: async () => ({ number: 810, html_url: "https://github.com/org/repo/issues/810" }),
      createPull: async () => {
        throw new Error("Should not open PR on revert conflict");
      },
      commentOnIssue: async (num, body) => comments.push({ num, body }),
    },
  });

  assert.equal(conflictRes.status, "revert_conflict");
  assert.equal(aborted, true);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].num, 810);

  // Existing open PR deduplication
  const existingComments = [];
  const dedupeRes = await openRevertPullRequest({
    culpritSha: "bad9999999999999",
    culpritSubject: "Conflicting commit",
    lastGoodSha: "good111111111111",
    failingSpecs: ["tests/hud.spec.ts"],
    tested: [],
    runUrl: "https://github.com/org/repo/actions/runs/556",
    candidateSha: "cand999999999999",
    gitExec: () => {
      throw new Error("Should not run git when open revert PR already exists");
    },
    githubApi: {
      listOpenPulls: async () => [
        {
          number: 811,
          html_url: "https://github.com/org/repo/pull/811",
          head: { ref: "revert/release-train-bad99999" },
          body: "",
        },
      ],
      commentOnIssue: async (num, body) => existingComments.push({ num, body }),
    },
  });
  assert.equal(dedupeRes.status, "existing_pr");
  assert.equal(dedupeRes.prNumber, 811);
  assert.equal(existingComments.length, 1);

  // Fork PR with matching branch/marker must NOT suppress automated same-repo revert PR
  const forkSuppressedPulls = [];
  const forkRes = await openRevertPullRequest({
    culpritSha: "bad9999999999999",
    culpritSubject: "Regression",
    lastGoodSha: "good111111111111",
    failingSpecs: Array.from({ length: 20 }, (_, i) => `tests/very-long-spec-name-${i}.spec.ts`),
    tested: [],
    runUrl: "https://github.com/org/repo/actions/runs/557",
    candidateSha: "cand999999999999",
    repo: "org/repo",
    gitExec: (args) => {
      if (args[0] === "rev-list") return { ok: true, stdout: "bad99999 parent1", stderr: "" };
      return { ok: true, stdout: "", stderr: "" };
    },
    githubApi: {
      listOpenPulls: async () => [
        {
          number: 999,
          html_url: "https://github.com/org/repo/pull/999",
          head: { ref: "revert/release-train-bad99999", repo: { full_name: "attacker/repo" } },
          base: { repo: { full_name: "org/repo" } },
          body: "<!-- release-train-revert: bad9999999999999 -->",
        },
      ],
      listOpenIssues: async () => [],
      createIssue: async (payload) => {
        assert.ok(payload.title.length <= 240, `Issue title too long: ${payload.title.length}`);
        return { number: 812, html_url: "https://github.com/org/repo/issues/812" };
      },
      createPull: async (payload) => {
        forkSuppressedPulls.push(payload);
        return { number: 813, html_url: "https://github.com/org/repo/pull/813" };
      },
      commentOnIssue: async () => {},
    },
  });
  assert.equal(forkRes.status, "opened_pr");
  assert.equal(forkSuppressedPulls.length, 1);

  const longTitle = formatRevertIssueTitle(
    "deadbeef",
    Array.from({ length: 30 }, (_, i) => `tests/spec-${i}.spec.ts`),
  );
  assert.ok(longTitle.length <= 240);
  assert.match(longTitle, /\+28 more/);
});

test("recordInconclusiveIssue and formatRecoverySummary report all outcomes clearly", async () => {
  const created = [];
  const res = await recordInconclusiveIssue({
    bisectResult: {
      status: "inconclusive",
      reason: "baseline_failed",
      failingSpecs: ["tests/hud.spec.ts"],
      tested: [{ sha: "prod1234", role: "baseline", outcome: "fail", detail: "failed" }],
    },
    runUrl: "https://github.com/org/repo/actions/runs/777",
    candidateSha: "cand12345678",
    prodSha: "prod12345678",
    githubApi: {
      listOpenIssues: async () => [],
      createIssue: async (payload) => {
        created.push(payload);
        return { number: 900, html_url: "https://github.com/org/repo/issues/900" };
      },
      commentOnIssue: async () => {},
    },
  });
  assert.equal(res.action, "created");

  // Re-running on the same blocked candidate must NOT spam duplicate comments
  const repeatComments = [];
  const resRepeat = await recordInconclusiveIssue({
    bisectResult: {
      status: "inconclusive",
      reason: "baseline_failed",
      failingSpecs: ["tests/hud.spec.ts"],
      tested: [],
    },
    runUrl: "https://github.com/org/repo/actions/runs/778",
    candidateSha: "cand12345678",
    prodSha: "prod12345678",
    githubApi: {
      listOpenIssues: async () => [
        { number: 900, html_url: "https://github.com/org/repo/issues/900", body: created[0].body },
      ],
      createIssue: async () => {
        throw new Error("Should not create duplicate issue");
      },
      commentOnIssue: async (num, body) => repeatComments.push({ num, body }),
    },
  });
  assert.equal(resRepeat.action, "existing");
  assert.equal(repeatComments.length, 0);

  // A different inconclusive diagnosis on the same candidate SHOULD post one update comment
  const newDiagComments = [];
  const resNewDiag = await recordInconclusiveIssue({
    bisectResult: {
      status: "inconclusive",
      reason: "candidate_passed_on_bisect",
      failingSpecs: ["tests/hud.spec.ts"],
      tested: [],
    },
    runUrl: "https://github.com/org/repo/actions/runs/779",
    candidateSha: "cand12345678",
    prodSha: "prod12345678",
    githubApi: {
      listOpenIssues: async () => [
        { number: 900, html_url: "https://github.com/org/repo/issues/900", body: created[0].body },
      ],
      listIssueComments: async () => [],
      createIssue: async () => {
        throw new Error("Should not create duplicate issue");
      },
      commentOnIssue: async (num, body) => newDiagComments.push({ num, body }),
    },
  });
  assert.equal(resNewDiag.action, "commented");
  assert.equal(newDiagComments.length, 1);
  assert.match(newDiagComments[0].body, /candidate_passed_on_bisect/);
  assert.match(created[0].body, /inconclusive/i);

  const summary = formatRecoverySummary({
    evaluation: {
      recovered: false,
      outcome: "repeated_failure",
      flakyOnRerun: [],
      quarantinedFailures: [
        {
          file: "tests/vinyl.spec.ts",
          title: "spins",
          quarantine: { owner: "@eambutu", expiresAt: "2027-01-05", issue: 555 },
        },
      ],
      expiredQuarantines: [],
    },
    bisectResult: { status: "culprit_found", culpritSha: "abc12345", lastGoodSha: "def67890" },
    revertResult: { status: "opened_pr", prUrl: "https://github.com/org/repo/pull/801" },
  });
  assert.match(summary, /Quarantined Failures \(Still Run & Reported\)/);
  assert.match(summary, /@eambutu/);
  assert.match(summary, /2027-01-05/);
  assert.match(summary, /abc12345/);
  assert.match(summary, /pull\/801/);
});

test("closeObsoleteRevertPullRequests closes same-repo bot revert PRs and linked issues, skipping forks and unrelated PRs", async () => {
  const closedPrs = [];
  const closedIssues = [];
  const deletedRefs = [];
  const comments = [];

  const result = await closeObsoleteRevertPullRequests({
    promotedSha: "ff4d4cd9f823854bf97c49b9ac03a17a5cc7aedf",
    runUrl: "https://github.com/org/repo/actions/runs/999",
    repo: "org/repo",
    gitExec: (args) => ({
      ok: args[0] === "merge-base" && args[2] === "8d7efb17e7c25f40b7df6cb0ad7fbd9fc3e435cd",
      stdout: "",
      stderr: "",
    }),
    githubApi: {
      listOpenPulls: async () => [
        {
          number: 770,
          user: { login: "github-actions[bot]" },
          head: { ref: "revert/release-train-8d7efb17", repo: { full_name: "org/repo" } },
          base: { repo: { full_name: "org/repo" } },
          body: "<!-- release-train-revert: 8d7efb17e7c25f40b7df6cb0ad7fbd9fc3e435cd -->\nCloses #769",
        },
        {
          number: 772,
          user: { login: "github-actions[bot]" },
          head: { ref: "revert/release-train-99999999", repo: { full_name: "org/repo" } },
          base: { repo: { full_name: "org/repo" } },
          body: "<!-- release-train-revert: 9999999999999999999999999999999999999999 -->\nCloses #773",
        },
        {
          number: 771,
          user: { login: "github-actions[bot]" },
          head: { ref: "revert/release-train-deadbeef", repo: { full_name: "fork/repo" } },
          base: { repo: { full_name: "org/repo" } },
          body: "<!-- release-train-revert: deadbeef1234567890 -->",
        },
        {
          number: 626,
          user: { login: "devin-ai-integration[bot]" },
          head: { ref: "devin/feature-branch", repo: { full_name: "org/repo" } },
          base: { repo: { full_name: "org/repo" } },
          body: "Normal feature PR",
        },
      ],
      listOpenIssues: async () => [
        {
          number: 769,
          body: "<!-- release-train-regression: 8d7efb17e7c25f40b7df6cb0ad7fbd9fc3e435cd -->\nRevert 8d7efb17",
        },
      ],
      commentOnIssue: async (num, body) => comments.push({ num, body }),
      closePull: async (num) => closedPrs.push(num),
      closeIssue: async (num, reason) => closedIssues.push({ num, reason }),
      deleteRef: async (ref) => deletedRefs.push(ref),
    },
  });

  assert.deepEqual(result.closedPrs, [770]);
  assert.deepEqual(result.closedIssues, [769]);
  assert.deepEqual(closedPrs, [770]);
  assert.deepEqual(closedIssues, [{ num: 769, reason: "not_planned" }]);
  assert.deepEqual(deletedRefs, ["heads/revert/release-train-8d7efb17"]);
  assert.equal(comments.length, 2);
  assert.match(comments[0].body, /ff4d4cd9/);
});

test("release-train.yml and recovery script preserve retry/timeout budgets and never direct-push reverts", () => {
  const workflow = fs.readFileSync(
    path.join(DEFAULT_REPO_ROOT, ".github", "workflows", "release-train.yml"),
    "utf8",
  );
  const recoveryScript = fs.readFileSync(
    path.join(DEFAULT_REPO_ROOT, "scripts", "release-train-recovery.mjs"),
    "utf8",
  );
  const smokeShard = fs.readFileSync(
    path.join(DEFAULT_REPO_ROOT, "scripts", "run-smoke-shard.mjs"),
    "utf8",
  );

  // Workflow permissions & recovery jobs
  assert.match(workflow, /^\s*issues:\s*write\b/m);
  assert.match(workflow, /^\s*pull-requests:\s*write\b/m);
  assert.match(workflow, /^\s*triage-failures:/m);
  assert.match(workflow, /^\s*rerun-failed-shards:/m);
  assert.match(workflow, /^\s*recover:/m);
  assert.match(workflow, /fromJson\(needs\.triage-failures\.outputs\.failed_shards\)/);
  assert.match(workflow, /node scripts\/release-train-recovery\.mjs triage-pass1/);
  assert.match(workflow, /node scripts\/release-train-recovery\.mjs evaluate-rerun/);
  assert.match(workflow, /node scripts\/release-train-recovery\.mjs bisect \\/);
  assert.match(workflow, /node scripts\/release-train-recovery\.mjs report-recovery/);
  // Artifacts are scoped by candidate SHA and run attempt so reruns cannot read stale reports
  assert.match(workflow, /release-train-results-\$\{\{ needs\.check\.outputs\.sha \}\}-a\$\{\{ github\.run_attempt \}\}-shard-/);
  assert.match(workflow, /release-train-triage-\$\{\{ needs\.check\.outputs\.sha \}\}-a\$\{\{ github\.run_attempt \}\}/);
  assert.match(workflow, /release-train-rerun-\$\{\{ needs\.check\.outputs\.sha \}\}-a\$\{\{ github\.run_attempt \}\}-shard-/);

  // Acceptance criterion 5: no raised retry count or timeout in recovery
  assert.equal(/--retries\b/.test(workflow), false, "release-train.yml must not raise Playwright --retries");
  assert.equal(/--timeout\b/.test(workflow), false, "release-train.yml must not raise Playwright --timeout");
  assert.equal(/--retries\b/.test(recoveryScript), false, "recovery script must not raise Playwright --retries");
  assert.equal(/--timeout\b/.test(recoveryScript), false, "recovery script must not raise Playwright --timeout");

  // Quarantined specs must still run (run-smoke-shard.mjs must not filter out quarantine.json)
  assert.equal(/quarantine/i.test(smokeShard), false, "run-smoke-shard.mjs must still run quarantined specs");
});

function workflowJob(workflow, name) {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `missing job ${name}`);
  const next = workflow.slice(start + 1).search(/\n  [a-z-]+:\n/);
  return next === -1 ? workflow.slice(start) : workflow.slice(start, start + 1 + next);
}

test("release-train keeps write tokens out of jobs that run untrusted commits", () => {
  const workflow = fs.readFileSync(
    path.join(DEFAULT_REPO_ROOT, ".github", "workflows", "release-train.yml"),
    "utf8",
  );
  assert.match(workflow, /^permissions:\n  contents: read\n\n/m);

  const checkouts = workflow.match(/uses: actions\/checkout@[^\n]+\n(?:\s+[^\n]+\n)*?(?=\n|\s+- )/g) || [];
  assert.ok(checkouts.length >= 8);
  for (const checkout of checkouts) assert.match(checkout, /persist-credentials: false/);
  assert.equal(/^\s+token: /m.test(workflow), false, "checkout must not receive a token");

  for (const name of ["check", "build", "full-suite", "triage-failures", "rerun-failed-shards", "recover"]) {
    const job = workflowJob(workflow, name);
    assert.equal(/: write\b/.test(job), false, `${name} must not get write scopes`);
    assert.equal(/secrets\.|app-token/.test(job), false, `${name} must not mint the App token`);
  }

  const recover = workflowJob(workflow, "recover");
  assert.equal(/uses: actions\/cache@/.test(recover), false, "bisection must not save caches");
  assert.equal(/cache: pnpm/.test(recover), false, "bisection must not save the pnpm cache");
  const bisectStep = recover.slice(recover.indexOf("- name: Bisect"), recover.indexOf("- name: Upload recovery"));
  assert.equal(/TOKEN/.test(bisectStep), false, "bisect step must not receive a token");

  const report = workflowJob(workflow, "report-recovery");
  assert.match(report, /needs: \[check, recover\]/);
  assert.equal(/pnpm install|playwright|build:ci/.test(report), false, "report job must not run candidate code");
  assert.match(report, /create-github-app-token/);
});

test("bisectChildEnv strips credentials and gitAuthEnv scopes push auth to one command", () => {
  const env = bisectChildEnv({
    PATH: "/usr/bin",
    CI: "true",
    GITHUB_TOKEN: "[REDACTED]",
    GH_TOKEN: "[REDACTED]",
    ACTIONS_RUNTIME_TOKEN: "[REDACTED]",
    ACTIONS_CACHE_URL: "https://example.invalid/",
    APP_PRIVATE_KEY: "[REDACTED]",
    NODE_AUTH_TOKEN: "[REDACTED]",
    GIT_CONFIG_VALUE_0: "AUTHORIZATION: basic [REDACTED]",
  });
  assert.deepEqual(env, { PATH: "/usr/bin", CI: "true" });

  const auth = gitAuthEnv("abc", { PATH: "/usr/bin" });
  assert.equal(auth.GIT_CONFIG_KEY_0, "http.https://github.com/.extraheader");
  assert.equal(auth.GIT_CONFIG_VALUE_0, `AUTHORIZATION: basic ${Buffer.from("x-access-token:abc").toString("base64")}`);
  assert.deepEqual(gitAuthEnv("", { PATH: "/usr/bin" }), { PATH: "/usr/bin" });
});

test("trustedCulprit only accepts first-parent commits between production and the candidate", () => {
  const commits = ["prod", "a", "b", "candidate"];
  assert.deepEqual(trustedCulprit({ status: "culprit_found", culpritSha: "b" }, commits), {
    culpritSha: "b",
    lastGoodSha: "a",
  });
  assert.equal(trustedCulprit({ status: "culprit_found", culpritSha: "prod" }, commits), null);
  assert.equal(trustedCulprit({ status: "culprit_found", culpritSha: "older-main-commit" }, commits), null);
  assert.equal(trustedCulprit({ status: "inconclusive", culpritSha: "b" }, commits), null);
  assert.equal(trustedCulprit(null, commits), null);
});

test("trustedRecoveryReport keeps only existing spec files, caps issues and trims free text", () => {
  const exists = (file) => file !== "tests/missing.spec.ts";
  const flakyOnRerun = [
    { shard: 1, file: "tests/hud.spec.ts", title: "t".repeat(2000), error: "boom" },
    { shard: 1, file: "tests/missing.spec.ts", title: "gone", error: "" },
    { shard: 2, file: "../../etc/passwd", title: "evil", error: "" },
    { shard: 3, file: "", title: "Shard 3 runner error", error: "oom" },
    ...Array.from({ length: 30 }, (_, i) => ({ shard: 4, file: `tests/spam-${i}.spec.ts`, title: "x", error: "" })),
  ];
  const { evaluation, bisectResult } = trustedRecoveryReport(
    {
      evaluation: { outcome: "flaky_recovered", flakyOnRerun, failingSpecs: ["tests/hud.spec.ts", "tests/missing.spec.ts", "tests/../x.spec.ts"] },
      bisectResult: { status: "culprit_found", culpritSha: "b", failingSpecs: ["tests/hud.spec.ts", "evil"], tested: [{ sha: "b", role: "bisect", outcome: "fail", detail: "d".repeat(900) }] },
    },
    exists,
  );
  assert.equal(evaluation.outcome, "flaky_recovered");
  assert.deepEqual(evaluation.failingSpecs, ["tests/hud.spec.ts"]);
  const files = new Set(evaluation.flakyOnRerun.map((item) => item.file));
  assert.ok(files.has("tests/hud.spec.ts") && files.has(""));
  assert.ok(!files.has("tests/missing.spec.ts") && !files.has("../../etc/passwd"));
  assert.equal(new Set(evaluation.flakyOnRerun.map((item) => item.file || `shard-${item.shard}`)).size, 10);
  const runnerErrors = Array.from({ length: 50 }, (_, shard) => ({ shard, file: "", title: "runner error", error: "" }));
  const capped = trustedRecoveryReport({ evaluation: { flakyOnRerun: runnerErrors }, bisectResult: null }, exists);
  assert.equal(capped.evaluation.flakyOnRerun.length, 10);
  assert.equal(evaluation.flakyOnRerun[0].title.length, 500);
  assert.deepEqual(bisectResult.failingSpecs, ["tests/hud.spec.ts"]);
  assert.equal(bisectResult.culpritSha, "b");
  assert.equal(bisectResult.tested[0].detail.length, 500);
  assert.equal(trustedRecoveryReport({ evaluation: { flakyOnRerun: [] }, bisectResult: null }, exists).bisectResult, null);
});
