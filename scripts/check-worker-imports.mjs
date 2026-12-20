#!/usr/bin/env node
// The PartyServer Worker bundles everything party/ reaches. Content PRs can
// auto-merge, so fail if any file reachable from party/ lives in src/content/.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contentDir = join(root, "src", "content") + "/";
const extensions = ["", ".ts", ".tsx", ".mts", ".js", ".mjs", ".json", "/index.ts", "/index.tsx"];

function localPath(spec, fromDir) {
  if (spec.startsWith(".")) return resolve(fromDir, spec);
  if (spec === "@sdk") return join(root, "src/sdk/index.ts");
  if (spec.startsWith("@sdk/")) return join(root, "src/sdk", spec.slice(5));
  if (spec.startsWith("@/")) return join(root, "src", spec.slice(2));
  return null;
}

function resolveFile(base) {
  for (const ext of extensions) {
    const file = base + ext;
    if (existsSync(file) && statSync(file).isFile()) return file;
  }
  return null;
}

const entries = readdirSync(join(root, "party"), { recursive: true })
  .filter((file) => /\.(ts|tsx|mts|js|mjs)$/.test(file))
  .map((file) => join(root, "party", file));

const parents = new Map(entries.map((file) => [file, null]));
const queue = [...entries];
const violations = [];

while (queue.length) {
  const file = queue.shift();
  if (file.startsWith(contentDir)) {
    const chain = [];
    for (let at = file; at; at = parents.get(at)) chain.unshift(relative(root, at));
    violations.push(chain.join(" -> "));
    continue;
  }
  if (file.endsWith(".json")) continue;
  const source = readFileSync(file, "utf8");
  // The TypeScript scanner skips comments and finds static, dynamic and require imports.
  for (const { fileName: spec } of ts.preProcessFile(source, true, true).importedFiles) {
    const base = localPath(spec, dirname(file));
    if (!base) continue;
    const target = resolveFile(base);
    if (!target) {
      violations.push(`${relative(root, file)} imports unresolved local module "${spec}"`);
      continue;
    }
    if (!parents.has(target)) {
      parents.set(target, file);
      queue.push(target);
    }
  }
}

if (violations.length) {
  console.error("The PartyServer Worker must not bundle open content (src/content/):");
  for (const line of violations) console.error("  " + line);
  console.error("Move server-needed data into party/ and expose it to rooms through @sdk.");
  process.exit(1);
}
console.log(`Worker import boundary OK (${parents.size} files reachable from party/).`);
