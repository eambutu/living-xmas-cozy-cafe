#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_WEIGHT,
  SPEC_WEIGHTS,
  discoverSpecFiles,
} from "./run-smoke-shard.mjs";

const testsDir = "tests";
const mapFile = "tests/spec-map.json";
const content = /^src\/content\/(rooms|interactables)\/([a-z0-9-]{2,48})\//;
const weight = (specs) =>
  specs.reduce((sum, spec) => sum + (SPEC_WEIGHTS[spec] ?? DEFAULT_WEIGHT), 0);
export function computeShardCount({ mode, specs, shardWeightTarget = 260 }) {
  if (mode === "full") return 8;
  return Math.min(
    8,
    specs.length,
    Math.ceil(weight(specs) / shardWeightTarget),
  );
}

export function selectSmokeSpecs({
  changedFiles,
  allSpecs = discoverSpecFiles(testsDir),
  specMap,
}) {
  if (!allSpecs.length) throw Error("No Playwright specs discovered");
  const selected = new Set();
  const reasons = [];
  const targets = new Set();
  let allContent = false;
  function finish(mode, reason) {
    const specs = mode === "full" ? allSpecs : [...selected].sort();
    const shardCount = computeShardCount({
      mode,
      specs,
      shardWeightTarget: specMap?.shardWeightTarget,
    });
    return {
      mode,
      specs,
      shardCount,
      shardMatrix: Array.from({ length: shardCount }, (_, i) => i + 1),
      totalWeight: weight(specs),
      reasons,
      reason,
      targets: allContent ? [] : [...targets],
    };
  }
  const full = (reason) => finish("full", reason);
  if (!changedFiles.length) return full("Empty diff");
  if (changedFiles.includes(mapFile)) return full(mapFile + " changed");
  specMap ??= JSON.parse(fs.readFileSync(mapFile, "utf8"));
  const mappings = Object.entries(specMap.pathMappings);
  for (const file of changedFiles) {
    const matches = (pattern) => path.matchesGlob(file, pattern);
    if (specMap.fullSuitePaths.some(matches))
      return full("Shared path: " + file);
    const contentMatch = content.exec(file);
    let specs;
    if (file.startsWith("tests/") && allSpecs.includes(file.slice(6)))
      specs = [file.slice(6)];
    else if (contentMatch) {
      const [, kind, slug] = contentMatch;
      const target = kind + "/" + slug;
      if (targets.has(target)) continue;
      if (fs.existsSync("src/content/" + target)) targets.add(target);
      specs = [
        "content-slugs.spec.ts",
        ...allSpecs.filter((spec) =>
          fs
            .readFileSync(path.join(testsDir, spec), "utf8")
            .toLowerCase()
            .includes(slug),
        ),
      ];
    } else {
      specs = mappings
        .filter(([pattern]) => matches(pattern))
        .flatMap(([, names]) => names);
      if (!specs.length) {
        if (specMap.noBrowserPaths.some(matches)) continue;
        return full("Unmapped or deleted: " + file);
      }
    }
    if (!contentMatch && specs.includes("content-slugs.spec.ts")) allContent = true;
    reasons.push(`${file} → ${specs.join(", ")}`);
    for (const name of specs) selected.add(name);
  }
  if (!selected.size)
    return finish("none", "Only docs, workflows or non-runner scripts");
  for (const name of specMap.coreSpecs) selected.add(name);
  for (const name of selected)
    if (!allSpecs.includes(name) || !/^[\w./-]+$/.test(name))
      return full("Missing or unusual spec: " + name);
  return finish(
    "selective",
    "Changed paths plus core: " + specMap.coreSpecs.join(", "),
  );
}

export function formatSelectionSummary({
  mode,
  reason,
  reasons,
  specs,
  shardCount,
  totalWeight,
}) {
  const code = (text) => "`" + text.replace(/[\r\n`]/g, " ") + "`";
  return [
    "### PR Browser Test Selection",
    `Mode: ${code(mode)} · ${shardCount} shards · ${totalWeight}s estimated serial weight`,
    code(reason),
    "",
    specs.map(code).join(", "),
    "",
    ...reasons.slice(0, 40).map((r) => "- " + code(r)),
  ].join("\n");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      base: { type: "string" },
      head: { type: "string" },
      "dry-run": { type: "boolean" },
      ci: { type: "boolean" },
    },
  });
  const changedFiles =
    values.base && values.head
      ? execFileSync(
          "git",
          [
            "diff",
            "--no-renames",
            "--name-only",
            "-z",
            `${values.base}...${values.head}`,
          ],
          { encoding: "utf8" },
        )
          .split("\0")
          .filter(Boolean)
      : positionals;
  const result = selectSmokeSpecs({ changedFiles });
  const summary = formatSelectionSummary(result);
  console.log(summary);
  if (values.ci && !values["dry-run"]) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      [
        `browser_mode=${result.mode}`,
        `selected_specs=${result.mode === "selective" ? result.specs.join(",") : ""}`,
        `shard_count=${result.shardCount}`,
        `shard_matrix=${JSON.stringify(result.shardMatrix)}`,
        `content_targets=${result.targets.join(",")}`,
        "",
      ].join("\n"),
    );
  }
}
