import assert from "node:assert/strict";
import test from "node:test";
import { regressionBlocker } from "./review-gate.cjs";
import {
  buildRegressionAlertPayload,
  compareDiffsForRegression,
  detectRegressions,
  formatRegressionComment,
  isSameContributorWork,
  isTrustedIssueCreator,
  parseLinkedIssues,
  parsePrNumberFromSubject,
  parseRequesterHandleFromIssueBody,
  parseUnifiedDiff,
  REGRESSION_ALERT_PREFIX,
  REGRESSION_RESOLVED_MARKER,
  syncPrCommentAndLabel,
} from "./detect-pr-regression.mjs";

test("a satisfied check stays silent on reruns and pushes, but new affected work or objections reopen it", async t => {
  const hit = {
    commitSha: "abcdefabc", prNumber: 365, linkedIssues: [350], contributors: ["ForisKuang"],
    evidence: { deletedAddedFiles: [], totalRevertedAdded: 4, fileMatches: [{ file: "src/core/volleyball.ts" }] },
  };
  const payload = buildRegressionAlertPayload({ headSha: "old", hits: [hit] });
  const alert = {
    id: 10, user: { type: "Bot", login: "github-actions[bot]" }, updated_at: "2026-12-21T10:00:00Z",
    body: formatRegressionComment(payload, [hit]),
  };
  const approval = {
    user: { type: "User", login: "foriskuang" }, updated_at: "2026-12-21T10:05:00Z",
    body: "Safe to merge.\n\nMerge check: old at 2026-12-21T10:00:00.000Z",
  };
  const comments = [alert, approval];
  const writes = [];
  let edited;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (options.method === "GET") {
      const start = (Number(new URL(url).searchParams.get("page")) - 1) * 100;
      return Response.json(comments.slice(start, start + 100));
    }
    if (options.method === "PATCH") edited = JSON.parse(options.body).body;
    writes.push(options.method + " " + new URL(url).pathname);
    return Response.json({});
  });
  const sync = (headSha, hits) => syncPrCommentAndLabel({ repository: "example/cafe", prNumber: 7, headSha, hits, token: "test" });
  assert.equal(await sync("old", [hit]), null);
  assert.deepEqual(writes.splice(0), ["DELETE /repos/example/cafe/issues/7/labels/needs-regression-check"]);
  assert.equal(await sync("new", [hit]), null);
  assert.deepEqual(writes.splice(0), [
    "PATCH /repos/example/cafe/issues/comments/10",
    "DELETE /repos/example/cafe/issues/7/labels/needs-regression-check",
  ]);
  assert.doesNotMatch(edited, /@ForisKuang|Action needed/);
  const carried = { ...alert, body: edited, updated_at: "2026-12-21T10:05:30Z" };
  assert.equal(regressionBlocker([carried, approval], "new"), null);
  assert.match(regressionBlocker([carried, approval, {
    ...approval, updated_at: "2026-12-21T10:06:00Z", body: "Do not merge.",
  }], "new"), /requested changes/);
  assert.ok(await sync("new", [{ ...hit, prNumber: 366 }]));
  assert.ok(await sync("new", [{ ...hit, commitSha: "111111111" }]));
  assert.ok(writes.includes("PATCH /repos/example/cafe/issues/comments/10"));
  assert.equal(await sync("old", []), null);
  assert.ok(edited.startsWith(REGRESSION_RESOLVED_MARKER));
  comments.push({ ...approval, updated_at: "2026-12-21T10:06:00Z", body: "Do not merge." });
  assert.equal(regressionBlocker([{ ...alert, body: edited }, ...comments.slice(1)], "old"), null);
  assert.ok(await sync("new", [hit]));
  // The newest eligible response can be beyond the first five pages.
  comments.splice(1, 2, ...Array(499).fill({}), approval);
  assert.equal(await sync("new", [hit]), null);
  comments.push({ ...approval, updated_at: "2026-12-21T10:08:00Z", body: "Do not merge." });
  assert.ok(await sync("new", [hit]));
});

const sampleCommitDiff = parseUnifiedDiff(`
diff --git a/src/core/volleyball.ts b/src/core/volleyball.ts
index 1111111..2222222 100644
--- a/src/core/volleyball.ts
+++ b/src/core/volleyball.ts
@@ -10,2 +10,5 @@
-const MAX_SPIKE_HEIGHT = 2.4;
-export function allowOffNetSpike() { return false; }
+const MAX_SPIKE_HEIGHT = 3.2;
+export function allowOffNetSpike() { return true; }
+export function detectMistimedSpike(height: number) {
+  return height < 1.1 || height > MAX_SPIKE_HEIGHT;
+}
`);

test("parseUnifiedDiff tracks added, deleted, and modified files and substantive lines", () => {
  const diff = parseUnifiedDiff(`
diff --git a/src/content/rooms/lounge/index.tsx b/src/content/rooms/lounge/index.tsx
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/src/content/rooms/lounge/index.tsx
@@ -0,0 +1,2 @@
+export const loungeSlug = "lounge";
+export function LoungeRoom() { return null; }
diff --git a/src/old.ts b/src/old.ts
deleted file mode 100644
index 2222222..0000000
--- a/src/old.ts
+++ /dev/null
@@ -1 +0,0 @@
-export const legacy = true;
`);
  assert.equal(diff.get("src/content/rooms/lounge/index.tsx")?.status, "added");
  assert.equal(diff.get("src/content/rooms/lounge/index.tsx")?.addedLines.length, 2);
  assert.equal(diff.get("src/old.ts")?.status, "deleted");
  assert.equal(diff.get("src/old.ts")?.removedLines.length, 1);
});

test("compareDiffsForRegression flags reverted hunks and deleted newly-added files", () => {
  const revertPrDiff = parseUnifiedDiff(`
diff --git a/src/core/volleyball.ts b/src/core/volleyball.ts
index 2222222..3333333 100644
--- a/src/core/volleyball.ts
+++ b/src/core/volleyball.ts
@@ -10,5 +10,2 @@
-const MAX_SPIKE_HEIGHT = 3.2;
-export function allowOffNetSpike() { return true; }
-export function detectMistimedSpike(height: number) {
-  return height < 1.1 || height > MAX_SPIKE_HEIGHT;
-}
+const MAX_SPIKE_HEIGHT = 2.4;
+export function allowOffNetSpike() { return false; }
`);

  const evidence = compareDiffsForRegression(revertPrDiff, sampleCommitDiff);
  assert.equal(evidence.matched, true);
  assert.equal(evidence.totalRevertedAdded, 4);
  assert.equal(evidence.totalRestoredDeleted, 2);
  assert.deepEqual(evidence.fileMatches.map((m) => m.file), ["src/core/volleyball.ts"]);

  const addedFileCommit = parseUnifiedDiff(`
diff --git a/src/content/interactables/jukebox/index.tsx b/src/content/interactables/jukebox/index.tsx
new file mode 100644
--- /dev/null
+++ b/src/content/interactables/jukebox/index.tsx
@@ -0,0 +1 @@
+export const jukebox = true;
`);
  const deleteFilePr = parseUnifiedDiff(`
diff --git a/src/content/interactables/jukebox/index.tsx b/src/content/interactables/jukebox/index.tsx
deleted file mode 100644
--- a/src/content/interactables/jukebox/index.tsx
+++ /dev/null
@@ -1 +0,0 @@
-export const jukebox = true;
`);
  const deletedEvidence = compareDiffsForRegression(deleteFilePr, addedFileCommit);
  assert.equal(deletedEvidence.matched, true);
  assert.deepEqual(deletedEvidence.deletedAddedFiles, ["src/content/interactables/jukebox/index.tsx"]);
});

test("compareDiffsForRegression avoids false positives on additive edits and ignored generated files", () => {
  const additivePrDiff = parseUnifiedDiff(`
diff --git a/src/core/volleyball.ts b/src/core/volleyball.ts
index 2222222..4444444 100644
--- a/src/core/volleyball.ts
+++ b/src/core/volleyball.ts
@@ -20,0 +20,3 @@
+export function serveSpinFactor(speed: number) {
+  return Math.min(1, speed * 0.2);
+}
diff --git a/src/generated-content.ts b/src/generated-content.ts
index 1111111..2222222 100644
--- a/src/generated-content.ts
+++ b/src/generated-content.ts
@@ -1,4 +1,1 @@
-import a from "./a";
-import b from "./b";
-import c from "./c";
-import d from "./d";
+import e from "./e";
`);
  const generatedCommit = parseUnifiedDiff(`
diff --git a/src/generated-content.ts b/src/generated-content.ts
index 0000000..1111111
--- a/src/generated-content.ts
+++ b/src/generated-content.ts
@@ -1 +1,4 @@
+import a from "./a";
+import b from "./b";
+import c from "./c";
+import d from "./d";
`);
  assert.equal(compareDiffsForRegression(additivePrDiff, sampleCommitDiff).matched, false);
  assert.equal(compareDiffsForRegression(additivePrDiff, generatedCommit).matched, false);
});

test("detectRegressions distinguishes different contributors even when built by a bot", () => {
  const revertPrDiff = parseUnifiedDiff(`
diff --git a/src/core/volleyball.ts b/src/core/volleyball.ts
--- a/src/core/volleyball.ts
+++ b/src/core/volleyball.ts
@@ -10,5 +10,2 @@
-const MAX_SPIKE_HEIGHT = 3.2;
-export function allowOffNetSpike() { return true; }
-export function detectMistimedSpike(height: number) {
-  return height < 1.1 || height > MAX_SPIKE_HEIGHT;
-}
+const MAX_SPIKE_HEIGHT = 2.4;
+export function allowOffNetSpike() { return false; }
`);

  const recentCommits = [
    {
      sha: "abcdef1234567890",
      prNumber: 365,
      subject: "Allow off-net spikes (#365)",
      author: "devin-ai-integration[bot]",
      linkedIssues: [350],
      contributors: ["ForisKuang"],
      diff: sampleCommitDiff,
    },
  ];

  // Different issue built by the same bot MUST still trigger a regression alert.
  const botHits = detectRegressions({
    pr: { number: 390, author: "devin-ai-integration[bot]", title: "Tune volleyball physics", linkedIssues: [385] },
    prDiff: revertPrDiff,
    recentCommits,
  });
  assert.equal(botHits.length, 1);
  assert.equal(botHits[0].prNumber, 365);

  // Follow-up PR for the same linked issue is skipped.
  assert.equal(
    isSameContributorWork(
      { number: 391, author: "devin-ai-integration[bot]", linkedIssues: [350] },
      recentCommits[0],
    ),
    true,
  );

  // Human editing their own requested feature is skipped.
  assert.equal(
    isSameContributorWork(
      { number: 392, author: "ForisKuang", linkedIssues: [399] },
      recentCommits[0],
    ),
    true,
  );

  const payload = buildRegressionAlertPayload({ headSha: "deadbeef1234", hits: botHits });
  assert.deepEqual(payload.affectedPrs, [365]);
  assert.deepEqual(payload.affectedIssues, [350]);
  assert.deepEqual(payload.affectedContributors, ["ForisKuang"]);
  assert.deepEqual(payload.files, ["src/core/volleyball.ts"]);

  const comment = formatRegressionComment(payload, botHits);
  assert.ok(comment.startsWith(REGRESSION_ALERT_PREFIX));
  assert.match(comment, /@ForisKuang/);
  assert.match(comment, /PR #365/);
});

test("helpers extract linked issues, PR numbers, and requester GitHub handles", () => {
  assert.deepEqual(parseLinkedIssues("Closes #385 and Part of eambutu/living-xmas-cozy-cafe#390", "eambutu/living-xmas-cozy-cafe"), [385, 390]);
  assert.equal(parsePrNumberFromSubject("Notify requesters in-game (#378)"), 378);
  assert.equal(
    parseRequesterHandleFromIssueBody("Requested by: Foris · tavern · GitHub ForisKuang · 83aa6d9f\nVisitor: Foris"),
    "ForisKuang",
  );
  assert.equal(
    parseRequesterHandleFromIssueBody("Requested by: Guest · tavern · 83aa6d9f"),
    null,
  );
});

test("isTrustedIssueCreator rejects editable public issues from untrusted users", () => {
  assert.equal(isTrustedIssueCreator({ author_association: "OWNER", user: { login: "eambutu" } }), true);
  assert.equal(isTrustedIssueCreator({ author_association: "NONE", user: { login: "devin-ai-integration[bot]" } }), true);
  assert.equal(isTrustedIssueCreator({ author_association: "NONE", user: { login: "random-attacker" } }), false);
  assert.equal(isTrustedIssueCreator({ author_association: "CONTRIBUTOR", user: { login: "public-user" } }), false);
});

test("compareDiffsForRegression ignores moved code within a file and unchanged file renames", () => {
  const movedPrDiff = parseUnifiedDiff(`
diff --git a/src/core/volleyball.ts b/src/core/volleyball.ts
index 2222222..5555555 100644
--- a/src/core/volleyball.ts
+++ b/src/core/volleyball.ts
@@ -10,5 +10,0 @@
-const MAX_SPIKE_HEIGHT = 3.2;
-export function allowOffNetSpike() { return true; }
-export function detectMistimedSpike(height: number) {
-  return height < 1.1 || height > MAX_SPIKE_HEIGHT;
-}
@@ -40,0 +40,5 @@
+const MAX_SPIKE_HEIGHT = 3.2;
+export function allowOffNetSpike() { return true; }
+export function detectMistimedSpike(height: number) {
+  return height < 1.1 || height > MAX_SPIKE_HEIGHT;
+}
`);
  const movedEvidence = compareDiffsForRegression(movedPrDiff, sampleCommitDiff);
  assert.equal(movedEvidence.matched, false);

  const addedFileCommit = parseUnifiedDiff(`
diff --git a/src/content/interactables/jukebox/index.tsx b/src/content/interactables/jukebox/index.tsx
new file mode 100644
--- /dev/null
+++ b/src/content/interactables/jukebox/index.tsx
@@ -0,0 +1 @@
+export const jukebox = true;
`);
  const renamedFilePr = parseUnifiedDiff(`
diff --git a/src/content/interactables/jukebox/index.tsx b/src/content/interactables/retro-jukebox/index.tsx
similarity index 100%
rename from src/content/interactables/jukebox/index.tsx
rename to src/content/interactables/retro-jukebox/index.tsx
`);
  const renamedEvidence = compareDiffsForRegression(renamedFilePr, addedFileCommit);
  assert.equal(renamedEvidence.matched, false);

  const renamedWithRevertPr = parseUnifiedDiff(`
diff --git a/src/core/volleyball.ts b/src/core/volleyball-court.ts
similarity index 65%
rename from src/core/volleyball.ts
rename to src/core/volleyball-court.ts
--- a/src/core/volleyball.ts
+++ b/src/core/volleyball-court.ts
@@ -10,5 +10,2 @@
-const MAX_SPIKE_HEIGHT = 3.2;
-export function allowOffNetSpike() { return true; }
-export function detectMistimedSpike(height: number) {
-  return height < 1.1 || height > MAX_SPIKE_HEIGHT;
-}
+const MAX_SPIKE_HEIGHT = 2.4;
+export function allowOffNetSpike() { return false; }
`);
  const renamedRevertEvidence = compareDiffsForRegression(renamedWithRevertPr, sampleCommitDiff);
  assert.equal(renamedRevertEvidence.matched, true);
  assert.equal(renamedRevertEvidence.totalRevertedAdded, 4);
});
