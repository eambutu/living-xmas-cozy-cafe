#!/usr/bin/env node
// Promotes `main` -> `production` on a synchronized 15-minute release train so
// Vercel Production and PartyServer Worker deploy the exact same commit SHA,
// skipping no-op PartyServer deploys. Uses only Node built-ins so scheduled
// runs finish quickly without pnpm install.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DEPLOY_ENVIRONMENT,
  evaluateDeployNeeded,
  fetchLastSuccessfulDeploymentSha,
  getChangedFilesBetween,
  isRelevantPartykitPath,
} from "./check-partykit-deploy-needed.mjs";

export const DEFAULT_SOURCE_BRANCH = "main";
export const DEFAULT_TARGET_BRANCH = "production";
export const CI_WORKFLOW_ID = "ci-guardrails.yml";
export const PARTYKIT_WORKFLOW_ID = "deploy-partykit.yml";

export function planReleasePromotion({
  mainSha,
  productionSha,
  productionIsAncestor = true,
}) {
  if (!mainSha) {
    throw new Error("Source branch SHA is required to plan a release promotion.");
  }
  if (!productionSha) {
    return {
      action: "create",
      promoted: true,
      targetSha: mainSha,
      reason: "target branch does not exist yet; creating at source branch SHA",
    };
  }
  if (productionSha === mainSha) {
    return {
      action: "noop",
      promoted: false,
      targetSha: productionSha,
      reason: "target branch already matches source branch",
    };
  }
  if (!productionIsAncestor) {
    return {
      action: "diverged",
      promoted: false,
      targetSha: productionSha,
      reason:
        "target branch is not an ancestor of source branch; refusing non-fast-forward promotion",
    };
  }
  return {
    action: "fast-forward",
    promoted: true,
    targetSha: mainSha,
    reason: "fast-forwarding target branch to source branch",
  };
}

export function planPostPromotionDispatches({
  promotion,
  hasAppToken = false,
  partykitDecision,
  promotionTouchesPartykit = false,
  forcePartykitDeploy = false,
}) {
  const promoted = Boolean(promotion?.promoted);
  const partykitShouldDeploy = Boolean(partykitDecision?.shouldDeploy);

  // GitHub App pushes emit push events that trigger ci-guardrails.yml and
  // deploy-partykit.yml (when push paths match); GITHUB_TOKEN pushes do not.
  const dispatchCi = promoted && !hasAppToken;
  const pushWillDeployPartykit =
    promoted && hasAppToken && promotionTouchesPartykit && partykitShouldDeploy;

  let dispatchPartykit = false;
  let partykitForce = false;
  let partykitReason = partykitDecision?.reason || "no PartyServer deploy needed";

  if (forcePartykitDeploy && !pushWillDeployPartykit) {
    dispatchPartykit = true;
    partykitForce = true;
    partykitReason = "forced PartyServer deploy requested";
  } else if (partykitShouldDeploy && !pushWillDeployPartykit) {
    dispatchPartykit = true;
    partykitForce = false;
    partykitReason = promoted
      ? `${partykitDecision.reason} (dispatching after promotion)`
      : `${partykitDecision.reason} (catch-up deploy on target branch)`;
  } else if (pushWillDeployPartykit) {
    partykitReason = "push event on target branch will trigger PartyServer deploy";
  }

  return {
    dispatchCi,
    dispatchPartykit,
    partykitForce,
    pushWillDeployPartykit,
    partykitReason,
  };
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

async function githubRequest(
  url,
  { method = "GET", token, body, allow404 = false, fetchImpl = fetch } = {},
) {
  const response = await fetchImpl(url, {
    method,
    headers: buildGithubHeaders(token, body !== undefined),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (allow404 && response.status === 404) {
    return null;
  }
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `GitHub API ${method} ${url} failed (${response.status} ${response.statusText}): ${text.slice(0, 300)}`,
    );
  }
  if (response.status === 204) {
    return null;
  }
  return response.json();
}

export async function getBranchSha({
  repository,
  token,
  branch,
  apiUrl = process.env.GITHUB_API_URL || "https://api.github.com",
  fetchImpl = fetch,
}) {
  if (!repository || !repository.includes("/")) {
    throw new Error("GITHUB_REPOSITORY (owner/repo) is required.");
  }
  const base = apiUrl.replace(/\/$/, "");
  const data = await githubRequest(
    `${base}/repos/${repository}/git/ref/heads/${encodeURIComponent(branch)}`,
    { token, allow404: true, fetchImpl },
  );
  return data?.object?.sha ?? null;
}

export async function createBranchRef({
  repository,
  token,
  branch,
  sha,
  apiUrl = process.env.GITHUB_API_URL || "https://api.github.com",
  fetchImpl = fetch,
}) {
  const base = apiUrl.replace(/\/$/, "");
  return githubRequest(`${base}/repos/${repository}/git/refs`, {
    method: "POST",
    token,
    fetchImpl,
    body: {
      ref: `refs/heads/${branch}`,
      sha,
    },
  });
}

export async function fastForwardBranchRef({
  repository,
  token,
  branch,
  sha,
  apiUrl = process.env.GITHUB_API_URL || "https://api.github.com",
  fetchImpl = fetch,
}) {
  const base = apiUrl.replace(/\/$/, "");
  return githubRequest(
    `${base}/repos/${repository}/git/refs/heads/${encodeURIComponent(branch)}`,
    {
      method: "PATCH",
      token,
      fetchImpl,
      body: {
        sha,
        force: false,
      },
    },
  );
}

export async function dispatchWorkflow({
  repository,
  token,
  workflowId,
  ref,
  inputs,
  apiUrl = process.env.GITHUB_API_URL || "https://api.github.com",
  fetchImpl = fetch,
}) {
  const base = apiUrl.replace(/\/$/, "");
  const body = inputs && Object.keys(inputs).length > 0 ? { ref, inputs } : { ref };
  await githubRequest(
    `${base}/repos/${repository}/actions/workflows/${encodeURIComponent(workflowId)}/dispatches`,
    {
      method: "POST",
      token,
      fetchImpl,
      body,
    },
  );
}

export function hasCommitLocal(sha, cwd = process.cwd()) {
  try {
    execFileSync("git", ["cat-file", "-e", `${sha}^{commit}`], {
      cwd,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

export function ensureCommitLocal(sha, cwd = process.cwd()) {
  if (!sha) return false;
  if (hasCommitLocal(sha, cwd)) return true;
  try {
    execFileSync("git", ["fetch", "--no-tags", "origin", sha], {
      cwd,
      stdio: "ignore",
    });
  } catch {
    // Fall through and let caller inspect reachability
  }
  return hasCommitLocal(sha, cwd);
}

export function isAncestorCommit(ancestorSha, descendantSha, cwd = process.cwd()) {
  if (!ancestorSha || !descendantSha) return false;
  if (ancestorSha === descendantSha) return true;
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", ancestorSha, descendantSha], {
      cwd,
      stdio: "ignore",
    });
    return true;
  } catch (err) {
    if (err && typeof err.status === "number" && err.status === 1) {
      return false;
    }
    throw err;
  }
}

function writeGithubOutput(outputPath, values) {
  if (!outputPath) return;
  const lines = Object.entries(values).map(([key, value]) => `${key}=${value}`);
  appendFileSync(outputPath, `${lines.join("\n")}\n`, "utf8");
}

function parseBool(value) {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return false;
  return value.trim().toLowerCase() === "true";
}

export async function runReleaseTrain({
  repository = process.env.GITHUB_REPOSITORY,
  token = process.env.GITHUB_TOKEN,
  hasAppToken = parseBool(process.env.HAS_APP_TOKEN),
  sourceBranch = process.env.SOURCE_BRANCH || DEFAULT_SOURCE_BRANCH,
  targetBranch = process.env.TARGET_BRANCH || DEFAULT_TARGET_BRANCH,
  environment = process.env.DEPLOY_ENVIRONMENT || DEFAULT_DEPLOY_ENVIRONMENT,
  dryRun = parseBool(process.env.DRY_RUN),
  forcePartykitDeploy = parseBool(process.env.FORCE_PARTYKIT_DEPLOY),
  cwd = process.cwd(),
  apiUrl = process.env.GITHUB_API_URL || "https://api.github.com",
  githubOutput = process.env.GITHUB_OUTPUT || null,
  fetchImpl = fetch,
  ensureCommitImpl = ensureCommitLocal,
  isAncestorImpl = isAncestorCommit,
  getChangedFilesImpl = getChangedFilesBetween,
} = {}) {
  const mainSha = await getBranchSha({
    repository,
    token,
    branch: sourceBranch,
    apiUrl,
    fetchImpl,
  });
  if (!mainSha) {
    throw new Error(`Source branch '${sourceBranch}' was not found in ${repository}.`);
  }

  const productionSha = await getBranchSha({
    repository,
    token,
    branch: targetBranch,
    apiUrl,
    fetchImpl,
  });

  ensureCommitImpl(mainSha, cwd);
  let productionIsAncestor = true;
  if (productionSha && productionSha !== mainSha) {
    const prodReachable = ensureCommitImpl(productionSha, cwd);
    productionIsAncestor = prodReachable
      ? isAncestorImpl(productionSha, mainSha, cwd)
      : false;
  }

  const promotion = planReleasePromotion({
    mainSha,
    productionSha,
    productionIsAncestor,
  });

  if (promotion.action === "diverged") {
    throw new Error(
      `${targetBranch} (${productionSha}) has diverged from ${sourceBranch} (${mainSha}); refusing non-fast-forward promotion.`,
    );
  }

  if (promotion.promoted && !dryRun) {
    if (promotion.action === "create") {
      await createBranchRef({
        repository,
        token,
        branch: targetBranch,
        sha: promotion.targetSha,
        apiUrl,
        fetchImpl,
      });
    } else {
      await fastForwardBranchRef({
        repository,
        token,
        branch: targetBranch,
        sha: promotion.targetSha,
        apiUrl,
        fetchImpl,
      });
    }
  }

  let promotionTouchesPartykit = false;
  if (promotion.promoted) {
    if (!productionSha) {
      promotionTouchesPartykit = true;
    } else {
      const promoDiff = getChangedFilesImpl(productionSha, promotion.targetSha, cwd);
      promotionTouchesPartykit =
        !promoDiff.reachable || promoDiff.changedFiles.some(isRelevantPartykitPath);
    }
  }

  const lastDeployedSha = await fetchLastSuccessfulDeploymentSha({
    repository,
    token,
    environment,
    apiUrl,
    fetchImpl,
  });

  let partykitDecision;
  if (!lastDeployedSha || lastDeployedSha === promotion.targetSha) {
    partykitDecision = evaluateDeployNeeded({
      headSha: promotion.targetSha,
      lastDeployedSha,
    });
  } else {
    ensureCommitImpl(lastDeployedSha, cwd);
    const { reachable, changedFiles } = getChangedFilesImpl(
      lastDeployedSha,
      promotion.targetSha,
      cwd,
    );
    partykitDecision = evaluateDeployNeeded({
      headSha: promotion.targetSha,
      lastDeployedSha,
      changedFiles,
      commitReachable: reachable,
    });
  }

  const dispatches = planPostPromotionDispatches({
    promotion,
    hasAppToken,
    partykitDecision,
    promotionTouchesPartykit,
    forcePartykitDeploy,
  });

  if (!dryRun) {
    if (dispatches.dispatchCi) {
      await dispatchWorkflow({
        repository,
        token,
        workflowId: CI_WORKFLOW_ID,
        ref: targetBranch,
        apiUrl,
        fetchImpl,
      });
    }
    if (dispatches.dispatchPartykit) {
      await dispatchWorkflow({
        repository,
        token,
        workflowId: PARTYKIT_WORKFLOW_ID,
        ref: targetBranch,
        inputs: dispatches.partykitForce ? { force: "true" } : undefined,
        apiUrl,
        fetchImpl,
      });
    }
  }

  const summary = {
    sourceBranch,
    targetBranch,
    mainSha,
    previousProductionSha: productionSha,
    targetSha: promotion.targetSha,
    action: promotion.action,
    promoted: promotion.promoted,
    dryRun,
    lastDeployedSha,
    partykitShouldDeploy: partykitDecision.shouldDeploy,
    partykitMatchedFiles: partykitDecision.matchedFiles,
    ...dispatches,
  };

  if (githubOutput) {
    writeGithubOutput(githubOutput, {
      promoted: String(summary.promoted),
      action: summary.action,
      target_sha: summary.targetSha,
      previous_production_sha: summary.previousProductionSha ?? "",
      dispatch_ci: String(summary.dispatchCi),
      dispatch_partykit: String(summary.dispatchPartykit),
      partykit_should_deploy: String(summary.partykitShouldDeploy),
    });
  }

  return summary;
}

function parseArgs(argv) {
  const args = {
    cwd: process.cwd(),
    dryRun: parseBool(process.env.DRY_RUN),
    forcePartykitDeploy: parseBool(process.env.FORCE_PARTYKIT_DEPLOY),
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--force-partykit-deploy") {
      args.forcePartykitDeploy = true;
    } else if (arg === "--json") {
      args.json = true;
    } else if (arg === "--cwd" && argv[i + 1]) {
      args.cwd = resolve(argv[++i]);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const summary = await runReleaseTrain({
    cwd: args.cwd,
    dryRun: args.dryRun,
    forcePartykitDeploy: args.forcePartykitDeploy,
  });

  if (args.json) {
    console.log(JSON.stringify(summary));
    return;
  }

  const mode = summary.dryRun ? " (dry-run)" : "";
  console.log(
    `[release-train]${mode} action=${summary.action} promoted=${summary.promoted} ${summary.targetBranch}=${summary.targetSha} (prev=${summary.previousProductionSha ?? "none"})`,
  );
  console.log(
    `[release-train]${mode} dispatch_ci=${summary.dispatchCi} dispatch_partykit=${summary.dispatchPartykit} (${summary.partykitReason})`,
  );
  if (summary.partykitMatchedFiles.length > 0) {
    console.log(
      `[release-train] PartyServer matched files: ${summary.partykitMatchedFiles.join(", ")}`,
    );
  }
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main().catch((err) => {
    console.error(`[release-train] ERROR: ${err.message}`);
    process.exit(1);
  });
}
