import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DEPLOY_ENVIRONMENT,
  PARTYKIT_DEPLOY_PATHS,
  evaluateDeployNeeded,
  fetchLastSuccessfulDeploymentSha,
  isRelevantPartykitPath,
  recordPartykitDeployment,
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
    "src/core/avatars/CharacterPicker.tsx",
    "src/core/avatars/portraits.webp",
    "package.json.example",
    "pnpm-lock.yaml.bak",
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

for (const path of [
  "src/core/avatars/catalog.ts",
  "src/core/avatars/emotes.ts",
  "src/core/avatars/outfits.ts",
  "package.json",
  "pnpm-lock.yaml",
]) {
  test(`a change to ${path} alone triggers Worker deployment`, () => {
    const result = evaluateDeployNeeded({
      headSha: "def",
      lastDeployedSha: "abc",
      changedFiles: [path],
    });
    assert.equal(result.shouldDeploy, true);
    assert.deepEqual(result.matchedFiles, [path]);
  });
}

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

test("fetchLastSuccessfulDeploymentSha picks most recent successful deployment SHA", async () => {
  const requests = [];
  const sha = await fetchLastSuccessfulDeploymentSha({
    repository: "eambutu/living-xmas-cozy-cafe",
    token: "test-token",
    fetchImpl: async (url, init) => {
      requests.push({ url, auth: init.headers.Authorization });
      if (url.includes("/deployments?")) {
        return {
          ok: true,
          json: async () => [
            { id: 202, sha: "failed-sha" },
            { id: 201, sha: "deployed-sha" },
            { id: 200, sha: "older-sha" },
          ],
        };
      }
      if (url.endsWith("/deployments/202/statuses?per_page=1")) {
        return { ok: true, json: async () => [{ state: "failure" }] };
      }
      if (url.endsWith("/deployments/201/statuses?per_page=1")) {
        return { ok: true, json: async () => [{ state: "success" }] };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  assert.equal(sha, "deployed-sha");
  assert.equal(requests.length, 3);
  assert.match(
    requests[0].url,
    new RegExp(`/deployments\\?environment=${DEFAULT_DEPLOY_ENVIRONMENT}&per_page=10$`),
  );
  assert.equal(requests[0].auth, "Bearer test-token");
});

test("recordPartykitDeployment creates deployment and success status for exact SHA", async () => {
  const calls = [];
  const recorded = await recordPartykitDeployment({
    repository: "eambutu/living-xmas-cozy-cafe",
    token: "test-token",
    sha: "deadbeef",
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method, body: JSON.parse(init.body) });
      if (url.endsWith("/deployments")) {
        return { ok: true, json: async () => ({ id: 555, sha: "deadbeef" }) };
      }
      if (url.endsWith("/deployments/555/statuses")) {
        return { ok: true, json: async () => ({ state: "success" }) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  assert.deepEqual(recorded, { id: 555, sha: "deadbeef" });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].body.ref, "deadbeef");
  assert.equal(calls[0].body.environment, DEFAULT_DEPLOY_ENVIRONMENT);
  assert.equal(calls[0].body.auto_merge, false);
  assert.deepEqual(calls[0].body.required_contexts, []);
  assert.equal(calls[1].method, "POST");
  assert.equal(calls[1].body.state, "success");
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
  const mergeTrain = readFileSync(
    join(repoRoot, ".github", "workflows", "merge-train.yml"),
    "utf8",
  );
  const deployPartykit = readFileSync(
    join(repoRoot, ".github", "workflows", "deploy-partykit.yml"),
    "utf8",
  );

  // GitHub Actions rejects secrets.* directly inside if: expressions
  for (const [name, content] of [
    ["auto-merge.yml", autoMerge],
    ["merge-train.yml", mergeTrain],
    ["deploy-partykit.yml", deployPartykit],
  ]) {
    assert.equal(
      /^\s*if:.*\bsecrets\./m.test(content),
      false,
      `${name} must not reference secrets.* directly in an if: expression`,
    );
  }

  // auto-merge.yml: permissions, optional App token with GITHUB_TOKEN fallback, hands off to merge-train
  assert.match(autoMerge, /^\s*actions:\s*write\b/m);
  assert.match(autoMerge, /actions\/create-github-app-token@/);
  assert.match(autoMerge, /steps\.app-token\.outputs\.token\s*\|\|\s*github\.token/);
  assert.match(autoMerge, /createWorkflowDispatch\(/);
  assert.match(autoMerge, /workflow_id:\s*"merge-train\.yml"/);
  assert.match(autoMerge, /ref:\s*"main"/);

  // merge-train.yml: permissions, optional App token with GITHUB_TOKEN fallback, dispatches deploy-partykit after merge
  assert.match(mergeTrain, /^\s*actions:\s*write\b/m);
  assert.match(mergeTrain, /actions\/create-github-app-token@/);
  assert.match(mergeTrain, /steps\.app-token\.outputs\.token\s*\|\|\s*github\.token/);
  assert.match(mergeTrain, /createWorkflowDispatch\(/);
  assert.match(mergeTrain, /workflow_id:\s*"deploy-partykit\.yml"/);
  assert.match(mergeTrain, /ref:\s*"main"/);

  // deploy-partykit.yml: schedule trigger, concurrency queue, main-only guard, Cloudflare secrets, deployment tracking, path sync
  assert.doesNotMatch(deployPartykit, /cache:\s*pnpm|actions\/cache/);
  assert.match(deployPartykit, /^\s*deployments:\s*write\b/m);
  assert.match(deployPartykit, /schedule:\s*\n(?:\s*#.*\n)*\s*-\s*cron:\s*"\*\/10 \* \* \* \*"/);
  assert.match(deployPartykit, /group:\s*deploy-partykit/);
  assert.match(deployPartykit, /cancel-in-progress:\s*false/);
  assert.match(deployPartykit, /if:\s*github\.ref == 'refs\/heads\/main'/);
  assert.match(deployPartykit, /CLOUDFLARE_API_TOKEN:\s*\$\{\{\s*secrets\.CLOUDFLARE_API_TOKEN\s*\}\}/);
  assert.match(deployPartykit, /CLOUDFLARE_ACCOUNT_ID:\s*\$\{\{\s*secrets\.CLOUDFLARE_ACCOUNT_ID\s*\}\}/);
  assert.match(deployPartykit, /node scripts\/check-partykit-deploy-needed\.mjs\b/);
  assert.match(deployPartykit, /node scripts\/check-partykit-deploy-needed\.mjs --record-deploy/);

  for (const pathPattern of PARTYKIT_DEPLOY_PATHS) {
    assert.ok(
      deployPartykit.includes(`"${pathPattern}"`),
      `deploy-partykit.yml push.paths must include "${pathPattern}"`,
    );
  }
});
