#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const RUNTIME_IMPACTING_SCRIPTS = new Set([
  "scripts/generate-content-registry.mjs",
  "scripts/generate-spec-map.mjs",
  "scripts/validate-content.mjs",
  "scripts/summarize-playwright-results.mjs",
  "scripts/check-playwright-browser.mjs",
  "scripts/run-smoke-shard.mjs",
  "scripts/select-smoke-specs.mjs",
  "scripts/capture-content-screenshots.mjs",
  "scripts/verify.mjs",
  ".github/workflows/ci-guardrails.yml",
]);

const NON_RUNTIME_RE = /^(?:docs\/|\.github\/|\.agents\/|\.devin\/|scripts\/)|\.md$/;

const BROAD_RUNTIME_RE =
  /^(?:package\.json|pnpm-lock\.yaml|next\.config\.|playwright\.config\.|src\/core\/(?:WorldProvider|WorldContext|TavernApp|WorldCanvas|LocalPlayerController)\.)/;

const PATH_SPEC_RULES = [
  { pattern: /^party\/volleyball\.ts$|^src\/content\/rooms\/beach\/|^src\/sdk\/beachCourt\.ts$/, specs: ["volleyball.spec.ts", "beach-volleyball.spec.ts", "floor.spec.ts"] },
  { pattern: /^party\/handlers\/voice\.ts$|^src\/core\/(?:voice\/|VoiceControl\.tsx$)/, specs: ["voice.spec.ts"] },
  { pattern: /^party\/handlers\/snowballs\.ts$|^src\/core\/Snowball/, specs: ["snowballs.spec.ts"] },
  { pattern: /^party\/weather\.ts$|^src\/sdk\/RoomWeather\.tsx$|^src\/core\/features\/chat\/(?:localWeather|useWeatherCommand)\.ts$/, specs: ["weather.spec.ts", "room-state.spec.ts"] },
  { pattern: /^scripts\/summarize-playwright-results\.mjs$/, specs: ["playwright-summary.spec.ts"] },
  { pattern: /^party\/water-cooler\.ts$|^src\/content\/interactables\/water-cooler\//, specs: ["water-cooler.spec.ts", "room-state.spec.ts"] },
  { pattern: /^party\/snowman\.ts$/, specs: ["snowman.spec.ts"] },
  { pattern: /^party\/cafe-cat\.ts$|^src\/core\/useCafeCat\.ts$/, specs: ["cafe-cat.spec.ts"] },
  { pattern: /^party\/(?:handlers\/)?stickers\.ts$|^src\/core\/Sticker/, specs: ["stickers.spec.ts"] },
  { pattern: /^party\/handlers\/world\/follow\.ts$|^src\/core\/features\/follow\//, specs: ["follow.spec.ts"] },
  { pattern: /^party\/handlers\/chat\.ts$|^src\/core\/features\/chat\//, specs: ["chat-reactions.spec.ts"] },
  { pattern: /^party\/kill-switch\.ts$/, specs: ["kill-switch.spec.ts"] },
  { pattern: /^party\/(?:dispatch\.ts$|handlers\/)/, specs: ["party-dispatch.spec.ts", "room-state.spec.ts", "rate-limits.spec.ts"] },
  { pattern: /^src\/content\/rooms\/skating-rink\//, specs: ["skating.spec.ts", "floor.spec.ts"] },
  { pattern: /^src\/app\/api\/github\/intake\/|^src\/content\/interactables\/idea-intake\/|^src\/sdk\/(?:intake|submitIdea)/, specs: ["intake-api.spec.ts", "intake-factory.spec.ts", "intake-commands.spec.ts", "intake-drop.spec.ts"] },
  { pattern: /^src\/app\/api\/github\/feed\/|^src\/content\/interactables\/(?:world-feed|factory-floor)\/|^src\/content\/rooms\/basement\//, specs: ["basement.spec.ts"] },
  { pattern: /^src\/app\/api\/state\/|^src\/sdk\/usePersistentState\.ts$/, specs: ["state.spec.ts"] },
  { pattern: /^src\/sdk\/(?:gameInput\.ts$|TouchPad\.tsx$)/, specs: ["game-input.spec.ts"] },
  { pattern: /^src\/sdk\/worldClock\.ts$/, specs: ["world-clock.spec.ts"] },
  { pattern: /^src\/core\/features\/notifications\//, specs: ["notifications.spec.ts"] },
  { pattern: /^src\/core\/features\/room-menu\//, specs: ["room-map.spec.ts"] },
  { pattern: /^src\/core\/features\/servings\//, specs: ["serving.spec.ts"] },
  { pattern: /^src\/core\/features\/live-update\//, specs: ["live-update.spec.ts"] },
];

const TEST_SPEC_RE = /^tests\/([^/]+\.spec\.ts)$/;

function normalizePath(p) {
  return String(p || "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

export function isNonRuntimeOnly(changedFiles) {
  const files = changedFiles.map(normalizePath).filter(Boolean);
  if (files.length === 0) return false;
  return files.every((file) => NON_RUNTIME_RE.test(file) && !RUNTIME_IMPACTING_SCRIPTS.has(file));
}

export function selectSmokeSpecs({ changedFiles, availableSpecs, maxSpecs = 12 }) {
  const files = changedFiles.map(normalizePath).filter(Boolean);
  const available = new Set(availableSpecs.map((s) => normalizePath(s).replace(/^tests\//, "")));

  if (files.length === 0) {
    return { specs: [], reason: "empty" };
  }

  if (isNonRuntimeOnly(files)) {
    return { specs: [], reason: "non-runtime-only" };
  }

  // Test-only PR: run only the changed spec file(s) when bounded.
  if (files.every((f) => TEST_SPEC_RE.test(f))) {
    const matched = [];
    for (const file of files) {
      const spec = TEST_SPEC_RE.exec(file)?.[1];
      if (spec && available.has(spec) && !matched.includes(spec)) {
        matched.push(spec);
      }
    }
    if (matched.length >= 1 && matched.length <= maxSpecs) {
      return { specs: matched, reason: "test-only" };
    }
    return { specs: [], reason: "fallback-broad-tests" };
  }

  // Broad runtime/config files fall back to the standard fast subset.
  if (files.some((f) => BROAD_RUNTIME_RE.test(f))) {
    return { specs: [], reason: "fallback-broad-runtime" };
  }

  const selected = new Set();
  let matchedAnyRuntimeRule = false;
  let touchesNonPartyRuntime = false;

  for (const file of files) {
    const testMatch = TEST_SPEC_RE.exec(file);
    if (testMatch) {
      if (available.has(testMatch[1])) {
        selected.add(testMatch[1]);
        matchedAnyRuntimeRule = true;
      }
      continue;
    }

    if (NON_RUNTIME_RE.test(file) && !RUNTIME_IMPACTING_SCRIPTS.has(file)) {
      continue;
    }

    if (!file.startsWith("party/")) {
      touchesNonPartyRuntime = true;
    }

    let fileMatched = false;
    for (const rule of PATH_SPEC_RULES) {
      if (rule.pattern.test(file)) {
        for (const spec of rule.specs) {
          if (available.has(spec)) {
            selected.add(spec);
            fileMatched = true;
            matchedAnyRuntimeRule = true;
          }
        }
      }
    }

    // If a runtime file didn't match any specific rule, fall back to the fast subset
    // so we never silently under-test an unmapped core change.
    if (!fileMatched) {
      return { specs: [], reason: "fallback-unmapped-file" };
    }
  }

  if (!matchedAnyRuntimeRule || selected.size === 0) {
    return { specs: [], reason: "fallback-no-match" };
  }

  // For client/web runtime edits, always include smoke.spec.ts for WebGL boot sanity.
  if (touchesNonPartyRuntime && available.has("smoke.spec.ts")) {
    selected.add("smoke.spec.ts");
  }

  if (selected.size > maxSpecs) {
    return { specs: [], reason: "fallback-exceeds-max" };
  }

  return { specs: [...selected].sort(), reason: "selective" };
}

export function discoverTopLevelSpecs(testsDir = path.join(process.cwd(), "tests")) {
  if (!fs.existsSync(testsDir)) return [];
  return fs
    .readdirSync(testsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".spec.ts"))
    .map((entry) => entry.name)
    .sort();
}

function runCli() {
  const args = process.argv.slice(2);
  let baseSha = "";
  let headSha = "";
  for (const arg of args) {
    if (arg.startsWith("--base=")) baseSha = arg.slice("--base=".length);
    else if (arg.startsWith("--head=")) headSha = arg.slice("--head=".length);
  }

  let changedFiles = [];
  if (baseSha && headSha) {
    const out = execFileSync(
      "git",
      ["-c", "core.quotepath=false", "diff", "--no-renames", "--name-only", `${baseSha}...${headSha}`],
      { encoding: "utf8" },
    );
    changedFiles = out.split(/\r?\n/).filter(Boolean);
  }

  const availableSpecs = discoverTopLevelSpecs();
  const nonRuntimeOnly = isNonRuntimeOnly(changedFiles);
  const selection = selectSmokeSpecs({ changedFiles, availableSpecs });

  const githubOutput = process.env.GITHUB_OUTPUT;
  if (githubOutput) {
    fs.appendFileSync(
      githubOutput,
      `non_runtime_only=${nonRuntimeOnly}\nselective_specs=${selection.specs.join(",")}\nselective_reason=${selection.reason}\n`,
      "utf8",
    );
  }

  console.log(
    JSON.stringify({
      nonRuntimeOnly,
      specs: selection.specs,
      reason: selection.reason,
      changedCount: changedFiles.length,
    }),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli();
}
