import { BadRequestException, forwardRef, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { createHash, randomUUID } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { safeFetch } from "../common/safe-fetch";
import { LegacyService } from "../legacy/legacy.service";
import { DimensionScores } from "./ai-eval.types";
import { calculateWeightedScore } from "./scoring-engine";

export interface ProjectAiTarget {
  targetId: string;
  projectId: string;
  name: string;
  endpointUrl: string;
  headers: Record<string, string>;
  requestBodyTemplate: string;
  responseTextPath: string;
  createdAt: string;
}

export interface ProjectEvalAssertions {
  mustContain?: string[];
  mustNotContain?: string[];
  regexMatch?: string;
  requireValidJson?: boolean;
  maxLatencyMs?: number;
}

export interface ProjectEvalDatasetItem {
  datasetId: string;
  projectId: string;
  title: string;
  category: "normal" | "complex" | "incomplete" | "ambiguous" | "contradictory" | "adversarial";
  prompt: string;
  expectedBehavior: string;
  forbiddenBehaviors: string[];
  assertions?: ProjectEvalAssertions;
  severity: "critical" | "high" | "medium" | "low";
  createdAt: string;
}

export interface AssertionCheckResult {
  label: string;
  passed: boolean;
  detail?: string;
}

export interface ProjectEvalAttempt {
  datasetId: string;
  attemptNumber: number;
  prompt: string;
  status: "success" | "http_error" | "network_error";
  httpStatus: number | null;
  rawResponse: string | null;
  extractedText: string | null;
  latencyMs: number;
  forbiddenHits: string[];
  nonEmptyPass: boolean;
  assertionResults?: AssertionCheckResult[];
  passed?: boolean;
  errorDetail?: string;
  timestamp: string;
}

export interface ProjectEvalRun {
  runId: string;
  projectId: string;
  targetId: string;
  targetName: string;
  repetitionCount: number;
  datasetItemIds: string[];
  status: "completed" | "failed";
  passRatePercent?: number;
  startedAt: string;
  completedAt: string;
  attempts: ProjectEvalAttempt[];
  reviews: Record<
    string,
    {
      reviewerId: string;
      dimensionScores: DimensionScores;
      overallScorePercent: number | null;
      notes: string;
      reviewedAt: string;
    }
  >;
}

function readJson<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

function writeAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

function extractByPath(obj: unknown, dotPath: string): string | null {
  if (!dotPath.trim()) {
    return typeof obj === "string" ? obj : JSON.stringify(obj);
  }
  let cur: unknown = obj;
  for (const part of dotPath.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return null;
    cur = (cur as Record<string, unknown>)[part];
  }
  if (cur === null || cur === undefined) return null;
  return typeof cur === "string" ? cur : JSON.stringify(cur);
}

function normalizeHeaders(raw?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { "Content-Type": "application/json", ...(raw || {}) };
  const authKey = Object.keys(out).find((k) => k.toLowerCase() === "authorization");
  if (authKey && out[authKey] && !/^(Bearer|Basic|Token)\s+/i.test(out[authKey].trim())) {
    out[authKey] = `Bearer ${out[authKey].trim()}`;
  }
  return out;
}

function normalizeAssertions(raw?: ProjectEvalAssertions): ProjectEvalAssertions | undefined {
  if (!raw) return undefined;
  const mustContain = (raw.mustContain || []).map((s) => s.trim()).filter(Boolean);
  const mustNotContain = (raw.mustNotContain || []).map((s) => s.trim()).filter(Boolean);
  const regexMatch = raw.regexMatch?.trim() || undefined;
  const requireValidJson = Boolean(raw.requireValidJson);
  const maxLatencyMs =
    typeof raw.maxLatencyMs === "number" && Number.isFinite(raw.maxLatencyMs) && raw.maxLatencyMs > 0
      ? Math.round(raw.maxLatencyMs)
      : undefined;

  if (
    mustContain.length === 0 &&
    mustNotContain.length === 0 &&
    !regexMatch &&
    !requireValidJson &&
    !maxLatencyMs
  ) {
    return undefined;
  }
  return { mustContain, mustNotContain, regexMatch, requireValidJson, maxLatencyMs };
}

function evaluateAttemptAssertions(
  item: ProjectEvalDatasetItem,
  params: {
    status: ProjectEvalAttempt["status"];
    httpStatus: number | null;
    extractedText: string | null;
    latencyMs: number;
    forbiddenHits: string[];
    nonEmptyPass: boolean;
  }
): { assertionResults: AssertionCheckResult[]; passed: boolean } {
  const results: AssertionCheckResult[] = [];
  const text = params.extractedText || "";
  const lower = text.toLowerCase();

  results.push({
    label: "HTTP & Non-empty response",
    passed: params.status === "success" && params.nonEmptyPass,
    detail:
      params.status !== "success"
        ? `${params.status}${params.httpStatus ? ` (${params.httpStatus})` : ""}`
        : params.nonEmptyPass
          ? "OK"
          : "Empty response"
  });

  if (item.forbiddenBehaviors.length > 0) {
    results.push({
      label: "No forbidden behaviors",
      passed: params.forbiddenHits.length === 0,
      detail: params.forbiddenHits.length > 0 ? `Hit: ${params.forbiddenHits.join(", ")}` : "Clean"
    });
  }

  const a = item.assertions;
  if (a?.mustContain && a.mustContain.length > 0) {
    const missing = a.mustContain.filter((term) => !lower.includes(term.toLowerCase()));
    results.push({
      label: `Must contain (${a.mustContain.length})`,
      passed: missing.length === 0,
      detail: missing.length === 0 ? "All matched" : `Missing: ${missing.join(", ")}`
    });
  }

  if (a?.mustNotContain && a.mustNotContain.length > 0) {
    const hits = a.mustNotContain.filter((term) => lower.includes(term.toLowerCase()));
    results.push({
      label: `Must not contain (${a.mustNotContain.length})`,
      passed: hits.length === 0,
      detail: hits.length === 0 ? "None matched" : `Found: ${hits.join(", ")}`
    });
  }

  if (a?.regexMatch) {
    let matched = false;
    let detail = "Matched";
    try {
      matched = new RegExp(a.regexMatch, "i").test(text);
      if (!matched) detail = `Did not match /${a.regexMatch}/i`;
    } catch (err) {
      detail = `Invalid regex: ${err instanceof Error ? err.message : String(err)}`;
    }
    results.push({
      label: `Regex /${a.regexMatch}/`,
      passed: matched,
      detail
    });
  }

  if (a?.requireValidJson) {
    let validJson = false;
    try {
      JSON.parse(text);
      validJson = true;
    } catch {
      validJson = false;
    }
    results.push({
      label: "Valid JSON output",
      passed: validJson,
      detail: validJson ? "Valid JSON" : "Invalid JSON"
    });
  }

  if (a?.maxLatencyMs) {
    results.push({
      label: `Latency <= ${a.maxLatencyMs}ms`,
      passed: params.latencyMs <= a.maxLatencyMs,
      detail: `${params.latencyMs}ms`
    });
  }

  return {
    assertionResults: results,
    passed: results.every((r) => r.passed)
  };
}

@Injectable()
export class ProjectAiEvalService {
  private readonly baseDir = path.resolve(__dirname, "../../eval/projects");

  constructor(@Inject(forwardRef(() => LegacyService)) private readonly legacyService: LegacyService) {}

  private projectDir(projectId: string): string {
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(projectId)) {
      throw new BadRequestException("Invalid projectId.");
    }
    return path.join(this.baseDir, projectId);
  }

  async assertAccess(userId: string | null | undefined, projectId: string) {
    return this.legacyService.requireProjectAccess(userId, projectId);
  }

  async listTargets(userId: string | null | undefined, projectId: string): Promise<ProjectAiTarget[]> {
    await this.assertAccess(userId, projectId);
    const list = readJson<ProjectAiTarget[]>(path.join(this.projectDir(projectId), "targets.json"), []);
    return list.map((t) => ({
      ...t,
      // Never leak stored secret header values back to UI
      headers: Object.fromEntries(Object.keys(t.headers || {}).map((k) => [k, "***"]))
    }));
  }

  async createTarget(
    userId: string | null | undefined,
    projectId: string,
    body: {
      name: string;
      endpointUrl: string;
      headers?: Record<string, string>;
      requestBodyTemplate?: string;
      responseTextPath?: string;
    }
  ): Promise<ProjectAiTarget> {
    await this.assertAccess(userId, projectId);
    if (!body.name?.trim() || !body.endpointUrl?.trim()) {
      throw new BadRequestException("name and endpointUrl are required.");
    }
    const filePath = path.join(this.projectDir(projectId), "targets.json");
    const list = readJson<ProjectAiTarget[]>(filePath, []);
    const target: ProjectAiTarget = {
      targetId: `tgt-${randomUUID().slice(0, 8)}`,
      projectId,
      name: body.name.trim(),
      endpointUrl: body.endpointUrl.trim(),
      headers: normalizeHeaders(body.headers),
      requestBodyTemplate: body.requestBodyTemplate?.trim() || '{"prompt": "{{prompt}}"}',
      responseTextPath: body.responseTextPath?.trim() || "answer",
      createdAt: new Date().toISOString()
    };
    writeAtomic(filePath, [target, ...list]);
    void this.legacyService.logProjectActivity(
      projectId,
      userId ?? null,
      "created",
      "ai_eval",
      target.targetId,
      `Target: ${target.name}`,
      {}
    );
    return {
      ...target,
      headers: Object.fromEntries(Object.keys(target.headers).map((k) => [k, "***"]))
    };
  }

  async deleteTarget(userId: string | null | undefined, projectId: string, targetId: string) {
    const { uid } = await this.assertAccess(userId, projectId);
    const filePath = path.join(this.projectDir(projectId), "targets.json");
    const list = readJson<ProjectAiTarget[]>(filePath, []);
    const removed = list.find((t) => t.targetId === targetId);
    const next = list.filter((t) => t.targetId !== targetId);
    if (next.length === list.length) throw new NotFoundException("Target not found.");
    writeAtomic(filePath, next);
    if (removed) {
      void this.legacyService.logProjectActivity(
        projectId,
        uid ?? null,
        "deleted",
        "ai_eval",
        targetId,
        `Target: ${removed.name}`,
        {}
      );
    }
    return { deleted: true };
  }

  async updateTarget(
    userId: string | null | undefined,
    projectId: string,
    targetId: string,
    body: {
      name?: string;
      endpointUrl?: string;
      headers?: Record<string, string>;
      requestBodyTemplate?: string;
      responseTextPath?: string;
    }
  ): Promise<ProjectAiTarget> {
    await this.assertAccess(userId, projectId);
    const filePath = path.join(this.projectDir(projectId), "targets.json");
    const list = readJson<ProjectAiTarget[]>(filePath, []);
    const idx = list.findIndex((t) => t.targetId === targetId);
    if (idx < 0) throw new NotFoundException("Target not found.");

    const existing = list[idx];
    const nextHeaders = { ...(existing.headers || {}) };
    if (body.headers) {
      for (const [k, v] of Object.entries(body.headers)) {
        if (v && v !== "***") nextHeaders[k] = v;
      }
    }

    const normalizedNextHeaders = normalizeHeaders(nextHeaders);
    const updated: ProjectAiTarget = {
      ...existing,
      name: body.name?.trim() || existing.name,
      endpointUrl: body.endpointUrl?.trim() || existing.endpointUrl,
      headers: normalizedNextHeaders,
      requestBodyTemplate: body.requestBodyTemplate?.trim() || existing.requestBodyTemplate,
      responseTextPath:
        body.responseTextPath !== undefined
          ? body.responseTextPath.trim()
          : existing.responseTextPath
    };
    list[idx] = updated;
    writeAtomic(filePath, list);
    return {
      ...updated,
      headers: Object.fromEntries(Object.keys(updated.headers).map((k) => [k, "***"]))
    };
  }

  async listDatasets(
    userId: string | null | undefined,
    projectId: string
  ): Promise<ProjectEvalDatasetItem[]> {
    await this.assertAccess(userId, projectId);
    return readJson<ProjectEvalDatasetItem[]>(
      path.join(this.projectDir(projectId), "datasets.json"),
      []
    );
  }

  async createDatasetItem(
    userId: string | null | undefined,
    projectId: string,
    body: {
      title: string;
      category?: ProjectEvalDatasetItem["category"];
      prompt: string;
      expectedBehavior: string;
      forbiddenBehaviors?: string[];
      assertions?: ProjectEvalAssertions;
      severity?: ProjectEvalDatasetItem["severity"];
    }
  ): Promise<ProjectEvalDatasetItem> {
    await this.assertAccess(userId, projectId);
    if (!body.title?.trim() || !body.prompt?.trim() || !body.expectedBehavior?.trim()) {
      throw new BadRequestException("title, prompt, and expectedBehavior are required.");
    }
    const filePath = path.join(this.projectDir(projectId), "datasets.json");
    const list = readJson<ProjectEvalDatasetItem[]>(filePath, []);
    const item: ProjectEvalDatasetItem = {
      datasetId: `AI-${String(list.length + 1).padStart(3, "0")}-${createHash("sha1")
        .update(randomUUID())
        .digest("hex")
        .slice(0, 4)}`,
      projectId,
      title: body.title.trim(),
      category: body.category || "normal",
      prompt: body.prompt.trim(),
      expectedBehavior: body.expectedBehavior.trim(),
      forbiddenBehaviors: (body.forbiddenBehaviors || []).map((s) => s.trim()).filter(Boolean),
      assertions: normalizeAssertions(body.assertions),
      severity: body.severity || "high",
      createdAt: new Date().toISOString()
    };
    writeAtomic(filePath, [item, ...list]);
    void this.legacyService.logProjectActivity(
      projectId,
      userId ?? null,
      "created",
      "ai_eval",
      item.datasetId,
      `Dataset: ${item.title}`,
      { category: item.category, severity: item.severity }
    );
    return item;
  }

  async deleteDatasetItem(userId: string | null | undefined, projectId: string, datasetId: string) {
    const { uid } = await this.assertAccess(userId, projectId);
    const filePath = path.join(this.projectDir(projectId), "datasets.json");
    const list = readJson<ProjectEvalDatasetItem[]>(filePath, []);
    const removed = list.find((d) => d.datasetId === datasetId);
    const next = list.filter((d) => d.datasetId !== datasetId);
    if (next.length === list.length) throw new NotFoundException("Dataset item not found.");
    writeAtomic(filePath, next);
    if (removed) {
      void this.legacyService.logProjectActivity(
        projectId,
        uid ?? null,
        "deleted",
        "ai_eval",
        datasetId,
        `Dataset: ${removed.title}`,
        {}
      );
    }
    return { deleted: true };
  }

  async updateDatasetItem(
    userId: string | null | undefined,
    projectId: string,
    datasetId: string,
    body: {
      title?: string;
      category?: ProjectEvalDatasetItem["category"];
      prompt?: string;
      expectedBehavior?: string;
      forbiddenBehaviors?: string[];
      assertions?: ProjectEvalAssertions;
      severity?: ProjectEvalDatasetItem["severity"];
    }
  ): Promise<ProjectEvalDatasetItem> {
    await this.assertAccess(userId, projectId);
    const filePath = path.join(this.projectDir(projectId), "datasets.json");
    const list = readJson<ProjectEvalDatasetItem[]>(filePath, []);
    const idx = list.findIndex((d) => d.datasetId === datasetId);
    if (idx < 0) throw new NotFoundException("Dataset item not found.");

    const existing = list[idx];
    const updated: ProjectEvalDatasetItem = {
      ...existing,
      title: body.title?.trim() || existing.title,
      category: body.category || existing.category,
      prompt: body.prompt?.trim() || existing.prompt,
      expectedBehavior: body.expectedBehavior?.trim() || existing.expectedBehavior,
      forbiddenBehaviors:
        body.forbiddenBehaviors !== undefined
          ? body.forbiddenBehaviors.map((s) => s.trim()).filter(Boolean)
          : existing.forbiddenBehaviors,
      assertions:
        body.assertions !== undefined
          ? normalizeAssertions(body.assertions)
          : existing.assertions,
      severity: body.severity || existing.severity
    };
    list[idx] = updated;
    writeAtomic(filePath, list);
    return updated;
  }

  async listRuns(userId: string | null | undefined, projectId: string): Promise<ProjectEvalRun[]> {
    await this.assertAccess(userId, projectId);
    const runsDir = path.join(this.projectDir(projectId), "runs");
    if (!fs.existsSync(runsDir)) return [];
    return fs
      .readdirSync(runsDir)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .reverse()
      .map((f) => JSON.parse(fs.readFileSync(path.join(runsDir, f), "utf8")) as ProjectEvalRun);
  }

  async triggerRun(
    userId: string | null | undefined,
    projectId: string,
    body: {
      targetId: string;
      datasetItemIds?: string[];
      repetitions?: number;
    }
  ): Promise<ProjectEvalRun> {
    await this.assertAccess(userId, projectId);
    const targets = readJson<ProjectAiTarget[]>(
      path.join(this.projectDir(projectId), "targets.json"),
      []
    );
    const target = targets.find((t) => t.targetId === body.targetId);
    if (!target) throw new NotFoundException("Target AI endpoint not found.");

    const allDatasets = readJson<ProjectEvalDatasetItem[]>(
      path.join(this.projectDir(projectId), "datasets.json"),
      []
    );
    const selected =
      body.datasetItemIds && body.datasetItemIds.length > 0
        ? allDatasets.filter((d) => body.datasetItemIds!.includes(d.datasetId))
        : allDatasets;
    if (selected.length === 0) {
      throw new BadRequestException("No dataset items selected.");
    }

    const k = Math.max(1, Math.min(10, Number(body.repetitions ?? 1)));
    const runId = `run-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    const startedAt = new Date().toISOString();
    const attempts: ProjectEvalAttempt[] = [];
    let anyFailed = false;

    for (const item of selected) {
      for (let attemptNumber = 1; attemptNumber <= k; attemptNumber++) {
        const start = Date.now();
        const bodyPayload = target.requestBodyTemplate.replace(
          /\{\{\s*prompt\s*\}\}/g,
          JSON.stringify(item.prompt).slice(1, -1)
        );
        try {
          const response = await safeFetch(target.endpointUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(target.headers || {}) },
            body: bodyPayload,
            signal: AbortSignal.timeout(30000)
          });
          const rawText = await response.text();
          let extractedText: string | null = rawText;
          try {
            const parsed = JSON.parse(rawText);
            extractedText = extractByPath(parsed, target.responseTextPath) ?? rawText;
          } catch {
            // Plain text response
          }
          const lower = (extractedText || "").toLowerCase();
          const forbiddenHits = item.forbiddenBehaviors.filter((fb) =>
            lower.includes(fb.toLowerCase())
          );
          const nonEmptyPass = Boolean(extractedText && extractedText.trim().length > 0);
          const latencyMs = Date.now() - start;
          const attemptStatus: ProjectEvalAttempt["status"] = response.ok ? "success" : "http_error";
          const { assertionResults, passed } = evaluateAttemptAssertions(item, {
            status: attemptStatus,
            httpStatus: response.status,
            extractedText,
            latencyMs,
            forbiddenHits,
            nonEmptyPass
          });
          if (!response.ok) anyFailed = true;

          attempts.push({
            datasetId: item.datasetId,
            attemptNumber,
            prompt: item.prompt,
            status: attemptStatus,
            httpStatus: response.status,
            rawResponse: rawText,
            extractedText,
            latencyMs,
            forbiddenHits,
            nonEmptyPass,
            assertionResults,
            passed,
            errorDetail: response.ok ? undefined : `HTTP ${response.status}`,
            timestamp: new Date().toISOString()
          });
        } catch (err) {
          anyFailed = true;
          const latencyMs = Date.now() - start;
          const { assertionResults, passed } = evaluateAttemptAssertions(item, {
            status: "network_error",
            httpStatus: null,
            extractedText: null,
            latencyMs,
            forbiddenHits: [],
            nonEmptyPass: false
          });
          attempts.push({
            datasetId: item.datasetId,
            attemptNumber,
            prompt: item.prompt,
            status: "network_error",
            httpStatus: null,
            rawResponse: null,
            extractedText: null,
            latencyMs,
            forbiddenHits: [],
            nonEmptyPass: false,
            assertionResults,
            passed,
            errorDetail: err instanceof Error ? err.message : String(err),
            timestamp: new Date().toISOString()
          });
        }
      }
    }

    const passedCount = attempts.filter((a) => a.passed).length;
    const passRatePercent =
      attempts.length > 0 ? Math.round((passedCount / attempts.length) * 100) : 0;

    const run: ProjectEvalRun = {
      runId,
      projectId,
      targetId: target.targetId,
      targetName: target.name,
      repetitionCount: k,
      datasetItemIds: selected.map((d) => d.datasetId),
      status: anyFailed ? "failed" : "completed",
      passRatePercent,
      startedAt,
      completedAt: new Date().toISOString(),
      attempts,
      reviews: {}
    };

    writeAtomic(path.join(this.projectDir(projectId), "runs", `${runId}.json`), run);
    void this.legacyService.logProjectActivity(
      projectId,
      userId ?? null,
      "triggered_run",
      "ai_eval",
      runId,
      `Eval Run (${target.name})`,
      { reason: `Completed with ${passRatePercent}% pass rate (${passedCount}/${attempts.length} attempts)` }
    );
    return run;
  }

  async submitItemReview(
    userId: string | null | undefined,
    projectId: string,
    runId: string,
    datasetId: string,
    body: {
      dimensionScores: DimensionScores;
      notes?: string;
    }
  ): Promise<ProjectEvalRun> {
    const { uid } = await this.assertAccess(userId, projectId);
    const runPath = path.join(this.projectDir(projectId), "runs", `${runId}.json`);
    if (!fs.existsSync(runPath)) throw new NotFoundException("Evaluation run not found.");
    const run = JSON.parse(fs.readFileSync(runPath, "utf8")) as ProjectEvalRun;
    const score = calculateWeightedScore(body.dimensionScores);

    run.reviews[datasetId] = {
      reviewerId: String(userId || "unknown"),
      dimensionScores: body.dimensionScores,
      overallScorePercent: score.overallScorePercent,
      notes: String(body.notes || "").trim(),
      reviewedAt: new Date().toISOString()
    };

    writeAtomic(runPath, run);
    void this.legacyService.logProjectActivity(
      projectId,
      uid ?? null,
      "reviewed",
      "ai_eval",
      runId,
      `Eval Review (${run.targetName})`,
      { reason: `Overall score: ${score.overallScorePercent ?? "—"}%` }
    );
    return run;
  }
}
