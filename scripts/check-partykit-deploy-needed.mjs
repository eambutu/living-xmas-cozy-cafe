#!/usr/bin/env node
// Determines whether main has changes to PartyServer-relevant paths since the
// last successful PartyServer Worker deployment, and records the exact deployed
// commit SHA via GitHub Deployments. Uses only Node built-ins so it can run on
// scheduled workflow checks before pnpm install.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PARTYKIT_DEPLOY_PATHS = [
  "party/**",
  "wrangler.toml",
  "package.json",
  "pnpm-lock.yaml",
  "src/core/avatars/catalog.ts",
  "src/core/avatars/emotes.ts",
  "src/core/avatars/outfits.ts",
  "src/content/**",
  "scripts/generate-content-registry.mjs",
];

export const DEFAULT_DEPLOY_ENVIRONMENT = "partykit-worker";

const EXACT_PATHS = new Set(PARTYKIT_DEPLOY_PATHS.filter((path) => !path.endsWith("/**")));
const PREFIX_PATHS = PARTYKIT_DEPLOY_PATHS.filter((path) => path.endsWith("/**"))
  .map((path) => path.slice(0, -2));

export function isRelevantPartykitPath(filePath) {
  if (typeof filePath !== "string") return false;
  const normalized = filePath.trim().replaceAll("\\", "/").replace(/^\.\//, "");
  if (!normalized) return false;
  if (EXACT_PATHS.has(normalized)) return true;
  return PREFIX_PATHS.some((prefix) => normalized.startsWith(prefix));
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
      reason: "no previous successful deployment found",
      matchedFiles: [],
    };
  }
  if (lastDeployedSha === headSha) {
    return {
      shouldDeploy: false,
      reason: "HEAD matches last successful deployment",
      matchedFiles: [],
    };
  }
  if (!commitReachable) {
    return {
      shouldDeploy: true,
      reason: "last successful deployment SHA is not reachable in local git history",
      matchedFiles: [],
    };
  }
  const matchedFiles = changedFiles.filter(isRelevantPartykitPath);
  if (matchedFiles.length > 0) {
    return {
      shouldDeploy: true,
      reason: `${matchedFiles.length} relevant path(s) changed since last successful deployment`,
      matchedFiles,
    };
  }
  return {
    shouldDeploy: false,
    reason: "no relevant paths changed since last successful deployment",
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

function buildGithubHeaders(token, hasJsonBody = false) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (hasJsonBody) {
    headers["Content-Type"] = "application/json";
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function githubJson(url, { method = "GET", token, body, fetchImpl = fetch }) {
  const response = await fetchImpl(url, {
    method,
    headers: buildGithubHeaders(token, body !== undefined),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `GitHub API ${method} ${url} failed (${response.status} ${response.statusText}): ${text.slice(0, 300)}`,
    );
  }
  return response.json();
}

export async function fetchLastSuccessfulDeploymentSha({
  repository,
  token,
  environment = DEFAULT_DEPLOY_ENVIRONMENT,
  apiUrl = process.env.GITHUB_API_URL || "https://api.github.com",
  fetchImpl = fetch,
}) {
  if (!repository || !repository.includes("/")) {
    throw new Error("GITHUB_REPOSITORY (owner/repo) is required to query deployments.");
  }
  const base = apiUrl.replace(/\/$/, "");
  const deployments = await githubJson(
    `${base}/repos/${repository}/deployments?environment=${encodeURIComponent(environment)}&per_page=10`,
    { token, fetchImpl },
  );
  if (!Array.isArray(deployments)) return null;

  for (const deployment of deployments) {
    if (!deployment || typeof deployment.id !== "number") continue;
    if (typeof deployment.sha !== "string" || deployment.sha.length === 0) continue;
    const statuses = await githubJson(
      `${base}/repos/${repository}/deployments/${deployment.id}/statuses?per_page=1`,
      { token, fetchImpl },
    );
    if (Array.isArray(statuses) && statuses[0]?.state === "success") {
      return deployment.sha;
    }
  }
  return null;
}

export async function recordPartykitDeployment({
  repository,
  token,
  sha,
  environment = DEFAULT_DEPLOY_ENVIRONMENT,
  apiUrl = process.env.GITHUB_API_URL || "https://api.github.com",
  fetchImpl = fetch,
}) {
  if (!repository || !repository.includes("/")) {
    throw new Error("GITHUB_REPOSITORY (owner/repo) is required to record a deployment.");
  }
  if (!sha) {
    throw new Error("Commit SHA is required to record a deployment.");
  }
  const base = apiUrl.replace(/\/$/, "");
  const deployment = await githubJson(`${base}/repos/${repository}/deployments`, {
    method: "POST",
    token,
    fetchImpl,
    body: {
      ref: sha,
      environment,
      auto_merge: false,
      required_contexts: [],
      description: "PartyServer Worker deploy",
    },
  });
  await githubJson(
    `${base}/repos/${repository}/deployments/${deployment.id}/statuses`,
    {
      method: "POST",
      token,
      fetchImpl,
      body: {
        state: "success",
        environment,
        description: "PartyServer Worker deployed",
      },
    },
  );
  return { id: deployment.id, sha: deployment.sha || sha };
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
    recordDeploy: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--json") {
      args.json = true;
    } else if (arg === "--record-deploy") {
      args.recordDeploy = true;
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
  const environment = process.env.DEPLOY_ENVIRONMENT || DEFAULT_DEPLOY_ENVIRONMENT;

  if (args.recordDeploy) {
    const recorded = await recordPartykitDeployment({
      repository: process.env.GITHUB_REPOSITORY,
      token: process.env.GITHUB_TOKEN,
      sha: headSha,
      environment,
    });
    console.log(
      `[partykit-deploy-check] recorded deployment #${recorded.id} (${environment}) at ${recorded.sha}`,
    );
    return;
  }

  let lastDeployedSha;
  if (args.hasLastShaFlag) {
    lastDeployedSha = args.lastSha || null;
  } else {
    lastDeployedSha = await fetchLastSuccessfulDeploymentSha({
      repository: process.env.GITHUB_REPOSITORY,
      token: process.env.GITHUB_TOKEN,
      environment,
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
