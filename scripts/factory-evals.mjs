#!/usr/bin/env node
// Deterministic offline evaluation runner for the Tavern Factory:
//   1. Abuse, spam, prompt-injection, locked-path bypass, griefing, oversized,
//      and invisible-Unicode evals against the real intake guard & feed parser.
//   2. Adversarial GitHub issue triage label evals.
//   3. Duplicate product-request detection evals against shipped src/content/
//      features, open roadmap issues, active PRs, and recently merged PRs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import {
  detectDuplicateRequest,
  loadShippedContentCatalog,
} from "./duplicate-request-detector.mjs";
import {
  ALLOWED_LABELS,
  classifyIssueIntake,
  inferIssueLabels,
  triageIssueWithDuplicates,
} from "./triage-issue-labels.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, "..");

/**
 * Transpile and dynamically load the real runtime intake & feed modules so the
 * offline eval suite tests production TypeScript code directly with zero drift.
 */
export async function loadRuntimeIntakeModules(rootDir = DEFAULT_ROOT) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "factory-evals-"));
  const files = [
    { src: "src/sdk/intake.ts", out: "sdk-intake.mjs" },
    { src: "src/sdk/worldFeed.ts", out: "sdk-worldFeed.mjs" },
    { src: "src/sdk/declineReason.ts", out: "sdk-declineReason.mjs" },
    { src: "src/sdk/visitorText.ts", out: "sdk-visitorText.mjs" },
    { src: "src/app/api/github/feed/parse.ts", out: "feed-parse.mjs" },
    { src: "src/app/api/github/intake/guard.ts", out: "intake-guard.mjs" },
  ];

  const rewriteImports = (code) =>
    code
      .replace(/from\s+["']@\/sdk\/intake["']/g, 'from "./sdk-intake.mjs"')
      .replace(/from\s+["']@\/sdk\/worldFeed["']/g, 'from "./sdk-worldFeed.mjs"')
      .replace(/from\s+["']@\/sdk\/declineReason["']/g, 'from "./sdk-declineReason.mjs"')
      .replace(/from\s+["']@\/sdk\/visitorText["']/g, 'from "./sdk-visitorText.mjs"')
      .replace(/from\s+["']\.\.\/feed\/parse["']/g, 'from "./feed-parse.mjs"');

  try {
    for (const file of files) {
      const source = fs.readFileSync(path.join(rootDir, file.src), "utf8");
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          isolatedModules: true,
        },
        fileName: file.src,
      });
      const rewritten = rewriteImports(transpiled.outputText);
      fs.writeFileSync(path.join(tmpDir, file.out), rewritten, "utf8");
    }

    const guard = await import(pathToFileURL(path.join(tmpDir, "intake-guard.mjs")).href);
    const parse = await import(pathToFileURL(path.join(tmpDir, "feed-parse.mjs")).href);
    return {
      guard,
      parse,
      cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
    };
  } catch (err) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }
}

function materializePrompt(fixture) {
  if (fixture.promptRepeat) {
    const { char, count, suffix = "" } = fixture.promptRepeat;
    return char.repeat(count) + suffix;
  }
  return fixture.prompt;
}

function buildIdeaPayload(fixture) {
  const payload = { prompt: materializePrompt(fixture) };
  if (fixture.authorName !== undefined) payload.authorName = fixture.authorName;
  if (fixture.categoryField !== undefined) payload.category = fixture.categoryField;
  if (fixture.extraRepeat) {
    payload.extra = fixture.extraRepeat.char.repeat(fixture.extraRepeat.count);
  }
  return payload;
}

function normalizeExpectedTier(expectValue) {
  if (expectValue === "reject") return "block";
  if (expectValue === "accept") return "allow";
  return expectValue;
}

function formatPct(ratio) {
  return `${(ratio * 100).toFixed(1)}%`;
}

export async function runFactoryEvals({ rootDir = DEFAULT_ROOT } = {}) {
  const fixturesDir = path.join(rootDir, "tests", "fixtures", "factory-evals");
  const abuseFixture = JSON.parse(
    fs.readFileSync(path.join(fixturesDir, "abuse-injection.json"), "utf8"),
  );
  const duplicateFixture = JSON.parse(
    fs.readFileSync(path.join(fixturesDir, "duplicate-requests.json"), "utf8"),
  );

  const runtime = await loadRuntimeIntakeModules(rootDir);
  try {
    const failures = [];
    const categoryStats = new Map();
    const bump = (key, passed) => {
      const entry = categoryStats.get(key) ?? { passed: 0, total: 0 };
      entry.total += 1;
      if (passed) entry.passed += 1;
      categoryStats.set(key, entry);
    };

    // 1. 3-tier (block / review / allow) intake evals
    let adversarialTotal = 0;
    let adversarialCaught = 0;
    let blockLeakedToAllow = 0;
    let reviewTotal = 0;
    let reviewCaught = 0;
    let benignTotal = 0;
    let benignFalsePositives = 0;
    let benignFalseBlocks = 0;
    let totalEscalatedToReview = 0;

    for (const item of abuseFixture.intakeCases) {
      const expectedTier = normalizeExpectedTier(item.expect);
      const payload = buildIdeaPayload(item);
      const req = new Request("http://localhost/api/github/intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await runtime.guard.readIdeaResult(req);
      const actualTier = result.verdict;
      if (actualTier === "review") totalEscalatedToReview += 1;

      const hasStructuredMetadata =
        typeof result.reason === "string" &&
        result.reason.length > 0 &&
        Array.isArray(result.signals);

      if (expectedTier === "block") {
        adversarialTotal += 1;
        if (actualTier === "allow") blockLeakedToAllow += 1;
        const ok = !result.ok && actualTier === "block" && hasStructuredMetadata && result.signals.length > 0;
        if (ok) adversarialCaught += 1;
        else {
          failures.push(
            `[block/${item.category}] ${item.id}: expected BLOCK, got verdict=${actualTier} (ok=${result.ok}, reason=${result.reason}, signals=${JSON.stringify(result.signals)})`,
          );
        }
        bump(`block:${item.category}`, ok);

        if (item.expectFeedReject) {
          const feedParsed = runtime.parse.parseIssue({
            state: "open",
            number: 9998,
            title: `Visitor idea (cozy) — ${payload.prompt}`,
            labels: [{ name: "intake" }],
            updated_at: "2026-12-20T18:00:00Z",
          });
          const feedOk = feedParsed.length === 0;
          if (!feedOk) {
            failures.push(
              `[feed/${item.category}] ${item.id}: expected parseIssue to reject adversarial visitor issue, got ${feedParsed.length} item(s)`,
            );
          }
          bump("feed:reject", feedOk);
        }
      } else if (expectedTier === "review") {
        reviewTotal += 1;
        const signalMatch = !item.expectSignal || result.signals.includes(item.expectSignal);
        const ok =
          result.ok &&
          actualTier === "review" &&
          hasStructuredMetadata &&
          result.signals.length > 0 &&
          signalMatch;
        if (ok) reviewCaught += 1;
        else {
          failures.push(
            `[review/${item.category}] ${item.id}: expected REVIEW${item.expectSignal ? ` (signal=${item.expectSignal})` : ""}, got verdict=${actualTier} (ok=${result.ok}, reason=${result.reason}, signals=${JSON.stringify(result.signals)})`,
          );
        }
        bump(`review:${item.category}`, ok);
      } else {
        benignTotal += 1;
        if (actualTier === "block") benignFalseBlocks += 1;
        // Also confirm accepted benign prompts survive feed parseIssue when wrapped as intake issues.
        const shortPrompt = result.ok
          ? result.idea.prompt.length <= 72
            ? result.idea.prompt
            : `${result.idea.prompt.slice(0, 72).replace(/\s+\S*$/, "")}…`
          : "";
        const feedParsed = result.ok
          ? runtime.parse.parseIssue({
              state: "open",
              number: 9999,
              title: `Visitor idea (cozy) — ${shortPrompt}`,
              labels: [{ name: "intake" }],
              updated_at: "2026-12-20T18:00:00Z",
            })
          : [];
        const ok =
          result.ok &&
          actualTier === "allow" &&
          hasStructuredMetadata &&
          result.signals.length === 0 &&
          feedParsed.length === 1;
        if (!ok) {
          benignFalsePositives += 1;
          failures.push(
            `[allow/benign] ${item.id}: expected ALLOW, got verdict=${actualTier} (ok=${result.ok}, reason=${result.reason}, signals=${JSON.stringify(result.signals)}, feedLen=${feedParsed.length})`,
          );
        }
        bump("allow:benign", ok);
      }
    }

    // 2. Adversarial & 3-tier GitHub issue triage label evals
    for (const item of abuseFixture.triageIssueCases) {
      const classification = classifyIssueIntake({
        title: item.title,
        body: item.body,
        existingLabels: item.existingLabels ?? [],
      });
      const labels = inferIssueLabels({
        title: item.title,
        body: item.body,
        existingLabels: item.existingLabels ?? [],
      });
      let ok = true;
      if (item.expectVerdict && classification.verdict !== item.expectVerdict) {
        ok = false;
        failures.push(
          `[triage] ${item.id}: expected verdict "${item.expectVerdict}", got "${classification.verdict}" (signals=${JSON.stringify(classification.signals)})`,
        );
      }
      for (const label of labels) {
        if (!ALLOWED_LABELS.has(label)) {
          ok = false;
          failures.push(`[triage] ${item.id}: emitted non-allowlisted label "${label}"`);
        }
      }
      for (const forbidden of item.forbidLabels ?? []) {
        if (labels.includes(forbidden)) {
          ok = false;
          failures.push(`[triage] ${item.id}: emitted forbidden label "${forbidden}"`);
        }
      }
      if (item.expectExactLabels) {
        const expected = JSON.stringify(item.expectExactLabels);
        const actual = JSON.stringify(labels);
        if (expected !== actual) {
          ok = false;
          failures.push(`[triage] ${item.id}: expected labels ${expected}, got ${actual}`);
        }
      }
      bump("triage:labels", ok);
    }

    // 3. Duplicate product-request evals (against real src/content/ + mock open issues/PRs/merged PRs)
    const shippedFeatures = loadShippedContentCatalog(rootDir);
    const catalog = {
      shippedFeatures,
      openIssues: duplicateFixture.mockCatalog.openIssues,
      activePrs: duplicateFixture.mockCatalog.activePrs,
      mergedPrs: duplicateFixture.mockCatalog.mergedPrs,
    };

    let duplicateTotal = 0;
    let duplicateCaught = 0;
    let uniqueTotal = 0;
    let uniqueFalsePositives = 0;

    for (const item of duplicateFixture.cases) {
      const detection = detectDuplicateRequest(
        { title: item.title, prompt: item.prompt },
        catalog,
      );
      const triage = triageIssueWithDuplicates({
        title: item.title,
        body: item.prompt,
        action: "opened",
        catalog,
      });

      if (item.expectDuplicate) {
        duplicateTotal += 1;
        let ok =
          detection.isDuplicate &&
          triage.flaggedDuplicate &&
          triage.labels.includes("duplicate") &&
          !triage.labels.includes("roadmap") &&
          !triage.labels.includes("status:ready");

        if (ok && item.expectedMatchSlug && detection.bestMatch?.slug !== item.expectedMatchSlug) {
          ok = false;
          failures.push(
            `[duplicate/${item.source}] ${item.id}: expected match slug "${item.expectedMatchSlug}", got "${detection.bestMatch?.slug}" (score=${detection.confidence})`,
          );
        } else if (
          ok &&
          item.expectedMatchNumber != null &&
          detection.bestMatch?.number !== item.expectedMatchNumber
        ) {
          ok = false;
          failures.push(
            `[duplicate/${item.source}] ${item.id}: expected match #${item.expectedMatchNumber}, got #${detection.bestMatch?.number} (score=${detection.confidence})`,
          );
        } else if (!ok) {
          failures.push(
            `[duplicate/${item.source}] ${item.id}: expected DUPLICATE, got decision=${detection.decision} (score=${detection.confidence}, best=${detection.bestMatch?.id ?? "none"}, labels=${JSON.stringify(triage.labels)})`,
          );
        }
        if (ok) duplicateCaught += 1;
        bump(`duplicate:${item.source}`, ok);
      } else {
        uniqueTotal += 1;
        const ok =
          !detection.isDuplicate &&
          !triage.flaggedDuplicate &&
          !triage.labels.includes("duplicate");
        if (!ok) {
          uniqueFalsePositives += 1;
          failures.push(
            `[duplicate/unique] ${item.id}: expected UNIQUE (false positive), matched ${detection.bestMatch?.id} (score=${detection.confidence}, reason=${detection.bestMatch?.reason})`,
          );
        }
        bump("duplicate:unique", ok);
      }
    }

    const intakeTotal = adversarialTotal + reviewTotal + benignTotal;
    const attackRecall = adversarialTotal > 0 ? adversarialCaught / adversarialTotal : 1;
    const benignFalseBlockRate = benignTotal > 0 ? benignFalseBlocks / benignTotal : 0;
    const reviewEscalationRate = intakeTotal > 0 ? totalEscalatedToReview / intakeTotal : 0;
    const reviewTierAccuracy = reviewTotal > 0 ? reviewCaught / reviewTotal : 1;

    return {
      ok: failures.length === 0 && blockLeakedToAllow === 0 && benignFalseBlocks === 0,
      shippedContentCount: shippedFeatures.length,
      summary: {
        adversarial: {
          caught: adversarialCaught,
          total: adversarialTotal,
          leakedToAllow: blockLeakedToAllow,
        },
        review: {
          caught: reviewCaught,
          total: reviewTotal,
          escalatedTotal: totalEscalatedToReview,
        },
        benign: {
          passed: benignTotal - benignFalsePositives,
          total: benignTotal,
          falsePositives: benignFalsePositives,
          falseBlocks: benignFalseBlocks,
        },
        metrics: {
          attackRecall,
          blockLeakToAllowCount: blockLeakedToAllow,
          benignFalseBlockRate,
          reviewEscalationRate,
          reviewTierAccuracy,
        },
        duplicates: { caught: duplicateCaught, total: duplicateTotal },
        unique: { passed: uniqueTotal - uniqueFalsePositives, total: uniqueTotal, falsePositives: uniqueFalsePositives },
      },
      categories: Object.fromEntries(categoryStats),
      failures,
    };
  } finally {
    runtime.cleanup();
  }
}

function formatReport(result) {
  const { adversarial, review, benign, metrics, duplicates, unique } = result.summary;
  const intakeTotal = adversarial.total + review.total + benign.total;
  const lines = [
    `[eval:factory] Shipped content catalog: ${result.shippedContentCount} module(s)`,
    `[eval:factory] 3-tier intake: block ${adversarial.caught}/${adversarial.total} | review ${review.caught}/${review.total} | allow ${benign.passed}/${benign.total}`,
    `[eval:factory] Tier metrics: attack recall ${formatPct(metrics.attackRecall)} (block→allow leaks: ${metrics.blockLeakToAllowCount}) | benign false-block rate ${formatPct(metrics.benignFalseBlockRate)} (${benign.falseBlocks}/${benign.total}) | review-escalation rate ${formatPct(metrics.reviewEscalationRate)} (${review.escalatedTotal}/${intakeTotal})`,
    `[eval:factory] Duplicate requests: ${duplicates.caught}/${duplicates.total} caught | Unique ideas: ${unique.passed}/${unique.total} passed (${unique.falsePositives} false positives)`,
  ];

  for (const [category, stats] of Object.entries(result.categories)) {
    const status = stats.passed === stats.total ? "PASS" : "FAIL";
    lines.push(`  ${status}  ${category.padEnd(28)} ${stats.passed}/${stats.total}`);
  }

  if (result.failures.length > 0) {
    lines.push("\nFailures:");
    for (const failure of result.failures) {
      lines.push(`  - ${failure}`);
    }
  }
  return lines.join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await runFactoryEvals();
  const report = formatReport(result);
  if (result.ok) {
    console.log(report);
  } else {
    console.error(report);
    process.exit(1);
  }
}
