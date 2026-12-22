import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import {
  allChecksGreen,
  canMergeWhenBlocked,
  regressionBlocker,
  reviewBlocker,
} from "./review-gate.cjs";

const url = "https://app.devin.ai/review/example/cafe/pull/7";
const main = {
  context: "Devin Review",
  state: "success",
  description: "Completed analysis in 1m 41s",
  target_url: url,
  creator: { login: "devin-ai-integration[bot]" },
};
const cozy = {
  ...main,
  context: "Devin Review / Cozy Vibe & Safety",
  description: "No findings",
  target_url: url + "#check-reviewer-example",
};
const skipped = { ...main, description: "Full review skipped: auto-review spend limit reached" };
const check = {
  name: cozy.context,
  app: { slug: "devin-ai-integration" },
  details_url: url,
  status: "completed",
  conclusion: "success",
  output: { title: "All 3 findings resolved" },
};

test("both trusted reviews must positively confirm completion on this PR", () => {
  for (const statuses of [
    [], [main], [cozy], [skipped], [skipped, cozy], [skipped, main, cozy],
    [{ ...main, state: "pending" }, cozy],
    [main, { ...cozy, description: "1 of 3 findings unresolved" }],
    [main, { ...cozy, description: "Skipped" }],
    [main, { ...cozy, state: "failure" }],
    [{ ...main, description: null }, cozy],
    [{ ...main, description: "success" }, cozy],
    [{ ...main, creator: null }, cozy],
    [{ ...main, target_url: url + "1" }, cozy],
    [main, cozy, { ...cozy, context: "Devin Review / Extra", state: "pending" }],
  ]) assert.ok(reviewBlocker(statuses, [], url), JSON.stringify(statuses));

  assert.equal(reviewBlocker([main, skipped, cozy], [], url), null);
  assert.equal(reviewBlocker([{ ...main, description: "No findings left on this commit" },
    { ...cozy, description: "All 1 finding resolved" }], [], url), null);
  assert.equal(reviewBlocker([{ ...main, description: "Devin fixed all 5 findings" },
    { ...cozy, description: "All 2 findings resolved" }], [], url), null);
  assert.equal(reviewBlocker([main], [check], url), null);
  for (const change of [
    { status: "queued" }, { conclusion: "skipped" }, { conclusion: "neutral" },
    { output: { title: "No findings", summary: "Full review skipped" } },
    { output: { title: "Review skipped" } }, { output: {} }, { app: null },
  ]) assert.ok(reviewBlocker([main, cozy], [{ ...check, ...change }], url));
});

// Execute the actual GitHub scripts with only inert API doubles.
const AsyncFunction = (async () => {}).constructor;
for (const workflow of ["merge-train"]) {
  const yaml = readFileSync(new URL(`../.github/workflows/${workflow}.yml`, import.meta.url), "utf8");
  const script = yaml.split("script: |\n")[1].split(/\n(?= {0,11}\S)/)[0];
  const run = new AsyncFunction("github", "context", "core", "require", script);
  test(`${workflow} merges only the exact reviewed, eligible head`, async () => {
    const pr = {
      number: 7, state: "OPEN", baseRefName: "main", baseRefOid: "base", headRefOid: "head",
      headRepository: { nameWithOwner: "example/cafe" }, changedFiles: 1,
      labels: { nodes: [] }, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN",
    };
    const data = {
      state: "open", base: { ref: "main" }, changed_files: 1, labels: [],
      head: { sha: "head", repo: { full_name: "example/cafe" } },
    };
    const context = {
      repo: { owner: "example", repo: "cafe" },
      payload: { workflow_run: {
        head_sha: "head", conclusion: "success", pull_requests: [{ number: 7, base: data.base }],
      } },
    };
    const ci = { name: "build-and-smoke", status: "completed", conclusion: "success" };
    const roadmap = { ...ci, name: "roadmap-issue" };
    async function merges(
      statuses,
      runs = [ci, roadmap],
      changes = {},
      files = [{ filename: "src/content/rooms/cafe/index.tsx" }],
      issueComments = [],
    ) {
      const outputs = {};
      const github = {
        graphql: async (query) => {
          assert.doesNotMatch(query, /mutation/);
          return { repository: {
            pullRequests: { nodes: [{ ...pr, ...changes }], pageInfo: {} },
            pullRequest: { ...pr, ...changes },
          } };
        },
        paginate: async (method, params) => {
          if (method === "comments") return issueComments;
          assert.equal(params.ref, "head");
          return method === "checks" ? runs : statuses;
        },
        rest: {
          git: { getRef: async () => ({ data: { object: { sha: "base" } } }) },
          pulls: { get: async () => ({ data }), merge: () => {} },
          checks: { listForRef: "checks" },
          repos: {
            listCommitStatusesForRef: "statuses",
            compareCommitsWithBasehead: async ({ basehead }) => {
              assert.equal(basehead, "base...head");
              return { data: { files } };
            },
          },
          issues: {
            listComments: "comments",
            createComment() {},
            createLabel() {},
            addLabels() {},
          },
          actions: { createWorkflowDispatch() {} },
        },
      };
      await run(
        github,
        context,
        { info() {}, setOutput(k, v) { outputs[k] = v; } },
        createRequire(new URL("../package.json", import.meta.url)),
      );
      return JSON.parse(outputs.batch_json || "[]").map((p) => p.headRefOid);
    }
    assert.deepEqual(await merges([skipped]), []);
    assert.deepEqual(await merges([main]), []);
    assert.deepEqual(await merges([main, cozy], [ci]), []);
    assert.deepEqual(await merges([main, cozy], [roadmap]), []);
    assert.deepEqual(await merges([main, cozy], undefined, { reviewDecision: "CHANGES_REQUESTED" }), []);
    assert.deepEqual(await merges([main, cozy], undefined, { labels: { nodes: [{ name: "hold" }] } }), []);
    assert.deepEqual(await merges([main, cozy]), ["head"]);
    if (workflow === "merge-train") {
      assert.match(yaml, /workflows: .*"Roadmap Issue Guardrail"/);
      const fork = { headRepository: { nameWithOwner: "guest/cafe" } };
      const lockedFiles = [{ filename: "src/core/HudOverlay.tsx" }];
      const aggregate = { ...fork, reviewDecision: "APPROVED" };
      const approval = (login, oid) => ({
        ...aggregate,
        latestOpinionatedReviews: { nodes: [{ author: { login }, state: "APPROVED", commit: { oid } }] },
      });
      const approved = approval("example", "head");

      // Content-only fork PRs auto-merge once CI + Devin Review pass (no manual owner approval needed).
      assert.deepEqual(await merges([main, cozy], undefined, fork), ["head"]);
      assert.deepEqual(await merges([skipped, cozy], undefined, fork), []);
      // File count mismatch disables contentOnly so unapproved forks cannot slip past locked-path checks.
      assert.deepEqual(await merges([main, cozy], undefined, { ...fork, changedFiles: 2 }), []);

      // Locked-path fork PRs still require current-head repo-owner approval (no ready-to-merge label needed).
      assert.deepEqual(await merges([main, cozy], undefined, fork, lockedFiles), []);
      assert.deepEqual(await merges([main, cozy], undefined, aggregate, lockedFiles), []);
      assert.deepEqual(await merges([main, cozy], undefined, approval("bot", "head"), lockedFiles), []);
      assert.deepEqual(await merges([main, cozy], undefined, approval("example", "old"), lockedFiles), []);
      assert.deepEqual(await merges([skipped, cozy], undefined, approved, lockedFiles), []);
      assert.deepEqual(await merges([main, cozy], undefined, approved, lockedFiles), ["head"]);

      const vercelAuth = {
        context: "Vercel",
        state: "failure",
        description: "Authorization required to deploy.",
        creator: { login: "vercel[bot]" },
      };
      const unstable = { ...fork, mergeStateStatus: "UNSTABLE" };
      assert.deepEqual(await merges([main, cozy, vercelAuth], undefined, unstable), ["head"]);
      assert.deepEqual(await merges([main, cozy], undefined, unstable), []);
      assert.deepEqual(
        await merges([main, cozy, { ...vercelAuth, description: "Deployment has failed" }], undefined, unstable),
        [],
      );
      assert.deepEqual(
        await merges(
          [main, cozy, { ...vercelAuth, description: "Build failed; Authorization required to deploy." }],
          undefined,
          unstable,
        ),
        [],
      );
      assert.deepEqual(
        await merges([main, cozy, { ...vercelAuth, creator: { login: "someone" } }], undefined, unstable),
        [],
      );
      assert.deepEqual(
        await merges(
          [main, cozy, vercelAuth],
          [ci, roadmap, { name: "other-check", status: "completed", conclusion: "failure" }],
          unstable,
        ),
        [],
      );

      // In-repo PRs reported as BLOCKED by GitHub to the workflow token still merge when all
      // required checks, Devin Review, and every other check/status on the head SHA are green.
      const blocked = { mergeStateStatus: "BLOCKED" };
      const selfSelectRun = {
        name: "select-batch",
        app: { slug: "github-actions" },
        status: "in_progress",
        conclusion: null,
      };
      const spoofedSelectRun = {
        name: "select-batch",
        app: { slug: "other-app" },
        status: "completed",
        conclusion: "failure",
      };
      assert.deepEqual(await merges([main, cozy], [ci, roadmap], blocked), ["head"]);
      assert.deepEqual(await merges([main, cozy], [ci, roadmap, selfSelectRun], blocked), ["head"]);
      assert.deepEqual(await merges([main, cozy, vercelAuth], [ci, roadmap], blocked), ["head"]);
      assert.deepEqual(
        await merges([main, cozy], [ci, roadmap, spoofedSelectRun], blocked),
        [],
      );
      assert.deepEqual(
        await merges(
          [main, cozy],
          [ci, { name: "roadmap-issue", status: "completed", conclusion: "failure" }],
          blocked,
        ),
        [],
      );
      assert.deepEqual(
        await merges(
          [main, cozy],
          [ci, roadmap, { name: "other-check", status: "in_progress", conclusion: null }],
          blocked,
        ),
        [],
      );
      assert.deepEqual(
        await merges(
          [main, cozy, { context: "other-status", state: "pending" }],
          [ci, roadmap],
          blocked,
        ),
        [],
      );
      assert.deepEqual(
        await merges([main, cozy], [ci, roadmap], { ...blocked, reviewDecision: "REVIEW_REQUIRED" }),
        [],
      );
      assert.deepEqual(
        await merges([main, cozy], [ci, roadmap], { ...blocked, reviewDecision: "CHANGES_REQUESTED" }),
        [],
      );
      assert.deepEqual(
        await merges([main, cozy], [ci, roadmap], { ...blocked, mergeable: "CONFLICTING" }),
        [],
      );
      // External fork PRs with BLOCKED never use the in-repo green-blocked allowance.
      assert.deepEqual(await merges([main, cozy], [ci, roadmap], { ...fork, ...blocked }), []);
      assert.deepEqual(
        await merges([main, cozy], [ci, roadmap], { ...approved, ...blocked }, lockedFiles),
        [],
      );

      // Regression alerts do not currently block merge-train while the gate is disabled.
      const alertBody = '<!-- pr-regression-alert:v1 {"headSha":"head","affectedPrs":[365],"affectedIssues":[350],"affectedContributors":["ForisKuang"],"files":["src/core/volleyball.ts"],"summary":"May revert changes from #365"} -->\nPossible regression.';
      const alertComment = {
        author: { login: "github-actions[bot]", __typename: "Bot" },
        authorAssociation: "NONE",
        body: alertBody,
        createdAt: "2026-12-21T10:00:00Z",
        updatedAt: "2026-12-21T10:00:00Z",
      };
      assert.deepEqual(await merges([main, cozy], undefined, { comments: { nodes: [alertComment] } }), ["head"]);

      // Bot-authored ejection marker skips the failing head SHA; untrusted user comments cannot spoof it.
      const botEjection = {
        user: { login: "github-actions[bot]", type: "Bot" },
        body: "<!-- merge-train-batch-failed:head -->\nEjected.",
      };
      const spoofedEjection = {
        user: { login: "random-user", type: "User" },
        body: "<!-- merge-train-batch-failed:head -->\nSpoofed.",
      };
      assert.deepEqual(await merges([main, cozy], undefined, {}, undefined, [botEjection]), []);
      assert.deepEqual(await merges([main, cozy], undefined, {}, undefined, [spoofedEjection]), ["head"]);

      // Bot-authored blocked-merge rejection pauses the PR while still BLOCKED during cooldown,
      // cannot be spoofed by untrusted users, expires after cooldown, and re-admits immediately once CLEAN.
      const recentTs = new Date(Date.now() - 5 * 60 * 1000).toISOString();
      const staleTs = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      const botBlockedReject = {
        user: { login: "github-actions[bot]", type: "Bot" },
        body: "<!-- merge-train-blocked-rejected:head -->\nRejected.",
        updated_at: recentTs,
      };
      const staleBotBlockedReject = {
        user: { login: "github-actions[bot]", type: "Bot" },
        body: "<!-- merge-train-blocked-rejected:head -->\nRejected earlier.",
        updated_at: staleTs,
      };
      const spoofedBlockedReject = {
        user: { login: "random-user", type: "User" },
        body: "<!-- merge-train-blocked-rejected:head -->\nSpoofed.",
        updated_at: recentTs,
      };
      assert.deepEqual(
        await merges([main, cozy], [ci, roadmap], blocked, undefined, [botBlockedReject]),
        [],
      );
      assert.deepEqual(
        await merges([main, cozy], [ci, roadmap], blocked, undefined, [staleBotBlockedReject]),
        ["head"],
      );
      assert.deepEqual(
        await merges([main, cozy], [ci, roadmap], blocked, undefined, [spoofedBlockedReject]),
        ["head"],
      );
      assert.deepEqual(
        await merges([main, cozy], [ci, roadmap], { mergeStateStatus: "CLEAN" }, undefined, [
          botBlockedReject,
        ]),
        ["head"],
      );

      // Keep regressionBlocker helper unit coverage intact for future re-enablement.
      assert.match(regressionBlocker([alertComment], "head") || "", /unresolved regression alert/);
      assert.match(
        regressionBlocker(
          [
            alertComment,
            {
              author: { login: "random-user", __typename: "User" },
              authorAssociation: "NONE",
              body: "LGTM!",
              createdAt: "2026-12-21T10:05:00Z",
              updatedAt: "2026-12-21T10:05:00Z",
            },
          ],
          "head",
        ) || "",
        /unresolved regression alert/,
      );
      assert.equal(
        regressionBlocker(
          [
            alertComment,
            {
              author: { login: "foriskuang", __typename: "User" },
              authorAssociation: "NONE",
              body: "Confirmed, this change looks safe to merge.",
              createdAt: "2026-12-21T10:10:00Z",
              updatedAt: "2026-12-21T10:10:00Z",
            },
          ],
          "head",
        ),
        null,
      );
      assert.equal(
        regressionBlocker(
          [
            alertComment,
            {
              author: { login: "example", __typename: "User" },
              authorAssociation: "OWNER",
              body: "Reviewed and intentional.",
              createdAt: "2026-12-21T10:12:00Z",
              updatedAt: "2026-12-21T10:12:00Z",
            },
          ],
          "head",
        ),
        null,
      );
      assert.equal(
        regressionBlocker(
          [
            {
              author: { login: "untrusted-user", __typename: "User" },
              authorAssociation: "NONE",
              body: alertBody,
              createdAt: "2026-12-21T10:00:00Z",
              updatedAt: "2026-12-21T10:00:00Z",
            },
          ],
          "head",
        ),
        null,
      );
      // Stale alert for an earlier commit SHA does not block the current head.
      assert.equal(regressionBlocker([alertComment], "different-sha"), null);
      // An affected contributor or maintainer objecting keeps the hold active.
      assert.match(
        regressionBlocker(
          [
            alertComment,
            {
              author: { login: "foriskuang", __typename: "User" },
              authorAssociation: "NONE",
              body: "Please do not merge — this breaks my volleyball spike fix.",
              createdAt: "2026-12-21T10:15:00Z",
              updatedAt: "2026-12-21T10:15:00Z",
            },
          ],
          "head",
        ) || "",
        /requested changes/i,
      );
    }
  });
}

test("allChecksGreen and canMergeWhenBlocked require green checks and in-repo PRs", () => {
  const okRun = { name: "build-and-smoke", status: "completed", conclusion: "success" };
  const skippedRun = { name: "smoke-test-content", status: "completed", conclusion: "skipped" };
  const selfRun = {
    name: "select-batch",
    app: { slug: "github-actions" },
    status: "in_progress",
    conclusion: null,
  };
  const vercelAuth = {
    context: "Vercel",
    state: "failure",
    description: "Authorization required to deploy.",
    creator: { login: "vercel[bot]" },
  };

  assert.equal(allChecksGreen([], []), false);
  assert.equal(allChecksGreen([main, cozy], [okRun, skippedRun, selfRun]), true);
  // Prior cancelled/failed merge-train self-runs on the PR head do not block retries
  // (actual ejections are tracked via failureMarkerForSha).
  assert.equal(
    allChecksGreen([main, cozy], [okRun, { ...selfRun, status: "completed", conclusion: "cancelled" }]),
    true,
  );
  assert.equal(allChecksGreen([main, cozy, vercelAuth], [okRun]), true);
  // Latest status per context wins (older failed attempt superseded by newer success).
  assert.equal(
    allChecksGreen([main, { ...main, state: "failure" }, cozy], [okRun]),
    true,
  );
  assert.equal(
    allChecksGreen([{ ...main, state: "pending" }, cozy], [okRun]),
    false,
  );
  assert.equal(
    allChecksGreen([main, cozy], [okRun, { name: "roadmap-issue", status: "queued", conclusion: null }]),
    false,
  );
  assert.equal(
    canMergeWhenBlocked([main, cozy], [okRun], { isInRepo: true, reviewDecision: null }),
    true,
  );
  assert.equal(
    canMergeWhenBlocked([main, cozy], [okRun], { isInRepo: false, reviewDecision: "APPROVED" }),
    false,
  );
  assert.equal(
    canMergeWhenBlocked([main, cozy], [okRun], { isInRepo: true, reviewDecision: "REVIEW_REQUIRED" }),
    false,
  );
  assert.equal(
    canMergeWhenBlocked([main, cozy], [okRun], { isInRepo: true, reviewDecision: "CHANGES_REQUESTED" }),
    false,
  );
});
