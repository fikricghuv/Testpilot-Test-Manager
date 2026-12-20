"use client";

import {
  IconLayoutDashboard,
  IconChartBar,
  IconTable,
  IconDatabase,
  IconActivity,
  IconBolt,
  IconSparkles,
  IconTrendingUp,
  IconFileExport,
  IconTableExport,
} from "@tabler/icons-react";

export type ReportView = "overview" | "execution" | "matrix" | "repository" | "performance" | "ai_eval" | "insights" | "trends";

type NavItem = {
  id: ReportView;
  label: string;
  icon: React.ComponentType<{ size?: number; stroke?: number; className?: string }>;
};

const REPORT_ITEMS: NavItem[] = [
  { id: "overview", label: "Overview", icon: IconLayoutDashboard },
  { id: "execution", label: "Execution Report", icon: IconChartBar },
  { id: "matrix", label: "Traceability", icon: IconTable },
  { id: "repository", label: "Repository", icon: IconDatabase },
  { id: "performance", label: "Performance", icon: IconBolt },
  { id: "ai_eval", label: "AI Eval", icon: IconSparkles },
];

function NavRow({
  active,
  icon: Icon,
  label,
  badge,
  onClick,
}: {
  active: boolean;
  icon: React.ComponentType<{ size?: number; stroke?: number; className?: string }>;
  label: string;
  badge?: number;
  onClick: () => void;
}) {
  const hasBadge = typeof badge === "number" && badge > 0;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`sb-row relative text-left text-[13px] transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] ${
        hasBadge ? "pr-[calc(var(--sb-inset)+var(--sb-icon)+var(--sb-gap))]" : ""
      } ${
        active
          ? "bg-[var(--surface-secondary)] font-medium text-[var(--foreground)]"
          : "text-[var(--muted)] hover:bg-[var(--surface-secondary)]/60 hover:text-[var(--foreground)]"
      }`}
    >
      <span className="sb-icon-box">
        <Icon
          stroke={1.5}
          className={`size-full transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] ${active ? "text-[var(--foreground)]" : "text-[var(--muted-soft)]"}`}
        />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hasBadge && (
        <span className="absolute right-[var(--sb-inset)] top-1/2 flex w-[var(--sb-icon)] -translate-y-1/2 items-center justify-center rounded-[calc(var(--sb-icon)/4)] bg-[var(--status-fail-fill)] font-mono text-[10px] leading-none tabular-nums text-[var(--status-fail-text)]">
          {badge}
        </span>
      )}
    </button>
  );
}

export function ReportsNav({
  activeView,
  onViewChange,
  flakyCount,
  csvHref,
  xlsxHref,
}: {
  activeView: ReportView;
  onViewChange: (v: ReportView) => void;
  flakyCount: number;
  /* Export hrefs for the view currently on screen — see the Export section at the foot of the nav. */
  csvHref: string;
  xlsxHref: string;
}) {
  return (
    <aside className="flex w-[212px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)]">
      <nav aria-label="Reports navigation" className="sb-nav-scroll flex min-h-0 flex-1 flex-col gap-[var(--sb-section)]">
        <div>
          <p className="sb-section-heading text-[11px] font-medium text-[var(--muted-soft)]">Reports</p>
          <div className="sb-nav-group">
            {REPORT_ITEMS.map((item) => (
              <NavRow
                key={item.id}
                active={activeView === item.id}
                icon={item.icon}
                label={item.label}
                onClick={() => onViewChange(item.id)}
              />
            ))}
          </div>
        </div>

        <div>
          <p className="sb-section-heading text-[11px] font-medium text-[var(--muted-soft)]">Signals</p>
          <div className="sb-nav-group">
            <NavRow
              active={activeView === "insights"}
              icon={IconActivity}
              label="AI Insights"
              badge={flakyCount}
              onClick={() => onViewChange("insights")}
            />
            <NavRow
              active={activeView === "trends"}
              icon={IconTrendingUp}
              label="Trends"
              onClick={() => onViewChange("trends")}
            />
          </div>
        </div>
      </nav>

      {/*
        * Basecamp 10218723531 — "Reports & Insights > Export buttons are not working" (plural: the
        * top bar's Export and these two). Both of these were divs with title="Coming soon" and no
        * handler; they export the view currently on screen now.
        *
        * "Export PDF" is gone rather than wired. There is no PDF pipeline anywhere in the product,
        * and a menu entry that advertises one is the defect the card reported — not something a
        * href can fix. Recorded for whoever picks the feature up, not quietly disabled.
        */}
      <div className="shrink-0 border-t border-[var(--border)] p-[var(--sb-pad)]">
        <p className="sb-section-heading text-[11px] font-medium text-[var(--muted-soft)]">Export</p>
        <div className="sb-nav-group">
          <a
            href={csvHref}
            target="_blank"
            rel="noreferrer"
            data-testid="reports-nav-export-csv"
            className="sb-row text-[13px] text-[var(--muted)] transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/60 hover:text-[var(--foreground)]"
          >
            <span className="sb-icon-box">
              <IconTableExport stroke={1.5} className="size-full text-[var(--muted-soft)]" />
            </span>
            <span className="truncate">Export CSV</span>
          </a>
          <a
            href={xlsxHref}
            target="_blank"
            rel="noreferrer"
            data-testid="reports-nav-export-xlsx"
            className="sb-row text-[13px] text-[var(--muted)] transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/60 hover:text-[var(--foreground)]"
          >
            <span className="sb-icon-box">
              <IconFileExport stroke={1.5} className="size-full text-[var(--muted-soft)]" />
            </span>
            <span className="truncate">Export Excel</span>
          </a>
        </div>
      </div>
    </aside>
  );
}
