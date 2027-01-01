import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  checkPrebakedHeadlessShell,
  readPlaywrightBrowserSpec,
} from "./check-playwright-browser.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

test("readPlaywrightBrowserSpec resolves @playwright/test version and chromium-headless-shell revision", () => {
  const spec = readPlaywrightBrowserSpec(REPO_ROOT);
  assert.match(spec.version ?? "", /^\d+\.\d+\.\d+/);
  assert.match(spec.revision ?? "", /^\d+$/);
});

test("checkPrebakedHeadlessShell returns installed=true only when matching revision has INSTALLATION_COMPLETE", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-check-"));
  try {
    const missing = checkPrebakedHeadlessShell({
      browsersDir: tmpDir,
      spec: { version: "1.66.1", revision: "1260" },
    });
    assert.equal(missing.installed, false);
    assert.equal(missing.revision, "1260");

    // Different revision installed -> mismatch
    const wrongRevDir = path.join(tmpDir, "chromium_headless_shell-1199");
    fs.mkdirSync(wrongRevDir, { recursive: true });
    fs.writeFileSync(path.join(wrongRevDir, "INSTALLATION_COMPLETE"), "");
    const mismatch = checkPrebakedHeadlessShell({
      browsersDir: tmpDir,
      spec: { version: "1.66.1", revision: "1260" },
    });
    assert.equal(mismatch.installed, false);

    // Matching directory without INSTALLATION_COMPLETE -> incomplete
    const revDir = path.join(tmpDir, "chromium_headless_shell-1260");
    fs.mkdirSync(revDir, { recursive: true });
    const incomplete = checkPrebakedHeadlessShell({
      browsersDir: tmpDir,
      spec: { version: "1.66.1", revision: "1260" },
    });
    assert.equal(incomplete.installed, false);

    // Matching revision with INSTALLATION_COMPLETE -> installed
    fs.writeFileSync(path.join(revDir, "INSTALLATION_COMPLETE"), "");
    const ok = checkPrebakedHeadlessShell({
      browsersDir: tmpDir,
      spec: { version: "1.66.1", revision: "1260" },
    });
    assert.equal(ok.installed, true);
    assert.equal(ok.version, "1.66.1");
    assert.equal(ok.revision, "1260");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("checkPrebakedHeadlessShell fails safe to installed=false when repoRoot cannot resolve Playwright", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-missing-"));
  try {
    const res = checkPrebakedHeadlessShell({
      repoRoot: tmpDir,
      browsersDir: tmpDir,
    });
    assert.equal(res.installed, false);
    assert.equal(res.revision, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CI workflows gate Playwright browser install on cache miss or pre-baked revision mismatch", () => {
  for (const name of ["ci-guardrails.yml", "merge-train.yml", "release-train.yml"]) {
    const yml = fs.readFileSync(path.join(REPO_ROOT, ".github/workflows", name), "utf8");
    assert.doesNotMatch(
      yml,
      /outputs\.ci_image != '' \|\| steps\.pw-cache\.outputs\.cache-hit != 'true'/,
      `${name} must not unconditionally run playwright install when ci_image is set`,
    );
    assert.match(
      yml,
      /node scripts\/check-playwright-browser\.mjs/,
      `${name} must check pre-baked Playwright browser revision`,
    );
    assert.match(
      yml,
      /steps\.pw-baked\.outputs\.installed != 'true'/,
      `${name} must gate container Playwright install on pw-baked.outputs.installed != 'true'`,
    );
  }
});

test("release-train.yml detects and uses pre-baked GHCR ci_image in full-suite and rerun-failed-shards", () => {
  const yml = fs.readFileSync(path.join(REPO_ROOT, ".github/workflows/release-train.yml"), "utf8");
  assert.match(yml, /ci_image: \$\{\{ steps\.ci-image\.outputs\.ci_image \}\}/);
  assert.match(yml, /living-xmas-cozy-cafe-ci:latest/);
  const containerUses = yml.match(/image: \$\{\{ needs\.check\.outputs\.ci_image \}\}/g) || [];
  assert.equal(containerUses.length, 2, "full-suite and rerun-failed-shards should both use needs.check.outputs.ci_image");
});

test("merge-train.yml verify-batch avoids fetch-depth: 0 and reuses pre-merged bundle", () => {
  const yml = fs.readFileSync(path.join(REPO_ROOT, ".github/workflows/merge-train.yml"), "utf8");
  const verifyBatchStart = yml.indexOf("\n  verify-batch:");
  const mergeOrBisectStart = yml.indexOf("\n  merge-or-bisect:");
  assert.ok(verifyBatchStart > 0 && mergeOrBisectStart > verifyBatchStart);
  const verifyBatchBlock = yml.slice(verifyBatchStart, mergeOrBisectStart);
  assert.doesNotMatch(verifyBatchBlock, /fetch-depth:\s*0/);
  assert.match(verifyBatchBlock, /fetch-depth:\s*1/);
  assert.match(verifyBatchBlock, /\.merge-train-bundle\.git/);
});
