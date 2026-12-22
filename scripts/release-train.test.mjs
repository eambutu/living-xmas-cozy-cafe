import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CI_WORKFLOW_ID,
  PARTYKIT_WORKFLOW_ID,
  planPostPromotionDispatches,
  planReleasePromotion,
  runReleaseTrain,
} from "./release-train.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("planReleasePromotion handles create, noop, fast-forward, and diverged states", () => {
  assert.throws(() => planReleasePromotion({ mainSha: "", productionSha: "abc" }));

  const created = planReleasePromotion({ mainSha: "sha-main", productionSha: null });
  assert.equal(created.action, "create");
  assert.equal(created.promoted, true);
  assert.equal(created.targetSha, "sha-main");

  const noop = planReleasePromotion({ mainSha: "sha-1", productionSha: "sha-1" });
  assert.equal(noop.action, "noop");
  assert.equal(noop.promoted, false);
  assert.equal(noop.targetSha, "sha-1");

  const ff = planReleasePromotion({
    mainSha: "sha-2",
    productionSha: "sha-1",
    productionIsAncestor: true,
  });
  assert.equal(ff.action, "fast-forward");
  assert.equal(ff.promoted, true);
  assert.equal(ff.targetSha, "sha-2");

  const diverged = planReleasePromotion({
    mainSha: "sha-2",
    productionSha: "sha-hotfix",
    productionIsAncestor: false,
  });
  assert.equal(diverged.action, "diverged");
  assert.equal(diverged.promoted, false);
  assert.equal(diverged.targetSha, "sha-hotfix");
});

test("planPostPromotionDispatches avoids duplicate deploys and skips no-op PartyServer runs", () => {
  const promoted = { action: "fast-forward", promoted: true, targetSha: "sha-2" };
  const noop = { action: "noop", promoted: false, targetSha: "sha-2" };
  const needsDeploy = { shouldDeploy: true, reason: "1 relevant path changed", matchedFiles: ["party/index.ts"] };
  const skipDeploy = { shouldDeploy: false, reason: "no relevant paths changed", matchedFiles: [] };

  // App token + promoted + docs-only -> push triggers CI; PartyServer skipped completely.
  assert.deepEqual(
    planPostPromotionDispatches({
      promotion: promoted,
      hasAppToken: true,
      partykitDecision: skipDeploy,
      promotionTouchesPartykit: false,
    }),
    {
      dispatchCi: false,
      dispatchPartykit: false,
      partykitForce: false,
      pushWillDeployPartykit: false,
      partykitReason: "no relevant paths changed",
    },
  );

  // App token + promoted + party/ changed -> push triggers both CI and PartyServer (no duplicate dispatches).
  assert.deepEqual(
    planPostPromotionDispatches({
      promotion: promoted,
      hasAppToken: true,
      partykitDecision: needsDeploy,
      promotionTouchesPartykit: true,
    }),
    {
      dispatchCi: false,
      dispatchPartykit: false,
      partykitForce: false,
      pushWillDeployPartykit: true,
      partykitReason: "push event on target branch will trigger PartyServer deploy",
    },
  );

  // App token + promoted + docs-only tranche, but earlier PartyServer deploy failed -> catch-up dispatch only.
  const appCatchUp = planPostPromotionDispatches({
    promotion: promoted,
    hasAppToken: true,
    partykitDecision: needsDeploy,
    promotionTouchesPartykit: false,
  });
  assert.equal(appCatchUp.dispatchCi, false);
  assert.equal(appCatchUp.dispatchPartykit, true);
  assert.equal(appCatchUp.partykitForce, false);

  // GITHUB_TOKEN + promoted + docs-only -> dispatch CI only; skip PartyServer.
  const tokenDocsOnly = planPostPromotionDispatches({
    promotion: promoted,
    hasAppToken: false,
    partykitDecision: skipDeploy,
    promotionTouchesPartykit: false,
  });
  assert.equal(tokenDocsOnly.dispatchCi, true);
  assert.equal(tokenDocsOnly.dispatchPartykit, false);

  // GITHUB_TOKEN + promoted + party/ changed -> dispatch both CI and PartyServer.
  const tokenPartyChange = planPostPromotionDispatches({
    promotion: promoted,
    hasAppToken: false,
    partykitDecision: needsDeploy,
    promotionTouchesPartykit: true,
  });
  assert.equal(tokenPartyChange.dispatchCi, true);
  assert.equal(tokenPartyChange.dispatchPartykit, true);
  assert.equal(tokenPartyChange.partykitForce, false);

  // No promotion + PartyServer already current -> total no-op.
  const fullNoop = planPostPromotionDispatches({
    promotion: noop,
    hasAppToken: false,
    partykitDecision: skipDeploy,
  });
  assert.equal(fullNoop.dispatchCi, false);
  assert.equal(fullNoop.dispatchPartykit, false);

  // No promotion + PartyServer behind -> catch-up dispatch without CI dispatch.
  const catchUp = planPostPromotionDispatches({
    promotion: noop,
    hasAppToken: true,
    partykitDecision: needsDeploy,
  });
  assert.equal(catchUp.dispatchCi, false);
  assert.equal(catchUp.dispatchPartykit, true);
  assert.equal(catchUp.partykitForce, false);

  // Forced PartyServer deploy when otherwise no-op -> dispatches with force=true.
  const forced = planPostPromotionDispatches({
    promotion: noop,
    hasAppToken: true,
    partykitDecision: skipDeploy,
    forcePartykitDeploy: true,
  });
  assert.equal(forced.dispatchCi, false);
  assert.equal(forced.dispatchPartykit, true);
  assert.equal(forced.partykitForce, true);
});

test("runReleaseTrain promotes fast-forward tranches, skips no-op PartyServer deploys, and blocks diverged production", async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), "release-train-test-"));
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

  function createMockFetch({ refs, deployments = [] }) {
    const writes = [];
    const fetchImpl = async (url, init = {}) => {
      const method = init.method || "GET";
      const body = init.body ? JSON.parse(init.body) : undefined;

      if (method === "GET" && url.includes("/git/ref/heads/")) {
        const branch = decodeURIComponent(url.split("/git/ref/heads/")[1]);
        if (!refs[branch]) {
          return { ok: false, status: 404, statusText: "Not Found", text: async () => "Not Found" };
        }
        return { ok: true, status: 200, json: async () => ({ object: { sha: refs[branch] } }) };
      }

      if (method === "GET" && url.includes("/deployments?")) {
        return { ok: true, status: 200, json: async () => deployments };
      }

      if (method === "GET" && /\/deployments\/\d+\/statuses\?/.test(url)) {
        const id = Number(url.match(/\/deployments\/(\d+)\/statuses/)[1]);
        const dep = deployments.find((d) => d.id === id);
        return {
          ok: true,
          status: 200,
          json: async () => (dep ? [{ state: dep.state }] : []),
        };
      }

      if (method === "POST" && url.endsWith("/git/refs")) {
        writes.push({ method, url, body });
        const branch = body.ref.replace("refs/heads/", "");
        refs[branch] = body.sha;
        return { ok: true, status: 201, json: async () => ({ ref: body.ref, object: { sha: body.sha } }) };
      }

      if (method === "PATCH" && url.includes("/git/refs/heads/")) {
        writes.push({ method, url, body });
        const branch = decodeURIComponent(url.split("/git/refs/heads/")[1]);
        refs[branch] = body.sha;
        return { ok: true, status: 200, json: async () => ({ object: { sha: body.sha } }) };
      }

      if (method === "POST" && url.includes("/actions/workflows/") && url.endsWith("/dispatches")) {
        writes.push({ method, url, body });
        return { ok: true, status: 204 };
      }

      throw new Error(`Unexpected GitHub API call: ${method} ${url}`);
    };
    return { fetchImpl, writes };
  }

  try {
    git("init", "-b", "main");
    mkdirSync(join(tmpDir, "party"), { recursive: true });
    writeFileSync(join(tmpDir, "party", "index.ts"), "export const v = 1;\n");
    writeFileSync(join(tmpDir, "README.md"), "# tavern\n");
    git("add", ".");
    git("commit", "-m", "initial");
    const sha1 = git("rev-parse", "HEAD");

    // 1. Missing production branch -> creates production at main SHA and dispatches CI + PartyServer (GITHUB_TOKEN).
    {
      const refs = { main: sha1 };
      const { fetchImpl, writes } = createMockFetch({ refs, deployments: [] });
      const res = await runReleaseTrain({
        repository: "eambutu/living-xmas-cozy-cafe",
        token: "test-token",
        hasAppToken: false,
        cwd: tmpDir,
        fetchImpl,
      });
      assert.equal(res.action, "create");
      assert.equal(res.promoted, true);
      assert.equal(refs.production, sha1);
      assert.equal(writes.length, 3);
      assert.equal(writes[0].method, "POST");
      assert.equal(writes[0].body.ref, "refs/heads/production");
      assert.match(writes[1].url, new RegExp(`/workflows/${CI_WORKFLOW_ID}/dispatches$`));
      assert.equal(writes[1].body.ref, "production");
      assert.match(writes[2].url, new RegExp(`/workflows/${PARTYKIT_WORKFLOW_ID}/dispatches$`));
      assert.equal(writes[2].body.ref, "production");
    }

    // 2. Docs-only commit on main -> fast-forwards production (force: false), dispatches CI, skips PartyServer.
    writeFileSync(join(tmpDir, "README.md"), "# tavern docs update\n");
    git("add", ".");
    git("commit", "-m", "docs only");
    const sha2 = git("rev-parse", "HEAD");
    {
      const refs = { main: sha2, production: sha1 };
      const { fetchImpl, writes } = createMockFetch({
        refs,
        deployments: [{ id: 1, sha: sha1, state: "success" }],
      });
      const res = await runReleaseTrain({
        repository: "eambutu/living-xmas-cozy-cafe",
        token: "test-token",
        hasAppToken: false,
        cwd: tmpDir,
        fetchImpl,
      });
      assert.equal(res.action, "fast-forward");
      assert.equal(res.promoted, true);
      assert.equal(res.partykitShouldDeploy, false);
      assert.equal(res.dispatchPartykit, false);
      assert.equal(res.dispatchCi, true);
      assert.equal(refs.production, sha2);
      assert.equal(writes.length, 2);
      assert.equal(writes[0].method, "PATCH");
      assert.deepEqual(writes[0].body, { sha: sha2, force: false });
      assert.match(writes[1].url, new RegExp(`/workflows/${CI_WORKFLOW_ID}/dispatches$`));
    }

    // 3. Same SHA on main and production with PartyServer up to date -> zero write API calls.
    {
      const refs = { main: sha2, production: sha2 };
      const { fetchImpl, writes } = createMockFetch({
        refs,
        deployments: [{ id: 1, sha: sha1, state: "success" }],
      });
      const res = await runReleaseTrain({
        repository: "eambutu/living-xmas-cozy-cafe",
        token: "test-token",
        hasAppToken: false,
        cwd: tmpDir,
        fetchImpl,
      });
      assert.equal(res.action, "noop");
      assert.equal(res.promoted, false);
      assert.equal(res.dispatchCi, false);
      assert.equal(res.dispatchPartykit, false);
      assert.equal(writes.length, 0);
    }

    // 4. PartyServer change on main + App token -> fast-forwards production, lets push trigger CI + PartyServer once.
    writeFileSync(join(tmpDir, "party", "index.ts"), "export const v = 2;\n");
    git("add", ".");
    git("commit", "-m", "party update");
    const sha3 = git("rev-parse", "HEAD");
    {
      const refs = { main: sha3, production: sha2 };
      const { fetchImpl, writes } = createMockFetch({
        refs,
        deployments: [{ id: 1, sha: sha1, state: "success" }],
      });
      const res = await runReleaseTrain({
        repository: "eambutu/living-xmas-cozy-cafe",
        token: "app-token",
        hasAppToken: true,
        cwd: tmpDir,
        fetchImpl,
      });
      assert.equal(res.action, "fast-forward");
      assert.equal(res.promoted, true);
      assert.equal(res.partykitShouldDeploy, true);
      assert.equal(res.pushWillDeployPartykit, true);
      assert.equal(res.dispatchCi, false);
      assert.equal(res.dispatchPartykit, false);
      assert.equal(writes.length, 1);
      assert.equal(writes[0].method, "PATCH");
      assert.deepEqual(writes[0].body, { sha: sha3, force: false });
    }

    // 5. Dry-run performs zero write API calls even when promotion and deploy are needed.
    {
      const refs = { main: sha3, production: sha2 };
      const { fetchImpl, writes } = createMockFetch({
        refs,
        deployments: [{ id: 1, sha: sha1, state: "success" }],
      });
      const outFile = join(tmpDir, "github-output.txt");
      const res = await runReleaseTrain({
        repository: "eambutu/living-xmas-cozy-cafe",
        token: "test-token",
        hasAppToken: false,
        dryRun: true,
        cwd: tmpDir,
        githubOutput: outFile,
        fetchImpl,
      });
      assert.equal(res.promoted, true);
      assert.equal(res.dispatchPartykit, true);
      assert.equal(writes.length, 0);
      assert.equal(refs.production, sha2);
      const outputText = readFileSync(outFile, "utf8");
      assert.match(outputText, /^promoted=true$/m);
      assert.match(outputText, new RegExp(`^target_sha=${sha3}$`, "m"));
      assert.match(outputText, /^dispatch_partykit=true$/m);
    }

    // 6. Diverged production branch -> throws and performs zero write API calls.
    git("checkout", "-b", "hotfix", sha1);
    writeFileSync(join(tmpDir, "README.md"), "# hotfix on production\n");
    git("add", ".");
    git("commit", "-m", "production hotfix");
    const hotfixSha = git("rev-parse", "HEAD");
    git("checkout", "main");
    {
      const refs = { main: sha3, production: hotfixSha };
      const { fetchImpl, writes } = createMockFetch({
        refs,
        deployments: [{ id: 1, sha: sha1, state: "success" }],
      });
      await assert.rejects(
        () =>
          runReleaseTrain({
            repository: "eambutu/living-xmas-cozy-cafe",
            token: "test-token",
            hasAppToken: false,
            cwd: tmpDir,
            fetchImpl,
          }),
        /diverged/i,
      );
      assert.equal(writes.length, 0);
      assert.equal(refs.production, hotfixSha);
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("release-train, ci-guardrails, merge-train, and deploy-partykit workflows enforce synchronized production release contract", () => {
  const releaseTrain = readFileSync(
    join(repoRoot, ".github", "workflows", "release-train.yml"),
    "utf8",
  );
  const deployPartykit = readFileSync(
    join(repoRoot, ".github", "workflows", "deploy-partykit.yml"),
    "utf8",
  );
  const ciGuardrails = readFileSync(
    join(repoRoot, ".github", "workflows", "ci-guardrails.yml"),
    "utf8",
  );
  const mergeTrain = readFileSync(
    join(repoRoot, ".github", "workflows", "merge-train.yml"),
    "utf8",
  );

  // Never reference secrets.* directly inside if: expressions.
  for (const [name, content] of [
    ["release-train.yml", releaseTrain],
    ["deploy-partykit.yml", deployPartykit],
    ["ci-guardrails.yml", ciGuardrails],
    ["merge-train.yml", mergeTrain],
  ]) {
    assert.equal(
      /^\s*if:.*\bsecrets\./m.test(content),
      false,
      `${name} must not reference secrets.* directly in an if: expression`,
    );
  }

  // release-train.yml contract
  assert.match(releaseTrain, /schedule:\s*\n(?:\s*#.*\n)*\s*-\s*cron:\s*"\*\/15 \* \* \* \*"/);
  assert.match(releaseTrain, /workflow_dispatch:/);
  assert.match(releaseTrain, /group:\s*release-train/);
  assert.match(releaseTrain, /cancel-in-progress:\s*false/);
  assert.match(releaseTrain, /^\s*actions:\s*write\b/m);
  assert.match(releaseTrain, /^\s*contents:\s*write\b/m);
  assert.match(releaseTrain, /^\s*deployments:\s*read\b/m);
  assert.match(releaseTrain, /if:\s*github\.ref == 'refs\/heads\/main'/);
  assert.match(releaseTrain, /actions\/create-github-app-token@/);
  assert.match(releaseTrain, /steps\.app-token\.outputs\.token\s*\|\|\s*github\.token/);
  assert.match(releaseTrain, /node scripts\/release-train\.mjs/);

  // deploy-partykit.yml deploys only from production and skips no-op deploys
  assert.match(deployPartykit, /branches:\s*\[production\]/);
  assert.doesNotMatch(deployPartykit, /^\s*schedule:/m);
  assert.match(deployPartykit, /if:\s*github\.ref == 'refs\/heads\/production'/);
  assert.match(deployPartykit, /ref:\s*production/);
  assert.match(deployPartykit, /inputs\.force == true/);

  // ci-guardrails.yml runs push CI on production tranches instead of every main merge
  assert.match(ciGuardrails, /push:\s*\n\s*branches:\s*\[production\]/);
  assert.doesNotMatch(ciGuardrails, /push:\s*\n\s*branches:\s*\[main\]/);

  // merge-train.yml keeps merging to main continuously without per-merge CI/PartyServer dispatches
  assert.doesNotMatch(mergeTrain, /"ci-guardrails\.yml"/);
  assert.doesNotMatch(mergeTrain, /"deploy-partykit\.yml"/);
  assert.match(mergeTrain, /"build-ci-image\.yml"/);
});
