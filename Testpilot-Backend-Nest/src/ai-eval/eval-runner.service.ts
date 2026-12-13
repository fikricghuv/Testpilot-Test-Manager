import { forwardRef, HttpException, Inject, Injectable } from "@nestjs/common";
import { execSync } from "child_process";
import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { LegacyService } from "../legacy/legacy.service";
import {
  EvalArtifact,
  EvaluationRunManifest,
  ExecutionStatus,
  FailureLayer,
  GoldenDatasetItem,
  ParseMode,
  RetryEvent
} from "./ai-eval.types";
import { validateGeneratedDrafts } from "./deterministic-validator";

export interface EvalRunOptions {
  runId: string;
  provider: string;
  model: string;
  apiKey: string;
  baseUrl?: string | null;
  datasetItemIds?: string[];
  repetitions?: number;
  requestedCount?: number;
  outputDir: string;
  evaluatorVersion?: string;
}

type ThrownWithEvalMeta = Error & {
  status?: number;
  code?: string;
  zyraUsage?: { input: number; output: number; cached: number; total: number };
  zyraEvalMeta?: {
    rawContent: string | null;
    parseMode: ParseMode;
    parsedCandidates: unknown[];
    salvagedCount: number;
    fallbackFieldsByIndex: string[][];
    finishReason?: string | null;
    providerRequestId?: string | null;
  };
};

function isTransientInfraError(err: unknown): boolean {
  const e = err as ThrownWithEvalMeta;
  const status = typeof e?.status === "number" ? e.status : 0;
  if ([400, 401, 403, 404].includes(status)) return false;
  if (err instanceof HttpException) {
    const httpStatus = err.getStatus();
    if ([400, 401, 403, 404].includes(httpStatus)) return false;
    if ([429, 502, 503, 504].includes(httpStatus)) return true;
  }
  if ([429, 502, 503, 504].includes(status)) return true;
  const msg = formatErrorDetail(err).toLowerCase();
  if (/ai_key_invalid|invalid api key|unauthorized|forbidden/.test(msg)) return false;
  return /rate.?limit|timeout|aborted|econnreset|etimedout|502|503|504|429/.test(msg);
}

function classifyFailureStatus(err: ThrownWithEvalMeta): {
  status: ExecutionStatus;
  failureLayer: FailureLayer;
} {
  if (err.zyraEvalMeta) {
    const raw = (err.zyraEvalMeta.rawContent || "").trim();
    if (!raw || (!raw.includes("{") && !raw.includes("["))) {
      return { status: "model_generation_error", failureLayer: "model_generation" };
    }
    return { status: "json_parse_error", failureLayer: "json_parse" };
  }
  return { status: "infra_error", failureLayer: "infra" };
}

function formatErrorDetail(err: unknown): string {
  if (err instanceof HttpException) {
    const resp = err.getResponse();
    if (typeof resp === "string") return resp;
    if (resp && typeof resp === "object") return JSON.stringify(resp);
  }
  return err instanceof Error ? err.message : String(err || "Unknown evaluation error");
}

function sha256Hex(content: string): string {
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}

function writeFileAtomic(targetPath: string, content: string, allowOverwrite: boolean): void {
  if (!allowOverwrite && fs.existsSync(targetPath)) {
    throw new Error(`Refusing to overwrite immutable evaluation artifact: ${targetPath}`);
  }
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, targetPath);
}

function resolveAppAndGitVersion(): { appVersion: string; gitCommitSha: string } {
  let appVersion = "unavailable";
  let gitCommitSha = "unavailable";
  try {
    const pkgPath = path.resolve(__dirname, "../../package.json");
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { version?: string };
      if (pkg.version) appVersion = pkg.version;
    }
  } catch { /* fallback to unavailable */ }
  try {
    const sha = execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim();
    if (sha) gitCommitSha = sha;
  } catch { /* fallback to unavailable */ }
  return { appVersion, gitCommitSha };
}

function formatAttemptPath(datasetId: string, attemptNumber: number): string {
  const padded = String(attemptNumber).padStart(3, "0");
  return path.join("items", datasetId, `attempt-${padded}.json`);
}

@Injectable()
export class EvalRunnerService {
  constructor(@Inject(forwardRef(() => LegacyService)) private readonly legacyService: LegacyService) {}

  async executeDataset(
    items: GoldenDatasetItem[],
    options: EvalRunOptions
  ): Promise<EvalArtifact[]> {
    const selectedItems =
      options.datasetItemIds && options.datasetItemIds.length > 0
        ? items.filter((i) => options.datasetItemIds!.includes(i.datasetId))
        : items;

    if (selectedItems.length === 0) {
      throw new Error("No matching Golden Dataset items selected for evaluation run.");
    }

    const repetitions = Math.max(1, options.repetitions ?? 1);
    const requestedCount = options.requestedCount ?? 8;
    const evaluatorVersion = options.evaluatorVersion || "phase-2-1.0.0";
    const { appVersion, gitCommitSha } = resolveAppAndGitVersion();
    const runDir = path.join(options.outputDir, options.runId);
    const manifestPath = path.join(runDir, "manifest.json");

    if (fs.existsSync(manifestPath)) {
      throw new Error(`Evaluation run "${options.runId}" already exists at ${runDir}.`);
    }

    const unrecoveredFailuresByLayer: Record<FailureLayer, number> = {
      infra: 0,
      model_generation: 0,
      json_parse: 0,
      structural_validation: 0,
      normalization_fallback: 0,
      semantic_correctness: 0
    };

    const manifest: EvaluationRunManifest = {
      evaluationRunId: options.runId,
      datasetVersion: Array.from(new Set(selectedItems.map((i) => i.datasetVersion))).join(","),
      datasetItemIds: selectedItems.map((i) => i.datasetId),
      provider: options.provider,
      model: options.model,
      repetitionCount: repetitions,
      evaluationConfig: {
        requestedCount,
        outputSchemaVersion: "zyra-draft-v1",
        evaluatorVersion,
        contextMode: "pinned_dataset_context",
        appVersion,
        gitCommitSha
      },
      accounting: {
        datasetItemCount: selectedItems.length,
        repetitionCount: repetitions,
        evaluationAttemptCount: 0,
        infrastructureRetryCount: 0,
        uniqueFailedItemIds: [],
        failedAttemptCount: 0,
        recoveredAttemptCount: 0,
        unrecoveredFailuresByLayer,
        hardFailTriggered: false
      },
      artifacts: [],
      status: "running",
      startedAt: new Date().toISOString(),
      completedAt: null
    };
    writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2), true);

    const artifacts: EvalArtifact[] = [];
    const uniqueFailedItems = new Set<string>();
    let failedAttempts = 0;

    try {
      for (const item of selectedItems) {
        for (let attempt = 1; attempt <= repetitions; attempt++) {
          const artifact = await this.executeSingleAttempt(item, attempt, {
            ...options,
            requestedCount,
            evaluatorVersion,
            appVersion,
            gitCommitSha
          });

          const relPath = formatAttemptPath(item.datasetId, attempt);
          const fullPath = path.join(runDir, relPath);
          const serialized = JSON.stringify(artifact, null, 2);
          writeFileAtomic(fullPath, serialized, false);

          manifest.accounting.evaluationAttemptCount += 1;
          manifest.accounting.infrastructureRetryCount += artifact.executionMeta.infrastructureRetries;
          if (artifact.executionMeta.recoveredAfterRetry) {
            manifest.accounting.recoveredAttemptCount += 1;
          }
          if (artifact.executionMeta.status !== "success") {
            failedAttempts += 1;
            uniqueFailedItems.add(item.datasetId);
            if (artifact.executionMeta.failureLayer) {
              unrecoveredFailuresByLayer[artifact.executionMeta.failureLayer] += 1;
            }
          }
          for (const err of artifact.validationResults.draftErrors) {
            unrecoveredFailuresByLayer[err.layer] += 1;
          }

          manifest.artifacts.push({
            datasetId: item.datasetId,
            attemptNumber: attempt,
            relativePath: relPath,
            status: artifact.executionMeta.status,
            failureLayer: artifact.executionMeta.failureLayer,
            artifactSha256: sha256Hex(serialized)
          });

          artifacts.push(artifact);
        }
      }

      const N = manifest.accounting.datasetItemCount;
      const A = manifest.accounting.evaluationAttemptCount;
      const itemThreshold = Math.max(2, Math.ceil(0.05 * Math.max(1, N)));
      const attemptThreshold = Math.max(2, Math.ceil(0.03 * Math.max(1, A)));

      manifest.accounting.uniqueFailedItemIds = Array.from(uniqueFailedItems).sort();
      manifest.accounting.failedAttemptCount = failedAttempts;
      manifest.accounting.hardFailTriggered =
        uniqueFailedItems.size >= itemThreshold || failedAttempts >= attemptThreshold;

      manifest.status = failedAttempts > 0 ? "failed" : "completed";
    } catch (err) {
      manifest.status = "failed";
      throw err;
    } finally {
      manifest.completedAt = new Date().toISOString();
      writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2), true);
    }

    return artifacts;
  }

  /** Verifies manifest existence and SHA-256 integrity of every stored attempt artifact. */
  inspectRunIntegrity(runDir: string): {
    manifest: EvaluationRunManifest;
    verifiedCount: number;
    corruptedPaths: string[];
  } {
    const manifestPath = path.join(runDir, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Manifest not found at ${manifestPath}`);
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as EvaluationRunManifest;
    const corruptedPaths: string[] = [];
    let verifiedCount = 0;

    for (const entry of manifest.artifacts) {
      const fullPath = path.join(runDir, entry.relativePath);
      if (!fs.existsSync(fullPath)) {
        corruptedPaths.push(entry.relativePath);
        continue;
      }
      const actualHash = sha256Hex(fs.readFileSync(fullPath, "utf8"));
      if (actualHash !== entry.artifactSha256) {
        corruptedPaths.push(entry.relativePath);
      } else {
        verifiedCount += 1;
      }
    }

    return { manifest, verifiedCount, corruptedPaths };
  }

  private async executeSingleAttempt(
    item: GoldenDatasetItem,
    attemptNumber: number,
    options: EvalRunOptions & {
      requestedCount: number;
      evaluatorVersion: string;
      appVersion: string;
      gitCommitSha: string;
    }
  ): Promise<EvalArtifact> {
    const maxInfraRetries = 2;
    const retryEvents: RetryEvent[] = [];
    let lastError: ThrownWithEvalMeta | null = null;
    const overallStart = Date.now();

    const orderedContext = item.requirementInput.contextSources.map((src, idx) => ({
      order: idx + 1,
      label: src.label,
      content: src.content
    }));
    const retrievalMetadata = {
      mode: "pinned_dataset_context" as const,
      knowledgeConfidence: (orderedContext.length > 0 ? "strong" : "none") as "strong" | "none",
      sourceCount: orderedContext.length,
      contextOrdering: orderedContext.map((c) => c.label)
    };

    for (let tryIndex = 0; tryIndex <= maxInfraRetries; tryIndex++) {
      try {
        const dryRun = await this.legacyService.runZyraGenerationDryRun({
          provider: options.provider,
          model: options.model,
          apiKey: options.apiKey,
          baseUrl: options.baseUrl,
          story: item.requirementInput.story,
          acceptanceCriteria: item.requirementInput.acceptanceCriteria,
          contextSources: item.requirementInput.contextSources,
          requestedCount: options.requestedCount
        });

        const meta = dryRun.aiResult.evalMeta ?? {
          rawContent: null,
          parseMode: "strict" as ParseMode,
          parsedCandidates: dryRun.aiResult.drafts,
          salvagedCount: 0,
          fallbackFieldsByIndex: dryRun.aiResult.drafts.map(() => []),
          finishReason: null,
          providerRequestId: dryRun.aiResult.requestId ?? null
        };

        const validationResults = validateGeneratedDrafts({
          drafts: dryRun.aiResult.drafts,
          fallbackFieldsByIndex: meta.fallbackFieldsByIndex,
          parseMode: meta.parseMode,
          salvagedCount: meta.salvagedCount
        });

        return {
          artifactSchemaVersion: "1.0.0",
          runId: options.runId,
          datasetId: item.datasetId,
          datasetVersion: item.datasetVersion,
          datasetCategory: item.category,
          attemptNumber,
          timestamp: new Date().toISOString(),
          reproducibility: {
            provider: options.provider,
            model: options.model,
            modelConfig: dryRun.modelConfig,
            promptVersionHash: dryRun.promptVersionHash,
            contextHash: dryRun.contextHash,
            outputSchemaVersion: "zyra-draft-v1",
            evaluatorVersion: options.evaluatorVersion,
            appVersion: options.appVersion,
            gitCommitSha: options.gitCommitSha
          },
          rawInput: item.requirementInput,
          retrievedContextSnapshot: orderedContext,
          retrievalMetadata,
          rawLlmOutput: meta.rawContent,
          rawLlmOutputMeta: {
            finishReason: meta.finishReason ?? null,
            providerRequestId: meta.providerRequestId ?? dryRun.aiResult.requestId ?? null
          },
          parsedOutput: {
            parseMode: meta.parseMode,
            salvagedCount: meta.salvagedCount,
            candidates: meta.parsedCandidates
          },
          normalizedOutput: {
            drafts: dryRun.aiResult.drafts,
            fallbackFieldsByIndex: meta.fallbackFieldsByIndex
          },
          validationResults,
          executionMeta: {
            status: "success",
            finalAttemptStatus: "success",
            failureLayer: validationResults.invalidDraftIndices.length > 0 ? "structural_validation" : null,
            infrastructureRetries: retryEvents.length,
            retryEvents,
            recoveredAfterRetry: retryEvents.length > 0,
            latencyMs: dryRun.latencyMs,
            tokenUsage: dryRun.aiResult.usage
          },
          humanReview: null
        };
      } catch (err) {
        lastError = err as ThrownWithEvalMeta;
        if (isTransientInfraError(lastError) && tryIndex < maxInfraRetries) {
          const retryIndex = retryEvents.length + 1;
          const delayMs = 500 * retryIndex;
          retryEvents.push({
            retryIndex,
            errorCode: String(lastError.status || lastError.code || "TRANSIENT"),
            message: formatErrorDetail(lastError),
            timestamp: new Date().toISOString(),
            delayMs
          });
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        break;
      }
    }

    const errMeta = lastError?.zyraEvalMeta;
    const classified = lastError
      ? classifyFailureStatus(lastError)
      : { status: "infra_error" as ExecutionStatus, failureLayer: "infra" as FailureLayer };

    return {
      artifactSchemaVersion: "1.0.0",
      runId: options.runId,
      datasetId: item.datasetId,
      datasetVersion: item.datasetVersion,
      datasetCategory: item.category,
      attemptNumber,
      timestamp: new Date().toISOString(),
      reproducibility: {
        provider: options.provider,
        model: options.model,
        modelConfig: {},
        promptVersionHash: "unavailable",
        contextHash: "unavailable",
        outputSchemaVersion: "zyra-draft-v1",
        evaluatorVersion: options.evaluatorVersion,
        appVersion: options.appVersion,
        gitCommitSha: options.gitCommitSha
      },
      rawInput: item.requirementInput,
      retrievedContextSnapshot: orderedContext,
      retrievalMetadata,
      rawLlmOutput: errMeta?.rawContent ?? null,
      rawLlmOutputMeta: {
        finishReason: errMeta?.finishReason ?? null,
        providerRequestId: errMeta?.providerRequestId ?? null
      },
      parsedOutput: {
        parseMode: errMeta?.parseMode ?? "failed",
        salvagedCount: 0,
        candidates: []
      },
      normalizedOutput: {
        drafts: [],
        fallbackFieldsByIndex: []
      },
      validationResults: {
        structuralPassRate: 0,
        totalDrafts: 0,
        validDraftCount: 0,
        invalidDraftIndices: [],
        draftErrors: [],
        warnings: [],
        intraBatchDuplicateCandidates: []
      },
      executionMeta: {
        status: classified.status,
        finalAttemptStatus: classified.status,
        failureLayer: classified.failureLayer,
        infrastructureRetries: retryEvents.length,
        retryEvents,
        recoveredAfterRetry: false,
        errorDetail: formatErrorDetail(lastError),
        latencyMs: Date.now() - overallStart,
        tokenUsage: lastError?.zyraUsage ?? { input: 0, output: 0, cached: 0, total: 0 }
      },
      humanReview: null
    };
  }
}
