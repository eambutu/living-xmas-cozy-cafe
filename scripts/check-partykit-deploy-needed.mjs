#!/usr/bin/env node
// Determines whether main has changes to PartyServer-relevant paths since the
// last successful deploy-partykit.yml run. Uses only Node built-ins so it can
// run on scheduled workflow checks before pnpm install.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PARTYKIT_DEPLOY_PATHS = [
  "party/**",
  "wrangler.toml",
  "src/content/**",
  "scripts/generate-content-registry.mjs",
];

const EXACT_PATHS = new Set(["wrangler.toml", "scripts/generate-content-registry.mjs"]);
const PREFIX_PATHS = ["party/", "src/content/"];

export function isRelevantPartykitPath(filePath) {
  if (typeof filePath !== "string") return false;
  const normalized = filePath.trim().replaceAll("\\", "/").replace(/^\.\//, "");
  if (!normalized) return false;
  if (EXACT_PATHS.has(normalized)) return true;
  return PREFIX_PATHS.some((prefix) => normalized.startsWith(prefix));
}

export function selectLastSuccessfulRunSha(runs, { currentRunId, branch = "main" } = {}) {
  if (!Array.isArray(runs)) return null;
  const currentId = currentRunId == null ? null : String(currentRunId);
  for (const run of runs) {
    if (!run || typeof run !== "object") continue;
    if (currentId !== null && String(run.id) === currentId) continue;
    if (run.status !== "completed" || run.conclusion !== "success") continue;
    if (run.head_branch !== branch) continue;
    if (typeof run.head_sha === "string" && run.head_sha.length > 0) {
      return run.head_sha;
    }
  }
  return null;
}

export function evaluateDeployNeeded({
  headSha,
  lastDeployedSha,
  changedFiles = [],
  commitReachable = true,
}) {
  if (!lastDeployedSha) {
    return {
      shouldDeploy: true,
      reason: "no previous successful deploy run found",
      matchedFiles: [],
    };
  }
  if (lastDeployedSha === headSha) {
    return {
      shouldDeploy: false,
      reason: "HEAD matches last successful deploy run",
      matchedFiles: [],
    };
  }
  if (!commitReachable) {
    return {
      shouldDeploy: true,
      reason: "last successful deploy SHA is not reachable in local git history",
      matchedFiles: [],
    };
  }
  const matchedFiles = changedFiles.filter(isRelevantPartykitPath);
  if (matchedFiles.length > 0) {
    return {
      shouldDeploy: true,
      reason: `${matchedFiles.length} relevant path(s) changed since last successful deploy`,
      matchedFiles,
    };
  }
  return {
    shouldDeploy: false,
    reason: "no relevant paths changed since last successful deploy",
    matchedFiles: [],
  };
}

export function getHeadSha(cwd = process.cwd()) {
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd,
    encoding: "utf8",
  }).trim();
}

export function getChangedFilesBetween(baseSha, headSha, cwd = process.cwd()) {
  try {
    execFileSync("git", ["cat-file", "-e", `${baseSha}^{commit}`], {
      cwd,
      stdio: "ignore",
    });
  } catch {
    return { reachable: false, changedFiles: [] };
  }

  const output = execFileSync("git", ["diff", "--name-only", "-z", baseSha, headSha], {
    cwd,
    encoding: "utf8",
  });
  const changedFiles = output
    .split("\0")
    .map((line) => line.trim())
    .filter(Boolean);
  return { reachable: true, changedFiles };
}

export async function fetchLastSuccessfulRunSha({
  repository,
  token,
  workflowFile = "deploy-partykit.yml",
  branch = "main",
  currentRunId,
  apiUrl = process.env.GITHUB_API_URL || "https://api.github.com",
  fetchImpl = fetch,
}) {
  if (!repository || !repository.includes("/")) {
    throw new Error("GITHUB_REPOSITORY (owner/repo) is required to query workflow runs.");
  }
  const url = `${apiUrl.replace(/\/$/, "")}/repos/${repository}/actions/workflows/${encodeURIComponent(workflowFile)}/runs?branch=${encodeURIComponent(branch)}&status=success&per_page=10`;
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetchImpl(url, { headers });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `GitHub API request failed (${response.status} ${response.statusText}): ${body.slice(0, 300)}`,
    );
  }
  const data = await response.json();
  return selectLastSuccessfulRunSha(data.workflow_runs, { currentRunId, branch });
}

function parseArgs(argv) {
  const args = {
    cwd: process.cwd(),
    head: null,
    lastSha: null,
    hasLastShaFlag: false,
    githubOutput: process.env.GITHUB_OUTPUT || null,
    dryRun: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--json") {
      args.json = true;
    } else if (arg === "--cwd" && argv[i + 1]) {
      args.cwd = resolve(argv[++i]);
    } else if (arg === "--head" && argv[i + 1]) {
      args.head = argv[++i];
    } else if (arg === "--last-sha") {
      args.hasLastShaFlag = true;
      args.lastSha = argv[i + 1] ?? "";
      i += 1;
    } else if (arg === "--github-output" && argv[i + 1]) {
      args.githubOutput = argv[++i];
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

function writeGithubOutput(outputPath, values) {
  if (!outputPath) return;
  const lines = Object.entries(values).map(([key, value]) => `${key}=${value}`);
  appendFileSync(outputPath, `${lines.join("\n")}\n`, "utf8");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const headSha = args.head || getHeadSha(args.cwd);

  let lastDeployedSha;
  if (args.hasLastShaFlag) {
    lastDeployedSha = args.lastSha || null;
  } else {
    lastDeployedSha = await fetchLastSuccessfulRunSha({
      repository: process.env.GITHUB_REPOSITORY,
      token: process.env.GITHUB_TOKEN,
      workflowFile: process.env.WORKFLOW_FILE || "deploy-partykit.yml",
      branch: process.env.TARGET_BRANCH || "main",
      currentRunId: process.env.GITHUB_RUN_ID,
    });
  }

  let result;
  if (!lastDeployedSha || lastDeployedSha === headSha) {
    result = evaluateDeployNeeded({ headSha, lastDeployedSha });
  } else {
    const { reachable, changedFiles } = getChangedFilesBetween(
      lastDeployedSha,
      headSha,
      args.cwd,
    );
    result = evaluateDeployNeeded({
      headSha,
      lastDeployedSha,
      changedFiles,
      commitReachable: reachable,
    });
  }

  if (!args.dryRun && args.githubOutput) {
    writeGithubOutput(args.githubOutput, {
      should_deploy: String(result.shouldDeploy),
      head_sha: headSha,
      last_deployed_sha: lastDeployedSha ?? "",
    });
  }

  if (args.json) {
    console.log(
      JSON.stringify({
        headSha,
        lastDeployedSha,
        ...result,
      }),
    );
    return;
  }

  console.log(
    `[partykit-deploy-check] should_deploy=${result.shouldDeploy} (${result.reason})`,
  );
  console.log(
    `[partykit-deploy-check] head=${headSha} last_deployed=${lastDeployedSha ?? "none"}`,
  );
  if (result.matchedFiles.length > 0) {
    console.log(`[partykit-deploy-check] matched files: ${result.matchedFiles.join(", ")}`);
  }
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main().catch((err) => {
    console.error(`[partykit-deploy-check] ERROR: ${err.message}`);
    process.exit(1);
  });
}
