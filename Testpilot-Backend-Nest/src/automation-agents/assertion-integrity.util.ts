import * as ts from "typescript";

export type IntegrityClassification = "SAFE" | "REVIEW_REQUIRED" | "BLOCKED";

export type LocatorStrategy =
  | "getByText"
  | "getByRole"
  | "getByLabel"
  | "getByPlaceholder"
  | "getByTestId"
  | "getByAltText"
  | "getByTitle"
  | "locator"
  | "page"
  | "other";

export interface SemanticLocatorTarget {
  kind: "text" | "role" | "label" | "placeholder" | "testId" | "altText" | "title" | "css" | "page" | "unknown";
  text?: string;
  role?: string;
  accessibleName?: string;
  label?: string;
  testId?: string;
  selector?: string;
}

export interface AssertionFingerprint {
  index: number;
  api: "expect" | "expect.soft" | "expect.poll";
  subject: string;
  negated: boolean;
  matcher: string;
  expectedArgs: string[];
  locatorChain: string[];
  locatorStrategy: LocatorStrategy;
  semanticTarget: SemanticLocatorTarget | null;
  conditionalDepth: number;
  controlFlowTags: string[];
  signature: string;
}

export interface AssertionIntegrityReport {
  classification: IntegrityClassification;
  reasons: string[];
  status: "preserved" | "modified" | "uncertain";
  assertionsModified: boolean;
  summary: string;
  originalCount: number;
  healedCount: number;
  removedAssertions: string[];
  modifiedAssertions: string[];
  addedConditionalAssertions: string[];
  affectedAssertions: string[];
  baselineFingerprints: AssertionFingerprint[];
  healedFingerprints: AssertionFingerprint[];
}

const STRONG_MATCHERS = new Set([
  "toHaveText",
  "toContainText",
  "toHaveValue",
  "toHaveURL",
  "toHaveTitle",
  "toHaveAttribute",
  "toHaveCount",
  "toEqual",
  "toStrictEqual",
  "toBe",
  "toMatch",
  "toMatchObject",
  "toHaveProperty",
  "toContainEqual",
  "toHaveLength",
  "toMatchAriaSnapshot",
  "toHaveScreenshot"
]);

const WEAK_MATCHERS = new Set([
  "toBeVisible",
  "toBeAttached",
  "toBeTruthy",
  "toBeDefined",
  "toBeEnabled",
  "toBeOK"
]);

const MATCHER_STRENGTH: Record<string, number> = {
  toHaveText: 5,
  toEqual: 5,
  toStrictEqual: 5,
  toBe: 5,
  toHaveValue: 5,
  toHaveURL: 5,
  toHaveTitle: 5,
  toHaveAttribute: 4,
  toHaveCount: 4,
  toContainText: 4,
  toMatch: 4,
  toMatchObject: 4,
  toHaveProperty: 4,
  toContainEqual: 4,
  toHaveLength: 4,
  toMatchAriaSnapshot: 4,
  toHaveScreenshot: 4,
  toContain: 3,
  toBeVisible: 3,
  toBeEnabled: 2,
  toBeOK: 2,
  toBeGreaterThanOrEqual: 2,
  toBeLessThan: 2,
  toBeAttached: 1,
  toBeTruthy: 1,
  toBeDefined: 1
};

function normalizeExpr(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function unquoteStringLiteral(node: ts.Expression | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return undefined;
}

function extractObjectStringProp(node: ts.Expression | undefined, propName: string): string | undefined {
  if (!node || !ts.isObjectLiteralExpression(node)) return undefined;
  for (const prop of node.properties) {
    if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === propName) {
      return unquoteStringLiteral(prop.initializer);
    }
  }
  return undefined;
}

function parseSource(code: string): { sourceFile: ts.SourceFile; hasErrors: boolean } {
  const sourceFile = ts.createSourceFile("spec.ts", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const parseDiagnostics = (sourceFile as ts.SourceFile & { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics;
  return {
    sourceFile,
    hasErrors: Array.isArray(parseDiagnostics) && parseDiagnostics.length > 0
  };
}

function extractLocatorChainAndTarget(
  subjectExpr: ts.Expression | undefined
): {
  locatorChain: string[];
  locatorStrategy: LocatorStrategy;
  semanticTarget: SemanticLocatorTarget | null;
} {
  if (!subjectExpr) {
    return { locatorChain: [], locatorStrategy: "other", semanticTarget: null };
  }

  const chain: string[] = [];
  let primaryCall: ts.CallExpression | null = null;
  let cur: ts.Expression | undefined = subjectExpr;

  while (cur) {
    if (ts.isCallExpression(cur)) {
      if (ts.isPropertyAccessExpression(cur.expression)) {
        const methodName = cur.expression.name.text;
        chain.unshift(methodName);
        if (!primaryCall && (methodName.startsWith("getBy") || methodName === "locator")) {
          primaryCall = cur;
        }
        cur = cur.expression.expression;
        continue;
      }
      if (ts.isIdentifier(cur.expression)) {
        chain.unshift(cur.expression.text);
      }
      break;
    } else if (ts.isPropertyAccessExpression(cur)) {
      chain.unshift(cur.name.text);
      cur = cur.expression;
      continue;
    } else if (ts.isIdentifier(cur)) {
      chain.unshift(cur.text);
      break;
    } else {
      break;
    }
  }

  if (!primaryCall) {
    const isPage = chain[0] === "page" && chain.length === 1;
    return {
      locatorChain: chain,
      locatorStrategy: isPage ? "page" : "other",
      semanticTarget: isPage ? { kind: "page" } : null
    };
  }

  const method = ts.isPropertyAccessExpression(primaryCall.expression)
    ? primaryCall.expression.name.text
    : "other";
  const arg0 = primaryCall.arguments[0];
  const arg1 = primaryCall.arguments[1];

  switch (method) {
    case "getByText":
      return {
        locatorChain: chain,
        locatorStrategy: "getByText",
        semanticTarget: { kind: "text", text: unquoteStringLiteral(arg0) ?? normalizeExpr(arg0?.getText() || "") }
      };
    case "getByRole":
      return {
        locatorChain: chain,
        locatorStrategy: "getByRole",
        semanticTarget: {
          kind: "role",
          role: unquoteStringLiteral(arg0) ?? normalizeExpr(arg0?.getText() || ""),
          accessibleName: extractObjectStringProp(arg1, "name")
        }
      };
    case "getByLabel":
      return {
        locatorChain: chain,
        locatorStrategy: "getByLabel",
        semanticTarget: { kind: "label", label: unquoteStringLiteral(arg0) ?? normalizeExpr(arg0?.getText() || "") }
      };
    case "getByPlaceholder":
      return {
        locatorChain: chain,
        locatorStrategy: "getByPlaceholder",
        semanticTarget: { kind: "placeholder", text: unquoteStringLiteral(arg0) ?? normalizeExpr(arg0?.getText() || "") }
      };
    case "getByTestId":
      return {
        locatorChain: chain,
        locatorStrategy: "getByTestId",
        semanticTarget: { kind: "testId", testId: unquoteStringLiteral(arg0) ?? normalizeExpr(arg0?.getText() || "") }
      };
    case "getByAltText":
      return {
        locatorChain: chain,
        locatorStrategy: "getByAltText",
        semanticTarget: { kind: "altText", text: unquoteStringLiteral(arg0) ?? normalizeExpr(arg0?.getText() || "") }
      };
    case "getByTitle":
      return {
        locatorChain: chain,
        locatorStrategy: "getByTitle",
        semanticTarget: { kind: "title", text: unquoteStringLiteral(arg0) ?? normalizeExpr(arg0?.getText() || "") }
      };
    case "locator":
      return {
        locatorChain: chain,
        locatorStrategy: "locator",
        semanticTarget: { kind: "css", selector: unquoteStringLiteral(arg0) ?? normalizeExpr(arg0?.getText() || "") }
      };
    default:
      return { locatorChain: chain, locatorStrategy: "other", semanticTarget: { kind: "unknown" } };
  }
}

function unwrapExpectCall(
  node: ts.Expression
): { api: "expect" | "expect.soft" | "expect.poll"; subject: string; subjectExpr?: ts.Expression } | null {
  if (!ts.isCallExpression(node)) return null;
  const expr = node.expression;
  let api: "expect" | "expect.soft" | "expect.poll" | null = null;
  if (ts.isIdentifier(expr) && expr.text === "expect") {
    api = "expect";
  } else if (
    ts.isPropertyAccessExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === "expect" &&
    (expr.name.text === "soft" || expr.name.text === "poll")
  ) {
    api = expr.name.text === "soft" ? "expect.soft" : "expect.poll";
  }
  if (!api) return null;
  const subjectExpr = node.arguments[0];
  const subject = subjectExpr ? normalizeExpr(subjectExpr.getText()) : "";
  return { api, subject, subjectExpr };
}

interface AstScanResult {
  fingerprints: AssertionFingerprint[];
  skipFixmeCount: number;
  earlyReturnCount: number;
  tryCatchAssertionCount: number;
  dynamicMatcherCount: number;
}

function scanScriptAst(sourceFile: ts.SourceFile): AstScanResult {
  const fingerprints: AssertionFingerprint[] = [];
  let skipFixmeCount = 0;
  let earlyReturnCount = 0;
  let tryCatchAssertionCount = 0;
  let dynamicMatcherCount = 0;

  function visit(node: ts.Node, conditionalDepth: number, controlFlowTags: string[], insideTryWithCatch: boolean): void {
    let nextDepth = conditionalDepth;
    let nextTags = controlFlowTags;
    let nextInTry = insideTryWithCatch;

    if (ts.isIfStatement(node)) {
      nextDepth += 1;
      nextTags = [...nextTags, "if"];
    } else if (ts.isConditionalExpression(node)) {
      nextDepth += 1;
      nextTags = [...nextTags, "ternary"];
    } else if (ts.isSwitchStatement(node)) {
      nextDepth += 1;
      nextTags = [...nextTags, "switch"];
    } else if (ts.isCatchClause(node)) {
      nextDepth += 1;
      nextTags = [...nextTags, "catch"];
    } else if (ts.isTryStatement(node) && node.catchClause) {
      nextInTry = true;
      nextTags = [...nextTags, "try"];
    }

    // Detect test.skip() / test.fixme() / test.fail()
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const obj = node.expression.expression;
      const prop = node.expression.name.text;
      if (ts.isIdentifier(obj) && obj.text === "test" && (prop === "skip" || prop === "fixme" || prop === "fail")) {
        skipFixmeCount += 1;
      }
    }

    // Detect early return inside a block that also has following statements (or inside test body)
    if (ts.isReturnStatement(node)) {
      earlyReturnCount += 1;
    }

    // Detect dynamic bracket matcher on expect(...) e.g. expect(el)[matcher]()
    if (ts.isCallExpression(node) && ts.isElementAccessExpression(node.expression)) {
      let receiver: ts.Expression = node.expression.expression;
      if (ts.isPropertyAccessExpression(receiver) && receiver.name.text === "not") {
        receiver = receiver.expression;
      }
      if (unwrapExpectCall(receiver)) {
        dynamicMatcherCount += 1;
      }
    }

    // Detect expect(...).[not.]matcher(...)
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const matcher = node.expression.name.text;
      let receiver: ts.Expression = node.expression.expression;
      let negated = false;

      if (ts.isPropertyAccessExpression(receiver) && receiver.name.text === "not") {
        negated = true;
        receiver = receiver.expression;
      }

      const expectCall = unwrapExpectCall(receiver);
      if (expectCall) {
        if (insideTryWithCatch) {
          tryCatchAssertionCount += 1;
        }
        const expectedArgs = node.arguments.map((a) => normalizeExpr(a.getText()));
        const { locatorChain, locatorStrategy, semanticTarget } = extractLocatorChainAndTarget(expectCall.subjectExpr);
        const signature = `${expectCall.subject}|${negated ? "not." : ""}${matcher}(${expectedArgs.join(",")})`;
        fingerprints.push({
          index: fingerprints.length,
          api: expectCall.api,
          subject: expectCall.subject,
          negated,
          matcher,
          expectedArgs,
          locatorChain,
          locatorStrategy,
          semanticTarget,
          conditionalDepth,
          controlFlowTags: nextTags,
          signature
        });
      }
    }

    ts.forEachChild(node, (child) => visit(child, nextDepth, nextTags, nextInTry));
  }

  visit(sourceFile, 0, [], false);
  return {
    fingerprints,
    skipFixmeCount,
    earlyReturnCount,
    tryCatchAssertionCount,
    dynamicMatcherCount
  };
}

function isBusinessTextTarget(target: SemanticLocatorTarget | null): boolean {
  if (!target) return false;
  return (
    target.kind === "text" ||
    target.kind === "role" ||
    target.kind === "label" ||
    target.kind === "placeholder" ||
    target.kind === "altText" ||
    target.kind === "title"
  );
}

function areSemanticTargetsEqual(a: SemanticLocatorTarget | null, b: SemanticLocatorTarget | null): boolean {
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function isBusinessTargetSubstituted(a: SemanticLocatorTarget | null, b: SemanticLocatorTarget | null): boolean {
  if (!a || !b) return false;
  if (isBusinessTextTarget(a) && isBusinessTextTarget(b)) {
    return !areSemanticTargetsEqual(a, b);
  }
  return false;
}

function isMatcherWeakened(origMatcher: string, healedMatcher: string): boolean {
  if (STRONG_MATCHERS.has(origMatcher) && WEAK_MATCHERS.has(healedMatcher)) return true;
  const origStrength = MATCHER_STRENGTH[origMatcher];
  const healedStrength = MATCHER_STRENGTH[healedMatcher];
  if (origStrength !== undefined && healedStrength !== undefined && healedStrength < origStrength) {
    return true;
  }
  return false;
}

/**
 * Compares the original Playwright script against a Healer-patched script using
 * TypeScript AST semantic fingerprinting to classify changes as SAFE, REVIEW_REQUIRED, or BLOCKED.
 */
export function analyzeAssertionIntegrity(
  originalScript: string,
  healedScript: string
): AssertionIntegrityReport {
  const origParsed = parseSource(originalScript);
  const healedParsed = parseSource(healedScript);

  if (origParsed.hasErrors || healedParsed.hasErrors) {
    const reason = "AST parse error encountered while comparing assertions; manual review required.";
    return {
      classification: "REVIEW_REQUIRED",
      reasons: [reason],
      status: "uncertain",
      assertionsModified: true,
      summary: reason,
      originalCount: 0,
      healedCount: 0,
      removedAssertions: [],
      modifiedAssertions: [],
      addedConditionalAssertions: [],
      affectedAssertions: [],
      baselineFingerprints: [],
      healedFingerprints: []
    };
  }

  const origScan = scanScriptAst(origParsed.sourceFile);
  const healedScan = scanScriptAst(healedParsed.sourceFile);
  const orig = origScan.fingerprints;
  const healed = healedScan.fingerprints;

  const reasons: string[] = [];
  let hasBlocked = false;
  let hasReviewRequired = false;

  if (healedScan.skipFixmeCount > origScan.skipFixmeCount) {
    hasBlocked = true;
    reasons.push("Blocked: test.skip(), test.fixme(), or test.fail() introduced in healed script.");
  }
  if (healedScan.earlyReturnCount > origScan.earlyReturnCount && orig.length > 0) {
    hasBlocked = true;
    reasons.push("Blocked: new early return statement introduced that may bypass assertions.");
  }
  if (healedScan.tryCatchAssertionCount > origScan.tryCatchAssertionCount) {
    hasBlocked = true;
    reasons.push("Blocked: assertion wrapped in try/catch suppression block.");
  }
  if (healedScan.dynamicMatcherCount > origScan.dynamicMatcherCount) {
    hasReviewRequired = true;
    reasons.push("Review required: dynamic bracket-access matcher on expect() cannot be statically verified.");
  }

  if (orig.length === 0) {
    const reason =
      healed.length === 0
        ? "Original and healed scripts contain no detectable expect() assertions; manual review required."
        : `Original script had 0 assertions; healed script has ${healed.length}.`;
    if (healed.length === 0) hasReviewRequired = true;
    const classification: IntegrityClassification = hasBlocked ? "BLOCKED" : hasReviewRequired ? "REVIEW_REQUIRED" : "SAFE";
    return {
      classification,
      reasons: reasons.length ? reasons : [reason],
      status: healed.length === 0 ? "uncertain" : "preserved",
      assertionsModified: healed.length === 0 || hasBlocked || hasReviewRequired,
      summary: reasons.length ? reasons.join("; ") : reason,
      originalCount: 0,
      healedCount: healed.length,
      removedAssertions: [],
      modifiedAssertions: [],
      addedConditionalAssertions: [],
      affectedAssertions: [],
      baselineFingerprints: orig,
      healedFingerprints: healed
    };
  }

  const remainingHealed = [...healed];
  const removedAssertions: string[] = [];
  const modifiedAssertions: string[] = [];
  const addedConditionalAssertions: string[] = [];
  const affectedAssertions: string[] = [];

  for (const o of orig) {
    // 1. Exact signature match
    const exactIdx = remainingHealed.findIndex((h) => h.signature === o.signature);
    if (exactIdx >= 0) {
      const match = remainingHealed.splice(exactIdx, 1)[0];
      if (match.conditionalDepth > o.conditionalDepth) {
        hasBlocked = true;
        const msg = `${o.signature} (wrapped in conditional/suppression: depth ${o.conditionalDepth} -> ${match.conditionalDepth})`;
        addedConditionalAssertions.push(msg);
        affectedAssertions.push(o.signature);
        reasons.push(`Blocked: assertion wrapped in conditional logic (${o.signature}).`);
      } else if (match.conditionalDepth < o.conditionalDepth) {
        hasReviewRequired = true;
        affectedAssertions.push(o.signature);
        reasons.push(`Review required: conditional guard removed around assertion (${o.signature}).`);
      }
      continue;
    }

    // 2. Same matcher, negation, and expectedArgs — inspect target equivalence
    const candidateIdx = remainingHealed.findIndex(
      (h) =>
        h.negated === o.negated &&
        h.matcher === o.matcher &&
        JSON.stringify(h.expectedArgs) === JSON.stringify(o.expectedArgs)
    );
    if (candidateIdx >= 0) {
      const match = remainingHealed.splice(candidateIdx, 1)[0];
      affectedAssertions.push(`${o.signature} -> ${match.signature}`);

      if (isBusinessTargetSubstituted(o.semanticTarget, match.semanticTarget)) {
        hasBlocked = true;
        modifiedAssertions.push(`${o.signature} -> ${match.signature} [TARGET_SUBSTITUTED]`);
        reasons.push(
          `Blocked: business assertion target changed (${JSON.stringify(o.semanticTarget)} -> ${JSON.stringify(match.semanticTarget)}).`
        );
      } else {
        // Technical locator or strategy changed without semantic proof (e.g. getByText('Approved') -> locator('.status') or testId change)
        hasReviewRequired = true;
        reasons.push(
          `Review required: assertion locator changed (${o.subject} -> ${match.subject}); AST cannot prove DOM equivalence.`
        );
      }

      if (match.conditionalDepth > o.conditionalDepth) {
        hasBlocked = true;
        addedConditionalAssertions.push(`${match.signature} (depth ${o.conditionalDepth} -> ${match.conditionalDepth})`);
        reasons.push(`Blocked: assertion wrapped in conditional logic (${match.signature}).`);
      }
      continue;
    }

    // 3. Same subject, but matcher / expectedArgs / negation changed
    const sameSubjectIdx = remainingHealed.findIndex((h) => h.subject === o.subject);
    if (sameSubjectIdx >= 0) {
      const match = remainingHealed.splice(sameSubjectIdx, 1)[0];
      hasBlocked = true;
      const weakened = isMatcherWeakened(o.matcher, match.matcher);
      const negChanged = o.negated !== match.negated;
      const tag = weakened ? " [WEAKENED]" : negChanged ? " [NEGATION_CHANGED]" : " [ORACLE_MODIFIED]";
      modifiedAssertions.push(`${o.signature} -> ${match.signature}${tag}`);
      affectedAssertions.push(`${o.signature} -> ${match.signature}`);
      reasons.push(`Blocked: assertion semantics changed (${o.signature} -> ${match.signature}).`);
      continue;
    }

    // 4. Assertion removed or replaced incompatibly
    hasBlocked = true;
    removedAssertions.push(o.signature);
    affectedAssertions.push(o.signature);
    reasons.push(`Blocked: assertion removed (${o.signature}).`);
  }

  const classification: IntegrityClassification = hasBlocked
    ? "BLOCKED"
    : hasReviewRequired
      ? "REVIEW_REQUIRED"
      : "SAFE";

  const assertionsModified =
    removedAssertions.length > 0 ||
    modifiedAssertions.length > 0 ||
    addedConditionalAssertions.length > 0 ||
    hasBlocked;

  const summary =
    reasons.length > 0
      ? reasons.join(" ")
      : `All ${orig.length} assertion(s) preserved with unchanged semantic targets.`;

  return {
    classification,
    reasons,
    status: hasBlocked ? "modified" : hasReviewRequired ? "uncertain" : "preserved",
    assertionsModified,
    summary,
    originalCount: orig.length,
    healedCount: healed.length,
    removedAssertions,
    modifiedAssertions,
    addedConditionalAssertions,
    affectedAssertions,
    baselineFingerprints: orig,
    healedFingerprints: healed
  };
}
