"use client";

import React from "react";
import { EvalBaselineReport } from "@/lib/aiEvalApi";

const DIMENSION_WEIGHTS: Record<string, number> = {
  accuracy: 25,
  completeness: 20,
  groundedness: 20,
  relevance: 15,
  consistency: 10,
  robustness: 10
};

export function QualityReportTab({ report }: { report: EvalBaselineReport }) {
  return (
    <div className="space-y-6">
      <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] bg-[var(--glass-surface-muted)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-medium uppercase tracking-wider text-[var(--muted)]">
              Overall Quality Score
            </div>
            <div className="mt-1 flex items-baseline gap-3">
              <span className="font-mono text-3xl font-semibold tabular-nums text-[var(--foreground)]">
                {report.overallQuality.overallScorePercent !== null
                  ? `${report.overallQuality.overallScorePercent}%`
                  : "Pending Review"}
              </span>
              {report.reviewCompleteness.baselineReadinessStatus === "INCOMPLETE" && (
                <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-400">
                  Provisional (Incomplete Review)
                </span>
              )}
            </div>
          </div>
          <div className="text-right text-xs text-[var(--muted)]">
            <div>
              Effective Weight:{" "}
              <span className="font-mono font-semibold text-[var(--foreground)]">
                {report.overallQuality.effectiveWeightSum}%
              </span>
            </div>
            <div className="mt-1">
              Included: {report.overallQuality.dimensionsIncluded.join(", ") || "None"}
            </div>
            <div>
              Excluded (N/A): {report.overallQuality.excludedDimensions.join(", ") || "None"}
            </div>
          </div>
        </div>
        <p className="mt-3 border-t border-[var(--glass-border)] pt-2.5 text-xs text-[var(--muted)]">
          Formula: <code className="font-mono">SUM(weight * (score / 5 * 100)) / SUM(available_weights)</code> —{" "}
          {report.overallQuality.nonEquivalenceDisclosure}
        </p>
      </div>

      <section className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-4">
        <h3 className="mb-3 text-sm font-semibold text-[var(--foreground)]">
          Six-Dimension Breakdown
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--glass-border)] text-xs text-[var(--muted)]">
              <tr>
                <th className="py-2 pr-4">Dimension</th>
                <th className="py-2 pr-4">Weight</th>
                <th className="py-2 pr-4">Avg Score (1–5)</th>
                <th className="py-2 pr-4">Dimension %</th>
                <th className="py-2 pr-4">Applicable Reviews</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(report.dimensionBreakdown).map(([dim, info]) => (
                <tr key={dim} className="border-b border-[var(--glass-border)]/60 last:border-0">
                  <td className="py-2.5 pr-4 font-medium capitalize text-[var(--foreground)]">{dim}</td>
                  <td className="py-2.5 pr-4 font-mono tabular-nums text-[var(--muted)]">
                    {DIMENSION_WEIGHTS[dim] ?? 0}%
                  </td>
                  <td className="py-2.5 pr-4 font-mono tabular-nums">
                    {info.averageScore !== null ? info.averageScore : "N/A"}
                  </td>
                  <td className="py-2.5 pr-4 font-mono tabular-nums">
                    {report.overallQuality.dimensionPercentages[dim] !== null &&
                    report.overallQuality.dimensionPercentages[dim] !== undefined
                      ? `${report.overallQuality.dimensionPercentages[dim]}%`
                      : "N/A"}
                  </td>
                  <td className="py-2.5 pr-4 font-mono tabular-nums">{info.applicableReviewCount}</td>
                  <td className="py-2.5 text-xs">
                    {info.naStatus ? (
                      <span
                        className="rounded border border-[var(--glass-border)] px-1.5 py-0.5 text-[var(--muted)]"
                        title="Excluded from numerator & denominator; never treated as 0."
                      >
                        N/A (Excluded)
                      </span>
                    ) : (
                      <span className="text-emerald-400">Scored</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[var(--foreground)]">
            Required Behavior Coverage (EXPLICIT & DERIVED only)
          </h3>
          <div className="flex flex-wrap gap-3 font-mono text-xs tabular-nums text-[var(--muted)]">
            <span>
              Coverage:{" "}
              <strong className="text-[var(--foreground)]">
                {report.requiredBehaviorCoverage.coveragePercent !== null
                  ? `${report.requiredBehaviorCoverage.coveragePercent}%`
                  : "N/A"}
              </strong>
            </span>
            <span>Covered: {report.requiredBehaviorCoverage.covered}</span>
            <span>Partial: {report.requiredBehaviorCoverage.partiallyCovered}</span>
            <span>Not Covered: {report.requiredBehaviorCoverage.notCovered}</span>
            <span>Uncertain: {report.requiredBehaviorCoverage.uncertain}</span>
            <span>Excluded (ASSUMPTION/UNKNOWN): {report.requiredBehaviorCoverage.excludedAssumptionOrUnknown}</span>
          </div>
        </div>

        {report.requiredBehaviorCoverage.rows.length === 0 ? (
          <p className="text-xs text-[var(--muted)]">
            No reviewed behavior coverage records available yet for this run.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--glass-border)] text-[var(--muted)]">
                <tr>
                  <th className="py-2 pr-3">Dataset</th>
                  <th className="py-2 pr-3">Behavior</th>
                  <th className="py-2 pr-3">Epistemic</th>
                  <th className="py-2 pr-3">Severity</th>
                  <th className="py-2 pr-3">Required</th>
                  <th className="py-2 pr-3">Coverage</th>
                  <th className="py-2">Source Evidence</th>
                </tr>
              </thead>
              <tbody>
                {report.requiredBehaviorCoverage.rows.map((row) => (
                  <tr
                    key={`${row.datasetId}-${row.behaviorId}`}
                    className="border-b border-[var(--glass-border)]/60 last:border-0"
                  >
                    <td className="py-2 pr-3 font-mono">{row.datasetId}</td>
                    <td className="py-2 pr-3 font-mono">{row.behaviorId}</td>
                    <td className="py-2 pr-3">{row.epistemicStatus}</td>
                    <td className="py-2 pr-3 uppercase">{row.severity}</td>
                    <td className="py-2 pr-3">{row.required ? "Yes" : "No"}</td>
                    <td className="py-2 pr-3 font-mono">{row.coverageStatus}</td>
                    <td className="py-2 text-[var(--muted)]">
                      {row.sourceRefs.length > 0
                        ? row.sourceRefs.map((s) => `[${s.sourceLabel}] "${s.quote}"`).join("; ")
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
