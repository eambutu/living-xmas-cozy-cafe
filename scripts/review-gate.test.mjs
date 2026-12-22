import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { regressionBlocker, reviewBlocker } from "./review-gate.cjs";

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
  const requireFromRoot = createRequire(new URL("../package.json", import.meta.url));
  const [checkReply, run] = yaml.split("script: |\n").slice(1).map(script =>
    new AsyncFunction("github", "context", "core", "require", script.split(/\n(?= {0,11}\S)/)[0]));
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
    const removedLabels = [];
    const addedLabels = [];
    async function merges(statuses, runs = [ci, roadmap], changes = {}, files = [{ filename: "src/content/rooms/cafe/index.tsx" }]) {
      const merged = [];
      const github = {
        graphql: async (query) => {
          assert.doesNotMatch(query, /mutation/);
          if (context.payload.issue && !context.payload.comment) assert.doesNotMatch(query, /pullRequests\(/);
          return { repository: {
            pullRequests: { nodes: [{ ...pr, ...changes }], pageInfo: {} },
            pullRequest: { ...pr, ...changes },
          } };
        },
        paginate: async (method, params) => {
          if (method === "comments") {
            assert.equal(params.issue_number, pr.number);
            return changes.comments.all ?? changes.comments.nodes;
          }
          assert.equal(params.ref, "head");
          return method === "checks" ? runs : statuses;
        },
        rest: {
          pulls: { get: async () => ({ data }), merge: ({ sha }) => merged.push(sha) },
          checks: { listForRef: "checks" },
          repos: {
            listCommitStatusesForRef: "statuses",
            compareCommitsWithBasehead: async ({ basehead }) => {
              assert.equal(basehead, "base...head");
              return { data: { files } };
            },
          },
          issues: {
            createLabel() {}, addLabels: ({ labels }) => addedLabels.push(...labels), listComments: "comments",
            removeLabel: ({ name }) => removedLabels.push(name),
          },
          actions: { createWorkflowDispatch() {} },
        },
      };
      await run(github, context, { info() {}, setOutput() {} }, requireFromRoot);
      return merged;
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

      // Unresolved trusted regression alert blocks auto-merge until affected contributor or maintainer comments.
      const alertBody = '<!-- pr-regression-alert:v1 {"headSha":"head","affectedPrs":[365],"affectedIssues":[350],"affectedContributors":["ForisKuang"],"files":["src/core/volleyball.ts"],"summary":"May revert changes from #365"} -->\nPossible regression.';
      const alertComment = {
        author: { login: "github-actions[bot]", __typename: "Bot" },
        authorAssociation: "NONE",
        body: alertBody,
        createdAt: "2026-12-21T10:00:00Z",
        updatedAt: "2026-12-21T10:00:00Z",
      };
      assert.deepEqual(await merges([main, cozy], undefined, { comments: { nodes: [alertComment] } }), []);
      const reply = {
        author: { login: "foriskuang", __typename: "User" },
        body: "Safe to merge.",
        createdAt: "2026-12-21T10:10:00Z",
      };
      const held = {
        labels: { nodes: [{ name: "needs-regression-check" }, { name: "hold" }] },
      };
      for (const nodes of [
        [alertComment],
        [alertComment, { ...reply, body: "Please don’t merge yet" }],
        [alertComment, { ...reply, author: { login: "unrelated" } }],
        [reply],
      ]) {
        assert.deepEqual(await merges([], [], { ...held, comments: { nodes } }), []);
        assert.deepEqual(removedLabels, []);
      }
      assert.deepEqual(await merges([], [], { ...held, comments: { nodes: [alertComment, reply] } }), []);
      assert.deepEqual(removedLabels, ["needs-regression-check"]);
      context.payload.issue = { number: 7, pull_request: {} };
      const objection = { ...reply, body: "Do not merge.", createdAt: "2026-12-21T10:11:00Z" };
      const followUp = { ...reply, createdAt: "2026-12-21T10:12:00Z" };
      const reopened = [alertComment, reply, objection];
      const relevant = (nodes) => checkReply({
        rest: { pulls: { get: async () => ({ data }) }, issues: { listComments: "comments" } },
        paginate: async () => nodes,
      }, { ...context, payload: { ...context.payload, comment: { id: 42 } } }, {}, requireFromRoot);
      assert.equal(await relevant([{ ...reply, id: 42 }]), false);
      assert.equal(await relevant([alertComment, { ...reply, id: 42, author: { login: "random" } }]), false);
      assert.equal(await relevant([alertComment, { ...reply, id: 42 }, objection]), false);
      assert.equal(await relevant([alertComment, reply, { ...objection, id: 42 }]), true);
      assert.equal(await relevant([...reopened, { ...followUp, id: 42 }]), true);
      assert.deepEqual(await merges([main, cozy], undefined, { comments: { nodes: [reply] } }), []);
      assert.deepEqual(await merges([main, cozy], undefined, { comments: { nodes: reopened } }), []);
      assert.deepEqual(addedLabels, ["needs-regression-check"]);
      assert.deepEqual(await merges([main, cozy], undefined, { comments: { nodes: [...reopened, followUp] } }), ["head"]);
      context.payload.action = "created";
      context.payload.comment = { author_association: "OWNER", body: "/MeRgE" };
      assert.deepEqual(await merges([main, cozy], undefined, { comments: { nodes: [] } }), ["head"]);
      delete context.payload.action;
      delete context.payload.comment;
      delete context.payload.issue;
      // CI-triggered checks must see alerts older than the GraphQL comment window.
      const buried = {
        nodes: [...Array(99).fill({}), objection],
        pageInfo: { hasPreviousPage: true },
      };
      assert.match(yaml, /comments\(last: 100\)\s*\{\s*pageInfo \{ hasPreviousPage \}/);
      assert.deepEqual(await merges([main, cozy], undefined, {
        comments: { ...buried, all: [alertComment, reply, ...buried.nodes] },
      }), []);
      assert.deepEqual(await merges([main, cozy], undefined, {
        comments: { ...buried, all: [alertComment, reply, ...buried.nodes, followUp] },
      }), ["head"]);
      // Unrelated human commenter cannot clear the regression alert.
      assert.deepEqual(
        await merges([main, cozy], undefined, {
          comments: {
            nodes: [
              alertComment,
              {
                author: { login: "random-user", __typename: "User" },
                authorAssociation: "NONE",
                body: "LGTM!",
                createdAt: "2026-12-21T10:05:00Z",
                updatedAt: "2026-12-21T10:05:00Z",
              },
            ],
          },
        }),
        [],
      );
      // Affected contributor comment clears the regression alert and allows merge.
      assert.deepEqual(
        await merges([main, cozy], undefined, {
          comments: {
            nodes: [
              alertComment,
              {
                author: { login: "foriskuang", __typename: "User" },
                authorAssociation: "NONE",
                body: "Confirmed, this change looks safe to merge.",
                createdAt: "2026-12-21T10:10:00Z",
                updatedAt: "2026-12-21T10:10:00Z",
              },
            ],
          },
        }),
        ["head"],
      );
      // Maintainer (OWNER) comment also clears the regression alert.
      assert.deepEqual(
        await merges([main, cozy], undefined, {
          comments: {
            nodes: [
              alertComment,
              {
                author: { login: "example", __typename: "User" },
                authorAssociation: "OWNER",
                body: "Reviewed and intentional.",
                createdAt: "2026-12-21T10:12:00Z",
                updatedAt: "2026-12-21T10:12:00Z",
              },
            ],
          },
        }),
        ["head"],
      );
      // Forged alert from an untrusted user never blocks merge.
      assert.deepEqual(
        await merges([main, cozy], undefined, {
          comments: {
            nodes: [
              {
                author: { login: "untrusted-user", __typename: "User" },
                authorAssociation: "NONE",
                body: alertBody,
                createdAt: "2026-12-21T10:00:00Z",
                updatedAt: "2026-12-21T10:00:00Z",
              },
            ],
          },
        }),
        ["head"],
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
