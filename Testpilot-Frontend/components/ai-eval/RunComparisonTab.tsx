"use client";

import React, { useState } from "react";
import { EvalRunComparison, EvalRunSummary, fetchEvalComparison } from "@/lib/aiEvalApi";

export function RunComparisonTab({
  currentRunId,
  allRuns
}: {
  currentRunId: string;
  allRuns: EvalRunSummary[];
}) {
  const [baselineRunId, setBaselineRunId] = useState("");
  const [comparison, setComparison] = useState<EvalRunComparison | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const otherRuns = allRuns.filter((r) => r.runId !== currentRunId);

  const handleCompare = async () => {
    if (!baselineRunId) return;
    setLoading(true);
    setError(null);
    try {
      setComparison(await fetchEvalComparison(baselineRunId, currentRunId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to compare runs");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] border border-[var(--glass-border)] p-4">
        <span className="text-xs text-[var(--muted)]">Compare current run against baseline:</span>
        <select
          value={baselineRunId}
          onChange={(e) => setBaselineRunId(e.target.value)}
          className="rounded border border-[var(--glass-border)] bg-[var(--surface)] px-3 py-1.5 text-xs"
        >
          <option value="">Select baseline run…</option>
          {otherRuns.map((r) => (
            <option key={r.runId} value={r.runId}>
              {r.runId} ({r.provider}/{r.model})
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!baselineRunId || loading}
          onClick={handleCompare}
          className="rounded border border-[var(--glass-border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--glass-surface-muted)] disabled:opacity-50"
        >
          {loading ? "Comparing…" : "Compare Runs"}
        </button>
      </div>

      {error && <div className="text-xs text-red-400">{error}</div>}

      {comparison && (
        <div className="space-y-4">
          <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-4">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                Comparability Gate
              </div>
              <span
                className={`rounded border px-2 py-0.5 font-mono text-xs ${
                  comparison.comparisonStatus === "COMPARABLE"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                    : comparison.comparisonStatus === "PARTIALLY_COMPARABLE"
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                    : "border-red-500/40 bg-red-500/10 text-red-300"
                }`}
              >
                {comparison.comparisonStatus}
              </span>
            </div>

            {comparison.comparabilityReasons.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-[var(--muted)]">
                {comparison.comparabilityReasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}

            {comparison.comparability.consistencyEquivalenceWarning && (
              <p className="mt-2 text-xs text-amber-300">
                {comparison.comparability.consistencyEquivalenceWarning}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-3">
              <div className="text-[11px] text-[var(--muted)]">Overall Score Delta</div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums">
                {comparison.comparisonStatus === "NOT_COMPARABLE"
                  ? "Restricted"
                  : comparison.deltas.overallScoreDelta ?? "N/A"}
              </div>
            </div>
            <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-3">
              <div className="text-[11px] text-[var(--muted)]">Required Coverage Delta</div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums">
                {comparison.comparisonStatus === "NOT_COMPARABLE"
                  ? "Restricted"
                  : comparison.deltas.requiredCoveragePercentDelta ?? "N/A"}
              </div>
            </div>
            <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-3">
              <div className="text-[11px] text-[var(--muted)]">Defect Count Delta</div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums">
                {comparison.deltas.defectCountDelta}
              </div>
            </div>
            <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-3">
              <div className="text-[11px] text-[var(--muted)]">Affected Item Delta</div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums">
                {comparison.deltas.uniqueAffectedItemDelta}
              </div>
            </div>
          </div>

          <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-4 text-xs">
            <div className="mb-2 font-semibold text-[var(--muted)]">Defect Trends</div>
            {comparison.defectTrends.trendWarning ? (
              <p className="text-amber-300">{comparison.defectTrends.trendWarning}</p>
            ) : (
              <div className="space-y-1">
                <div>New Categories: {comparison.defectTrends.newDefectCategories.join(", ") || "None"}</div>
                <div>Resolved Categories: {comparison.defectTrends.resolvedDefectCategories.join(", ") || "None"}</div>
                <div>Persistent Categories: {comparison.defectTrends.persistentDefectCategories.join(", ") || "None"}</div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
