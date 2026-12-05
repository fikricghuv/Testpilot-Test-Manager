"use client";

import type { ProjectWorkflowStage, ProjectWorkflowStageMode } from "@/lib/api";

export const PROJECT_WORKFLOW_STAGE_META: Record<
  ProjectWorkflowStage,
  { label: string; toneClass: string }
> = {
  requirements: {
    label: "Requirements",
    toneClass: "border-[var(--border)] bg-[var(--surface-secondary)] text-[var(--muted)]",
  },
  test_design: {
    label: "Test Design",
    toneClass: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400",
  },
  testing: {
    label: "Testing",
    toneClass: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  },
  waiting_uat: {
    label: "Waiting UAT",
    toneClass: "border-purple-500/30 bg-purple-500/10 text-purple-600 dark:text-purple-400",
  },
  uat: {
    label: "UAT",
    toneClass: "border-indigo-500/30 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
  },
  tabletop: {
    label: "Tabletop",
    toneClass: "border-cyan-500/30 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400",
  },
  komite_deployment: {
    label: "Komite Deployment",
    toneClass: "border-orange-500/30 bg-orange-500/10 text-orange-600 dark:text-orange-400",
  },
  release_readiness: {
    label: "Release Sign-off",
    toneClass: "border-teal-500/30 bg-teal-500/10 text-teal-600 dark:text-teal-400",
  },
  released: {
    label: "Released",
    toneClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  },
  on_hold: {
    label: "On Hold",
    toneClass: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
  },
};

export const PROJECT_WORKFLOW_STAGE_ORDER: ProjectWorkflowStage[] = [
  "requirements",
  "test_design",
  "testing",
  "waiting_uat",
  "uat",
  "tabletop",
  "komite_deployment",
  "release_readiness",
  "released",
  "on_hold",
];

export function ProjectStageBadge({
  stage,
  mode,
  note,
  className = "",
}: {
  stage?: ProjectWorkflowStage | null;
  mode?: ProjectWorkflowStageMode | null;
  note?: string | null;
  className?: string;
}) {
  const resolvedStage: ProjectWorkflowStage = stage && PROJECT_WORKFLOW_STAGE_META[stage] ? stage : "requirements";
  const meta = PROJECT_WORKFLOW_STAGE_META[resolvedStage];
  const titleParts = [meta.label];
  if (mode === "auto") titleParts.push("(Auto)");
  if (note?.trim()) titleParts.push(`— ${note.trim()}`);

  return (
    <span
      title={titleParts.join(" ")}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.toneClass} ${className}`}
    >
      <span>{meta.label}</span>
    </span>
  );
}
