import {
  generatePlaywrightApiScript,
  isPureApiPlaywrightScript,
  parseApiSpecFromTestCase,
  parseExpectedResultAssertions,
  resolveAutomationScriptKind,
} from "./api-script-builder.util";

describe("api-script-builder.util", () => {
  describe("resolveAutomationScriptKind", () => {
    it("respects explicit ui/api override", () => {
      expect(resolveAutomationScriptKind({ type: "Functional" }, "api")).toBe("api");
      expect(resolveAutomationScriptKind({ type: "API" }, "ui")).toBe("ui");
    });

    it("prioritizes testLayer / test_layer over type in auto mode", () => {
      expect(resolveAutomationScriptKind({ type: "Smoke", testLayer: "API" }, "auto")).toBe("api");
      expect(resolveAutomationScriptKind({ type: "Regression", test_layer: "API" }, null)).toBe("api");
      expect(resolveAutomationScriptKind({ type: "API", testLayer: "UI" }, "auto")).toBe("ui");
      expect(resolveAutomationScriptKind({ type: "Smoke", testLayer: "E2E" }, "auto")).toBe("ui");
    });

    it("detects API from testcases.type === 'API'", () => {
      expect(resolveAutomationScriptKind({ type: "API", component: "Users" }, "auto")).toBe("api");
      expect(resolveAutomationScriptKind({ type: "api" }, null)).toBe("api");
    });

    it("detects API for neutral types when component or title starts with HTTP method + path", () => {
      expect(resolveAutomationScriptKind({ type: "Smoke", component: "POST /api/v1/login" }, "auto")).toBe("api");
      expect(resolveAutomationScriptKind({ type: "Regression", title: "GET /api/health returns 200" })).toBe("api");
      expect(resolveAutomationScriptKind({ type: "Functional", component: "Login Page" })).toBe("ui");
    });
  });

  describe("parseExpectedResultAssertions", () => {
    it("extracts HTTP status and flattened JSON path assertions", () => {
      const assertions = parseExpectedResultAssertions(
        'HTTP 201 {"status":"ok","data":{"id":42,"tags":[]}}'
      );
      expect(assertions).toEqual(
        expect.arrayContaining([
          { type: "status", equals: 201 },
          { type: "jsonPath", path: "$.status", op: "equals", value: "ok" },
          { type: "jsonPath", path: "$.data.id", op: "equals", value: "42" },
          { type: "jsonPath", path: "$.data.tags", op: "type", value: "array" },
        ])
      );
    });
  });

  describe("parseApiSpecFromTestCase", () => {
    it("parses complete API spec from component, test_data, and postconditions", () => {
      const parsed = parseApiSpecFromTestCase(
        {
          id: "tc-1",
          external_id: "API-001",
          title: "Create user",
          type: "API",
          scenario_type: "Positive",
          component: "POST /api/users",
          test_data: JSON.stringify({ name: "Alice", role: "qa" }),
          postconditions: 'Status: 201 {"name":"Alice"}',
        },
        "https://api.example.com"
      );

      expect(parsed.isComplete).toBe(true);
      expect(parsed.spec.method).toBe("POST");
      expect(parsed.spec.path).toBe("/api/users");
      expect(parsed.spec.body).toBe(JSON.stringify({ name: "Alice", role: "qa" }));
      expect(parsed.spec.assertions).toEqual(
        expect.arrayContaining([
          { type: "status", equals: 201 },
          { type: "jsonPath", path: "$.name", op: "equals", value: "Alice" },
        ])
      );
    });

    it("marks spec incomplete when natural-language test case lacks endpoint path or assertions", () => {
      const parsed = parseApiSpecFromTestCase(
        {
          id: "tc-2",
          title: "Verify user creation works",
          type: "API",
          steps: "Send request to create a user and check response",
        },
        "https://api.example.com"
      );

      expect(parsed.isComplete).toBe(false);
      expect(parsed.missingFields).toContain("endpoint path");
      expect(parsed.missingFields).toContain("status or JSON assertions");
    });
  });

  describe("generatePlaywrightApiScript", () => {
    it("generates Playwright APIRequestContext script with getJsonPath, redacted headers, and api-exchange attach", () => {
      const script = generatePlaywrightApiScript("https://api.example.com", {
        id: "API-001",
        name: "Create user",
        method: "POST",
        path: "/api/users",
        headers: { Authorization: "Bearer super-secret-token" },
        body: JSON.stringify({ name: "Alice" }),
        assertions: [
          { type: "status", equals: 201 },
          { type: "jsonPath", path: "$.name", op: "equals", value: "Alice" },
        ],
      });

      expect(script).toContain(`async ({ request }, testInfo)`);
      expect(script).toContain(`function getJsonPath(`);
      expect(script).toContain(`request.fetch(url,`);
      expect(script).toContain(`failOnStatusCode: false`);
      expect(script).toContain(`headers: {"Authorization":"[REDACTED]","Content-Type":"application/json"}`);
      expect(script).toContain(`testInfo.attach("api-exchange"`);
      expect(script).toContain(`expect(response.status(), "HTTP status assertion").toBe(201);`);
      expect(isPureApiPlaywrightScript(script)).toBe(true);
    });

    it("defaults to 4xx status check for Negative scenario_type when status assertion is omitted", () => {
      const script = generatePlaywrightApiScript("https://api.example.com", {
        id: "API-002",
        name: "Invalid login",
        method: "POST",
        path: "/api/login",
        headers: {},
        body: JSON.stringify({ email: "bad" }),
        assertions: [],
        scenarioType: "Negative",
      });

      expect(script).toContain(`toBeGreaterThanOrEqual(400)`);
      expect(script).toContain(`toBeLessThan(500)`);
    });
  });
});
