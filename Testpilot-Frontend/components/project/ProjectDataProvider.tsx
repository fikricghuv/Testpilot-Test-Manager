"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { getProject, listProjectMembers } from "@/lib/api";
import { Skeleton, SkeletonScreen } from "@/components/ui";
import {
  ActivityFeedSkeleton,
  AgentTaskDetailSkeleton,
  AgentTasksListSkeleton,
  AgentsHubSkeleton,
  AsistenQaChatSkeleton,
  AsistenQaSettingsSkeleton,
  BugDetailSkeleton,
  BugsListSkeleton,
  CycleDetailSkeleton,
  CycleExecuteSkeleton,
  CycleScheduleSkeleton,
  CyclesListSkeleton,
  DataValidationListSkeleton,
  DataValidationSuiteSkeleton,
  DocumentChecklistSkeleton,
  KnowledgeBaseSkeleton,
  KnowledgeDocumentSkeleton,
  PerformanceDetailSkeleton,
  PerformanceListSkeleton,
  PlanDetailSkeleton,
  PlansListSkeleton,
  ProjectAiEvalSkeleton,
  ProjectDashboardSkeleton,
  QaAssessmentSkeleton,
  ReleaseReadinessSkeleton,
  ReportsPageSkeleton,
  RequirementsPageSkeleton,
  TelegramSettingsSkeleton,
  TestCasesRepositorySkeleton,
} from "@/components/skeletons";
import { membersKey, projectKey, takePrefetched } from "@/lib/projectPrefetch";

type ProjectRecord = Record<string, unknown>;
type ProjectMember = { userId: string; email: string; name: string; role: string; joinedAt: string };

type ProjectData = {
  project: ProjectRecord;
  projectMembers: ProjectMember[];
  refetchProject: () => Promise<ProjectRecord>;
  refetchMembers: () => Promise<ProjectMember[]>;
};

const ProjectDataContext = createContext<ProjectData | null>(null);

/** Throws outside <ProjectDataProvider> on purpose — every projects/[id] page is wrapped by it via the layout. */
export function useProjectData(): ProjectData {
  const ctx = useContext(ProjectDataContext);
  if (!ctx) throw new Error("useProjectData() must be used within ProjectDataProvider");
  return ctx;
}

/**
 * Fetches the project record and member list exactly once per projectId and shares them via
 * context, instead of once per page.
 *
 * Before this, 22 of the 26 pages under projects/[id]/* independently called getProject(projectId)
 * and/or listProjectMembers(projectId) in their own mount effect. Next.js keeps this layout mounted
 * across sibling-route navigation (testcases -> bugs -> plans all share the [id] segment), so
 * clicking between sidebar sections within the same project re-fetched data that hadn't changed on
 * every single click — the same duplicated-round-trip problem AppDataProvider already fixed for
 * workspace-level data, one level down. Fetching once here means only the page's own page-specific
 * data (its test cases, bugs, suites, etc.) still loads on each navigation.
 */
function ProjectRouteSkeleton({ pathname }: { pathname: string | null }) {
  // URLs may carry either the project key (e.g. /projects/TP/bugs) or UUID, while `projectId`
  // from RouteParamsProvider is always the resolved UUID — match the segment generically.
  const match = pathname?.match(/^\/projects\/[^/]+(\/.*)?$/);
  const sub = match?.[1] ?? "";

  if (sub.startsWith("/testcases")) {
    return (
      <SkeletonScreen variant="fullbleed" label="Loading test cases…">
        <div className="mb-4 flex items-center justify-between gap-4">
          <Skeleton className="h-6 w-56" />
          <div className="flex gap-2">
            <Skeleton className="h-7 w-16" rounded="full" />
            <Skeleton className="h-7 w-16" rounded="full" />
            <Skeleton className="h-7 w-20" rounded="full" />
          </div>
        </div>
        <TestCasesRepositorySkeleton />
      </SkeletonScreen>
    );
  }
  if (sub.startsWith("/plans/") && sub !== "/plans/") return <PlanDetailSkeleton />;
  if (sub.startsWith("/plans")) return <PlansListSkeleton />;
  if (sub.startsWith("/cycles/schedule")) return <CycleScheduleSkeleton />;
  if (sub.includes("/execute/")) return <CycleExecuteSkeleton />;
  if (sub.startsWith("/cycles/") && sub !== "/cycles/") return <CycleDetailSkeleton />;
  if (sub.startsWith("/cycles")) return <CyclesListSkeleton />;
  if (sub.startsWith("/bugs/") && sub !== "/bugs/") return <BugDetailSkeleton />;
  if (sub.startsWith("/bugs")) return <BugsListSkeleton />;
  if (sub.startsWith("/requirements")) return <RequirementsPageSkeleton />;
  if (sub.startsWith("/reports")) return <ReportsPageSkeleton />;
  if (sub.startsWith("/activity")) return <ActivityFeedSkeleton />;
  if (sub.startsWith("/agents/asistenqa/settings")) return <AsistenQaSettingsSkeleton />;
  if (sub.startsWith("/agents/asistenqa")) {
    return (
      <SkeletonScreen variant="fullbleed" label="Loading Asisten QA…">
        <AsistenQaChatSkeleton />
      </SkeletonScreen>
    );
  }
  if (sub.startsWith("/agents/tasks/") && sub !== "/agents/tasks/") return <AgentTaskDetailSkeleton />;
  if (sub.startsWith("/agents/tasks")) return <AgentTasksListSkeleton />;
  if (sub.startsWith("/agents")) return <AgentsHubSkeleton />;
  if (sub.startsWith("/ai-eval")) return <ProjectAiEvalSkeleton />;
  if (sub.startsWith("/data-validation/") && sub !== "/data-validation/") return <DataValidationSuiteSkeleton />;
  if (sub.startsWith("/data-validation")) return <DataValidationListSkeleton />;
  if (sub.startsWith("/document-checklist")) return <DocumentChecklistSkeleton />;
  if (sub.startsWith("/knowledge-base/documents/")) return <KnowledgeDocumentSkeleton />;
  if (sub.startsWith("/knowledge-base")) return <KnowledgeBaseSkeleton />;
  if (sub.startsWith("/performance/") && sub !== "/performance/") return <PerformanceDetailSkeleton />;
  if (sub.startsWith("/performance")) return <PerformanceListSkeleton />;
  if (sub.startsWith("/qa-assessment")) return <QaAssessmentSkeleton />;
  if (sub.startsWith("/release-readiness")) return <ReleaseReadinessSkeleton />;
  if (sub.startsWith("/settings/integrations/telegram")) return <TelegramSettingsSkeleton />;

  return <ProjectDashboardSkeleton />;
}

export function ProjectDataProvider({ projectId, children }: { projectId: string; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [projectMembers, setProjectMembers] = useState<ProjectMember[]>([]);
  const [ready, setReady] = useState(false);

  const refetchProject = useCallback(async () => {
    const p = await getProject(projectId);
    setProject(p);
    return p;
  }, [projectId]);

  const refetchMembers = useCallback(async () => {
    const m = await listProjectMembers(projectId).catch(() => []);
    setProjectMembers(m);
    return m;
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setReady(false);
      setProject(null);
      // Prefetched on a hard load (lib/projectPrefetch.ts); undefined on every other mount, which
      // falls through to the normal request.
      const projectRequest = takePrefetched<ProjectRecord>(projectKey(projectId)) ?? getProject(projectId);
      const membersRequest = takePrefetched<ProjectMember[]>(membersKey(projectId)) ?? listProjectMembers(projectId);
      Promise.all([projectRequest, membersRequest.catch(() => [])])
        .then(([p, m]) => {
          if (cancelled) return;
          setProject(p);
          setProjectMembers(m);
          setReady(true);
        })
        .catch(() => {
          if (!cancelled) router.replace("/projects");
        });
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, router]);

  const value = useMemo<ProjectData | null>(
    () => (project ? { project, projectMembers, refetchProject, refetchMembers } : null),
    [project, projectMembers, refetchProject, refetchMembers]
  );

  if (!ready || !value) {
    return <ProjectRouteSkeleton pathname={pathname} />;
  }

  return <ProjectDataContext.Provider value={value}>{children}</ProjectDataContext.Provider>;
}
