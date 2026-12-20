import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  PARTYKIT_DEPLOY_PATHS,
  evaluateDeployNeeded,
  fetchLastSuccessfulRunSha,
  isRelevantPartykitPath,
  selectLastSuccessfulRunSha,
} from "./check-partykit-deploy-needed.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scriptPath = join(repoRoot, "scripts", "check-partykit-deploy-needed.mjs");

test("isRelevantPartykitPath matches only PartyServer deploy paths", () => {
  const relevant = [
    "party/index.ts",
    "party/rooms/tavern.ts",
    "wrangler.toml",
    "src/content/rooms/beach-volleyball/index.tsx",
    "src/content/interactables/jukebox/index.tsx",
    "scripts/generate-content-registry.mjs",
    "./party/protocol.ts",
    "party\\windows\\path.ts",
  ];
  for (const p of relevant) {
    assert.equal(isRelevantPartykitPath(p), true, `expected relevant: ${p}`);
  }

  const irrelevant = [
    "",
    "README.md",
    "src/core/world.tsx",
    "src/sdk/index.ts",
    "party-notes/readme.md",
    "src/content-archive/room.tsx",
    "wrangler.toml.example",
    "scripts/verify.mjs",
    ".github/workflows/auto-merge.yml",
  ];
  for (const p of irrelevant) {
    assert.equal(isRelevantPartykitPath(p), false, `expected irrelevant: ${p}`);
  }
});

test("selectLastSuccessfulRunSha picks most recent completed success on main excluding current run", () => {
  const runs = [
    { id: 105, status: "in_progress", conclusion: null, head_branch: "main", head_sha: "sha105" },
    { id: 104, status: "completed", conclusion: "success", head_branch: "main", head_sha: "sha104" },
    { id: 103, status: "completed", conclusion: "failure", head_branch: "main", head_sha: "sha103" },
    { id: 102, status: "completed", conclusion: "success", head_branch: "feature", head_sha: "sha102" },
    { id: 101, status: "completed", conclusion: "success", head_branch: "main", head_sha: "sha101" },
  ];

  assert.equal(selectLastSuccessfulRunSha(runs, { currentRunId: 105 }), "sha104");
  assert.equal(selectLastSuccessfulRunSha(runs, { currentRunId: "104" }), "sha101");
  assert.equal(selectLastSuccessfulRunSha([], { currentRunId: 105 }), null);
});

test("evaluateDeployNeeded handles all deploy decision branches", () => {
  assert.equal(
    evaluateDeployNeeded({ headSha: "abc", lastDeployedSha: null }).shouldDeploy,
    true,
  );

  assert.equal(
    evaluateDeployNeeded({ headSha: "abc", lastDeployedSha: "abc" }).shouldDeploy,
    false,
  );

  assert.equal(
    evaluateDeployNeeded({
      headSha: "def",
      lastDeployedSha: "abc",
      commitReachable: false,
    }).shouldDeploy,
    true,
  );

  const noChange = evaluateDeployNeeded({
    headSha: "def",
    lastDeployedSha: "abc",
    changedFiles: ["README.md", "src/core/hud.tsx"],
  });
  assert.equal(noChange.shouldDeploy, false);
  assert.deepEqual(noChange.matchedFiles, []);

  const withChange = evaluateDeployNeeded({
    headSha: "def",
    lastDeployedSha: "abc",
    changedFiles: ["README.md", "src/content/rooms/cozy-loft/index.tsx", "party/server.ts"],
  });
  assert.equal(withChange.shouldDeploy, true);
  assert.deepEqual(withChange.matchedFiles, [
    "src/content/rooms/cozy-loft/index.tsx",
    "party/server.ts",
  ]);
});

test("fetchLastSuccessfulRunSha queries GitHub API and parses workflow_runs", async () => {
  let requestedUrl = "";
  let requestedAuth = "";
  const sha = await fetchLastSuccessfulRunSha({
    repository: "eambutu/living-xmas-cozy-cafe",
    token: "test-token",
    currentRunId: "999",
    fetchImpl: async (url, init) => {
      requestedUrl = url;
      requestedAuth = init.headers.Authorization;
      return {
        ok: true,
        json: async () => ({
          workflow_runs: [
            { id: 999, status: "completed", conclusion: "success", head_branch: "main", head_sha: "current" },
            { id: 998, status: "completed", conclusion: "success", head_branch: "main", head_sha: "prev-sha" },
          ],
        }),
      };
    },
  });

  assert.match(
    requestedUrl,
    /\/repos\/eambutu\/living-xmas-cozy-cafe\/actions\/workflows\/deploy-partykit\.yml\/runs\?branch=main&status=success&per_page=10$/,
  );
  assert.equal(requestedAuth, "Bearer test-token");
  assert.equal(sha, "prev-sha");
});

test("CLI dry-run checks git diff between commits in a real repository", () => {
  const tmpDir = mkdtempSync(join(tmpdir(), "partykit-deploy-check-"));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: tmpDir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    }).trim();

  const runCheck = (lastSha) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [scriptPath, "--cwd", tmpDir, "--last-sha", lastSha, "--dry-run", "--json"],
        { encoding: "utf8" },
      ),
    );

  try {
    git("init", "-b", "main");
    writeFileSync(join(tmpDir, "wrangler.toml"), "name = 'test'\n");
    git("add", ".");
    git("commit", "-m", "initial");
    const sha1 = git("rev-parse", "HEAD");

    // Same SHA -> no deploy
    assert.equal(runCheck(sha1).shouldDeploy, false);

    // Non-relevant change -> no deploy
    writeFileSync(join(tmpDir, "README.md"), "# docs\n");
    git("add", ".");
    git("commit", "-m", "docs only");
    const sha2 = git("rev-parse", "HEAD");
    assert.equal(runCheck(sha1).shouldDeploy, false);

    // New content room -> deploy
    mkdirSync(join(tmpDir, "src", "content", "rooms", "test-room"), { recursive: true });
    writeFileSync(
      join(tmpDir, "src", "content", "rooms", "test-room", "index.tsx"),
      "export default {};\n",
    );
    git("add", ".");
    git("commit", "-m", "add room");
    const res3 = runCheck(sha2);
    assert.equal(res3.shouldDeploy, true);
    assert.deepEqual(res3.matchedFiles, ["src/content/rooms/test-room/index.tsx"]);
    const sha3 = git("rev-parse", "HEAD");

    // Non-ASCII filename (which git diff quotes without -z) -> still detected
    writeFileSync(
      join(tmpDir, "src", "content", "rooms", "test-room", "café.txt"),
      "cozy\n",
    );
    git("add", ".");
    git("commit", "-m", "add non-ascii content file");
    const res4 = runCheck(sha3);
    assert.equal(res4.shouldDeploy, true);
    assert.deepEqual(res4.matchedFiles, ["src/content/rooms/test-room/café.txt"]);

    // Unreachable SHA -> deploy to be safe
    const resMissing = runCheck("0000000000000000000000000000000000000000");
    assert.equal(resMissing.shouldDeploy, true);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("workflow files keep deploy triggers, permissions, concurrency, and safety guards in sync", () => {
  const autoMerge = readFileSync(
    join(repoRoot, ".github", "workflows", "auto-merge.yml"),
    "utf8",
  );
  const deployPartykit = readFileSync(
    join(repoRoot, ".github", "workflows", "deploy-partykit.yml"),
    "utf8",
  );

  // GitHub Actions rejects secrets.* directly inside if: expressions
  for (const [name, content] of [
    ["auto-merge.yml", autoMerge],
    ["deploy-partykit.yml", deployPartykit],
  ]) {
    assert.equal(
      /^\s*if:.*\bsecrets\./m.test(content),
      false,
      `${name} must not reference secrets.* directly in an if: expression`,
    );
  }

  // auto-merge.yml: permissions, optional App token with GITHUB_TOKEN fallback, direct-merge dispatch
  assert.match(autoMerge, /^\s*actions:\s*write\b/m);
  assert.match(autoMerge, /actions\/create-github-app-token@/);
  assert.match(autoMerge, /steps\.app-token\.outputs\.token\s*\|\|\s*github\.token/);
  assert.match(autoMerge, /createWorkflowDispatch\(/);
  assert.match(autoMerge, /workflow_id:\s*"deploy-partykit\.yml"/);
  assert.match(autoMerge, /ref:\s*"main"/);

  // deploy-partykit.yml: schedule trigger, concurrency queue, main-only guard, Cloudflare secrets, path sync
  assert.match(deployPartykit, /schedule:\s*\n(?:\s*#.*\n)*\s*-\s*cron:\s*"\*\/10 \* \* \* \*"/);
  assert.match(deployPartykit, /group:\s*deploy-partykit/);
  assert.match(deployPartykit, /cancel-in-progress:\s*false/);
  assert.match(deployPartykit, /if:\s*github\.ref == 'refs\/heads\/main'/);
  assert.match(deployPartykit, /CLOUDFLARE_API_TOKEN:\s*\$\{\{\s*secrets\.CLOUDFLARE_API_TOKEN\s*\}\}/);
  assert.match(deployPartykit, /CLOUDFLARE_ACCOUNT_ID:\s*\$\{\{\s*secrets\.CLOUDFLARE_ACCOUNT_ID\s*\}\}/);
  assert.match(deployPartykit, /node scripts\/check-partykit-deploy-needed\.mjs/);

  for (const pathPattern of PARTYKIT_DEPLOY_PATHS) {
    assert.ok(
      deployPartykit.includes(`"${pathPattern}"`),
      `deploy-partykit.yml push.paths must include "${pathPattern}"`,
    );
  }
});
