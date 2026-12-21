const MAIN = "Devin Review";
const COZY = "Devin Review / Cozy Vibe & Safety";
const analysis = /^(?:Completed analysis in (?:\d+m )?\d+s|No findings left on this commit|Devin fixed (?:the finding|all [1-9]\d* findings))$/;
const findings = /^(?:No findings|All [1-9]\d* findings? resolved)$/;

function isReview(name) {
  return name === MAIN || name?.startsWith("Devin Review /");
}

// A green transport status alone can also mean that analysis never ran.
function reviewBlocker(statuses, runs, prUrl) {
  const completed = new Set();
  const evidence = [];
  // listCommitStatusesForRef is newest first, including superseded attempts.
  const seen = new Set();
  for (const status of statuses) {
    const name = status.context;
    if (!isReview(name) || seen.has(name)) continue;
    seen.add(name);
    evidence.push({
      name,
      success: status.state === "success" && status.creator?.login === "devin-ai-integration[bot]",
      url: status.target_url,
      result: status.description,
    });
  }
  for (const run of runs) {
    if (!isReview(run.name)) continue;
    evidence.push({
      name: run.name,
      success: run.status === "completed" && run.conclusion === "success" &&
        run.app?.slug === "devin-ai-integration" &&
        !/skip|not (?:run|reviewed)|inconclusive|unresolved|pending|limit reached/i.test(
          [run.output?.summary, run.output?.text].join(" "),
        ),
      url: run.details_url,
      result: run.output?.title,
    });
  }
  for (const { name, success, url, result } of evidence) {
    const pattern = name === MAIN ? analysis : findings;
    if (!success || url?.split(/[?#]/)[0] !== prUrl || !pattern.test(result)) {
      return name + " is not confirmed complete";
    }
    completed.add(name);
  }
  for (const name of [MAIN, COZY]) {
    if (!completed.has(name)) return name + " is missing";
  }
  return null;
}

async function mergeBlocker(github, { owner, repo }, number, ref, contentOnly) {
  const params = { owner, repo, ref, per_page: 100 };
  const runs = await github.paginate(github.rest.checks.listForRef, { ...params, filter: "latest" });
  const ci = runs.filter((run) =>
    ["path-guardrail", "fast-checks", "build", "smoke-test", "smoke-test-content", "build-and-smoke"].includes(run.name),
  );
  if (ci.some((run) => run.status !== "completed" || !["success", "skipped"].includes(run.conclusion)) ||
      !ci.some((run) => run.name === "build-and-smoke" && run.conclusion === "success")) {
    return "CI Guardrails has not cleanly completed";
  }
  if (contentOnly && !runs.some((run) =>
    run.name === "roadmap-issue" && run.status === "completed" && run.conclusion === "success"
  )) return "roadmap-issue has not passed";

  const statuses = await github.paginate(github.rest.repos.listCommitStatusesForRef, params);
  return reviewBlocker(statuses, runs, `https://app.devin.ai/review/${owner}/${repo}/pull/${number}`);
}

const VERCEL_AUTH_RE = /^Authorization required to deploy\.?$/i;

function isVercelAuthStatus(status) {
  return (
    (status.context === "Vercel" || status.context?.startsWith("Vercel ")) &&
    status.creator?.login === "vercel[bot]" &&
    status.state === "failure" &&
    VERCEL_AUTH_RE.test((status.description || "").trim())
  );
}

function isVercelAuthRun(run) {
  const title = (run.output?.title || "").trim();
  const summary = (run.output?.summary || "").trim();
  return (
    (run.name === "Vercel" || run.name?.startsWith("Vercel ")) &&
    run.app?.slug === "vercel" &&
    run.status === "completed" &&
    run.conclusion === "failure" &&
    VERCEL_AUTH_RE.test(title) &&
    (!summary || VERCEL_AUTH_RE.test(summary))
  );
}

function onlyVercelAuthFailure(statuses, runs) {
  let sawVercelAuth = false;
  const seen = new Set();
  for (const status of statuses) {
    if (seen.has(status.context)) continue;
    seen.add(status.context);
    if (status.state === "success") continue;
    if (isVercelAuthStatus(status)) {
      sawVercelAuth = true;
      continue;
    }
    return false;
  }
  for (const run of runs) {
    if (run.status === "completed" && ["success", "skipped", "neutral"].includes(run.conclusion)) {
      continue;
    }
    if (isVercelAuthRun(run)) {
      sawVercelAuth = true;
      continue;
    }
    return false;
  }
  return sawVercelAuth;
}

async function isVercelAuthOnlyUnstable(github, { owner, repo }, ref) {
  const params = { owner, repo, ref, per_page: 100 };
  const [runs, statuses] = await Promise.all([
    github.paginate(github.rest.checks.listForRef, { ...params, filter: "latest" }),
    github.paginate(github.rest.repos.listCommitStatusesForRef, params),
  ]);
  return onlyVercelAuthFailure(statuses, runs);
}

module.exports = {
  isVercelAuthOnlyUnstable,
  mergeBlocker,
  onlyVercelAuthFailure,
  reviewBlocker,
};
