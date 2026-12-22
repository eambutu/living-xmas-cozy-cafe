#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { computeMedianWeight } from "./generate-shard-weights.mjs";

const DEFAULT_WEIGHTS_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "shard-weights.json",
);

export function loadSpecWeights(weightsPath = DEFAULT_WEIGHTS_PATH) {
  if (!fs.existsSync(weightsPath)) {
    return { weights: {}, median: 60 };
  }
  const parsed = JSON.parse(fs.readFileSync(weightsPath, "utf8"));
  const weights = parsed && typeof parsed.weights === "object" && parsed.weights !== null
    ? parsed.weights
    : {};
  const median = computeMedianWeight(weights, 60);
  return { weights, median };
}

// Targeted smoke subset for content-only PRs (src/content/**):
// verifies boot, style switching, room/interactable rendering, and collision/floor integrity.
const CONTENT_SUBSET_SPECS = ["smoke.spec.ts", "floor.spec.ts", "content-slugs.spec.ts"];

// Fast, deterministic PR & main-push gate (~75s on a single runner):
// verifies WebGL boot/render, floor/collision math, room-state/rate-limits, and summary tooling
// without blocking PRs on slow 2-tab SwiftShader specs (which run in full-regression.yml).
const FAST_SUBSET_SPECS = [
  "smoke.spec.ts",
  "floor.spec.ts",
  "room-state.spec.ts",
  "rate-limits.spec.ts",
  "playwright-summary.spec.ts",
];

function parseArgs(argv) {
  let shardIndex = 1;
  let shardTotal = 1;
  let subset = "full";
  let dryRun = false;
  const passthrough = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg.startsWith("--subset=")) {
      subset = arg.slice("--subset=".length);
      if (subset !== "full" && subset !== "content" && subset !== "fast") {
        console.error(`Invalid --subset value: ${arg} (expected full, content, or fast)`);
        process.exit(2);
      }
      continue;
    }
    if (arg.startsWith("--shard=")) {
      const match = /^(\d+)\/(\d+)$/.exec(arg.slice("--shard=".length));
      if (!match) {
        console.error(`Invalid --shard value: ${arg} (expected X/N)`);
        process.exit(2);
      }
      shardIndex = Number(match[1]);
      shardTotal = Number(match[2]);
      continue;
    }
    passthrough.push(arg);
  }

  if (
    !Number.isInteger(shardIndex) ||
    !Number.isInteger(shardTotal) ||
    shardTotal < 1 ||
    shardIndex < 1 ||
    shardIndex > shardTotal
  ) {
    console.error(`Invalid shard ${shardIndex}/${shardTotal}`);
    process.exit(2);
  }

  return { shardIndex, shardTotal, subset, dryRun, passthrough };
}

export function assignShards(specFiles, shardTotal, specWeights = loadSpecWeights().weights) {
  const defaultWeight = computeMedianWeight(specWeights, 60);
  const weightOf = (file) => {
    const recorded = specWeights[file];
    return Number.isFinite(recorded) && recorded > 0 ? recorded : defaultWeight;
  };

  const buckets = Array.from({ length: shardTotal }, () => ({
    weight: 0,
    files: [],
  }));

  const sorted = [...specFiles].sort((a, b) => {
    const weightDiff = weightOf(b) - weightOf(a);
    return weightDiff !== 0 ? weightDiff : a.localeCompare(b);
  });

  for (const file of sorted) {
    let lightest = buckets[0];
    for (let i = 1; i < buckets.length; i += 1) {
      if (buckets[i].weight < lightest.weight) {
        lightest = buckets[i];
      }
    }
    lightest.files.push(file);
    lightest.weight += weightOf(file);
  }

  return buckets;
}

const SPEC_FILE_RE = /\.(spec|test)\.(?:[cm]?[jt]sx?)$/;

export function discoverSpecFiles(dir, prefix = "") {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? path.posix.join(prefix, entry.name) : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...discoverSpecFiles(full, rel));
    } else if (entry.isFile() && SPEC_FILE_RE.test(entry.name)) {
      found.push(rel);
    }
  }
  return found.sort();
}

function main() {
  const { shardIndex, shardTotal, subset, dryRun, passthrough } = parseArgs(
    process.argv.slice(2),
  );

  const testsDir = path.join(process.cwd(), "tests");
  const discoveredSpecs = discoverSpecFiles(testsDir);
  const selectiveEnv = (process.env.SELECTIVE_SPECS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (subset === "fast") {
    for (const required of FAST_SUBSET_SPECS) {
      if (!discoveredSpecs.includes(required)) {
        console.error(`Missing required fast subset spec: tests/${required}`);
        process.exit(2);
      }
    }
  }
  const subsetSpecs =
    subset === "content"
      ? CONTENT_SUBSET_SPECS
      : subset === "fast"
        ? selectiveEnv.length > 0
          ? selectiveEnv
          : FAST_SUBSET_SPECS
        : null;

  const specFiles = subsetSpecs
    ? subsetSpecs.filter((name) => {
        if (!discoveredSpecs.includes(name)) {
          console.error(`Missing required ${subset} subset spec: tests/${name}`);
          process.exit(2);
        }
        return true;
      })
    : discoveredSpecs;

  const { weights } = loadSpecWeights();
  const buckets = assignShards(specFiles, shardTotal, weights);
  const assigned = buckets[shardIndex - 1].files.map((name) =>
    path.posix.join("tests", name),
  );

  console.log(
    `[smoke-shard] Subset=${subset} Shard ${shardIndex}/${shardTotal} (est. weight ${buckets[shardIndex - 1].weight}s): ${assigned.join(", ")}`,
  );

  if (dryRun || assigned.length === 0) {
    process.exit(0);
  }

  const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const result = spawnSync(
    pnpmBin,
    ["exec", "playwright", "test", ...assigned, ...passthrough],
    {
      stdio: "inherit",
      shell: process.platform === "win32",
      env: process.env,
    },
  );

  process.exit(result.status ?? 1);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main();
}
