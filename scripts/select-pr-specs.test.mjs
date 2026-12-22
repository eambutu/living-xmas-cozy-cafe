import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import {
  computeShardCount,
  globToRegExp,
  loadSpecMap,
  renderSummaryMarkdown,
  selectPrSpecs,
} from "./select-pr-specs.mjs";
import { discoverSpecFiles } from "./run-smoke-shard.mjs";

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const allSpecs = discoverSpecFiles(path.join(repoRoot, "tests"));
const specMap = loadSpecMap(path.join(repoRoot, "tests", "spec-map.json"));

test("spec-map.json only references existing Playwright specs", () => {
  const known = new Set(allSpecs);
  for (const spec of specMap.alwaysRun ?? specMap.always ?? []) {
    assert.ok(known.has(spec), `always/alwaysRun references missing spec: ${spec}`);
  }
  for (const rule of specMap.pathMap ?? []) {
    assert.ok(Array.isArray(rule.specs) && rule.specs.length > 0, `empty specs for ${rule.pattern}`);
    for (const spec of rule.specs) {
      assert.ok(known.has(spec), `pathMap rule '${rule.pattern}' references missing spec: ${spec}`);
    }
  }
  for (const [feature, entry] of Object.entries(specMap.features ?? {})) {
    assert.ok(Array.isArray(entry.specs) && entry.specs.length > 0, `empty specs for feature ${feature}`);
    for (const spec of entry.specs) {
      assert.ok(known.has(spec), `feature '${feature}' references missing spec: ${spec}`);
    }
  }
});

test("globToRegExp handles *, **, and ? accurately", () => {
  assert.ok(globToRegExp("docs/**").test("docs/architecture/scoping-refactor.md"));
  assert.ok(globToRegExp("docs/**").test("docs/readme.md"));
  assert.ok(!globToRegExp("docs/**").test("src/docs/readme.md"));
  assert.ok(globToRegExp("src/content/interactables/arcade-*/**").test("src/content/interactables/arcade-claw/index.tsx"));
  assert.ok(!globToRegExp("src/content/interactables/arcade-*/**").test("src/content/interactables/guestbook/index.tsx"));
  assert.ok(globToRegExp("**/*.md").test("README.md"));
  assert.ok(globToRegExp("**/*.md").test("docs/nested/guide.md"));
});

const alwaysCore = [...(specMap.alwaysRun ?? specMap.always ?? [])];

test("changed tests/*.spec.ts selects changed spec plus always-on core", () => {
  const result = selectPrSpecs({
    changedFiles: ["tests/chimes.spec.ts"],
    allSpecs,
    specMap,
  });
  assert.equal(result.mode, "selective");
  assert.equal(result.skipBrowser, false);
  assert.deepEqual(result.specs, [...new Set(["chimes.spec.ts", ...alwaysCore])].sort());
  assert.equal(result.shardCount, 1);
  assert.deepEqual(result.shardMatrix, [1]);
});

test("mapped source paths select mapped specs plus always-on core", () => {
  const result = selectPrSpecs({
    changedFiles: ["party/candles.ts", "src/core/features/tavern-props/candleTargets.ts"],
    allSpecs,
    specMap,
  });
  assert.equal(result.mode, "selective");
  assert.deepEqual(
    result.specs,
    [
      ...new Set([
        "candles.spec.ts",
        "interactions.spec.ts",
        "lighting.spec.ts",
        "room-state.spec.ts",
        "soundscape.spec.ts",
        ...alwaysCore,
      ]),
    ].sort(),
  );
  assert.ok(result.shardCount >= 1 && result.shardCount <= 8);
});

test("content-only new room maps to content-slugs + always-on core on 1 shard", () => {
  const result = selectPrSpecs({
    changedFiles: ["src/content/rooms/winter-greenhouse/index.tsx"],
    allSpecs,
    specMap,
  });
  assert.equal(result.mode, "selective");
  assert.deepEqual(result.specs, [...new Set(["content-slugs.spec.ts", ...alwaysCore])].sort());
  assert.equal(result.shardCount, 1);
});

test("fail-safe full fallback triggers for every shared engine and harness path", () => {
  const mustTriggerFull = [
    "src/core/WorldProvider.tsx",
    "src/core/HudOverlay.tsx",
    "src/core/LocalPlayerController.tsx",
    "src/core/WorldCanvas.tsx",
    "party/room.ts",
    "party/protocol.ts",
    "src/sdk/index.ts",
    "tests/world.ts",
    "tests/fixtures/hibernate.ts",
    "playwright.config.ts",
    "scripts/run-smoke-shard.mjs",
    "scripts/select-pr-specs.mjs",
    "package.json",
    "pnpm-lock.yaml",
    "tests/spec-map.json",
  ];
  for (const file of mustTriggerFull) {
    const result = selectPrSpecs({ changedFiles: [file], allSpecs, specMap });
    assert.equal(result.mode, "full", `${file} should trigger full suite`);
    assert.equal(result.shardCount, 8, `${file} should scale to 8 shards`);
    assert.equal(result.specs.length, allSpecs.length);
  }
});

test("unmapped paths fail safe to full 8-shard suite", () => {
  const result = selectPrSpecs({
    changedFiles: ["src/core/brand-new-subsystem.ts"],
    allSpecs,
    specMap,
  });
  assert.equal(result.mode, "full");
  assert.equal(result.shardCount, 8);
  assert.match(result.reason, /unmapped path/i);
  assert.deepEqual(result.triggers.unmapped, ["src/core/brand-new-subsystem.ts"]);
});

test("empty changed files list fails safe to full 8-shard suite", () => {
  const result = selectPrSpecs({ changedFiles: [], allSpecs, specMap });
  assert.equal(result.mode, "full");
  assert.equal(result.shardCount, 8);
});

test("docs, .github/**, and non-runner scripts skip browser shards", () => {
  const docs = selectPrSpecs({
    changedFiles: ["README.md", "docs/architecture/scoping-refactor.md"],
    allSpecs,
    specMap,
  });
  assert.equal(docs.mode, "skip");
  assert.equal(docs.docsOnly, true);
  assert.equal(docs.skipBrowser, true);
  assert.equal(docs.shardCount, 0);
  assert.deepEqual(docs.shardMatrix, []);

  const workflowAndScripts = selectPrSpecs({
    changedFiles: [".github/workflows/factory-health.yml", "scripts/factory-health.mjs"],
    allSpecs,
    specMap,
  });
  assert.equal(workflowAndScripts.mode, "skip");
  assert.equal(workflowAndScripts.docsOnly, false);
  assert.equal(workflowAndScripts.skipBrowser, true);
  assert.equal(workflowAndScripts.shardCount, 0);
});

test("mixed docs + runtime code PR runs selective specs rather than skipping", () => {
  const result = selectPrSpecs({
    changedFiles: ["README.md", "party/stickers.ts"],
    allSpecs,
    specMap,
  });
  assert.equal(result.mode, "selective");
  assert.equal(result.skipBrowser, false);
  assert.deepEqual(
    result.specs,
    [...new Set(["hud.spec.ts", "participants.spec.ts", "stickers.spec.ts", ...alwaysCore])].sort(),
  );
  assert.ok(result.shardCount >= 1 && result.shardCount <= 8);
});

test("dynamic shard scaling scales from 1 up to 8 based on estimated weight", () => {
  assert.equal(computeShardCount(["smoke.spec.ts", "floor.spec.ts"], "selective", specMap), 1);
  assert.equal(
    computeShardCount(
      ["interactions.spec.ts", "camera.spec.ts", "stations.spec.ts", "hud.spec.ts"],
      "selective",
      specMap,
    ),
    4,
  );
  assert.equal(computeShardCount(allSpecs, "full", specMap), 8);
  assert.equal(computeShardCount([], "skip", specMap), 0);
});

test("CLI --dry-run prints plan and renders summary markdown cleanly", () => {
  const out = execFileSync(
    process.execPath,
    [
      path.join(repoRoot, "scripts", "select-pr-specs.mjs"),
      "--dry-run",
      "--files=party/volleyball.ts",
    ],
    { encoding: "utf8", cwd: repoRoot },
  );
  assert.match(out, /\(dry-run\)/);
  assert.match(out, /mode=selective/);
  assert.match(out, /volleyball\.spec\.ts/);

  const jsonOut = execFileSync(
    process.execPath,
    [
      path.join(repoRoot, "scripts", "select-pr-specs.mjs"),
      "--dry-run",
      "--json",
      "--files=party/volleyball.ts",
    ],
    { encoding: "utf8", cwd: repoRoot },
  );
  const parsed = JSON.parse(jsonOut);
  assert.equal(parsed.mode, "selective");
  assert.ok(parsed.specs.includes("volleyball.spec.ts"));

  const md = renderSummaryMarkdown(parsed, 1);
  assert.match(md, /Selective PR Browser Test Plan/);
  assert.match(md, /volleyball\.spec\.ts/);
});
