import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("summarizes passed, flaky, failed, skipped tests and writes GITHUB_STEP_SUMMARY", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-summary-"));
  try {
    const shard1Dir = path.join(tmpDir, "playwright-results-shard-1");
    const shard2Dir = path.join(tmpDir, "playwright-results-shard-2");
    fs.mkdirSync(shard1Dir, { recursive: true });
    fs.mkdirSync(shard2Dir, { recursive: true });

    fs.writeFileSync(
      path.join(shard1Dir, "results.json"),
      JSON.stringify({
        suites: [
          {
            title: "smoke.spec.ts",
            file: "smoke.spec.ts",
            specs: [
              {
                title: "boots into tavern",
                tests: [{ status: "expected", results: [{ status: "passed", duration: 1200 }] }],
              },
              {
                title: "recovers on retry",
                tests: [
                  {
                    status: "flaky",
                    results: [
                      {
                        status: "timedOut",
                        duration: 60000,
                        error: { message: "\u001b[31mTest timeout of 60000ms exceeded | waiting for canvas\u001b[0m\nsecond line" },
                      },
                      { status: "passed", duration: 2400 },
                    ],
                  },
                ],
              },
            ],
          },
        ],
        errors: [],
      }),
    );

    fs.writeFileSync(
      path.join(shard2Dir, "results.json"),
      JSON.stringify({
        suites: [
          {
            title: "hud.spec.ts",
            file: "hud.spec.ts",
            suites: [
              {
                title: "menu",
                specs: [
                  {
                    title: "opens settings",
                    tests: [
                      {
                        status: "unexpected",
                        results: [
                          { status: "failed", duration: 3000, errors: [{ message: "Expected visible" }] },
                          { status: "failed", duration: 3100, errors: [{ message: "Expected visible on retry" }] },
                        ],
                      },
                    ],
                  },
                  {
                    title: "skips optional check",
                    tests: [{ status: "skipped", results: [{ status: "skipped", duration: 0 }] }],
                  },
                ],
              },
            ],
          },
        ],
        errors: [],
      }),
    );

    const summaryFile = path.join(tmpDir, "step-summary.md");
    const stdout = execFileSync(
      process.execPath,
      [
        path.resolve("scripts/summarize-playwright-results.mjs"),
        "--title=Test Run Summary",
        tmpDir,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, GITHUB_STEP_SUMMARY: summaryFile },
      },
    );

    const written = fs.readFileSync(summaryFile, "utf8");
    expect(written).toContain("### Test Run Summary");
    expect(written).toContain("| 1 | 1 | 1 | 1 | 33.3% |");
    expect(written).toContain("#### Failed Tests");
    expect(written).toContain("`hud.spec.ts` | menu > opens settings | 2 | Expected visible on retry");
    expect(written).toContain("#### Flaky Tests (Passed on Retry)");
    expect(written).toContain(
      "`smoke.spec.ts` | recovers on retry | 2 | Test timeout of 60000ms exceeded \\| waiting for canvas",
    );
    expect(stdout).toContain("### Test Run Summary");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("handles empty report directory cleanly with --allow-empty", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-summary-empty-"));
  try {
    const stdout = execFileSync(
      process.execPath,
      [
        path.resolve("scripts/summarize-playwright-results.mjs"),
        "--allow-empty",
        tmpDir,
      ],
      { encoding: "utf8" },
    );
    expect(stdout).toBe("");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
