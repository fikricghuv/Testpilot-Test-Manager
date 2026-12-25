"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import React, { useCallback, useEffect, useState } from "react";
import { IconDownload, IconFileCode } from "@tabler/icons-react";
import { ArtifactInspectorModal } from "@/components/ai-eval/ArtifactInspectorModal";
import { DefectAnalysisTab } from "@/components/ai-eval/DefectAnalysisTab";
import { QualityReportTab } from "@/components/ai-eval/QualityReportTab";
import { RunComparisonTab } from "@/components/ai-eval/RunComparisonTab";
import { Button, Card, StatusChip } from "@/components/ui";
import { AdminAiEvalRunSkeleton } from "@/components/skeletons";
import { Breadcrumbs, ListWorkspaceLayout, PageHeader } from "@/components/workflows";
import {
  EvalBaselineReport,
  EvalRunSummary,
  exportEvalReport,
  fetchEvalReport,
  fetchEvalRuns
} from "@/lib/aiEvalApi";

type TabKey = "quality" | "defects" | "compare";

export default function AiEvalRunDetailPage() {
  const params = useParams<{ runId: string }>();
  const runId = decodeURIComponent(params.runId || "");
  const [report, setReport] = useState<EvalBaselineReport | null>(null);
  const [allRuns, setAllRuns] = useState<EvalRunSummary[]>([]);
  const [tab, setTab] = useState<TabKey>("quality");
  const [showArtifacts, setShowArtifacts] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(() => {
    if (!runId) return;
    setLoading(true);
    setError(null);
    Promise.all([fetchEvalReport(runId), fetchEvalRuns()])
      .then(([rep, runsRes]) => {
        setReport(rep);
        setAllRuns(runsRes.runs || []);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load evaluation report"))
      .finally(() => setLoading(false));
  }, [runId]);

  useEffect(() => {
    queueMicrotask(() => {
    loadData();
  });
  }, [loadData]);

  const handleExport = async (format: "json" | "csv" | "markdown") => {
    const payload = await exportEvalReport(runId, format);
    const text =
      format === "csv"
        ? Object.entries(payload.files || {})
            .map(([name, body]) => `### ${name}\n${body}`)
            .join("\n\n")
        : String(payload.content || "");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${runId}-report.${format === "markdown" ? "md" : format === "csv" ? "txt" : "json"}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return <AdminAiEvalRunSkeleton />;
  }

  if (error || !report) {
    return (
      <ListWorkspaceLayout
        header={
          <PageHeader
            breadcrumb={
              <Breadcrumbs
                items={[
                  { label: "Dashboard", href: "/dashboard" },
                  { label: "AI Evaluation", href: "/admin/ai-eval" },
                  { label: "Error" }
                ]}
              />
            }
            title="Evaluation Report Unavailable"
          />
        }
      >
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          {error || "Report not found."}
        </div>
        <div className="mt-3">
          <Link href="/admin/ai-eval" className="text-xs underline">
            Back to Evaluation Overview
          </Link>
        </div>
      </ListWorkspaceLayout>
    );
  }

  return (
    <ListWorkspaceLayout
      header={
        <PageHeader
          breadcrumb={
            <Breadcrumbs
              items={[
                { label: "Dashboard", href: "/dashboard" },
                { label: "AI Evaluation", href: "/admin/ai-eval" },
                { label: report.evaluationRunId }
              ]}
            />
          }
          title={
            <span className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono">{report.evaluationRunId}</span>
              <StatusChip
                tone={report.reviewCompleteness.baselineReadinessStatus === "FINALIZED_BASELINE" ? "success" : "warning"}
              >
                {report.reviewCompleteness.baselineReadinessStatus}
              </StatusChip>
            </span>
          }
          subtitle={`${report.provider}/${report.model} · Dataset v${report.datasetVersion} · Schema ${report.evaluationConfig.outputSchemaVersion}`}
          actions={
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={() => setShowArtifacts(true)}>
                <IconFileCode size={16} />
                Inspect Raw Artifacts
              </Button>
              <Button variant="secondary" onClick={() => handleExport("json")}>
                <IconDownload size={16} />
                Export JSON
              </Button>
              <Button variant="secondary" onClick={() => handleExport("csv")}>
                <IconDownload size={16} />
                Export CSV
              </Button>
              <Button onClick={() => handleExport("markdown")}>
                <IconDownload size={16} />
                Export MD
              </Button>
            </div>
          }
        />
      }
    >
      <section className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Card className="p-3">
          <div className="text-[11px] text-[var(--muted)]">Readiness</div>
          <div className="mt-1 font-mono text-sm font-semibold">
            {report.reviewCompleteness.baselineReadinessStatus}
          </div>
        </Card>
        <Card className="p-3">
          <div className="text-[11px] text-[var(--muted)]">Executed Items</div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums">
            {report.reviewCompleteness.successfullyExecutedItems}/{report.reviewCompleteness.totalDatasetItems}
          </div>
        </Card>
        <Card className="p-3">
          <div className="text-[11px] text-[var(--muted)]">Reviews Completed</div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums">
            {report.reviewCompleteness.itemsWithCompletedReviews}/{report.reviewCompleteness.totalDatasetItems} ({report.reviewCompleteness.reviewCompletenessPercent}%)
          </div>
        </Card>
        <Card className="p-3">
          <div className="text-[11px] text-[var(--muted)]">Awaiting Review / Adj.</div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums">
            {report.reviewCompleteness.itemsAwaitingReview} / {report.reviewCompleteness.itemsRequiringAdjudication}
          </div>
        </Card>
        <Card className="p-3">
          <div className="text-[11px] text-[var(--muted)]">Adjudicated</div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums">
            {report.reviewCompleteness.itemsWithCompletedAdjudication}
          </div>
        </Card>
      </section>

      {report.reviewCompleteness.incompleteRunWarning && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          {report.reviewCompleteness.incompleteRunWarning}
        </div>
      )}

      <div className="flex gap-2 border-b border-[var(--border)]">
        {(
          [
            { key: "quality", label: "Quality & Coverage" },
            { key: "defects", label: "Defect & Root Cause Analysis" },
            { key: "compare", label: "Run Comparison" }
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
              tab === t.key
                ? "border-[var(--primary)] text-[var(--foreground)]"
                : "border-transparent text-[var(--muted)] hover:text-[var(--foreground)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "quality" && <QualityReportTab report={report} />}
      {tab === "defects" && <DefectAnalysisTab report={report} onRefresh={loadData} />}
      {tab === "compare" && <RunComparisonTab currentRunId={runId} allRuns={allRuns} />}

      {showArtifacts && (
        <ArtifactInspectorModal runId={runId} onClose={() => setShowArtifacts(false)} />
      )}
    </ListWorkspaceLayout>
  );
}
