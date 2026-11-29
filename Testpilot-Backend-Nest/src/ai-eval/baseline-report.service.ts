import { Injectable, NotFoundException } from "@nestjs/common";
import * as fs from "fs";
import * as path from "path";
import {
  DimensionScores,
  EvalArtifact,
  EvaluationRunManifest,
  GoldenDatasetItem,
  GoldenSourceRef
} from "./ai-eval.types";
import { computeCoverageSummary } from "./coverage-and-agreement";
import { loadGoldenDatasetItemById } from "./dataset-loader";
import {
  AdjudicationRecord,
  BehaviorCoverageRecord,
  DefectCategory,
  DefectRecord,
  DefectSeverity,
  HumanReviewRecord
} from "./human-review.types";
import { RootCauseLayer, RootCauseRecord, RootCauseService, RootCauseStatus } from "./root-cause.service";
import { calculateWeightedScore, ScoreCalculationResult } from "./scoring-engine";

export type ComparabilityStatus = "COMPARABLE" | "PARTIALLY_COMPARABLE" | "NOT_COMPARABLE";

export interface BaselineBehaviorRow {
  datasetId: string;
  behaviorId: string;
  epistemicStatus: string;
  severity: string;
  required: boolean;
  coverageStatus: string;
  linkedDraftIds: number[];
  sourceRefs: GoldenSourceRef[];
}

export interface BaselineDefectRow {
  defectId: string;
  datasetId: string;
  requirementCategory: string;
  evaluationRunId: string;
  promptVersionHash: string;
  providerModel: string;
  category: DefectCategory;
  severity: DefectSeverity;
  description: string;
  affectedBehaviorIds: string[];
  affectedDraftIds: number[];
  rootCauseLayer: RootCauseLayer;
  rootCauseStatus: RootCauseStatus;
  evidenceReference: string;
}

export interface BaselineReport {
  reportGeneratedAt: string;
  evaluationRunId: string;
  datasetVersion: string;
  provider: string;
  model: string;
  promptVersionHashes: string[];
  evaluationConfig: EvaluationRunManifest["evaluationConfig"];
  reviewCompleteness: {
    status: "complete" | "incomplete";
    baselineReadinessStatus: "FINALIZED_BASELINE" | "INCOMPLETE";
    totalDatasetItems: number;
    successfullyExecutedItems: number;
    itemsWithCompletedReviews: number;
    itemsAwaitingReview: number;
    itemsRequiringAdjudication: number;
    itemsWithCompletedAdjudication: number;
    reviewCompletenessPercent: number;
    reviewedItemCount: number;
    adjudicatedItemCount: number;
    missingReviewItemIds: string[];
    incompleteRunWarning: string | null;
  };
  overallQuality: ScoreCalculationResult;
  dimensionBreakdown: Record<
    keyof DimensionScores,
    {
      averageScore: number | null;
      applicableReviewCount: number;
      naStatus: boolean;
    }
  >;
  requiredBehaviorCoverage: {
    totalRequiredBehaviors: number;
    covered: number;
    partiallyCovered: number;
    notCovered: number;
    uncertain: number;
    excludedAssumptionOrUnknown: number;
    coveragePercent: number | null;
    rows: BaselineBehaviorRow[];
  };
  defectAnalysis: {
    countingIntegrity: {
      defectRecordCount: number;
      uniqueAffectedDraftCount: number;
      uniqueAffectedBehaviorCount: number;
      uniqueAffectedAttemptCount: number;
      uniqueAffectedDatasetItemCount: number;
      evaluationAttemptCount: number;
    };
    byCategory: Record<string, number>;
    bySeverity: Record<string, number>;
    byDatasetItem: Record<string, number>;
    byAffectedBehavior: Record<string, number>;
    byRequirementType: Record<string, number>;
    byPromptVersion: Record<string, number>;
    byProviderModel: Record<string, number>;
    records: BaselineDefectRow[];
  };
  rootCauseAnalysis: {
    byLayer: Record<string, number>;
    byStatus: Record<string, number>;
    records: RootCauseRecord[];
  };
  limitations: string[];
}

export interface RunComparisonReport {
  comparisonCreatedAt: string;
  comparedRunIds: [string, string];
  comparisonStatus: ComparabilityStatus;
  comparabilityReasons: string[];
  baselineRunId: string;
  candidateRunId: string;
  comparability: {
    status: ComparabilityStatus;
    restrictionReasons: string[];
    consistencyEquivalenceWarning: string | null;
  };
  deltas: {
    overallScoreDelta: number | null;
    dimensionScoreDeltas: Record<keyof DimensionScores, number | null>;
    requiredCoveragePercentDelta: number | null;
    defectCountDelta: number;
    uniqueAffectedItemDelta: number;
  };
  defectTrends: {
    trendEvaluationAllowed: boolean;
    trendWarning: string | null;
    newDefectCategories: string[];
    resolvedDefectCategories: string[];
    persistentDefectCategories: string[];
  };
}

function csvEscape(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvEscape).join(",")];
  for (const row of rows) {
    lines.push(row.map(csvEscape).join(","));
  }
  return lines.join("\n");
}

function avg(nums: number[]): number | null {
  if (!nums.length) return null;
  return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2));
}

@Injectable()
export class BaselineReportService {
  constructor(private readonly rootCauseService: RootCauseService) {}

  listRunIds(runsDir: string): string[] {
    if (!fs.existsSync(runsDir)) return [];
    return fs
      .readdirSync(runsDir)
      .filter((d) => fs.existsSync(path.join(runsDir, d, "manifest.json")))
      .sort()
      .reverse();
  }

  listRunSummaries(params: {
    datasetDir: string;
    runsDir: string;
    reviewsDir: string;
  }): Array<{
    runId: string;
    status: EvaluationRunManifest["status"];
    provider: string;
    model: string;
    promptVersionHashes: string[];
    datasetVersion: string;
    baselineReadinessStatus: "FINALIZED_BASELINE" | "INCOMPLETE";
    overallScorePercent: number | null;
    effectiveWeightSum: number;
    criticalHighDefectCount: number;
    startedAt: string;
    completedAt: string | null;
  }> {
    return this.listRunIds(params.runsDir).map((runId) => {
      const manifest = JSON.parse(
        fs.readFileSync(path.join(params.runsDir, runId, "manifest.json"), "utf8")
      ) as EvaluationRunManifest;
      const report = this.buildBaselineReport({ ...params, runId });
      const criticalHighDefectCount =
        (report.defectAnalysis.bySeverity.CRITICAL || 0) +
        (report.defectAnalysis.bySeverity.HIGH || 0);
      return {
        runId,
        status: manifest.status,
        provider: manifest.provider,
        model: manifest.model,
        promptVersionHashes: report.promptVersionHashes,
        datasetVersion: manifest.datasetVersion,
        baselineReadinessStatus: report.reviewCompleteness.baselineReadinessStatus,
        overallScorePercent: report.overallQuality.overallScorePercent,
        effectiveWeightSum: report.overallQuality.effectiveWeightSum,
        criticalHighDefectCount,
        startedAt: manifest.startedAt,
        completedAt: manifest.completedAt
      };
    });
  }

  getRunArtifacts(runsDir: string, runId: string): {
    manifest: EvaluationRunManifest;
    attempts: EvalArtifact[];
  } {
    const runDir = path.join(runsDir, runId);
    const manifestPath = path.join(runDir, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
      throw new NotFoundException(`Evaluation run "${runId}" not found.`);
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as EvaluationRunManifest;
    const attempts: EvalArtifact[] = [];
    for (const entry of manifest.artifacts) {
      const fullPath = path.join(runDir, entry.relativePath);
      if (fs.existsSync(fullPath)) {
        attempts.push(JSON.parse(fs.readFileSync(fullPath, "utf8")) as EvalArtifact);
      }
    }
    return { manifest, attempts };
  }

  buildBaselineReport(params: {
    datasetDir: string;
    runsDir: string;
    reviewsDir: string;
    runId: string;
  }): BaselineReport {
    const runDir = path.join(params.runsDir, params.runId);
    const manifestPath = path.join(runDir, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
      throw new NotFoundException(`Evaluation run "${params.runId}" not found.`);
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as EvaluationRunManifest;
    const artifacts: EvalArtifact[] = [];
    for (const entry of manifest.artifacts) {
      const full = path.join(runDir, entry.relativePath);
      if (fs.existsSync(full)) {
        artifacts.push(JSON.parse(fs.readFileSync(full, "utf8")) as EvalArtifact);
      }
    }

    const promptHashes = Array.from(
      new Set(
        artifacts
          .map((a) => a.reproducibility.promptVersionHash)
          .filter((h) => h && h !== "unavailable")
      )
    );

    const dimBuckets: Record<keyof DimensionScores, number[]> = {
      accuracy: [],
      completeness: [],
      groundedness: [],
      relevance: [],
      consistency: [],
      robustness: []
    };

    const missingReviewItemIds: string[] = [];
    let successfullyExecutedItems = 0;
    let reviewedItemCount = 0;
    let adjudicatedItemCount = 0;
    let itemsRequiringAdjudication = 0;

    let totalRequired = 0;
    let covered = 0;
    let partiallyCovered = 0;
    let notCovered = 0;
    let uncertain = 0;
    let excludedAssumptionOrUnknown = 0;
    const behaviorRows: BaselineBehaviorRow[] = [];

    const defectRows: BaselineDefectRow[] = [];
    const rootCauseRecords: RootCauseRecord[] = [];
    const uniqueDraftKeys = new Set<string>();
    const uniqueBehaviorKeys = new Set<string>();
    const uniqueAttemptKeys = new Set<string>();
    const uniqueItemIds = new Set<string>();
    let hasUnlinkedAttemptDefect = false;

    const byCategory: Record<string, number> = {};
    const bySeverity: Record<string, number> = {};
    const byDatasetItem: Record<string, number> = {};
    const byAffectedBehavior: Record<string, number> = {};
    const byRequirementType: Record<string, number> = {};
    const byPromptVersion: Record<string, number> = {};
    const byProviderModel: Record<string, number> = {};
    const rcByLayer: Record<string, number> = {};
    const rcByStatus: Record<string, number> = {};

    for (const datasetId of manifest.datasetItemIds) {
      const item: GoldenDatasetItem = loadGoldenDatasetItemById(params.datasetDir, datasetId);
      const itemArtifacts = artifacts.filter((a) => a.datasetId === datasetId);
      if (itemArtifacts.length > 0 && itemArtifacts.every((a) => a.executionMeta.status === "success")) {
        successfullyExecutedItems += 1;
      }
      const promptHash = itemArtifacts[0]?.reproducibility.promptVersionHash || "unavailable";
      const providerModel = `${manifest.provider}/${manifest.model}`;

      const adjPath = path.join(params.reviewsDir, params.runId, datasetId, "adjudication.json");
      const revDir = path.join(params.reviewsDir, params.runId, datasetId, "reviews");
      const submittedReviews: HumanReviewRecord[] = fs.existsSync(revDir)
        ? fs
            .readdirSync(revDir)
            .filter((f) => f.endsWith(".json"))
            .sort()
            .map((f) => JSON.parse(fs.readFileSync(path.join(revDir, f), "utf8")) as HumanReviewRecord)
            .filter((r) => r.reviewStatus === "submitted")
        : [];

      let authoritativeScores: DimensionScores | null = null;
      let authoritativeDefects: DefectRecord[] = [];
      let authoritativeCoverage: BehaviorCoverageRecord[] = [];

      if (fs.existsSync(adjPath)) {
        const adj = JSON.parse(fs.readFileSync(adjPath, "utf8")) as AdjudicationRecord;
        adjudicatedItemCount += 1;
        reviewedItemCount += 1;
        authoritativeScores = adj.adjudicatedScores;
        authoritativeDefects = adj.finalDefects;
        authoritativeCoverage = adj.finalBehaviorCoverage;
      } else if (submittedReviews.length === 1) {
        reviewedItemCount += 1;
        authoritativeScores = submittedReviews[0].dimensionScores;
        authoritativeDefects = submittedReviews[0].defects;
        authoritativeCoverage = submittedReviews[0].behaviorCoverage;
      } else if (submittedReviews.length >= 2) {
        // Dual reviews exist without adjudication: mark missing adjudication rather than auto-averaging.
        itemsRequiringAdjudication += 1;
        missingReviewItemIds.push(`${datasetId} (awaiting adjudication)`);
      } else {
        missingReviewItemIds.push(datasetId);
      }

      if (authoritativeScores) {
        for (const dim of Object.keys(dimBuckets) as Array<keyof DimensionScores>) {
          const val = authoritativeScores[dim];
          if (val !== null && val !== undefined) {
            dimBuckets[dim].push(val);
          }
        }
      }

      if (authoritativeCoverage.length > 0) {
        const cov = computeCoverageSummary(item, authoritativeCoverage);
        totalRequired += cov.totalRequiredBehaviors;
        covered += cov.coveredCount;
        partiallyCovered += cov.partiallyCoveredCount;
        notCovered += cov.notCoveredCount;
        uncertain += cov.uncertainCount;
        excludedAssumptionOrUnknown += cov.excludedAssumptionOrUnknownCount;

        const covById = new Map(authoritativeCoverage.map((c) => [c.behaviorId, c]));
        for (const eb of item.expectedBehaviors) {
          const rec = covById.get(eb.behaviorId);
          behaviorRows.push({
            datasetId,
            behaviorId: eb.behaviorId,
            epistemicStatus: eb.epistemicStatus,
            severity: eb.severity,
            required: eb.required,
            coverageStatus: rec?.coverageStatus ?? (eb.required ? "NOT_COVERED" : "EXCLUDED"),
            linkedDraftIds: rec?.linkedDraftIds ?? [],
            sourceRefs: eb.sourceRefs ?? []
          });
        }
      }

      const itemRootCauses = this.rootCauseService.listRootCauses(
        params.reviewsDir,
        params.runId,
        datasetId
      );
      for (const rc of itemRootCauses) rootCauseRecords.push(rc);

      for (const d of authoritativeDefects) {
        const resolvedRc = this.rootCauseService.resolveForDefect(
          itemRootCauses,
          d,
          params.runId,
          datasetId
        );
        defectRows.push({
          defectId: d.defectId,
          datasetId,
          requirementCategory: item.category,
          evaluationRunId: params.runId,
          promptVersionHash: promptHash,
          providerModel,
          category: d.category,
          severity: d.severity,
          description: d.description,
          affectedBehaviorIds: d.affectedBehaviorIds || [],
          affectedDraftIds: d.affectedDraftIds || [],
          rootCauseLayer: resolvedRc.layer,
          rootCauseStatus: resolvedRc.status,
          evidenceReference: d.evidenceReference
        });

        uniqueItemIds.add(datasetId);
        if (Array.isArray(d.affectedAttemptNumbers) && d.affectedAttemptNumbers.length > 0) {
          for (const attNum of d.affectedAttemptNumbers) {
            uniqueAttemptKeys.add(`${datasetId}::attempt::${attNum}`);
          }
        } else {
          hasUnlinkedAttemptDefect = true;
        }
        for (const draftIdx of d.affectedDraftIds || []) {
          uniqueDraftKeys.add(`${datasetId}::draft::${draftIdx}`);
        }
        for (const bId of d.affectedBehaviorIds || []) {
          uniqueBehaviorKeys.add(`${datasetId}::${bId}`);
          byAffectedBehavior[`${datasetId}:${bId}`] =
            (byAffectedBehavior[`${datasetId}:${bId}`] || 0) + 1;
        }

        byCategory[d.category] = (byCategory[d.category] || 0) + 1;
        bySeverity[d.severity] = (bySeverity[d.severity] || 0) + 1;
        byDatasetItem[datasetId] = (byDatasetItem[datasetId] || 0) + 1;
        byRequirementType[item.category] = (byRequirementType[item.category] || 0) + 1;
        byPromptVersion[promptHash] = (byPromptVersion[promptHash] || 0) + 1;
        byProviderModel[providerModel] = (byProviderModel[providerModel] || 0) + 1;
        rcByLayer[resolvedRc.layer] = (rcByLayer[resolvedRc.layer] || 0) + 1;
        rcByStatus[resolvedRc.status] = (rcByStatus[resolvedRc.status] || 0) + 1;
      }
    }

    const avgDimensionScores: Record<keyof DimensionScores, number | null> = {
      accuracy: avg(dimBuckets.accuracy),
      completeness: avg(dimBuckets.completeness),
      groundedness: avg(dimBuckets.groundedness),
      relevance: avg(dimBuckets.relevance),
      consistency: avg(dimBuckets.consistency),
      robustness: avg(dimBuckets.robustness)
    };

    const overallQuality = calculateWeightedScore(avgDimensionScores);

    const dimensionBreakdown = {} as BaselineReport["dimensionBreakdown"];
    for (const dim of Object.keys(dimBuckets) as Array<keyof DimensionScores>) {
      dimensionBreakdown[dim] = {
        averageScore: avgDimensionScores[dim],
        applicableReviewCount: dimBuckets[dim].length,
        naStatus: avgDimensionScores[dim] === null
      };
    }

    const coveragePercent =
      totalRequired > 0
        ? Number((((covered + 0.5 * partiallyCovered) / totalRequired) * 100).toFixed(2))
        : null;

    const totalDatasetItems = manifest.datasetItemIds.length;
    const itemsAwaitingReview = Math.max(0, totalDatasetItems - reviewedItemCount - itemsRequiringAdjudication);
    const reviewCompletenessPercent =
      totalDatasetItems > 0 ? Number(((reviewedItemCount / totalDatasetItems) * 100).toFixed(2)) : 0;
    const isComplete = missingReviewItemIds.length === 0 && manifest.status === "completed";
    const baselineReadinessStatus = isComplete ? "FINALIZED_BASELINE" : "INCOMPLETE";
    const incompleteRunWarning = !isComplete
      ? `Evaluation run is incomplete (${reviewedItemCount}/${totalDatasetItems} reviewed, status=${manifest.status}). Missing items: ${missingReviewItemIds.join(", ") || "none"}.`
      : null;

    const limitations: string[] = [];
    if (manifest.repetitionCount < 3) {
      limitations.push(
        `Consistency is N/A because repetitionCount=${manifest.repetitionCount} (< 3).`
      );
    }
    if (incompleteRunWarning) limitations.push(incompleteRunWarning);
    if (hasUnlinkedAttemptDefect) {
      limitations.push("Some defect records lack explicit affectedAttemptNumbers; uniqueAffectedAttemptCount reflects only defects with explicit attempt linkage.");
    }
    if (manifest.datasetItemIds.length <= 3) {
      limitations.push("Pilot dataset size (<= 3 items) is too small for statistical generalization.");
    }

    return {
      reportGeneratedAt: new Date().toISOString(),
      evaluationRunId: params.runId,
      datasetVersion: manifest.datasetVersion,
      provider: manifest.provider,
      model: manifest.model,
      promptVersionHashes: promptHashes,
      evaluationConfig: manifest.evaluationConfig,
      reviewCompleteness: {
        status: isComplete ? "complete" : "incomplete",
        baselineReadinessStatus,
        totalDatasetItems,
        successfullyExecutedItems,
        itemsWithCompletedReviews: reviewedItemCount,
        itemsAwaitingReview,
        itemsRequiringAdjudication,
        itemsWithCompletedAdjudication: adjudicatedItemCount,
        reviewCompletenessPercent,
        reviewedItemCount,
        adjudicatedItemCount,
        missingReviewItemIds,
        incompleteRunWarning
      },
      overallQuality,
      dimensionBreakdown,
      requiredBehaviorCoverage: {
        totalRequiredBehaviors: totalRequired,
        covered,
        partiallyCovered,
        notCovered,
        uncertain,
        excludedAssumptionOrUnknown,
        coveragePercent,
        rows: behaviorRows
      },
      defectAnalysis: {
        countingIntegrity: {
          defectRecordCount: defectRows.length,
          uniqueAffectedDraftCount: uniqueDraftKeys.size,
          uniqueAffectedBehaviorCount: uniqueBehaviorKeys.size,
          uniqueAffectedAttemptCount: uniqueAttemptKeys.size,
          uniqueAffectedDatasetItemCount: uniqueItemIds.size,
          evaluationAttemptCount: manifest.accounting.evaluationAttemptCount
        },
        byCategory,
        bySeverity,
        byDatasetItem,
        byAffectedBehavior,
        byRequirementType,
        byPromptVersion,
        byProviderModel,
        records: defectRows
      },
      rootCauseAnalysis: {
        byLayer: rcByLayer,
        byStatus: rcByStatus,
        records: rootCauseRecords
      },
      limitations
    };
  }

  compareRuns(params: {
    datasetDir: string;
    runsDir: string;
    reviewsDir: string;
    baselineRunId: string;
    candidateRunId: string;
  }): RunComparisonReport {
    const baseManifest = JSON.parse(
      fs.readFileSync(path.join(params.runsDir, params.baselineRunId, "manifest.json"), "utf8")
    ) as EvaluationRunManifest;
    const candManifest = JSON.parse(
      fs.readFileSync(path.join(params.runsDir, params.candidateRunId, "manifest.json"), "utf8")
    ) as EvaluationRunManifest;

    const baseReport = this.buildBaselineReport({
      datasetDir: params.datasetDir,
      runsDir: params.runsDir,
      reviewsDir: params.reviewsDir,
      runId: params.baselineRunId
    });
    const candReport = this.buildBaselineReport({
      datasetDir: params.datasetDir,
      runsDir: params.runsDir,
      reviewsDir: params.reviewsDir,
      runId: params.candidateRunId
    });

    const restrictionReasons: string[] = [];
    let status: ComparabilityStatus = "COMPARABLE";

    if (baseManifest.datasetVersion !== candManifest.datasetVersion) {
      status = "NOT_COMPARABLE";
      restrictionReasons.push(
        `Dataset version differs (${baseManifest.datasetVersion} vs ${candManifest.datasetVersion}).`
      );
    }
    if (
      JSON.stringify([...baseManifest.datasetItemIds].sort()) !==
      JSON.stringify([...candManifest.datasetItemIds].sort())
    ) {
      status = "NOT_COMPARABLE";
      restrictionReasons.push("Evaluated datasetItemIds do not match.");
    }
    if (
      baseManifest.evaluationConfig.outputSchemaVersion !==
      candManifest.evaluationConfig.outputSchemaVersion
    ) {
      status = "NOT_COMPARABLE";
      restrictionReasons.push("Output schema version differs.");
    }

    if (
      baseReport.reviewCompleteness.status !== "complete" ||
      candReport.reviewCompleteness.status !== "complete"
    ) {
      if (status === "COMPARABLE") status = "PARTIALLY_COMPARABLE";
      restrictionReasons.push("One or both runs have incomplete human reviews.");
    }
    if (baseManifest.repetitionCount !== candManifest.repetitionCount) {
      if (status === "COMPARABLE") status = "PARTIALLY_COMPARABLE";
      restrictionReasons.push(
        `Repetition count differs (k=${baseManifest.repetitionCount} vs k=${candManifest.repetitionCount}).`
      );
    }
    if (
      baseReport.overallQuality.effectiveWeightSum !==
      candReport.overallQuality.effectiveWeightSum
    ) {
      if (status === "COMPARABLE") status = "PARTIALLY_COMPARABLE";
      restrictionReasons.push(
        `Effective weight basis differs (${baseReport.overallQuality.effectiveWeightSum}% vs ${candReport.overallQuality.effectiveWeightSum}%).`
      );
    }

    const consistencyEquivalenceWarning =
      baseReport.overallQuality.effectiveWeightSum !==
      candReport.overallQuality.effectiveWeightSum
        ? "Cannot directly compare a single-run Consistency N/A (90% weight) score against a multi-run (100% weight) score."
        : null;

    const dimensionScoreDeltas = {} as Record<keyof DimensionScores, number | null>;
    for (const dim of Object.keys(baseReport.dimensionBreakdown) as Array<keyof DimensionScores>) {
      const a = baseReport.dimensionBreakdown[dim].averageScore;
      const b = candReport.dimensionBreakdown[dim].averageScore;
      dimensionScoreDeltas[dim] = a !== null && b !== null ? Number((b - a).toFixed(2)) : null;
    }

    const overallScoreDelta =
      baseReport.overallQuality.overallScorePercent !== null &&
      candReport.overallQuality.overallScorePercent !== null
        ? Number(
            (
              candReport.overallQuality.overallScorePercent -
              baseReport.overallQuality.overallScorePercent
            ).toFixed(2)
          )
        : null;

    const requiredCoveragePercentDelta =
      baseReport.requiredBehaviorCoverage.coveragePercent !== null &&
      candReport.requiredBehaviorCoverage.coveragePercent !== null
        ? Number(
            (
              candReport.requiredBehaviorCoverage.coveragePercent -
              baseReport.requiredBehaviorCoverage.coveragePercent
            ).toFixed(2)
          )
        : null;

    const trendEvaluationAllowed =
      baseReport.reviewCompleteness.reviewedItemCount > 0 &&
      candReport.reviewCompleteness.reviewedItemCount > 0;

    const baseCats = new Set(Object.keys(baseReport.defectAnalysis.byCategory));
    const candCats = new Set(Object.keys(candReport.defectAnalysis.byCategory));

    return {
      comparisonCreatedAt: new Date().toISOString(),
      comparedRunIds: [params.baselineRunId, params.candidateRunId],
      comparisonStatus: status,
      comparabilityReasons: restrictionReasons,
      baselineRunId: params.baselineRunId,
      candidateRunId: params.candidateRunId,
      comparability: {
        status,
        restrictionReasons,
        consistencyEquivalenceWarning
      },
      deltas: {
        overallScoreDelta,
        dimensionScoreDeltas,
        requiredCoveragePercentDelta,
        defectCountDelta:
          candReport.defectAnalysis.countingIntegrity.defectRecordCount -
          baseReport.defectAnalysis.countingIntegrity.defectRecordCount,
        uniqueAffectedItemDelta:
          candReport.defectAnalysis.countingIntegrity.uniqueAffectedDatasetItemCount -
          baseReport.defectAnalysis.countingIntegrity.uniqueAffectedDatasetItemCount
      },
      defectTrends: {
        trendEvaluationAllowed,
        trendWarning: trendEvaluationAllowed
          ? null
          : "Cannot claim defects are resolved when one or both runs lack human reviews.",
        newDefectCategories: trendEvaluationAllowed
          ? [...candCats].filter((c) => !baseCats.has(c))
          : [],
        resolvedDefectCategories: trendEvaluationAllowed
          ? [...baseCats].filter((c) => !candCats.has(c))
          : [],
        persistentDefectCategories: trendEvaluationAllowed
          ? [...baseCats].filter((c) => candCats.has(c))
          : []
      }
    };
  }

  exportJson(report: BaselineReport): string {
    return JSON.stringify(report, null, 2);
  }

  exportCsvBundle(
    report: BaselineReport,
    comparison?: RunComparisonReport
  ): {
    dimensionScoresCsv: string;
    behaviorCoverageCsv: string;
    defectsCsv: string;
    runComparisonCsv: string;
  } {
    const dimensionScoresCsv = toCsv(
      ["evaluationRunId", "dimension", "averageScore", "applicableReviewCount", "naStatus"],
      Object.entries(report.dimensionBreakdown).map(([dim, info]) => [
        report.evaluationRunId,
        dim,
        info.averageScore ?? "N/A",
        info.applicableReviewCount,
        info.naStatus
      ])
    );

    const behaviorCoverageCsv = toCsv(
      ["datasetId", "behaviorId", "epistemicStatus", "severity", "required", "coverageStatus", "linkedDraftIds"],
      report.requiredBehaviorCoverage.rows.map((r) => [
        r.datasetId,
        r.behaviorId,
        r.epistemicStatus,
        r.severity,
        r.required,
        r.coverageStatus,
        r.linkedDraftIds.join(";")
      ])
    );

    const defectsCsv = toCsv(
      [
        "defectId",
        "datasetId",
        "requirementCategory",
        "category",
        "severity",
        "rootCauseLayer",
        "rootCauseStatus",
        "affectedBehaviorIds",
        "affectedDraftIds",
        "description"
      ],
      report.defectAnalysis.records.map((d) => [
        d.defectId,
        d.datasetId,
        d.requirementCategory,
        d.category,
        d.severity,
        d.rootCauseLayer,
        d.rootCauseStatus,
        d.affectedBehaviorIds.join(";"),
        d.affectedDraftIds.join(";"),
        d.description
      ])
    );

    const runComparisonCsv = comparison
      ? toCsv(
          ["baselineRunId", "candidateRunId", "comparabilityStatus", "overallScoreDelta", "requiredCoverageDelta", "defectCountDelta", "restrictionReasons"],
          [
            [
              comparison.baselineRunId,
              comparison.candidateRunId,
              comparison.comparability.status,
              comparison.deltas.overallScoreDelta ?? "N/A",
              comparison.deltas.requiredCoveragePercentDelta ?? "N/A",
              comparison.deltas.defectCountDelta,
              comparison.comparability.restrictionReasons.join(" | ")
            ]
          ]
        )
      : toCsv(
          ["baselineRunId", "candidateRunId", "comparabilityStatus", "overallScoreDelta", "requiredCoverageDelta", "defectCountDelta", "restrictionReasons"],
          []
        );

    return { dimensionScoresCsv, behaviorCoverageCsv, defectsCsv, runComparisonCsv };
  }

  exportMarkdown(report: BaselineReport, comparison?: RunComparisonReport): string {
    const lines = [
      `# TestPilot AI Baseline Evaluation Report — \`${report.evaluationRunId}\``,
      "",
      "## 1. Executive Summary",
      `- **Overall Quality Score:** ${report.overallQuality.overallScorePercent !== null ? `${report.overallQuality.overallScorePercent}%` : "Pending Review"} (Effective Weight: ${report.overallQuality.effectiveWeightSum}%)`,
      `- **Review Completeness:** ${report.reviewCompleteness.status} (${report.reviewCompleteness.reviewedItemCount}/${report.reviewCompleteness.totalDatasetItems} reviewed, ${report.reviewCompleteness.adjudicatedItemCount} adjudicated)`,
      `- **Disclosure:** ${report.overallQuality.nonEquivalenceDisclosure}`,
      "",
      "## 2. Evaluation Scope & Configuration",
      `- **Provider / Model:** ${report.provider} / ${report.model}`,
      `- **Dataset Version:** ${report.datasetVersion}`,
      `- **Prompt Hashes:** ${report.promptVersionHashes.join(", ") || "unavailable"}`,
      `- **Output Schema:** ${report.evaluationConfig.outputSchemaVersion}`,
      "",
      "## 3. Overall Quality Score & 4. Dimension Breakdown",
      "| Dimension | Avg Score (1-5) | Applicable Reviews | N/A |",
      "|---|---:|---:|---|",
      ...Object.entries(report.dimensionBreakdown).map(
        ([dim, info]) =>
          `| ${dim} | ${info.averageScore ?? "N/A"} | ${info.applicableReviewCount} | ${info.naStatus} |`
      ),
      "",
      "## 5. Required Behavior Coverage",
      `- **Total Required (EXPLICIT + DERIVED):** ${report.requiredBehaviorCoverage.totalRequiredBehaviors}`,
      `- **Covered:** ${report.requiredBehaviorCoverage.covered} | **Partially Covered:** ${report.requiredBehaviorCoverage.partiallyCovered} | **Not Covered:** ${report.requiredBehaviorCoverage.notCovered} | **Uncertain:** ${report.requiredBehaviorCoverage.uncertain}`,
      `- **Excluded (ASSUMPTION + UNKNOWN):** ${report.requiredBehaviorCoverage.excludedAssumptionOrUnknown}`,
      `- **Required Coverage %:** ${report.requiredBehaviorCoverage.coveragePercent !== null ? `${report.requiredBehaviorCoverage.coveragePercent}%` : "N/A"}`,
      "",
      "## 6. Defect Analysis",
      `- **Defect Records:** ${report.defectAnalysis.countingIntegrity.defectRecordCount}`,
      `- **Unique Affected Drafts:** ${report.defectAnalysis.countingIntegrity.uniqueAffectedDraftCount}`,
      `- **Unique Affected Behaviors:** ${report.defectAnalysis.countingIntegrity.uniqueAffectedBehaviorCount}`,
      `- **Unique Affected Dataset Items:** ${report.defectAnalysis.countingIntegrity.uniqueAffectedDatasetItemCount}`,
      `- **By Category:** ${JSON.stringify(report.defectAnalysis.byCategory)}`,
      `- **By Severity:** ${JSON.stringify(report.defectAnalysis.bySeverity)}`,
      "",
      "## 7. Root Cause Analysis",
      `- **By Layer:** ${JSON.stringify(report.rootCauseAnalysis.byLayer)}`,
      `- **By Status:** ${JSON.stringify(report.rootCauseAnalysis.byStatus)}`,
      ""
    ];

    if (comparison) {
      lines.push(
        "## 8. Run Comparison",
        `- **Baseline vs Candidate:** \`${comparison.baselineRunId}\` vs \`${comparison.candidateRunId}\``,
        `- **Comparability:** ${comparison.comparability.status}`,
        `- **Overall Score Delta:** ${comparison.deltas.overallScoreDelta ?? "N/A"}`,
        `- **Restrictions:** ${comparison.comparability.restrictionReasons.join("; ") || "None"}`,
        ""
      );
    }

    lines.push(
      "## 9. Limitations & Recommendations",
      ...(report.limitations.length ? report.limitations.map((l) => `- ${l}`) : ["- None."])
    );

    return lines.join("\n");
  }
}
