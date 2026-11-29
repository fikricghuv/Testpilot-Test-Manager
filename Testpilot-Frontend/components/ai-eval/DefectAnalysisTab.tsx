"use client";

import React, { useMemo, useState } from "react";
import { EvalBaselineReport, EvalDefectRow } from "@/lib/aiEvalApi";
import { DefectDetailDrawer } from "./DefectDetailDrawer";

export function DefectAnalysisTab({
  report,
  onRefresh
}: {
  report: EvalBaselineReport;
  onRefresh: () => void;
}) {
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [severityFilter, setSeverityFilter] = useState("ALL");
  const [itemFilter, setItemFilter] = useState("ALL");
  const [activeDefect, setActiveDefect] = useState<EvalDefectRow | null>(null);

  const ci = report.defectAnalysis.countingIntegrity;

  const filtered = useMemo(() => {
    return report.defectAnalysis.records.filter((d) => {
      if (categoryFilter !== "ALL" && d.category !== categoryFilter) return false;
      if (severityFilter !== "ALL" && d.severity !== severityFilter) return false;
      if (itemFilter !== "ALL" && d.datasetId !== itemFilter) return false;
      return true;
    });
  }, [report.defectAnalysis.records, categoryFilter, severityFilter, itemFilter]);

  const categories = Object.keys(report.defectAnalysis.byCategory);
  const items = Object.keys(report.defectAnalysis.byDatasetItem);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-3">
          <div className="text-[11px] text-[var(--muted)]">Defect Records</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{ci.defectRecordCount}</div>
        </div>
        <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-3">
          <div className="text-[11px] text-[var(--muted)]">Unique Affected Drafts</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{ci.uniqueAffectedDraftCount}</div>
        </div>
        <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-3">
          <div className="text-[11px] text-[var(--muted)]">Unique Affected Behaviors</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{ci.uniqueAffectedBehaviorCount}</div>
        </div>
        <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-3">
          <div className="text-[11px] text-[var(--muted)]">Unique Affected Attempts</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{ci.uniqueAffectedAttemptCount}</div>
        </div>
        <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-3">
          <div className="text-[11px] text-[var(--muted)]">Unique Affected Items</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{ci.uniqueAffectedDatasetItemCount}</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded border border-[var(--glass-border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
        >
          <option value="ALL">All Categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          className="rounded border border-[var(--glass-border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
        >
          <option value="ALL">All Severities</option>
          {["CRITICAL", "HIGH", "MEDIUM", "LOW"].map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select
          value={itemFilter}
          onChange={(e) => setItemFilter(e.target.value)}
          className="rounded border border-[var(--glass-border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
        >
          <option value="ALL">All Dataset Items</option>
          {items.map((i) => (
            <option key={i} value={i}>{i}</option>
          ))}
        </select>
      </div>

      {report.reviewCompleteness.itemsWithCompletedReviews === 0 ? (
        <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-6 text-center text-xs text-[var(--muted)]">
          No human reviews submitted yet. Defects cannot be reported until human evaluation is completed.
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-[var(--radius-card)] border border-[var(--glass-border)] p-6 text-center text-xs text-[var(--muted)]">
          0 defects recorded matching the current filters across reviewed items.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[var(--radius-card)] border border-[var(--glass-border)]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--glass-border)] bg-[var(--glass-surface-muted)] text-[var(--muted)]">
              <tr>
                <th className="px-3 py-2.5">Defect ID</th>
                <th className="px-3 py-2.5">Item</th>
                <th className="px-3 py-2.5">Category</th>
                <th className="px-3 py-2.5">Severity</th>
                <th className="px-3 py-2.5">Root Cause</th>
                <th className="px-3 py-2.5">Description</th>
                <th className="px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((d) => (
                <tr key={d.defectId} className="border-b border-[var(--glass-border)]/60 last:border-0">
                  <td className="px-3 py-2.5 font-mono">{d.defectId}</td>
                  <td className="px-3 py-2.5 font-mono">{d.datasetId}</td>
                  <td className="px-3 py-2.5">{d.category}</td>
                  <td className="px-3 py-2.5 font-semibold">{d.severity}</td>
                  <td className="px-3 py-2.5">
                    {d.rootCauseLayer} <span className="text-[var(--muted)]">({d.rootCauseStatus})</span>
                  </td>
                  <td className="px-3 py-2.5 text-[var(--muted)]">{d.description}</td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => setActiveDefect(d)}
                      className="rounded border border-[var(--glass-border)] px-2 py-1 text-[11px] hover:bg-[var(--glass-surface-muted)]"
                    >
                      Inspect / Classify
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeDefect && (
        <DefectDetailDrawer
          runId={report.evaluationRunId}
          defect={activeDefect}
          rootCauseRecord={
            report.rootCauseAnalysis.records.find((r) => r.defectId === activeDefect.defectId) || null
          }
          onClose={() => setActiveDefect(null)}
          onUpdated={() => {
            setActiveDefect(null);
            onRefresh();
          }}
        />
      )}
    </div>
  );
}
