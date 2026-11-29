import { Injectable } from "@nestjs/common";
import * as fs from "fs";
import * as path from "path";
import {
  DatasetCategory,
  DimensionScores,
  EvalArtifact,
  FailureLayer,
  HumanReviewEntry
} from "./ai-eval.types";
import { calculateWeightedScore } from "./scoring-engine";

export function computeOverallScore(scores: Record<keyof DimensionScores, number | null>) {
  return calculateWeightedScore(scores);
}

export interface EvalReport {
  runId: string;
  generatedAt: string;
  overview: {
    datasetItemCount: number;
    evaluationAttemptCount: number;
    overallScorePercent: number | null;
    effectiveWeightSum: number;
    dimensionsIncluded: string[];
    excludedDimensions: string[];
    nonEquivalenceDisclosure: string;
    passed: boolean;
  };
  hardFailSummary: {
    uniqueFailedItemIds: string[];
    failedAttemptCount: number;
    infrastructureRetries: number;
    attemptsRecoveredAfterRetry: number;
    unrecoveredFailuresByLayer: Record<FailureLayer, number>;
    semanticHardFailCount: number;
    hardFailReasons: string[];
  };
  byDimension: Record<keyof DimensionScores, number | null>;
  byCategory: Record<string, { attempts: number; avgStructuralPassRate: number; overallScorePercent: number | null }>;
  byProviderModel: Record<string, { attempts: number; totalTokens: number; avgLatencyMs: number }>;
  byPromptVersion: Record<string, { attempts: number; avgStructuralPassRate: number }>;
  byDefectCategory: Record<string, number>;
}

function avg(nums: number[]): number | null {
  if (!nums.length) return null;
  return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(4));
}

@Injectable()
export class EvalReportService {
  buildReport(artifacts: EvalArtifact[], reviews: HumanReviewEntry[]): EvalReport {
    const reviewMap = new Map<string, HumanReviewEntry>();
    for (const r of reviews) {
      reviewMap.set(`${r.runId}::${r.datasetId}::${r.attemptNumber}`, r);
    }

    const uniqueItemIds = new Set(artifacts.map((a) => a.datasetId));
    const datasetItemCount = uniqueItemIds.size;
    const evaluationAttemptCount = artifacts.length;

    const uniqueFailedItemSet = new Set<string>();
    const unrecoveredLayer123ItemSet = new Set<string>();
    let failedAttemptCount = 0;
    let unrecoveredLayer123Attempts = 0;
    let infrastructureRetries = 0;
    let attemptsRecoveredAfterRetry = 0;

    const unrecoveredFailuresByLayer: Record<FailureLayer, number> = {
      infra: 0,
      model_generation: 0,
      json_parse: 0,
      structural_validation: 0,
      normalization_fallback: 0,
      semantic_correctness: 0
    };

    const byDefectCategory: Record<string, number> = {};
    const dimBuckets: Record<keyof DimensionScores, number[]> = {
      accuracy: [],
      completeness: [],
      groundedness: [],
      relevance: [],
      consistency: [],
      robustness: []
    };

    const catBuckets = new Map<DatasetCategory, { passRates: number[]; scores: number[] }>();
    const providerBuckets = new Map<string, { attempts: number; tokens: number; latencies: number[] }>();
    const promptBuckets = new Map<string, { passRates: number[] }>();

    let semanticHardFailCount = 0;

    for (const a of artifacts) {
      infrastructureRetries += a.executionMeta.infrastructureRetries;
      if (a.executionMeta.recoveredAfterRetry) attemptsRecoveredAfterRetry += 1;

      if (a.executionMeta.status !== "success") {
        failedAttemptCount += 1;
        uniqueFailedItemSet.add(a.datasetId);
        unrecoveredLayer123ItemSet.add(a.datasetId);
        unrecoveredLayer123Attempts += 1;
        if (a.executionMeta.status === "infra_error") unrecoveredFailuresByLayer.infra += 1;
        if (a.executionMeta.status === "model_generation_error") unrecoveredFailuresByLayer.model_generation += 1;
        if (a.executionMeta.status === "json_parse_error") unrecoveredFailuresByLayer.json_parse += 1;
        byDefectCategory[a.executionMeta.status] = (byDefectCategory[a.executionMeta.status] || 0) + 1;
      }

      for (const err of a.validationResults.draftErrors) {
        unrecoveredFailuresByLayer[err.layer] += 1;
        byDefectCategory[err.code] = (byDefectCategory[err.code] || 0) + 1;
      }
      for (const warn of a.validationResults.warnings) {
        const code = warn.split(":")[0];
        byDefectCategory[code] = (byDefectCategory[code] || 0) + 1;
      }

      const review =
        a.humanReview || reviewMap.get(`${a.runId}::${a.datasetId}::${a.attemptNumber}`) || null;

      let attemptScore: number | null = null;
      if (review) {
        for (const k of Object.keys(dimBuckets) as Array<keyof DimensionScores>) {
          const val = review.dimensionScores[k];
          if (val !== null && val !== undefined) dimBuckets[k].push(val);
        }
        attemptScore = computeOverallScore(review.dimensionScores).overallScorePercent;
        if (review.hardFails.length > 0) {
          semanticHardFailCount += review.hardFails.length;
          unrecoveredFailuresByLayer.semantic_correctness += review.hardFails.length;
          uniqueFailedItemSet.add(a.datasetId);
          for (const hf of review.hardFails) {
            byDefectCategory[hf.code] = (byDefectCategory[hf.code] || 0) + 1;
          }
        }
      }

      const catEntry = catBuckets.get(a.datasetCategory) || { passRates: [], scores: [] };
      catEntry.passRates.push(a.validationResults.structuralPassRate);
      if (attemptScore !== null) catEntry.scores.push(attemptScore);
      catBuckets.set(a.datasetCategory, catEntry);

      const pmKey = `${a.reproducibility.provider}/${a.reproducibility.model}`;
      const pmEntry = providerBuckets.get(pmKey) || { attempts: 0, tokens: 0, latencies: [] };
      pmEntry.attempts += 1;
      pmEntry.tokens += a.executionMeta.tokenUsage.total;
      pmEntry.latencies.push(a.executionMeta.latencyMs);
      providerBuckets.set(pmKey, pmEntry);

      const pEntry = promptBuckets.get(a.reproducibility.promptVersionHash) || { passRates: [] };
      pEntry.passRates.push(a.validationResults.structuralPassRate);
      promptBuckets.set(a.reproducibility.promptVersionHash, pEntry);
    }

    const byDimension: Record<keyof DimensionScores, number | null> = {
      accuracy: avg(dimBuckets.accuracy),
      completeness: avg(dimBuckets.completeness),
      groundedness: avg(dimBuckets.groundedness),
      relevance: avg(dimBuckets.relevance),
      consistency: avg(dimBuckets.consistency),
      robustness: avg(dimBuckets.robustness)
    };

    const scoreInfo = computeOverallScore(byDimension);

    const itemFailThreshold = Math.max(2, Math.ceil(0.05 * Math.max(1, datasetItemCount)));
    const attemptFailThreshold = Math.max(2, Math.ceil(0.03 * Math.max(1, evaluationAttemptCount)));
    const hardFailReasons: string[] = [];

    if (unrecoveredLayer123ItemSet.size >= itemFailThreshold) {
      hardFailReasons.push(
        `Unrecovered infra/generation/parse failures affected ${unrecoveredLayer123ItemSet.size} unique item(s) (threshold >= ${itemFailThreshold}).`
      );
    }
    if (unrecoveredLayer123Attempts >= attemptFailThreshold) {
      hardFailReasons.push(
        `Unrecovered infra/generation/parse failures occurred in ${unrecoveredLayer123Attempts} attempt(s) (threshold >= ${attemptFailThreshold}).`
      );
    }
    if (semanticHardFailCount > 0) {
      hardFailReasons.push(`${semanticHardFailCount} semantic hard-fail(s) recorded by human review.`);
    }

    const byCategory: EvalReport["byCategory"] = {};
    for (const [cat, data] of catBuckets.entries()) {
      byCategory[cat] = {
        attempts: data.passRates.length,
        avgStructuralPassRate: avg(data.passRates) ?? 0,
        overallScorePercent: avg(data.scores)
      };
    }

    const byProviderModel: EvalReport["byProviderModel"] = {};
    for (const [k, data] of providerBuckets.entries()) {
      byProviderModel[k] = {
        attempts: data.attempts,
        totalTokens: data.tokens,
        avgLatencyMs: Math.round(avg(data.latencies) ?? 0)
      };
    }

    const byPromptVersion: EvalReport["byPromptVersion"] = {};
    for (const [k, data] of promptBuckets.entries()) {
      byPromptVersion[k] = {
        attempts: data.passRates.length,
        avgStructuralPassRate: avg(data.passRates) ?? 0
      };
    }

    return {
      runId: artifacts[0]?.runId || "empty",
      generatedAt: new Date().toISOString(),
      overview: {
        datasetItemCount,
        evaluationAttemptCount,
        overallScorePercent: scoreInfo.overallScorePercent,
        effectiveWeightSum: scoreInfo.effectiveWeightSum,
        dimensionsIncluded: scoreInfo.dimensionsIncluded,
        excludedDimensions: scoreInfo.excludedDimensions,
        nonEquivalenceDisclosure:
          scoreInfo.effectiveWeightSum < 100
            ? `Scores on a ${scoreInfo.effectiveWeightSum}% effective weight basis (Consistency N/A) are not directly equivalent to 100% multi-run scores.`
            : "All 6 dimensions included (100% weight basis).",
        passed: hardFailReasons.length === 0
      },
      hardFailSummary: {
        uniqueFailedItemIds: Array.from(uniqueFailedItemSet).sort(),
        failedAttemptCount,
        infrastructureRetries,
        attemptsRecoveredAfterRetry,
        unrecoveredFailuresByLayer,
        semanticHardFailCount,
        hardFailReasons
      },
      byDimension,
      byCategory,
      byProviderModel,
      byPromptVersion,
      byDefectCategory
    };
  }

  writeReportFiles(reportsDir: string, runId: string, report: EvalReport): void {
    fs.mkdirSync(reportsDir, { recursive: true });
    fs.writeFileSync(path.join(reportsDir, `${runId}.json`), JSON.stringify(report, null, 2), "utf8");
    fs.writeFileSync(path.join(reportsDir, `${runId}.md`), this.renderMarkdown(report), "utf8");
  }

  private renderMarkdown(report: EvalReport): string {
    return [
      `# Phase A Evaluation Report — \`${report.runId}\``,
      "",
      `- **Dataset Items:** ${report.overview.datasetItemCount}`,
      `- **Evaluation Attempts:** ${report.overview.evaluationAttemptCount}`,
      `- **Overall Score:** ${report.overview.overallScorePercent !== null ? `${report.overview.overallScorePercent}%` : "Pending Human Review"} (Effective Weight: ${report.overview.effectiveWeightSum}%)`,
      `- **Status:** ${report.overview.passed ? "PASS" : "HARD-FAIL"}`,
      `- **Disclosure:** ${report.overview.nonEquivalenceDisclosure}`,
      "",
      "## Hard-Fail & Reliability Breakdown",
      `- **Unique Failed Items:** ${report.hardFailSummary.uniqueFailedItemIds.length} (${report.hardFailSummary.uniqueFailedItemIds.join(", ") || "none"})`,
      `- **Failed Attempts:** ${report.hardFailSummary.failedAttemptCount}`,
      `- **Infrastructure Retries:** ${report.hardFailSummary.infrastructureRetries}`,
      `- **Recovered After Retry:** ${report.hardFailSummary.attemptsRecoveredAfterRetry}`,
      `- **Unrecovered Failures by Layer:** ${JSON.stringify(report.hardFailSummary.unrecoveredFailuresByLayer)}`
    ].join("\n");
  }
}
