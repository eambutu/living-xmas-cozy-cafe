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
const JSX_KEY_ATTRS = new Set([
  "onKeyDown",
  "onKeyUp",
  "onKeyPress",
  "onKeyDownCapture",
  "onKeyUpCapture",
  "onKeyPressCapture",
]);
const JSX_POINTER_ATTRS = new Set([
  "onClick",
  "onPointerDown",
  "onPointerUp",
  "onTouchStart",
  "onTouchEnd",
  "onClickCapture",
  "onPointerDownCapture",
  "onPointerUpCapture",
  "onTouchStartCapture",
  "onTouchEndCapture",
]);
const NATIVE_FORM_TAGS = new Set(["input", "textarea", "select", "form"]);
const BUTTON_TAGS = new Set(["button", "MenuAction"]);
const ESCAPE_KEYS = new Set(["Escape", "Esc", "escape", "esc"]);
const WALK_OBSERVATION_KEYS = new Set([
  "w",
  "a",
  "s",
  "d",
  "arrowup",
  "arrowdown",
  "arrowleft",
  "arrowright",
  "shift",
]);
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

function unwrapExpression(node) {
  let cur = node;
  while (cur) {
    if (
      ts.isParenthesizedExpression(cur) ||
      ts.isAsExpression(cur) ||
      ts.isSatisfiesExpression(cur)
    ) {
      cur = cur.expression;
    } else {
      break;
    }
  }
  return cur;
}

function findNamedInitializerInFile(sourceFile, name) {
  let found = null;
  let count = 0;
  function visit(node) {
    if (count > 1) return;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      count += 1;
      if (count === 1 && node.initializer) {
        found = unwrapExpression(node.initializer);
      } else {
        found = null;
      }
      return;
    }
    if (ts.isParameter(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      count += 1;
      found = null;
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return count === 1 ? found : null;
}

function resolveExpression(expr, sourceFile) {
  const unwrapped = unwrapExpression(expr);
  if (unwrapped && ts.isIdentifier(unwrapped)) {
    return findNamedInitializerInFile(sourceFile, unwrapped.text) ?? unwrapped;
  }
  return unwrapped;
}

function readStaticString(node) {
  const unwrapped = unwrapExpression(node);
  if (!unwrapped) return null;
  if (ts.isStringLiteral(unwrapped) || ts.isNoSubstitutionTemplateLiteral(unwrapped)) {
    return unwrapped.text;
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

function isEarlyReturnStatement(stmt) {
  if (!stmt) return false;
  if (ts.isReturnStatement(stmt) && !stmt.expression) return true;
  if (
    ts.isBlock(stmt) &&
    stmt.statements.length === 1 &&
    ts.isReturnStatement(stmt.statements[0]) &&
    !stmt.statements[0].expression
  ) {
    return true;
  }
  return false;
}

function getEscapeComparisonKind(expr) {
  if (!expr) return null;
  if (ts.isParenthesizedExpression(expr)) {
    return getEscapeComparisonKind(expr.expression);
  }
  if (!ts.isBinaryExpression(expr)) return null;

  const op = expr.operatorToken.kind;
  const isEq =
    op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
    op === ts.SyntaxKind.EqualsEqualsToken;
  const isNeq =
    op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
    op === ts.SyntaxKind.ExclamationEqualsToken;

  if (isEq || isNeq) {
    const leftIsKey = isKeyOrCodeAccess(expr.left);
    const rightIsKey = isKeyOrCodeAccess(expr.right);
    if (!leftIsKey && !rightIsKey) return null;
    const other = leftIsKey ? expr.right : expr.left;
    const val = readStaticString(other);
    if (!val || !ESCAPE_KEYS.has(val)) return "non-escape";
    return isEq ? "eq-escape" : "neq-escape";
  }

  // Allow `event.key === "Escape" && cond` as an equality Escape guard
  if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
    const left = getEscapeComparisonKind(expr.left);
    const right = getEscapeComparisonKind(expr.right);
    if (left === "non-escape" || right === "non-escape") return "non-escape";
    if (left === "eq-escape" || right === "eq-escape") return "eq-escape";
  }

  return null;
}

function isNoopExpr(expr) {
  if (!expr) return false;
  if (ts.isParenthesizedExpression(expr)) return isNoopExpr(expr.expression);
  if (ts.isIdentifier(expr) && expr.text === "undefined") return true;
  if (expr.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isVoidExpression(expr) && ts.isNumericLiteral(expr.expression)) return true;
  return false;
}

function isShortCircuitEscapeExpr(expr) {
  if (!expr) return false;
  if (ts.isParenthesizedExpression(expr)) return isShortCircuitEscapeExpr(expr.expression);
  if (
    ts.isBinaryExpression(expr) &&
    expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  ) {
    return getEscapeComparisonKind(expr.left) === "eq-escape";
  }
  if (ts.isConditionalExpression(expr)) {
    return getEscapeComparisonKind(expr.condition) === "eq-escape" && isNoopExpr(expr.whenFalse);
  }
  return false;
}

function isEscapeOnlySwitch(stmt) {
  if (!ts.isSwitchStatement(stmt)) return false;
  if (!isKeyOrCodeAccess(stmt.expression)) return false;
  const clauses = stmt.caseBlock.clauses;
  if (clauses.length === 0) return false;
  return clauses.every((clause) => {
    if (!ts.isCaseClause(clause)) return false;
    const val = readStaticString(clause.expression);
    return val !== null && ESCAPE_KEYS.has(val);
  });
}

/**
 * Returns true only when we can statically verify that a keyboard handler
 * exclusively runs its actions for Escape/Esc:
 * - Concise short-circuit/ternary `(e) => e.key === "Escape" && onClose()`,
 * - Early guard `if (event.key !== "Escape") return;` at the top of the body, OR
 * - Top-level `if (event.key === "Escape")`, `event.key === "Escape" && ...`,
 *   or Escape-only `switch (event.key)` with no default/non-Escape branch.
 * Fails closed to false otherwise (e.g. `if (event.key !== "Escape") fire()`).
 */
export function isEscapeOnlyHandler(expr, sourceFile) {
  const fn = unwrapFunctionNode(expr, sourceFile);
  if (!fn || !fn.body) return false;

  // First check there are no non-Escape key/code accesses anywhere in the body.
  let sawNonEscapeKeyAccess = false;
  function checkKeyAccesses(node) {
    if (sawNonEscapeKeyAccess) return;
    if (ts.isSwitchStatement(node) && isKeyOrCodeAccess(node.expression)) {
      if (!isEscapeOnlySwitch(node)) {
        sawNonEscapeKeyAccess = true;
        return;
      }
      for (const clause of node.caseBlock.clauses) {
        for (const stmt of clause.statements) {
          checkKeyAccesses(stmt);
        }
      }
      return;
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (
        op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        op === ts.SyntaxKind.EqualsEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsToken
      ) {
        const leftIsKey = isKeyOrCodeAccess(node.left);
        const rightIsKey = isKeyOrCodeAccess(node.right);
        if (leftIsKey || rightIsKey) {
          const other = leftIsKey ? node.right : node.left;
          const val = readStaticString(other);
          if (!val || !ESCAPE_KEYS.has(val)) {
            sawNonEscapeKeyAccess = true;
          }
          return;
        }
      }
    }
    if (isKeyOrCodeAccess(node)) {
      sawNonEscapeKeyAccess = true;
      return;
    }
    ts.forEachChild(node, checkKeyAccesses);
  }
  checkKeyAccesses(fn.body);
  if (sawNonEscapeKeyAccess) return false;

  if (!ts.isBlock(fn.body)) {
    return isShortCircuitEscapeExpr(fn.body);
  }
  const stmts = fn.body.statements;
  if (stmts.length === 0) return false;

  // Pattern A: early-return guard `if (event.key !== "Escape") return;`
  for (const stmt of stmts) {
    if (ts.isIfStatement(stmt)) {
      const kind = getEscapeComparisonKind(stmt.expression);
      if (
        kind === "neq-escape" &&
        isEarlyReturnStatement(stmt.thenStatement) &&
        !stmt.elseStatement
      ) {
        return true;
      }
    }
    // Only allow pure early-return guards before the Escape guard (e.g. `if (!open) return;`).
    if (
      ts.isIfStatement(stmt) &&
      isEarlyReturnStatement(stmt.thenStatement) &&
      !stmt.elseStatement
    ) {
      continue;
    }
    break;
  }

  // Pattern B: every statement after pure early-return guards is an Escape-only
  // `if`, short-circuit expression, or `switch` statement.
  let sawEqEscape = false;
  for (const stmt of stmts) {
    if (ts.isIfStatement(stmt)) {
      const kind = getEscapeComparisonKind(stmt.expression);
      if (
        kind === "eq-escape" &&
        (!stmt.elseStatement || isEarlyReturnStatement(stmt.elseStatement))
      ) {
        sawEqEscape = true;
        continue;
      }
      if (isEarlyReturnStatement(stmt.thenStatement) && !stmt.elseStatement) {
        continue;
      }
    }
    if (ts.isExpressionStatement(stmt) && isShortCircuitEscapeExpr(stmt.expression)) {
      sawEqEscape = true;
      continue;
    }
    if (isEscapeOnlySwitch(stmt)) {
      sawEqEscape = true;
      continue;
    }
    return false;
  }

  return sawEqEscape;
}

/**
 * Returns true when a raw keydown/keyup handler only observes walk/movement
 * keys (WASD / Arrows / Shift) — e.g. observing aim direction alongside the
 * walk controller + mobile joystick in a module that also ships <TouchPad>.
 */
function isWalkObservationOnlyHandler(expr, sourceFile, eventName) {
  const fn = unwrapFunctionNode(expr, sourceFile);
  if (!fn || !fn.body) return false;

  let sawWalkArrayOrCheck = false;
  let sawOtherKey = false;
  let sawKeyDelete = false;
  let sawNonDeleteCall = false;

  function visit(node) {
    if (sawOtherKey) return;

    // Recognize `["w", "a", ...].includes(key)` where every literal is a walk key
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "includes" &&
      ts.isArrayLiteralExpression(node.expression.expression)
    ) {
      const elems = node.expression.expression.elements;
      if (elems.length > 0) {
        const allWalk = elems.every((el) => {
          const val = readStaticString(el);
          return val !== null && WALK_OBSERVATION_KEYS.has(val.toLowerCase());
        });
        if (allWalk) {
          sawWalkArrayOrCheck = true;
          return;
        }
        sawOtherKey = true;
        return;
      }
    }

    // Track pure `keys.delete(event.key.toLowerCase())` cleanup on keyup
    if (ts.isCallExpression(node)) {
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "delete"
      ) {
        sawKeyDelete = true;
      } else if (
        !(
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === "toLowerCase"
        )
      ) {
        sawNonDeleteCall = true;
      }
    }

    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (
        op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        op === ts.SyntaxKind.EqualsEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsToken
      ) {
        const leftIsKey = isKeyOrCodeAccess(node.left);
        const rightIsKey = isKeyOrCodeAccess(node.right);
        if (leftIsKey || rightIsKey) {
          const other = leftIsKey ? node.right : node.left;
          const val = readStaticString(other);
          if (val && WALK_OBSERVATION_KEYS.has(val.toLowerCase())) {
            sawWalkArrayOrCheck = true;
          } else {
            sawOtherKey = true;
          }
          return;
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(fn.body);
  if (sawOtherKey) return false;
  if (sawWalkArrayOrCheck) return true;
  return eventName === "keyup" && sawKeyDelete && !sawNonDeleteCall;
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

function isInsideFormElement(node) {
  let cur = node.parent;
  while (cur) {
    if (ts.isJsxElement(cur) && getJsxTagName(cur.openingElement.tagName) === "form") {
      return true;
    }
    cur = cur.parent;
  }
  return false;
}

function getJsxTagName(tagName) {
  if (ts.isIdentifier(tagName)) return tagName.text;
  if (ts.isPropertyAccessExpression(tagName)) return tagName.getText();
  return null;
}

function extractStaticActionKeyIds(keysExpr) {
  if (!ts.isObjectLiteralExpression(keysExpr)) return null;
  const ids = new Set();
  for (const prop of keysExpr.properties) {
    if (!ts.isPropertyAssignment(prop)) return null;
    const val = readStaticString(prop.initializer);
    if (!val) return null;
    ids.add(val);
  }
  return ids;
}

function isAlwaysTrueLiteral(node) {
  const unwrapped = unwrapExpression(node);
  return Boolean(unwrapped && unwrapped.kind === ts.SyntaxKind.TrueKeyword);
}

function isAlwaysTrueJsxBoolAttr(attr) {
  if (!attr) return false;
  if (!attr.initializer) return true;
  return isAlwaysTrueLiteral(getJsxAttrValue(attr));
}

function extractStaticTouchPadActionIds(actionsVal) {
  if (!ts.isArrayLiteralExpression(actionsVal)) return null;
  const ids = new Set();
  for (const el of actionsVal.elements) {
    if (!ts.isObjectLiteralExpression(el)) return null;
    const idExpr = getObjectProp(el, "id");
    const idStr = readStaticString(idExpr);
    if (!idStr) return null;
    const disabledExpr = getObjectProp(el, "disabled");
    if (isAlwaysTrueLiteral(disabledExpr)) continue;
    ids.add(idStr);
  }
  return ids;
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
      let bindingName = null;
      if (
        node.parent &&
        ts.isVariableDeclaration(node.parent) &&
        ts.isIdentifier(node.parent.name)
      ) {
        bindingName = node.parent.name.text;
      }

      let directionsMode = "four-way";
      let hasActionKeys = true;
      let actionIds = new Set(["primary"]);

      if (node.arguments.length > 0) {
        const arg0 = resolveExpression(node.arguments[0], sourceFile);
        if (arg0 && ts.isObjectLiteralExpression(arg0)) {
          const hasSpread = arg0.properties.some((prop) => ts.isSpreadAssignment(prop));
          const dirExpr = resolveExpression(getObjectProp(arg0, "directions"), sourceFile);
          if (dirExpr) {
            const dirStr = readStaticString(dirExpr);
            directionsMode = dirStr ?? "dynamic";
          } else if (hasSpread) {
            directionsMode = "dynamic";
          }
          const keysExpr = resolveExpression(getObjectProp(arg0, "actionKeys"), sourceFile);
          if (keysExpr) {
            if (ts.isObjectLiteralExpression(keysExpr)) {
              const staticIds = extractStaticActionKeyIds(keysExpr);
              if (staticIds !== null) {
                hasActionKeys = staticIds.size > 0;
                actionIds = staticIds;
              } else {
                hasActionKeys = keysExpr.properties.length > 0 ? true : "dynamic";
                actionIds = null;
              }
            } else {
              hasActionKeys = "dynamic";
              actionIds = null;
            }
          } else if (hasSpread) {
            hasActionKeys = "dynamic";
            actionIds = null;
          }
        } else {
          // Options passed via a non-local variable/expression: do not assume defaults.
          directionsMode = "dynamic";
          hasActionKeys = "dynamic";
          actionIds = null;
        }
      }

      useGameInputCalls.push({
        relFile,
        line: getLine(sourceFile, node),
        bindingName,
        directionsMode,
        hasActionKeys,
        actionIds,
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
          walkObservationOnly: isWalkObservationOnlyHandler(handlerArg, sourceFile, eventName),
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

    // 3. JSX elements: <TouchPad>, buttons/pointer props, and onKeyDown/Up/Press (+ Capture)
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tagName = getJsxTagName(node.tagName);
      const attrs = node.attributes;

      if (tagName === "TouchPad") {
        hasInteractiveButtonOrTouchControl = true;
        const hasJsxSpread = attrs.properties.some((prop) => ts.isJsxSpreadAttribute(prop));
        const inputVal = getJsxAttrValue(getJsxAttr(attrs, "input"));
        const inputName = inputVal && ts.isIdentifier(inputVal) ? inputVal.text : null;

        const directionsAlwaysDisabled =
          !hasJsxSpread && isAlwaysTrueJsxBoolAttr(getJsxAttr(attrs, "directionsDisabled"));
        const layoutVal = resolveExpression(getJsxAttrValue(getJsxAttr(attrs, "layout")), sourceFile);
        const layout = directionsAlwaysDisabled
          ? "none"
          : layoutVal
            ? (readStaticString(layoutVal) ?? "dynamic")
            : hasJsxSpread
              ? "dynamic"
              : "four-way";

        const actionsAttr = getJsxAttr(attrs, "actions");
        let hasActions = hasJsxSpread ? "dynamic" : false;
        let actionIds = hasJsxSpread ? null : new Set();
        if (actionsAttr) {
          const actionsVal = resolveExpression(getJsxAttrValue(actionsAttr), sourceFile);
          if (actionsVal && ts.isArrayLiteralExpression(actionsVal)) {
            const staticIds = extractStaticTouchPadActionIds(actionsVal);
            if (staticIds !== null) {
              hasActions = staticIds.size > 0;
              actionIds = staticIds;
            } else {
              hasActions = actionsVal.elements.length > 0 ? true : "dynamic";
              actionIds = null;
            }
          } else if (actionsVal) {
            hasActions = "dynamic";
            actionIds = null;
          }
        }
        touchPadElements.push({
          relFile,
          line: getLine(sourceFile, node),
          inputName,
          layout,
          hasActions,
          actionIds,
        });
      }

      if (tagName && BUTTON_TAGS.has(tagName)) {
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

      const typeAttr = getJsxAttr(attrs, "type");
      const typeVal = readStaticString(getJsxAttrValue(typeAttr));
      const isSubmitButton = Boolean(
        tagName &&
          BUTTON_TAGS.has(tagName) &&
          (typeVal === "submit" || (tagName === "button" && !typeAttr && isInsideFormElement(node))),
      );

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
          isNativeForm: NATIVE_FORM_TAGS.has(tagName),
          hasPointerProp: hasPointerProp || isSubmitButton,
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

function layoutCoversDirections(layout, directionsMode) {
  if (layout === "dynamic" || directionsMode === "dynamic" || directionsMode === "none") {
    return true;
  }
  if (directionsMode === "four-way") {
    return layout === "four-way";
  }
  if (directionsMode === "horizontal") {
    return layout === "horizontal" || layout === "four-way";
  }
  return true;
}

function checkGameInputTouchPadParity(allGameInputs, allTouchPads, errors) {
  for (const call of allGameInputs) {
    // Prefer TouchPads in the same file explicitly bound via `input={varName}`;
    // if none match in the same file, fall back to TouchPads in other files of the module
    // (e.g. a helper hook in a file that also renders an unrelated pad).
    const sameFilePads = allTouchPads.filter((tp) => tp.relFile === call.relFile);
    const otherFilePads = allTouchPads.filter((tp) => tp.relFile !== call.relFile);
    let matchedPads;
    if (call.bindingName && sameFilePads.some((tp) => tp.inputName !== null)) {
      const boundInSameFile = sameFilePads.filter((tp) => tp.inputName === call.bindingName);
      matchedPads = boundInSameFile.length > 0 ? boundInSameFile : otherFilePads;
    } else if (call.bindingName && sameFilePads.length === 0) {
      matchedPads = allTouchPads;
    } else {
      matchedPads = allTouchPads;
    }

    if (matchedPads.length === 0) {
      errors.push(
        `${call.relFile}:${call.line}: Mobile parity: calls useGameInput() without rendering <TouchPad> from @sdk. Pair every useGameInput() with <TouchPad> so touch guests have a mobile analog.`,
      );
      continue;
    }

    // Even when options are dynamic, a TouchPad with neither directions nor actions renders no controls
    if (
      (call.directionsMode !== "none" || call.hasActionKeys !== false) &&
      !matchedPads.some((tp) => tp.layout !== "none" || tp.hasActions !== false)
    ) {
      errors.push(
        `${call.relFile}:${call.line}: Mobile parity: <TouchPad> renders neither directions nor action buttons for useGameInput().`,
      );
      continue;
    }

    // Directional parity
    if (
      (call.directionsMode === "four-way" || call.directionsMode === "horizontal") &&
      !matchedPads.some((tp) => layoutCoversDirections(tp.layout, call.directionsMode))
    ) {
      const expected =
        call.directionsMode === "four-way" ? 'layout="four-way"' : 'layout="horizontal" or "four-way"';
      errors.push(
        `${call.relFile}:${call.line}: Mobile parity: useGameInput() enables ${call.directionsMode} directional keys, but <TouchPad> does not provide ${expected}.`,
      );
    }

    // Action key parity
    if (call.hasActionKeys === true) {
      const anyHasActions = matchedPads.some((tp) => tp.hasActions !== false);
      if (!anyHasActions) {
        errors.push(
          `${call.relFile}:${call.line}: Mobile parity: useGameInput() enables action keys, but <TouchPad> provides no actions. Pass actions={[...]} so touch guests can trigger every action.`,
        );
      } else if (call.actionIds && call.actionIds.size > 0) {
        const hasDynamicPad = matchedPads.some((tp) => tp.actionIds === null);
        if (!hasDynamicPad) {
          const coveredIds = new Set();
          for (const tp of matchedPads) {
            for (const id of tp.actionIds) coveredIds.add(id);
          }
          const missing = [...call.actionIds].filter((id) => !coveredIds.has(id));
          if (missing.length > 0) {
            errors.push(
              `${call.relFile}:${call.line}: Mobile parity: useGameInput() binds action(s) [${missing.join(", ")}] missing from <TouchPad actions={[...]}>.`,
            );
          }
        }
      }
    }
  }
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
  checkGameInputTouchPadParity(allGameInputs, allTouchPads, errors);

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
      if (moduleHasTouchPad && listener.walkObservationOnly) continue;

      errors.push(
        `${listener.relFile}:${listener.line}: Mobile parity: raw ${listener.target}.addEventListener("${listener.eventName}", ...) has no touch/mobile analog. Use useGameInput() + <TouchPad> from @sdk (or limit raw listeners to Escape dismissal or paired pointer/touch gesture unlock).`,
      );
    }
  }

  // Rule 3: Non-form JSX elements with keyboard handlers need a touch/pointer analog
  for (const sig of fileSignals) {
    for (const handler of sig.jsxKeyHandlers) {
      if (handler.isNativeForm) continue;
      if (handler.escapeOnly) continue;
      if (handler.hasPointerProp) continue;

      errors.push(
        `${handler.relFile}:${handler.line}: Mobile parity: <${handler.tagName}> attaches a keyboard handler without a touch/pointer analog (add onClick/onPointerDown/onTouchStart on this element, or replace the raw keyboard handler with useGameInput() + <TouchPad> from @sdk).`,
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

    // useGameInput <-> <TouchPad> capability parity
    checkGameInputTouchPadParity(sig.useGameInputCalls, sig.touchPadElements, errors);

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
      if (handler.isNativeForm) continue;
      if (handler.escapeOnly) continue;
      if (handler.hasPointerProp) continue;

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
