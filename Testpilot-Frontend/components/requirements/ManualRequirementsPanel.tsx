"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useState } from "react";
import Link from "next/link";
import {
  IconCheck,
  IconEdit,
  IconLink,
  IconLoader2,
  IconPlus,
  IconSearch,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import {
  createManualRequirement,
  deleteManualRequirement,
  linkManualRequirementTestCases,
  listManualRequirements,
  listTestCases,
  unlinkManualRequirementTestCase,
  updateManualRequirement,
  type ManualRequirementItem,
  type TestCaseListItem,
} from "@/lib/api";
import { Button, ConfirmModal, Input, Select, Textarea } from "@/components/ui";

const REQ_PRIORITIES = ["Critical", "High", "Medium", "Low"];
const REQ_STATUSES = ["Draft", "In Review", "Approved", "Deprecated"];

function statusBadgeTone(status: string): string {
  switch (status) {
    case "Approved":
      return "bg-[var(--success-soft,#DCFCE7)] text-[var(--success-foreground,#15803D)]";
    case "In Review":
      return "bg-[var(--brand-soft)] text-[var(--accent-light)]";
    case "Deprecated":
      return "bg-[var(--surface-tertiary)] text-[var(--muted-soft)]";
    default:
      return "bg-[var(--warning-soft,#FEF3C7)] text-[var(--warning-foreground,#B45309)]";
  }
}

function priorityColor(priority: string): string {
  switch (priority.toLowerCase()) {
    case "critical":
      return "text-red-500";
    case "high":
      return "text-orange-500";
    case "medium":
      return "text-yellow-500";
    default:
      return "text-[var(--muted-soft)]";
  }
}

export interface ManualRequirementsPanelHandle {
  openCreate: () => void;
}

const ManualRequirementsPanel = forwardRef<
  ManualRequirementsPanelHandle,
  {
    projectId: string;
    onChanged?: () => void;
  }
>(function ManualRequirementsPanel({ projectId, onChanged }, ref) {
  const [items, setItems] = useState<ManualRequirementItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [coverageFilter, setCoverageFilter] = useState<"" | "covered" | "uncovered">("");

  // Create / Edit modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ManualRequirementItem | null>(null);
  const [reqKey, setReqKey] = useState("");
  const [title, setTitle] = useState("");
  const [moduleName, setModuleName] = useState("");
  const [sourceDoc, setSourceDoc] = useState("");
  const [priority, setPriority] = useState("Medium");
  const [status, setStatus] = useState("Approved");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete confirmation state
  const [pendingDelete, setPendingDelete] = useState<ManualRequirementItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Link Test Cases modal state
  const [linkingReq, setLinkingReq] = useState<ManualRequirementItem | null>(null);
  const [availableCases, setAvailableCases] = useState<TestCaseListItem[]>([]);
  const [casesLoading, setCasesLoading] = useState(false);
  const [caseSearch, setCaseSearch] = useState("");
  const [selectedCaseIds, setSelectedCaseIds] = useState<Set<string>>(new Set());
  const [linkingSaving, setLinkingSaving] = useState(false);
  const [expandedLinkedIds, setExpandedLinkedIds] = useState<Record<string, boolean>>({});

  const loadRequirements = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listManualRequirements(projectId);
      setItems(res.list ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load manual requirements");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    listManualRequirements(projectId)
      .then((res) => {
        if (!cancelled) {
          setItems(res.list ?? []);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load manual requirements");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter && item.status !== statusFilter) return false;
      if (coverageFilter === "covered" && item.linkedTestCases.length === 0) return false;
      if (coverageFilter === "uncovered" && item.linkedTestCases.length > 0) return false;
      if (!q) return true;
      return (
        item.reqKey.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.module.toLowerCase().includes(q) ||
        item.sourceDoc.toLowerCase().includes(q)
      );
    });
  }, [coverageFilter, items, search, statusFilter]);

  function openCreateModal() {
    setEditingItem(null);
    setReqKey("");
    setTitle("");
    setModuleName("");
    setSourceDoc("");
    setPriority("Medium");
    setStatus("Approved");
    setDescription("");
    setFormError(null);
    setFormOpen(true);
  }

  useImperativeHandle(ref, () => ({
    openCreate: openCreateModal,
  }));

  function openEditModal(item: ManualRequirementItem) {
    setEditingItem(item);
    setReqKey(item.reqKey);
    setTitle(item.title);
    setModuleName(item.module);
    setSourceDoc(item.sourceDoc);
    setPriority(item.priority);
    setStatus(item.status);
    setDescription(item.description);
    setFormError(null);
    setFormOpen(true);
  }

  async function handleSaveForm(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setFormError("Requirement title is required.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      if (editingItem) {
        await updateManualRequirement(projectId, editingItem.id, {
          reqKey: reqKey.trim() || editingItem.reqKey,
          title: title.trim(),
          module: moduleName.trim(),
          sourceDoc: sourceDoc.trim(),
          priority,
          status,
          description: description.trim(),
        });
      } else {
        await createManualRequirement(projectId, {
          reqKey: reqKey.trim() || undefined,
          title: title.trim(),
          module: moduleName.trim(),
          sourceDoc: sourceDoc.trim(),
          priority,
          status,
          description: description.trim(),
        });
      }
      setFormOpen(false);
      await loadRequirements();
      onChanged?.();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to save requirement");
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteManualRequirement(projectId, pendingDelete.id);
      setPendingDelete(null);
      await loadRequirements();
      onChanged?.();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete requirement");
    } finally {
      setDeleting(false);
    }
  }

  async function openLinkModal(item: ManualRequirementItem) {
    setLinkingReq(item);
    setCaseSearch("");
    setSelectedCaseIds(new Set());
    setCasesLoading(true);
    try {
      const res = await listTestCases(projectId, { limit: 250 });
      setAvailableCases(res.list ?? []);
    } catch {
      setAvailableCases([]);
    } finally {
      setCasesLoading(false);
    }
  }

  const filteredAvailableCases = useMemo(() => {
    if (!linkingReq) return [];
    const alreadyLinked = new Set(linkingReq.linkedTestCases.map((t) => t.id));
    const q = caseSearch.trim().toLowerCase();
    return availableCases.filter((tc) => {
      if (alreadyLinked.has(tc.id)) return false;
      if (!q) return true;
      return (
        tc.externalId.toLowerCase().includes(q) ||
        tc.title.toLowerCase().includes(q) ||
        (tc.component ?? "").toLowerCase().includes(q)
      );
    });
  }, [availableCases, caseSearch, linkingReq]);

  async function handleConfirmLink() {
    if (!linkingReq || selectedCaseIds.size === 0 || linkingSaving) return;
    setLinkingSaving(true);
    try {
      await linkManualRequirementTestCases(projectId, linkingReq.id, Array.from(selectedCaseIds));
      setLinkingReq(null);
      await loadRequirements();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to link test cases");
    } finally {
      setLinkingSaving(false);
    }
  }

  async function handleUnlinkTestCase(requirementId: string, testcaseId: string) {
    try {
      await unlinkManualRequirementTestCase(projectId, requirementId, testcaseId);
      await loadRequirements();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to unlink test case");
    }
  }

  return (
    <div className="space-y-4">
      <ConfirmModal
        open={pendingDelete !== null}
        title="Delete requirement?"
        message={`"${pendingDelete?.reqKey ?? ""} — ${pendingDelete?.title ?? ""}" will be removed from this project's requirements.`}
        confirmLabel="Delete"
        loading={deleting}
        loadingLabel="Deleting…"
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          setPendingDelete(null);
          setDeleteError(null);
        }}
      />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap">
        <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <IconSearch
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-soft)]"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Req ID, title, module, BRD…"
            className="pl-9 text-[13px]"
          />
        </div>
        <div className="w-40 shrink-0">
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="text-[13px]"
          >
            <option value="">All Statuses</option>
            {REQ_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-40 shrink-0">
          <Select
            value={coverageFilter}
            onChange={(e) => setCoverageFilter(e.target.value as "" | "covered" | "uncovered")}
            className="text-[13px]"
          >
            <option value="">All Coverage</option>
            <option value="covered">Covered</option>
            <option value="uncovered">Uncovered</option>
          </Select>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 py-12 text-sm text-[var(--muted)]">
          <IconLoader2 size={16} className="animate-spin" />
          Loading manual requirements…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-10 text-center">
          <p className="text-base font-semibold text-[var(--foreground)]">
            No manual requirements yet
          </p>
          <p className="mt-1.5 text-sm text-[var(--muted)]">
            Break down your BRD / PRD / TRD into requirements here and link them to test cases for full ISTQB traceability — no Jira or Notion required.
          </p>
          <div className="mt-4 flex justify-center">
            <Button onClick={openCreateModal}>
              <IconPlus size={16} />
              Add First Requirement
            </Button>
          </div>
        </div>
      ) : filteredItems.length === 0 ? (
        <div data-slot="card" className="shadow-card rounded-[8px] bg-[var(--card)] p-8 text-center text-[13px] text-[var(--muted-foreground)]">
          No requirements match your current search or filter.
        </div>
      ) : (
        <div data-slot="card" className="shadow-card overflow-x-auto rounded-[8px] bg-[var(--card)]">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-soft)]">
                <th className="w-[105px] whitespace-nowrap px-3.5 py-2.5">Req ID</th>
                <th className="w-[140px] px-3.5 py-2.5">Module / Endpoint</th>
                <th className="min-w-[220px] px-3.5 py-2.5">Requirement</th>
                <th className="w-[140px] px-3.5 py-2.5">Source Reference</th>
                <th className="w-[84px] whitespace-nowrap px-3.5 py-2.5">Priority</th>
                <th className="w-[100px] whitespace-nowrap px-3.5 py-2.5">Status</th>
                <th className="w-[190px] px-3.5 py-2.5">Linked Test Cases</th>
                <th className="w-[84px] whitespace-nowrap px-3.5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filteredItems.map((item) => (
                <tr
                  key={item.id}
                  tabIndex={0}
                  onClick={() => openEditModal(item)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      openEditModal(item);
                    }
                  }}
                  className="cursor-pointer transition-colors hover:bg-[var(--surface-secondary)]/30"
                >
                  <td className="whitespace-nowrap px-3.5 py-2.5 align-top font-mono text-xs font-semibold text-[var(--accent-light)]">
                    {item.reqKey}
                  </td>
                  <td className="px-3.5 py-2.5 align-top text-xs text-[var(--foreground)]">
                    {item.module || <span className="text-[var(--muted)] opacity-40">—</span>}
                  </td>
                  <td className="px-3.5 py-2.5 align-top">
                    <div className="font-medium text-[var(--foreground)]">{item.title}</div>
                    {item.description && (
                      <p className="mt-0.5 line-clamp-2 text-xs text-[var(--muted)]">
                        {item.description}
                      </p>
                    )}
                  </td>
                  <td className="px-3.5 py-2.5 align-top text-xs text-[var(--muted)]">
                    {item.sourceDoc || <span className="opacity-40">—</span>}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 align-top">
                    <span className={`text-xs font-medium ${priorityColor(item.priority)}`}>
                      {item.priority}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 align-top">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${statusBadgeTone(item.status)}`}
                    >
                      {item.status}
                    </span>
                  </td>
                  <td className="px-3.5 py-2.5 align-top">
                    {(() => {
                      const MAX_VISIBLE = 3;
                      const isExpanded = Boolean(expandedLinkedIds[item.id]);
                      const visibleCases = isExpanded
                        ? item.linkedTestCases
                        : item.linkedTestCases.slice(0, MAX_VISIBLE);
                      const hiddenCount = Math.max(0, item.linkedTestCases.length - MAX_VISIBLE);
                      return (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {visibleCases.map((tc) => (
                            <span
                              key={tc.id}
                              title={tc.title}
                              className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-secondary)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--foreground)]"
                            >
                              <Link
                                href={`/projects/${projectId}/testcases`}
                                onClick={(e) => e.stopPropagation()}
                                className="hover:text-[var(--accent-light)] hover:underline"
                              >
                                {tc.externalId}
                              </Link>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleUnlinkTestCase(item.id, tc.id);
                                }}
                                title={`Unlink ${tc.externalId}`}
                                className="text-[var(--muted-soft)] hover:text-[var(--error-foreground)]"
                              >
                                <IconX size={11} />
                              </button>
                            </span>
                          ))}
                          {hiddenCount > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedLinkedIds((prev) => ({ ...prev, [item.id]: !isExpanded }));
                              }}
                              className="inline-flex cursor-pointer items-center rounded border border-[var(--border)] bg-[var(--background)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent-light)] hover:border-[var(--brand-primary)] hover:bg-[var(--brand-soft)]"
                            >
                              {isExpanded ? "Show less" : `+${hiddenCount} more`}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void openLinkModal(item);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-dashed border-[var(--border)] px-1.5 py-0.5 text-[11px] text-[var(--muted)] hover:border-[var(--brand-primary)] hover:text-[var(--accent-light)]"
                          >
                            <IconLink size={11} />
                            Link
                          </button>
                        </div>
                      );
                    })()}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 text-right align-top">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditModal(item);
                        }}
                        title="Edit requirement"
                        className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--brand-soft)] hover:text-[var(--accent-light)]"
                      >
                        <IconEdit size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteError(null);
                          setPendingDelete(item);
                        }}
                        title="Delete requirement"
                        className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--error-soft,#FEE2E2)] hover:text-[var(--error-foreground,#B91C1C)]"
                      >
                        <IconTrash size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create / Edit Modal */}
      {formOpen && (
        <div
          role="presentation"
          onClick={() => setFormOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4 backdrop-blur-sm animate-modal-backdrop"
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-[10px] border border-[var(--border)] bg-[var(--surface-overlay)] p-5 shadow-[var(--shadow-elevated)] animate-modal-scale"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[var(--foreground)]">
                {editingItem ? "Edit Requirement" : "New Manual Requirement"}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="text-[var(--muted)] hover:text-[var(--foreground)]"
              >
                <IconX size={18} />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveForm(e)} className="mt-4 space-y-3">
              {formError && (
                <p className="rounded-lg border border-[var(--error)] bg-[var(--error-soft,transparent)] px-3 py-2 text-xs text-[var(--error-foreground)]">
                  {formError}
                </p>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--muted)]">
                    Requirement ID
                  </label>
                  <Input
                    value={reqKey}
                    onChange={(e) => setReqKey(e.target.value)}
                    placeholder="Auto (e.g. REQ-MANUAL-001)"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--muted)]">
                    Module / Menu / Endpoint
                  </label>
                  <Input
                    value={moduleName}
                    onChange={(e) => setModuleName(e.target.value)}
                    placeholder="e.g. Covering Flag AKUA"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--muted)]">
                  Requirement Title *
                </label>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. User aktif dapat mengakses sub menu Covering Flag AKUA"
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--muted)]">
                  Source Document Reference
                </label>
                <Input
                  value={sourceDoc}
                  onChange={(e) => setSourceDoc(e.target.value)}
                  placeholder="e.g. BRD_AKUA_v1.2.pdf (Hal. 8, §3.1)"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--muted)]">
                    Priority
                  </label>
                  <Select value={priority} onChange={(e) => setPriority(e.target.value)}>
                    {REQ_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--muted)]">
                    Status
                  </label>
                  <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                    {REQ_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--muted)]">
                  Description / Acceptance Criteria
                </label>
                <Textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Detail requirement or acceptance criteria…"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" onClick={() => setFormOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : editingItem ? "Save Changes" : "Create Requirement"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Link Test Cases Modal */}
      {linkingReq && (
        <div
          role="presentation"
          onClick={() => setLinkingReq(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4 backdrop-blur-sm animate-modal-backdrop"
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[80vh] w-full max-w-xl flex-col rounded-[10px] border border-[var(--border)] bg-[var(--surface-overlay)] p-5 shadow-[var(--shadow-elevated)] animate-modal-scale"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-[var(--foreground)]">
                  Link Test Cases to {linkingReq.reqKey}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--muted)]">{linkingReq.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setLinkingReq(null)}
                className="text-[var(--muted)] hover:text-[var(--foreground)]"
              >
                <IconX size={18} />
              </button>
            </div>
            <div className="mt-3">
              <Input
                value={caseSearch}
                onChange={(e) => setCaseSearch(e.target.value)}
                placeholder="Search test cases by ID, title, or module…"
              />
            </div>
            <div className="mt-3 min-h-[200px] flex-1 overflow-y-auto rounded-lg border border-[var(--border)] divide-y divide-[var(--border-subtle)]">
              {casesLoading ? (
                <div className="flex items-center justify-center py-8 text-xs text-[var(--muted)]">
                  <IconLoader2 size={15} className="mr-2 animate-spin" />
                  Loading test cases…
                </div>
              ) : filteredAvailableCases.length === 0 ? (
                <p className="py-8 text-center text-xs text-[var(--muted)]">
                  No matching unlinked test cases found.
                </p>
              ) : (
                filteredAvailableCases.map((tc) => {
                  const checked = selectedCaseIds.has(tc.id);
                  return (
                    <label
                      key={tc.id}
                      className="flex cursor-pointer items-center gap-3 px-3 py-2 text-xs hover:bg-[var(--surface-secondary)]"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setSelectedCaseIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(tc.id)) next.delete(tc.id);
                            else next.add(tc.id);
                            return next;
                          });
                        }}
                        className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                      />
                      <span className="shrink-0 font-mono text-[11px] font-semibold text-[var(--accent-light)]">
                        {tc.externalId}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[var(--foreground)]">
                        {tc.title}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
            <div className="mt-4 flex items-center justify-between">
              <span className="text-xs text-[var(--muted)]">
                {selectedCaseIds.size} selected
              </span>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setLinkingReq(null)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={selectedCaseIds.size === 0 || linkingSaving}
                  onClick={() => void handleConfirmLink()}
                >
                  <IconCheck size={14} />
                  {linkingSaving ? "Linking…" : `Link (${selectedCaseIds.size})`}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export default ManualRequirementsPanel;
