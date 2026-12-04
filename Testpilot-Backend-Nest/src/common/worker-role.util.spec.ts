import { getWorkerRole, isProcessorEnabled } from "./worker-role.util";
import { getInternalRunnerHeaders, getPlaywrightRunnerUrl } from "./playwright-rpc.util";

describe("worker-role.util", () => {
  const origRole = process.env.WORKER_ROLE;

  afterEach(() => {
    if (origRole === undefined) delete process.env.WORKER_ROLE;
    else process.env.WORKER_ROLE = origRole;
  });

  it("defaults to 'all' when WORKER_ROLE is unset or unknown", () => {
    delete process.env.WORKER_ROLE;
    expect(getWorkerRole()).toBe("all");
    expect(isProcessorEnabled("api")).toBe(true);
    expect(isProcessorEnabled("playwright")).toBe(true);
    expect(isProcessorEnabled("k6")).toBe(true);

    process.env.WORKER_ROLE = "invalid";
    expect(getWorkerRole()).toBe("all");
  });

  it("enables only the matching processor for api, playwright, and k6 roles", () => {
    process.env.WORKER_ROLE = "api";
    expect(isProcessorEnabled("api")).toBe(true);
    expect(isProcessorEnabled("playwright")).toBe(false);
    expect(isProcessorEnabled("k6")).toBe(false);

    process.env.WORKER_ROLE = "playwright";
    expect(isProcessorEnabled("api")).toBe(false);
    expect(isProcessorEnabled("playwright")).toBe(true);
    expect(isProcessorEnabled("k6")).toBe(false);

    process.env.WORKER_ROLE = "k6";
    expect(isProcessorEnabled("api")).toBe(false);
    expect(isProcessorEnabled("playwright")).toBe(false);
    expect(isProcessorEnabled("k6")).toBe(true);
  });
});

describe("playwright-rpc.util", () => {
  const origUrl = process.env.PLAYWRIGHT_RUNNER_URL;
  const origToken = process.env.INTERNAL_RUNNER_TOKEN;

  afterEach(() => {
    if (origUrl === undefined) delete process.env.PLAYWRIGHT_RUNNER_URL;
    else process.env.PLAYWRIGHT_RUNNER_URL = origUrl;
    if (origToken === undefined) delete process.env.INTERNAL_RUNNER_TOKEN;
    else process.env.INTERNAL_RUNNER_TOKEN = origToken;
  });

  it("normalizes PLAYWRIGHT_RUNNER_URL trailing slashes", () => {
    delete process.env.PLAYWRIGHT_RUNNER_URL;
    expect(getPlaywrightRunnerUrl()).toBeNull();

    process.env.PLAYWRIGHT_RUNNER_URL = "http://playwright-runner:7001///";
    expect(getPlaywrightRunnerUrl()).toBe("http://playwright-runner:7001");
  });

  it("includes x-internal-runner-token header only when configured", () => {
    delete process.env.INTERNAL_RUNNER_TOKEN;
    expect(getInternalRunnerHeaders()).toEqual({});

    process.env.INTERNAL_RUNNER_TOKEN = "secret-123";
    expect(getInternalRunnerHeaders()).toEqual({ "x-internal-runner-token": "secret-123" });
  });
});
