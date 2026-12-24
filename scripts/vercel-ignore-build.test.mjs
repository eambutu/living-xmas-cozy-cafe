import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEPLOY_BRANCHES,
  evaluateVercelBuildNeeded,
  isRelevantVercelBuildPath,
} from "./vercel-ignore-build.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scriptPath = join(repoRoot, "scripts", "vercel-ignore-build.mjs");

test("vercel.json configures build:ci and scripts/vercel-ignore-build.mjs", () => {
  const vercelConfig = JSON.parse(readFileSync(join(repoRoot, "vercel.json"), "utf8"));
  assert.equal(vercelConfig.buildCommand, "pnpm run build:ci");
  assert.equal(vercelConfig.ignoreCommand, "node scripts/vercel-ignore-build.mjs");
});

test("isRelevantVercelBuildPath matches web-build paths and ignores non-web paths", () => {
  const relevant = [
    "src/app/page.tsx",
    "src/core/WorldCanvas.tsx",
    "src/content/rooms/tavern/index.tsx",
    "public/ambient/fireplace.mp3",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "next.config.ts",
    "next.config.mjs",
    "next.config.js",
    "tsconfig.json",
    "postcss.config.mjs",
    "tailwind.config.ts",
    "vercel.json",
    "scripts/generate-content-registry.mjs",
    "scripts/validate-content.mjs",
    "scripts/check-mobile-parity.mjs",
    "party/protocol.ts",
    "party/protocol/chat.ts",
    "party/arcade-layout.ts",
    "party/stickers.ts",
    "party/volleyball.ts",
    "./src/sdk/index.ts",
    "src\\core\\floor.ts",
  ];
  for (const p of relevant) {
    assert.equal(isRelevantVercelBuildPath(p), true, `expected relevant: ${p}`);
  }

  const irrelevant = [
    "",
    "README.md",
    "AGENTS.md",
    "docs/architecture/scoping-refactor.md",
    ".github/workflows/ci-guardrails.yml",
    ".github/workflows/release-train.yml",
    "tests/smoke.spec.ts",
    "party/room.ts",
    "party/world-server.ts",
    "party/handlers/presence.ts",
    "party/storage.ts",
    "supabase/schema.sql",
    "scripts/verify.mjs",
    "scripts/vercel-ignore-build.mjs",
    "scripts/vercel-ignore-build.test.mjs",
    "wrangler.toml",
    "Dockerfile.ci",
    "next.config.",
    "docs/next.config.ts",
    "next.config.ts/nested",
    "src-backup/index.ts",
    "public-archive/logo.png",
    "package.json.example",
  ];
  for (const p of irrelevant) {
    assert.equal(isRelevantVercelBuildPath(p), false, `expected irrelevant: ${p}`);
  }
});

test("evaluateVercelBuildNeeded handles branch, environment, SHA, and file cases", () => {
  assert.ok(DEPLOY_BRANCHES.has("main"));
  assert.ok(DEPLOY_BRANCHES.has("production"));

  // Non-deploy branches always skip
  for (const ref of ["devin/123-feature", "feature/cozy", "", undefined]) {
    const res = evaluateVercelBuildNeeded({
      commitRef: ref,
      commitSha: "def",
      previousSha: "abc",
      changedFiles: ["src/app/page.tsx"],
    });
    assert.equal(res.shouldBuild, false, `expected skip for ref=${String(ref)}`);
  }

  // Preview environment skips even on main or production
  for (const ref of ["main", "production"]) {
    const res = evaluateVercelBuildNeeded({
      vercelEnv: "preview",
      commitRef: ref,
      commitSha: "def",
      previousSha: "abc",
      changedFiles: ["src/app/page.tsx"],
    });
    assert.equal(res.shouldBuild, false, `expected preview skip on ${ref}`);
  }

  // Both main and production build on web changes when VERCEL_ENV is production or unset
  for (const vercelEnv of ["production", undefined]) {
    for (const ref of ["main", "production"]) {
      const res = evaluateVercelBuildNeeded({
        vercelEnv,
        commitRef: ref,
        commitSha: "def",
        previousSha: "abc",
        changedFiles: ["README.md", "src/app/page.tsx"],
      });
      assert.equal(res.shouldBuild, true);
      assert.deepEqual(res.matchedFiles, ["src/app/page.tsx"]);
    }
  }

  // Non-web changes skip on main and production
  for (const ref of ["main", "production"]) {
    const res = evaluateVercelBuildNeeded({
      vercelEnv: "production",
      commitRef: ref,
      commitSha: "def",
      previousSha: "abc",
      changedFiles: [
        "docs/notes.md",
        "README.md",
        ".github/workflows/merge-train.yml",
        "tests/smoke.spec.ts",
        "party/room.ts",
        "supabase/migrations/001.sql",
      ],
    });
    assert.equal(res.shouldBuild, false);
    assert.deepEqual(res.matchedFiles, []);
  }

  // Missing or unreachable previous SHA fails open to build
  assert.equal(
    evaluateVercelBuildNeeded({
      commitRef: "main",
      commitSha: "def",
      previousSha: "",
    }).shouldBuild,
    true,
  );
  assert.equal(
    evaluateVercelBuildNeeded({
      commitRef: "production",
      commitSha: "def",
      previousSha: "abc",
      commitReachable: false,
    }).shouldBuild,
    true,
  );

  // Production deploys with omitted branch metadata proceed to diff / fail-open checks
  const prodNoRefWeb = evaluateVercelBuildNeeded({
    vercelEnv: "production",
    commitRef: "",
    commitSha: "def",
    previousSha: "abc",
    changedFiles: ["src/app/page.tsx"],
  });
  assert.equal(prodNoRefWeb.shouldBuild, true);
  assert.deepEqual(prodNoRefWeb.matchedFiles, ["src/app/page.tsx"]);

  const prodNoRefMissingSha = evaluateVercelBuildNeeded({
    vercelEnv: "production",
    commitRef: undefined,
    commitSha: "def",
    previousSha: "",
  });
  assert.equal(prodNoRefMissingSha.shouldBuild, true);

  // Manual redeploy of the same SHA fails open to build
  assert.equal(
    evaluateVercelBuildNeeded({
      vercelEnv: "production",
      commitRef: "production",
      commitSha: "abc",
      previousSha: "abc",
    }).shouldBuild,
    true,
  );
});

test("CLI exit codes follow Vercel ignoreCommand contract in a real git repository", () => {
  const tmpDir = mkdtempSync(join(tmpdir(), "vercel-ignore-build-"));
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

  const runIgnore = (envOverrides) => {
    const env = { ...process.env };
    delete env.VERCEL_ENV;
    delete env.VERCEL_GIT_COMMIT_REF;
    delete env.VERCEL_GIT_COMMIT_SHA;
    delete env.VERCEL_GIT_PREVIOUS_SHA;
    Object.assign(env, envOverrides);
    const res = spawnSync(process.execPath, [scriptPath, "--cwd", tmpDir, "--json"], {
      encoding: "utf8",
      env,
    });
    return {
      status: res.status,
      json: JSON.parse(res.stdout.trim()),
    };
  };

  try {
    git("init", "-b", "main");
    mkdirSync(join(tmpDir, "src", "app"), { recursive: true });
    writeFileSync(join(tmpDir, "src", "app", "page.tsx"), "export default function Page() {}\n");
    git("add", ".");
    git("commit", "-m", "initial");
    const sha1 = git("rev-parse", "HEAD");

    // Non-web changes on main -> exit 0 (skip)
    mkdirSync(join(tmpDir, "docs"), { recursive: true });
    mkdirSync(join(tmpDir, ".github", "workflows"), { recursive: true });
    mkdirSync(join(tmpDir, "tests"), { recursive: true });
    mkdirSync(join(tmpDir, "party", "handlers"), { recursive: true });
    writeFileSync(join(tmpDir, "README.md"), "# tavern\n");
    writeFileSync(join(tmpDir, "docs", "guide.md"), "guide\n");
    writeFileSync(join(tmpDir, ".github", "workflows", "ci.yml"), "name: ci\n");
    writeFileSync(join(tmpDir, "tests", "smoke.spec.ts"), "// test\n");
    writeFileSync(join(tmpDir, "party", "room.ts"), "// server\n");
    writeFileSync(join(tmpDir, "party", "handlers", "presence.ts"), "// handler\n");
    git("add", ".");
    git("commit", "-m", "non-web updates");
    const sha2 = git("rev-parse", "HEAD");

    const nonWebMain = runIgnore({
      VERCEL_ENV: "production",
      VERCEL_GIT_COMMIT_REF: "main",
      VERCEL_GIT_PREVIOUS_SHA: sha1,
      VERCEL_GIT_COMMIT_SHA: sha2,
    });
    assert.equal(nonWebMain.status, 0);
    assert.equal(nonWebMain.json.shouldBuild, false);

    // Non-web changes on production -> exit 0 (skip)
    const nonWebProd = runIgnore({
      VERCEL_ENV: "production",
      VERCEL_GIT_COMMIT_REF: "production",
      VERCEL_GIT_PREVIOUS_SHA: sha1,
      VERCEL_GIT_COMMIT_SHA: sha2,
    });
    assert.equal(nonWebProd.status, 0);
    assert.equal(nonWebProd.json.shouldBuild, false);

    // Web changes on main and production -> exit 1 (build)
    for (const [label, setup] of [
      ["src/", () => writeFileSync(join(tmpDir, "src", "app", "page.tsx"), "export default () => 1;\n")],
      [
        "public/",
        () => {
          mkdirSync(join(tmpDir, "public"), { recursive: true });
          writeFileSync(join(tmpDir, "public", "icon.svg"), "<svg/>\n");
        },
      ],
      ["package.json", () => writeFileSync(join(tmpDir, "package.json"), "{\"name\":\"x\"}\n")],
      ["next.config.ts", () => writeFileSync(join(tmpDir, "next.config.ts"), "export default {};\n")],
      ["vercel.json", () => writeFileSync(join(tmpDir, "vercel.json"), "{}\n")],
      ["party/protocol.ts", () => writeFileSync(join(tmpDir, "party", "protocol.ts"), "export const V = 1;\n")],
    ]) {
      const prevSha = git("rev-parse", "HEAD");
      setup();
      git("add", ".");
      git("commit", "-m", `touch ${label}`);
      const currSha = git("rev-parse", "HEAD");

      const mainRes = runIgnore({
        VERCEL_GIT_COMMIT_REF: "main",
        VERCEL_GIT_PREVIOUS_SHA: prevSha,
        VERCEL_GIT_COMMIT_SHA: currSha,
      });
      assert.equal(mainRes.status, 1, `expected build on main for ${label}`);
      assert.equal(mainRes.json.shouldBuild, true);

      const prodRes = runIgnore({
        VERCEL_ENV: "production",
        VERCEL_GIT_COMMIT_REF: "production",
        VERCEL_GIT_PREVIOUS_SHA: prevSha,
        VERCEL_GIT_COMMIT_SHA: currSha,
      });
      assert.equal(prodRes.status, 1, `expected build on production for ${label}`);
      assert.equal(prodRes.json.shouldBuild, true);

      // PR / preview branch with the exact same web change -> exit 0 (skip)
      const prRes = runIgnore({
        VERCEL_ENV: "preview",
        VERCEL_GIT_COMMIT_REF: "devin/123-feature",
        VERCEL_GIT_PREVIOUS_SHA: prevSha,
        VERCEL_GIT_COMMIT_SHA: currSha,
      });
      assert.equal(prRes.status, 0, `expected skip on PR branch for ${label}`);
      assert.equal(prRes.json.shouldBuild, false);

      // Preview build on main after Vercel Production Branch switches to production -> exit 0 (skip)
      const mainPreviewRes = runIgnore({
        VERCEL_ENV: "preview",
        VERCEL_GIT_COMMIT_REF: "main",
        VERCEL_GIT_PREVIOUS_SHA: prevSha,
        VERCEL_GIT_COMMIT_SHA: currSha,
      });
      assert.equal(mainPreviewRes.status, 0, `expected skip on main preview for ${label}`);
    }

    // Moving a file out of src/ into docs/ still triggers a build (--no-renames)
    const beforeMoveSha = git("rev-parse", "HEAD");
    writeFileSync(join(tmpDir, "docs", "moved-page.tsx"), "export default () => 1;\n");
    unlinkSync(join(tmpDir, "src", "app", "page.tsx"));
    git("add", ".");
    git("commit", "-m", "move file out of src");
    const afterMoveSha = git("rev-parse", "HEAD");
    const moveRes = runIgnore({
      VERCEL_ENV: "production",
      VERCEL_GIT_COMMIT_REF: "main",
      VERCEL_GIT_PREVIOUS_SHA: beforeMoveSha,
      VERCEL_GIT_COMMIT_SHA: afterMoveSha,
    });
    assert.equal(moveRes.status, 1);
    assert.deepEqual(moveRes.json.matchedFiles, ["src/app/page.tsx"]);

    // Non-ASCII filename in src/ -> exit 1 (build)
    const beforeUnicodeSha = git("rev-parse", "HEAD");
    writeFileSync(join(tmpDir, "src", "app", "café.tsx"), "export const x = 1;\n");
    git("add", ".");
    git("commit", "-m", "add non-ascii src file");
    const afterUnicodeSha = git("rev-parse", "HEAD");
    const unicodeRes = runIgnore({
      VERCEL_GIT_COMMIT_REF: "main",
      VERCEL_GIT_PREVIOUS_SHA: beforeUnicodeSha,
      VERCEL_GIT_COMMIT_SHA: afterUnicodeSha,
    });
    assert.equal(unicodeRes.status, 1);
    assert.deepEqual(unicodeRes.json.matchedFiles, ["src/app/café.tsx"]);

    // Missing branch metadata on production deploy -> exit 1 (do not skip)
    const prodNoRef = runIgnore({
      VERCEL_ENV: "production",
      VERCEL_GIT_PREVIOUS_SHA: beforeUnicodeSha,
      VERCEL_GIT_COMMIT_SHA: afterUnicodeSha,
    });
    assert.equal(prodNoRef.status, 1);
    assert.equal(prodNoRef.json.shouldBuild, true);

    // Missing previous SHA -> exit 1 (fail-open build)
    const missingPrev = runIgnore({
      VERCEL_ENV: "production",
      VERCEL_GIT_COMMIT_REF: "main",
      VERCEL_GIT_COMMIT_SHA: afterUnicodeSha,
    });
    assert.equal(missingPrev.status, 1);
    assert.equal(missingPrev.json.shouldBuild, true);

    // Unreachable previous SHA -> exit 1 (fail-open build)
    const unreachablePrev = runIgnore({
      VERCEL_ENV: "production",
      VERCEL_GIT_COMMIT_REF: "production",
      VERCEL_GIT_PREVIOUS_SHA: "0000000000000000000000000000000000000000",
      VERCEL_GIT_COMMIT_SHA: afterUnicodeSha,
    });
    assert.equal(unreachablePrev.status, 1);
    assert.equal(unreachablePrev.json.shouldBuild, true);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
