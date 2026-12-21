module.exports = async ({ github, context, core }, env = process.env) => {
  const verifying = Boolean(env.VERIFIED_PR);
  const { owner, repo } = context.repo;
  const CONTENT_RE = /^src\/content\/(rooms|interactables)\/[a-z0-9-]{2,48}\//;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const priorityPrRaw = context.payload.inputs?.pr_number?.trim();
  const priorityPr = priorityPrRaw ? Number(priorityPrRaw) : null;

  const listQuery = `
  query($owner: String!, $repo: String!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      pullRequests(
        states: OPEN
        baseRefName: "main"
        first: 100
        after: $cursor
        orderBy: { field: CREATED_AT, direction: ASC }
      ) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          number
          title
          isDraft
          headRefOid headRefName headRepository { nameWithOwner }
          mergeable
          mergeStateStatus
          reviewDecision
          labels(first: 20) {
            nodes { name }
          }
        }
      }
    }
  }
`;

  const singleQuery = `
  query($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        number
        state
        isDraft
        baseRefName
        headRefOid headRefName headRepository { nameWithOwner }
        mergeable
        mergeStateStatus
        reviewDecision
        baseRef { target { oid } }
        potentialMergeCommit { oid parents(first: 2) { nodes { oid } } }
        latestOpinionatedReviews(first: 100) {
          nodes { state author { login } commit { oid } }
        }
        changedFiles
        labels(first: 20) {
          nodes { name }
        }
      }
    }
  }
`;

  const openPrs = [];
  let cursor = null;
  let hasNextPage = true;
  while (hasNextPage) {
    const data = await github.graphql(listQuery, { owner, repo, cursor });
    const connection = data.repository.pullRequests;
    openPrs.push(...(connection.nodes || []));
    hasNextPage = Boolean(connection.pageInfo?.hasNextPage);
    cursor = connection.pageInfo?.endCursor || null;
  }

  const candidates = openPrs.filter((pr) => {
    if (pr.isDraft) return false;
    const labels = new Set((pr.labels?.nodes || []).map((l) => l.name));
    return (
      labels.has("ready-to-merge") ||
      labels.has("content-pr")
    );
  });

  if (priorityPr) {
    candidates.sort((a, b) =>
      a.number === priorityPr ? -1 : b.number === priorityPr ? 1 : 0,
    );
  }

  if (candidates.length === 0) {
    if (verifying) core.setFailed("PR left the train");
    core.info("Merge train queue is empty — nothing to merge.");
    return;
  }

  core.info(
    `Merge train candidates (${candidates.length}): ${candidates.map((p) => `#${p.number}`).join(", ")}`,
  );

  async function isContentOnlyPr(pull_number, expectedChangedFiles) {
    const files = await github.paginate(github.rest.pulls.listFiles, {
      owner,
      repo,
      pull_number,
      per_page: 100,
    });
    if (files.length === 0 || files.length !== expectedChangedFiles) {
      return false;
    }
    return files.every(
      (f) =>
        CONTENT_RE.test(f.filename) &&
        (!f.previous_filename || CONTENT_RE.test(f.previous_filename)),
    );
  }

  async function fetchFreshPr(number) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const res = await github.graphql(singleQuery, {
        owner,
        repo,
        number,
      });
      const pr = res.repository.pullRequest;
      if (!pr || pr.state !== "OPEN" || pr.mergeable !== "UNKNOWN") {
        return pr;
      }
      core.info(
        `PR #${number} mergeability is UNKNOWN — waiting 4s (attempt ${attempt + 1}/4)...`,
      );
      await sleep(4000);
    }
    const res = await github.graphql(singleQuery, {
      owner,
      repo,
      number,
    });
    return res.repository.pullRequest;
  }

  async function approved(pr) {
    if (pr.reviewDecision) return pr.reviewDecision === "APPROVED";
    // GitHub returns null when no review rule is configured.
    let approval = false;
    for (const review of pr.latestOpinionatedReviews.nodes) {
      if (!review.author) continue;
      const { data } = await github.rest.repos.getCollaboratorPermissionLevel({
        owner,
        repo,
        username: review.author.login,
      });
      if (!["admin", "write", "maintain"].includes(data.permission)) continue;
      if (review.state === "CHANGES_REQUESTED") return false;
      if (review.state === "APPROVED" && review.commit?.oid === pr.headRefOid)
        approval = true;
    }
    return approval;
  }

  for (const candidate of candidates) {
    if (verifying && candidate.number !== Number(env.VERIFIED_PR)) continue;
    const pr = await fetchFreshPr(candidate.number);
    if (!pr || pr.state !== "OPEN" || pr.isDraft || pr.baseRefName !== "main") {
      core.info(
        `PR #${candidate.number} is no longer open/ready against main — skipping.`,
      );
      continue;
    }

    const labels = new Set((pr.labels?.nodes || []).map((l) => l.name));
    const hasReadyLabel = labels.has("ready-to-merge");
    if (!hasReadyLabel && !labels.has("content-pr")) continue;
    const contentOnly = await isContentOnlyPr(pr.number, pr.changedFiles);

    // Respect APPROVAL_POLICY.md: locked-path PRs require explicit ready-to-merge
    // AND approval, even on priority dispatch.
    if (!contentOnly && !hasReadyLabel) {
      core.info(
        `PR #${pr.number} touches locked path(s) without ready-to-merge label — skipping.`,
      );
      continue;
    }

    if (!verifying && pr.mergeable === "CONFLICTING") {
      const marker = `<!-- merge-train-conflict:${pr.headRefOid} -->`;
      const comments = await github.paginate(github.rest.issues.listComments, {
        owner,
        repo,
        issue_number: pr.number,
        per_page: 100,
      });
      const alreadyNotified = comments.some(
        (c) =>
          c.user?.login === "github-actions[bot]" &&
          (c.body || "").includes(marker),
      );
      if (!alreadyNotified) {
        await github.rest.issues.createComment({
          owner,
          repo,
          issue_number: pr.number,
          body: `${marker}\nMerge train skipped this PR because GitHub reports it is \`CONFLICTING\` with \`main\`. Please resolve conflicts against \`main\` and push once to re-enter the queue.`,
        });
        core.info(
          `Commented on CONFLICTING PR #${pr.number} at ${pr.headRefOid}.`,
        );
      } else {
        core.info(
          `PR #${pr.number} is CONFLICTING at ${pr.headRefOid} (already notified) — skipping.`,
        );
      }
      continue;
    }

    if (!(await approved(pr))) {
      core.info(
        `PR #${pr.number} reviewDecision=${pr.reviewDecision || "NONE"} — waiting for approval.`,
      );
      continue;
    }

    if (pr.mergeable !== "MERGEABLE" || pr.mergeStateStatus !== "CLEAN") {
      core.info(
        `PR #${pr.number} is not clean yet (mergeable=${pr.mergeable}, mergeStateStatus=${pr.mergeStateStatus}) — skipping without force-updating branch.`,
      );
      continue;
    }

    const merge = pr.potentialMergeCommit;
    if (
      merge?.parents.nodes[0]?.oid !== pr.baseRef.target.oid ||
      merge?.parents.nodes[1]?.oid !== pr.headRefOid
    )
      continue;
    const { data: runs } = await github.rest.actions.listWorkflowRuns({
      owner,
      repo,
      workflow_id: "ci-guardrails.yml",
      event: "pull_request",
      head_sha: pr.headRefOid,
      per_page: 100,
    });
    const latest = runs.workflow_runs.find((run) => {
      if (run.pull_requests?.length)
        return run.pull_requests.some((link) => link.number === pr.number);
      return (
        pr.headRepository?.nameWithOwner &&
        run.head_repository?.full_name === pr.headRepository.nameWithOwner &&
        run.head_branch === pr.headRefName &&
        run.display_title === `CI Guardrails · PR #${pr.number}`
      );
    });
    if (latest?.conclusion !== "success") continue;

    if (!verifying) {
      core.setOutput("number", pr.number);
      core.setOutput("base", pr.baseRef.target.oid);
      core.setOutput("head", pr.headRefOid);
      core.setOutput("merge_sha", merge.oid);
      core.info(`Testing #${pr.number} at ${merge.oid}`);
      return;
    }
    if (
      pr.baseRef.target.oid !== env.VERIFIED_BASE ||
      pr.headRefOid !== env.VERIFIED_HEAD ||
      merge.oid !== env.VERIFIED_MERGE
    )
      break;
    const { data: main } = await github.rest.git.getRef({
      owner,
      repo,
      ref: "heads/main",
    });
    if (main.object.sha !== env.VERIFIED_BASE) break;
    const { data: result } = await github.rest.pulls.merge({
      owner,
      repo,
      pull_number: pr.number,
      sha: pr.headRefOid,
      merge_method: "squash",
    });
    if (!result.merged) throw Error(result.message);
    core.setOutput("merged", "true");
    return;
  }
  if (verifying)
    core.setFailed("Merge snapshot or eligibility changed; not merging.");
};
