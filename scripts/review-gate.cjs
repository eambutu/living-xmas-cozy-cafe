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

const MERGE_TRAIN_JOBS = new Set([
  "select-batch",
  "build-batch",
  "verify-batch",
  "merge-or-bisect",
]);

function isMergeTrainSelfRun(run) {
  return (
    run?.app?.slug === "github-actions" &&
    MERGE_TRAIN_JOBS.has(run.name) &&
    run.status !== "completed"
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

function allChecksGreen(statuses, runs) {
  let sawGreen = false;
  const seen = new Set();
  for (const status of statuses || []) {
    if (seen.has(status.context)) continue;
    seen.add(status.context);
    if (status.state === "success") {
      sawGreen = true;
      continue;
    }
    if (isVercelAuthStatus(status)) continue;
    return false;
  }
  for (const run of runs || []) {
    if (isMergeTrainSelfRun(run)) continue;
    if (run.status === "completed" && ["success", "skipped", "neutral"].includes(run.conclusion)) {
      if (run.conclusion === "success") sawGreen = true;
      continue;
    }
    if (isVercelAuthRun(run)) continue;
    return false;
  }
  return sawGreen;
}

function canMergeWhenBlocked(statuses, runs, { isInRepo = false, reviewDecision = null } = {}) {
  if (!isInRepo) return false;
  if (reviewDecision === "CHANGES_REQUESTED" || reviewDecision === "REVIEW_REQUIRED") {
    return false;
  }
  return allChecksGreen(statuses, runs);
}

async function isBlockedInRepoGreen(github, { owner, repo }, ref, opts = {}) {
  if (!opts?.isInRepo) return false;
  if (opts.reviewDecision === "CHANGES_REQUESTED" || opts.reviewDecision === "REVIEW_REQUIRED") {
    return false;
  }
  const params = { owner, repo, ref, per_page: 100 };
  const [runs, statuses] = await Promise.all([
    github.paginate(github.rest.checks.listForRef, { ...params, filter: "latest" }),
    github.paginate(github.rest.repos.listCommitStatusesForRef, params),
  ]);
  return canMergeWhenBlocked(statuses, runs, opts);
}

const REGRESSION_ALERT_RE = /<!--\s*pr-regression-alert:v1\s+(\{[\s\S]*?\})\s*-->/;
const TRUSTED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const TRUSTED_BOT_LOGINS = new Set(["devin-ai-integration[bot]", "github-actions[bot]"]);
const AUTOMATED_BOILERPLATE_RE = /<!--\s*(?:devin-pr-monitoring-controls|factory-health:start|pr-regression-alert:)\s*/;

function commentAuthorLogin(comment) {
  return (comment?.author?.login || comment?.user?.login || "").trim();
}

function isBotComment(comment) {
  const typename = comment?.author?.__typename;
  const userType = comment?.user?.type;
  const login = commentAuthorLogin(comment).toLowerCase();
  return typename === "Bot" || userType === "Bot" || login.endsWith("[bot]");
}

function isTrustedCommenter(comment) {
  const assoc = comment?.authorAssociation || comment?.author_association || "";
  if (TRUSTED_ASSOCIATIONS.has(assoc)) return true;
  if (isBotComment(comment)) {
    const login = commentAuthorLogin(comment).toLowerCase();
    return TRUSTED_BOT_LOGINS.has(login) || login === "github-actions" || login === "devin-ai-integration";
  }
  return false;
}

function commentTimestamp(comment) {
  const raw = comment?.updatedAt || comment?.updated_at || comment?.createdAt || comment?.created_at || "";
  const time = Date.parse(raw);
  return Number.isFinite(time) ? time : NaN;
}

const REGRESSION_OBJECTION_RE =
  /\b(?:do\s*not\s*merge|don'?t\s*merge|hold\s+off|wait\s+to\s+merge|please\s+(?:don'?t|do\s+not|fix|keep|restore|revert|wait|hold)|breaks?|broken|needs?\s+(?:changes?|fix(?:es|ing)?)|request(?:ing)?\s+changes?)\b/i;

function isRegressionObjection(body) {
  if (typeof body !== "string") return false;
  const visible = body
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith(">"))
    .join("\n");
  return REGRESSION_OBJECTION_RE.test(visible);
}

// Block auto-merge when a trusted regression alert matches the current PR head
// until an affected contributor or maintainer leaves a newer non-objection comment.
function regressionBlocker(comments, headRefOid) {
  if (!Array.isArray(comments) || !comments.length || typeof headRefOid !== "string" || !headRefOid) {
    return null;
  }
  const normalizedHead = headRefOid.toLowerCase();
  let latestAlert = null;
  for (const comment of comments) {
    if (!comment || typeof comment.body !== "string" || !isTrustedCommenter(comment)) continue;
    const match = comment.body.match(REGRESSION_ALERT_RE);
    if (!match) continue;
    const time = commentTimestamp(comment);
    if (!Number.isFinite(time)) continue;
    try {
      const payload = JSON.parse(match[1]);
      if (typeof payload?.headSha !== "string" || payload.headSha.toLowerCase() !== normalizedHead) continue;
      if (!latestAlert || time >= latestAlert.time) {
        latestAlert = { time, payload };
      }
    } catch {
      // Ignore malformed markers.
    }
  }
  if (!latestAlert) return null;

  const affectedContributors = new Set(
    Array.isArray(latestAlert.payload.affectedContributors)
      ? latestAlert.payload.affectedContributors
          .filter((handle) => typeof handle === "string" && handle.trim())
          .map((handle) => handle.trim().toLowerCase())
      : [],
  );

  let latestResponse = null;
  for (const comment of comments) {
    if (!comment || typeof comment.body !== "string") continue;
    if (AUTOMATED_BOILERPLATE_RE.test(comment.body)) continue;
    if (isBotComment(comment)) continue;
    const time = commentTimestamp(comment);
    if (!Number.isFinite(time) || time <= latestAlert.time) continue;
    const assoc = comment.authorAssociation || comment.author_association || "";
    const login = commentAuthorLogin(comment).toLowerCase();
    const authorized = TRUSTED_ASSOCIATIONS.has(assoc) || Boolean(login && affectedContributors.has(login));
    if (!authorized) continue;
    if (!latestResponse || time >= latestResponse.time) {
      latestResponse = { time, objection: isRegressionObjection(comment.body) };
    }
  }

  if (latestResponse && !latestResponse.objection) return null;
  const prs = Array.isArray(latestAlert.payload.affectedPrs)
    ? latestAlert.payload.affectedPrs.filter((n) => Number.isSafeInteger(n) && n > 0).map((n) => `#${n}`).join(", ")
    : "";
  if (latestResponse?.objection) {
    return prs
      ? `regression hold (${prs}) — contributor or maintainer requested changes`
      : "regression hold — contributor or maintainer requested changes";
  }
  return prs
    ? `unresolved regression alert (${prs}) — waiting for contributor or maintainer comment`
    : "unresolved regression alert — waiting for contributor or maintainer comment";
}

module.exports = {
  allChecksGreen,
  canMergeWhenBlocked,
  isBlockedInRepoGreen,
  isVercelAuthOnlyUnstable,
  mergeBlocker,
  onlyVercelAuthFailure,
  regressionBlocker,
  reviewBlocker,
};
