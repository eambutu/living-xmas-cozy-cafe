#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export function readPlaywrightBrowserSpec(repoRoot = process.cwd()) {
  const rootReq = createRequire(path.join(repoRoot, "package.json"));
  const pwTestPkgPath = rootReq.resolve("@playwright/test/package.json");
  const pwTestPkg = JSON.parse(fs.readFileSync(pwTestPkgPath, "utf8"));
  const version = pwTestPkg?.version ? String(pwTestPkg.version) : null;

  const pwReq = createRequire(pwTestPkgPath);
  const pwCorePkgPath = pwReq.resolve("playwright-core/package.json");
  const browsersJsonPath = path.join(path.dirname(pwCorePkgPath), "browsers.json");
  const browsersJson = JSON.parse(fs.readFileSync(browsersJsonPath, "utf8"));
  const browsers = Array.isArray(browsersJson?.browsers) ? browsersJson.browsers : [];
  const entry =
    browsers.find((b) => b?.name === "chromium-headless-shell") ||
    browsers.find((b) => b?.name === "chromium");
  const revision = entry?.revision ? String(entry.revision) : null;

  return { version, revision };
}

export function checkPrebakedHeadlessShell({
  repoRoot = process.cwd(),
  browsersDir = process.env.PLAYWRIGHT_BROWSERS_PATH ||
    path.join(os.homedir(), ".cache", "ms-playwright"),
  spec,
} = {}) {
  let resolved;
  try {
    resolved = spec ?? readPlaywrightBrowserSpec(repoRoot);
  } catch (err) {
    return {
      installed: false,
      revision: null,
      version: null,
      browsersDir,
      markerPath: null,
      reason: `Could not resolve Playwright browser revision: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const { version, revision } = resolved;
  if (!revision) {
    return {
      installed: false,
      revision: null,
      version,
      browsersDir,
      markerPath: null,
      reason: "Playwright browsers.json did not report a chromium-headless-shell revision.",
    };
  }

  const markerPath = path.join(
    browsersDir,
    `chromium_headless_shell-${revision}`,
    "INSTALLATION_COMPLETE",
  );
  const installed = fs.existsSync(markerPath);

  return {
    installed,
    revision,
    version,
    browsersDir,
    markerPath,
    reason: installed
      ? `Pre-baked Playwright Chromium Headless Shell revision ${revision} (@playwright/test ${version || "unknown"}) found in ${browsersDir} — skipping install.`
      : `Pre-baked Playwright Chromium Headless Shell revision ${revision} (@playwright/test ${version || "unknown"}) not found in ${browsersDir} — install required.`,
  };
}

function main() {
  const result = checkPrebakedHeadlessShell();
  console.log(result.reason);
  if (process.env.GITHUB_OUTPUT) {
    const lines = [
      `installed=${result.installed ? "true" : "false"}`,
      `revision=${result.revision ?? ""}`,
      `version=${result.version ?? ""}`,
    ];
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
