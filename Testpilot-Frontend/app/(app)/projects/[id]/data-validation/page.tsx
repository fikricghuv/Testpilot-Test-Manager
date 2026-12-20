"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useParams } from "@/lib/routeParams";
import {
  IconColumns3,
  IconLoader2,
  IconPlayerPlay,
  IconPlus,
  IconSearch,
  IconTrash,
} from "@tabler/icons-react";
import {
  createDataValidationSuite,
  deleteDataValidationSuite,
  listDataValidationSuites,
  type DataValidationMode,
  type DataValidationRunStatus,
  type DataValidationSuiteRecord,
} from "@/lib/api";
import {
  Button,
  Card,
  ConfirmModal,
  EmptyStateBlock,
  Field,
  FieldLabel,
  Input,
  Modal,
  Select,
  StatusChip,
  Textarea,
} from "@/components/ui";
import { DataValidationListSkeleton } from "@/components/skeletons";
import { Breadcrumbs, ListWorkspaceLayout, PageHeader } from "@/components/workflows";
import { useProjectData } from "@/components/project/ProjectDataProvider";
import { ValidationRunWizard } from "@/components/data-validation/ValidationRunWizard";

function runStatusTone(status: DataValidationRunStatus): "neutral" | "info" | "success" | "error" {
  switch (status) {
    case "passed":
      return "success";
    case "failed":
    case "error":
      return "error";
    case "processing":
      return "info";
    default:
      return "neutral";
  }
}

export default function DataValidationPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const router = useRouter();
  const { project } = useProjectData();
  const projectSettings =
    project?.settings && typeof project.settings === "object" && !Array.isArray(project.settings)
      ? (project.settings as Record<string, unknown>)
      : {};
  const isDataValidationEnabled =
    typeof projectSettings.enableDataValidation === "boolean" ? projectSettings.enableDataValidation : false;

  const [suites, setSuites] = useState<DataValidationSuiteRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [modeFilter, setModeFilter] = useState<"all" | DataValidationMode>("all");

  // Create Suite modal
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [dataMode, setDataMode] = useState<DataValidationMode>("table");
  const [startRunAfterCreate, setStartRunAfterCreate] = useState(true);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Quick New Run Wizard directly from list
  const [wizardSuite, setWizardSuite] = useState<DataValidationSuiteRecord | null>(null);

  // Delete Suite modal
  const [deleteTarget, setDeleteTarget] = useState<DataValidationSuiteRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadSuites = useCallback(async () => {
    if (!projectId) return;
    try {
      const res = await listDataValidationSuites(projectId);
      setSuites(res.list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Data Validation suites.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    listDataValidationSuites(projectId)
      .then((res) => {
        if (cancelled) return;
        setSuites(res.list);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load Data Validation suites.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const filteredSuites = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suites.filter((s) => {
      if (modeFilter !== "all" && s.dataMode !== modeFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.description ? s.description.toLowerCase().includes(q) : false)
      );
    });
  }, [suites, search, modeFilter]);

  const handleCreateSuite = async () => {
    if (!projectId || !name.trim()) return;
    setCreating(true);
    setFormError(null);
    try {
      const res = await createDataValidationSuite(projectId, {
        name: name.trim(),
        description: description.trim() || null,
        dataMode,
      });
      setCreateOpen(false);
      setName("");
      setDescription("");
      setDataMode("table");
      await loadSuites();

      if (startRunAfterCreate) {
        setWizardSuite(res.suite);
      } else {
        router.push(`/projects/${projectId}/data-validation/${res.suite.id}`);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to create validation suite.");
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteSuite = async () => {
    if (!projectId || !deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteDataValidationSuite(projectId, deleteTarget.id);
      setDeleteTarget(null);
      await loadSuites();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete validation suite.");
    } finally {
      setDeleting(false);
    }
  };

  if (!isDataValidationEnabled) {
    return (
      <ListWorkspaceLayout
        className="animate-enter"
        header={
          <PageHeader
            breadcrumb={
              <Breadcrumbs
                items={[
                  { label: "Projects", href: "/projects" },
                  { label: typeof project?.name === "string" ? project.name : "Project", href: `/projects/${projectId}` },
                  { label: "Data Validation" },
                ]}
              />
            }
            title="Data Validation"
          />
        }
      >
        <Card className="p-8 text-center space-y-3">
          <h2 className="text-base font-semibold text-[var(--foreground)]">
            Menu Data Validation tidak aktif di project ini
          </h2>
          <p className="text-sm text-[var(--muted)]">
            Aktifkan modul <strong>Data Validation</strong> di Project Settings jika Anda ingin menggunakan fitur ini.
          </p>
          <div className="pt-1">
            <Link href={`/projects/${projectId}/settings`}>
              <Button variant="primary" size="sm">
                Buka Project Settings
              </Button>
            </Link>
          </div>
        </Card>
      </ListWorkspaceLayout>
    );
  }

  if (loading) {
    return <DataValidationListSkeleton />;
  }

  return (
    <ListWorkspaceLayout
      className="animate-enter"
      header={
        <PageHeader
          breadcrumb={
            <Breadcrumbs
              items={[
                {
                  label: typeof project?.name === "string" ? project.name : "Project",
                  href: `/projects/${projectId}`,
                },
                { label: "Data Validation" },
              ]}
            />
          }
          title="Data Validation"
          subtitle="Compare UI tables and KPI summary cards against Data Team baseline datasets using Excel/CSV or Screenshot extraction."
          actions={
            <Button
              onClick={() => {
                setFormError(null);
                setCreateOpen(true);
              }}
              data-testid="new-data-validation-suite-btn"
            >
              <IconPlus size={16} />
              New Validation Suite
            </Button>
          }
        />
      }
    >
      {error ? (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
        >
          {error}
        </div>
      ) : null}

      {suites.length > 0 ? (
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative max-w-sm flex-1">
            <IconSearch
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search validation suites…"
              aria-label="Search validation suites"
              className="pl-9 text-sm"
            />
          </div>
          <div className="flex items-center gap-1.5">
            {(["all", "table", "kpi"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setModeFilter(m)}
                className={`min-h-[44px] sm:min-h-0 rounded-md px-3 py-1.5 text-xs font-medium transition-[background-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
                  modeFilter === m
                    ? "bg-[var(--brand-primary)] text-white"
                    : "bg-[var(--surface-secondary)] text-[var(--foreground)] hover:bg-[var(--surface-raised)]"
                }`}
              >
                {m === "all" ? "All Modes" : m === "table" ? "Table / List" : "KPI Cards"}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {suites.length === 0 ? (
        <Card className="p-8">
          <EmptyStateBlock
            className="!border-0 !bg-transparent !p-2 !shadow-none"
            icon={<IconColumns3 size={28} />}
            title="No data validation suites yet"
            description="Create a validation suite to compare UI tables or dashboard KPIs with reference files from the Data Team."
            action={
              <Button onClick={() => setCreateOpen(true)}>
                <IconPlus size={16} />
                Create Validation Suite
              </Button>
            }
          />
        </Card>
      ) : filteredSuites.length === 0 ? (
        <Card className="p-8">
          <EmptyStateBlock
            className="!border-0 !bg-transparent !p-2 !shadow-none"
            icon={<IconSearch size={26} />}
            title="No matching suites"
            description="No validation suites match your current search or mode filter."
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border)] bg-[var(--surface-secondary)] text-xs uppercase text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-3 font-medium">Suite</th>
                  <th className="px-4 py-3 font-medium">Data Mode</th>
                  <th className="px-4 py-3 font-medium">Saved Rules</th>
                  <th className="px-4 py-3 font-medium">Last Status</th>
                  <th className="px-4 py-3 font-medium">Match Rate</th>
                  <th className="px-4 py-3 font-medium">Discrepancies</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filteredSuites.map((suite) => {
                  const latest = suite.latestRun;
                  const sum = latest?.summary;
                  const discrepancies = sum
                    ? sum.mismatchCount + sum.missingInUiCount + sum.extraInUiCount
                    : null;

                  return (
                    <tr
                      key={suite.id}
                      onClick={() =>
                        router.push(`/projects/${projectId}/data-validation/${suite.id}`)
                      }
                      className="cursor-pointer transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/50"
                    >
                      <td className="px-4 py-3">
                        <Link
                          href={`/projects/${projectId}/data-validation/${suite.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="font-medium text-[var(--foreground)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                        >
                          {suite.name}
                        </Link>
                        {suite.description ? (
                          <p className="mt-0.5 line-clamp-1 text-xs text-[var(--muted)]">
                            {suite.description}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span className="inline-block rounded bg-[var(--surface-secondary)] px-2 py-0.5 font-mono uppercase text-[var(--foreground)]">
                          {suite.dataMode === "kpi" ? "KPI Key-Value" : "Table"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--muted)]">
                        {suite.dataMode === "table"
                          ? suite.config.columnMappings.length > 0
                            ? `${suite.config.columnMappings.length} cols · Tol: ${suite.config.tolerance.type}`
                            : "Auto-map on first run"
                          : `Tol: ${suite.config.tolerance.type}`}
                      </td>
                      <td className="px-4 py-3">
                        {latest ? (
                          <StatusChip tone={runStatusTone(latest.status)}>
                            {latest.status}
                          </StatusChip>
                        ) : (
                          <span className="text-xs text-[var(--muted)]">Never run</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[var(--foreground)]">
                        {sum ? `${sum.matchRate.toFixed(2)}%` : "—"}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">
                        {discrepancies !== null ? (
                          <span
                            className={
                              discrepancies > 0
                                ? "font-semibold text-red-600 dark:text-red-400"
                                : "text-emerald-600 dark:text-emerald-400"
                            }
                          >
                            {discrepancies === 0 ? "0 issues" : `${discrepancies.toLocaleString()} issues`}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td
                        className="px-4 py-3 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => setWizardSuite(suite)}
                          >
                            <IconPlayerPlay size={14} />
                            New Run
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Delete ${suite.name}`}
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteTarget(suite);
                            }}
                          >
                            <IconTrash size={14} />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Create Suite Modal */}
      <Modal
        open={createOpen}
        onClose={() => {
          if (!creating) setCreateOpen(false);
        }}
        title="New Data Validation Suite"
      >
        <div className="space-y-4">
          {formError ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
            >
              {formError}
            </div>
          ) : null}

          <Field>
            <FieldLabel>Suite Name</FieldLabel>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Daily Merchant Settlement Table, Executive Revenue KPIs"
              autoFocus
            />
          </Field>

          <Field>
            <FieldLabel>Data Structure Mode</FieldLabel>
            <Select
              value={dataMode}
              onChange={(e) => setDataMode(e.target.value as DataValidationMode)}
            >
              <option value="table">
                Table / List (Rows &amp; Columns matched by Key Column)
              </option>
              <option value="kpi">
                KPI Summary Cards / Key-Value Metrics (e.g. Total Revenue, Active Users)
              </option>
            </Select>
          </Field>

          <Field>
            <FieldLabel>Description (Optional)</FieldLabel>
            <Textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Dashboard page URL, BigQuery/Metabase reference query, or validation notes…"
            />
          </Field>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--foreground)]">
            <input
              type="checkbox"
              checked={startRunAfterCreate}
              onChange={(e) => setStartRunAfterCreate(e.target.checked)}
            />
            Immediately open Upload &amp; Compare wizard after creating suite
          </label>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              disabled={creating}
              onClick={() => setCreateOpen(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={creating || !name.trim()}
              onClick={() => void handleCreateSuite()}
            >
              {creating ? <IconLoader2 size={15} className="animate-spin" /> : <IconPlus size={15} />}
              Create Suite
            </Button>
          </div>
        </div>
      </Modal>

      {/* New Validation Run Wizard */}
      {wizardSuite ? (
        <ValidationRunWizard
          open={true}
          onClose={() => setWizardSuite(null)}
          projectId={projectId}
          suite={wizardSuite}
          onRunCompleted={(createdRun) => {
            const targetSuiteId = wizardSuite.id;
            setWizardSuite(null);
            router.push(
              `/projects/${projectId}/data-validation/${targetSuiteId}?runId=${createdRun.id}`
            );
          }}
        />
      ) : null}

      {/* Delete Confirmation */}
      <ConfirmModal
        open={deleteTarget !== null}
        title="Delete Validation Suite"
        message={`Are you sure you want to delete "${deleteTarget?.name ?? ""}" and its run history?`}
        confirmLabel="Delete Suite"
        loading={deleting}
        error={deleteError}
        onConfirm={() => void handleDeleteSuite()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </ListWorkspaceLayout>
  );
}
