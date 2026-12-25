"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { LayoutGroup, motion } from "motion/react";
import { SPRING_PILL } from "@/lib/motion";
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
  IconChevronDown,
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
import { readStoredValue, writeStoredValue } from "@/lib/storage";

const COLLAPSED_SECTIONS_KEY = "ruangqa.sidebar.collapsedSections";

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

function MenuIcon({ name, className = "size-full" }: { name: MenuIconName; className?: string }) {
  const props = { className, stroke: 1.5 } as const;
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
      className={`group relative sb-row select-none text-[13px] transition-colors duration-150 focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)] ${
        nested ? "sb-row-nested" : ""
      } ${
        active
          ? "font-medium text-[var(--foreground)]"
          : "testpilot-nav-item testpilot-nav-item-idle"
      }`}
    >
      {active && (
        <motion.span
          layoutId="sidebar-active-pill"
          transition={SPRING_PILL}
          aria-hidden="true"
          className="shadow-button pointer-events-none absolute inset-0 rounded-[var(--sb-radius)] bg-[var(--card)] dark:bg-[var(--secondary)]"
        />
      )}
      <span className="sb-icon-box relative z-10">
        <MenuIcon
          name={icon}
          className={`size-full transition-colors duration-150 ${
            active ? "text-[var(--foreground)]" : "text-[var(--muted)] group-hover:text-[var(--foreground)]"
          }`}
        />
      </span>
      <span className="sb-label relative z-10 min-w-0 flex-1 truncate">{label}</span>
    </Link>
  );
}

function BackToProjects({ collapsed }: { collapsed: boolean }) {
  return (
    <Link
      href="/projects"
      title={collapsed ? "All Projects" : undefined}
      aria-label="All Projects"
      className="group sb-row text-[13px] testpilot-nav-item testpilot-nav-item-idle"
    >
      <span className="sb-icon-box">
        <MenuIcon name="chevronLeft" className="size-full text-[var(--ink-300)]" />
      </span>
      <span className="sb-label min-w-0 flex-1 truncate font-medium">All Projects</span>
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

  const hasInnerSidebar = Boolean(
    pathname &&
      (
        /^\/projects\/[^/]+\/testcases\/?$/.test(pathname) ||
        /^\/projects\/[^/]+\/knowledge-base\/?$/.test(pathname) ||
        /^\/projects\/[^/]+\/reports\/?$/.test(pathname) ||
        /^\/projects\/[^/]+\/settings(?:\/.*)?$/.test(pathname) ||
        /^\/projects\/[^/]+\/agents\/asistenqa\/?$/.test(pathname) ||
        /^\/settings(?:\/.*)?$/.test(pathname)
      )
  );
  const [isCollapsed, setIsCollapsed] = useState(() => hasInnerSidebar);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const wasOnInnerSidebarRef = useRef(hasInnerSidebar);
  const prevCollapsedBeforeInnerRef = useRef<boolean | null>(null);

  useEffect(() => {
    const raw = readStoredValue(COLLAPSED_SECTIONS_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        queueMicrotask(() => setCollapsedSections(parsed as Record<string, boolean>));
      }
    } catch {
      // ignore invalid stored JSON
    }
  }, []);

  const toggleSection = (section: string) => {
    setCollapsedSections((prev) => {
      const next = { ...prev, [section]: !prev[section] };
      writeStoredValue(COLLAPSED_SECTIONS_KEY, JSON.stringify(next));
      return next;
    });
  };

  useEffect(() => {
    const wasOnInner = wasOnInnerSidebarRef.current;
    if (hasInnerSidebar && !wasOnInner) {
      prevCollapsedBeforeInnerRef.current = isCollapsed;
      setIsCollapsed(true);
    } else if (!hasInnerSidebar && wasOnInner) {
      if (prevCollapsedBeforeInnerRef.current !== null) {
        setIsCollapsed(prevCollapsedBeforeInnerRef.current);
        prevCollapsedBeforeInnerRef.current = null;
      }
    }
    wasOnInnerSidebarRef.current = hasInnerSidebar;
    // Intentionally react only to entering/leaving pages with an inner sidebar so the user
    // can still manually expand or collapse the main sidebar while on the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasInnerSidebar]);
  const { currentUser, projects } = useAppData();
  const isPlatformAdmin = Boolean(currentUser?.isPlatformAdmin);
  const activeProject = projectId
    ? projects.find(
        (p) => p.id === projectId || p.key?.toLowerCase() === projectId.toLowerCase()
      )
    : undefined;
  const showRequirementsMenu = activeProject?.enableRequirements !== false;
  const showTestCasesMenu = activeProject?.enableTestCases !== false;
  const showTestPlansMenu = activeProject?.enableTestPlans !== false;
  const showTestRunsMenu = activeProject?.enableTestRuns !== false;
  const showReportsMenu = activeProject?.enableReports !== false;
  const showKnowledgeBaseMenu = activeProject?.enableKnowledgeBase !== false;
  const showAgentsMenu = activeProject?.enableAgents !== false;
  const showPerformanceMenu = activeProject?.enablePerformance === true;
  const showAiEvalMenu = activeProject?.enableAiEval === true;
  const showDataValidationMenu = activeProject?.enableDataValidation === true;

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
      data-collapsed={isCollapsed ? "true" : "false"}
      className="testpilot-sidebar sticky top-0 flex h-screen shrink-0 flex-col border-r-[0.5px]"
    >
      {/* Header — shares --sb-band midline with TopBar; collapse toggle rides right edge onto spine. */}
      <div className="relative flex h-[var(--sb-band)] shrink-0 items-center border-b-[0.5px] border-[var(--sidebar-border)] p-[var(--sb-pad)]">
        <Link
          href="/projects"
          className="sb-brand-row flex min-w-0 items-center gap-[var(--sb-gap)] px-[var(--sb-inset)]"
          aria-label="RuangQA"
          tabIndex={isCollapsed ? -1 : undefined}
        >
          <BrandLogo className="h-6" />
        </Link>
        <button
          type="button"
          onClick={() => setIsCollapsed((v) => !v)}
          aria-expanded={!isCollapsed}
          className="sb-collapse-btn flex items-center justify-center border border-transparent text-[var(--muted-foreground)] transition-colors hover:bg-[var(--sidebar-accent)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
          title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          <span className="sb-icon-box">
            <MenuIcon
              name={isCollapsed ? "sidebarExpand" : "sidebarCollapse"}
              className="size-full"
            />
          </span>
        </button>
      </div>

      <WorkspaceSwitcher isCollapsed={isCollapsed} />

      {/* Navigation */}
      <LayoutGroup id="sidebar-nav">
      <nav className="sb-nav-scroll flex flex-1 flex-col gap-[var(--sb-section)]">
        {/* Workspace top-level mode */}
        {showWorkspaceNav && (
          <div className="flex flex-col gap-[var(--sb-section)]">
            <div>
              <p className="sb-section-heading text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--muted-foreground)]">
                Overview
              </p>
              <div className="sb-nav-group">
                <NavLink href="/dashboard" label="Dashboard" icon="dashboard" active={pathname === "/dashboard"} collapsed={isCollapsed} />
                <NavLink href="/projects" label="Projects" icon="folders" active={pathname === "/projects"} collapsed={isCollapsed} />
                <NavLink href="/form-requests" label="Form Requests" icon="fileText" active={isPathActive("/form-requests")} collapsed={isCollapsed} />
                <NavLink href="/team-timeline" label="Team Timeline" icon="users" active={isPathActive("/team-timeline")} collapsed={isCollapsed} />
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
          <div className="flex flex-col gap-[var(--sb-section)]">
            <div className="sb-nav-group">
              <BackToProjects collapsed={isCollapsed} />
            </div>

            {projectNavSections.map(({ section, items }) => {
              const visibleItems = items.filter((item) => {
                if (item.href === "requirements" && !showRequirementsMenu) return false;
                if (item.href === "testcases" && !showTestCasesMenu) return false;
                if (item.href === "plans" && !showTestPlansMenu) return false;
                if (item.href === "cycles" && !showTestRunsMenu) return false;
                if (item.href === "reports" && !showReportsMenu) return false;
                if (item.href === "knowledge-base" && !showKnowledgeBaseMenu) return false;
                if (item.href === "agents" && !showAgentsMenu) return false;
                if (item.href === "performance" && !showPerformanceMenu) return false;
                if (item.href === "ai-eval" && !showAiEvalMenu) return false;
                if (item.href === "data-validation" && !showDataValidationMenu) return false;
                return true;
              });
              if (visibleItems.length === 0) return null;
              const isSectionOpen = !collapsedSections[section];
              const sectionHasActiveItem = visibleItems.some((item) => {
                const fullHref = item.href ? `${projectPathPrefix}/${item.href}` : projectPathPrefix;
                return item.href === "" ? isOnProjectRoot : isPathActive(fullHref);
              });
              return (
              <div key={section}>
                <button
                  type="button"
                  onClick={() => toggleSection(section)}
                  aria-expanded={isSectionOpen}
                  className={`sb-section-heading sb-section-toggle text-[11px] font-medium uppercase tracking-[0.04em] ${
                    !isSectionOpen && sectionHasActiveItem ? "text-[var(--foreground)]" : "text-[var(--muted-foreground)]"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    <span className="truncate">{section}</span>
                    {!isSectionOpen && sectionHasActiveItem && (
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--brand-primary)]"
                      />
                    )}
                  </span>
                  <span className="sb-section-chevron" aria-hidden="true">
                    <IconChevronDown stroke={1.5} className="size-full" />
                  </span>
                </button>
                <div className="sb-section-body" data-open={isSectionOpen ? "true" : "false"}>
                  <div className="sb-section-body-inner">
                    <div className="sb-nav-group">
                      {visibleItems.map(({ href, label, icon, children }) => {
                        const fullHref = href ? `${projectPathPrefix}/${href}` : projectPathPrefix;
                        const active = href === "" ? isOnProjectRoot : isPathActive(fullHref);
                        const isParentOpen = Boolean(children && active);

                        return (
                          <div key={href || label}>
                            <NavLink href={fullHref} label={label} icon={icon} active={active} collapsed={isCollapsed} />
                            {!isCollapsed && isParentOpen && children ? (
                              <div className="sb-nav-group">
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
                </div>
              </div>
              );
            })}
          </div>
        )}
      </nav>
      </LayoutGroup>

      {/*
       * Footer — Project/Workspace settings only. My Account, the theme toggle, and Logout used
       * to live here too, but they're duplicates of the top-right user menu (TopBar.tsx) now that
       * it exists, so they were removed from this second location rather than kept in both places.
       */}
      <div className="flex h-[var(--sb-band)] shrink-0 items-center border-t-[0.5px] border-[var(--sidebar-border)] p-[var(--sb-pad)]">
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
