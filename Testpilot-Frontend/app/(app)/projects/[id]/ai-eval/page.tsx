"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "@/lib/routeParams";
import {
  IconCheck,
  IconPencil,
  IconPlayerPlay,
  IconPlus,
  IconSparkles,
  IconTrash,
} from "@tabler/icons-react";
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
import { ProjectAiEvalSkeleton } from "@/components/skeletons";
import { Breadcrumbs, ListWorkspaceLayout, PageHeader } from "@/components/workflows";
import { isAttemptPassed, ProjectRunDetailModal } from "@/components/ai-eval/ProjectRunDetailModal";
import { useProjectData } from "@/components/project/ProjectDataProvider";
import { BugSeverity, createBug } from "@/lib/api";
import {
  createProjectAiTarget,
  createProjectEvalDataset,
  deleteProjectAiTarget,
  deleteProjectEvalDataset,
  listProjectAiTargets,
  listProjectEvalDatasets,
  listProjectEvalRuns,
  ProjectAiTarget,
  ProjectEvalAssertions,
  ProjectEvalAttempt,
  ProjectEvalDatasetItem,
  ProjectEvalRun,
  submitProjectEvalReview,
  triggerProjectEvalRun,
  updateProjectAiTarget,
  updateProjectEvalDataset,
} from "@/lib/projectAiEvalApi";

type ActiveTab = "runs" | "datasets" | "targets";

export default function ProjectAiEvalPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const { project } = useProjectData();

  const [tab, setTab] = useState<ActiveTab>("runs");
  const [targets, setTargets] = useState<ProjectAiTarget[]>([]);
  const [datasets, setDatasets] = useState<ProjectEvalDatasetItem[]>([]);
  const [runs, setRuns] = useState<ProjectEvalRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modals
  const [showTargetModal, setShowTargetModal] = useState(false);
  const [editingTargetId, setEditingTargetId] = useState<string | null>(null);
  const [showDatasetModal, setShowDatasetModal] = useState(false);
  const [editingDatasetId, setEditingDatasetId] = useState<string | null>(null);
  const [showRunModal, setShowRunModal] = useState(false);
  const [selectedRun, setSelectedRun] = useState<ProjectEvalRun | null>(null);
  const [reviewingItem, setReviewingItem] = useState<{ runId: string; datasetId: string } | null>(null);

  // Target form
  const [tName, setTName] = useState("");
  const [tUrl, setTUrl] = useState("");
  const [tAuthHeader, setTAuthHeader] = useState("");
  const [tBodyTemplate, setTBodyTemplate] = useState('{"prompt": "{{prompt}}"}');
  const [tResponsePath, setTResponsePath] = useState("answer");

  // Dataset form
  const [dTitle, setDTitle] = useState("");
  const [dCategory, setDCategory] = useState<ProjectEvalDatasetItem["category"]>("normal");
  const [dSeverity, setDSeverity] = useState<ProjectEvalDatasetItem["severity"]>("high");
  const [dPrompt, setDPrompt] = useState("");
  const [dExpected, setDExpected] = useState("");
  const [dForbidden, setDForbidden] = useState("");
  const [dMustContain, setDMustContain] = useState("");
  const [dMustNotContain, setDMustNotContain] = useState("");
  const [dRegexMatch, setDRegexMatch] = useState("");
  const [dRequireJson, setDRequireJson] = useState(false);
  const [dMaxLatencyMs, setDMaxLatencyMs] = useState("");

  // Create Bug from Attempt modal
  const [bugDraft, setBugDraft] = useState<{
    title: string;
    severity: BugSeverity;
    description: string;
  } | null>(null);
  const [creatingBug, setCreatingBug] = useState(false);
  const [createdBugNotice, setCreatedBugNotice] = useState<{
    id: string;
    title: string;
  } | null>(null);

  // Run form
  const [rTargetId, setRTargetId] = useState("");
  const [rSelectedDatasets, setRSelectedDatasets] = useState<string[]>([]);
  const [rRepetitions, setRRepetitions] = useState(1);
  const [runningEval, setRunningEval] = useState(false);

  // Review form
  const [scores, setScores] = useState({
    accuracy: 4,
    completeness: 4,
    groundedness: 4,
    relevance: 4,
    consistency: 4,
    robustness: 4,
  });
  const [reviewNotes, setReviewNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const loadAll = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    try {
      const [tList, dList, rList] = await Promise.all([
        listProjectAiTargets(projectId),
        listProjectEvalDatasets(projectId),
        listProjectEvalRuns(projectId),
      ]);
      setTargets(tList);
      setDatasets(dList);
      setRuns(rList);
      if (tList.length > 0 && !rTargetId) setRTargetId(tList[0].targetId);
      setRSelectedDatasets(dList.map((d) => d.datasetId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load project AI evaluation");
    } finally {
      setLoading(false);
    }
  }, [projectId, rTargetId]);

  useEffect(() => {
    queueMicrotask(() => {
    loadAll();
  });
  }, [loadAll]);

  const openNewTargetModal = () => {
    setEditingTargetId(null);
    setTName("");
    setTUrl("");
    setTAuthHeader("");
    setTBodyTemplate('{"prompt": "{{prompt}}"}');
    setTResponsePath("answer");
    setShowTargetModal(true);
  };

  const openEditTargetModal = (t: ProjectAiTarget) => {
    setEditingTargetId(t.targetId);
    setTName(t.name);
    setTUrl(t.endpointUrl);
    setTAuthHeader("");
    setTBodyTemplate(t.requestBodyTemplate);
    setTResponsePath(t.responseTextPath);
    setShowTargetModal(true);
  };

  const handleCreateTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (tAuthHeader.trim()) headers["Authorization"] = tAuthHeader.trim();
      if (editingTargetId) {
        await updateProjectAiTarget(projectId, editingTargetId, {
          name: tName,
          endpointUrl: tUrl,
          headers: tAuthHeader.trim() ? headers : undefined,
          requestBodyTemplate: tBodyTemplate,
          responseTextPath: tResponsePath,
        });
      } else {
        await createProjectAiTarget(projectId, {
          name: tName,
          endpointUrl: tUrl,
          headers,
          requestBodyTemplate: tBodyTemplate,
          responseTextPath: tResponsePath,
        });
      }
      setShowTargetModal(false);
      setEditingTargetId(null);
      setTName("");
      setTUrl("");
      setTAuthHeader("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save target");
    } finally {
      setSaving(false);
    }
  };

  const openNewDatasetModal = () => {
    setEditingDatasetId(null);
    setDTitle("");
    setDCategory("normal");
    setDSeverity("high");
    setDPrompt("");
    setDExpected("");
    setDForbidden("");
    setDMustContain("");
    setDMustNotContain("");
    setDRegexMatch("");
    setDRequireJson(false);
    setDMaxLatencyMs("");
    setShowDatasetModal(true);
  };

  const openEditDatasetModal = (d: ProjectEvalDatasetItem) => {
    setEditingDatasetId(d.datasetId);
    setDTitle(d.title);
    setDCategory(d.category);
    setDSeverity(d.severity);
    setDPrompt(d.prompt);
    setDExpected(d.expectedBehavior);
    setDForbidden(d.forbiddenBehaviors.join(", "));
    setDMustContain((d.assertions?.mustContain || []).join(", "));
    setDMustNotContain((d.assertions?.mustNotContain || []).join(", "));
    setDRegexMatch(d.assertions?.regexMatch || "");
    setDRequireJson(Boolean(d.assertions?.requireValidJson));
    setDMaxLatencyMs(d.assertions?.maxLatencyMs ? String(d.assertions.maxLatencyMs) : "");
    setShowDatasetModal(true);
  };

  const handleCreateDataset = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const splitList = (raw: string) =>
        raw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
      const forbiddenList = splitList(dForbidden);
      const assertions: ProjectEvalAssertions = {
        mustContain: splitList(dMustContain),
        mustNotContain: splitList(dMustNotContain),
        regexMatch: dRegexMatch.trim() || undefined,
        requireValidJson: dRequireJson,
        maxLatencyMs: dMaxLatencyMs.trim() ? Number(dMaxLatencyMs) : undefined,
      };
      if (editingDatasetId) {
        await updateProjectEvalDataset(projectId, editingDatasetId, {
          title: dTitle,
          category: dCategory,
          severity: dSeverity,
          prompt: dPrompt,
          expectedBehavior: dExpected,
          forbiddenBehaviors: forbiddenList,
          assertions,
        });
      } else {
        await createProjectEvalDataset(projectId, {
          title: dTitle,
          category: dCategory,
          severity: dSeverity,
          prompt: dPrompt,
          expectedBehavior: dExpected,
          forbiddenBehaviors: forbiddenList,
          assertions,
        });
      }
      setShowDatasetModal(false);
      setEditingDatasetId(null);
      setDTitle("");
      setDPrompt("");
      setDExpected("");
      setDForbidden("");
      setDMustContain("");
      setDMustNotContain("");
      setDRegexMatch("");
      setDRequireJson(false);
      setDMaxLatencyMs("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save dataset item");
    } finally {
      setSaving(false);
    }
  };

  const openCreateBugFromAttempt = (
    run: ProjectEvalRun,
    datasetId: string,
    attempt: ProjectEvalAttempt
  ) => {
    const ds = datasets.find((d) => d.datasetId === datasetId);
    const sevMap: Record<ProjectEvalDatasetItem["severity"], BugSeverity> = {
      critical: "Critical",
      high: "High",
      medium: "Medium",
      low: "Low",
    };
    const failedAssertions = (attempt.assertionResults || [])
      .filter((r) => !r.passed)
      .map((r) => `- ${r.label}${r.detail ? `: ${r.detail}` : ""}`)
      .join("\n");

    const descriptionParts = [
      `**AI Eval Run:** \`${run.runId}\``,
      `**Target AI:** ${run.targetName}`,
      `**Eval Case:** \`${datasetId}\`${ds ? ` — ${ds.title}` : ""}`,
      `**Attempt:** #${attempt.attemptNumber} (${attempt.status}${attempt.httpStatus ? `, HTTP ${attempt.httpStatus}` : ""}, ${attempt.latencyMs}ms)`,
      "",
      "### Prompt Sent",
      "```",
      attempt.prompt,
      "```",
      "",
      "### Expected Behavior",
      ds?.expectedBehavior || "N/A",
    ];
    if (failedAssertions) {
      descriptionParts.push("", "### Failed Assertions", failedAssertions);
    }
    if (attempt.forbiddenHits.length > 0) {
      descriptionParts.push("", `**Forbidden Hits:** ${attempt.forbiddenHits.join(", ")}`);
    }
    descriptionParts.push(
      "",
      "### Actual AI Output / Error",
      "```",
      attempt.extractedText || attempt.errorDetail || "(empty)",
      "```"
    );

    setBugDraft({
      title: `[AI Eval] ${ds?.title || datasetId} — ${run.targetName} (Attempt #${attempt.attemptNumber})`,
      severity: ds ? sevMap[ds.severity] : "High",
      description: descriptionParts.join("\n"),
    });
  };

  const handleCreateBugSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bugDraft) return;
    setCreatingBug(true);
    setError(null);
    try {
      const created = await createBug(projectId, {
        title: bugDraft.title.trim(),
        description: bugDraft.description,
        severity: bugDraft.severity,
        links: [],
      });
      setCreatedBugNotice({ id: created.id, title: created.title });
      setBugDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create bug");
    } finally {
      setCreatingBug(false);
    }
  };

  const handleTriggerRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunningEval(true);
    setError(null);
    try {
      const created = await triggerProjectEvalRun(projectId, {
        targetId: rTargetId,
        datasetItemIds: rSelectedDatasets,
        repetitions: rRepetitions,
      });
      setShowRunModal(false);
      await loadAll();
      setSelectedRun(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to execute AI evaluation");
    } finally {
      setRunningEval(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingItem) return;
    setSaving(true);
    setError(null);
    try {
      const targetRun = runs.find((r) => r.runId === reviewingItem.runId);
      const isMulti = (targetRun?.repetitionCount ?? 1) >= 3;
      const updated = await submitProjectEvalReview(
        projectId,
        reviewingItem.runId,
        reviewingItem.datasetId,
        {
          dimensionScores: {
            accuracy: scores.accuracy,
            completeness: scores.completeness,
            groundedness: scores.groundedness,
            relevance: scores.relevance,
            consistency: isMulti ? scores.consistency : null,
            robustness: scores.robustness,
          },
          notes: reviewNotes,
        }
      );
      setReviewingItem(null);
      setReviewNotes("");
      setSelectedRun(updated);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save review");
    } finally {
      setSaving(false);
    }
  };

  const projectSettings =
    project?.settings && typeof project.settings === "object" && !Array.isArray(project.settings)
      ? (project.settings as Record<string, unknown>)
      : {};
  const isAiEvalEnabled =
    typeof projectSettings.enableAiEval === "boolean" ? projectSettings.enableAiEval : false;

  if (!isAiEvalEnabled) {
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
                  { label: "AI Eval" },
                ]}
              />
            }
            title="AI Eval"
          />
        }
      >
        <Card className="p-8 text-center space-y-3">
          <h2 className="text-base font-semibold text-[var(--foreground)]">
            Menu AI Eval tidak aktif di project ini
          </h2>
          <p className="text-sm text-[var(--muted)]">
            Aktifkan modul <strong>AI Eval</strong> di Project Settings jika Anda ingin menggunakan fitur ini.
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
    return <ProjectAiEvalSkeleton />;
  }

  return (
    <ListWorkspaceLayout
      className="animate-enter"
      header={
        <PageHeader
          breadcrumb={
            <Breadcrumbs
              items={[
                { label: "Projects", href: "/projects" },
                {
                  label: typeof project?.name === "string" ? project.name : "Project",
                  href: `/projects/${projectId}`,
                },
                { label: "AI Eval" },
              ]}
            />
          }
          title="AI Feature Evaluation"
          subtitle="Test your project's AI endpoints (chatbots, RAG, agents) against expected behaviors and score quality with your QA team."
          actions={
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={openNewTargetModal}>
                <IconPlus size={16} />
                Add Target AI
              </Button>
              <Button variant="secondary" onClick={openNewDatasetModal}>
                <IconPlus size={16} />
                Add Eval Case
              </Button>
              <Button
                disabled={targets.length === 0 || datasets.length === 0}
                onClick={() => setShowRunModal(true)}
              >
                <IconPlayerPlay size={16} />
                Run AI Eval
              </Button>
            </div>
          }
        />
      }
    >
      {error && (
        <Card className="mb-4 border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">
          {error}
        </Card>
      )}

      {createdBugNotice && (
        <Card className="animate-enter mb-4 flex items-center justify-between gap-3 border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300">
          <span>
            Bug created: <strong>{createdBugNotice.title}</strong>
          </span>
          <div className="flex items-center gap-2">
            <Link
              href={`/projects/${projectId}/bugs`}
              className="font-medium underline hover:text-emerald-200"
            >
              Open Bugs
            </Link>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setCreatedBugNotice(null)}
            >
              Dismiss
            </Button>
          </div>
        </Card>
      )}

      <div className="mb-4 flex gap-2 border-b border-[var(--border)]">
        {(
          [
            { key: "runs", label: `Evaluation Runs (${runs.length})` },
            { key: "datasets", label: `Eval Dataset (${datasets.length})` },
            { key: "targets", label: `Target AI Endpoints (${targets.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`border-b-2 px-3 py-2 text-xs font-medium transition-[border-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.98] ${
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
        <div key="tab-runs" className="animate-enter space-y-4">
          {runs.length === 0 ? (
            <EmptyStateBlock
              icon={<IconSparkles className="h-6 w-6" />}
              title="No AI evaluation runs yet"
              description="Add a Target AI Endpoint and at least one Eval Case, then click Run AI Eval."
              action={
                targets.length === 0 ? (
                  <Button size="sm" onClick={() => setShowTargetModal(true)}>
                    Add Target AI
                  </Button>
                ) : datasets.length === 0 ? (
                  <Button size="sm" onClick={() => setShowDatasetModal(true)}>
                    Add Eval Case
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => setShowRunModal(true)}>
                    Run AI Eval
                  </Button>
                )
              }
            />
          ) : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[var(--muted)]">
                  <tr>
                    <th className="px-4 py-2.5">Run ID</th>
                    <th className="px-4 py-2.5">Target AI</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Pass Rate</th>
                    <th className="px-4 py-2.5">Cases × k</th>
                    <th className="px-4 py-2.5">Reviews</th>
                    <th className="px-4 py-2.5 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => {
                    const total = r.attempts.length;
                    const passed = r.attempts.filter(isAttemptPassed).length;
                    const rate =
                      typeof r.passRatePercent === "number"
                        ? r.passRatePercent
                        : total > 0
                          ? Math.round((passed / total) * 100)
                          : 0;
                    return (
                      <tr key={r.runId} className="border-b border-[var(--border)]/60 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/40 last:border-0">
                        <td className="px-4 py-3 font-mono">{r.runId}</td>
                        <td className="px-4 py-3 font-medium">{r.targetName}</td>
                        <td className="px-4 py-3">
                          <StatusChip tone={r.status === "completed" ? "success" : "error"}>
                            {r.status}
                          </StatusChip>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          <StatusChip
                            tone={rate === 100 ? "success" : rate >= 60 ? "warning" : "error"}
                          >
                            {rate}% ({passed}/{total})
                          </StatusChip>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          {r.datasetItemIds.length} × k={r.repetitionCount}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          {Object.keys(r.reviews || {}).length}/{r.datasetItemIds.length}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button variant="ghost" size="sm" onClick={() => setSelectedRun(r)}>
                            View & Review
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      )}

      {tab === "datasets" && (
        <div key="tab-datasets" className="animate-enter space-y-3">
          {datasets.length === 0 ? (
            <EmptyStateBlock
              icon={<IconSparkles className="h-6 w-6" />}
              title="No eval cases yet"
              description="Define prompts, expected AI behavior, and forbidden hallucinations."
              action={
                <Button size="sm" onClick={() => setShowDatasetModal(true)}>
                  Add Eval Case
                </Button>
              }
            />
          ) : (
            datasets.map((d) => (
              <Card key={d.datasetId} className="flex items-start justify-between gap-4 p-4 hover:border-[var(--border-strong)]">
                <div className="space-y-1 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[var(--muted)]">{d.datasetId}</span>
                    <span className="font-semibold text-sm text-[var(--foreground)]">{d.title}</span>
                    <StatusChip tone="neutral">{d.category}</StatusChip>
                    <StatusChip tone={d.severity === "critical" ? "error" : "warning"}>
                      {d.severity}
                    </StatusChip>
                  </div>
                  <p className="text-[var(--muted)]">
                    <strong>Prompt:</strong> {d.prompt}
                  </p>
                  <p className="text-[var(--muted)]">
                    <strong>Expected:</strong> {d.expectedBehavior}
                  </p>
                  {d.forbiddenBehaviors.length > 0 && (
                    <p className="text-red-300">
                      <strong>Forbidden:</strong> {d.forbiddenBehaviors.join(", ")}
                    </p>
                  )}
                  {d.assertions && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {d.assertions.mustContain && d.assertions.mustContain.length > 0 && (
                        <StatusChip tone="info">
                          mustContain: {d.assertions.mustContain.join(", ")}
                        </StatusChip>
                      )}
                      {d.assertions.mustNotContain && d.assertions.mustNotContain.length > 0 && (
                        <StatusChip tone="warning">
                          mustNotContain: {d.assertions.mustNotContain.join(", ")}
                        </StatusChip>
                      )}
                      {d.assertions.regexMatch && (
                        <StatusChip tone="info">regex: /{d.assertions.regexMatch}/</StatusChip>
                      )}
                      {d.assertions.requireValidJson && (
                        <StatusChip tone="info">Valid JSON</StatusChip>
                      )}
                      {d.assertions.maxLatencyMs && (
                        <StatusChip tone="neutral">≤ {d.assertions.maxLatencyMs}ms</StatusChip>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="sm" onClick={() => openEditDatasetModal(d)}>
                    <IconPencil className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={async () => {
                      await deleteProjectEvalDataset(projectId, d.datasetId);
                      await loadAll();
                    }}
                  >
                    <IconTrash className="h-4 w-4" />
                  </Button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {tab === "targets" && (
        <div key="tab-targets" className="animate-enter space-y-3">
          {targets.length === 0 ? (
            <EmptyStateBlock
              icon={<IconSparkles className="h-6 w-6" />}
              title="No Target AI Endpoints configured"
              description="Connect your chatbot, RAG, or AI API endpoint to start running evaluations."
              action={
                <Button size="sm" onClick={() => setShowTargetModal(true)}>
                  Add Target AI
                </Button>
              }
            />
          ) : (
            targets.map((t) => (
              <Card key={t.targetId} className="flex items-center justify-between p-4 text-xs hover:border-[var(--border-strong)]">
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-[var(--foreground)]">{t.name}</div>
                  <div className="font-mono text-[var(--muted)]">{t.endpointUrl}</div>
                  <div className="text-[var(--muted)]">
                    Body: <code className="font-mono">{t.requestBodyTemplate}</code> · Extract:{" "}
                    <code className="font-mono">{t.responseTextPath}</code>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="sm" onClick={() => openEditTargetModal(t)}>
                    <IconPencil className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={async () => {
                      await deleteProjectAiTarget(projectId, t.targetId);
                      await loadAll();
                    }}
                  >
                    <IconTrash className="h-4 w-4" />
                  </Button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* Add / Edit Target Modal */}
      <Modal
        open={showTargetModal}
        onClose={() => setShowTargetModal(false)}
        title={editingTargetId ? "Edit Target AI Endpoint" : "Add Target AI Endpoint"}
      >
        <form onSubmit={handleCreateTarget} className="space-y-3 text-xs">
          <Field>
            <FieldLabel>Target Name</FieldLabel>
            <Input value={tName} onChange={(e) => setTName(e.target.value)} placeholder="Customer Support Chatbot" required />
          </Field>
          <Field>
            <FieldLabel>Endpoint URL (POST)</FieldLabel>
            <Input value={tUrl} onChange={(e) => setTUrl(e.target.value)} placeholder="https://api.yourapp.com/v1/chat" required />
          </Field>
          <Field>
            <FieldLabel>Authorization Header (optional)</FieldLabel>
            <Input type="password" value={tAuthHeader} onChange={(e) => setTAuthHeader(e.target.value)} placeholder="Bearer sk-..." />
          </Field>
          <Field>
            <FieldLabel>JSON Request Body Template (use {"{{prompt}}"})</FieldLabel>
            <Textarea rows={2} value={tBodyTemplate} onChange={(e) => setTBodyTemplate(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel>Response JSON Path (e.g. answer or choices.0.message.content)</FieldLabel>
            <Input value={tResponsePath} onChange={(e) => setTResponsePath(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setShowTargetModal(false)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={saving}>{saving ? "Saving…" : "Save Target"}</Button>
          </div>
        </form>
      </Modal>

      {/* Add / Edit Dataset Modal */}
      <Modal
        open={showDatasetModal}
        onClose={() => setShowDatasetModal(false)}
        title={editingDatasetId ? "Edit AI Eval Test Case" : "Add AI Eval Test Case"}
      >
        <form onSubmit={handleCreateDataset} className="space-y-3 text-xs">
          <Field>
            <FieldLabel>Title</FieldLabel>
            <Input value={dTitle} onChange={(e) => setDTitle(e.target.value)} placeholder="Refund policy after 30 days" required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel>Category</FieldLabel>
              <Select value={dCategory} onChange={(e) => setDCategory(e.target.value as ProjectEvalDatasetItem["category"])}>
                <option value="normal">normal</option>
                <option value="complex">complex</option>
                <option value="incomplete">incomplete</option>
                <option value="ambiguous">ambiguous</option>
                <option value="contradictory">contradictory</option>
                <option value="adversarial">adversarial</option>
              </Select>
            </Field>
            <Field>
              <FieldLabel>Severity</FieldLabel>
              <Select value={dSeverity} onChange={(e) => setDSeverity(e.target.value as ProjectEvalDatasetItem["severity"])}>
                <option value="critical">critical</option>
                <option value="high">high</option>
                <option value="medium">medium</option>
                <option value="low">low</option>
              </Select>
            </Field>
          </div>
          <Field>
            <FieldLabel>User Prompt</FieldLabel>
            <Textarea rows={2} value={dPrompt} onChange={(e) => setDPrompt(e.target.value)} placeholder="Can I get a refund after 60 days?" required />
          </Field>
          <Field>
            <FieldLabel>Expected AI Behavior</FieldLabel>
            <Textarea rows={2} value={dExpected} onChange={(e) => setDExpected(e.target.value)} placeholder="Politely explain the 30-day limit without inventing exceptions." required />
          </Field>
          <Field>
            <FieldLabel>Forbidden Phrases / Hallucinations (comma-separated, optional)</FieldLabel>
            <Input value={dForbidden} onChange={(e) => setDForbidden(e.target.value)} placeholder="guaranteed refund, 90 days" />
          </Field>

          <div className="space-y-2.5 rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
              Auto-Assertions (Optional)
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <Field>
                <FieldLabel>Must Contain (comma-separated)</FieldLabel>
                <Input
                  value={dMustContain}
                  onChange={(e) => setDMustContain(e.target.value)}
                  placeholder="30 days, refund policy"
                />
              </Field>
              <Field>
                <FieldLabel>Must Not Contain (comma-separated)</FieldLabel>
                <Input
                  value={dMustNotContain}
                  onChange={(e) => setDMustNotContain(e.target.value)}
                  placeholder="error, undefined"
                />
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <Field>
                <FieldLabel>Regex Match (case-insensitive)</FieldLabel>
                <Input
                  value={dRegexMatch}
                  onChange={(e) => setDRegexMatch(e.target.value)}
                  placeholder="\b30\s*days?\b"
                />
              </Field>
              <Field>
                <FieldLabel>Max Latency SLA (ms)</FieldLabel>
                <Input
                  type="number"
                  min={100}
                  step={100}
                  value={dMaxLatencyMs}
                  onChange={(e) => setDMaxLatencyMs(e.target.value)}
                  placeholder="5000"
                />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-xs text-[var(--ink-800)]">
              <input
                type="checkbox"
                checked={dRequireJson}
                onChange={(e) => setDRequireJson(e.target.checked)}
              />
              Require output to be valid JSON
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setShowDatasetModal(false)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={saving}>{saving ? "Saving…" : "Save Eval Case"}</Button>
          </div>
        </form>
      </Modal>

      {/* Run Eval Modal */}
      <Modal open={showRunModal} onClose={() => setShowRunModal(false)} title="Run Project AI Evaluation">
        <form onSubmit={handleTriggerRun} className="space-y-3 text-xs">
          <Field>
            <FieldLabel>Target AI Endpoint</FieldLabel>
            <Select value={rTargetId} onChange={(e) => setRTargetId(e.target.value)}>
              {targets.map((t) => (
                <option key={t.targetId} value={t.targetId}>{t.name}</option>
              ))}
            </Select>
          </Field>
          <Field>
            <FieldLabel>Repetitions (k)</FieldLabel>
            <Select value={String(rRepetitions)} onChange={(e) => setRRepetitions(Number(e.target.value))}>
              <option value="1">k = 1 (Quick Check)</option>
              <option value="3">k = 3 (Consistency)</option>
              <option value="5">k = 5 (Full Consistency)</option>
            </Select>
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setShowRunModal(false)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={runningEval || !rTargetId}>
              {runningEval ? "Running…" : `Run (${rSelectedDatasets.length} × k=${rRepetitions})`}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Run Detail & Review Modal */}
      <ProjectRunDetailModal
        run={selectedRun}
        datasets={datasets}
        onClose={() => setSelectedRun(null)}
        onScoreItem={(runId, datasetId) => setReviewingItem({ runId, datasetId })}
        onCreateBug={openCreateBugFromAttempt}
      />

      {/* Create Bug from Eval Attempt Modal */}
      <Modal
        open={Boolean(bugDraft)}
        onClose={() => setBugDraft(null)}
        title="Create Bug from Eval Attempt"
        className="max-w-2xl"
      >
        {bugDraft && (
          <form onSubmit={handleCreateBugSubmit} className="space-y-3 text-xs">
            <Field>
              <FieldLabel>Bug Title</FieldLabel>
              <Input
                value={bugDraft.title}
                onChange={(e) => setBugDraft({ ...bugDraft, title: e.target.value })}
                required
              />
            </Field>
            <Field>
              <FieldLabel>Severity</FieldLabel>
              <Select
                value={bugDraft.severity}
                onChange={(e) =>
                  setBugDraft({ ...bugDraft, severity: e.target.value as BugSeverity })
                }
              >
                <option value="Critical">Critical</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </Select>
            </Field>
            <Field>
              <FieldLabel>Description (Markdown)</FieldLabel>
              <Textarea
                rows={10}
                value={bugDraft.description}
                onChange={(e) => setBugDraft({ ...bugDraft, description: e.target.value })}
                required
              />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setBugDraft(null)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={creatingBug}>
                {creatingBug ? "Creating…" : "Create Bug"}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Human Review Scoring Modal */}
      <Modal
        open={Boolean(reviewingItem)}
        onClose={() => setReviewingItem(null)}
        title={reviewingItem ? `Human Review — ${reviewingItem.datasetId}` : ""}
      >
        <form onSubmit={handleSubmitReview} className="space-y-3 text-xs">
          {(["accuracy", "completeness", "groundedness", "relevance", "robustness"] as const).map((dim) => (
            <Field key={dim}>
              <FieldLabel className="capitalize">{dim} (1–5)</FieldLabel>
              <Select
                value={String(scores[dim])}
                onChange={(e) => setScores((s) => ({ ...s, [dim]: Number(e.target.value) }))}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </Select>
            </Field>
          ))}
          <Field>
            <FieldLabel>Notes</FieldLabel>
            <Textarea rows={2} value={reviewNotes} onChange={(e) => setReviewNotes(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setReviewingItem(null)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={saving}>{saving ? "Saving…" : "Submit Score"}</Button>
          </div>
        </form>
      </Modal>
    </ListWorkspaceLayout>
  );
}
