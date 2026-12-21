"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import Link from "next/link";
import { IconArrowUpRight, IconLoader2, IconSearch } from "@tabler/icons-react";
import {
  getTeamTimeline,
  type TeamTimelineItem,
  type TeamTimelineResponse,
} from "@/lib/api";
import { Input, Select } from "@/components/ui";
import { PageHeader, StandardPageLayout } from "@/components/workflows";

type ActiveTab = "workload" | "timeline" | "releases";
type GroupBy = "pic" | "project";
type ReleaseFilter = "all" | "released" | "unreleased";

const RANGE_OPTIONS = [
  { value: 7, label: "7 hari" },
  { value: 14, label: "14 hari" },
  { value: 30, label: "30 hari" },
  { value: 60, label: "60 hari" },
  { value: 90, label: "90 hari" },
];

const STAGE_LABEL: Record<string, string> = {
  requirements: "Requirements",
  test_design: "Test Design",
  testing: "Testing",
  waiting_uat: "Waiting UAT",
  uat: "UAT",
  tabletop: "Tabletop",
  komite_deployment: "Komite Deploy",
  release_readiness: "Release Readiness",
  released: "Released",
  on_hold: "On Hold",
};

// Distinct timeline bar marks per kind (following app-screen timeline rules: one data hue + neutral marks)
const KIND_MARK: Record<string, { label: string; className: string; swatchClass: string }> = {
  Project: {
    label: "Project",
    className: "border-l-[3px] border-l-emerald-600 bg-emerald-500/12 text-[var(--foreground)]",
    swatchClass: "border-l-[3px] border-l-emerald-600 bg-emerald-500/18",
  },
  CR: {
    label: "CR",
    className: "border border-zinc-400/35 bg-zinc-500/12 text-[var(--foreground)]",
    swatchClass: "border border-zinc-400/45 bg-zinc-500/16",
  },
  Adhoc: {
    label: "Adhoc",
    className: "border border-dashed border-[var(--foreground)]/35 bg-transparent text-[var(--foreground)]",
    swatchClass: "border border-dashed border-[var(--foreground)]/45 bg-transparent",
  },
  Bug: {
    label: "Bug / Hotfix",
    className: "border-l-[3px] border-l-rose-600 bg-rose-500/12 text-[var(--foreground)]",
    swatchClass: "border-l-[3px] border-l-rose-600 bg-rose-500/18",
  },
  Hotfix: {
    label: "Bug / Hotfix",
    className: "border-l-[3px] border-l-rose-600 bg-rose-500/12 text-[var(--foreground)]",
    swatchClass: "border-l-[3px] border-l-rose-600 bg-rose-500/18",
  },
  Released: {
    label: "Released",
    className: "bg-zinc-500/15 text-[var(--muted)]",
    swatchClass: "bg-zinc-500/20",
  },
};

const AVATAR_TINTS = [
  "bg-emerald-500/12 text-emerald-800 dark:text-emerald-200",
  "bg-sky-500/12 text-sky-800 dark:text-sky-200",
  "bg-amber-500/14 text-amber-800 dark:text-amber-200",
  "bg-rose-500/12 text-rose-800 dark:text-rose-200",
  "bg-teal-500/12 text-teal-800 dark:text-teal-200",
  "bg-stone-500/14 text-stone-800 dark:text-stone-200",
];

function avatarTint(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TINTS[hash % AVATAR_TINTS.length];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return "—";
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return "—";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "baru saja";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} mnt lalu`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} hr lalu`;
  return new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

function formatShortDate(iso: string): string {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00Z`);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
}

function dayMs(iso: string): number {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(d.getTime()) ? d.getTime() : Date.now();
}

export default function TeamTimelinePage() {
  const [tab, setTab] = useState<ActiveTab>("workload");
  const [groupBy, setGroupBy] = useState<GroupBy>("pic");
  const [releaseFilter, setReleaseFilter] = useState<ReleaseFilter>("all");
  const [days, setDays] = useState<number>(30);
  const [search, setSearch] = useState("");
  const [data, setData] = useState<TeamTimelineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getTeamTimeline({ days })
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Gagal memuat data Team Timeline.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [days]);

  const query = search.trim().toLowerCase();

  const filteredMembers = useMemo(() => {
    if (!data) return [];
    if (!query) return data.members;
    return data.members.filter(
      (m) =>
        m.name.toLowerCase().includes(query) ||
        m.activeItems.some(
          (i) =>
            i.title.toLowerCase().includes(query) ||
            (i.requestNumber || "").toLowerCase().includes(query) ||
            (i.projectName || "").toLowerCase().includes(query)
        )
    );
  }, [data, query]);

  const filteredTimelineItems = useMemo(() => {
    if (!data) return [];
    if (!query) return data.timelineItems;
    return data.timelineItems.filter(
      (i) =>
        i.picQa.toLowerCase().includes(query) ||
        i.title.toLowerCase().includes(query) ||
        (i.requestNumber || "").toLowerCase().includes(query) ||
        (i.projectName || "").toLowerCase().includes(query)
    );
  }, [data, query]);

  const filteredReleases = useMemo(() => {
    if (!data) return [];
    return data.projectReleaseStatuses.filter((p) => {
      if (releaseFilter === "released" && !p.isReleased) return false;
      if (releaseFilter === "unreleased" && p.isReleased) return false;
      if (!query) return true;
      return (
        p.projectName.toLowerCase().includes(query) ||
        p.projectKey.toLowerCase().includes(query) ||
        (p.requestNumber || "").toLowerCase().includes(query) ||
        (p.picQa || "").toLowerCase().includes(query)
      );
    });
  }, [data, releaseFilter, query]);

  const ganttBounds = useMemo(() => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const today = dayMs(todayIso);
    if (filteredTimelineItems.length === 0) {
      const start = today - 14 * 86_400_000;
      const end = today + 14 * 86_400_000;
      return { start, end, span: end - start, today };
    }
    let minTs = today;
    let maxTs = today;
    for (const item of filteredTimelineItems) {
      const s = dayMs(item.startDate);
      const e = dayMs(item.endDate);
      if (s < minTs) minTs = s;
      if (e > maxTs) maxTs = e;
    }
    const start = minTs - 2 * 86_400_000;
    const end = maxTs + 3 * 86_400_000;
    const span = Math.max(7 * 86_400_000, end - start);
    return { start, end: start + span, span, today };
  }, [filteredTimelineItems]);

  const ganttTicks = useMemo(() => {
    const count = 6;
    const ticks: Array<{ label: string; pct: number }> = [];
    for (let i = 0; i < count; i++) {
      const ratio = i / (count - 1);
      const ts = ganttBounds.start + ratio * ganttBounds.span;
      ticks.push({
        label: new Date(ts).toLocaleDateString("id-ID", { day: "numeric", month: "short" }),
        pct: ratio * 100,
      });
    }
    return ticks;
  }, [ganttBounds]);

  const groupedTimelineRows = useMemo(() => {
    const map = new Map<string, TeamTimelineItem[]>();
    for (const item of filteredTimelineItems) {
      const key =
        groupBy === "pic"
          ? item.picQa || "Belum ditugaskan"
          : item.projectName || item.title || "Standalone";
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredTimelineItems, groupBy]);

  const visibleLegendKinds = useMemo(() => {
    const present = new Set<string>();
    for (const item of filteredTimelineItems) {
      if (item.workflowStage === "released" || item.status.toLowerCase() === "done") {
        present.add("Released");
      } else if (item.requestType === "Hotfix" || item.requestType === "Bug") {
        present.add("Bug");
      } else if (item.requestType in KIND_MARK) {
        present.add(item.requestType);
      } else {
        present.add("Project");
      }
    }
    return Array.from(present);
  }, [filteredTimelineItems]);

  const todayPct = Math.min(
    100,
    Math.max(0, ((ganttBounds.today - ganttBounds.start) / ganttBounds.span) * 100)
  );

  // One-line finding for the subtitle (app-screen rule: surface the fact that matters)
  const findingText = data
    ? `${data.summary.activeItems} request aktif pada ${data.summary.activeMembers} QA · ${data.summary.releasedProjects} dari ${data.summary.totalProjects} projek sudah Released.`
    : "Distribusi beban kerja QA, jadwal lintas projek, dan status rilis.";

  const overloadedCount = useMemo(
    () => data?.members.filter((m) => m.workloadLevel === "padat").length ?? 0,
    [data]
  );

  return (
    <StandardPageLayout
      header={
        <PageHeader
          title="Team Timeline"
          subtitle={findingText}
          actions={
            <div className="flex items-center gap-2">
              <div className="relative w-48 sm:w-56">
                <IconSearch
                  size={14}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
                />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari QA atau projek…"
                  className="h-8 pl-8 text-xs"
                />
              </div>
              <Select
                value={String(days)}
                onChange={(e) => {
                  setLoading(true);
                  setDays(Number(e.target.value));
                }}
                aria-label="Rentang waktu aktivitas"
                className="h-8 w-28 text-xs"
              >
                {RANGE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </div>
          }
        />
      }
    >
      <div className="space-y-6">
        {error ? (
          <div
            role="alert"
            className="rounded-md border border-rose-500/30 bg-rose-500/8 px-4 py-2.5 text-sm text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        ) : null}

        {/* Shared flat KPI ledger strip (type, not tiles; answer figure leads) */}
        {data ? (
          <section
            aria-label="Ringkasan tim QA"
            className="animate-enter grid grid-cols-2 divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)] dark:bg-[var(--surface-secondary)] sm:grid-cols-5 sm:divide-x sm:divide-y-0"
          >
            <div className="px-4 py-3.5">
              <p className="text-xs text-[var(--muted)]">Request aktif</p>
              <p className="mt-1 text-[28px] font-medium leading-none tracking-tight tabular-nums text-[var(--foreground)]">
                {data.summary.activeItems}
              </p>
              <p className="mt-1.5 text-[11px] text-[var(--muted)]">
                {overloadedCount > 0
                  ? `${overloadedCount} QA beban padat`
                  : "Beban kerja merata"}
              </p>
            </div>
            <div className="px-4 py-3.5">
              <p className="text-xs text-[var(--muted)]">QA aktif</p>
              <p className="mt-1 text-[20px] font-normal leading-tight tabular-nums text-[var(--foreground)]">
                {data.summary.activeMembers}
              </p>
              <p className="mt-1 text-[11px] text-[var(--muted)]">
                dari {data.members.length} anggota
              </p>
            </div>
            <div className="px-4 py-3.5">
              <p className="text-xs text-[var(--muted)]">Projek released</p>
              <p className="mt-1 text-[20px] font-normal leading-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {data.summary.releasedProjects}
                <span className="ml-1 text-xs font-normal text-[var(--muted)]">
                  / {data.summary.totalProjects}
                </span>
              </p>
              <p className="mt-1 text-[11px] text-[var(--muted)]">
                {data.summary.unreleasedProjects} belum rilis
              </p>
            </div>
            <div className="px-4 py-3.5">
              <p className="text-xs text-[var(--muted)]">Test dieksekusi</p>
              <p className="mt-1 text-[20px] font-normal leading-tight tabular-nums text-[var(--foreground)]">
                {data.summary.totalExecuted}
              </p>
              <p className="mt-1 text-[11px] text-[var(--muted)]">
                dalam {days} hari terakhir
              </p>
            </div>
            <div className="col-span-2 px-4 py-3.5 sm:col-span-1">
              <p className="text-xs text-[var(--muted)]">Bug dilaporkan</p>
              <p className="mt-1 text-[20px] font-normal leading-tight tabular-nums text-[var(--foreground)]">
                {data.summary.totalBugsReported}
              </p>
              <p className="mt-1 text-[11px] text-[var(--muted)]">
                dalam {days} hari terakhir
              </p>
            </div>
          </section>
        ) : null}

        {/* Underline tabs on a full-width 1px rule */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)]">
          <div role="tablist" aria-label="Tampilan Team Timeline" className="flex items-center gap-6">
            {(
              [
                { id: "workload", label: "Workload" },
                { id: "timeline", label: "Timeline" },
                { id: "releases", label: "Status Rilis" },
              ] as const
            ).map(({ id, label }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(id)}
                  className={`relative pb-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600/40 ${
                    active
                      ? "font-medium text-[var(--foreground)]"
                      : "font-normal text-[var(--muted)] hover:text-[var(--foreground)]"
                  }`}
                >
                  {label}
                  {active ? (
                    <span className="animate-tab-indicator absolute inset-x-0 bottom-[-1px] h-[2px] bg-emerald-600" />
                  ) : null}
                </button>
              );
            })}
          </div>

          {tab === "timeline" ? (
            <div className="flex items-center gap-3 pb-2 text-xs">
              <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] p-0.5 dark:bg-[var(--surface-tertiary)]">
                <button
                  type="button"
                  onClick={() => setGroupBy("pic")}
                  className={`rounded px-2.5 py-1 text-xs transition-colors ${
                    groupBy === "pic"
                      ? "bg-[var(--surface)] font-medium text-[var(--foreground)] dark:bg-[var(--background)]"
                      : "text-[var(--muted)] hover:text-[var(--foreground)]"
                  }`}
                >
                  Per PIC QA
                </button>
                <button
                  type="button"
                  onClick={() => setGroupBy("project")}
                  className={`rounded px-2.5 py-1 text-xs transition-colors ${
                    groupBy === "project"
                      ? "bg-[var(--surface)] font-medium text-[var(--foreground)] dark:bg-[var(--background)]"
                      : "text-[var(--muted)] hover:text-[var(--foreground)]"
                  }`}
                >
                  Per Projek
                </button>
              </div>
            </div>
          ) : tab === "releases" && data ? (
            <div className="flex items-center gap-1 pb-2 text-xs">
              <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] p-0.5 dark:bg-[var(--surface-tertiary)]">
                {(
                  [
                    { id: "all", label: `Semua (${data.summary.totalProjects})` },
                    { id: "released", label: `Released (${data.summary.releasedProjects})` },
                    { id: "unreleased", label: `Belum (${data.summary.unreleasedProjects})` },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setReleaseFilter(opt.id)}
                    className={`rounded px-2.5 py-1 text-xs tabular-nums transition-colors ${
                      releaseFilter === opt.id
                        ? "bg-[var(--surface)] font-medium text-[var(--foreground)] dark:bg-[var(--background)]"
                        : "text-[var(--muted)] hover:text-[var(--foreground)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {/* Main content */}
        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] py-16 text-sm text-[var(--muted)] dark:bg-[var(--surface-secondary)]">
            <IconLoader2 size={16} className="animate-spin" />
            Memuat data tim…
          </div>
        ) : tab === "workload" ? (
          filteredMembers.length === 0 ? (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] py-14 text-center text-sm text-[var(--muted)] dark:bg-[var(--surface-secondary)]">
              Belum ada anggota tim atau Form Request yang sesuai pencarian.
            </div>
          ) : (
            <div key="tab-workload" className="animate-content-reveal grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
              {filteredMembers.map((member, memberIdx) => {
                const loadDot =
                  member.workloadLevel === "padat"
                    ? "bg-rose-600"
                    : member.workloadLevel === "normal"
                      ? "bg-amber-500"
                      : "bg-emerald-600";
                const loadText =
                  member.workloadLevel === "padat"
                    ? "Padat"
                    : member.workloadLevel === "normal"
                      ? "Normal"
                      : "Ringan";

                return (
                  <section
                    key={member.key}
                    style={{ "--stagger-idx": Math.min(memberIdx, 8) } as CSSProperties}
                    className="animate-stagger-in rounded-lg border border-[var(--border)] bg-[var(--surface)] transition-[border-color] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:border-[var(--border-strong)] dark:bg-[var(--surface-secondary)]"
                  >
                    {/* Header row */}
                    <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-medium ${avatarTint(
                            member.name
                          )}`}
                          aria-hidden="true"
                        >
                          {getInitials(member.name)}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="truncate text-sm font-medium text-[var(--foreground)]">
                              {member.name}
                            </h3>
                            <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                              <span className={`h-1.5 w-1.5 rounded-full ${loadDot}`} />
                              {loadText}
                            </span>
                          </div>
                          <p className="truncate text-[11px] text-[var(--muted)]">
                            {member.lastActivity
                              ? `${member.lastActivity.action} ${member.lastActivity.entityType}${
                                  member.lastActivity.projectName
                                    ? ` · ${member.lastActivity.projectName}`
                                    : ""
                                } · ${formatRelativeTime(member.lastActivity.at)}`
                              : "Belum ada aktivitas terbaru"}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-4 text-right tabular-nums">
                        <div>
                          <div className="text-sm font-medium text-[var(--foreground)]">
                            {member.executedCount}
                          </div>
                          <div className="text-[11px] text-[var(--muted)]">Executed</div>
                        </div>
                        <div>
                          <div className="text-sm font-medium text-[var(--foreground)]">
                            {member.bugsReportedCount}
                          </div>
                          <div className="text-[11px] text-[var(--muted)]">Bug</div>
                        </div>
                        <div>
                          <div className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
                            {member.releasedCount}
                          </div>
                          <div className="text-[11px] text-[var(--muted)]">Released</div>
                        </div>
                      </div>
                    </div>

                    {/* Active assignments list (hairline rows, no nested boxes) */}
                    <div className="border-t border-[var(--border)]">
                      {member.activeItems.length === 0 ? (
                        <p className="px-4 py-3 text-xs text-[var(--muted)]">
                          Tidak ada request aktif — siap ditugaskan.
                        </p>
                      ) : (
                        <ul className="divide-y divide-[var(--border)]">
                          {member.activeItems.map((item) => {
                            const stageLabel = item.workflowStage
                              ? STAGE_LABEL[item.workflowStage] || item.workflowStage
                              : "—";
                            return (
                              <li
                                key={item.id}
                                className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-[var(--surface-secondary)]/70 dark:hover:bg-[var(--surface-tertiary)]/55"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    {item.projectId ? (
                                      <Link
                                        href={`/projects/${encodeURIComponent(item.projectId)}/qa-assessment`}
                                        className="truncate font-medium text-[var(--foreground)] hover:text-emerald-700 hover:underline dark:hover:text-emerald-400"
                                      >
                                        {item.title}
                                      </Link>
                                    ) : (
                                      <span className="truncate font-medium text-[var(--foreground)]">
                                        {item.title}
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]">
                                    {item.requestNumber ? `${item.requestNumber} · ` : ""}
                                    {item.requestType} · {stageLabel} · {formatShortDate(item.startDate)} –{" "}
                                    {item.isOngoing ? "Ongoing" : item.endDateLabel}
                                  </p>
                                </div>

                                <div className="flex shrink-0 items-center gap-2.5">
                                  {item.executedTotal > 0 ? (
                                    <>
                                      <div className="h-1 w-14 overflow-hidden rounded-full bg-[var(--surface-tertiary)]">
                                        <div
                                          className="animate-bar-grow h-full bg-emerald-600"
                                          style={{ width: `${item.progressPct}%` }}
                                        />
                                      </div>
                                      <span className="w-8 text-right text-[11px] tabular-nums text-[var(--muted)]">
                                        {item.progressPct}%
                                      </span>
                                    </>
                                  ) : (
                                    <span className="w-8 text-right text-[11px] text-[var(--muted)]">
                                      —
                                    </span>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          )
        ) : tab === "timeline" ? (
          <section key="tab-timeline" className="animate-content-reveal rounded-lg border border-[var(--border)] bg-[var(--surface)] dark:bg-[var(--surface-secondary)]">
            {/* Legend (swatches match exact bar marks) */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-2.5 text-[11px] text-[var(--muted)]">
              <div className="flex flex-wrap items-center gap-4">
                {visibleLegendKinds.map((kind) => {
                  const mark = KIND_MARK[kind] || KIND_MARK.Project;
                  return (
                    <span key={kind} className="inline-flex items-center gap-1.5">
                      <span className={`inline-block h-3 w-5 rounded-[3px] ${mark.swatchClass}`} />
                      {mark.label}
                    </span>
                  );
                })}
              </div>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-3 w-[1.5px] bg-emerald-600" />
                Hari ini
              </span>
            </div>

            {groupedTimelineRows.length === 0 ? (
              <p className="py-12 text-center text-sm text-[var(--muted)]">
                Belum ada Form Request untuk ditampilkan pada Timeline.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <div className="min-w-[780px]">
                  {/* Header ticks */}
                  <div className="grid grid-cols-[196px_1fr] border-b border-[var(--border)] px-4 py-2 text-[11px] text-[var(--muted)]">
                    <div>{groupBy === "pic" ? "PIC QA" : "Projek"}</div>
                    <div className="relative h-4">
                      {ganttTicks.map((tk) => (
                        <span
                          key={tk.label}
                          className="absolute top-0 -translate-x-1/2 whitespace-nowrap tabular-nums"
                          style={{ left: `${tk.pct}%` }}
                        >
                          {tk.label}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Grouped rows */}
                  <div className="divide-y divide-[var(--border)]">
                    {groupedTimelineRows.map(([groupLabel, rowItems]) => (
                      <div
                        key={groupLabel}
                        className="grid grid-cols-[196px_1fr] items-start px-4 py-2.5"
                      >
                        <div className="flex items-center gap-2 pr-3 pt-0.5">
                          {groupBy === "pic" ? (
                            <span
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-medium ${avatarTint(
                                groupLabel
                              )}`}
                              aria-hidden="true"
                            >
                              {getInitials(groupLabel)}
                            </span>
                          ) : null}
                          <span className="truncate text-xs font-medium text-[var(--foreground)]">
                            {groupLabel}
                          </span>
                        </div>

                        <div className="relative space-y-1.5">
                          {/* Faint vertical gridlines */}
                          {ganttTicks.slice(1, -1).map((tk) => (
                            <div
                              key={tk.label}
                              className="pointer-events-none absolute inset-y-0 w-px bg-[var(--border)]/60"
                              style={{ left: `${tk.pct}%` }}
                            />
                          ))}
                          {/* Today marker in the one data hue */}
                          <div
                            className="pointer-events-none absolute inset-y-0 z-10 w-[1.5px] bg-emerald-600/80"
                            style={{ left: `${todayPct}%` }}
                          />

                          {rowItems.map((item, itemIdx) => {
                            const s = dayMs(item.startDate);
                            const e = dayMs(item.endDate);
                            const leftPct = Math.max(
                              0,
                              Math.min(96, ((s - ganttBounds.start) / ganttBounds.span) * 100)
                            );
                            const widthPct = Math.max(
                              5,
                              Math.min(
                                100 - leftPct,
                                ((Math.max(e, s + 86_400_000) - s) / ganttBounds.span) * 100
                              )
                            );
                            const isReleasedOrDone =
                              item.workflowStage === "released" || item.status.toLowerCase() === "done";
                            const mark = isReleasedOrDone
                              ? KIND_MARK.Released
                              : KIND_MARK[item.requestType] || KIND_MARK.Project;
                            const label = `${item.requestNumber ? `${item.requestNumber} · ` : ""}${item.title}`;
                            const tooltip = `${label}\n${formatShortDate(item.startDate)} – ${
                              item.isOngoing ? "Ongoing" : item.endDateLabel
                            }`;

                            return (
                              <div key={item.id} className="relative h-6">
                                {item.projectId ? (
                                  <Link
                                    href={`/projects/${encodeURIComponent(item.projectId)}/qa-assessment`}
                                    title={tooltip}
                                    className={`animate-bar-grow absolute top-0 flex h-6 items-center rounded-[4px] px-2 text-[11px] font-medium transition-[opacity,filter] duration-[var(--motion-fast)] hover:brightness-105 hover:opacity-95 ${mark.className}`}
                                    style={{
                                      left: `${leftPct}%`,
                                      width: `${widthPct}%`,
                                      "--stagger-idx": Math.min(itemIdx, 8),
                                    } as CSSProperties}
                                  >
                                    <span className="truncate">{label}</span>
                                  </Link>
                                ) : (
                                  <div
                                    title={tooltip}
                                    className={`animate-bar-grow absolute top-0 flex h-6 items-center rounded-[4px] px-2 text-[11px] font-medium ${mark.className}`}
                                    style={{
                                      left: `${leftPct}%`,
                                      width: `${widthPct}%`,
                                      "--stagger-idx": Math.min(itemIdx, 8),
                                    } as CSSProperties}
                                  >
                                    <span className="truncate">{label}</span>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </section>
        ) : (
          /* Status Rilis Projek (ONLY project workflowStage === "released" check) */
          <section key="tab-releases" className="animate-content-reveal overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] dark:bg-[var(--surface-secondary)]">
            {filteredReleases.length === 0 ? (
              <p className="py-12 text-center text-sm text-[var(--muted)]">
                Tidak ada projek yang cocok dengan filter status rilis saat ini.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-[11px] font-medium text-[var(--muted)]">
                      <th className="px-4 py-2.5">Projek</th>
                      <th className="px-4 py-2.5">No. Request</th>
                      <th className="px-4 py-2.5">PIC QA</th>
                      <th className="px-4 py-2.5">Tahap saat ini</th>
                      <th className="px-4 py-2.5">Status rilis</th>
                      <th className="px-4 py-2.5 text-right">Progres test</th>
                      <th className="px-4 py-2.5 text-right">Diperbarui</th>
                      <th className="w-10 px-3 py-2.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {filteredReleases.map((proj, projIdx) => {
                      const stageLabel = STAGE_LABEL[proj.workflowStage] || proj.workflowStage;
                      return (
                        <tr
                          key={proj.projectId}
                          style={{ "--stagger-idx": Math.min(projIdx, 10) } as CSSProperties}
                          className="animate-stagger-in transition-colors duration-[var(--motion-fast)] hover:bg-[var(--surface-secondary)]/70 dark:hover:bg-[var(--surface-tertiary)]/55"
                        >
                          <td className="max-w-[260px] px-4 py-3">
                            <Link
                              href={`/projects/${encodeURIComponent(proj.projectId)}/dashboard`}
                              className="font-medium text-[var(--foreground)] hover:text-emerald-700 hover:underline dark:hover:text-emerald-400"
                            >
                              {proj.projectName}
                            </Link>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 tabular-nums text-[var(--muted)]">
                            {proj.requestNumber || "—"}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-[var(--foreground)]">
                            {proj.picQa || "—"}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-[var(--muted)]">
                            {stageLabel}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            {proj.isReleased ? (
                              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                                Released
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-[var(--muted)]">
                                <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                                Belum Released
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-[var(--foreground)]">
                            {proj.executedTotal > 0 ? `${proj.progressPct}%` : "—"}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-[var(--muted)]">
                            {formatRelativeTime(proj.updatedAt)}
                          </td>
                          <td className="px-3 py-3 text-right">
                            <Link
                              href={`/projects/${encodeURIComponent(proj.projectId)}/dashboard`}
                              aria-label={`Buka projek ${proj.projectName}`}
                              className="inline-flex text-[var(--muted)] hover:text-[var(--foreground)]"
                            >
                              <IconArrowUpRight size={15} />
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </StandardPageLayout>
  );
}
