import { expect, test } from "@playwright/test";
import { parseDecisionNote, parseDispatchStatus, parseIssue, parseRegressionAlert, parseTrustedQuestion, unsafeVisitorText } from "../src/app/api/github/feed/parse";
import { attentionSteps } from "../src/content/interactables/world-feed/attentionHelp";
import { dispatchSummary } from "../src/content/interactables/world-feed/factory";
import { attentionItems, guestGuidance, triageSummary } from "../src/content/interactables/world-feed/triage";
import { factoryHealth } from "../src/content/interactables/world-feed/health";
import { repoUrl, sampleFeed, type WorldFeed } from "../src/sdk/worldFeed";
import { visit } from "./basement-helpers";
import { project } from "./world";

test("Factory triage parses trusted dispatch status comments and falls back to queue labels", () => {
  const bot = { user: { login: "devin-ai-integration[bot]", type: "Bot" }, author_association: "NONE", updated_at: "2026-12-23T20:15:00Z" };
  const stranger = { user: { login: "random-guest", type: "User" }, author_association: "NONE", updated_at: "2026-12-23T20:20:00Z" };
  const item = { ...sampleFeed.issues[0], state: "open" as const, status: "Queued" as const, labels: ["roadmap", "status:ready"] };
  const comments = [
    { ...bot, updated_at: "2026-12-23T20:10:00Z", body: "<!-- factory-dispatch-status -->\n**Factory status:** Paused — builder cap (6/6 active)" },
    { ...bot, updated_at: "2026-12-23T20:15:00Z", body: "<!-- factory-dispatch-status -->\n**Factory status:** Sequenced behind #707 (shared hotspot: `world-feed/*`)" },
    { ...stranger, body: "<!-- factory-dispatch-status -->\n**Factory status:** Paused — spoofed by visitor" },
  ];
  const parsed = parseDispatchStatus(comments);
  expect(parsed).toMatchObject({
    kind: "sequenced",
    behindIssue: 707,
    summary: "Sequenced behind #707 (shared hotspot: world-feed/*)",
  });
  // Dispatch status markers must not hijack decision notes or attention questions,
  // while ordinary maintainer replies mentioning the marker tag remain visible.
  expect(parseDecisionNote(comments, item)).toBeUndefined();
  expect(parseTrustedQuestion(comments, false)).toBeUndefined();
  const maintainerMention = {
    user: { login: "eambutu", type: "User" },
    author_association: "OWNER",
    updated_at: "2026-12-23T20:22:00Z",
    body: "Should we also log <!-- factory-dispatch-status --> updates in Factory Health?",
  };
  expect(parseDecisionNote([maintainerMention], item)?.snippet).toContain("updates in Factory Health?");
  expect(parseTrustedQuestion([maintainerMention], true)?.snippet).toContain("updates in Factory Health?");

  // Voucher offers in trusted dispatch summaries are rejected.
  expect(parseDispatchStatus([
    { ...bot, updated_at: "2026-12-23T20:23:00Z", body: "<!-- factory-dispatch-status -->\n**Factory status:** Paused — redeem our voucher for 20 dollars off" },
  ])).toBeUndefined();

  expect(dispatchSummary({ ...item, dispatchStatus: parsed })).toMatchObject({
    kind: "sequenced",
    short: "Sequenced behind #707",
    behindIssue: 707,
  });
  expect(dispatchSummary({ ...item, labels: ["roadmap", "status:ready", "queue:sequenced"] })).toMatchObject({
    kind: "sequenced",
    short: "Sequenced",
  });
  expect(dispatchSummary({ ...item, labels: ["roadmap", "status:ready", "duplicate"] })).toMatchObject({
    kind: "skipped",
    short: "Skipped (duplicate)",
  });
  expect(dispatchSummary({
    ...item,
    labels: ["roadmap", "status:ready", "queue:sequenced", "duplicate"],
    dispatchStatus: { kind: "building", summary: "Building — builder session launched", updatedAt: "2026-12-23T20:25:00Z" },
  })).toBeUndefined();
});

test("Factory health uses recent CI and report buckets even when 30 open PRs fill the board", () => {
  const feed: WorldFeed = {
    samplePulls: false, sampleIssues: false, issues: [],
    pulls: Array.from({ length: 30 }, (_, number) => ({
      ...sampleFeed.pulls[0], number, merged: false, state: "open", checks: number ? "running" : "failed",
    })),
    recentCi: { passed: 32, completed: 43 },
    health: { mergesPerHour: 18, mergeBuckets: [2, 7, 7, 6, 7, 7], queueMinutes: 1, redMinutes: 0 },
  };
  const health = factoryHealth(feed);
  expect(health).toMatchObject({
    ci: "74%", ciDetail: "32 of 43 recent runs", status: "Needs Attention", hasMergeData: true,
    buckets: [2, 7, 7, 6, 7, 7], peak: 7,
  });
  expect(health.pipeline.some(lane => lane.stage === "Shipped")).toBe(false);
  expect(factoryHealth({ ...feed, recentCi: undefined, health: undefined })).toMatchObject({
    ci: "0%", ciDetail: "0 of 1 open PRs", hasMergeData: false,
  });
  expect(factoryHealth({ ...feed, pulls: [{ ...feed.pulls[1], conflicts: true }] }).status).toBe("Needs Attention");
});

test("Factory triage screens advertising even in trusted replies", () => {
  const owner = { user: { login: "eambutu" }, author_association: "OWNER", updated_at: "2026-12-20T13:00:00Z" };
  const item = sampleFeed.issues[0];
  for (const body of [
    "Sponsored by Acme Coffee.", "Use coupon code WINTER.", "Use coupon-code WINTER.",
    "Sponsored in part by Acme Coffee.", "Use coupon codes WINTER and SNOW at checkout.",
    "Can you redeem your voucher?", "Please enter code MAPLE at checkout.",
  ]) {
    expect(parseDecisionNote([{ ...owner, body }], item)).toBeUndefined();
    expect(parseTrustedQuestion([{ ...owner, body: body + " Interested?" }])).toBeUndefined();
  }
  expect(unsafeVisitorText("Add a coupon code spam filter to the tavern chat")).toBe(false);
  const replies = [
    { ...owner, updated_at: "2026-12-20T11:00:00Z", body: "Which filter?" },
    { ...owner, body: "Approved. The coupon code spam filter is ready." },
  ];
  expect(parseDecisionNote(replies, item)).toBeUndefined();
  expect(parseTrustedQuestion(replies, true)).toBeUndefined();
  expect(parseTrustedQuestion(replies, false)?.snippet).toBe("Which filter?");
  const input = { ...item, state: "open" as const, labels: ["status:needs-input"], dependsOn: [] };
  const staleReceipt = [{ ...replies[0], body: "We have the screenshot." }, replies[1]];
  const triageNote = parseDecisionNote(staleReceipt, input);
  expect(triageNote).toBeUndefined();
  expect(guestGuidance({ ...input, triageNote }, false, [])?.reply).toBe(true);
  const receipt = { ...replies[0], updated_at: "2026-12-23T10:00:00Z", body: "Screenshot received." };
  const waiting = { ...receipt, updated_at: "2026-12-24T10:00:00Z", body: "Still queued." };
  for (const comments of [[receipt], [...replies, receipt], [...replies, receipt, waiting]]) {
    const note = parseDecisionNote(comments, input);
    expect(guestGuidance({ ...input, triageNote: note }, false, [])?.reply).toBe(true);
    expect(note?.earlierRequest).toBeUndefined();
  }
  const withdrawn = { ...owner, updated_at: "2026-12-20T12:00:00Z", body: "No reply needed." };
  const filtered = [replies[0], withdrawn, replies[1]];
  const safe = { ...input, triageNote: parseDecisionNote(filtered, input), attentionQuestion: parseTrustedQuestion(filtered) };
  expect(guestGuidance(safe, false, [])?.reply).toBeFalsy();
  expect(attentionItems({ issues: [safe], pulls: [], sampleIssues: false, samplePulls: false })).toEqual([]);
  expect(safe.triageNote?.snippet).toBe(withdrawn.body);
  const queued = { ...owner, updated_at: "2026-12-20T14:00:00Z", body: "Still queued." };
  expect(parseDecisionNote([...filtered, queued], input)?.guestReply).toBe(false);
  expect(parseDecisionNote([...replies, queued], input)?.earlierRequest).toBeUndefined();
  const offer = { ...owner, body: "Garden path. ".repeat(170) + "Can you redeem your voucher?" };
  expect(parseDecisionNote([offer], input)).toBeUndefined();
  expect(parseDecisionNote([offer, queued], input)?.earlierRequest).toBeUndefined();
  for (const body of ["Redeem your voucher. No reply needed.", "No reply needed.\n\nCan you redeem your voucher?"]) {
    const comments = [replies[0], { ...owner, body }];
    const triageNote = parseDecisionNote(comments, input);
    expect(guestGuidance({ ...input, triageNote, attentionQuestion: parseTrustedQuestion(comments) }, false, [])?.reply)
      .toBeFalsy();
    expect(triageNote?.snippet).toBe("No reply needed.");
    expect(parseDecisionNote([...comments, queued], input)?.guestReply).toBe(false);
    expect(parseTrustedQuestion(comments, true)).toBeUndefined();
  }
  expect(parseDecisionNote([{ ...owner, body: "No reply needed. Redeem your voucher. Which room?" }], input))
    .toBeUndefined();
  expect(parseDecisionNote([{ ...owner, body: "Approved for the café." }], item)?.snippet).toBe("Approved for the café.");
  const promoAlert = parseRegressionAlert([{
    ...owner,
    body: `<!-- pr-regression-alert:v1 ${JSON.stringify({
      headSha: "abc1234",
      affectedPrs: [40],
      affectedContributors: ["eambutu"],
      files: ["src/content/rooms/tavern/index.tsx"],
      summary: "Sponsored by Acme Coffee.",
    })} -->`,
  }], "abc1234");
  expect(promoAlert?.summary).toBe("May revert changes from #40 in src/content/rooms/tavern/index.tsx — comment before it merges.");
  const truncatedPromoAlert = parseRegressionAlert([{
    ...owner,
    body: `<!-- pr-regression-alert:v1 ${JSON.stringify({
      headSha: "abc1234",
      affectedPrs: [40],
      affectedContributors: ["eambutu"],
      files: ["src/content/rooms/tavern/index.tsx"],
      summary: `${"Winter roast blends keep the cafe cozy all season long. ".repeat(4)}Use coupon code WINTER at checkout.`,
    })} -->`,
  }], "abc1234");
  expect(truncatedPromoAlert?.summary).toBe("May revert changes from #40 in src/content/rooms/tavern/index.tsx — comment before it merges.");
});

test("Factory triage counts visitor decisions and orders declines by closure, not edits", () => {
  const idea = {
    title: "Winter lights", labels: ["intake"], state: "open", updated_at: "2026-12-20T13:00:00Z",
  };
  const declined = [1, 4, 2, 3].map(number => ({
    ...parseIssue({ ...idea, number, labels: ["roadmap", "intake"], state: "closed", closed_at: "2026-12-20T0" + number + ":00:00Z" })[0],
    status: "Declined" as const,
  }));
  const issues = [
    ...declined,
    ...parseIssue({ ...idea, number: 5 }),
    ...parseIssue({ ...idea, number: 6, labels: ["intake", "roadmap", "status:ready"] }),
    ...parseIssue({ ...idea, number: 7, labels: ["intake", "roadmap"], state: "closed", state_reason: "completed" }),
    ...parseIssue({ ...idea, number: 8, labels: ["area:factory"] }),
    ...parseIssue({ ...idea, number: 9, labels: ["intake", "status:in-progress", "status:triage", "status:blocked"] }),
    ...parseIssue({ ...idea, number: 10, labels: ["roadmap", "status:ready"] }),
    ...parseIssue({ ...idea, number: 11, labels: ["roadmap", "status:triage"] }),
    ...parseIssue({ ...idea, number: 12, labels: ["roadmap"] }),
  ];
  const feed = { ...sampleFeed, sampleIssues: false, issues };
  const groups = triageSummary(feed);
  expect(groups.Pending.map(item => item.number)).toEqual([5, 11, 12]);
  const pending = attentionItems({ ...feed, samplePulls: false, pulls: [] }).find(item => item.issue.number === 12);
  expect(pending).toBeUndefined();
  expect(groups.Accepted.map(item => item.number)).toEqual([6, 7, 10]);
  expect(groups.Held.map(item => item.number)).toEqual([9]);
  expect(groups.Declined.map(item => item.number)).toEqual([4, 3, 2, 1]);
  const released = { ...groups.Pending[0], triageNote: { author: "Factory", snippet: "No longer on hold.", url: repoUrl } };
  const resumed = { ...feed, issues: [released] };
  expect(triageSummary(resumed).Held).toEqual([]);
  expect(attentionItems(resumed)).toEqual([]);
  const cleared = { ...released, triageNote: { ...released.triageNote, snippet: "Waiting for approval is no longer necessary." } };
  expect(triageSummary({ ...feed, issues: [cleared] }).Pending).toEqual([cleared]);
  const building = { ...released, status: "In Progress" as const, labels: ["roadmap", "status:in-progress"] };
  const paused = { ...building, triageNote: { ...released.triageNote, snippet: "On hold pending owner approval." } };
  const testing = { ...building, number: 55, triageNote: { ...released.triageNote, snippet: "Waiting for CI before owner review." } };
  const lifted = { ...building, number: 56, triageNote: { ...released.triageNote, snippet: "On hold initially, but the hold has been lifted." } };
  const synced = { ...feed, issues: [paused, testing, lifted] };
  expect(triageSummary(synced).Held).toEqual([paused]);
  expect(attentionItems(synced).map(item => item.issue.number)).toEqual([paused.number]);
  expect(attentionItems(synced)[0].reasons).toEqual(["Triage on hold"]);
  for (const snippet of ["Still waiting on an owner decision.", "We're currently awaiting approval.", "Pending approval, but a mockup is not required."]) {
    const waiting = { ...released, triageNote: { ...released.triageNote, snippet } };
    const held = { ...feed, issues: [waiting] };
    expect(triageSummary(held).Held).toEqual([waiting]);
    expect(attentionItems(held)[0].reasons).toEqual(["Triage on hold"]);
  }
  expect(triageSummary({ ...feed, issues: [] }).Declined).toEqual([]);
  expect(triageSummary({ ...feed, sampleIssues: true })).toEqual({ Held: [], Pending: [], Accepted: [], Declined: [] });
});

test("Factory triage distinguishes product waits from activity updates and conditional releases", () => {
  const notes = [
    "On hold. Do not start until the hold is lifted.",
    "Waiting for final approval.",
    "Waiting for approval of the new room.",
    "On hold. If QA approves, the hold is lifted.",
    "Waiting for approval from the build lead.",
    "Waiting for approval by the test coordinator before launch.",
    "Waiting for final approval from the owner of the design system.",
    "Holding for the build lead.",
    "On hold until CI passes and owner sign-off.",
    "On hold until CI passes. Owner sign-off required.",
    "Awaiting input validation tests before merging.",
    "Waiting for approval before launch is no longer required.",
    "Holding a playtest tomorrow.",
    "On hold initially, but we’re no longer on hold.",
    "Waiting for final approval from the CI bot.",
    "Waiting for final approval from the build pipeline.",
    "Waiting for final approval from the CI check suite.",
    "Waiting for approval by the integration test workflow.",
    "On hold until CI passes.",
    "Holding for the build pipeline.",
  ];
  const issues = notes.map((snippet, number) => ({
    ...sampleFeed.issues[0], number: number + 1, labels: ["roadmap"], state: "open" as const,
    status: "In Progress" as const, dependsOn: [], triageNote: { author: "Factory", snippet, url: repoUrl },
  }));
  const feed = { ...sampleFeed, sampleIssues: false, issues, pulls: [] };
  expect(triageSummary(feed).Held).toEqual(issues.slice(0, 10));
  expect(triageSummary(feed).Accepted).toEqual(issues.slice(10));
  expect(attentionItems(feed).map(item => item.issue)).toEqual(issues.slice(0, 10));
});

test("Factory guidance uses the latest public request and does not infer unclaimed work", () => {
  const issue = { ...sampleFeed.issues[0], state: "open" as const, status: "Queued" as const, labels: ["status:ready"] };
  const hold = { ...issue, labels: ["status:blocked"] };
  const note = { author: "Maple", snippet: "Waiting for checks.", url: issue.url, updatedAt: issue.updatedAt };
  const owner = { author_association: "OWNER", user: { login: "Maple", type: "User" }, updated_at: "2026-12-21T10:00:00Z" };
  const decision = (body: string) => parseDecisionNote([{ ...owner, body }], issue)!;
  expect(guestGuidance({ ...hold, attentionQuestion: note }, false, [])?.label).toBe("On hold");
  const earlier = { ...note, snippet: "What color?" };
  expect(guestGuidance({ ...hold, attentionQuestion: earlier, triageNote: note }, false, [])?.reply).toBeFalsy();
  expect(guestGuidance({ ...hold, triageNote: earlier }, false, [])?.reply).toBe(true);
  const input = { ...hold, labels: ["status:needs-input"], attentionQuestion: earlier, triageNote: note };
  expect(guestGuidance(input, false, [])?.earlier).toBe(earlier);
  const latest = decision("A screenshot would help.");
  expect(guestGuidance({ ...input, triageNote: latest }, false, [])?.note).toBe(latest);
  const answered = decision("Which room? The garden. No reply needed.");
  expect(guestGuidance({ ...input, triageNote: answered }, false, [])?.reply).toBeFalsy();
  const scoped = decision("No action needed from reviewers. Please send a screenshot.");
  expect(guestGuidance({ ...input, triageNote: scoped }, false, [])?.reply).toBe(true);
  const steps = decision("To reproduce: send a chat message.");
  expect(guestGuidance({ ...hold, triageNote: steps }, false, [])?.reply).toBeFalsy();
  const reproduction = decision("No reply needed.\n\nTo reproduce:\n\nSend a chat message.");
  expect(guestGuidance({ ...input, triageNote: reproduction }, false, [])?.reply).toBeFalsy();
  expect(decision("To reproduce:\n\nSend a chat message.\n\nPlease confirm the room.").guestReply).toBe(true);
  const truncated = { ...note, snippet: "Which lantern would you…" };
  expect(guestGuidance({ ...input, attentionQuestion: truncated }, false, [])?.earlier).toBe(truncated);
  const instruction = decision("On hold. Send a screenshot.");
  expect(guestGuidance({ ...hold, triageNote: instruction }, false, [])?.reply).toBe(true);
  const request = decision("Please send a screenshot.");
  expect(decision("Please confirm: use the small lamp.").guestReply).toBe(true);
  expect(decision("Please confirm\r\n\r\nNo reply needed.").guestReply).toBe(false);
  expect(decision("No reply needed\n\nPlease confirm: use the small lamp.").guestReply).toBe(true);
  expect(guestGuidance({ ...hold, triageNote: request }, false, [])?.reply).toBe(true);
  expect(guestGuidance({ ...issue, status: "intake", triageNote: request }, false, [])?.reply).toBe(true);
  const blocked = decision("On hold: please send a screenshot.");
  expect(guestGuidance({ ...hold, triageNote: blocked }, false, [])?.reply).toBe(true);
  const withdrawn = decision("No reply needed. Thanks!");
  expect(guestGuidance({ ...input, triageNote: withdrawn }, false, [])?.reply).toBeFalsy();
  const handled = decision("No reply needed. The Factory will handle the rest.");
  expect(guestGuidance({ ...input, triageNote: handled }, false, [])?.reply).toBeFalsy();
  const confirm = decision("Please confirm that no further action is needed. Thanks!");
  expect(guestGuidance({ ...input, triageNote: confirm }, false, [])?.reply).toBe(true);
  expect(guestGuidance(issue, true, [])?.message).toContain("linked tasks");
  expect(guestGuidance(issue, false, [])?.message).not.toContain("builder");
  const pr = { ...sampleFeed.pulls[0], state: "open" as const, conflicts: true };
  expect(guestGuidance(pr, false, [pr])?.message).toContain("No guest reply");
  expect(guestGuidance(issue, false, [pr])?.label).toBe("Factory fix");
  const builder = decision("Builder: please confirm the fix.");
  expect(guestGuidance({ ...issue, triageNote: builder }, false, [pr])?.label).toBe("Factory fix");
  const checks = decision("Builder: can you rerun CI?");
  expect(guestGuidance({ ...issue, triageNote: checks }, false, [pr])?.label).toBe("Factory fix");
  expect(guestGuidance({ ...hold, triageNote: checks }, false, [])?.reply).toBeFalsy();
  expect(decision("Please attach a screenshot. Builder: can you rerun CI?").guestReply).toBe(true);
  expect(decision("Maintainer, can you approve? Which room did you visit?").guestReply).toBe(true);
  expect(guestGuidance({ ...issue, labels: ["roadmap"] }, false, [pr])?.label).toBe("Factory fix");
  const flagged = { ...pr, regressionAlert: {
    headSha: "abc", affectedPrs: [1], affectedIssues: [], affectedContributors: ["Maple"],
    summary: "Possible regression", updatedAt: pr.updatedAt, url: pr.url,
  } };
  expect(guestGuidance(flagged, false, [flagged])?.label).toBe("Review requested");
  expect(guestGuidance(hold, false, [flagged])?.label).toBe("Review requested");
  const named = { ...issue, status: "In Progress" as const, dependsOn: [],
    triageNote: decision("@Maple, please send a screenshot.") };
  expect(guestGuidance(named, false, [])?.reply).toBe(true);
  const followUp = decision("No reply needed. Which room would work instead?");
  expect(guestGuidance({ ...issue, triageNote: followUp }, false, [])?.reply).toBe(true);
  const wip = { ...pr, conflicts: false, checks: "failed" as const, labels: ["wip"] };
  expect(guestGuidance(wip, false, [wip])?.label).toBe("Factory fix");
  const quoted = decision("No reply needed. The question ‘Which room?’ is resolved.");
  expect(guestGuidance({ ...input, triageNote: quoted }, false, [])?.reply).toBeFalsy();
  expect(parseTrustedQuestion([{ ...owner, body: quoted.snippet }], true)?.snippet).toBe(quoted.snippet);
  const polite = decision("No reply needed, thanks!");
  expect(guestGuidance({ ...input, triageNote: polite }, false, [])?.reply).toBeFalsy();
  const history = [
    { ...owner, body: "Please send a screenshot." },
    { ...owner, body: "The task is still queued.", updated_at: "2026-12-21T11:00:00Z" },
  ];
  expect(parseTrustedQuestion(history)?.snippet).toBe(history[1].body);
  const context = guestGuidance({ ...input, triageNote: parseDecisionNote(history, input),
    attentionQuestion: parseTrustedQuestion(history) }, false, []);
  expect(context?.earlier?.snippet).toBe(history[0].body);
  expect(context?.note?.snippet).toBe(history[1].body);
  const continuing = guestGuidance({ ...issue, triageNote: parseDecisionNote(history, issue) }, false, []);
  expect(continuing?.earlier?.snippet).toBe(history[0].body);
  expect(continuing?.reply).toBe(true);
  const staffUpdate = { ...history[1], body: "Still waiting for your screenshot. Builder: can you rerun CI?" };
  const mixed = parseDecisionNote([history[0], staffUpdate], hold);
  expect(guestGuidance({ ...hold, triageNote: mixed }, false, [])?.earlier?.snippet).toBe(history[0].body);
  expect(mixed?.snippet).toBe(staffUpdate.body);
  expect(parseDecisionNote([staffUpdate], hold)?.guestReply).toBe(false);
  const withdrawnUpdate = { ...staffUpdate, body: "Still blocked. No reply needed. Builder: can you rerun CI?" };
  expect(parseDecisionNote([history[0], withdrawnUpdate], hold)?.guestReply).toBe(false);
  const confirmed = [history[0], { ...history[1], body: "Got it, queuing this now." }];
  expect(guestGuidance({ ...issue, triageNote: parseDecisionNote(confirmed, issue) }, false, [])?.reply).toBeFalsy();
  const acknowledged = [history[0], { ...history[1], body: "Thanks, we have the screenshot now." }];
  const paused = { ...hold, triageNote: parseDecisionNote(acknowledged, hold),
    attentionQuestion: parseTrustedQuestion(acknowledged) };
  expect(guestGuidance(paused, false, [])?.label).toBe("On hold");
  expect(paused.triageNote?.earlierRequest).toBeUndefined();
  const renewed = [{ ...owner, body: polite.snippet }, { ...history[1], body: "Please upload a screenshot." }];
  expect(guestGuidance({ ...input, triageNote: parseDecisionNote(renewed, input) }, false, [])?.reply).toBe(true);
  const released = { ...input, triageNote: polite, dependsOn: [] };
  const releasedFeed = { issues: [released], pulls: [], sampleIssues: false, samplePulls: false };
  const pending = [{ ...owner, body: earlier.snippet }, { ...history[1], body: note.snippet }];
  const scheduled = [pending[0], { ...history[1], body: "Queued for tomorrow." }];
  const queued = guestGuidance({ ...input, triageNote: parseDecisionNote(scheduled, input),
    attentionQuestion: parseTrustedQuestion(scheduled) }, false, []);
  expect(queued?.earlier?.snippet).toBe(earlier.snippet);
  expect(queued?.note?.snippet).toBe(scheduled[1].body);
  expect(parseDecisionNote([{ ...owner, body: "No reply needed." }, scheduled[1]], input)?.guestReply).toBe(false);
  for (const body of [
    "Queued for tomorrow. Thanks, we have the screenshot now.",
    "Still queued — screenshot received.",
    "Queued for tomorrow. Thanks for the screenshot!",
  ]) {
    const received = [history[0], { ...history[1], body }];
    const triageNote = parseDecisionNote(received, input);
    expect(triageNote?.earlierRequest).toBeUndefined();
    expect(guestGuidance({ ...input, triageNote }, false, [])?.reply).toBeFalsy();
    expect(guestGuidance({ ...hold, triageNote }, false, [])?.label).toBe("On hold");
  }
  expect(decision("Queued. We have the screenshot. Please send the log.").guestReply).toBe(true);
  expect(decision("We have the screenshot, but please send the logs.").guestReply).toBe(true);
  expect(decision("We have the screenshot from the tavern, but please send the logs.").guestReply).toBe(true);
  expect(decision("We have the screenshot, Builder, please rerun CI.").guestReply).not.toBe(true);
  expect(decision("Screenshot received; please share the logs.").guestReply).toBe(true);
  expect(decision("Builder, please share the logs.").guestReply).not.toBe(true);
  const logs = { ...owner, body: "Please send the logs." };
  const advance = { ...history[1], body: "Thanks for the logs in advance." };
  const expected = parseDecisionNote([logs, advance], input);
  expect(guestGuidance({ ...input, triageNote: expected }, false, [])?.reply).toBe(true);
  expect(expected?.earlierRequest?.snippet).toBe(logs.body);
  const thanks = { ...advance, body: "Thanks for the screenshot, in advance." };
  expect(parseDecisionNote([history[0], thanks], input)?.earlierRequest?.snippet).toBe(history[0].body);
  const screenshot = { ...history[1], body: "Queued. We have the screenshot." };
  const later = { ...owner, updated_at: "2026-12-21T12:00:00Z", body: "Still queued." };
  for (const comments of [[logs, screenshot], [logs, screenshot, later]]) {
    const triageNote = parseDecisionNote(comments, input);
    const guidance = guestGuidance({ ...input, triageNote }, false, []);
    expect(guidance?.reply).toBe(true);
    expect(guidance?.earlier?.snippet).toBe(logs.body);
  }
  const both = { ...owner, body: "Please send a screenshot and the logs." };
  expect(parseDecisionNote([both, screenshot], input)?.guestReply).toBe(true);
  const receivedLogs = { ...later, body: "Log received." };
  expect(parseDecisionNote([both, screenshot, receivedLogs], input)?.guestReply).toBe(false);
  expect(parseDecisionNote([logs, receivedLogs], input)?.guestReply).toBe(false);
  expect(decision("Please send the logs. Screenshot received.").guestReply).toBe(true);
  const answeredBy = (body: string, update: string) =>
    parseDecisionNote([{ ...owner, body }, { ...history[1], body: update }], input);
  for (const update of ["Screenshot and crash dump received.", "Details of how to reproduce it were received."]) {
    const triageNote = parseDecisionNote([both, { ...history[1], body: update }], issue);
    expect.soft(guestGuidance({ ...issue, triageNote }, false, [])?.reply, update).toBe(true);
  }
  expect(answeredBy("Please send a screenshot.", "Screenshot and crash dump received.")?.guestReply).toBe(false);
  expect(answeredBy("Please send details of how to reproduce it.",
    "Details of how to reproduce it were received.")?.guestReply).toBe(false);
  for (const update of ["Thanks for your answer.", "Thanks for the reply!", "We received your answer.",
    "Reply received.", "Thanks for answering!"]) {
    expect(answeredBy("Which room?", update)?.guestReply).toBe(false);
  }
  expect(answeredBy("Please send logs.", "Thanks for your reply.")?.guestReply).toBe(true);
  expect(answeredBy("Please send logs. Please send a screenshot.", "Screenshot received.")
    ?.earlierRequest?.snippet).toBe("Please send logs.");
  expect(answeredBy("Please send logs. Please send a screenshot.", "We have the screenshot and logs.")
    ?.guestReply).toBe(false);
  for (const body of [
    "Please send a screenshot and video.",
    "Please send the logs, video and screenshot.",
    "Which room is shown in the screenshot?",
    "Please confirm the room in the screenshot.",
  ]) {
    expect(answeredBy(body, "We have the screenshot and logs.")?.guestReply, body).toBe(true);
  }
  expect(answeredBy("Could you share a screenshot?", "Screenshot received.")?.guestReply).toBe(false);
  expect(answeredBy("Please send a screenshot and video.", "We have the screenshot and video.")
    ?.guestReply).toBe(false);
  const kitchen = "Please send a video of the kitchen.";
  expect(answeredBy(kitchen, "We received a video of the lobby.")?.guestReply).toBe(true);
  expect(answeredBy(kitchen, "We received a video of the kitchen.")?.guestReply).toBe(false);
  expect(answeredBy("Please send a video of the kitchen when you can.", "Video of the kitchen received.")
    ?.guestReply).toBe(false);
  expect(answeredBy("Please send a video.", "We received a video from the lobby.")?.guestReply).toBe(false);
  expect(answeredBy("Please send the screenshot and logs.", "Screenshot and logs received.")
    ?.guestReply).toBe(false);
  const lobbyRequest = "Please send a screenshot from the lobby and logs.";
  expect(decision("No problem, please send logs.").guestReply).toBe(true);
  expect(answeredBy(logs.body, "No problem, the logs were received.")?.guestReply).toBe(false);
  expect(answeredBy(history[0].body, "Screenshot received. No logs received yet?")?.guestReply).toBe(true);
  expect(answeredBy("No logs received yet?", "Logs received.")?.guestReply).toBe(false);
  expect(answeredBy("No logs received yet?", "Thanks for your reply.")?.guestReply).toBe(true);
  expect(answeredBy(both.body, "Screenshot for that was received.")?.guestReply).toBe(true);
  expect(answeredBy("Please send a screenshot.", "Screenshot for that was received.")?.guestReply).toBe(false);
  expect(answeredBy("Please send a screenshot and the logs from the session that were received yesterday.",
    "Screenshot received.")?.guestReply).toBe(true);
  expect(answeredBy(logs.body, "No video, but logs were received.")?.guestReply).toBe(false);
  for (const negative of ["No video, logs, or crash dump were received.", "Neither video nor logs were received.",
    "No video or logs were received.", "No video and logs were received.", "We received no video, logs, or crash dump."]) {
    expect.soft(answeredBy(both.body, "Screenshot received. " + negative)?.guestReply, negative).toBe(true);
    expect.soft(answeredBy(logs.body, negative)?.guestReply, negative).toBe(true);
  }
  const errorRequest = "Please send a screenshot of the error you received and the logs.";
  expect(answeredBy("Please send a screenshot and the logs received yesterday.",
    "Screenshot received.")?.guestReply).toBe(true);
  expect.soft(answeredBy("Please send a screenshot — still pending.",
    "Screenshot received.")?.guestReply).toBe(false);
  expect.soft(answeredBy("Please send the logs, the screenshot was received.",
    "Logs received.")?.guestReply).toBe(false);
  expect(answeredBy(errorRequest, "We received a screenshot of the error you received.")?.guestReply).toBe(true);
  expect(answeredBy(errorRequest, "We received a screenshot of the error you received and the logs.")
    ?.guestReply).toBe(false);
  const lobbyReceipt = "Screenshot from the lobby received and ";
  const pendingScreenshot = "Screenshot of the error the tester received yesterday, still pending.";
  expect(answeredBy(both.body, pendingScreenshot)?.earlierRequest?.snippet).toBe(both.body);
  expect(answeredBy(both.body, pendingScreenshot + " Logs received.")?.guestReply).toBe(true);
  expect(answeredBy(logs.body, pendingScreenshot + " Logs received.")?.guestReply).toBe(false);
  expect(answeredBy(lobbyRequest, lobbyReceipt + "logs received.")?.guestReply).toBe(false);
  for (const time of ["this morning", "yesterday", "just now"]) {
    const receipt = "Screenshot received " + time;
    expect(answeredBy(both.body, receipt + ".")?.earlierRequest?.snippet, time).toBe(both.body);
    expect(answeredBy(both.body, receipt + " and logs received.")?.guestReply, time).toBe(false);
  }
  for (const followUp of [
    "logs received were from the wrong session.",
    "logs received later will be reviewed separately.",
  ]) {
    const update = lobbyReceipt + followUp;
    expect(answeredBy(lobbyRequest, update)?.guestReply, update).toBe(true);
    expect(answeredBy("Please send a screenshot from the lobby.", update)?.guestReply, update).toBe(false);
  }
  for (const body of ["Please send logs, then please upload a video.", "Please send logs; please send a video.",
    "Please send logs and attach a video."]) {
    expect(answeredBy(body, "Video received.")?.guestReply, body).toBe(true);
    expect(answeredBy(body, "We received the logs and video.")?.guestReply, body).toBe(false);
  }
  const mixedAsk = "Could you confirm the room and send the logs?";
  for (const question of ["Did it crash", "Is it still happening", "Can you reproduce this"]) {
    const ask = question + ", and can you send the logs?";
    expect(answeredBy(ask, "Logs received.")?.guestReply, ask).toBe(true);
    expect(answeredBy(ask, "Logs received. Thanks for answering.")?.guestReply, ask).toBe(false);
  }
  const extra = "Please send the logs; also attach a video.";
  expect(answeredBy(extra, "Logs received.")?.guestReply).toBe(true);
  expect(answeredBy(extra, "Logs and video received.")?.guestReply).toBe(false);
  expect(answeredBy(mixedAsk, "Thanks for your reply.")?.guestReply).toBe(true);
  expect(answeredBy(mixedAsk, "Logs received.")?.guestReply).toBe(true);
  expect(answeredBy(mixedAsk, "Thanks for your reply. Logs received.")?.guestReply).toBe(false);
  expect(decision("Please send the logs; thanks for your reply.").guestReply).toBe(true);
  expect(answeredBy("Please send the logs; thanks for your reply.", "Logs received.")?.guestReply).toBe(false);
  expect(parseDecisionNote([history[0], { ...history[1], body: "Still waiting until we have the screenshot." }], hold)
    ?.earlierRequest?.snippet).toBe(history[0].body);
  const waiting = { ...hold, dependsOn: [], triageNote: parseDecisionNote(pending, hold),
    attentionQuestion: parseTrustedQuestion(pending) };
  expect(guestGuidance(waiting, false, [])?.earlier?.snippet).toBe(earlier.snippet);
  expect(attentionItems({ ...releasedFeed, issues: [waiting] })[0].reasons).toEqual(["Marked blocked", "Needs input"]);
  expect(attentionItems(releasedFeed)).toEqual([]);
  const postDeploy = decision("No reply needed. Post-deploy checks passed.");
  expect(guestGuidance({ ...input, triageNote: postDeploy }, false, [])?.reply).toBeFalsy();
  const approval = { ...released, triageNote: decision("No reply needed. On hold for owner approval.") };
  expect(attentionItems({ ...releasedFeed, issues: [approval] })[0].reasons).toEqual(["Triage on hold"]);
  const afterAnswer = [...confirmed, { ...owner, updated_at: "2026-12-21T12:00:00Z", body: "Still queued." }];
  const resolved = parseDecisionNote(afterAnswer, issue);
  expect(guestGuidance({ ...issue, triageNote: resolved }, false, [])?.reply).toBeFalsy();
  const long = { ...owner, body: "Garden path. ".repeat(20) + "Which path?" };
  const details = "Garden path. ".repeat(170);
  expect(decision(details + "Please attach a screenshot.").requestExcerpt).toBe("Please attach a screenshot.");
  const release = decision("Please share a screenshot. " + details + "\n\nNo reply needed.");
  expect(guestGuidance({ ...input, triageNote: release }, false, [])?.reply).toBeFalsy();
  expect(parseTrustedQuestion([{ ...owner, body: details + "Which path?" }], true)).toBeUndefined();
  expect(parseDecisionNote([{ ...owner, body: details + "Please visit spam.example." }], issue)).toBeUndefined();
  expect(guestGuidance({ ...issue, triageNote: decision(long.body) }, false, [])?.note?.snippet).toBe("Which path?");
  const delayed = parseDecisionNote([long, history[1]], input);
  expect(guestGuidance({ ...input, triageNote: delayed }, false, [])?.earlier?.snippet).toBe("Which path?");
  expect(attentionItems({ ...releasedFeed, issues: [{ ...released, labels: ["status:blocked"] }] })[0].reasons)
    .toEqual(["Marked blocked"]);
  const alert = { ...flagged, merged: false, conflicts: false, linkedIssues: [] };
  const feed = { issues: [named], pulls: [alert], sampleIssues: false, samplePulls: false };
  expect(attentionItems(feed).map(item => item.reasons)).toEqual([
    ["Review public request"], ["Review regression alert on PR #" + alert.number],
  ]);
});

test("Factory attention includes only human-needed items and excludes agent-handled work", () => {
  const task = { ...sampleFeed.issues[1], dependsOn: [], labels: ["roadmap", "status:ready"] };
  const regressionAlert = {
    headSha: "abc1234",
    affectedPrs: [40],
    affectedIssues: [17],
    affectedContributors: ["eambutu"],
    files: ["src/content/rooms/tavern/index.tsx"],
    summary: "May revert changes from #40 — comment before it merges.",
    updatedAt: "2026-12-21T12:00:00Z",
  };
  const feed: WorldFeed = {
    sampleIssues: false, samplePulls: false,
    issues: [
      { ...task, number: 10, dependsOn: [11, 12, 13, 99] },
      { ...task, number: 11, status: "In Progress" },
      { ...task, number: 12, status: "Shipped", state: "closed" },
      { ...task, number: 13, status: "Declined", state: "closed" },
      { ...task, number: 14, status: "intake", labels: ["status:triage"] },
      { ...task, number: 15, labels: ["question"] },
      { ...task, number: 16 },
      { ...task, number: 17 },
      { ...task, number: 18 },
      { ...task, number: 19, labels: ["roadmap", "status:queued"] },
      { ...task, number: 20, dependsOn: [11, 99] },
      { ...task, number: 21 },
      { ...task, number: 22 },
    ],
    pulls: [
      { ...sampleFeed.pulls[0], number: 40, state: "open", merged: false, linkedIssues: [17], checks: "passed" },
      { ...sampleFeed.pulls[1], number: 42, state: "open", merged: false, linkedIssues: [18], checks: "failed" },
      { ...sampleFeed.pulls[2], number: 41, state: "open", merged: false, conflicts: true },
      { ...sampleFeed.pulls[0], number: 43, state: "open", merged: false, linkedIssues: [21, 22], regressionAlert },
      { ...sampleFeed.pulls[1], number: 44, state: "open", merged: false, labels: ["status:on-hold"] },
      { ...sampleFeed.pulls[2], number: 45, state: "open", merged: false, regressionAlert },
      { ...sampleFeed.pulls[0], number: 46, state: "open", merged: false, labels: ["do-not-merge"] },
      { ...sampleFeed.pulls[1], number: 48, state: "open", merged: false, draft: false, labels: ["wip"] },
      { ...sampleFeed.pulls[2], number: 49, state: "open", merged: false, draft: true, labels: ["wip"] },
    ],
  };
  expect(attentionItems(feed).map(({ issue, reasons }) => [issue.number, reasons])).toEqual([
    [10, ["Dependency #13 was declined"]],
    [15, ["Needs input"]],
    [21, ["Review regression alert on PR #43"]],
    [44, ["PR #44 on hold"]],
    [45, ["Review regression alert on PR #45"]],
    [46, ["PR #46 on hold"]],
    [48, ["PR #48 on hold"]],
  ]);
  expect(attentionItems({ ...feed, sampleIssues: true }).map(({ issue }) => issue.number)).toEqual([43, 44, 45, 46, 48]);
  expect(attentionItems({ ...feed, sampleIssues: true, samplePulls: true })).toEqual([]);

  // A shared held PR attaches deterministically to an already-held linked issue regardless of feed order.
  const unblocked = { ...task, number: 30 };
  const heldIssue = { ...task, number: 31, labels: ["roadmap", "hold"] };
  const sharedPr = { ...sampleFeed.pulls[0], number: 47, state: "open" as const, merged: false, linkedIssues: [30, 31], regressionAlert };
  const forward = attentionItems({ sampleIssues: false, samplePulls: false, issues: [unblocked, heldIssue], pulls: [sharedPr] });
  const reversed = attentionItems({ sampleIssues: false, samplePulls: false, issues: [heldIssue, unblocked], pulls: [sharedPr] });
  expect(forward.map(({ issue, reasons }) => [issue.number, reasons])).toEqual([[31, ["On hold", "Review regression alert on PR #47"]]]);
  expect(reversed.map(({ issue, reasons }) => [issue.number, reasons])).toEqual([[31, ["On hold", "Review regression alert on PR #47"]]]);
});

test("attentionSteps maps each reason to its owner and keeps requester questions visible on blocked items", () => {
  const blockedWithQuestion = {
    ...sampleFeed.issues[1],
    number: 50,
    dependsOn: [],
    labels: ["roadmap", "status:blocked"],
    attentionQuestion: { author: "eambutu", snippet: "Should this replace the lamp?", url: repoUrl + "/issues/50#issuecomment-1" },
  };
  const blockedWithStatement = {
    ...sampleFeed.issues[1],
    number: 51,
    dependsOn: [],
    labels: ["roadmap", "status:blocked"],
    attentionQuestion: { author: "eambutu", snippet: "Paused until the upstream shader lands.", url: repoUrl + "/issues/51#issuecomment-1" },
  };
  const requesterHold = {
    ...sampleFeed.issues[1],
    number: 52,
    dependsOn: [],
    labels: ["roadmap"],
    status: "In Progress" as const,
    triageNote: { author: "eambutu", snippet: "Waiting for input from the requester before starting.", url: repoUrl + "/issues/52" },
  };
  const maintainerHoldMentioningRequester = {
    ...sampleFeed.issues[1],
    number: 53,
    dependsOn: [],
    labels: ["roadmap"],
    status: "In Progress" as const,
    triageNote: { author: "eambutu", snippet: "Waiting on product approval, mockups from the requester look great.", url: repoUrl + "/issues/53" },
  };
  const items = attentionItems({
    sampleIssues: false,
    samplePulls: false,
    issues: [blockedWithQuestion, blockedWithStatement, requesterHold, maintainerHoldMentioningRequester],
    pulls: [],
  });
  expect(items.map(({ issue, reasons }) => [issue.number, reasons])).toEqual([
    [50, ["Marked blocked", "Needs input"]],
    [51, ["Marked blocked"]],
    [52, ["Needs input"]],
    [53, ["Triage on hold"]],
  ]);
  expect(attentionSteps(items[0]!.reasons).map(step => step.owner)).toEqual(["Maintainer", "Requester"]);
  expect(attentionSteps(["Review public request"])[0].owner).toBe("Requester");

  expect(attentionSteps([
    "Waiting for #572",
    "Awaiting triage",
    "Queued · PR data unavailable",
    "Queued for a builder · no open PR in this feed",
    "Fix checks on PR #600",
    "Review public question",
    "Unknown reason",
  ])).toEqual([
    { owner: "Factory", next: "Depends on #572 shipping first. Nothing for visitors to do." },
    { owner: "Maintainer", next: "A maintainer decides whether to build it. Nothing for visitors to do." },
    { owner: "Builder", next: "Accepted with no linked PR in this feed yet; waiting for a builder to pick it up." },
    { owner: "Builder", next: "The builder updates PR #600. Nothing for visitors to do." },
    { owner: "Requester", next: "The latest public note includes a question. If you suggested this, open it to see if it is for you." },
  ]);
});

test.describe("Factory health dashboard on a narrow phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 660 } });

  test("switches from metrics to product triage notes and attention reasons", async ({ page }) => {
    const url = repoUrl + "/issues/40";
    const feed: WorldFeed = {
      sampleIssues: false, samplePulls: false, pulls: [],
      health: { queueMinutes: 0.5, mergeMinutes: 12.5, mergesPerHour: 4, redMinutes: 0 },
      issues: [{
        ...sampleFeed.issues[0], number: 40, url, title: "Visitor idea (general) — Paper lanterns",
        labels: ["intake", "duplicate"], state: "closed", status: "Declined",
        triageNote: { author: "Tavern Factory", snippet: "Already planned for the garden.", url },
      }, {
        ...sampleFeed.issues[1], number: 41, url: repoUrl + "/issues/41", title: "Plant a rose garden",
        labels: ["intake", "status:triage"], status: "intake", dependsOn: [],
        triageNote: { author: "Tavern Factory", snippet: "Waiting for an owner decision on location.", url: repoUrl + "/issues/41" },
      }, {
        ...sampleFeed.issues[1], number: 43, url: repoUrl + "/issues/43", title: "Snowy path",
        labels: ["intake", "roadmap", "status:ready"], dependsOn: [],
        triageNote: { author: "Tavern Factory", snippet: "Fits the snowy garden theme.", url: repoUrl + "/issues/43" },
      }, {
        ...sampleFeed.issues[1], number: 44, url: repoUrl + "/issues/44", title: "An extra bench",
        labels: ["status:triage"], status: "intake", dependsOn: [],
      }],
    };
    await page.route("**/api/github/feed", route => route.fulfill({ json: feed }));
    await page.goto("/?open=factory-health");
    const sheet = page.getByRole("dialog", { name: "Factory Health" });
    const metrics = sheet.getByRole("region", { name: "Factory health" });
    await expect(metrics).toContainText(/Merges \/ hr\s*4\.0/);
    await expect(metrics).toContainText(/Median queue\s*0\.5m/);
    await expect(metrics).toContainText(/Median PR to merge\s*12\.5m/);
    await metrics.getByRole("button", { name: "Triage" }).tap();
    for (const name of ["Held", "Declined", "Accepted", "Pending"]) {
      await expect(metrics.getByRole("heading", { name: name + " · 1" })).toBeVisible();
    }
    await expect(metrics.getByRole("button", { name: /Snowy path/ })).toContainText("Fits the snowy garden theme.");
    const idea = metrics.getByRole("link", { name: /Paper lanterns/ });
    await expect(idea).toHaveAttribute("href", url);
    const note = metrics.getByRole("button", { name: /Paper lanterns/ });
    await note.tap();
    await expect(note).toHaveAttribute("aria-expanded", "true");
    await expect(note).toContainText("Tavern Factory: Already planned for the garden.");
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: "smoke-screenshots/factory-triage-phone.png" });
    await page.setViewportSize({ width: 1280, height: 880 });
    await page.screenshot({ path: "smoke-screenshots/factory-triage.png" });
    await expect(sheet.getByRole("button", { name: "Attention · 1" })).toBeVisible();
    await sheet.getByRole("button", { name: "Attention · 1" }).tap();
    await expect(metrics.getByRole("heading", { name: "Needs human attention · 1" })).toBeVisible();
    const held = sheet.getByRole("button", { name: /Plant a rose garden/ });
    await held.tap();
    await expect(held).toContainText("Triage on hold");
    await expect(held).toContainText("Waiting for an owner decision on location.");
    await expect(idea).toBeHidden();
    await expect(metrics.getByRole("button", { name: /Snowy path/ })).toBeHidden();
    await expect(metrics.getByRole("button", { name: /An extra bench/ })).toBeHidden();
    await page.screenshot({ path: "smoke-screenshots/factory-attention.png" });
    await metrics.getByRole("button", { name: "Metrics" }).tap();
    await expect(metrics).toContainText(/Median PR to merge\s*12\.5m/);
  });
});

for (const mobile of [false, true]) {
  const device = mobile ? "phone" : "desktop";
  test.describe("Basement side monitors on " + device, () => {
    test.use({ hasTouch: mobile, isMobile: mobile, viewport: mobile ? { width: 844, height: 390 } : { width: 1600, height: 900 } });

    test("open Factory Health on the left and Top Prompters on the right", async ({ page }) => {
      const health = { queueMinutes: 1.5, mergesPerHour: 6, redMinutes: 0, mergeBuckets: [2, 3, 1, 2, 3, 1] };
      const people = ["Pine", "Juniper", "Maple", "Mochi", "Birch"].map((name, i) => ({
        name, ideas: [5, 9, 12, 3, 1][i], declined: 0, shipped: [],
      }));
      await page.route("**/api/github/feed", route => route.fulfill({
        json: { ...sampleFeed, health, recentCi: { completed: 20, passed: 19 } },
      }));
      let requests = 0;
      await page.route("**/api/github/feed?prompters=1", route => {
        requests++;
        return route.fulfill({ json: people });
      });
      await visit(page, "basement", [0, 0, -2.6]);
      await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
      await page.waitForFunction(() => !!window.cafeScene.getObjectByName("Top Prompters"));
      const cameraX = await page.evaluate(() => window.cafeCamera.position.x);
      await page.screenshot({ path: "smoke-screenshots/monitors-" + device + ".png" });
      for (const title of ["Factory Health", "Top Prompters"]) {
        const center = await page.evaluate(title => {
          const screen = window.cafeScene.getObjectByName(title)!;
          return screen.getWorldPosition(screen.position.clone()).toArray();
        }, title);
        expect(Math.sign(center[0])).toBe(title === "Factory Health" ? -1 : 1);
        const point = await project(page, center);
        if (mobile) await page.touchscreen.tap(point.x, point.y);
        else await page.mouse.click(point.x, point.y);
        const sheet = page.getByRole("dialog", { name: title });
        if (title === "Factory Health") {
          await expect(sheet).toContainText(/CI pass rate\s*95%/);
          await expect(sheet.getByRole("button", { name: "Triage" })).toBeVisible();
          await page.screenshot({ path: "smoke-screenshots/health-" + device + ".png" });
        } else {
          await expect(sheet.getByRole("listitem").first()).toContainText("Maple");
          expect(requests).toBe(1);
        }
        if (mobile) await sheet.getByRole("button", { name: "Close" }).tap();
        else await page.keyboard.press("Escape");
        await expect(sheet).toBeHidden();
        await page.waitForFunction(x => Math.abs(window.cafeCamera.position.x - x) < 0.05, cameraX);
      }
    });
  });
}
