"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  IconBug,
  IconCheck,
  IconDownload,
  IconExternalLink,
  IconFileSpreadsheet,
  IconFileTypeCsv,
  IconLoader2,
  IconPrinter,
  IconRotateClockwise,
  IconSearch,
} from "@tabler/icons-react";
import {
  createBugFromDataValidationItem,
  downloadDataValidationExport,
  listDataValidationRunItems,
  updateDataValidationItemTriage,
  type DataValidationDiffItemRecord,
  type DataValidationDiffStatus,
  type DataValidationRunRecord,
  type DataValidationSuiteRecord,
} from "@/lib/api";
import {
  Button,
  Card,
  EmptyStateBlock,
  Field,
  FieldLabel,
  Input,
  Modal,
  Select,
  StatusChip,
  Textarea,
} from "@/components/ui";

interface DiffResultViewProps {
  projectId: string;
  suite: DataValidationSuiteRecord;
  run: DataValidationRunRecord;
}

type StatusFilter = "all" | DataValidationDiffStatus;

function diffStatusTone(status: DataValidationDiffStatus): "success" | "error" | "warning" | "info" {
  switch (status) {
    case "matched":
      return "success";
    case "mismatch":
      return "error";
    case "missing_in_ui":
      return "warning";
    case "extra_in_ui":
      return "info";
  }
}

function diffStatusLabel(status: DataValidationDiffStatus): string {
  switch (status) {
    case "matched":
      return "Matched";
    case "mismatch":
      return "Mismatch";
    case "missing_in_ui":
      return "Missing in UI";
    case "extra_in_ui":
      return "Extra in UI";
  }
}

export function DiffResultView({ projectId, suite, run }: DiffResultViewProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");

  const [items, setItems] = useState<DataValidationDiffItemRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [exportingFormat, setExportingFormat] = useState<"csv" | "xlsx" | "pdf" | null>(null);
  const [triageBusyId, setTriageBusyId] = useState<string | null>(null);

  // 1-click Create Bug modal state
  const [bugTarget, setBugTarget] = useState<DataValidationDiffItemRecord | null>(null);
  const [bugTitle, setBugTitle] = useState("");
  const [bugSeverity, setBugSeverity] = useState("Major");
  const [bugPriority, setBugPriority] = useState("High");
  const [bugNotes, setBugNotes] = useState("");
  const [creatingBug, setCreatingBug] = useState(false);
  const [bugError, setBugError] = useState<string | null>(null);

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => {
      const next = searchInput.trim();
      setAppliedSearch((prev) => {
        if (prev !== next) {
          setLoading(true);
          setError(null);
        }
        return next;
      });
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    let cancelled = false;
    listDataValidationRunItems({
      projectId,
      runId: run.id,
      status: statusFilter,
      search: appliedSearch,
      cursor: 0,
      limit: 50,
    })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setNextCursor(res.nextCursor);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load comparison items.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, run.id, statusFilter, appliedSearch]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await listDataValidationRunItems({
        projectId,
        runId: run.id,
        status: statusFilter,
        search: appliedSearch,
        cursor: nextCursor,
        limit: 50,
      });
      setItems((prev) => [...prev, ...res.items]);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load additional rows.");
    } finally {
      setLoadingMore(false);
    }
  };

  const handleToggleAccept = async (item: DataValidationDiffItemRecord) => {
    setTriageBusyId(item.id);
    const nextStatus = item.triageStatus === "accepted" ? "open" : "accepted";
    try {
      const res = await updateDataValidationItemTriage({
        projectId,
        runId: run.id,
        itemId: item.id,
        triageStatus: nextStatus,
      });
      setItems((prev) => prev.map((it) => (it.id === item.id ? res.item : it)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update triage status.");
    } finally {
      setTriageBusyId(null);
    }
  };

  const openCreateBugModal = (item: DataValidationDiffItemRecord) => {
    const label = diffStatusLabel(item.status);
    setBugTarget(item);
    setBugTitle(`[Data Validation] ${suite.name} — ${label} on "${item.rowKey}"`.slice(0, 220));
    setBugSeverity("Major");
    setBugPriority("High");
    setBugNotes("");
    setBugError(null);
  };

  const handleConfirmCreateBug = async () => {
    if (!bugTarget) return;
    setCreatingBug(true);
    setBugError(null);
    try {
      const res = await createBugFromDataValidationItem({
        projectId,
        runId: run.id,
        itemId: bugTarget.id,
        title: bugTitle.trim() || undefined,
        severity: bugSeverity,
        priority: bugPriority,
        notes: bugNotes.trim() || undefined,
      });
      setItems((prev) => prev.map((it) => (it.id === bugTarget.id ? res.item : it)));
      setBugTarget(null);
    } catch (err) {
      setBugError(err instanceof Error ? err.message : "Failed to create bug.");
    } finally {
      setCreatingBug(false);
    }
  };

  const handleExport = async (format: "csv" | "xlsx" | "pdf") => {
    setExportingFormat(format);
    try {
      await downloadDataValidationExport(projectId, run.id, format);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to export ${format.toUpperCase()}.`);
    } finally {
      setExportingFormat(null);
    }
  };

  const mappings = run.configSnapshot.columnMappings;
  const summary = run.summary;

  const filterTabs: Array<{ id: StatusFilter; label: string; count: number }> = [
    { id: "all", label: "All Rows", count: summary.totalItems },
    { id: "mismatch", label: "Mismatch", count: summary.mismatchCount },
    { id: "missing_in_ui", label: "Missing in UI", count: summary.missingInUiCount },
    { id: "extra_in_ui", label: "Extra in UI", count: summary.extraInUiCount },
    { id: "matched", label: "Matched", count: summary.matchedCount },
  ];

  return (
    <div className="space-y-4">
      {/* Run Summary KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Card className="p-3.5">
          <p className="text-xs font-medium text-[var(--muted)]">Run Status</p>
          <div className="mt-1.5 flex items-center gap-2">
            <StatusChip tone={run.status === "passed" ? "success" : "error"}>
              {run.status.toUpperCase()}
            </StatusChip>
          </div>
        </Card>
        <Card className="p-3.5">
          <p className="text-xs font-medium text-[var(--muted)]">Match Rate</p>
          <p className="mt-1 font-mono text-xl font-semibold text-[var(--foreground)]">
            {summary.matchRate.toFixed(2)}%
          </p>
        </Card>
        <Card className="p-3.5">
          <p className="text-xs font-medium text-[var(--muted)]">Matched</p>
          <p className="mt-1 font-mono text-xl font-semibold text-emerald-600 dark:text-emerald-400">
            {summary.matchedCount.toLocaleString()}
          </p>
        </Card>
        <Card className="p-3.5">
          <p className="text-xs font-medium text-[var(--muted)]">Mismatch</p>
          <p className="mt-1 font-mono text-xl font-semibold text-red-600 dark:text-red-400">
            {summary.mismatchCount.toLocaleString()}
          </p>
        </Card>
        <Card className="p-3.5">
          <p className="text-xs font-medium text-[var(--muted)]">Missing in UI</p>
          <p className="mt-1 font-mono text-xl font-semibold text-amber-700 dark:text-amber-400">
            {summary.missingInUiCount.toLocaleString()}
          </p>
        </Card>
        <Card className="p-3.5">
          <p className="text-xs font-medium text-[var(--muted)]">Extra in UI</p>
          <p className="mt-1 font-mono text-xl font-semibold text-[var(--foreground)]">
            {summary.extraInUiCount.toLocaleString()}
          </p>
        </Card>
      </div>

      {/* Filter, Search & Export Toolbar */}
      <Card className="p-3.5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter comparison status">
            {filterTabs.map((tab) => {
              const active = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    if (statusFilter !== tab.id) {
                      setLoading(true);
                      setError(null);
                      setStatusFilter(tab.id);
                    }
                  }}
                  className={`min-h-[44px] sm:min-h-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
                    active
                      ? "bg-[var(--brand-primary)] text-white"
                      : "bg-[var(--surface-secondary)] text-[var(--foreground)] hover:opacity-90"
                  }`}
                >
                  {tab.label} ({tab.count.toLocaleString()})
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[210px] flex-1 sm:flex-initial">
              <IconSearch
                size={15}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
              />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search row / metric key…"
                aria-label="Search row or metric key"
                className="pl-8 text-xs"
              />
            </div>

            <Button
              size="sm"
              variant="secondary"
              disabled={exportingFormat !== null}
              onClick={() => void handleExport("xlsx")}
            >
              {exportingFormat === "xlsx" ? (
                <IconLoader2 size={15} className="animate-spin" />
              ) : (
                <IconFileSpreadsheet size={15} />
              )}
              Export XLSX
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={exportingFormat !== null}
              onClick={() => void handleExport("csv")}
            >
              {exportingFormat === "csv" ? (
                <IconLoader2 size={15} className="animate-spin" />
              ) : (
                <IconFileTypeCsv size={15} />
              )}
              CSV
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={exportingFormat !== null}
              onClick={() => void handleExport("pdf")}
            >
              {exportingFormat === "pdf" ? (
                <IconLoader2 size={15} className="animate-spin" />
              ) : (
                <IconPrinter size={15} />
              )}
              PDF
            </Button>
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--border)] pt-2.5 text-xs text-[var(--muted)]">
          <span>
            UI Source: <strong className="text-[var(--foreground)]">{run.uiSourceType.toUpperCase()}</strong>
            {run.uiSourceMeta?.fileNames?.length ? ` (${run.uiSourceMeta.fileNames.join(", ")})` : ""}
          </span>
          <span>
            Reference Source: <strong className="text-[var(--foreground)]">{run.refSourceType.toUpperCase()}</strong>
            {run.refSourceMeta?.fileNames?.length ? ` (${run.refSourceMeta.fileNames.join(", ")})` : ""}
          </span>
          <span>
            Tolerance:{" "}
            <strong className="text-[var(--foreground)]">
              {run.configSnapshot.tolerance.type === "exact"
                ? "Exact match"
                : run.configSnapshot.tolerance.type === "percent"
                  ? `±${run.configSnapshot.tolerance.value}%`
                  : `±${run.configSnapshot.tolerance.value}`}
            </strong>
          </span>
          {summary.isTruncatedMatchedInDb ? (
            <span>
              Showing up to 2,000 matched rows in UI (full {summary.totalItems.toLocaleString()} rows included in XLSX/CSV export).
            </span>
          ) : null}
        </div>
      </Card>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
        >
          {error}
        </div>
      ) : null}

      {/* Side-by-Side Diff Table */}
      <Card className="overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-14 text-sm text-[var(--muted)]">
            <IconLoader2 size={18} className="animate-spin" />
            Loading comparison rows…
          </div>
        ) : items.length === 0 ? (
          <div className="p-8">
            <EmptyStateBlock
              className="!border-0 !bg-transparent !p-2 !shadow-none"
              icon={<IconCheck size={26} />}
              title="No rows match this filter"
              description="Try switching the status filter above or clearing your search query."
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border)] bg-[var(--surface-secondary)] uppercase text-[var(--muted)]">
                  <tr>
                    <th className="whitespace-nowrap px-3.5 py-2.5 font-medium">Row / Metric Key</th>
                    <th className="whitespace-nowrap px-3.5 py-2.5 font-medium">Status</th>
                    {mappings.map((m) => (
                      <th key={m.uiColumn} className="min-w-[210px] px-3.5 py-2.5 font-medium">
                        <div className="text-[var(--foreground)]">{m.uiColumn}</div>
                        <div className="font-mono text-[10px] font-normal normal-case text-[var(--muted)]">
                          UI vs Ref ({m.refColumn})
                        </div>
                      </th>
                    ))}
                    <th className="whitespace-nowrap px-3.5 py-2.5 text-right font-medium">Triage &amp; Bug</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {items.map((item) => {
                    const diffByUiCol = new Map(item.fieldDiffs.map((fd) => [fd.uiColumn, fd]));
                    const isAccepted = item.triageStatus === "accepted";
                    const hasBug = item.triageStatus === "bug_created" && item.bugId;

                    return (
                      <tr
                        key={item.id}
                        className={`align-top transition-colors hover:bg-[var(--surface-secondary)]/40 ${
                          isAccepted ? "opacity-75" : ""
                        }`}
                      >
                        <td className="whitespace-nowrap px-3.5 py-3 font-mono font-medium text-[var(--foreground)]">
                          {item.rowKey}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <StatusChip tone={diffStatusTone(item.status)}>
                              {diffStatusLabel(item.status)}
                            </StatusChip>
                            {isAccepted ? (
                              <span className="text-[11px] font-medium text-[var(--muted)]">Accepted</span>
                            ) : null}
                          </div>
                        </td>

                        {mappings.map((m) => {
                          const fd = diffByUiCol.get(m.uiColumn);
                          const uiRaw = fd ? fd.uiRaw : (item.uiValues[m.uiColumn] ?? "");
                          const refRaw = fd ? fd.refRaw : (item.refValues[m.refColumn] ?? "");
                          const cellMismatch = fd ? !fd.isMatch : item.status !== "matched";

                          return (
                            <td
                              key={m.uiColumn}
                              className={`px-3.5 py-3 ${
                                cellMismatch && item.status === "mismatch"
                                  ? "bg-red-50/80 dark:bg-red-950/25"
                                  : ""
                              }`}
                            >
                              <div className="space-y-1 font-mono">
                                <div className="flex items-baseline justify-between gap-2">
                                  <span className="text-[11px] text-[var(--muted)]">UI:</span>
                                  <span
                                    className={
                                      cellMismatch
                                        ? "font-semibold text-red-700 dark:text-red-300"
                                        : "text-[var(--foreground)]"
                                    }
                                  >
                                    {uiRaw !== "" ? uiRaw : "—"}
                                  </span>
                                </div>
                                <div className="flex items-baseline justify-between gap-2">
                                  <span className="text-[11px] text-[var(--muted)]">Ref:</span>
                                  <span className="text-[var(--foreground)]">
                                    {refRaw !== "" ? refRaw : "—"}
                                  </span>
                                </div>
                                {fd && fd.diff !== null && !fd.isMatch ? (
                                  <div className="border-t border-red-200/70 pt-0.5 text-right text-[11px] font-medium text-red-700 dark:border-red-900/50 dark:text-red-300">
                                    Δ {fd.diff > 0 ? `+${fd.diff}` : fd.diff}
                                    {fd.diffPercent !== null ? ` (${fd.diffPercent > 0 ? `+${fd.diffPercent}` : fd.diffPercent}%)` : ""}
                                  </div>
                                ) : null}
                              </div>
                            </td>
                          );
                        })}

                        <td className="whitespace-nowrap px-3.5 py-3 text-right">
                          {item.status === "matched" ? (
                            <span className="text-[var(--muted)]">—</span>
                          ) : (
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              {hasBug ? (
                                <Link
                                  href={`/projects/${projectId}/bugs/${item.bugExternalId || item.bugId}`}
                                  className="inline-flex min-h-[44px] sm:min-h-0 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                                >
                                  <IconBug size={13} />
                                  {item.bugExternalId || "View Bug"}
                                  <IconExternalLink size={12} />
                                </Link>
                              ) : (
                                <>
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={triageBusyId === item.id}
                                    onClick={() => void handleToggleAccept(item)}
                                    title={
                                      isAccepted
                                        ? "Reopen this discrepancy"
                                        : "Mark discrepancy as known/accepted"
                                    }
                                  >
                                    {isAccepted ? (
                                      <>
                                        <IconRotateClockwise size={13} />
                                        Reopen
                                      </>
                                    ) : (
                                      <>
                                        <IconCheck size={13} />
                                        Accept
                                      </>
                                    )}
                                  </Button>
                                  <Button
                                    size="sm"
                                    onClick={() => openCreateBugModal(item)}
                                  >
                                    <IconBug size={13} />
                                    Create Bug
                                  </Button>
                                </>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {nextCursor !== null ? (
              <div className="flex items-center justify-center border-t border-[var(--border)] bg-[var(--surface-secondary)]/40 px-4 py-3">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                >
                  {loadingMore ? (
                    <IconLoader2 size={14} className="animate-spin" />
                  ) : (
                    <IconDownload size={14} />
                  )}
                  Load More Rows
                </Button>
              </div>
            ) : null}
          </>
        )}
      </Card>

      {/* 1-Click Create Bug Modal */}
      <Modal
        open={bugTarget !== null}
        onClose={() => {
          if (!creatingBug) setBugTarget(null);
        }}
        title="Log Data Discrepancy Bug"
      >
        <div className="space-y-4">
          {bugError ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
            >
              {bugError}
            </div>
          ) : null}

          <Field>
            <FieldLabel>Bug Title</FieldLabel>
            <Input
              value={bugTitle}
              onChange={(e) => setBugTitle(e.target.value)}
              placeholder="Summary of the data discrepancy"
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>Severity</FieldLabel>
              <Select value={bugSeverity} onChange={(e) => setBugSeverity(e.target.value)}>
                <option value="Critical">Critical</option>
                <option value="Major">Major</option>
                <option value="Minor">Minor</option>
                <option value="Trivial">Trivial</option>
              </Select>
            </Field>
            <Field>
              <FieldLabel>Priority</FieldLabel>
              <Select value={bugPriority} onChange={(e) => setBugPriority(e.target.value)}>
                <option value="Urgent">Urgent</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </Select>
            </Field>
          </div>

          <Field>
            <FieldLabel>Additional QA Notes (Optional)</FieldLabel>
            <Textarea
              rows={3}
              value={bugNotes}
              onChange={(e) => setBugNotes(e.target.value)}
              placeholder="Environment, query filter used by Data Team, or dashboard URL…"
            />
          </Field>

          <p className="text-xs text-[var(--muted)]">
            UI values, expected Reference values, numeric deltas, and tolerance settings for{" "}
            <strong className="font-mono text-[var(--foreground)]">{bugTarget?.rowKey}</strong> will be attached automatically to the bug description.
          </p>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              disabled={creatingBug}
              onClick={() => setBugTarget(null)}
            >
              Cancel
            </Button>
            <Button disabled={creatingBug || !bugTitle.trim()} onClick={() => void handleConfirmCreateBug()}>
              {creatingBug ? <IconLoader2 size={15} className="animate-spin" /> : <IconBug size={15} />}
              Create Bug
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
