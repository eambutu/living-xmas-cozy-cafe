#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

// Relative CI duration weights (seconds, measured at workers: 1 on ubuntu-latest)
// for LPT bin-packing across shards. Newly added tests/*.spec.ts files are
// auto-discovered and given DEFAULT_WEIGHT.
const SPEC_WEIGHTS = {
  "camera.spec.ts": 668,
  "stations.spec.ts": 362,
  "interactions.spec.ts": 281,
  "hud.spec.ts": 214,
  "participants.spec.ts": 168,
  "content-slugs.spec.ts": 161,
  "lighting.spec.ts": 156,
  "state.spec.ts": 148,
  "room-switch.spec.ts": 147,
  "soundscape.spec.ts": 141,
  "vinyl.spec.ts": 130,
  "follow.spec.ts": 120,
  "basement.spec.ts": 115,
  "activities.spec.ts": 114,
  "candles.spec.ts": 108,
  "world-clock.spec.ts": 81,
  "presence.spec.ts": 81,
  "serving.spec.ts": 72,
  "smoke.spec.ts": 65,
  "live-update.spec.ts": 45,
  "notifications.spec.ts": 43,
  "emotes.spec.ts": 39,
  "avatars.spec.ts": 31,
  "chimes.spec.ts": 28,
  "outfits.spec.ts": 26,
  "trot.spec.ts": 21,
  "room-state.spec.ts": 15,
  "rate-limits.spec.ts": 10,
  "floor.spec.ts": 3,
};
const DEFAULT_WEIGHT = 60;

// Multi-tab WebGL + Wrangler specs that spawn 2+ browser WebGL contexts and a
// local PartyServer at once; run these with --workers=1 so two multi-tab tests
// never contend for SwiftShader CPU on a 4-vCPU runner.
const SERIAL_SPECS = new Set([
  "hud.spec.ts",
  "participants.spec.ts",
  "lighting.spec.ts",
  "room-switch.spec.ts",
  "follow.spec.ts",
  "activities.spec.ts",
  "candles.spec.ts",
  "presence.spec.ts",
]);

function effectiveWeight(file) {
  const raw = SPEC_WEIGHTS[file] ?? DEFAULT_WEIGHT;
  return SERIAL_SPECS.has(file) ? raw : Math.max(1, Math.round(raw / 1.7));
}

// Targeted smoke subset for content-only PRs (src/content/**):
// verifies boot, style switching, room/interactable rendering, and collision/floor integrity.
const CONTENT_SUBSET_SPECS = ["smoke.spec.ts", "floor.spec.ts", "content-slugs.spec.ts"];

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
      if (subset !== "full" && subset !== "content") {
        console.error(`Invalid --subset value: ${arg} (expected full or content)`);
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

function assignShards(specFiles, shardTotal) {
  const buckets = Array.from({ length: shardTotal }, () => ({
    weight: 0,
    files: [],
  }));

  const sorted = [...specFiles].sort((a, b) => {
    const weightDiff = effectiveWeight(b) - effectiveWeight(a);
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
    lightest.weight += effectiveWeight(file);
  }

  return buckets;
}

const SPEC_FILE_RE = /\.(spec|test)\.(?:[cm]?[jt]sx?)$/;

function discoverSpecFiles(dir, prefix = "") {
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

const { shardIndex, shardTotal, subset, dryRun, passthrough } = parseArgs(
  process.argv.slice(2),
);

const testsDir = path.join(process.cwd(), "tests");
const discoveredSpecs = discoverSpecFiles(testsDir);
const specFiles =
  subset === "content"
    ? CONTENT_SUBSET_SPECS.filter((name) => {
        if (!discoveredSpecs.includes(name)) {
          console.error(`Missing required content subset spec: tests/${name}`);
          process.exit(2);
        }
        return true;
      })
    : discoveredSpecs;

const buckets = assignShards(specFiles, shardTotal);
const shardFiles = buckets[shardIndex - 1].files;
const parallelSpecs = shardFiles
  .filter((name) => !SERIAL_SPECS.has(name))
  .map((name) => path.posix.join("tests", name));
const serialSpecs = shardFiles
  .filter((name) => SERIAL_SPECS.has(name))
  .map((name) => path.posix.join("tests", name));
const assigned = [...parallelSpecs, ...serialSpecs];

console.log(
  `[smoke-shard] Subset=${subset} Shard ${shardIndex}/${shardTotal} (est. wall-clock ${buckets[shardIndex - 1].weight}s): parallel=[${parallelSpecs.join(", ")}] serial=[${serialSpecs.join(", ")}]`,
);

if (dryRun || assigned.length === 0) {
  process.exit(0);
}

const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const hasWorkerOverride = passthrough.some(
  (arg) => arg === "--workers" || arg.startsWith("--workers=") || arg === "-j",
);

function runPlaywright(files, extraArgs = []) {
  if (files.length === 0) return 0;
  const result = spawnSync(
    pnpmBin,
    ["exec", "playwright", "test", ...extraArgs, ...files, ...passthrough],
    {
      stdio: "inherit",
      shell: process.platform === "win32",
      env: process.env,
    },
  );
  return result.status ?? 1;
}

const parallelStatus = runPlaywright(parallelSpecs);
if (parallelStatus !== 0) {
  process.exit(parallelStatus);
}

const serialStatus = runPlaywright(
  serialSpecs,
  hasWorkerOverride ? [] : ["--workers=1"],
);
process.exit(serialStatus);
