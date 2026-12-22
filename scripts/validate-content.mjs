#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { checkContentModuleMobileParity } from "./check-mobile-parity.mjs";

const ROOT = process.cwd();
const CONTENT_DIR = path.join(ROOT, "src", "content");
const REAL_CONTENT_DIR = fs.existsSync(CONTENT_DIR)
  ? fs.realpathSync(CONTENT_DIR)
  : CONTENT_DIR;
const SOURCE_EXT_RE = /\.(ts|tsx)$/;
// Inert files a module may ship next to its TypeScript source.
const ASSET_EXT_RE = /\.(css|json|woff2|txt)$/;
// Files an import may resolve to; anything else (.js, .mjs, ...) is unchecked code.
const IMPORTABLE_EXT_RE = /\.(ts|tsx|css|json)$/;
// PostCSS/Tailwind run at build time in Node; at-rules such as @plugin and
// @config load JavaScript, so stylesheets may only use these inert at-rules.
const ALLOWED_CSS_AT_RULES = new Set([
  "media",
  "keyframes",
  "font-face",
  "container",
  "supports",
  "layer",
  "property",
  "starting-style",
]);
const SLUG_RE = /^[a-z0-9-]{2,48}$/;
const MAX_DYNAMIC_POINT_LIGHTS_PER_ROOM = 2; // Strictly < 3 per AGENTS.md

const ALLOWED_PACKAGES = new Set([
  "@sdk",
  "react",
  "react-dom",
  "three",
  "@react-three/fiber",
  "@react-three/drei",
]);

const NAMESPACE_HOOKS = new Set([
  "useRoomLiveState",
  "useRoomEvent",
  "useEmitRoomEvent",
  "usePersistentState",
]);

const errors = [];
const warnings = [];

function fail(scope, message) {
  errors.push(`[${scope}] ${message}`);
}

function warn(scope, message) {
  warnings.push(`[${scope}] ${message}`);
}

function getPackageRoot(specifier) {
  if (specifier.startsWith("@")) {
    const parts = specifier.split("/");
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  return specifier.split("/")[0];
}

function readPackageDeps() {
  const pkgPath = path.join(ROOT, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  return new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ]);
}

function listFilesRecursive(dir, scope) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const relFile = path.relative(ROOT, full);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      fail(scope, `${relFile}: symlinks are not allowed in content modules`);
    } else if (stat.isDirectory()) {
      out.push(...listFilesRecursive(full, scope));
    } else if (!stat.isFile()) {
      fail(scope, `${relFile}: only regular files are allowed in content modules`);
    } else if (SOURCE_EXT_RE.test(entry.name)) {
      out.push(full);
    } else if (entry.name.endsWith(".css")) {
      checkStylesheet(full, relFile, scope);
    } else if (!ASSET_EXT_RE.test(entry.name)) {
      fail(
        scope,
        `${relFile}: unsupported file type. Content source must be .ts or .tsx (assets: .css, .json, .woff2, .txt)`,
      );
    }
  }
  return out;
}

// Yields the name of every at-rule: an "@" that starts a statement (after
// the file start, "{", "}" or ";", ignoring whitespace and comments) outside
// comments and strings. Ambiguous input (unterminated strings or comments)
// throws so the stylesheet fails closed.
function* cssAtRuleNames(css) {
  let i = 0;
  let statementStart = true;
  while (i < css.length) {
    const ch = css[i];
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end === -1) throw new Error("unterminated comment");
      i = end + 2;
    } else if (/\s/.test(ch)) {
      i++;
    } else if (ch === '"' || ch === "'") {
      i++;
      while (css[i] !== ch) {
        if (i >= css.length || css[i] === "\n") {
          throw new Error("unterminated string");
        }
        i += css[i] === "\\" ? 2 : 1;
      }
      i++;
      statementStart = false;
    } else if (ch === "@" && statementStart) {
      const name = /^[^\s{};:("',/]*/.exec(css.slice(i + 1))[0];
      yield name;
      i += 1 + name.length;
      statementStart = false;
    } else {
      i += ch === "\\" ? 2 : 1;
      statementStart = ch === "{" || ch === "}" || ch === ";";
    }
  }
}

function checkStylesheet(filePath, relFile, scope) {
  // CSS preprocessing: CRLF, CR and FF are all newlines.
  const css = fs.readFileSync(filePath, "utf8").replace(/\r\n?|\f/g, "\n");
  try {
    for (const name of cssAtRuleNames(css)) {
      if (!ALLOWED_CSS_AT_RULES.has(name.toLowerCase())) {
        fail(
          scope,
          `${relFile}: CSS at-rule "@${name}" is not allowed (allowed: ${[...ALLOWED_CSS_AT_RULES].map((r) => `@${r}`).join(", ")})`,
        );
      }
    }
  } catch (err) {
    fail(scope, `${relFile}: stylesheet has an ${err.message}`);
  }
}

function isInsideContent(realFile) {
  return realFile.startsWith(REAL_CONTENT_DIR + path.sep);
}

function parseSource(filePath) {
  const code = fs.readFileSync(filePath, "utf8");
  const scriptKind = filePath.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS;
  return ts.createSourceFile(
    filePath,
    code,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
}

function collectTopLevelStringConsts(sourceFile) {
  const map = new Map();
  for (const stmt of sourceFile.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    if (!(stmt.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (
        ts.isIdentifier(decl.name) &&
        decl.initializer &&
        (ts.isStringLiteral(decl.initializer) ||
          ts.isNoSubstitutionTemplateLiteral(decl.initializer))
      ) {
        map.set(decl.name.text, decl.initializer.text);
      }
    }
  }
  return map;
}

function resolveStringExpr(node, stringConsts) {
  if (!node) return null;
  if (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node)
  ) {
    return node.text;
  }
  if (ts.isIdentifier(node) && stringConsts.has(node.text)) {
    return stringConsts.get(node.text);
  }
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
    return resolveStringExpr(node.expression, stringConsts);
  }
  return null;
}

function collectTopLevelConsts(sourceFile) {
  const map = new Map();
  for (const stmt of sourceFile.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    if (!(stmt.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.initializer) {
        map.set(decl.name.text, decl.initializer);
      }
    }
  }
  return map;
}

function resolveNumberExpr(node, consts = new Map(), seen = new Set()) {
  if (!node) return null;
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
    return resolveNumberExpr(node.expression, consts, seen);
  }
  if (ts.isNumericLiteral(node)) {
    return Number(node.text);
  }
  if (ts.isIdentifier(node) && consts.has(node.text) && !seen.has(node.text)) {
    seen.add(node.text);
    return resolveNumberExpr(consts.get(node.text), consts, seen);
  }
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.MinusToken
  ) {
    const val = resolveNumberExpr(node.operand, consts, seen);
    return val === null ? null : -val;
  }
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.PlusToken
  ) {
    return resolveNumberExpr(node.operand, consts, seen);
  }
  if (ts.isParenthesizedExpression(node)) {
    return resolveNumberExpr(node.expression, consts, seen);
  }
  return null;
}

function resolveVec3(node, consts = new Map()) {
  if (!node) return null;
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
    return resolveVec3(node.expression, consts);
  }
  if (ts.isIdentifier(node) && consts.has(node.text)) {
    return resolveVec3(consts.get(node.text), consts);
  }
  if (!ts.isArrayLiteralExpression(node) || node.elements.length !== 3) {
    return null;
  }
  const nums = node.elements.map((el) => resolveNumberExpr(el, consts));
  if (nums.some((n) => n === null || !Number.isFinite(n))) return null;
  return nums;
}

function getObjectProp(obj, name) {
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop)) {
      const propName =
        ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)
          ? prop.name.text
          : null;
      if (propName === name) return prop.initializer;
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      if (prop.name.text === name) return prop.name;
    }
  }
  return null;
}

function findDefinitionCall(sourceFile, expectedFnName) {
  const varInits = new Map();
  for (const stmt of sourceFile.statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer) {
          varInits.set(decl.name.text, decl.initializer);
        }
      }
    }
  }

  let defaultExpr = null;
  for (const stmt of sourceFile.statements) {
    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      defaultExpr = stmt.expression;
      break;
    }
  }
  if (!defaultExpr) return null;

  if (ts.isIdentifier(defaultExpr) && varInits.has(defaultExpr.text)) {
    defaultExpr = varInits.get(defaultExpr.text);
  }
  if (
    ts.isAsExpression(defaultExpr) ||
    ts.isSatisfiesExpression(defaultExpr)
  ) {
    defaultExpr = defaultExpr.expression;
  }

  if (
    !ts.isCallExpression(defaultExpr) ||
    !ts.isIdentifier(defaultExpr.expression) ||
    defaultExpr.expression.text !== expectedFnName
  ) {
    return null;
  }

  const arg = defaultExpr.arguments[0];
  if (!arg || !ts.isObjectLiteralExpression(arg)) return null;
  return arg;
}

function resolveFileImport(fromFile, specifier) {
  const baseDir = path.dirname(fromFile);
  let target;
  if (specifier.startsWith(".")) {
    target = path.resolve(baseDir, specifier);
  } else if (specifier.startsWith("@/")) {
    target = path.resolve(ROOT, "src", specifier.slice(2));
  } else {
    return null;
  }

  const candidates = [
    target,
    `${target}.ts`,
    `${target}.tsx`,
    `${target}.js`,
    `${target}.jsx`,
    `${target}.mjs`,
    `${target}.cjs`,
    `${target}.json`,
    path.join(target, "index.ts"),
    path.join(target, "index.tsx"),
    path.join(target, "index.js"),
    path.join(target, "index.jsx"),
    path.join(target, "index.mjs"),
    path.join(target, "index.cjs"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return fs.realpathSync(candidate);
    }
  }
  return false;
}

function inspectModuleFiles(kind, slug, moduleDir, installedDeps) {
  const scope = `${kind}/${slug}`;
  const files = listFilesRecursive(moduleDir, scope);
  const parsedFiles = [];
  let pointLightCount = 0;

  for (const filePath of files) {
    const relFile = path.relative(ROOT, filePath);
    const sf = parseSource(filePath);
    parsedFiles.push({ relFile, sourceFile: sf });
    const stringConsts = collectTopLevelStringConsts(sf);

    function checkSpecifier(specifier) {
      if (specifier.startsWith(".")) {
        const resolved = resolveFileImport(filePath, specifier);
        if (resolved === false) {
          fail(scope, `${relFile}: broken relative import "${specifier}"`);
        } else if (!isInsideContent(resolved)) {
          fail(
            scope,
            `${relFile}: relative import "${specifier}" escapes src/content/ (use "@sdk" instead)`,
          );
        } else if (!IMPORTABLE_EXT_RE.test(resolved)) {
          fail(
            scope,
            `${relFile}: import "${specifier}" must resolve to a .ts, .tsx, .css or .json file`,
          );
        }
        return;
      }

      if (specifier === "@sdk") return;
      // The turntable owns the record-player queue and playback setters.
      if (specifier === "@sdk/vinyl/player" && scope === "interactables/record-player") return;

      if (specifier.startsWith("@/core") || specifier === "@/core") {
        fail(
          scope,
          `${relFile}: forbidden import "${specifier}" (use "@sdk" instead)`,
        );
        return;
      }

      if (specifier.startsWith("@/")) {
        const resolved = resolveFileImport(filePath, specifier);
        if (resolved === false) {
          fail(scope, `${relFile}: broken alias import "${specifier}"`);
        } else if (!isInsideContent(resolved)) {
          fail(
            scope,
            `${relFile}: alias import "${specifier}" targets outside src/content/ (use "@sdk" instead)`,
          );
        } else if (!IMPORTABLE_EXT_RE.test(resolved)) {
          fail(
            scope,
            `${relFile}: import "${specifier}" must resolve to a .ts, .tsx, .css or .json file`,
          );
        }
        return;
      }

      if (specifier.split("/").some((part) => part === "." || part === "..") || specifier.includes("\\")) {
        fail(
          scope,
          `${relFile}: package import "${specifier}" must not contain "." or ".." path segments`,
        );
        return;
      }

      const pkgRoot = getPackageRoot(specifier);
      if (!ALLOWED_PACKAGES.has(pkgRoot)) {
        fail(
          scope,
          `${relFile}: disallowed package import "${specifier}". Allowed packages: ${[...ALLOWED_PACKAGES].join(", ")}`,
        );
      } else if (pkgRoot !== "@sdk" && !installedDeps.has(pkgRoot)) {
        fail(
          scope,
          `${relFile}: package "${pkgRoot}" is not installed in package.json`,
        );
      }
    }

    function visit(node) {
      // Static imports & re-exports
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        checkSpecifier(node.moduleSpecifier.text);
      }

      // import x = require("...")
      if (
        ts.isImportEqualsDeclaration(node) &&
        ts.isExternalModuleReference(node.moduleReference)
      ) {
        fail(scope, `${relFile}: "import = require()" is not allowed; use a static import`);
      }

      // Dynamic import("...") and require("...")
      if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === "require"))
      ) {
        const callee =
          node.expression.kind === ts.SyntaxKind.ImportKeyword ? "import()" : "require()";
        const arg = node.arguments[0];
        if (
          node.arguments.length === 1 &&
          arg &&
          (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))
        ) {
          checkSpecifier(arg.text);
        } else {
          fail(
            scope,
            `${relFile}: ${callee} must take a single static string literal`,
          );
        }
      }

      // import.meta (asset URLs, workers)
      if (
        ts.isMetaProperty(node) &&
        node.keywordToken === ts.SyntaxKind.ImportKeyword
      ) {
        fail(scope, `${relFile}: import.meta is not allowed in content modules`);
      }

      // Count JSX <pointLight ...>
      if (
        (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
        ts.isIdentifier(node.tagName) &&
        node.tagName.text === "pointLight"
      ) {
        pointLightCount += 1;
      }

      // Count imperative new PointLight(...) / new THREE.PointLight(...)
      if (ts.isNewExpression(node)) {
        const expr = node.expression;
        if (
          (ts.isIdentifier(expr) && expr.text === "PointLight") ||
          (ts.isPropertyAccessExpression(expr) &&
            expr.name.text === "PointLight")
        ) {
          pointLightCount += 1;
        }
      }

      // Namespace isolation check for @sdk hooks
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        NAMESPACE_HOOKS.has(node.expression.text) &&
        node.arguments.length > 0
      ) {
        const arg0 = node.arguments[0];
        const isCoreSlugProp =
          ts.isIdentifier(arg0) &&
          (arg0.text === "slug" ||
            (kind === "rooms" && arg0.text === "roomSlug"));
        if (!isCoreSlugProp) {
          const ns = resolveStringExpr(arg0, stringConsts);
          if (ns === null) {
            fail(
              scope,
              `${relFile}: ${node.expression.text}() namespace must be a static string literal, top-level const, or the module's slug prop matching "${slug}"`,
            );
          } else if (ns !== slug) {
            fail(
              scope,
              `${relFile}: ${node.expression.text}("${ns}", ...) must use module slug "${slug}" as its namespace`,
            );
          }
        }
      }

      ts.forEachChild(node, visit);
    }

    visit(sf);
  }

  for (const err of checkContentModuleMobileParity(parsedFiles)) {
    fail(scope, err);
  }

  return { fileCount: files.length, pointLightCount };
}

function discoverDirs(kind) {
  const dir = path.join(CONTENT_DIR, kind);
  if (!fs.existsSync(dir)) return [];

  const dirs = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (!entry.isDirectory()) {
      fail(
        kind,
        `Unexpected file "src/content/${kind}/${entry.name}". Place modules inside a slug folder.`,
      );
      continue;
    }
    if (!SLUG_RE.test(entry.name)) {
      fail(
        `${kind}/${entry.name}`,
        `Invalid folder slug "${entry.name}". Must match ${SLUG_RE}.`,
      );
      continue;
    }
    const fullDir = path.join(dir, entry.name);
    const tsx = path.join(fullDir, "index.tsx");
    const tsFile = path.join(fullDir, "index.ts");
    const entryFile = fs.existsSync(tsx)
      ? tsx
      : fs.existsSync(tsFile)
        ? tsFile
        : null;
    if (!entryFile) {
      fail(
        `${kind}/${entry.name}`,
        `Missing entry file index.tsx (or index.ts).`,
      );
      continue;
    }
    dirs.push({ slug: entry.name, dir: fullDir, entryFile });
  }
  return dirs.sort((a, b) => a.slug.localeCompare(b.slug));
}

function main() {
  const start = performance.now();
  const installedDeps = readPackageDeps();

  const roomDirs = discoverDirs("rooms");
  const interactableDirs = discoverDirs("interactables");

  const seenSlugs = new Map();
  const roomMeta = new Map();
  const interactableMeta = [];

  // 1. Validate rooms
  for (const mod of roomDirs) {
    const scope = `rooms/${mod.slug}`;
    const sf = parseSource(mod.entryFile);
    const stringConsts = collectTopLevelStringConsts(sf);
    const topConsts = collectTopLevelConsts(sf);
    const defObj = findDefinitionCall(sf, "defineRoom");

    if (!defObj) {
      fail(
        scope,
        `${path.relative(ROOT, mod.entryFile)} must default-export defineRoom({ ... }).`,
      );
      continue;
    }

    const declaredSlug = resolveStringExpr(
      getObjectProp(defObj, "slug"),
      stringConsts,
    );
    if (!declaredSlug) {
      fail(scope, `defineRoom() must specify a static string "slug".`);
    } else {
      if (!SLUG_RE.test(declaredSlug)) {
        fail(scope, `Invalid slug "${declaredSlug}". Must match ${SLUG_RE}.`);
      }
      if (declaredSlug !== mod.slug) {
        fail(
          scope,
          `Declared slug "${declaredSlug}" does not match folder name "${mod.slug}".`,
        );
      }
      if (seenSlugs.has(declaredSlug)) {
        fail(
          scope,
          `Duplicate slug "${declaredSlug}" (already defined in ${seenSlugs.get(declaredSlug)}).`,
        );
      } else {
        seenSlugs.set(declaredSlug, scope);
      }
    }

    const title = resolveStringExpr(
      getObjectProp(defObj, "title"),
      stringConsts,
    );
    if (!title || !title.trim()) {
      fail(scope, `defineRoom() must specify a non-empty string "title".`);
    }

    const description = resolveStringExpr(
      getObjectProp(defObj, "description"),
      stringConsts,
    );
    if (!description || !description.trim()) {
      fail(
        scope,
        `defineRoom() must specify a non-empty string "description".`,
      );
    }

    if (!getObjectProp(defObj, "Component")) {
      fail(scope, `defineRoom() must specify a "Component" property.`);
    }

    const spawn = resolveVec3(getObjectProp(defObj, "spawnPosition"), topConsts);
    if (!spawn) {
      fail(
        scope,
        `defineRoom() must specify a static numeric 3-tuple "spawnPosition" (e.g. [0, 0, 0]).`,
      );
    }

    let boundsExpr = getObjectProp(defObj, "bounds");
    if (boundsExpr && ts.isIdentifier(boundsExpr) && topConsts.has(boundsExpr.text)) {
      boundsExpr = topConsts.get(boundsExpr.text);
    }
    let bounds = null;
    if (boundsExpr && ts.isObjectLiteralExpression(boundsExpr)) {
      const minX = resolveNumberExpr(getObjectProp(boundsExpr, "minX"), topConsts);
      const maxX = resolveNumberExpr(getObjectProp(boundsExpr, "maxX"), topConsts);
      const minZ = resolveNumberExpr(getObjectProp(boundsExpr, "minZ"), topConsts);
      const maxZ = resolveNumberExpr(getObjectProp(boundsExpr, "maxZ"), topConsts);
      if (
        minX === null ||
        maxX === null ||
        minZ === null ||
        maxZ === null
      ) {
        fail(
          scope,
          `defineRoom() "bounds" must specify static numeric literals for minX, maxX, minZ, and maxZ.`,
        );
      } else {
        bounds = { minX, maxX, minZ, maxZ };
        if (!(minX < maxX) || !(minZ < maxZ)) {
          fail(
            scope,
            `Invalid bounds: minX (${minX}) must be < maxX (${maxX}) and minZ (${minZ}) < maxZ (${maxZ}).`,
          );
        }
      }
    } else {
      fail(scope, `defineRoom() must specify a "bounds" object.`);
    }

    if (spawn && bounds) {
      if (
        spawn[0] < bounds.minX ||
        spawn[0] > bounds.maxX ||
        spawn[2] < bounds.minZ ||
        spawn[2] > bounds.maxZ
      ) {
        fail(
          scope,
          `spawnPosition [${spawn.join(", ")}] is outside bounds x:[${bounds.minX}, ${bounds.maxX}] z:[${bounds.minZ}, ${bounds.maxZ}].`,
        );
      }
    }

    // Collect portal targets for cross-room validation
    const portals = [];
    const portalsExpr = getObjectProp(defObj, "portals");
    if (portalsExpr && ts.isArrayLiteralExpression(portalsExpr)) {
      const portalIds = new Set();
      for (const el of portalsExpr.elements) {
        if (!ts.isObjectLiteralExpression(el)) continue;
        const id = resolveStringExpr(getObjectProp(el, "id"), stringConsts);
        const targetRoomSlug = resolveStringExpr(
          getObjectProp(el, "targetRoomSlug"),
          stringConsts,
        );
        const comingSoonPrompt = resolveStringExpr(
          getObjectProp(el, "comingSoonPrompt"),
          stringConsts,
        );
        if (id) {
          if (portalIds.has(id)) {
            fail(scope, `Duplicate portal id "${id}".`);
          }
          portalIds.add(id);
        }
        if (targetRoomSlug) {
          if (!SLUG_RE.test(targetRoomSlug)) {
            fail(
              scope,
              `Portal "${id ?? "?"}" has invalid targetRoomSlug "${targetRoomSlug}".`,
            );
          }
          portals.push({
            id: id ?? "?",
            targetRoomSlug,
            hasComingSoonPrompt: Boolean(
              comingSoonPrompt && comingSoonPrompt.trim(),
            ),
          });
        }
      }
    }

    const { fileCount, pointLightCount } = inspectModuleFiles(
      "rooms",
      mod.slug,
      mod.dir,
      installedDeps,
    );
    if (pointLightCount > MAX_DYNAMIC_POINT_LIGHTS_PER_ROOM) {
      fail(
        scope,
        `Performance budget exceeded: found ${pointLightCount} dynamic pointLight(s) (must be < 3 per room).`,
      );
    }

    roomMeta.set(mod.slug, {
      slug: mod.slug,
      fileCount,
      pointLightCount,
      portals,
    });
  }

  // 2. Validate interactables
  for (const mod of interactableDirs) {
    const scope = `interactables/${mod.slug}`;
    const sf = parseSource(mod.entryFile);
    const stringConsts = collectTopLevelStringConsts(sf);
    const defObj = findDefinitionCall(sf, "defineInteractable");

    if (!defObj) {
      fail(
        scope,
        `${path.relative(ROOT, mod.entryFile)} must default-export defineInteractable({ ... }).`,
      );
      continue;
    }

    const declaredSlug = resolveStringExpr(
      getObjectProp(defObj, "slug"),
      stringConsts,
    );
    if (!declaredSlug) {
      fail(scope, `defineInteractable() must specify a static string "slug".`);
    } else {
      if (!SLUG_RE.test(declaredSlug)) {
        fail(scope, `Invalid slug "${declaredSlug}". Must match ${SLUG_RE}.`);
      }
      if (declaredSlug !== mod.slug) {
        fail(
          scope,
          `Declared slug "${declaredSlug}" does not match folder name "${mod.slug}".`,
        );
      }
      if (seenSlugs.has(declaredSlug)) {
        fail(
          scope,
          `Duplicate slug "${declaredSlug}" (already defined in ${seenSlugs.get(declaredSlug)}).`,
        );
      } else {
        seenSlugs.set(declaredSlug, scope);
      }
    }

    const roomSlug = resolveStringExpr(
      getObjectProp(defObj, "roomSlug"),
      stringConsts,
    );
    if (!roomSlug) {
      fail(
        scope,
        `defineInteractable() must specify a static string "roomSlug".`,
      );
    } else if (!roomMeta.has(roomSlug)) {
      fail(
        scope,
        `References unknown roomSlug "${roomSlug}". Available rooms: ${[...roomMeta.keys()].join(", ") || "(none)"}.`,
      );
    }

    const title = resolveStringExpr(
      getObjectProp(defObj, "title"),
      stringConsts,
    );
    if (!title || !title.trim()) {
      fail(
        scope,
        `defineInteractable() must specify a non-empty string "title".`,
      );
    }

    const radiusExpr = getObjectProp(defObj, "interactionRadius");
    if (radiusExpr) {
      const radius = resolveNumberExpr(radiusExpr);
      if (radius !== null && (radius <= 0 || radius > 20)) {
        fail(
          scope,
          `interactionRadius (${radius}) must be between 0 and 20 meters.`,
        );
      }
    }

    if (!getObjectProp(defObj, "Component")) {
      fail(scope, `defineInteractable() must specify a "Component" property.`);
    }

    const { fileCount, pointLightCount } = inspectModuleFiles(
      "interactables",
      mod.slug,
      mod.dir,
      installedDeps,
    );
    if (pointLightCount > MAX_DYNAMIC_POINT_LIGHTS_PER_ROOM) {
      fail(
        scope,
        `Performance budget exceeded: found ${pointLightCount} dynamic pointLight(s) (must be < 3).`,
      );
    }

    interactableMeta.push({
      slug: mod.slug,
      roomSlug,
      fileCount,
      pointLightCount,
    });
  }

  // 3. Cross-check portal references & combined room + interactable pointLight budgets
  for (const [slug, meta] of roomMeta) {
    const scope = `rooms/${slug}`;
    for (const portal of meta.portals) {
      if (!roomMeta.has(portal.targetRoomSlug) && !portal.hasComingSoonPrompt) {
        fail(
          scope,
          `Portal "${portal.id}" targets unbuilt room "${portal.targetRoomSlug}" without a comingSoonPrompt.`,
        );
      }
    }

    const interactableLights = interactableMeta
      .filter((i) => i.roomSlug === slug)
      .reduce((sum, i) => sum + i.pointLightCount, 0);
    const totalLights = meta.pointLightCount + interactableLights;
    if (totalLights > MAX_DYNAMIC_POINT_LIGHTS_PER_ROOM) {
      fail(
        scope,
        `Combined performance budget exceeded: room + interactables total ${totalLights} dynamic pointLight(s) (must be < 3 per room).`,
      );
    }
  }

  const elapsedMs = Math.round(performance.now() - start);

  for (const w of warnings) {
    console.warn(`WARN  ${w}`);
  }

  if (errors.length > 0) {
    console.error(
      `\n[test:content] FAILED with ${errors.length} error(s) in ${elapsedMs}ms:`,
    );
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `[test:content] OK — validated ${roomMeta.size} room(s) and ${interactableMeta.length} interactable(s) in ${elapsedMs}ms.`,
  );
}

main();
