"use client";

import { useRouter } from "next/navigation";
import React, { useCallback, useEffect, useState } from "react";
import { IconPlayerPlay, IconRefresh, IconSparkles } from "@tabler/icons-react";
import { RunEvaluationModal } from "@/components/ai-eval/RunEvaluationModal";
import {
  Button,
  Card,
  EmptyStateBlock,
  StatusChip,
} from "@/components/ui";
import { AdminAiEvalListSkeleton } from "@/components/skeletons";
import { Breadcrumbs, ListWorkspaceLayout, PageHeader } from "@/components/workflows";
import {
  EvalDatasetSummary,
  EvalRunSummary,
  fetchEvalDatasets,
  fetchEvalRuns,
} from "@/lib/aiEvalApi";

type ActiveTab = "runs" | "datasets";

export default function AiEvalOverviewPage() {
  const router = useRouter();
  const [tab, setTab] = useState<ActiveTab>("runs");
  const [runs, setRuns] = useState<EvalRunSummary[]>([]);
  const [datasets, setDatasets] = useState<EvalDatasetSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showRunModal, setShowRunModal] = useState(false);

  const loadAll = useCallback(() => {
    setLoading(true);
    setError(null);
    Promise.all([fetchEvalRuns(), fetchEvalDatasets()])
      .then(([runsRes, dsRes]) => {
        setRuns(runsRes.runs || []);
        setDatasets(dsRes.datasets || []);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load evaluation runs"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
    loadAll();
  });
  }, [loadAll]);

  if (loading) {
    return <AdminAiEvalListSkeleton />;
  }

  return (
    <ListWorkspaceLayout
      header={
        <PageHeader
          breadcrumb={
            <Breadcrumbs
              items={[
                { label: "Dashboard", href: "/dashboard" },
                { label: "AI Evaluation" },
              ]}
            />
          }
          title="Asisten QA Evaluation"
          subtitle="Inspect human-reviewed baseline reports, required behavior coverage, defects, and root causes."
          actions={
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={loadAll}>
                <IconRefresh size={16} />
                Refresh
              </Button>
              <Button onClick={() => setShowRunModal(true)}>
                <IconPlayerPlay size={16} />
                Run Evaluation
              </Button>
            </div>
          }
        />
      }
    >
      {error && (
        <Card className="mb-4 flex items-center justify-between gap-3 border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">
          <span>{error}</span>
          <Button variant="secondary" size="sm" onClick={loadAll}>
            Retry
          </Button>
        </Card>
      )}

      <div className="mb-4 flex gap-2 border-b border-[var(--border)]">
        {(
          [
            { key: "runs", label: `Evaluation Runs (${runs.length})` },
            { key: "datasets", label: `Golden Dataset (${datasets.length})` },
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

      {tab === "runs" && (
        <div className="space-y-4">
          {runs.length === 0 ? (
            <EmptyStateBlock
              icon={<IconSparkles className="h-6 w-6" />}
              title="No AI evaluation runs found"
              description="Click Run Evaluation to execute Asisten QA against the synthetic Golden Dataset."
              action={
                <Button size="sm" onClick={() => setShowRunModal(true)}>
                  Run Evaluation
                </Button>
              }
            />
          ) : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[var(--muted)]">
                  <tr>
                    <th className="px-4 py-2.5">Run ID</th>
                    <th className="px-4 py-2.5">Provider / Model</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Readiness</th>
                    <th className="px-4 py-2.5">Quality Score</th>
                    <th className="px-4 py-2.5">Critical/High Defects</th>
                    <th className="px-4 py-2.5 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((run) => (
                    <tr key={run.runId} className="border-b border-[var(--border)]/60 last:border-0">
                      <td className="px-4 py-3 font-mono">{run.runId}</td>
                      <td className="px-4 py-3 font-medium">
                        {run.provider}/{run.model}
                      </td>
                      <td className="px-4 py-3">
                        <StatusChip tone={run.status === "completed" ? "success" : "error"}>
                          {run.status}
                        </StatusChip>
                      </td>
                      <td className="px-4 py-3">
                        <StatusChip
                          tone={
                            run.baselineReadinessStatus === "FINALIZED_BASELINE"
                              ? "success"
                              : "warning"
                          }
                        >
                          {run.baselineReadinessStatus}
                        </StatusChip>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {run.overallScorePercent !== null
                          ? `${run.overallScorePercent}% (${run.effectiveWeightSum}% wt)`
                          : "Pending Review"}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {run.criticalHighDefectCount}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            router.push(`/admin/ai-eval/${encodeURIComponent(run.runId)}`)
                          }
                        >
                          View Report
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      )}

      {tab === "datasets" && (
        <div className="space-y-3">
          {datasets.length === 0 ? (
            <EmptyStateBlock
              icon={<IconSparkles className="h-6 w-6" />}
              title="No Golden Dataset items found"
              description="Golden Dataset items are loaded from the backend evaluation suite."
            />
          ) : (
            datasets.map((d) => (
              <Card key={d.datasetId} className="flex items-start justify-between gap-4 p-4">
                <div className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--foreground)]">{d.title}</span>
                    <StatusChip tone="info">{d.category}</StatusChip>
                    <span className="font-mono text-[var(--muted)]">{d.datasetId}</span>
                    <span className="font-mono text-[var(--muted)]">v{d.datasetVersion}</span>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowRunModal(true)}
                >
                  <IconPlayerPlay className="h-3.5 w-3.5" />
                  Run
                </Button>
              </Card>
            ))
          )}
        </div>
      )}

      {showRunModal && (
        <RunEvaluationModal
          onClose={() => setShowRunModal(false)}
          onCompleted={(runId) => {
            setShowRunModal(false);
            router.push(`/admin/ai-eval/${encodeURIComponent(runId)}`);
          }}
        />
      )}
    </ListWorkspaceLayout>
  );
}
