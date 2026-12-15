"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useParams } from "@/lib/routeParams";
import {
  IconCheck,
  IconColumns3,
  IconHistory,
  IconLoader2,
  IconPlayerPlay,
  IconSettings,
} from "@tabler/icons-react";
import {
  getDataValidationSuite,
  listDataValidationRuns,
  updateDataValidationSuite,
  type DataValidationRunRecord,
  type DataValidationRunStatus,
  type DataValidationSuiteRecord,
  type DataValidationToleranceType,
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
import { DataValidationSuiteSkeleton } from "@/components/skeletons";
import { Breadcrumbs, ListWorkspaceLayout, PageHeader } from "@/components/workflows";
import { useProjectData } from "@/components/project/ProjectDataProvider";
import { DiffResultView } from "@/components/data-validation/DiffResultView";
import { ValidationRunWizard } from "@/components/data-validation/ValidationRunWizard";

function runTone(status: DataValidationRunStatus): "neutral" | "info" | "success" | "error" {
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

function SuiteDetailContent() {
  const { id: projectId, suiteId } = useParams<{ id: string; suiteId: string }>();
  const searchParams = useSearchParams();
  const requestedRunId = searchParams.get("runId");
  const { project } = useProjectData();

  const [suite, setSuite] = useState<DataValidationSuiteRecord | null>(null);
  const [runs, setRuns] = useState<DataValidationRunRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(requestedRunId);
  const [activeTab, setActiveTab] = useState<"results" | "rules">("results");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);

  // Edit Suite metadata & default tolerance modal
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editTolType, setEditTolType] = useState<DataValidationToleranceType>("exact");
  const [editTolValue, setEditTolValue] = useState("0");
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const loadData = useCallback(
    async (preferredRunId?: string | null) => {
      if (!projectId || !suiteId) return;
      try {
        const [suiteRes, runsRes] = await Promise.all([
          getDataValidationSuite(projectId, suiteId),
          listDataValidationRuns(projectId, suiteId, 40),
        ]);
        setSuite(suiteRes.suite);
        setRuns(runsRes.list);
        setError(null);

        setSelectedRunId((prev) => {
          const target = preferredRunId ?? prev;
          if (target && runsRes.list.some((r) => r.id === target)) return target;
          return runsRes.list[0]?.id ?? null;
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load validation suite.");
      } finally {
        setLoading(false);
      }
    },
    [projectId, suiteId]
  );

  useEffect(() => {
    if (!projectId || !suiteId) return;
    let cancelled = false;
    Promise.all([
      getDataValidationSuite(projectId, suiteId),
      listDataValidationRuns(projectId, suiteId, 40),
    ])
      .then(([suiteRes, runsRes]) => {
        if (cancelled) return;
        setSuite(suiteRes.suite);
        setRuns(runsRes.list);
        setError(null);
        setSelectedRunId((prev) => {
          const target = requestedRunId ?? prev;
          if (target && runsRes.list.some((r) => r.id === target)) return target;
          return runsRes.list[0]?.id ?? null;
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load validation suite.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, suiteId, requestedRunId]);

  const openSettingsModal = () => {
    if (!suite) return;
    setEditName(suite.name);
    setEditDescription(suite.description || "");
    setEditTolType(suite.config.tolerance.type);
    setEditTolValue(String(suite.config.tolerance.value ?? 0));
    setSettingsError(null);
    setSettingsOpen(true);
  };

  const handleSaveSettings = async () => {
    if (!suite || !editName.trim()) return;
    setSavingSettings(true);
    setSettingsError(null);
    try {
      const tolNum = Number(editTolValue);
      const res = await updateDataValidationSuite(projectId, suite.id, {
        name: editName.trim(),
        description: editDescription.trim() || null,
        config: {
          ...suite.config,
          tolerance: {
            type: editTolType,
            value: editTolType === "exact" || !Number.isFinite(tolNum) ? 0 : Math.max(0, tolNum),
          },
        },
      });
      setSuite(res.suite);
      setSettingsOpen(false);
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : "Failed to update suite settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  if (loading) {
    return <DataValidationSuiteSkeleton />;
  }

  if (!suite) {
    return (
      <ListWorkspaceLayout
        header={
          <PageHeader
            breadcrumb={
              <Breadcrumbs
                items={[
                  {
                    label: typeof project?.name === "string" ? project.name : "Project",
                    href: `/projects/${projectId}`,
                  },
                  { label: "Data Validation", href: `/projects/${projectId}/data-validation` },
                  { label: "Not Found" },
                ]}
              />
            }
            title="Validation Suite Not Found"
          />
        }
      >
        <Card className="p-8">
          <EmptyStateBlock
            className="!border-0 !bg-transparent !p-2 !shadow-none"
            icon={<IconColumns3 size={28} />}
            title="Suite could not be loaded"
            description={error || "This validation suite may have been deleted."}
          />
        </Card>
      </ListWorkspaceLayout>
    );
  }

  const activeRun = runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null;

  return (
    <ListWorkspaceLayout
      header={
        <PageHeader
          breadcrumb={
            <Breadcrumbs
              items={[
                {
                  label: typeof project?.name === "string" ? project.name : "Project",
                  href: `/projects/${projectId}`,
                },
                { label: "Data Validation", href: `/projects/${projectId}/data-validation` },
                { label: suite.name },
              ]}
            />
          }
          title={suite.name}
          subtitle={
            suite.description ||
            `${suite.dataMode === "kpi" ? "KPI Summary Card" : "Tabular Row-by-Row"} comparison between UI Data and Reference Data.`
          }
          actions={
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={openSettingsModal}>
                <IconSettings size={15} />
                Suite Settings
              </Button>
              <Button onClick={() => setWizardOpen(true)} data-testid="run-data-validation-btn">
                <IconPlayerPlay size={15} />
                New Validation Run
              </Button>
            </div>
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

      {/* Top View Tabs */}
      <div className="mb-4 flex items-center gap-2 border-b border-[var(--border)] pb-2.5">
        <button
          type="button"
          onClick={() => setActiveTab("results")}
          className={`min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
            activeTab === "results"
              ? "bg-[var(--brand-primary)] text-white"
              : "bg-[var(--surface-secondary)] text-[var(--foreground)]"
          }`}
        >
          <IconHistory size={14} />
          Runs &amp; Comparison Results ({runs.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("rules")}
          className={`min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
            activeTab === "rules"
              ? "bg-[var(--brand-primary)] text-white"
              : "bg-[var(--surface-secondary)] text-[var(--foreground)]"
          }`}
        >
          <IconSettings size={14} />
          Saved Mapping &amp; Rules
        </button>
      </div>

      {activeTab === "rules" ? (
        <Card className="space-y-4 p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <p className="text-xs font-medium text-[var(--muted)]">Data Structure Mode</p>
              <p className="mt-1 font-mono text-sm font-semibold uppercase text-[var(--foreground)]">
                {suite.dataMode === "kpi" ? "KPI Key-Value" : "Table / List"}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-[var(--muted)]">Default Tolerance</p>
              <p className="mt-1 font-mono text-sm font-semibold text-[var(--foreground)]">
                {suite.config.tolerance.type === "exact"
                  ? "Exact match (0 diff)"
                  : suite.config.tolerance.type === "percent"
                    ? `±${suite.config.tolerance.value}%`
                    : `±${suite.config.tolerance.value}`}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-[var(--muted)]">Key Column(s)</p>
              <p className="mt-1 font-mono text-sm font-semibold text-[var(--foreground)]">
                {suite.config.keyColumns.length > 0 ? suite.config.keyColumns.join(", ") : "Auto-detected on run"}
              </p>
            </div>
          </div>

          {suite.dataMode === "table" ? (
            <div className="border-t border-[var(--border)] pt-4">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Saved Column Mappings ({suite.config.columnMappings.length})
              </h3>
              {suite.config.columnMappings.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">
                  No column mappings saved yet. Run a comparison once to save column mappings for future runs.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-md border border-[var(--border)]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[var(--surface-secondary)] text-[var(--muted)]">
                      <tr>
                        <th className="px-3 py-2 font-medium">UI Column</th>
                        <th className="px-3 py-2 font-medium">Reference Column (Data Team)</th>
                        <th className="px-3 py-2 font-medium">Role</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)] font-mono">
                      {suite.config.columnMappings.map((m) => (
                        <tr key={m.uiColumn}>
                          <td className="px-3 py-2 text-[var(--foreground)]">{m.uiColumn}</td>
                          <td className="px-3 py-2 text-[var(--foreground)]">{m.refColumn}</td>
                          <td className="px-3 py-2">
                            {suite.config.keyColumns.includes(m.uiColumn) ? (
                              <StatusChip tone="info">Primary Key</StatusChip>
                            ) : (
                              <span className="text-[var(--muted)]">Value Check</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}
        </Card>
      ) : runs.length === 0 ? (
        <Card className="p-8">
          <EmptyStateBlock
            className="!border-0 !bg-transparent !p-2 !shadow-none"
            icon={<IconColumns3 size={28} />}
            title="No validation runs yet"
            description="Upload UI Data (Excel/CSV or Screenshot) and Reference Data from the Data Team to execute your first comparison."
            action={
              <Button onClick={() => setWizardOpen(true)}>
                <IconPlayerPlay size={16} />
                Start First Validation Run
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {/* Run History Selector Bar */}
          <Card className="p-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--muted)]">
                <IconHistory size={15} />
                <span>Run History:</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {runs.slice(0, 8).map((r, idx) => {
                  const isSelected = activeRun?.id === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setSelectedRunId(r.id)}
                      className={`min-h-[40px] sm:min-h-0 inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
                        isSelected
                          ? "border-[var(--brand-primary)] bg-[var(--surface-secondary)] font-semibold text-[var(--foreground)]"
                          : "border-[var(--border)] bg-transparent text-[var(--muted)] hover:text-[var(--foreground)]"
                      }`}
                    >
                      <span>#{runs.length - idx}</span>
                      <StatusChip tone={runTone(r.status)}>{r.summary.matchRate.toFixed(1)}%</StatusChip>
                      <span className="text-[11px]">
                        {new Date(r.createdAt).toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </Card>

          {activeRun ? (
            <DiffResultView
              key={activeRun.id}
              projectId={projectId}
              suite={suite}
              run={activeRun}
            />
          ) : null}
        </div>
      )}

      {/* New Run Wizard */}
      <ValidationRunWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        projectId={projectId}
        suite={suite}
        onRunCompleted={(newRun) => {
          setWizardOpen(false);
          setActiveTab("results");
          void loadData(newRun.id);
        }}
      />

      {/* Suite Settings Modal */}
      <Modal
        open={settingsOpen}
        onClose={() => {
          if (!savingSettings) setSettingsOpen(false);
        }}
        title="Validation Suite Settings"
      >
        <div className="space-y-4">
          {settingsError ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
            >
              {settingsError}
            </div>
          ) : null}

          <Field>
            <FieldLabel>Suite Name</FieldLabel>
            <Input value={editName} onChange={(e) => setEditName(e.target.value)} />
          </Field>

          <Field>
            <FieldLabel>Description</FieldLabel>
            <Textarea
              rows={2}
              value={editDescription}
              onChange={(e) => setEditDescription(e.target.value)}
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>Default Tolerance Type</FieldLabel>
              <Select
                value={editTolType}
                onChange={(e) => setEditTolType(e.target.value as DataValidationToleranceType)}
              >
                <option value="exact">Exact Match</option>
                <option value="absolute">Absolute (± value)</option>
                <option value="percent">Percent (± %)</option>
              </Select>
            </Field>
            {editTolType !== "exact" ? (
              <Field>
                <FieldLabel>Tolerance Value</FieldLabel>
                <Input
                  type="number"
                  min="0"
                  step="any"
                  value={editTolValue}
                  onChange={(e) => setEditTolValue(e.target.value)}
                />
              </Field>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              disabled={savingSettings}
              onClick={() => setSettingsOpen(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={savingSettings || !editName.trim()}
              onClick={() => void handleSaveSettings()}
            >
              {savingSettings ? (
                <IconLoader2 size={15} className="animate-spin" />
              ) : (
                <IconCheck size={15} />
              )}
              Save Changes
            </Button>
          </div>
        </div>
      </Modal>
    </ListWorkspaceLayout>
  );
}

export default function DataValidationSuiteDetailPage() {
  return (
    <Suspense fallback={<DataValidationSuiteSkeleton />}>
      <SuiteDetailContent />
    </Suspense>
  );
}
