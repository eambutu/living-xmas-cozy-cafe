import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { discoverSpecFiles } from "./run-smoke-shard.mjs";
import {
  computeShardCount,
  formatSelectionSummary,
  selectSmokeSpecs,
} from "./select-smoke-specs.mjs";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const testsDir = path.join(repoRoot, "tests");
const scriptPath = path.join(repoRoot, "scripts", "select-smoke-specs.mjs");
const realSpecMap = JSON.parse(
  fs.readFileSync(path.join(testsDir, "spec-map.json")),
);
const realAllSpecs = discoverSpecFiles(testsDir);

test("tests/spec-map.json references only existing specs in tests/", () => {
  const known = new Set(realAllSpecs);
  for (const spec of realSpecMap.coreSpecs) {
    assert.ok(known.has(spec), `core spec missing: ${spec}`);
  }
  for (const [pattern, specs] of Object.entries(realSpecMap.pathMappings)) {
    assert.ok(pattern && specs.length > 0);
    for (const spec of specs) {
      assert.ok(known.has(spec), `mapped spec missing for ${pattern}: ${spec}`);
    }
  }
});

test("changed test spec runs that spec plus core specs in 1 shard", () => {
  const result = selectSmokeSpecs({
    changedFiles: ["tests/stickers.spec.ts"],
  });

  assert.equal(result.mode, "selective");
  assert.equal(result.shardCount, 1);
  assert.deepEqual(result.shardMatrix, [1]);
  assert.ok(result.specs.includes("stickers.spec.ts"));
  for (const core of realSpecMap.coreSpecs) {
    assert.ok(result.specs.includes(core), `missing core spec ${core}`);
  }
});

test("mapped source paths select only mapped specs + core specs", () => {
  const feed = selectSmokeSpecs({ changedFiles: ["src/app/api/github/feed/route.ts"] });
  assert.ok(feed.specs.includes("intake.spec.ts"));
  const floor = selectSmokeSpecs({ changedFiles: ["src/core/floor.ts"] });
  assert.ok(floor.specs.includes("basement.spec.ts"));

  const stickers = selectSmokeSpecs({
    changedFiles: ["party/stickers.ts"],
  });
  assert.equal(stickers.mode, "selective");
  assert.deepEqual(stickers.specs, [
    "floor.spec.ts",
    "smoke.spec.ts",
    "stickers.spec.ts",
    "trot.spec.ts",
  ]);
  assert.equal(stickers.shardCount, 1);

  const avatars = selectSmokeSpecs({
    changedFiles: ["src/core/avatars/outfits.ts"],
  });
  assert.equal(avatars.mode, "selective");
  assert.ok(avatars.specs.includes("avatars.spec.ts"));
  assert.ok(avatars.specs.includes("activities.spec.ts"));
  assert.ok(avatars.specs.includes("outfits.spec.ts"));
  assert.ok(avatars.specs.includes("emotes.spec.ts"));
  assert.ok(avatars.specs.includes("trot.spec.ts"));
  assert.ok(avatars.shardCount >= 1 && avatars.shardCount <= 3);

  const sound = selectSmokeSpecs({
    changedFiles: ["src/core/soundEffects.ts"],
  });
  assert.equal(sound.mode, "selective");
  assert.ok(sound.specs.includes("chimes.spec.ts"));
  assert.ok(sound.specs.includes("soundscape.spec.ts"));

  const gameInput = selectSmokeSpecs({
    changedFiles: ["src/sdk/gameInput.ts", "src/sdk/TouchPad.tsx"],
  });
  assert.equal(gameInput.mode, "selective");
  assert.ok(gameInput.specs.includes("game-input.spec.ts"));
  assert.ok(gameInput.specs.includes("mobile-controls.spec.ts"));
});

test("content room/interactable changes select content-slugs plus specs mentioning the slug", () => {
  const basement = selectSmokeSpecs({
    changedFiles: ["src/content/rooms/basement/index.tsx"],
  });
  assert.equal(basement.mode, "selective");
  assert.ok(basement.specs.includes("content-slugs.spec.ts"));
  assert.ok(basement.specs.includes("basement.spec.ts"));
  assert.ok(basement.specs.includes("smoke.spec.ts"));

  for (const file of ["src/sdk/model.tsx", "tests/content-slugs.spec.ts"]) {
    const mixed = selectSmokeSpecs({
      changedFiles: [file, "src/content/rooms/basement/index.tsx"],
    });
    assert.deepEqual(mixed.targets, []);
  }

  const newRoom = selectSmokeSpecs({
    changedFiles: ["src/content/rooms/brand-new-tea-house/index.tsx"],
  });
  assert.equal(newRoom.mode, "selective");
  assert.deepEqual(newRoom.specs, [
    "content-slugs.spec.ts",
    "floor.spec.ts",
    "smoke.spec.ts",
    "trot.spec.ts",
  ]);
  assert.equal(newRoom.shardCount, 1);
});

test("shared engine, test infra, map change, unmapped path, and empty diff all fall back to full 8-shard suite", () => {
  const fullTriggers = [
    ["src/core/WorldProvider.tsx"],
    ["src/core/HudOverlay.tsx"],
    ["src/core/LocalPlayerController.tsx"],
    ["src/core/WorldCanvas.tsx"],
    ["party/room.ts"],
    ["party/protocol.ts"],
    ["src/sdk/index.ts"],
    ["tests/world.ts"],
    ["scripts/select-smoke-specs.mjs"],
    ["README.md", "unknown"],
    ["tests/deleted.spec.ts"],
    ["tests/fixtures/content-guardrails/lint/helper.js"],
    ["playwright.config.ts"],
    [".github/workflows/ci-guardrails.yml"],
    ["scripts/run-smoke-shard.mjs"],
    ["scripts/generate-content-registry.mjs"],
    ["tests/spec-map.json"],
    ["package.json"],
    ["pnpm-lock.yaml"],
    ["src/core/brand-new-unmapped-file.ts"],
    [],
  ];

  for (const files of fullTriggers) {
    const result = selectSmokeSpecs({
      changedFiles: files,
    });
    assert.equal(
      result.mode,
      "full",
      `expected full fallback for ${JSON.stringify(files)}`,
    );
    assert.equal(result.shardCount, 8);
    assert.deepEqual(result.specs, [...realAllSpecs].sort());
    assert.ok(result.reason.length > 0);
  }
});

test("docs, .github/**, and non-runner scripts skip browser shards", () => {
  const docs = selectSmokeSpecs({
    changedFiles: ["README.md", "guides/README.md", "CONTRIBUTING.md"],
  });
  assert.equal(docs.mode, "none");
  assert.equal(docs.shardCount, 0);
  assert.deepEqual(docs.shardMatrix, []);

  const workflowsAndScripts = selectSmokeSpecs({
    changedFiles: [
      ".github/workflows/merge-train.yml",
      "scripts/verify.mjs",
      "scripts/check-partykit-deploy-needed.mjs",
    ],
  });
  assert.equal(workflowsAndScripts.mode, "none");
  assert.equal(workflowsAndScripts.shardCount, 0);

  // Mixing a no-browser file with a mapped source file still runs selective browser tests
  const mixed = selectSmokeSpecs({
    changedFiles: ["README.md", "party/stickers.ts"],
  });
  assert.equal(mixed.mode, "selective");
  assert.ok(mixed.specs.includes("stickers.spec.ts"));
});

test("computeShardCount scales dynamically with total spec weight", () => {
  assert.equal(computeShardCount({ mode: "none", specs: [] }), 0);
  assert.equal(
    computeShardCount({
      mode: "selective",
      specs: ["smoke.spec.ts", "floor.spec.ts"],
    }),
    1,
  );
  assert.equal(
    computeShardCount({
      mode: "selective",
      specs: ["interactions.spec.ts", "camera.spec.ts", "stations.spec.ts"],
      shardWeightTarget: 260,
    }),
    3,
  );
  assert.equal(
    computeShardCount({
      mode: "full",
      specs: realAllSpecs,
    }),
    8,
  );
});

test("CLI --dry-run prints markdown selection without mutating GITHUB_OUTPUT or GITHUB_STEP_SUMMARY", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "select-specs-"));
  const outFile = path.join(tmpDir, "github_output");
  const summaryFile = path.join(tmpDir, "github_summary");
  try {
    const stdout = execFileSync(
      process.execPath,
      [scriptPath, "--dry-run", "--ci", "party/stickers.ts"],
      {
        cwd: repoRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          GITHUB_OUTPUT: outFile,
          GITHUB_STEP_SUMMARY: summaryFile,
        },
      },
    );
    assert.match(stdout, /### PR Browser Test Selection/);
    assert.match(stdout, /`selective`/);
    assert.match(stdout, /`stickers\.spec\.ts`/);
    assert.equal(fs.existsSync(outFile), false);
    assert.equal(fs.existsSync(summaryFile), false);

    // Without --dry-run, outputs and summary ARE written
    execFileSync(process.execPath, [scriptPath, "--ci", "party/stickers.ts"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_OUTPUT: outFile,
        GITHUB_STEP_SUMMARY: summaryFile,
      },
    });
    const ghOut = fs.readFileSync(outFile, "utf8");
    const ghSum = fs.readFileSync(summaryFile, "utf8");
    assert.match(ghOut, /browser_mode=selective/);
    assert.match(ghOut, /shard_count=1/);
    assert.match(ghOut, /shard_matrix=\[1\]/);
    assert.match(ghOut, /selected_specs=.*stickers\.spec\.ts/);
    assert.match(ghSum, /### PR Browser Test Selection/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("formatSelectionSummary includes fallback triggers when falling back to full suite", () => {
  const result = selectSmokeSpecs({
    changedFiles: ["src/core/WorldProvider.tsx"],
  });
  const md = formatSelectionSummary(result, {
    changedFiles: ["src/core/WorldProvider.tsx"],
  });
  assert.match(md, /WorldProvider\.tsx/);
});
