#!/usr/bin/env node
// Vercel ignoreCommand script (exit 0 = skip build, exit 1 = run build).
// Skips PR/preview builds and production commits that do not affect the Next.js
// web bundle. Uses only Node built-ins so it runs before pnpm install.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEPLOY_BRANCHES = new Set(["main", "production"]);

export const VERCEL_BUILD_PATHS = [
  "src/**",
  "public/**",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "next.config.*",
  "tsconfig.json",
  "postcss.config.*",
  "tailwind.config.*",
  "vercel.json",
  "scripts/generate-content-registry.mjs",
  "scripts/validate-content.mjs",
  "scripts/check-mobile-parity.mjs",
  // Shared party modules imported directly by src/
  "party/protocol.ts",
  "party/protocol/**",
  "party/arcade-layout.ts",
  "party/cafe-cat.ts",
  "party/candles.ts",
  "party/disco-ball.ts",
  "party/hearth.ts",
  "party/hockey.ts",
  "party/mentions.ts",
  "party/moderation-token.ts",
  "party/servings.ts",
  "party/snowman.ts",
  "party/stickers.ts",
  "party/tavern-layout.ts",
  "party/volleyball.ts",
  "party/water-cooler.ts",
  "party/weather.ts",
];

const EXACT_PATHS = new Set(
  VERCEL_BUILD_PATHS.filter((p) => !p.endsWith("/**") && !p.endsWith(".*")),
);
const PREFIX_PATHS = VERCEL_BUILD_PATHS.filter((p) => p.endsWith("/**")).map((p) =>
  p.slice(0, -2),
);
const ROOT_EXT_PREFIXES = VERCEL_BUILD_PATHS.filter((p) => p.endsWith(".*")).map((p) =>
  p.slice(0, -1),
);

export function isRelevantVercelBuildPath(filePath) {
  if (typeof filePath !== "string") return false;
  const normalized = filePath.trim().replaceAll("\\", "/").replace(/^\.\//, "");
  if (!normalized) return false;
  if (EXACT_PATHS.has(normalized)) return true;
  if (PREFIX_PATHS.some((prefix) => normalized.startsWith(prefix))) return true;
  return ROOT_EXT_PREFIXES.some(
    (prefix) =>
      normalized.startsWith(prefix) &&
      normalized.length > prefix.length &&
      !normalized.slice(prefix.length).includes("/"),
  );
}

export function evaluateVercelBuildNeeded({
  vercelEnv,
  commitRef,
  commitSha,
  previousSha,
  changedFiles = [],
  commitReachable = true,
}) {
  const envName = typeof vercelEnv === "string" ? vercelEnv.trim() : "";
  const ref = typeof commitRef === "string" ? commitRef.trim() : "";

  if (envName && envName !== "production") {
    return {
      shouldBuild: false,
      reason: `skipping non-production Vercel environment (${envName})`,
      matchedFiles: [],
    };
  }

  if (ref ? !DEPLOY_BRANCHES.has(ref) : envName !== "production") {
    return {
      shouldBuild: false,
      reason: `skipping non-deploy branch (${ref || "unset"})`,
      matchedFiles: [],
    };
  }

  const targetLabel = ref || "production";

  if (!previousSha) {
    return {
      shouldBuild: true,
      reason: "no previous deployment SHA available",
      matchedFiles: [],
    };
  }

  if (!commitSha) {
    return {
      shouldBuild: true,
      reason: "current commit SHA unavailable",
      matchedFiles: [],
    };
  }

  if (previousSha === commitSha) {
    return {
      shouldBuild: true,
      reason: "commit SHA matches previous deployment (manual redeploy)",
      matchedFiles: [],
    };
  }

  if (!commitReachable) {
    return {
      shouldBuild: true,
      reason: "deployment SHAs are not reachable in local git history",
      matchedFiles: [],
    };
  }

  const matchedFiles = changedFiles.filter(isRelevantVercelBuildPath);
  if (matchedFiles.length > 0) {
    return {
      shouldBuild: true,
      reason: `${matchedFiles.length} web-build path(s) changed on ${targetLabel}`,
      matchedFiles,
    };
  }

  return {
    shouldBuild: false,
    reason: `no web-build paths changed on ${targetLabel}`,
    matchedFiles: [],
  };
}

export function getHeadSha(cwd = process.cwd()) {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

export function getChangedFilesBetween(baseSha, headSha, cwd = process.cwd()) {
  if (!baseSha || !headSha || baseSha.startsWith("-") || headSha.startsWith("-")) {
    return { reachable: false, changedFiles: [] };
  }
  try {
    execFileSync("git", ["cat-file", "-e", `${baseSha}^{commit}`], {
      cwd,
      stdio: "ignore",
    });
    execFileSync("git", ["cat-file", "-e", `${headSha}^{commit}`], {
      cwd,
      stdio: "ignore",
    });
    const output = execFileSync(
      "git",
      ["diff", "--no-renames", "--name-only", "-z", baseSha, headSha],
      {
        cwd,
        encoding: "utf8",
      },
    );
    const changedFiles = output
      .split("\0")
      .map((line) => line.trim())
      .filter(Boolean);
    return { reachable: true, changedFiles };
  } catch {
    return { reachable: false, changedFiles: [] };
  }
}

function parseArgs(argv) {
  const args = {
    cwd: process.cwd(),
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") {
      args.json = true;
    } else if (arg === "--cwd" && argv[i + 1]) {
      args.cwd = resolve(argv[++i]);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const vercelEnv = (process.env.VERCEL_ENV || "").trim();
  const commitRef = (process.env.VERCEL_GIT_COMMIT_REF || "").trim();
  const previousSha = (process.env.VERCEL_GIT_PREVIOUS_SHA || "").trim();

  // Short-circuit before running git for preview environments and non-deploy branches.
  const isNonProductionEnv = Boolean(vercelEnv && vercelEnv !== "production");
  const isDisallowedBranch = commitRef
    ? !DEPLOY_BRANCHES.has(commitRef)
    : vercelEnv !== "production";
  if (isNonProductionEnv || isDisallowedBranch) {
    const result = evaluateVercelBuildNeeded({ vercelEnv, commitRef });
    if (args.json) {
      console.log(JSON.stringify({ vercelEnv, commitRef, ...result }));
    } else {
      console.log(`[vercel-ignore-build] skip (${result.reason})`);
    }
    process.exit(0);
  }

  const commitSha = (process.env.VERCEL_GIT_COMMIT_SHA || "").trim() || getHeadSha(args.cwd);

  let result;
  if (!previousSha || !commitSha || previousSha === commitSha) {
    result = evaluateVercelBuildNeeded({
      vercelEnv,
      commitRef,
      commitSha,
      previousSha,
    });
  } else {
    const { reachable, changedFiles } = getChangedFilesBetween(
      previousSha,
      commitSha,
      args.cwd,
    );
    result = evaluateVercelBuildNeeded({
      vercelEnv,
      commitRef,
      commitSha,
      previousSha,
      changedFiles,
      commitReachable: reachable,
    });
  }

  if (args.json) {
    console.log(
      JSON.stringify({
        vercelEnv,
        commitRef,
        commitSha,
        previousSha,
        ...result,
      }),
    );
  } else {
    const action = result.shouldBuild ? "build" : "skip";
    console.log(`[vercel-ignore-build] ${action} (${result.reason})`);
    if (result.matchedFiles.length > 0) {
      console.log(`[vercel-ignore-build] matched files: ${result.matchedFiles.join(", ")}`);
    }
  }

  // Vercel ignoreCommand contract: exit 0 = skip build, exit 1 = proceed with build.
  process.exit(result.shouldBuild ? 1 : 0);
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  try {
    main();
  } catch (err) {
    console.error(`[vercel-ignore-build] ERROR: ${err.message}`);
    process.exit(1);
  }
}
