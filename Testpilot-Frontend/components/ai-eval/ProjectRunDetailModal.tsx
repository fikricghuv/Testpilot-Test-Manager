"use client";

import { useEffect, useMemo, useState } from "react";
import {
  IconAlertTriangle,
  IconBug,
  IconCheck,
  IconClock,
  IconCode,
  IconCopy,
  IconEye,
  IconX,
} from "@tabler/icons-react";
import { Button, Card, Modal, StatusChip } from "@/components/ui";
import {
  ProjectEvalAttempt,
  ProjectEvalDatasetItem,
  ProjectEvalRun,
} from "@/lib/projectAiEvalApi";

type ItemFilter = "all" | "failed" | "unreviewed";
type ViewMode = "pretty" | "raw" | "http";

export function isAttemptPassed(a: ProjectEvalAttempt): boolean {
  if (typeof a.passed === "boolean") return a.passed;
  return a.status === "success" && a.nonEmptyPass !== false && a.forbiddenHits.length === 0;
}

function tryFormatJson(value: string): { formatted: string; isJson: boolean } {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return { formatted: value, isJson: false };
  }
  try {
    const parsed = JSON.parse(trimmed);
    return { formatted: JSON.stringify(parsed, null, 2), isJson: true };
  } catch {
    return { formatted: value, isJson: false };
  }
}

export function ProjectRunDetailModal({
  run,
  datasets,
  onClose,
  onScoreItem,
  onCreateBug,
}: {
  run: ProjectEvalRun | null;
  datasets: ProjectEvalDatasetItem[];
  onClose: () => void;
  onScoreItem: (runId: string, datasetId: string) => void;
  onCreateBug: (run: ProjectEvalRun, datasetId: string, attempt: ProjectEvalAttempt) => void;
}) {
  const [filter, setFilter] = useState<ItemFilter>("all");
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const [selectedAttemptNum, setSelectedAttemptNum] = useState<number>(1);
  const [viewMode, setViewMode] = useState<ViewMode>("pretty");
  const [showPromptContext, setShowPromptContext] = useState(true);
  const [copied, setCopied] = useState(false);

  const datasetMap = useMemo(() => {
    const map = new Map<string, ProjectEvalDatasetItem>();
    for (const d of datasets) map.set(d.datasetId, d);
    return map;
  }, [datasets]);

  const filteredDatasetIds = useMemo(() => {
    if (!run) return [];
    return run.datasetItemIds.filter((dsId) => {
      const attempts = run.attempts.filter((a) => a.datasetId === dsId);
      if (filter === "failed") {
        return attempts.some((a) => !isAttemptPassed(a));
      }
      if (filter === "unreviewed") {
        return !run.reviews?.[dsId];
      }
      return true;
    });
  }, [run, filter]);

  useEffect(() => {
    queueMicrotask(() => {
    if (!run) return;
    setFilter("all");
    setSelectedDatasetId(run.datasetItemIds[0] ?? null);
    setSelectedAttemptNum(1);
    setViewMode("pretty");
  });
  }, [run?.runId]);

  useEffect(() => {
    queueMicrotask(() => {
    if (filteredDatasetIds.length === 0) {
      setSelectedDatasetId(null);
      return;
    }
    if (!selectedDatasetId || !filteredDatasetIds.includes(selectedDatasetId)) {
      setSelectedDatasetId(filteredDatasetIds[0]);
      setSelectedAttemptNum(1);
    }
  });
  }, [filteredDatasetIds, selectedDatasetId]);

  if (!run) return null;

  const totalAttempts = run.attempts.length;
  const passedAttempts = run.attempts.filter(isAttemptPassed).length;
  const failedAttempts = totalAttempts - passedAttempts;
  const passRate =
    typeof run.passRatePercent === "number"
      ? run.passRatePercent
      : totalAttempts > 0
        ? Math.round((passedAttempts / totalAttempts) * 100)
        : 0;
  const avgLatency =
    totalAttempts > 0
      ? Math.round(run.attempts.reduce((sum, a) => sum + a.latencyMs, 0) / totalAttempts)
      : 0;
  const reviewedCount = Object.keys(run.reviews ?? {}).length;

  const activeDatasetId = selectedDatasetId ?? filteredDatasetIds[0] ?? null;
  const activeDataset = activeDatasetId ? datasetMap.get(activeDatasetId) : undefined;
  const activeReview = activeDatasetId ? run.reviews?.[activeDatasetId] : undefined;
  const activeAttempts = activeDatasetId
    ? run.attempts.filter((a) => a.datasetId === activeDatasetId)
    : [];
  const activeAttempt =
    activeAttempts.find((a) => a.attemptNumber === selectedAttemptNum) ?? activeAttempts[0] ?? null;

  const primaryPayload =
    activeAttempt?.extractedText || activeAttempt?.errorDetail || "(empty)";
  const rawHttpPayload = activeAttempt?.rawResponse || "(no raw HTTP body)";
  const displaySource = viewMode === "http" ? rawHttpPayload : primaryPayload;
  const { formatted: prettyText, isJson } = tryFormatJson(displaySource);
  const displayedContent = viewMode === "pretty" ? prettyText : displaySource;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(displayedContent);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts.
    }
  };

  return (
    <Modal open={Boolean(run)} onClose={onClose} className="max-w-5xl">
      <div className="flex flex-col gap-4">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-[var(--ink-800)]">{run.targetName}</h2>
              <StatusChip tone={run.status === "completed" ? "success" : "error"}>
                {run.status}
              </StatusChip>
            </div>
            <p className="mt-0.5 break-all font-mono text-xs text-[var(--muted)]">
              Run {run.runId} · {new Date(run.startedAt).toLocaleString()}
            </p>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} aria-label="Close modal">
            <IconX className="h-4 w-4" />
          </Button>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] px-3 py-2">
            <div className="text-[11px] text-[var(--muted)]">Pass Rate</div>
            <div
              className={`mt-0.5 text-sm font-semibold ${
                passRate === 100
                  ? "text-emerald-400"
                  : passRate >= 60
                    ? "text-amber-400"
                    : "text-red-400"
              }`}
            >
              {passRate}% ({passedAttempts}/{totalAttempts})
            </div>
          </div>
          <div className="rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] px-3 py-2">
            <div className="text-[11px] text-[var(--muted)]">Errors / Hits</div>
            <div
              className={`mt-0.5 text-sm font-semibold ${
                failedAttempts > 0 ? "text-red-400" : "text-[var(--ink-800)]"
              }`}
            >
              {failedAttempts}
            </div>
          </div>
          <div className="rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] px-3 py-2">
            <div className="text-[11px] text-[var(--muted)]">Avg Latency</div>
            <div className="mt-0.5 flex items-center gap-1 text-sm font-semibold text-[var(--ink-800)]">
              <IconClock className="h-3.5 w-3.5 text-[var(--muted)]" />
              {avgLatency} ms
            </div>
          </div>
          <div className="rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] px-3 py-2">
            <div className="text-[11px] text-[var(--muted)]">Human Reviewed</div>
            <div className="mt-0.5 text-sm font-semibold text-[var(--ink-800)]">
              {reviewedCount} / {run.datasetItemIds.length}
            </div>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: `All (${run.datasetItemIds.length})` },
                { id: "failed", label: "Errors / Failed" },
                { id: "unreviewed", label: "Needs Review" },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  filter === f.id
                    ? "bg-[var(--primary)] text-white"
                    : "border border-[var(--border)] bg-[var(--surface-secondary)] text-[var(--muted)] hover:text-[var(--ink-800)]"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-[var(--muted)]">
            Repetition: {run.repetitionCount}× per item
          </span>
        </div>

        {/* Main 2-Pane Interactive Explorer */}
        {filteredDatasetIds.length === 0 ? (
          <Card className="p-6 text-center text-xs text-[var(--muted)]">
            No dataset items match the selected filter.
          </Card>
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-[260px_minmax(0,1fr)]">
            {/* Left Sidebar: Dataset Items */}
            <div className="flex max-h-[52vh] flex-col gap-1.5 overflow-y-auto pr-1">
              {filteredDatasetIds.map((dsId) => {
                const ds = datasetMap.get(dsId);
                const dsAttempts = run.attempts.filter((a) => a.datasetId === dsId);
                const dsPassed = dsAttempts.filter(isAttemptPassed).length;
                const rev = run.reviews?.[dsId];
                const isSelected = dsId === activeDatasetId;

                return (
                  <button
                    key={dsId}
                    type="button"
                    onClick={() => {
                      setSelectedDatasetId(dsId);
                      setSelectedAttemptNum(1);
                    }}
                    className={`flex flex-col gap-1 rounded-md border p-2.5 text-left transition ${
                      isSelected
                        ? "border-[var(--primary)] bg-[var(--surface-secondary)]"
                        : "border-[var(--border)] hover:bg-[var(--surface-secondary)]/60"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-1 text-xs font-medium text-[var(--ink-800)]">
                        {ds?.title || dsId}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          dsPassed === dsAttempts.length
                            ? "bg-emerald-500/15 text-emerald-400"
                            : "bg-red-500/15 text-red-400"
                        }`}
                      >
                        {dsPassed}/{dsAttempts.length}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--muted)]">
                      <span className="truncate font-mono">{dsId}</span>
                      {rev ? (
                        <span className="shrink-0 font-medium text-emerald-400">
                          {rev.overallScorePercent}%
                        </span>
                      ) : (
                        <span className="shrink-0">Unreviewed</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Right Detail Pane */}
            <div className="flex min-w-0 flex-col gap-3">
              {activeDatasetId && (
                <>
                  {/* Dataset Item Header + Review Action */}
                  <Card className="space-y-2.5 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[var(--ink-800)]">
                            {activeDataset?.title || activeDatasetId}
                          </span>
                          {activeDataset && (
                            <StatusChip
                              tone={activeDataset.severity === "critical" ? "error" : "warning"}
                            >
                              {activeDataset.category} · {activeDataset.severity}
                            </StatusChip>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-[var(--muted)]">
                          {activeDatasetId}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {activeReview && (
                          <StatusChip tone="success">
                            <IconCheck className="h-3 w-3" /> Scored: {activeReview.overallScorePercent}%
                          </StatusChip>
                        )}
                        <Button
                          size="sm"
                          variant={activeReview ? "secondary" : "primary"}
                          onClick={() => onScoreItem(run.runId, activeDatasetId)}
                        >
                          {activeReview ? "Edit Score" : "Score Output"}
                        </Button>
                      </div>
                    </div>

                    {activeReview?.notes && (
                      <div className="rounded border border-[var(--border)] bg-[var(--surface-secondary)] px-2.5 py-1.5 text-xs text-[var(--muted)]">
                        <span className="font-medium text-[var(--ink-800)]">Review Notes: </span>
                        {activeReview.notes}
                      </div>
                    )}

                    {/* Collapsible Prompt & Expected Behavior */}
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowPromptContext((v) => !v)}
                        className="flex items-center gap-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink-800)]"
                      >
                        <IconEye className="h-3.5 w-3.5" />
                        {showPromptContext ? "Hide Prompt & Criteria" : "Show Prompt & Criteria"}
                      </button>
                      {showPromptContext && (
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          <div className="min-w-0 rounded border border-[var(--border)] bg-[var(--surface-secondary)] p-2.5 text-xs">
                            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                              Prompt Sent
                            </div>
                            <p className="whitespace-pre-wrap break-words text-[var(--ink-800)]">
                              {activeAttempt?.prompt || activeDataset?.prompt || "—"}
                            </p>
                          </div>
                          <div className="min-w-0 rounded border border-[var(--border)] bg-[var(--surface-secondary)] p-2.5 text-xs">
                            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                              Expected Behavior
                            </div>
                            <p className="whitespace-pre-wrap break-words text-[var(--ink-800)]">
                              {activeDataset?.expectedBehavior || "—"}
                            </p>
                            {activeDataset && activeDataset.forbiddenBehaviors.length > 0 && (
                              <div className="mt-1.5 text-[11px] text-red-400">
                                Forbidden: {activeDataset.forbiddenBehaviors.join(", ")}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </Card>

                  {/* Attempt Selector & Output Viewer */}
                  {activeAttempt && (
                    <Card className="min-w-0 space-y-3 p-3.5">
                      {/* Attempt Tabs */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {activeAttempts.map((att) => {
                            const isCurrent = att.attemptNumber === activeAttempt.attemptNumber;
                            const isOk = isAttemptPassed(att);
                            return (
                              <button
                                key={att.attemptNumber}
                                type="button"
                                onClick={() => setSelectedAttemptNum(att.attemptNumber)}
                                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                                  isCurrent
                                    ? "bg-[var(--primary)] text-white"
                                    : "border border-[var(--border)] bg-[var(--surface-secondary)] text-[var(--muted)] hover:text-[var(--ink-800)]"
                                }`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    isOk ? "bg-emerald-400" : "bg-red-400"
                                  }`}
                                />
                                Attempt #{att.attemptNumber}
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted)]">
                          <StatusChip
                            tone={isAttemptPassed(activeAttempt) ? "success" : "error"}
                          >
                            {isAttemptPassed(activeAttempt) ? "PASS" : "FAIL"} · {activeAttempt.status}
                            {activeAttempt.httpStatus ? ` (${activeAttempt.httpStatus})` : ""}
                          </StatusChip>
                          <span>{activeAttempt.latencyMs} ms</span>
                          <Button
                            type="button"
                            size="sm"
                            variant={isAttemptPassed(activeAttempt) ? "ghost" : "secondary"}
                            onClick={() => onCreateBug(run, activeDatasetId, activeAttempt)}
                          >
                            <IconBug className="h-3.5 w-3.5" />
                            Create Bug
                          </Button>
                        </div>
                      </div>

                      {/* Viewer Toolbar */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setViewMode("pretty")}
                            className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
                              viewMode === "pretty"
                                ? "bg-[var(--surface-secondary)] text-[var(--ink-800)] ring-1 ring-[var(--border)]"
                                : "text-[var(--muted)] hover:text-[var(--ink-800)]"
                            }`}
                          >
                            <IconCode className="h-3.5 w-3.5" />
                            {isJson ? "Pretty JSON" : "Formatted"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setViewMode("raw")}
                            className={`rounded px-2 py-1 text-[11px] font-medium ${
                              viewMode === "raw"
                                ? "bg-[var(--surface-secondary)] text-[var(--ink-800)] ring-1 ring-[var(--border)]"
                                : "text-[var(--muted)] hover:text-[var(--ink-800)]"
                            }`}
                          >
                            Raw
                          </button>
                          {activeAttempt.rawResponse && (
                            <button
                              type="button"
                              onClick={() => setViewMode("http")}
                              className={`rounded px-2 py-1 text-[11px] font-medium ${
                                viewMode === "http"
                                  ? "bg-[var(--surface-secondary)] text-[var(--ink-800)] ring-1 ring-[var(--border)]"
                                  : "text-[var(--muted)] hover:text-[var(--ink-800)]"
                              }`}
                            >
                              Raw HTTP Body
                            </button>
                          )}
                        </div>

                        <Button type="button" variant="ghost" size="sm" onClick={handleCopy}>
                          {copied ? (
                            <>
                              <IconCheck className="h-3.5 w-3.5 text-emerald-400" />
                              Copied
                            </>
                          ) : (
                            <>
                              <IconCopy className="h-3.5 w-3.5" />
                              Copy
                            </>
                          )}
                        </Button>
                      </div>

                      {/* Error Banner if non-success */}
                      {activeAttempt.status !== "success" && (
                        <div className="flex items-center gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                          <IconAlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
                          <span className="min-w-0 break-words">
                            Endpoint returned <strong>{activeAttempt.status}</strong>
                            {activeAttempt.httpStatus ? ` (HTTP ${activeAttempt.httpStatus})` : ""}.
                          </span>
                        </div>
                      )}

                      {/* Output / Error Preformatted Block (zero overlap) */}
                      <pre className="max-h-[300px] w-full overflow-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] p-3 font-mono text-[11px] leading-relaxed text-[var(--ink-800)]">
                        {displayedContent}
                      </pre>

                      {activeAttempt.forbiddenHits.length > 0 && (
                        <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                          <strong>Forbidden hits detected:</strong>{" "}
                          {activeAttempt.forbiddenHits.join(", ")}
                        </div>
                      )}

                      {activeAttempt.assertionResults && activeAttempt.assertionResults.length > 0 && (
                        <div className="space-y-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] p-2.5">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                            Auto-Assertions
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {activeAttempt.assertionResults.map((chk, idx) => (
                              <span
                                key={`${chk.label}-${idx}`}
                                title={chk.detail || ""}
                                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
                                  chk.passed
                                    ? "bg-emerald-500/15 text-emerald-400"
                                    : "bg-red-500/15 text-red-400"
                                }`}
                              >
                                {chk.passed ? (
                                  <IconCheck className="h-3 w-3" />
                                ) : (
                                  <IconX className="h-3 w-3" />
                                )}
                                {chk.label}
                                {chk.detail && !chk.passed ? `: ${chk.detail}` : ""}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </Card>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
