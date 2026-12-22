#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_WEIGHT,
  SPEC_WEIGHTS,
  discoverSpecFiles,
} from "./run-smoke-shard.mjs";

const SPEC_FILE_RE = /^tests\/(.+\.(?:spec|test)\.(?:[cm]?[jt]sx?))$/;

/**
 * Compile a simple POSIX glob (`*`, `**`, `?`) into a RegExp.
 */
export function globToRegExp(glob) {
  let out = "^";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if ("\\^$+?.()|[]{}".includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  out += "$";
  return new RegExp(out);
}

export function matchesAny(filePath, patterns) {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  return patterns.some((pattern) => globToRegExp(pattern).test(normalized));
}

export function loadSpecMap(mapPath = path.join(process.cwd(), "tests", "spec-map.json")) {
  return JSON.parse(fs.readFileSync(mapPath, "utf8"));
}

export function estimateWeight(specs, weights = SPEC_WEIGHTS, defaultWeight = DEFAULT_WEIGHT) {
  return specs.reduce((sum, spec) => sum + (weights[spec] ?? defaultWeight), 0);
}

export function computeShardCount(specs, mode, config) {
  const maxShards = config.maxShards ?? 8;
  const targetWeight = config.targetShardWeightSeconds ?? 180;
  if (mode === "skip" || specs.length === 0) return 0;
  if (mode === "full") return Math.min(maxShards, specs.length);
  const totalWeight = estimateWeight(specs);
  const byWeight = Math.max(1, Math.ceil(totalWeight / targetWeight));
  return Math.max(1, Math.min(maxShards, specs.length, byWeight));
}

/**
 * Pure selector function.
 *
 * Returns:
 * {
 *   mode: "skip" | "selective" | "full",
 *   docsOnly: boolean,
 *   skipBrowser: boolean,
 *   specs: string[],
 *   shardCount: number,
 *   shardMatrix: number[],
 *   estimatedWeightSeconds: number,
 *   reason: string,
 *   triggers: { full: string[], unmapped: string[], mapped: string[], changedSpecs: string[], skipped: string[] }
 * }
 */
export function selectPrSpecs({ changedFiles, allSpecs, specMap }) {
  const normalized = [
    ...new Set(
      (changedFiles ?? [])
        .map((f) => f.trim().replace(/\\/g, "/").replace(/^\.\//, ""))
        .filter(Boolean),
    ),
  ].sort();

  const knownSpecs = new Set(allSpecs);
  const alwaysRun = (specMap.alwaysRun ?? specMap.always ?? ["smoke.spec.ts", "floor.spec.ts"]).filter((s) =>
    knownSpecs.has(s),
  );
  const docsOnlyPaths = specMap.docsOnlyPaths ?? ["docs/**", "*.md", "**/*.md"];
  const skipBrowserPaths = specMap.skipBrowserPaths ?? [];
  const fullSuitePaths = specMap.fullSuitePaths ?? specMap.fallback ?? [];
  const featurePathMap = Object.values(specMap.features ?? {}).flatMap((entry) =>
    (entry.paths ?? []).map((pattern) => ({ pattern, specs: entry.specs ?? [] })),
  );
  const pathMap = [...(specMap.pathMap ?? []), ...featurePathMap];

  const triggers = {
    full: [],
    unmapped: [],
    mapped: [],
    changedSpecs: [],
    skipped: [],
  };

  if (normalized.length === 0) {
    const specs = [...allSpecs].sort();
    const shardCount = computeShardCount(specs, "full", specMap);
    return {
      mode: "full",
      docsOnly: false,
      skipBrowser: false,
      specs,
      shardCount,
      shardMatrix: Array.from({ length: shardCount }, (_, i) => i + 1),
      estimatedWeightSeconds: estimateWeight(specs),
      reason: "No changed files provided (fail-safe full suite)",
      triggers,
    };
  }

  const docsOnly = normalized.every((file) => matchesAny(file, docsOnlyPaths));
  const selected = new Set();

  for (const file of normalized) {
    if (matchesAny(file, fullSuitePaths)) {
      triggers.full.push(file);
      continue;
    }

    const specMatch = SPEC_FILE_RE.exec(file);
    if (specMatch) {
      const specName = specMatch[1];
      triggers.changedSpecs.push(file);
      if (knownSpecs.has(specName)) {
        selected.add(specName);
      }
      continue;
    }

    let matchedRule = false;
    for (const rule of pathMap) {
      if (globToRegExp(rule.pattern).test(file)) {
        matchedRule = true;
        triggers.mapped.push(file);
        for (const spec of rule.specs) {
          if (knownSpecs.has(spec)) {
            selected.add(spec);
          }
        }
        break;
      }
    }
    if (matchedRule) continue;

    if (matchesAny(file, skipBrowserPaths)) {
      triggers.skipped.push(file);
      continue;
    }

    triggers.unmapped.push(file);
  }

  if (triggers.full.length > 0 || triggers.unmapped.length > 0) {
    const specs = [...allSpecs].sort();
    const shardCount = computeShardCount(specs, "full", specMap);
    const parts = [];
    if (triggers.full.length > 0) {
      parts.push(`shared/core trigger(s): ${triggers.full.slice(0, 5).join(", ")}${triggers.full.length > 5 ? ` (+${triggers.full.length - 5} more)` : ""}`);
    }
    if (triggers.unmapped.length > 0) {
      parts.push(`unmapped path(s): ${triggers.unmapped.slice(0, 5).join(", ")}${triggers.unmapped.length > 5 ? ` (+${triggers.unmapped.length - 5} more)` : ""}`);
    }
    return {
      mode: "full",
      docsOnly: false,
      skipBrowser: false,
      specs,
      shardCount,
      shardMatrix: Array.from({ length: shardCount }, (_, i) => i + 1),
      estimatedWeightSeconds: estimateWeight(specs),
      reason: `Full suite fallback — ${parts.join("; ")}`,
      triggers,
    };
  }

  if (
    triggers.mapped.length === 0 &&
    triggers.changedSpecs.length === 0 &&
    triggers.skipped.length === normalized.length
  ) {
    return {
      mode: "skip",
      docsOnly,
      skipBrowser: true,
      specs: [],
      shardCount: 0,
      shardMatrix: [],
      estimatedWeightSeconds: 0,
      reason: docsOnly
        ? "Docs/markdown-only PR — build and browser shards skipped"
        : "Non-runtime PR (.github / docs / non-runner scripts) — browser shards skipped (fast-checks & build still run)",
      triggers,
    };
  }

  for (const coreSpec of alwaysRun) {
    selected.add(coreSpec);
  }

  const specs = [...selected].sort();
  const shardCount = computeShardCount(specs, "selective", specMap);
  const parts = [];
  if (triggers.changedSpecs.length > 0) {
    parts.push(`${triggers.changedSpecs.length} changed spec(s)`);
  }
  if (triggers.mapped.length > 0) {
    parts.push(`${triggers.mapped.length} mapped path(s)`);
  }
  parts.push(`always-on core (${alwaysRun.join(", ")})`);

  return {
    mode: "selective",
    docsOnly: false,
    skipBrowser: false,
    specs,
    shardCount,
    shardMatrix: Array.from({ length: shardCount }, (_, i) => i + 1),
    estimatedWeightSeconds: estimateWeight(specs),
    reason: `Selective PR suite — ${parts.join(" + ")}`,
    triggers,
  };
}

export function renderSummaryMarkdown(result, changedFilesCount) {
  const lines = [
    "### Selective PR Browser Test Plan",
    "",
    "| Field | Value |",
    "|---|---|",
    `| Mode | \`${result.mode}\` |`,
    `| Reason | ${result.reason} |`,
    `| Changed files | ${changedFilesCount} |`,
    `| Selected specs | ${result.specs.length} |`,
    `| Shards | ${result.shardCount} |`,
    `| Est. serial weight | ${result.estimatedWeightSeconds}s |`,
  ];

  if (result.specs.length > 0) {
    lines.push("");
    lines.push(
      result.specs.length <= 15
        ? `**Specs:** ${result.specs.map((s) => `\`${s}\``).join(", ")}`
        : `<details><summary>All ${result.specs.length} selected specs</summary>\n\n${result.specs.map((s) => `- \`${s}\``).join("\n")}\n</details>`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

function getChangedFilesFromGit(baseRef, headRef) {
  const range = `${baseRef}...${headRef}`;
  const out = execFileSync("git", ["diff", "--no-renames", "--name-only", range], {
    encoding: "utf8",
  });
  return out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function parseCliArgs(argv) {
  let base = null;
  let head = "HEAD";
  let filesCsv = null;
  let dryRun = false;
  let json = false;
  let githubOutput = null;
  let summaryPath = null;
  const positional = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--base" && argv[i + 1]) {
      base = argv[++i];
    } else if (arg.startsWith("--base=")) {
      base = arg.slice("--base=".length);
    } else if (arg === "--head" && argv[i + 1]) {
      head = argv[++i];
    } else if (arg.startsWith("--head=")) {
      head = arg.slice("--head=".length);
    } else if (arg === "--files" && argv[i + 1]) {
      filesCsv = argv[++i];
    } else if (arg.startsWith("--files=")) {
      filesCsv = arg.slice("--files=".length);
    } else if (arg === "--github-output" && argv[i + 1]) {
      githubOutput = argv[++i];
    } else if (arg.startsWith("--github-output=")) {
      githubOutput = arg.slice("--github-output=".length);
    } else if (arg === "--summary" && argv[i + 1]) {
      summaryPath = argv[++i];
    } else if (arg.startsWith("--summary=")) {
      summaryPath = arg.slice("--summary=".length);
    } else if (!arg.startsWith("-")) {
      positional.push(arg);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }

  return { base, head, filesCsv, dryRun, json, githubOutput, summaryPath, positional };
}

function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const testsDir = path.join(process.cwd(), "tests");
  const allSpecs = discoverSpecFiles(testsDir);
  const specMap = loadSpecMap();

  let changedFiles = [];
  if (args.filesCsv !== null) {
    changedFiles = args.filesCsv
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  } else if (args.positional.length > 0) {
    changedFiles = args.positional;
  } else if (args.base) {
    changedFiles = getChangedFilesFromGit(args.base, args.head);
  } else {
    changedFiles = getChangedFilesFromGit("origin/main", "HEAD");
  }

  const result = selectPrSpecs({ changedFiles, allSpecs, specMap });

  if (args.githubOutput && !args.dryRun) {
    const lines = [
      `selection_mode=${result.mode}`,
      `docs_only=${result.docsOnly}`,
      `skip_browser=${result.skipBrowser}`,
      `selected_specs=${result.specs.join(",")}`,
      `shard_count=${result.shardCount}`,
      `shard_matrix=${JSON.stringify(result.shardMatrix)}`,
      `estimated_weight=${result.estimatedWeightSeconds}`,
      `selection_reason=${result.reason.replace(/\r?\n/g, " ")}`,
    ];
    fs.appendFileSync(args.githubOutput, `${lines.join("\n")}\n`);
  }

  const markdown = renderSummaryMarkdown(result, changedFiles.length);
  if (args.summaryPath && !args.dryRun) {
    fs.appendFileSync(args.summaryPath, `${markdown}\n`);
  }

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      `[select-pr-specs]${args.dryRun ? " (dry-run)" : ""} mode=${result.mode} shards=${result.shardCount} specs=${result.specs.length} weight=${result.estimatedWeightSeconds}s`,
    );
    console.log(`[select-pr-specs] reason: ${result.reason}`);
    if (result.specs.length > 0) {
      console.log(`[select-pr-specs] selected: ${result.specs.join(", ")}`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
