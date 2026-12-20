#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

// Relative CI duration weights (seconds, measured at workers: 1 on ubuntu-latest)
// for LPT bin-packing across shards. Newly added tests/*.spec.ts files are
// auto-discovered and given DEFAULT_WEIGHT.
export const SPEC_WEIGHTS = {
  "interactions.spec.ts": 278,
  "camera.spec.ts": 267,
  "stations.spec.ts": 240,
  "hud.spec.ts": 200,
  "soundscape.spec.ts": 153,
  "follow.spec.ts": 120,
  "lighting.spec.ts": 118,
  "room-switch.spec.ts": 117,
  "candles.spec.ts": 108,
  "participants.spec.ts": 102,
  "vinyl.spec.ts": 100,
  "content-slugs.spec.ts": 97,
  "activities.spec.ts": 96,
  "basement.spec.ts": 88,
  "world-clock.spec.ts": 81,
  "state.spec.ts": 80,
  "presence.spec.ts": 54,
  "serving.spec.ts": 51,
  "smoke.spec.ts": 46,
  "notifications.spec.ts": 43,
  "avatars.spec.ts": 34,
  "emotes.spec.ts": 31,
  "live-update.spec.ts": 30,
  "outfits.spec.ts": 29,
  "trot.spec.ts": 25,
  "room-state.spec.ts": 15,
  "chimes.spec.ts": 14,
  "rate-limits.spec.ts": 10,
  "floor.spec.ts": 2,
};
export const DEFAULT_WEIGHT = 60;

// Targeted smoke subset for content-only PRs (src/content/**):
// verifies boot, style switching, room/interactable rendering, and collision/floor integrity.
const CONTENT_SUBSET_SPECS = ["smoke.spec.ts", "floor.spec.ts", "content-slugs.spec.ts"];

function parseArgs(argv) {
  let shardIndex = 1;
  let shardTotal = 1;
  let subset = "full";
  let dryRun = false;
  let explicitSpecs = null;
  const passthrough = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg.startsWith("--specs=")) {
      const raw = arg.slice("--specs=".length).trim();
      explicitSpecs = raw
        ? raw
            .split(",")
            .map((s) => s.trim().replace(/^tests\//, ""))
            .filter(Boolean)
        : [];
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

  return { shardIndex, shardTotal, subset, dryRun, explicitSpecs, passthrough };
}

export function assignShards(specFiles, shardTotal) {
  const buckets = Array.from({ length: shardTotal }, () => ({
    weight: 0,
    files: [],
  }));

  const sorted = [...specFiles].sort((a, b) => {
    const weightDiff =
      (SPEC_WEIGHTS[b] ?? DEFAULT_WEIGHT) - (SPEC_WEIGHTS[a] ?? DEFAULT_WEIGHT);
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
    lightest.weight += SPEC_WEIGHTS[file] ?? DEFAULT_WEIGHT;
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
  const { shardIndex, shardTotal, subset, dryRun, explicitSpecs, passthrough } =
    parseArgs(process.argv.slice(2));

  const testsDir = path.join(process.cwd(), "tests");
  const discoveredSpecs = discoverSpecFiles(testsDir);
  let specFiles;
  let label = subset;
  if (explicitSpecs !== null) {
    label = "selective";
    specFiles = [...new Set(explicitSpecs)].filter((name) => {
      if (!discoveredSpecs.includes(name)) {
        console.error(`Missing requested spec: tests/${name}`);
        process.exit(2);
      }
      return true;
    });
  } else if (subset === "content") {
    specFiles = CONTENT_SUBSET_SPECS.filter((name) => {
      if (!discoveredSpecs.includes(name)) {
        console.error(`Missing required content subset spec: tests/${name}`);
        process.exit(2);
      }
      return true;
    });
  } else {
    specFiles = discoveredSpecs;
  }

  const buckets = assignShards(specFiles, shardTotal);
  const assigned = buckets[shardIndex - 1].files.map((name) =>
    path.posix.join("tests", name),
  );

  console.log(
    `[smoke-shard] Subset=${label} Shard ${shardIndex}/${shardTotal} (est. weight ${buckets[shardIndex - 1].weight}s): ${assigned.join(", ")}`,
  );

  if (assigned.length === 0) throw Error("Empty smoke shard");
  if (dryRun) {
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
