#!/usr/bin/env node
// Proves the content sandbox rejects known bypasses: every validator fixture
// must fail `test:content`, and every `// expect-lint-error` line must fail ESLint.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const FIXTURES = path.join(ROOT, "tests", "fixtures", "content-guardrails");
const VALIDATOR = path.join(ROOT, "scripts", "validate-content.mjs");
const ROOM = path.join("src", "content", "rooms", "fixture-room");

const VALIDATOR_CASES = {
  base: null,
  "js-helper": /unsupported file type/,
  "mjs-helper": /must resolve to a \.ts, \.tsx, \.css or \.json file/,
  "dotfile-helper": /\.flakes\.js: unsupported file type/,
  "symlink-dir": /symlinks are not allowed/,
  "symlink-file": /symlinks are not allowed/,
  "template-alias-import": /forbidden import "@\/core\/supabase-server"/,
  "template-relative-import": /escapes src\/content\//,
  "computed-import": /import\(\) must take a single static string literal/,
  "import-equals": /"import = require\(\)" is not allowed/,
  "require-call": /escapes src\/content\//,
  "package-traversal": /must not contain "\." or "\.\." path segments/,
  "import-meta": /import\.meta is not allowed/,
  "css-plugin": /CSS at-rule "@plugin" is not allowed/,
  "css-escaped-at-rule": /CSS at-rule "@\\70/,
  "css-escaped-quote": /CSS at-rule "@plugin" is not allowed/,
  "css-string-continuation": /CSS at-rule "@plugin" is not allowed/,
  "css-unterminated-string": /stylesheet has an unterminated string/,
  "css-comment-before-at-rule": /CSS at-rule "@plugin" is not allowed/,
  "css-crlf-continuation": null,
  "mobile-keyboard-only-listener": /Mobile parity: raw window\.addEventListener\("keydown"/,
  "mobile-game-input-no-touchpad": /Mobile parity: calls useGameInput\(\) without rendering <TouchPad>/,
  "mobile-jsx-keydown-only": /Mobile parity: <div> attaches a keyboard handler without a touch\/pointer analog/,
  "mobile-game-input-with-touchpad": null,
};

const SYMLINKS = {
  "symlink-dir": { lib: "../../../core" },
  "symlink-file": { "helper.ts": "../../../core/supabase-server.ts" },
};

const SANDBOX_RULES = new Set([
  "no-eval",
  "no-implied-eval",
  "no-new-func",
  "no-restricted-globals",
  "no-restricted-imports",
  "no-restricted-properties",
  "no-restricted-syntax",
  "content-sandbox/no-unbound-this",
]);

const failures = [];

function runValidatorCase(name, expected) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "content-guardrails-"));
  try {
    fs.copyFileSync(path.join(ROOT, "package.json"), path.join(tmp, "package.json"));
    fs.mkdirSync(path.join(tmp, "src", "core"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "src", "core", "supabase-server.ts"),
      "export function getSupabaseAdmin() {}\n",
    );
    const roomDir = path.join(tmp, ROOM);
    fs.cpSync(path.join(FIXTURES, "validator", "base"), roomDir, { recursive: true });
    if (name !== "base") {
      fs.cpSync(path.join(FIXTURES, "validator", name), roomDir, { recursive: true });
    }
    for (const [link, target] of Object.entries(SYMLINKS[name] ?? {})) {
      fs.symlinkSync(target, path.join(roomDir, link));
    }

    const res = spawnSync(process.execPath, [VALIDATOR], { cwd: tmp, encoding: "utf8" });
    const output = `${res.stdout}${res.stderr}`;
    if (expected === null) {
      if (res.status !== 0) failures.push(`validator/${name}: expected pass\n${output}`);
    } else if (res.status === 0) {
      failures.push(`validator/${name}: expected failure matching ${expected}, but it passed`);
    } else if (!expected.test(output)) {
      failures.push(`validator/${name}: failed without ${expected}\n${output}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function lintAsContent(code, file) {
  const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const res = spawnSync(
    pnpmBin,
    ["exec", "eslint", "--format", "json", "--stdin", "--stdin-filename", path.join(ROOM, file)],
    { cwd: ROOT, input: code, encoding: "utf8", shell: process.platform === "win32" },
  );
  try {
    return JSON.parse(res.stdout)[0];
  } catch {
    throw new Error(`ESLint did not return JSON for ${file}:\n${res.stdout}${res.stderr}`);
  }
}

function runLintFixtures() {
  const dir = path.join(FIXTURES, "lint");
  for (const file of fs.readdirSync(dir).sort()) {
    const code = fs.readFileSync(path.join(dir, file), "utf8");
    const result = lintAsContent(code, file);
    const flagged = new Set(
      result.messages
        .filter((m) => m.severity === 2 && SANDBOX_RULES.has(m.ruleId))
        .map((m) => m.line),
    );
    const fatal = result.messages.filter((m) => m.fatal);
    if (fatal.length > 0) {
      failures.push(`lint/${file}: parse error ${fatal[0].message}`);
      continue;
    }
    code.split("\n").forEach((line, i) => {
      if (line.includes("expect-lint-error") && !flagged.has(i + 1)) {
        failures.push(`lint/${file}:${i + 1}: not rejected by ESLint: ${line.trim()}`);
      }
    });
  }
}

for (const [name, expected] of Object.entries(VALIDATOR_CASES)) {
  runValidatorCase(name, expected);
}
const caseDirs = fs
  .readdirSync(path.join(FIXTURES, "validator"))
  .filter((d) => !(d in VALIDATOR_CASES));
for (const d of caseDirs) failures.push(`validator/${d}: fixture has no expectation`);
runLintFixtures();

if (failures.length > 0) {
  console.error(`[test:guardrails] FAILED with ${failures.length} error(s):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(
  `[test:guardrails] OK — ${Object.keys(VALIDATOR_CASES).length} validator and ${fs.readdirSync(path.join(FIXTURES, "lint")).length} lint fixture(s) behave as expected.`,
);
