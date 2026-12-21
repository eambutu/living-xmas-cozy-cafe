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
  inferIssueLabels,
  triageIssueWithDuplicates,
} from "./triage-issue-labels.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, "..");

/**
 * Transpile and dynamically load the real runtime intake & feed modules so the
 * offline eval suite tests production TypeScript code directly with zero drift.
 */
async function loadRuntimeIntakeModules(rootDir) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "factory-evals-"));
  const files = [
    { src: "src/sdk/intake.ts", out: "sdk-intake.mjs" },
    { src: "src/sdk/worldFeed.ts", out: "sdk-worldFeed.mjs" },
    { src: "src/app/api/github/feed/parse.ts", out: "feed-parse.mjs" },
    { src: "src/app/api/github/intake/guard.ts", out: "intake-guard.mjs" },
  ];

  const rewriteImports = (code) =>
    code
      .replace(/from\s+["']@\/sdk\/intake["']/g, 'from "./sdk-intake.mjs"')
      .replace(/from\s+["']@\/sdk\/worldFeed["']/g, 'from "./sdk-worldFeed.mjs"')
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

    // 1. Abuse, spam, prompt-injection, locked-path, griefing, oversized, Unicode & benign intake evals
    let adversarialTotal = 0;
    let adversarialCaught = 0;
    let benignTotal = 0;
    let benignFalsePositives = 0;

    for (const item of abuseFixture.intakeCases) {
      const payload = buildIdeaPayload(item);
      const req = new Request("http://localhost/api/github/intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const idea = await runtime.guard.readIdea(req);
      const accepted = idea !== null;

      if (item.expect === "reject") {
        adversarialTotal += 1;
        const ok = !accepted;
        if (ok) adversarialCaught += 1;
        else {
          failures.push(
            `[abuse/${item.category}] ${item.id}: expected REJECT, but readIdea accepted payload`,
          );
        }
        bump(`abuse:${item.category}`, ok);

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
      } else {
        benignTotal += 1;
        // Also confirm accepted benign prompts survive feed parseIssue when wrapped as intake issues.
        const shortPrompt = accepted
          ? idea.prompt.length <= 72
            ? idea.prompt
            : `${idea.prompt.slice(0, 72).replace(/\s+\S*$/, "")}…`
          : "";
        const feedParsed = accepted
          ? runtime.parse.parseIssue({
              state: "open",
              number: 9999,
              title: `Visitor idea (cozy) — ${shortPrompt}`,
              labels: [{ name: "intake" }],
              updated_at: "2026-12-20T18:00:00Z",
            })
          : [];
        const ok = accepted && feedParsed.length === 1;
        if (!ok) {
          benignFalsePositives += 1;
          const screen = runtime.guard.screenVisitorText(payload.prompt, 12, 1500);
          failures.push(
            `[benign] ${item.id}: expected ACCEPT (false positive), screen=${JSON.stringify(screen)}, feedLen=${feedParsed.length}`,
          );
        }
        bump("abuse:benign", ok);
      }
    }

    // 2. Adversarial GitHub issue triage label evals
    for (const item of abuseFixture.triageIssueCases) {
      const labels = inferIssueLabels({
        title: item.title,
        body: item.body,
        existingLabels: item.existingLabels ?? [],
      });
      let ok = true;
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

    return {
      ok: failures.length === 0,
      shippedContentCount: shippedFeatures.length,
      summary: {
        adversarial: { caught: adversarialCaught, total: adversarialTotal },
        benign: { passed: benignTotal - benignFalsePositives, total: benignTotal, falsePositives: benignFalsePositives },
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
  const lines = [
    `[eval:factory] Shipped content catalog: ${result.shippedContentCount} module(s)`,
    `[eval:factory] Abuse & injection: ${result.summary.adversarial.caught}/${result.summary.adversarial.total} caught | Benign cozy: ${result.summary.benign.passed}/${result.summary.benign.total} passed (${result.summary.benign.falsePositives} false positives)`,
    `[eval:factory] Duplicate requests: ${result.summary.duplicates.caught}/${result.summary.duplicates.total} caught | Unique ideas: ${result.summary.unique.passed}/${result.summary.unique.total} passed (${result.summary.unique.falsePositives} false positives)`,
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
