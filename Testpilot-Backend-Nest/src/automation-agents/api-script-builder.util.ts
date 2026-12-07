import type { AutomationScriptKind } from "./automation-agents.types";

export const ALLOWED_API_METHODS = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);

const SENSITIVE_HEADER_RE = /authorization|cookie|token|secret|api[-_]?key|password/i;
const HTTP_METHOD_PREFIX_RE = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/\S*|https?:\/\/\S+)/i;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_BODY_CHARS = 100_000;

export type ApiAssertion =
  | { type: "status"; equals: number }
  | {
      type: "jsonPath";
      path: string;
      op: "equals" | "contains" | "regex" | "exists" | "type";
      value?: unknown;
    };

export interface ApiEndpointSpec {
  id: string;
  name: string;
  method: string;
  path: string;
  headers: Record<string, string>;
  body?: string;
  assertions: ApiAssertion[];
  scenarioType?: string | null;
}

export interface ParsedApiSpecResult {
  spec: ApiEndpointSpec;
  isComplete: boolean;
  missingFields: string[];
}

export function resolveAutomationScriptKind(
  tc: {
    type?: unknown;
    testLayer?: unknown;
    test_layer?: unknown;
    component?: unknown;
    title?: unknown;
    steps?: unknown;
  },
  requestedKind?: "auto" | "ui" | "api" | null
): AutomationScriptKind {
  if (requestedKind === "api" || requestedKind === "ui") {
    return requestedKind;
  }

  const tcLayer = String(tc.testLayer ?? tc.test_layer ?? "").trim().toUpperCase();
  if (tcLayer === "API") {
    return "api";
  }
  if (tcLayer === "UI" || tcLayer === "E2E" || tcLayer === "MOBILE") {
    return "ui";
  }

  const tcType = String(tc.type ?? "").trim().toUpperCase();
  if (tcType === "API") {
    return "api";
  }
  if (tcType === "UI") {
    return "ui";
  }

  // Smart auto-detection for neutral types (e.g. Smoke, Regression, Integration)
  const component = String(tc.component ?? "").trim();
  const title = String(tc.title ?? "").trim();
  const stepsText = formatStepsToText(tc.steps);
  const firstStepLine = stepsText.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? "";

  if (
    HTTP_METHOD_PREFIX_RE.test(component) ||
    HTTP_METHOD_PREFIX_RE.test(title) ||
    HTTP_METHOD_PREFIX_RE.test(firstStepLine.replace(/^\d+[.)]\s*/, ""))
  ) {
    return "api";
  }

  return "ui";
}

function formatStepsToText(steps: unknown): string {
  if (!steps) return "";
  if (typeof steps === "string") return steps;
  if (Array.isArray(steps)) {
    return steps
      .map((s) => {
        if (typeof s === "string") return s;
        if (s && typeof s === "object") {
          const obj = s as Record<string, unknown>;
          return [obj.action, obj.expectedResult].filter(Boolean).join(" -> ");
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return JSON.stringify(steps);
}

function extractMethodAndPath(candidates: string[]): {
  method: string | null;
  path: string | null;
} {
  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // Match "POST /api/users" or "GET https://api.example.com/v1/items?page=1"
    const methodAndPath = trimmed.match(
      /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(https?:\/\/[^\s"'`]+|\/[^\s"'`]*)/i
    );
    if (methodAndPath) {
      return {
        method: methodAndPath[1].toUpperCase(),
        path: methodAndPath[2],
      };
    }

    // Match bare path like "/api/v1/users"
    if (trimmed.startsWith("/") && !/\s/.test(trimmed)) {
      return { method: null, path: trimmed };
    }
    if (/^https?:\/\/[^\s]+$/i.test(trimmed)) {
      return { method: null, path: trimmed };
    }
  }

  // Fallback: look for bare HTTP method keyword anywhere
  for (const raw of candidates) {
    const m = raw.match(/\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/);
    if (m) {
      return { method: m[1].toUpperCase(), path: null };
    }
  }

  return { method: null, path: null };
}

function parseTestDataPayload(rawTestData: unknown): {
  method?: string;
  headers: Record<string, string>;
  body?: string;
  assertions: ApiAssertion[];
} {
  const headers: Record<string, string> = {};
  let method: string | undefined;
  let body: string | undefined;
  let assertions: ApiAssertion[] = [];

  if (rawTestData === null || rawTestData === undefined) {
    return { headers, assertions };
  }

  let value: unknown = rawTestData;
  if (typeof rawTestData === "string") {
    const trimmed = rawTestData.trim();
    if (!trimmed) return { headers, assertions };
    try {
      value = JSON.parse(trimmed);
    } catch {
      // Non-JSON text test_data: cannot deterministically parse as structured JSON body
      return { headers, assertions };
    }
  }

  if (value && typeof value === "object" && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    const isEnvelope =
      (typeof obj.method === "string" &&
        ("headers" in obj || "assertions" in obj || "body" in obj)) ||
      (Array.isArray(obj.assertions) &&
        ("method" in obj || "headers" in obj || "body" in obj));

    if (isEnvelope) {
      if (typeof obj.method === "string" && ALLOWED_API_METHODS.has(obj.method.toUpperCase())) {
        method = obj.method.toUpperCase();
      }
      if (obj.headers && typeof obj.headers === "object" && !Array.isArray(obj.headers)) {
        for (const [k, v] of Object.entries(obj.headers as Record<string, unknown>)) {
          if (k.trim() && v !== null && v !== undefined && !/[\r\n]/.test(k) && !/[\r\n]/.test(String(v))) {
            headers[k.trim()] = String(v).slice(0, 8000);
          }
        }
      }
      if (obj.body !== undefined && obj.body !== null && obj.body !== "") {
        body = typeof obj.body === "string" ? obj.body : JSON.stringify(obj.body);
      }
      if (Array.isArray(obj.assertions)) {
        assertions = obj.assertions.filter(
          (a): a is ApiAssertion => Boolean(a && typeof a === "object" && "type" in a)
        );
      }
    } else {
      body = JSON.stringify(value);
    }
  } else if (value !== undefined) {
    body = JSON.stringify(value);
  }

  if (body && body.length > MAX_BODY_CHARS) {
    body = body.slice(0, MAX_BODY_CHARS);
  }

  return { method, headers, body, assertions };
}

export function parseExpectedResultAssertions(raw: string): ApiAssertion[] {
  const value = raw.trim();
  if (!value) return [];
  const assertions: ApiAssertion[] = [];

  const statusMatch =
    value.match(
      /\b(?:http|status(?:\s*code)?|response\s*status|expected\s*status)\s*[:=]?\s*([1-5]\d{2})\b/i
    ) || value.match(/^([1-5]\d{2})\b/);
  if (statusMatch) {
    assertions.push({ type: "status", equals: Number(statusMatch[1]) });
  }

  // Try parsing raw JSON or embedded JSON block
  let jsonCandidate = value;
  const jsonBlockMatch = value.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
  if (jsonBlockMatch) {
    jsonCandidate = jsonBlockMatch[1];
  }

  let parsedJsonOk = false;
  try {
    const parsed: unknown = JSON.parse(jsonCandidate);
    if (parsed !== null && typeof parsed === "object") {
      parsedJsonOk = true;
      const flatten = (node: unknown, path: string) => {
        if (node !== null && typeof node === "object" && !Array.isArray(node)) {
          const entries = Object.entries(node as Record<string, unknown>);
          if (!entries.length && path) {
            assertions.push({ type: "jsonPath", path, op: "type", value: "object" });
          }
          for (const [key, child] of entries) {
            flatten(child, path ? `${path}.${key}` : key);
          }
          return;
        }
        if (Array.isArray(node)) {
          if (!node.length && path) {
            assertions.push({ type: "jsonPath", path, op: "type", value: "array" });
          }
          node.forEach((child, index) => flatten(child, `${path}[${index}]`));
          return;
        }
        if (path) {
          if (node === null) {
            assertions.push({ type: "jsonPath", path, op: "type", value: "null" });
          } else {
            assertions.push({ type: "jsonPath", path, op: "equals", value: String(node) });
          }
        }
      };
      flatten(parsed, "$");
    }
  } catch {
    // Fallback to key: value / key = value extraction below
  }

  if (!parsedJsonOk) {
    const pairs = [...value.matchAll(/["']?([A-Za-z_][A-Za-z0-9_.]*)["']?\s*[:=]\s*["']([^"']*)["']/g)];
    for (const match of pairs) {
      if (/^(?:http|status|code)$/i.test(match[1])) continue;
      assertions.push({ type: "jsonPath", path: match[1], op: "equals", value: match[2] });
    }
    if (!pairs.length) {
      const numericPairs = [
        ...value.matchAll(/["']?([A-Za-z_][A-Za-z0-9_.]*)["']?\s*[:=]\s*(-?\d+(?:\.\d+)?|true|false|null)\b/gi),
      ];
      for (const match of numericPairs) {
        if (/^(?:http|status|code)$/i.test(match[1])) continue;
        if (match[2].toLowerCase() === "null") {
          assertions.push({ type: "jsonPath", path: match[1], op: "type", value: "null" });
        } else {
          assertions.push({ type: "jsonPath", path: match[1], op: "equals", value: match[2] });
        }
      }
    }
  }

  return assertions;
}

export function parseApiSpecFromTestCase(
  tc: Record<string, unknown>,
  targetUrl: string
): ParsedApiSpecResult {
  const id = String(tc.external_id || tc.id || "API-1").slice(0, 120);
  const title = String(tc.title || "API Test").slice(0, 300);
  const component = String(tc.component ?? "").trim();
  const stepsText = formatStepsToText(tc.steps);
  const expectedText = String(tc.postconditions ?? "").trim();
  const scenarioType = tc.scenario_type ? String(tc.scenario_type) : null;

  const { method: detectedMethod, path: detectedPath } = extractMethodAndPath([
    component,
    title,
    ...stepsText.split(/\r?\n/),
  ]);

  const parsedData = parseTestDataPayload(tc.test_data);
  const method = parsedData.method || detectedMethod || (parsedData.body ? "POST" : "GET");

  let normalizedPath = "/";
  let hasExplicitPath = false;
  if (detectedPath) {
    hasExplicitPath = true;
    if (/^https?:\/\//i.test(detectedPath)) {
      try {
        const u = new URL(detectedPath);
        normalizedPath = `${u.pathname}${u.search}`;
      } catch {
        normalizedPath = detectedPath;
      }
    } else {
      normalizedPath = detectedPath.startsWith("/") ? detectedPath : `/${detectedPath}`;
    }
  } else {
    try {
      const u = new URL(targetUrl);
      if (u.pathname && u.pathname !== "/") {
        normalizedPath = `${u.pathname}${u.search}`;
        hasExplicitPath = true;
      }
    } catch {
      // keep "/"
    }
  }

  const body = ["GET", "HEAD"].includes(method) ? undefined : parsedData.body;
  const expectedAssertions = parseExpectedResultAssertions(expectedText);
  const hasStatusInData = parsedData.assertions.some((a) => a.type === "status");
  const assertions: ApiAssertion[] = [
    ...parsedData.assertions,
    ...expectedAssertions.filter((a) => !(a.type === "status" && hasStatusInData)),
  ];

  const missingFields: string[] = [];
  if (!hasExplicitPath) missingFields.push("endpoint path");
  if (assertions.length === 0) missingFields.push("status or JSON assertions");

  return {
    spec: {
      id,
      name: title,
      method,
      path: normalizedPath,
      headers: parsedData.headers,
      ...(body !== undefined ? { body } : {}),
      assertions,
      scenarioType,
    },
    isComplete: missingFields.length === 0,
    missingFields,
  };
}

function maskedHeaders(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k, SENSITIVE_HEADER_RE.test(k) ? "[REDACTED]" : v])
  );
}

const GET_JSON_PATH_HELPER = `function getJsonPath(payload: unknown, pathValue: string): { found: boolean; value?: unknown } {
  const path = pathValue.trim().replace(/^\\$\\.?/, "");
  if (!path) return { found: true, value: payload };
  const parts = path.replace(/\\[(\\d+)\\]/g, ".$1").split(".").filter(Boolean);
  let current: unknown = payload;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== "object") return { found: false };
    if (!(part in (current as Record<string, unknown>))) return { found: false };
    current = (current as Record<string, unknown>)[part];
  }
  return { found: true, value: current };
}`;

/**
 * Generates a deterministic `@playwright/test` API spec using `APIRequestContext` (`{ request }`),
 * `getJsonPath` assertions, and `api-exchange` attachment (modeled on ai-agentic-testing).
 */
export function generatePlaywrightApiScript(
  baseUrl: string,
  spec: ApiEndpointSpec
): string {
  const base = new URL(baseUrl);
  const endpointUrl = new URL(spec.path.startsWith("/") || /^https?:\/\//i.test(spec.path) ? spec.path : `/${spec.path}`, base.origin).toString();
  const headers: Record<string, string> = { ...spec.headers };
  if (
    spec.body !== undefined &&
    !["GET", "HEAD"].includes(spec.method.toUpperCase()) &&
    !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")
  ) {
    headers["Content-Type"] = "application/json";
  }

  const assertionLines: string[] = [];
  for (const assertion of spec.assertions) {
    if (assertion.type === "status") {
      assertionLines.push(
        `expect(response.status(), "HTTP status assertion").toBe(${JSON.stringify(Number(assertion.equals))});`
      );
      continue;
    }
    if (assertion.type === "jsonPath") {
      const p = String(assertion.path ?? "");
      const op = assertion.op || "equals";
      const expected = JSON.stringify(assertion.value ?? null);
      if (op === "equals") {
        assertionLines.push(`{
      const actual = getJsonPath(payload, ${JSON.stringify(p)});
      expect(actual.found, ${JSON.stringify(`JSON path "${p}" must exist`)}).toBe(true);
      expect(String(actual.value), ${JSON.stringify(`JSON path "${p}" must equal expected value`)}).toBe(String(${expected}));
    }`);
      } else if (op === "contains") {
        assertionLines.push(`{
      const actual = getJsonPath(payload, ${JSON.stringify(p)});
      expect(actual.found, ${JSON.stringify(`JSON path "${p}" must exist`)}).toBe(true);
      expect(String(actual.value ?? ""), ${JSON.stringify(`JSON path "${p}" must contain expected text`)}).toContain(String(${expected}));
    }`);
      } else if (op === "regex") {
        assertionLines.push(`{
      const actual = getJsonPath(payload, ${JSON.stringify(p)});
      expect(actual.found, ${JSON.stringify(`JSON path "${p}" must exist`)}).toBe(true);
      expect(String(actual.value ?? ""), ${JSON.stringify(`JSON path "${p}" must match pattern`)}).toMatch(new RegExp(String(${expected})));
    }`);
      } else if (op === "exists") {
        assertionLines.push(`{
      const actual = getJsonPath(payload, ${JSON.stringify(p)});
      expect(actual.found, ${JSON.stringify(`JSON path "${p}" must exist`)}).toBe(true);
    }`);
      } else if (op === "type") {
        assertionLines.push(`{
      const actual = getJsonPath(payload, ${JSON.stringify(p)});
      expect(actual.found, ${JSON.stringify(`JSON path "${p}" must exist`)}).toBe(true);
      const actualType = actual.value === null ? "null" : Array.isArray(actual.value) ? "array" : typeof actual.value;
      expect(actualType, ${JSON.stringify(`JSON path "${p}" type`)}).toBe(${expected});
    }`);
      }
    }
  }

  if (!spec.assertions.some((a) => a.type === "status")) {
    const isNegative = (spec.scenarioType || "").toLowerCase() === "negative";
    if (isNegative) {
      assertionLines.unshift(
        `expect(response.status(), "Negative API scenario expects 4xx client error").toBeGreaterThanOrEqual(400);`,
        `expect(response.status(), "Negative API scenario expects 4xx client error").toBeLessThan(500);`
      );
    } else {
      assertionLines.unshift(
        `expect(response.status(), "Default HTTP success status").toBeGreaterThanOrEqual(200);`,
        `expect(response.status(), "Default HTTP success status").toBeLessThan(400);`
      );
    }
  }

  const testTitle = `[${spec.id}] ${spec.method.toUpperCase()} ${spec.path} — ${spec.name}`;
  const dataLine =
    spec.body !== undefined && !["GET", "HEAD"].includes(spec.method.toUpperCase())
      ? `\n      data: ${JSON.stringify(spec.body)},`
      : "";
  const requestExchangeBody =
    spec.body !== undefined && !["GET", "HEAD"].includes(spec.method.toUpperCase())
      ? `, body: ${JSON.stringify(spec.body)}`
      : "";

  return [
    `import { test, expect } from "@playwright/test";`,
    ``,
    GET_JSON_PATH_HELPER,
    ``,
    `test(${JSON.stringify(testTitle)}, async ({ request }, testInfo) => {`,
    `  const url = ${JSON.stringify(endpointUrl)};`,
    `  const headers = ${JSON.stringify(headers)};`,
    `  const started = Date.now();`,
    `  let exchange: Record<string, unknown> = {`,
    `    request: { method: ${JSON.stringify(spec.method.toUpperCase())}, url, headers: ${JSON.stringify(maskedHeaders(headers))}${requestExchangeBody} }`,
    `  };`,
    `  try {`,
    `    const response = await request.fetch(url, {`,
    `      method: ${JSON.stringify(spec.method.toUpperCase())},`,
    `      headers,`,
    `      timeout: ${REQUEST_TIMEOUT_MS},`,
    `      failOnStatusCode: false,${dataLine}`,
    `    });`,
    `    const responseText = await response.text();`,
    `    let payload: unknown;`,
    `    let responseIsJson = false;`,
    `    try { payload = JSON.parse(responseText); responseIsJson = true; } catch { payload = undefined; }`,
    `    exchange = {`,
    `      ...exchange,`,
    `      response: {`,
    `        status: response.status(),`,
    `        statusText: response.statusText(),`,
    `        headers: Object.fromEntries((await response.headersArray()).map((h) => [h.name, /authorization|cookie|token|secret|api[-_]?key|password/i.test(h.name) ? "[REDACTED]" : h.value.slice(0, 2000)])),`,
    `        body: responseText.slice(0, ${MAX_BODY_CHARS}),`,
    `        isJson: responseIsJson,`,
    `        timeMs: Date.now() - started,`,
    `      },`,
    `    };`,
    `    ${assertionLines.join("\n    ")}`,
    `  } finally {`,
    `    exchange.timeMs = Date.now() - started;`,
    `    await testInfo.attach("api-exchange", { body: JSON.stringify(exchange, null, 2), contentType: "application/json" });`,
    `  }`,
    `});`,
    ``,
  ].join("\n");
}

/**
 * Detects whether a Playwright spec is a pure API test (`{ request }` without `{ page }` / `{ context }`).
 */
export function isPureApiPlaywrightScript(scriptContent: string): boolean {
  if (!scriptContent) return false;
  const usesRequest = /\brequest\b/.test(scriptContent) && /request\.(fetch|get|post|put|patch|delete|head)\b/.test(scriptContent);
  const usesBrowser = /\bpage\s*\.\s*(goto|locator|getBy|click|fill|evaluate|waitFor)|\{\s*(?:page|context|browser)\b/.test(scriptContent);
  return usesRequest && !usesBrowser;
}
