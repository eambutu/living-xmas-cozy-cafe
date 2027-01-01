#!/usr/bin/env node
import { spawn } from "node:child_process";

function runStep(name, command, args) {
  return new Promise((resolve) => {
    const start = performance.now();
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32",
      env: process.env,
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("close", (code) => {
      const elapsedMs = Math.round(performance.now() - start);
      resolve({
        name,
        ok: code === 0,
        code: code ?? 1,
        elapsedMs,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
      });
    });
  });
}

async function main() {
  const totalStart = performance.now();

  // Step 1: Regenerate content registry before parallel static checks
  const gen = await runStep("generate:content", process.execPath, [
    "scripts/generate-content-registry.mjs",
  ]);
  if (!gen.ok) {
    console.error(`FAIL  ${gen.name} (${gen.elapsedMs}ms)`);
    if (gen.stdout) console.error(gen.stdout);
    if (gen.stderr) console.error(gen.stderr);
    process.exit(gen.code);
  }
  if (gen.stdout) console.log(gen.stdout);

  // Step 2: Run fast checks in parallel
  const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const checks = [
    runStep("test:factory-health", process.execPath, [
      "--test",
      "scripts/test-factory-health.mjs",
      "scripts/factory-health.test.mjs",
    ]),
    runStep("test:visual-scoring", process.execPath, ["--test", "scripts/score-visual-satisfaction.test.mjs"]),
    runStep("test:holdout-scenarios", process.execPath, ["--test", "scripts/holdout-scenarios.test.mjs"]),
    runStep("test:review-gate", process.execPath, ["--test", "scripts/review-gate.test.mjs"]),
    runStep("test:merge-train-batch", process.execPath, [
      "--test",
      "scripts/merge-train-batch.test.mjs",
    ]),
    runStep("test:pr-regression", process.execPath, ["--test", "scripts/detect-pr-regression.test.mjs"]),
    runStep("test:content", process.execPath, ["scripts/validate-content.mjs"]),
    runStep("test:guardrails", process.execPath, ["scripts/test-content-guardrails.mjs"]),
    runStep("test:mobile-parity", process.execPath, ["scripts/check-mobile-parity.mjs"]),
    runStep("test:mobile-parity-unit", process.execPath, [
      "--test",
      "scripts/check-mobile-parity.test.mjs",
    ]),
    runStep("test:worker-imports", process.execPath, ["scripts/check-worker-imports.mjs"]),
    runStep("test:deploy-check", process.execPath, [
      "--test",
      "scripts/check-partykit-deploy-needed.test.mjs",
    ]),
    runStep("test:full-regression-check", process.execPath, [
      "--test",
      "scripts/check-full-regression-needed.test.mjs",
    ]),
    runStep("test:release-train-recovery", process.execPath, [
      "--test",
      "scripts/release-train-recovery.test.mjs",
    ]),
    runStep("test:playwright-browser-check", process.execPath, [
      "--test",
      "scripts/check-playwright-browser.test.mjs",
    ]),
    runStep("test:vercel-ignore", process.execPath, [
      "--test",
      "scripts/vercel-ignore-build.test.mjs",
    ]),
    runStep("test:select-smoke", process.execPath, [
      "--test",
      "scripts/select-smoke-specs.test.mjs",
    ]),
    runStep("test:spec-map", process.execPath, [
      "--test",
      "scripts/generate-spec-map.test.mjs",
    ]),
    runStep("test:shard-weights", process.execPath, [
      "--test",
      "scripts/shard-weights.test.mjs",
    ]),
    runStep("test:issue-triage", process.execPath, ["scripts/test-issue-triage.mjs"]),
    runStep("eval:factory", process.execPath, ["scripts/factory-evals.mjs"]),
    runStep("test:factory-evals", process.execPath, ["--test", "scripts/factory-evals.test.mjs"]),
    runStep("typecheck:web", pnpmBin, ["exec", "tsc", "--noEmit"]),
    runStep("typecheck:party", pnpmBin, [
      "exec",
      "tsc",
      "-p",
      "party/tsconfig.json",
      "--noEmit",
    ]),
    runStep("lint", pnpmBin, ["exec", "eslint", "."]),
  ];

  const results = await Promise.all(checks);
  const totalMs = Math.round(performance.now() - totalStart);

  let failed = false;
  for (const res of results) {
    const tag = res.ok ? "PASS" : "FAIL";
    console.log(`${tag}  ${res.name} (${res.elapsedMs}ms)`);
    if (!res.ok) {
      failed = true;
      if (res.stdout) console.error(res.stdout);
      if (res.stderr) console.error(res.stderr);
    }
  }

  if (failed) {
    console.error(`\n[verify] FAILED in ${(totalMs / 1000).toFixed(2)}s.`);
    process.exit(1);
  }

  console.log(`\n[verify] All checks passed in ${(totalMs / 1000).toFixed(2)}s.`);
}

main();
