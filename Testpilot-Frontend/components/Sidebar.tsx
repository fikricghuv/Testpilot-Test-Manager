"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import {
  IconHome,
  IconSparkles,
  IconBook,
  IconClipboardList,
  IconFileText,
  IconPlayerPlay,
  IconBug,
  IconChartBar,
  IconActivity,
  IconSettings,
  IconUsers,
  IconPlug,
  IconLogout,
  IconChevronLeft,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconKey,
  IconList,
  IconLayoutDashboard,
  IconFolders,
  IconUserCircle,
  IconChecklist,
  IconShieldCheck,
  IconColumns3,
  IconClipboardCheck,
} from "@tabler/icons-react";
import { BrandLogo } from "@/components/BrandLogo";
import WorkspaceSwitcher from "@/components/WorkspaceSwitcher";
import { useAppData } from "@/components/app/AppDataProvider";

type NavItemConfig = {
  href: string;
  label: string;
  icon: MenuIconName;
  children?: Array<{
    href: string;
    label: string;
    icon: MenuIconName;
  }>;
};

const projectNavSections: Array<{ section: string; items: NavItemConfig[] }> = [
  {
    section: "Overview",
    items: [
      { href: "", label: "Project home", icon: "home" },
      { href: "activity", label: "Activity stream", icon: "activity" },
    ],
  },
  {
    section: "Test management",
    items: [
      { href: "qa-assessment", label: "QA Assessment", icon: "clipboardCheck" },
      { href: "requirements", label: "Requirements", icon: "list" },
      { href: "testcases", label: "Test cases", icon: "fileText" },
      { href: "plans", label: "Test plans", icon: "clipboard" },
    ],
  },
  {
    section: "Execution",
    items: [
      { href: "cycles", label: "Runs", icon: "play" },
      { href: "performance", label: "Performance", icon: "activity" },
      { href: "data-validation", label: "Data Validation", icon: "tableCompare" },
      { href: "ai-eval", label: "AI Eval", icon: "sparkles" },
      { href: "bugs", label: "Bugs", icon: "bug" },
      { href: "document-checklist", label: "Doc Checklist", icon: "checklist" },
      { href: "release-readiness", label: "Release Readiness", icon: "shieldCheck" },
      { href: "reports", label: "Insights", icon: "chart" },
    ],
  },
  {
    section: "Assets",
    items: [
      {
        href: "agents",
        label: "Agents",
        icon: "sparkles",
        children: [
          { href: "agents/tasks", label: "Tasks", icon: "clipboard" },
          { href: "agents", label: "Agent list", icon: "settings" },
          { href: "agents/asistenqa/settings", label: "Asisten QA settings", icon: "key" },
        ],
      },
      { href: "knowledge-base", label: "Knowledge base", icon: "book" },
    ],
  },
];

type MenuIconName =
  | "home" | "sparkles" | "book" | "list" | "fileText" | "clipboard"
  | "play" | "bug" | "chart" | "activity" | "settings" | "users" | "plug"
  | "logout" | "chevronLeft" | "sidebarCollapse" | "sidebarExpand" | "key"
  | "dashboard" | "folders" | "account" | "checklist" | "shieldCheck" | "tableCompare" | "clipboardCheck";

function MenuIcon({ name, className = "h-[20px] w-[20px]" }: { name: MenuIconName; className?: string }) {
  const props = { className, size: 20, stroke: 1.75 } as const;
  switch (name) {
    case "home":            return <IconHome {...props} />;
    case "sparkles":        return <IconSparkles {...props} />;
    case "book":            return <IconBook {...props} />;
    case "list":            return <IconList {...props} />;
    case "fileText":        return <IconFileText {...props} />;
    case "clipboard":       return <IconClipboardList {...props} />;
    case "play":            return <IconPlayerPlay {...props} />;
    case "bug":             return <IconBug {...props} />;
    case "chart":           return <IconChartBar {...props} />;
    case "activity":        return <IconActivity {...props} />;
    case "settings":        return <IconSettings {...props} />;
    case "users":           return <IconUsers {...props} />;
    case "plug":            return <IconPlug {...props} />;
    case "logout":          return <IconLogout {...props} />;
    case "chevronLeft":     return <IconChevronLeft {...props} />;
    case "sidebarCollapse": return <IconLayoutSidebarLeftCollapse {...props} />;
    case "sidebarExpand":   return <IconLayoutSidebarLeftExpand {...props} />;
    case "key":             return <IconKey {...props} />;
    case "dashboard":    return <IconLayoutDashboard {...props} />;
    case "folders":      return <IconFolders {...props} />;
    case "account":      return <IconUserCircle {...props} />;
    case "checklist":    return <IconChecklist {...props} />;
    case "shieldCheck":  return <IconShieldCheck {...props} />;
    case "tableCompare": return <IconColumns3 {...props} />;
    case "clipboardCheck": return <IconClipboardCheck {...props} />;
    default:             return null;
  }
}

function NavLink({
  href,
  label,
  icon,
  collapsed = false,
  active = false,
  nested = false,
}: {
  href: string;
  label: string;
  icon: MenuIconName;
  collapsed?: boolean;
  active?: boolean;
  nested?: boolean;
}) {
  return (
    <Link
      href={href}
      title={collapsed ? label : undefined}
      aria-label={label}
      className={`group relative flex items-center overflow-hidden rounded-[6px] py-2 text-[13px] transition-colors duration-150 ${
        collapsed
          ? "justify-center px-2"
          : nested
            ? "gap-2 pl-10 pr-3"
            : "gap-2 pl-3 pr-3"
      } ${
        active
          ? "testpilot-nav-item testpilot-nav-item-active"
          : "testpilot-nav-item testpilot-nav-item-idle"
      }`}
    >
      <MenuIcon
        name={icon}
        className={`h-[18px] w-[18px] shrink-0 transition-colors duration-150 ${
          active ? "text-[var(--foreground)]" : "text-[var(--muted)] group-hover:text-[var(--foreground)]"
        }`}
      />
      {collapsed ? <span className="sr-only">{label}</span> : <span className="truncate">{label}</span>}
    </Link>
  );
}

function BackToProjects({ collapsed }: { collapsed: boolean }) {
  return (
    <Link
      href="/projects"
      className={`group flex items-center rounded-[6px] py-2 text-[13px] transition-colors duration-150 testpilot-nav-item testpilot-nav-item-idle ${
        collapsed ? "justify-center px-2" : "gap-2 pl-3 pr-3"
      }`}
    >
      <MenuIcon name="chevronLeft" className="h-[18px] w-[18px] shrink-0 text-[var(--ink-300)]" />
      {collapsed ? <span className="sr-only">All Projects</span> : <span className="truncate font-medium">All Projects</span>}
    </Link>
  );
}

function SidebarContent() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const projectMatch = pathname?.match(/^\/projects\/([^/]+)/);
  const projectId = projectMatch?.[1] ?? null;
  const isInProject = Boolean(projectId);
  const projectPathPrefix = projectId ? `/projects/${projectId}` : "/projects";

  const isOnTestCasesRepo = Boolean(pathname?.match(/^\/projects\/[^/]+\/testcases\/?$/));
  const [isCollapsed, setIsCollapsed] = useState(() => isOnTestCasesRepo);
  const wasOnTestCasesRepoRef = useRef(isOnTestCasesRepo);
  const prevCollapsedBeforeRepoRef = useRef<boolean | null>(null);

  useEffect(() => {
    const wasOnRepo = wasOnTestCasesRepoRef.current;
    if (isOnTestCasesRepo && !wasOnRepo) {
      prevCollapsedBeforeRepoRef.current = isCollapsed;
      setIsCollapsed(true);
    } else if (!isOnTestCasesRepo && wasOnRepo) {
      if (prevCollapsedBeforeRepoRef.current !== null) {
        setIsCollapsed(prevCollapsedBeforeRepoRef.current);
        prevCollapsedBeforeRepoRef.current = null;
      }
    }
    wasOnTestCasesRepoRef.current = isOnTestCasesRepo;
    // Intentionally react only to entering/leaving the Test case repository route so the user
    // can still manually expand or collapse the sidebar while on the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnTestCasesRepo]);
  const { workspace, currentUser, projects } = useAppData();
  const isPlatformAdmin = Boolean(currentUser?.isPlatformAdmin);
  const activeProject = projectId
    ? projects.find(
        (p) => p.id === projectId || p.key?.toLowerCase() === projectId.toLowerCase()
      )
    : undefined;
  const showPerformanceMenu = activeProject?.enablePerformance !== false;
  const showAiEvalMenu = activeProject?.enableAiEval !== false;
  const showDataValidationMenu = activeProject?.enableDataValidation !== false;

  const isInSettings = Boolean(pathname?.startsWith("/settings"));

  const isOnProjectRoot =
    projectId != null &&
    (pathname === `/projects/${projectId}` ||
      pathname === `/projects/${projectId}/dashboard` ||
      Boolean(pathname?.startsWith(`/projects/${projectId}/dashboard/`)));
  const isPathActive = (href: string) => {
    if (!pathname) return false;
    const [cleanHref, queryStr] = href.split("?");
    const pathMatch = pathname === cleanHref || pathname.startsWith(`${cleanHref}/`);
    if (!pathMatch) return false;
    if (queryStr) {
      const hrefParams = new URLSearchParams(queryStr);
      for (const [k, v] of hrefParams.entries()) {
        if (searchParams.get(k) !== v) return false;
      }
    }
    return true;
  };

  const showProjectNav = isInProject && Boolean(projectId);
  const showWorkspaceNav = !isInProject;

  return (
    <aside
      className={`testpilot-sidebar sticky top-0 shrink-0 flex h-screen flex-col border-r ${
        isCollapsed ? "w-[60px]" : "w-[260px]"
      }`}
    >
      {/*
        Header. When expanded, the brand lockup sits on the left and the collapse button on the
        right inside the 64px bar. When collapsed to the 60px icon rail, the header holds only
        the centered product mark so it keeps clean breathing room, while the expand toggle sits
        in the rail below aligned with the nav icons.
      */}
      <div
        className={`flex h-16 items-center border-b border-[var(--glass-border)] ${
          isCollapsed ? "justify-center px-2" : "justify-between gap-2 px-3"
        }`}
      >
        <Link href="/projects" className="flex shrink-0 items-center justify-center" aria-label="RuangQA">
          {isCollapsed ? (
            <BrandLogo decorative className="w-8" />
          ) : (
            <BrandLogo className="h-9" />
          )}
        </Link>
        {!isCollapsed && (
          <button
            type="button"
            onClick={() => setIsCollapsed(true)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-transparent text-[var(--muted-soft)] transition-colors hover:border-[var(--glass-border)] hover:bg-[var(--glass-surface-muted)] hover:text-[var(--foreground)]"
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
          >
            <MenuIcon name="sidebarCollapse" className="h-[17px] w-[17px]" />
          </button>
        )}
      </div>

      <WorkspaceSwitcher isCollapsed={isCollapsed} />

      {/* Navigation */}
      <nav className="flex-1 space-y-3 overflow-y-auto px-2.5 pb-3 pt-3">
        {isCollapsed && (
          <button
            type="button"
            onClick={() => setIsCollapsed(false)}
            className="testpilot-nav-item testpilot-nav-item-idle flex w-full items-center justify-center rounded-[6px] px-2 py-2 text-[var(--muted)] transition-colors duration-150 hover:text-[var(--foreground)]"
            title="Expand sidebar"
            aria-label="Expand sidebar"
          >
            <MenuIcon name="sidebarExpand" className="h-[18px] w-[18px] shrink-0" />
          </button>
        )}

        {/* Workspace top-level mode */}
        {showWorkspaceNav && (
          <div className="space-y-3">
            <div>
              {!isCollapsed && (
                <p className="mb-1 px-3 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--ink-300)]">Overview</p>
              )}
              <div className="space-y-0.5">
                <NavLink href="/dashboard" label="Dashboard" icon="dashboard" active={pathname === "/dashboard"} collapsed={isCollapsed} />
                <NavLink href="/projects" label="Projects" icon="folders" active={pathname === "/projects"} collapsed={isCollapsed} />
                <NavLink href="/weekly-report" label="Weekly Report" icon="clipboardCheck" active={isPathActive("/weekly-report")} collapsed={isCollapsed} />
                <NavLink href="/activity" label="Activity" icon="activity" active={pathname === "/activity"} collapsed={isCollapsed} />
                {isPlatformAdmin && (
                  <NavLink href="/admin/ai-eval" label="AI Evaluation" icon="dashboard" active={isPathActive("/admin/ai-eval")} collapsed={isCollapsed} />
                )}
              </div>
            </div>
          </div>
        )}

        {/* Project mode */}
        {showProjectNav && (
          <div className="space-y-3">
            <div className="space-y-0.5">
              <BackToProjects collapsed={isCollapsed} />
            </div>

            {projectNavSections.map(({ section, items }) => (
              <div key={section}>
                {!isCollapsed && (
                  <p className="mb-1 px-3 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--ink-300)]">
                    {section}
                  </p>
                )}
                <div className="space-y-0.5">
                  {items
                    .filter((item) => {
                      if (item.href === "performance" && !showPerformanceMenu) return false;
                      if (item.href === "ai-eval" && !showAiEvalMenu) return false;
                      if (item.href === "data-validation" && !showDataValidationMenu) return false;
                      return true;
                    })
                    .map(({ href, label, icon, children }) => {
                    const fullHref = href ? `${projectPathPrefix}/${href}` : projectPathPrefix;
                    const active = href === "" ? isOnProjectRoot : isPathActive(fullHref);
                    const isParentOpen = Boolean(children && active);

                    return (
                      <div key={href || label}>
                        <NavLink href={fullHref} label={label} icon={icon} active={active} collapsed={isCollapsed} />
                        {!isCollapsed && isParentOpen && children ? (
                          <div className="mt-0.5 space-y-0.5">
                            {children.map((child) => {
                              const childHref = `${projectPathPrefix}/${child.href}`;
                              const childActive =
                                child.href === "agents"
                                  ? pathname === childHref
                                  : isPathActive(childHref);
                              return (
                                <NavLink
                                  key={child.href}
                                  href={childHref}
                                  label={child.label}
                                  icon={child.icon}
                                  active={childActive}
                                  collapsed={isCollapsed}
                                  nested
                                />
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </nav>

      {/*
       * Footer — Project/Workspace settings only. My Account, the theme toggle, and Logout used
       * to live here too, but they're duplicates of the top-right user menu (TopBar.tsx) now that
       * it exists, so they were removed from this second location rather than kept in both places.
       */}
      <div className="space-y-1 border-t border-[var(--glass-border)] p-2.5">
        {!isInProject && (
          <NavLink
            href="/settings"
            label="Workspace settings"
            icon="settings"
            active={isInSettings}
            collapsed={isCollapsed}
          />
        )}
        {isInProject && (
          <NavLink
            href={`${projectPathPrefix}/settings`}
            label="Project settings"
            icon="settings"
            active={pathname === `${projectPathPrefix}/settings` || (pathname?.startsWith(`${projectPathPrefix}/settings/`) ?? false)}
            collapsed={isCollapsed}
          />
        )}
      </div>
    </aside>
  );
}

export default function Sidebar() {
  return (
    <Suspense>
      <SidebarContent />
    </Suspense>
  );
}
