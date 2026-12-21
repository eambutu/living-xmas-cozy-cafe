#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ANSI_RE = /\u001b\[[0-9;]*m/g;

function cleanErrorMessage(raw) {
  if (!raw || typeof raw !== "string") return "";
  const firstLine = raw
    .replace(ANSI_RE, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return "";
  return firstLine.length > 180 ? `${firstLine.slice(0, 177)}...` : firstLine;
}

function escapeCell(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ");
}

function extractResultError(result) {
  if (!result) return "";
  if (Array.isArray(result.errors) && result.errors.length > 0) {
    const first = result.errors[0];
    return cleanErrorMessage(first?.message ?? first?.value ?? "");
  }
  if (result.error) {
    return cleanErrorMessage(result.error.message ?? result.error.value ?? "");
  }
  return "";
}

function collectReportFiles(inputs) {
  const files = [];
  const visit = (target) => {
    if (!fs.existsSync(target)) return;
    const stat = fs.statSync(target);
    if (stat.isFile()) {
      if (target.endsWith(".json") && path.basename(target) !== "run-metadata.json") {
        files.push(target);
      }
      return;
    }
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
        visit(path.join(target, entry.name));
      }
    }
  };
  for (const input of inputs) {
    visit(input);
  }
  return files.sort();
}

function walkSuites(suites, ancestors, inheritedFile, acc) {
  if (!Array.isArray(suites)) return;
  for (const suite of suites) {
    const file = suite.file || inheritedFile || "";
    const title = suite.title || "";
    const nextAncestors =
      title && title !== file ? [...ancestors, title] : ancestors;

    if (Array.isArray(suite.specs)) {
      for (const spec of suite.specs) {
        const specFile = spec.file || file || "(unknown)";
        const fullTitle = [...nextAncestors, spec.title]
          .filter(Boolean)
          .join(" > ");

        for (const testEntry of spec.tests || []) {
          const results = Array.isArray(testEntry.results)
            ? testEntry.results
            : [];
          const attempts = results.length;
          const durationMs = results.reduce(
            (sum, r) => sum + (Number(r.duration) || 0),
            0,
          );
          const status = testEntry.status;

          if (status === "expected") {
            acc.passed += 1;
          } else if (status === "skipped") {
            acc.skipped += 1;
          } else if (status === "flaky") {
            acc.flaky += 1;
            const firstFailure = results.find(
              (r) => r.status !== "passed" && r.status !== "skipped",
            );
            acc.flakyTests.push({
              file: specFile,
              title: fullTitle,
              attempts,
              durationMs,
              error: extractResultError(firstFailure) || firstFailure?.status || "failed before retry",
            });
          } else {
            acc.failed += 1;
            const lastResult = results[results.length - 1];
            acc.failedTests.push({
              file: specFile,
              title: fullTitle,
              attempts,
              durationMs,
              error: extractResultError(lastResult) || lastResult?.status || status || "failed",
            });
          }
        }
      }
    }

    if (Array.isArray(suite.suites)) {
      walkSuites(suite.suites, nextAncestors, file, acc);
    }
  }
}

export function summarizePlaywrightReports(reports) {
  const acc = {
    reportCount: reports.length,
    passed: 0,
    flaky: 0,
    failed: 0,
    skipped: 0,
    failedTests: [],
    flakyTests: [],
    runnerErrors: [],
  };

  for (const report of reports) {
    if (!report || typeof report !== "object") continue;
    walkSuites(report.suites, [], "", acc);
    if (Array.isArray(report.errors)) {
      for (const err of report.errors) {
        const msg = cleanErrorMessage(err?.message ?? err?.value ?? String(err));
        if (msg) acc.runnerErrors.push(msg);
      }
    }
  }

  const executed = acc.passed + acc.flaky + acc.failed;
  const flakeRate = executed > 0 ? (acc.flaky / executed) * 100 : 0;

  return {
    ...acc,
    executed,
    flakeRate,
  };
}

export function formatMarkdownSummary(
  summary,
  title = "Playwright Test Summary",
  { expectedReports = 0, shaRange = "" } = {},
) {
  const missingReports =
    expectedReports > 0 && summary.reportCount < expectedReports;
  const lines = [`### ${title}`, ""];

  if (shaRange) {
    lines.push(`**${missingReports || !summary.executed || summary.runnerErrors.length ? "Run range (incomplete)" : "Covered commits"}:** \`${escapeCell(shaRange)}\``, "");
  }

  if (missingReports) {
    lines.push(
      `> **Warning:** Expected ${expectedReports} Playwright report(s), found ${summary.reportCount} — results are incomplete.`,
      "",
    );
  }

  lines.push(
    "| Passed | Flaky (passed on retry) | Failed | Skipped | Flake Rate |",
    "| ---: | ---: | ---: | ---: | ---: |",
    `| ${summary.passed} | ${summary.flaky} | ${summary.failed} | ${summary.skipped} | ${summary.flakeRate.toFixed(1)}% |`,
    "",
  );

  if (summary.failedTests.length > 0) {
    lines.push("#### Failed Tests", "");
    lines.push("| Spec | Test | Attempts | Error |");
    lines.push("| --- | --- | ---: | --- |");
    for (const item of summary.failedTests) {
      lines.push(
        `| \`${escapeCell(item.file)}\` | ${escapeCell(item.title)} | ${item.attempts} | ${escapeCell(item.error)} |`,
      );
    }
    lines.push("");
  }

  if (summary.flakyTests.length > 0) {
    lines.push("#### Flaky Tests (Passed on Retry)", "");
    lines.push("| Spec | Test | Attempts | Initial Error |");
    lines.push("| --- | --- | ---: | --- |");
    for (const item of summary.flakyTests) {
      lines.push(
        `| \`${escapeCell(item.file)}\` | ${escapeCell(item.title)} | ${item.attempts} | ${escapeCell(item.error)} |`,
      );
    }
    lines.push("");
  }

  if (summary.runnerErrors.length > 0) {
    lines.push("#### Runner Errors", "");
    for (const err of summary.runnerErrors) {
      lines.push(`- ${err}`);
    }
    lines.push("");
  }

  if (
    !missingReports &&
    summary.failedTests.length === 0 &&
    summary.flakyTests.length === 0 &&
    summary.runnerErrors.length === 0
  ) {
    lines.push("No failed or flaky tests.", "");
  }

  return lines.join("\n");
}

function parseCliArgs(argv) {
  let title = "Playwright Test Summary";
  let allowEmpty = false;
  let expectedReports = 0;
  let shaRange = "";
  let metadataOut = "";
  const paths = [];

  for (const arg of argv) {
    if (arg.startsWith("--title=")) {
      title = arg.slice("--title=".length);
    } else if (arg === "--allow-empty") {
      allowEmpty = true;
    } else if (arg.startsWith("--expected-reports=")) {
      const parsed = Number(arg.slice("--expected-reports=".length));
      if (Number.isInteger(parsed) && parsed >= 0) {
        expectedReports = parsed;
      }
    } else if (arg.startsWith("--sha-range=")) {
      shaRange = arg.slice("--sha-range=".length).trim();
    } else if (arg.startsWith("--metadata-out=")) {
      metadataOut = arg.slice("--metadata-out=".length).trim();
    } else {
      paths.push(arg);
    }
  }

  return { title, allowEmpty, expectedReports, shaRange, metadataOut, paths };
}

function main() {
  const { title, allowEmpty, expectedReports, shaRange, metadataOut, paths } =
    parseCliArgs(process.argv.slice(2));
  const files = collectReportFiles(paths);

  if (files.length === 0 && expectedReports === 0) {
    if (!allowEmpty) {
      console.log(
        `[playwright-summary] No JSON report files found in: ${paths.join(", ") || "(none)"}`,
      );
    }
    process.exit(0);
  }

  const reports = [];
  const parseErrors = [];
  for (const file of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      reports.push(parsed);
    } catch (err) {
      const msg = `Failed to parse ${path.basename(file)}: ${err.message}`;
      console.warn(`[playwright-summary] ${msg}`);
      parseErrors.push(msg);
    }
  }

  const summary = summarizePlaywrightReports(reports);
  if (parseErrors.length > 0) {
    summary.runnerErrors.push(...parseErrors);
  }
  const markdown = formatMarkdownSummary(summary, title, {
    expectedReports,
    shaRange,
  });

  if (metadataOut) {
    fs.mkdirSync(path.dirname(metadataOut), { recursive: true });
    fs.writeFileSync(
      metadataOut,
      JSON.stringify(
        {
          title,
          shaRange: shaRange || null,
          expectedReports,
          reportCount: summary.reportCount,
          passed: summary.passed,
          flaky: summary.flaky,
          failed: summary.failed,
          skipped: summary.skipped,
          flakeRate: Number(summary.flakeRate.toFixed(2)),
          generatedAt: new Date().toISOString(),
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
  }

  console.log(markdown);

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    fs.appendFileSync(summaryPath, `${markdown}\n`, "utf8");
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main();
}
