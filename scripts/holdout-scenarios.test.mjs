import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CONTRACT_VERSION,
  DEFAULT_EVENT_TYPE,
  FEEDBACK_COMMENT_MARKER,
  MAX_DISPATCH_PAYLOAD_KEYS,
  buildHoldoutDispatchPayload,
  dispatchHoldoutSuite,
  formatHoldoutFeedbackMarkdown,
  runCli,
  sanitizeHoldoutFeedback,
  validateHoldoutConfig,
} from "./holdout-scenarios.mjs";

const SAMPLE_SHA = "A1b2C3d4E5f60718293a4b5c6d7e8f9012345678";

test("validateHoldoutConfig skips cleanly when secrets are unconfigured", () => {
  assert.deepEqual(validateHoldoutConfig({}), {
    status: "skip",
    reason: "HOLDOUT_REPO is not configured.",
  });
  assert.deepEqual(validateHoldoutConfig({ HOLDOUT_REPO: "   " }), {
    status: "skip",
    reason: "HOLDOUT_REPO is not configured.",
  });
  assert.deepEqual(
    validateHoldoutConfig({
      HOLDOUT_REPO: "eambutu/tavern-holdout-private",
      GITHUB_REPOSITORY: "eambutu/living-xmas-cozy-cafe",
    }),
    {
      status: "skip",
      reason: "HOLDOUT_APP_TOKEN is not configured.",
    },
  );
});

test("validateHoldoutConfig rejects malformed repos, self-dispatch, and invalid event types", () => {
  for (const badRepo of [
    "https://github.com/eambutu/private-holdout",
    "only-one-segment",
    "owner/repo/extra",
    "../secret",
    "owner/..",
    "owner/repo with spaces",
  ]) {
    const res = validateHoldoutConfig({
      HOLDOUT_REPO: badRepo,
      HOLDOUT_APP_TOKEN: "ghs_test",
    });
    assert.equal(res.status, "invalid", `expected invalid for ${badRepo}`);
  }

  const selfDispatch = validateHoldoutConfig({
    HOLDOUT_REPO: "Eambutu/Living-Xmas-Cozy-Cafe",
    HOLDOUT_APP_TOKEN: "ghs_test",
    GITHUB_REPOSITORY: "eambutu/living-xmas-cozy-cafe",
  });
  assert.equal(selfDispatch.status, "invalid");
  assert.match(selfDispatch.reason, /separate private repository/i);

  const badEventType = validateHoldoutConfig({
    HOLDOUT_REPO: "eambutu/tavern-holdout-private",
    HOLDOUT_APP_TOKEN: "ghs_test",
    HOLDOUT_EVENT_TYPE: "Bad Event!",
  });
  assert.equal(badEventType.status, "invalid");
  assert.match(badEventType.reason, /HOLDOUT_EVENT_TYPE/);
});

test("validateHoldoutConfig returns ready config when valid", () => {
  const res = validateHoldoutConfig({
    HOLDOUT_REPO: " eambutu/tavern-holdout-private ",
    HOLDOUT_APP_TOKEN: " ghs_secret_token ",
    GITHUB_REPOSITORY: "eambutu/living-xmas-cozy-cafe",
  });
  assert.deepEqual(res, {
    status: "ready",
    owner: "eambutu",
    repo: "tavern-holdout-private",
    holdoutRepo: "eambutu/tavern-holdout-private",
    token: "ghs_secret_token",
    eventType: DEFAULT_EVENT_TYPE,
  });
});

test("buildHoldoutDispatchPayload validates inputs and respects GitHub payload key limit", () => {
  const payload = buildHoldoutDispatchPayload({
    sourceRepo: "eambutu/living-xmas-cozy-cafe",
    headSha: SAMPLE_SHA,
    headRef: "devin/holdout-runner",
    baseRef: "main",
    prNumber: "246",
    eventName: "pull_request",
    runId: "987654321",
    runUrl: "https://github.com/eambutu/living-xmas-cozy-cafe/actions/runs/987654321",
  });

  assert.equal(payload.event_type, DEFAULT_EVENT_TYPE);
  assert.equal(payload.client_payload.contract_version, CONTRACT_VERSION);
  assert.equal(payload.client_payload.head_sha, SAMPLE_SHA.toLowerCase());
  assert.equal(payload.client_payload.pr_number, 246);
  assert.ok(
    Object.keys(payload.client_payload).length <= MAX_DISPATCH_PAYLOAD_KEYS,
    "client_payload must stay within GitHub's 10-key limit",
  );

  const manual = buildHoldoutDispatchPayload({
    sourceRepo: "eambutu/living-xmas-cozy-cafe",
    headSha: SAMPLE_SHA,
    headRef: "main",
    eventName: "workflow_dispatch",
  });
  assert.equal(manual.client_payload.pr_number, null);

  assert.throws(
    () =>
      buildHoldoutDispatchPayload({
        sourceRepo: "bad-repo",
        headSha: SAMPLE_SHA,
        headRef: "main",
        eventName: "push",
      }),
    /sourceRepo/,
  );
  assert.throws(
    () =>
      buildHoldoutDispatchPayload({
        sourceRepo: "eambutu/living-xmas-cozy-cafe",
        headSha: "not-a-sha",
        headRef: "main",
        eventName: "push",
      }),
    /headSha/,
  );
  assert.throws(
    () =>
      buildHoldoutDispatchPayload({
        sourceRepo: "eambutu/living-xmas-cozy-cafe",
        headSha: SAMPLE_SHA,
        headRef: "main",
        eventName: "pull_request",
        prNumber: 0,
      }),
    /prNumber/,
  );
  assert.throws(
    () =>
      buildHoldoutDispatchPayload({
        sourceRepo: "eambutu/living-xmas-cozy-cafe",
        headSha: SAMPLE_SHA,
        headRef: "main",
        eventName: "pull_request",
        runUrl: "http://insecure.example.com/run/1",
      }),
    /https/,
  );
});

test("sanitizeHoldoutFeedback strips private details and blocks leaky notes", () => {
  const sanitized = sanitizeHoldoutFeedback({
    status: "pass",
    head_sha: SAMPLE_SHA,
    satisfaction_score: 94.6,
    scenarios_passed: 5,
    scenarios_total: 5,
    categories: [
      { category: "join", status: "pass", assertion: "secret" },
      { category: "multiplayer", status: "pass" },
      { category: "join", status: "fail" },
    ],
    note: "All unseen end-to-end guest journeys succeeded.",
    rawAssertions: ["should-be-dropped"],
    stackTrace: "Error: private",
  });

  assert.deepEqual(sanitized, {
    status: "pass",
    head_sha: SAMPLE_SHA.toLowerCase(),
    satisfaction_score: 95,
    scenarios_passed: 5,
    scenarios_total: 5,
    categories: [
      { category: "join", status: "pass" },
      { category: "multiplayer", status: "pass" },
    ],
    note: "All unseen end-to-end guest journeys succeeded.",
  });

  const md = formatHoldoutFeedbackMarkdown(sanitized);
  assert.ok(md.startsWith(FEEDBACK_COMMENT_MARKER));
  assert.match(md, /Holdout Scenarios: PASS/);
  assert.match(md, /Satisfaction: \*\*95%\*\*/);
  assert.match(md, /Journeys: \*\*5\/5\*\*/);
  assert.doesNotMatch(md, /should-be-dropped/);

  assert.throws(
    () =>
      sanitizeHoldoutFeedback({
        status: "fail",
        scenarios_passed: 6,
        scenarios_total: 5,
      }),
    /cannot exceed/,
  );

  for (const leakyNote of [
    "Failed expect(page.getByRole('button')).toBeVisible()",
    "Selector [data-testid='world-canvas'] did not match",
    "See ```const x = 1```",
    "Error at tests/secret.spec.ts:42:13",
  ]) {
    assert.throws(
      () => sanitizeHoldoutFeedback({ status: "fail", note: leakyNote }),
      /must not include assertions/i,
      `expected rejection for leaky note: ${leakyNote}`,
    );
  }
});

test("runCli skips cleanly when unconfigured and dispatches when configured", async () => {
  const notices = [];
  const summaries = [];
  const skipped = await runCli(
    { GITHUB_STEP_SUMMARY: "/tmp/unused" },
    [],
    {
      log: (line) => notices.push(line),
      writeSummary: (_path, md) => summaries.push(md),
    },
  );
  assert.equal(skipped.exitCode, 0);
  assert.equal(skipped.status, "skipped");
  assert.match(notices[0], /^::notice::Holdout scenarios skipped:/);
  assert.match(summaries[0], /Holdout Scenarios: SKIPPED/);

  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 204, text: async () => "" };
  };

  const dispatched = await runCli(
    {
      HOLDOUT_REPO: "eambutu/tavern-holdout-private",
      HOLDOUT_APP_TOKEN: "ghs_super_secret",
      GITHUB_REPOSITORY: "eambutu/living-xmas-cozy-cafe",
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_RUN_ID: "4242",
      GITHUB_SERVER_URL: "https://github.com",
      HOLDOUT_HEAD_SHA: SAMPLE_SHA,
      HOLDOUT_HEAD_REF: "devin/test-branch",
      HOLDOUT_BASE_REF: "main",
      HOLDOUT_PR_NUMBER: "246",
      GITHUB_STEP_SUMMARY: "/tmp/unused",
    },
    [],
    {
      log: () => {},
      writeSummary: () => {},
      fetchImpl: fakeFetch,
    },
  );

  assert.equal(dispatched.exitCode, 0);
  assert.equal(dispatched.status, "dispatched");
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    "https://api.github.com/repos/eambutu/tavern-holdout-private/dispatches",
  );
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer ghs_super_secret");
  const sentBody = JSON.parse(calls[0].init.body);
  assert.equal(sentBody.event_type, DEFAULT_EVENT_TYPE);
  assert.equal(sentBody.client_payload.pr_number, 246);
  assert.equal(sentBody.client_payload.head_sha, SAMPLE_SHA.toLowerCase());
});

test("dispatchHoldoutSuite surfaces HTTP failures without leaking the token", async () => {
  const token = "ghs_never_leak_this_token";
  const config = validateHoldoutConfig({
    HOLDOUT_REPO: "eambutu/tavern-holdout-private",
    HOLDOUT_APP_TOKEN: token,
    GITHUB_REPOSITORY: "eambutu/living-xmas-cozy-cafe",
  });
  const payload = buildHoldoutDispatchPayload({
    sourceRepo: "eambutu/living-xmas-cozy-cafe",
    headSha: SAMPLE_SHA,
    headRef: "main",
    eventName: "workflow_dispatch",
  });

  await assert.rejects(
    () =>
      dispatchHoldoutSuite({
        config,
        payload,
        fetchImpl: async () => ({
          ok: false,
          status: 403,
          text: async () => "Resource not accessible by integration",
        }),
      }),
    (err) => {
      assert.match(err.message, /HTTP 403/);
      assert.doesNotMatch(err.message, new RegExp(token));
      return true;
    },
  );
});

test("holdout-scenarios workflow enforces least privilege, fork guard, and script wiring", () => {
  const yaml = readFileSync(
    new URL("../.github/workflows/holdout-scenarios.yml", import.meta.url),
    "utf8",
  );
  assert.match(yaml, /contents:\s*read/);
  assert.doesNotMatch(yaml, /contents:\s*write|pull-requests:\s*write/);
  assert.match(yaml, /ref:\s*refs\/heads\/main/);
  assert.match(yaml, /head\.repo\.full_name\s*==\s*github\.repository/);
  assert.match(yaml, /draft\s*!=\s*true/);
  assert.match(yaml, /secrets\.HOLDOUT_REPO/);
  assert.match(yaml, /secrets\.HOLDOUT_APP_TOKEN/);
  assert.match(yaml, /node scripts\/holdout-scenarios\.mjs/);
});
