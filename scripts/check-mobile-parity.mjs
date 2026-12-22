#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const KEY_EVENTS = new Set(["keydown", "keyup", "keypress"]);
const POINTER_TOUCH_EVENTS = new Set([
  "pointerdown",
  "pointerup",
  "pointermove",
  "touchstart",
  "touchend",
  "click",
]);
const JSX_KEY_ATTRS = new Set(["onKeyDown", "onKeyUp", "onKeyPress"]);
const JSX_POINTER_ATTRS = new Set([
  "onClick",
  "onPointerDown",
  "onPointerUp",
  "onTouchStart",
  "onTouchEnd",
]);
const NATIVE_INTERACTIVE_TAGS = new Set([
  "input",
  "textarea",
  "select",
  "form",
  "button",
  "a",
  "MenuAction",
  "MenuTabs",
]);
const ESCAPE_KEYS = new Set(["Escape", "Esc", "escape", "esc"]);
const A11Y_ONLY_METHODS = new Set([
  "stopPropagation",
  "stopImmediatePropagation",
  "preventDefault",
  "focus",
  "blur",
  "startsWith",
  "endsWith",
  "includes",
  "toLowerCase",
  "from",
  "querySelector",
  "querySelectorAll",
  "closest",
  "contains",
  "indexOf",
  "filter",
]);

// Core files whose keyboard handlers have their touch/pointer analog in a
// dedicated companion UI component rather than in the same file.
export const CORE_TOUCH_COMPANIONS = Object.freeze({
  "src/core/LocalPlayerController.tsx": "src/core/PlayerActions.tsx",
  "src/core/voice/useProximityVoice.ts": "src/core/VoiceControl.tsx",
});

export function parseSource(filePath, code = fs.readFileSync(filePath, "utf8")) {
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

function getLine(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function readStaticString(node) {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return null;
}

function findNamedFunctionInFile(sourceFile, name) {
  let found = null;
  function visit(node) {
    if (found) return;
    if (ts.isFunctionDeclaration(node) && node.name?.text === name && node.body) {
      found = node;
      return;
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      found = node.initializer;
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return found;
}

function unwrapFunctionNode(expr, sourceFile) {
  if (!expr) return null;
  if (ts.isParenthesizedExpression(expr)) {
    return unwrapFunctionNode(expr.expression, sourceFile);
  }
  if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
    return expr;
  }
  if (ts.isIdentifier(expr)) {
    return findNamedFunctionInFile(sourceFile, expr.text);
  }
  return null;
}

function isKeyOrCodeAccess(node) {
  return (
    ts.isPropertyAccessExpression(node) &&
    (node.name.text === "key" ||
      node.name.text === "code" ||
      node.name.text === "keyCode" ||
      node.name.text === "which")
  );
}

/**
 * Returns true only when we can statically verify that a keyboard handler
 * exclusively inspects Escape/Esc (e.g. closing or clearing a dialog that
 * already has a Close/Clear button). Fails closed to false otherwise.
 */
export function isEscapeOnlyHandler(expr, sourceFile) {
  const fn = unwrapFunctionNode(expr, sourceFile);
  if (!fn || !fn.body) return false;

  let sawKeyCheck = false;
  let sawNonEscape = false;

  function checkComparison(left, right) {
    const leftIsKey = isKeyOrCodeAccess(left);
    const rightIsKey = isKeyOrCodeAccess(right);
    if (!leftIsKey && !rightIsKey) return;

    sawKeyCheck = true;
    const other = leftIsKey ? right : left;
    const val = readStaticString(other);
    if (!val || !ESCAPE_KEYS.has(val)) {
      sawNonEscape = true;
    }
  }

  function visit(node) {
    if (sawNonEscape) return;

    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsToken)
    ) {
      checkComparison(node.left, node.right);
      return;
    }

    if (ts.isSwitchStatement(node) && isKeyOrCodeAccess(node.expression)) {
      sawKeyCheck = true;
      for (const clause of node.caseBlock.clauses) {
        if (ts.isCaseClause(clause)) {
          const val = readStaticString(clause.expression);
          if (!val || !ESCAPE_KEYS.has(val)) {
            sawNonEscape = true;
            return;
          }
        }
      }
      return;
    }

    // Any other access to event.key/code (e.g. toLowerCase(), switch map, includes())
    // is not a simple Escape-only guard.
    if (isKeyOrCodeAccess(node)) {
      sawNonEscape = true;
      return;
    }

    ts.forEachChild(node, visit);
  }

  visit(fn.body);
  return sawKeyCheck && !sawNonEscape;
}

/**
 * Returns true when a JSX keyboard handler only manages propagation or focus
 * movement (e.g. roving-tabindex ArrowUp/ArrowDown focus or stopPropagation on
 * a scrollable log) without triggering any application action or state change.
 */
export function isA11yFocusOrPropagationOnlyHandler(expr, sourceFile) {
  const fn = unwrapFunctionNode(expr, sourceFile);
  if (!fn || !fn.body) return false;

  let sawA11yCall = false;
  let sawOtherEffect = false;

  function visit(node) {
    if (sawOtherEffect) return;

    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      sawOtherEffect = true;
      return;
    }

    if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      sawOtherEffect = true;
      return;
    }

    if (ts.isCallExpression(node)) {
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        A11Y_ONLY_METHODS.has(node.expression.name.text)
      ) {
        if (
          node.expression.name.text === "stopPropagation" ||
          node.expression.name.text === "stopImmediatePropagation" ||
          node.expression.name.text === "focus" ||
          node.expression.name.text === "blur"
        ) {
          sawA11yCall = true;
        }
      } else {
        sawOtherEffect = true;
        return;
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(fn.body);
  return sawA11yCall && !sawOtherEffect;
}

function getObjectProp(obj, propName) {
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop)) {
      const name =
        ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)
          ? prop.name.text
          : null;
      if (name === propName) return prop.initializer;
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      if (prop.name.text === propName) return prop.name;
    }
  }
  return null;
}

function getJsxAttr(attrs, attrName) {
  for (const prop of attrs.properties) {
    if (ts.isJsxAttribute(prop) && ts.isIdentifier(prop.name) && prop.name.text === attrName) {
      return prop;
    }
  }
  return null;
}

function getJsxAttrValue(attr) {
  if (!attr || !attr.initializer) return null;
  if (ts.isStringLiteral(attr.initializer)) return attr.initializer;
  if (ts.isJsxExpression(attr.initializer)) return attr.initializer.expression ?? null;
  return null;
}

function getJsxTagName(tagName) {
  if (ts.isIdentifier(tagName)) return tagName.text;
  if (ts.isPropertyAccessExpression(tagName)) return tagName.getText();
  return null;
}

export function collectFileInteractionSignals(sourceFile, relFile) {
  const useGameInputCalls = [];
  const touchPadElements = [];
  const globalKeyListeners = [];
  const globalPointerListeners = [];
  const jsxKeyHandlers = [];
  let hasInteractiveButtonOrTouchControl = false;

  function visit(node) {
    // 1. useGameInput(...) calls
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "useGameInput"
    ) {
      let directionsMode = "four-way";
      let hasActionKeys = true;
      const arg0 = node.arguments[0];
      if (arg0 && ts.isObjectLiteralExpression(arg0)) {
        const dirExpr = getObjectProp(arg0, "directions");
        if (dirExpr) {
          const dirStr = readStaticString(dirExpr);
          directionsMode = dirStr ?? "dynamic";
        }
        const keysExpr = getObjectProp(arg0, "actionKeys");
        if (keysExpr) {
          if (ts.isObjectLiteralExpression(keysExpr)) {
            hasActionKeys = keysExpr.properties.length > 0;
          } else {
            hasActionKeys = "dynamic";
          }
        }
      }
      useGameInputCalls.push({
        relFile,
        line: getLine(sourceFile, node),
        directionsMode,
        hasActionKeys,
      });
    }

    // 2. window/document.addEventListener(...)
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "addEventListener" &&
      ts.isIdentifier(node.expression.expression) &&
      (node.expression.expression.text === "window" ||
        node.expression.expression.text === "document") &&
      node.arguments.length >= 2
    ) {
      const target = node.expression.expression.text;
      const eventName = readStaticString(node.arguments[0]);
      const handlerArg = node.arguments[1];
      const handlerName = ts.isIdentifier(handlerArg) ? handlerArg.text : null;

      if (eventName && KEY_EVENTS.has(eventName)) {
        globalKeyListeners.push({
          relFile,
          line: getLine(sourceFile, node),
          target,
          eventName,
          handlerName,
          escapeOnly: isEscapeOnlyHandler(handlerArg, sourceFile),
        });
      } else if (eventName && POINTER_TOUCH_EVENTS.has(eventName)) {
        globalPointerListeners.push({
          relFile,
          line: getLine(sourceFile, node),
          target,
          eventName,
          handlerName,
        });
      }
    }

    // 3. JSX elements: <TouchPad>, buttons/pointer props, and onKeyDown/Up/Press
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tagName = getJsxTagName(node.tagName);
      const attrs = node.attributes;

      if (tagName === "TouchPad") {
        hasInteractiveButtonOrTouchControl = true;
        const layoutVal = getJsxAttrValue(getJsxAttr(attrs, "layout"));
        const layout = layoutVal ? (readStaticString(layoutVal) ?? "dynamic") : "four-way";

        const actionsAttr = getJsxAttr(attrs, "actions");
        let hasActions = false;
        if (actionsAttr) {
          const actionsVal = getJsxAttrValue(actionsAttr);
          if (actionsVal && ts.isArrayLiteralExpression(actionsVal)) {
            hasActions = actionsVal.elements.length > 0;
          } else if (actionsVal) {
            hasActions = "dynamic";
          }
        }
        touchPadElements.push({
          relFile,
          line: getLine(sourceFile, node),
          layout,
          hasActions,
        });
      }

      if (tagName === "button" || tagName === "MenuAction") {
        hasInteractiveButtonOrTouchControl = true;
      }

      let hasPointerProp = false;
      const keyAttrs = [];
      for (const prop of attrs.properties) {
        if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name)) continue;
        const attrName = prop.name.text;
        if (JSX_POINTER_ATTRS.has(attrName)) {
          hasPointerProp = true;
          hasInteractiveButtonOrTouchControl = true;
        } else if (JSX_KEY_ATTRS.has(attrName)) {
          keyAttrs.push(prop);
        }
      }

      if (keyAttrs.length > 0 && tagName) {
        const allEscapeOrA11yOnly = keyAttrs.every((attr) => {
          const val = getJsxAttrValue(attr);
          return (
            isEscapeOnlyHandler(val, sourceFile) ||
            isA11yFocusOrPropagationOnlyHandler(val, sourceFile)
          );
        });
        jsxKeyHandlers.push({
          relFile,
          line: getLine(sourceFile, node),
          tagName,
          isNativeInteractive: NATIVE_INTERACTIVE_TAGS.has(tagName),
          hasPointerProp,
          escapeOnly: allEscapeOrA11yOnly,
        });
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);

  return {
    relFile,
    useGameInputCalls,
    touchPadElements,
    globalKeyListeners,
    globalPointerListeners,
    jsxKeyHandlers,
    hasInteractiveButtonOrTouchControl,
  };
}

/**
 * Checks a single content module (rooms/<slug> or interactables/<slug>) for
 * keyboard-only interactions lacking a touch/mobile analog.
 *
 * @param {Array<{ relFile: string, sourceFile: ts.SourceFile }>} parsedFiles
 * @returns {string[]} List of error messages (empty when mobile parity holds).
 */
export function checkContentModuleMobileParity(parsedFiles) {
  const errors = [];
  const fileSignals = parsedFiles.map(({ relFile, sourceFile }) =>
    collectFileInteractionSignals(sourceFile, relFile),
  );

  const allGameInputs = fileSignals.flatMap((s) => s.useGameInputCalls);
  const allTouchPads = fileSignals.flatMap((s) => s.touchPadElements);
  const moduleHasTouchPad = allTouchPads.length > 0;

  // Rule 1: useGameInput() must be paired with <TouchPad> and matching capabilities
  if (allGameInputs.length > 0 && !moduleHasTouchPad) {
    for (const call of allGameInputs) {
      errors.push(
        `${call.relFile}:${call.line}: Mobile parity: calls useGameInput() without rendering <TouchPad> from @sdk. Pair every useGameInput() with <TouchPad> so touch guests have a mobile analog.`,
      );
    }
  } else if (allGameInputs.length > 0 && moduleHasTouchPad) {
    const allTouchPadsHideDirections = allTouchPads.every((tp) => tp.layout === "none");
    const allTouchPadsLackActions = allTouchPads.every((tp) => tp.hasActions === false);

    for (const call of allGameInputs) {
      if (
        (call.directionsMode === "four-way" || call.directionsMode === "horizontal") &&
        allTouchPadsHideDirections
      ) {
        errors.push(
          `${call.relFile}:${call.line}: Mobile parity: useGameInput() enables directional keys, but <TouchPad> sets layout="none". Use layout="horizontal" or "four-way" so touch guests can steer.`,
        );
      }
      if (call.hasActionKeys === true && allTouchPadsLackActions) {
        errors.push(
          `${call.relFile}:${call.line}: Mobile parity: useGameInput() enables action keys, but <TouchPad> provides no actions. Pass actions={[...]} so touch guests can trigger every action.`,
        );
      }
    }
  }

  // Rule 2: Raw window/document keyboard listeners must not create keyboard-only interactions
  for (const sig of fileSignals) {
    const pointerHandlerNames = new Set(
      sig.globalPointerListeners
        .map((l) => l.handlerName)
        .filter((name) => name !== null),
    );

    for (const listener of sig.globalKeyListeners) {
      if (listener.escapeOnly) continue;
      if (listener.handlerName && pointerHandlerNames.has(listener.handlerName)) continue;
      if (moduleHasTouchPad) continue;

      errors.push(
        `${listener.relFile}:${listener.line}: Mobile parity: raw ${listener.target}.addEventListener("${listener.eventName}", ...) has no touch/mobile analog. Use useGameInput() + <TouchPad> from @sdk (or limit raw listeners to Escape dismissal or paired pointer/touch gesture unlock).`,
      );
    }
  }

  // Rule 3: Non-form JSX elements with keyboard handlers need a touch/pointer analog
  for (const sig of fileSignals) {
    for (const handler of sig.jsxKeyHandlers) {
      if (handler.isNativeInteractive) continue;
      if (handler.escapeOnly) continue;
      if (handler.hasPointerProp) continue;
      if (moduleHasTouchPad) continue;

      errors.push(
        `${handler.relFile}:${handler.line}: Mobile parity: <${handler.tagName}> attaches a keyboard handler without a touch/pointer analog (add onClick/onPointerDown/onTouchStart or render <TouchPad> from @sdk).`,
      );
    }
  }

  return errors;
}

function listTsFilesRecursive(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listTsFilesRecursive(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function normalizeRel(rootDir, filePath) {
  return path.relative(rootDir, filePath).split(path.sep).join("/");
}

/**
 * Checks src/core/** files for keyboard-only interactions lacking a touch/pointer analog.
 */
export function checkCoreMobileParity(rootDir, companions = CORE_TOUCH_COMPANIONS) {
  const coreDir = path.join(rootDir, "src", "core");
  const files = listTsFilesRecursive(coreDir);
  const signalsByRel = new Map();

  for (const filePath of files) {
    const relFile = normalizeRel(rootDir, filePath);
    const sf = parseSource(filePath);
    signalsByRel.set(relFile, collectFileInteractionSignals(sf, relFile));
  }

  const errors = [];

  for (const [relFile, sig] of signalsByRel) {
    const companionRel = companions[relFile];
    const companionSig = companionRel ? signalsByRel.get(companionRel) : null;
    const companionHasTouch = Boolean(
      companionSig &&
        (companionSig.hasInteractiveButtonOrTouchControl ||
          companionSig.globalPointerListeners.length > 0),
    );
    const fileHasTouch =
      sig.hasInteractiveButtonOrTouchControl || sig.globalPointerListeners.length > 0;

    // useGameInput without <TouchPad>
    if (sig.useGameInputCalls.length > 0 && sig.touchPadElements.length === 0) {
      for (const call of sig.useGameInputCalls) {
        errors.push(
          `${call.relFile}:${call.line}: Mobile parity: calls useGameInput() without rendering <TouchPad>.`,
        );
      }
    }

    // Raw global key listeners without touch/pointer analog
    for (const listener of sig.globalKeyListeners) {
      if (listener.escapeOnly) continue;
      if (fileHasTouch || companionHasTouch) continue;

      errors.push(
        `${listener.relFile}:${listener.line}: Mobile parity: raw ${listener.target}.addEventListener("${listener.eventName}", ...) in src/core/ has no touch/pointer analog in this file or a registered touch companion.`,
      );
    }

    // Non-form JSX key handlers without pointer/touch analog
    for (const handler of sig.jsxKeyHandlers) {
      if (handler.isNativeInteractive) continue;
      if (handler.escapeOnly) continue;
      if (handler.hasPointerProp) continue;
      if (sig.touchPadElements.length > 0 || companionHasTouch) continue;

      errors.push(
        `${handler.relFile}:${handler.line}: Mobile parity: <${handler.tagName}> in src/core/ attaches a keyboard handler without a touch/pointer analog.`,
      );
    }
  }

  return { fileCount: files.length, errors };
}

/**
 * Checks all src/content/ modules and src/core/ files under rootDir.
 */
export function checkRepoMobileParity(rootDir) {
  const errors = [];
  let contentModules = 0;

  for (const kind of ["rooms", "interactables"]) {
    const base = path.join(rootDir, "src", "content", kind);
    if (!fs.existsSync(base)) continue;
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const modDir = path.join(base, entry.name);
      const files = listTsFilesRecursive(modDir);
      if (files.length === 0) continue;
      contentModules += 1;
      const parsed = files.map((filePath) => ({
        relFile: normalizeRel(rootDir, filePath),
        sourceFile: parseSource(filePath),
      }));
      const modErrors = checkContentModuleMobileParity(parsed);
      for (const err of modErrors) {
        errors.push(`[${kind}/${entry.name}] ${err}`);
      }
    }
  }

  const core = checkCoreMobileParity(rootDir);
  for (const err of core.errors) {
    errors.push(`[core] ${err}`);
  }

  return { contentModules, coreFiles: core.fileCount, errors };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const start = performance.now();
  const rootDir = process.cwd();
  const { contentModules, coreFiles, errors } = checkRepoMobileParity(rootDir);
  const elapsedMs = Math.round(performance.now() - start);

  if (errors.length > 0) {
    console.error(
      `\n[test:mobile-parity] FAILED with ${errors.length} error(s) in ${elapsedMs}ms:`,
    );
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `[test:mobile-parity] OK — verified ${contentModules} content module(s) and ${coreFiles} core file(s) in ${elapsedMs}ms.`,
  );
}
