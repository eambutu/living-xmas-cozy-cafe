import assert from "node:assert/strict";
import test from "node:test";
import train from "./merge-train.cjs";

const verified = {
  VERIFIED_PR: "3",
  VERIFIED_HEAD: "head",
  VERIFIED_BASE: "main",
  VERIFIED_MERGE: "snapshot",
};
async function run({
  env = verified,
  changes = {},
  main = "main",
  conclusion = "success",
  number = 3,
  fork = false,
} = {}) {
  const pr = {
    number: 3,
    state: "OPEN",
    baseRefName: "main",
    baseRef: { target: { oid: "main" } },
    headRefOid: "head",
    headRefName: "feature",
    headRepository: { nameWithOwner: "visitor/cafe" },
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: "APPROVED",
    changedFiles: 1,
    labels: { nodes: [{ name: "ready-to-merge" }] },
    potentialMergeCommit: {
      oid: "snapshot",
      parents: { nodes: [{ oid: "main" }, { oid: "head" }] },
    },
    ...changes,
  };
  const output = {};
  const github = {
    graphql: async () => ({
      repository: {
        pullRequests: { nodes: [pr], pageInfo: {} },
        pullRequest: pr,
      },
    }),
    paginate: async () => [{ filename: changes.filename ?? "package.json" }],
    rest: {
      git: { getRef: async () => ({ data: { object: { sha: main } } }) },
      actions: {
        listWorkflowRuns: async () => ({
          data: {
            workflow_runs: [{
              conclusion,
              pull_requests: fork ? [] : [{ number }],
              head_repository: { full_name: "visitor/cafe" },
              head_branch: "feature",
              display_title: `CI Guardrails · PR #${number}`,
            }],
          },
        }),
      },
      pulls: {
        merge: async (args) => {
          output.mergedHead = args.sha;
          return { data: { merged: true } };
        },
      },
    },
  };
  const core = {
    info() {},
    setOutput(k, v) {
      output[k] = v;
    },
    setFailed() {
      output.failed = true;
    },
  };
  await train({ github, context: { repo: {}, payload: { inputs: { pr_number: "3" } } }, core }, env);
  return output;
}

test("train plans the synthetic merge without merging and only lands a matching snapshot", async () => {
  assert.deepEqual(await run({ env: {} }), {
    number: 3,
    base: "main",
    head: "head",
    merge_sha: "snapshot",
  });
  assert.deepEqual(await run({ fork: true }), { mergedHead: "head", merged: "true" });
  assert.deepEqual(await run(), { mergedHead: "head", merged: "true" });
});
test("stale snapshots, CI failures and withdrawn approval or readiness prevent merge", async () => {
  for (const scenario of [
    { main: "moved" },
    { conclusion: "failure" },
    { number: 4 },
    { number: 4, fork: true },
    { changes: { headRefOid: "new" } },
    { changes: { baseRef: { target: { oid: "new" } } } },
    { env: { ...verified, VERIFIED_MERGE: "old" } },
    { changes: { reviewDecision: "CHANGES_REQUESTED" } },
    { changes: { labels: { nodes: [{ name: "content-pr" }] } } },
  ])
    assert.deepEqual(await run(scenario), { failed: true });
});

test("priority cannot restore withdrawn content queue labels", async () => {
  const changes = { filename: "src/content/rooms/basement/index.tsx", labels: { nodes: [] } };
  assert.equal((await run({ changes })).mergedHead, undefined);
});
