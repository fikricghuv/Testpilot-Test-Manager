"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  IconDownload,
  IconEdit,
  IconFileSpreadsheet,
  IconFileText,
  IconLoader2,
  IconPlus,
  IconRefresh,
  IconSparkles,
  IconTrash,
} from "@tabler/icons-react";
import {
  createWeeklyEntry,
  deleteWeeklyEntry,
  getWeeklyAutoMetrics,
  getWeeklyDeptHeadReport,
  getWeeklyExportUrl,
  listWeeklyEntries,
  listWeeklyPodSummaries,
  syncWeeklyDeptHeadPod,
  syncWeeklyDeptHeadStrategic,
  syncWeeklyPodSummary,
  updateWeeklyEntry,
  upsertWeeklyDeptHeadPodItem,
  upsertWeeklyDeptHeadStrategic,
  upsertWeeklyPodSummary,
  WEEKLY_PODS,
  WEEKLY_RAG_STATUSES,
  type WeeklyDeptHeadPodItem,
  type WeeklyPodSummary,
  type WeeklyQaEntry,
  type WeeklyRagStatus,
} from "@/lib/api";
import { useAppData } from "@/components/app/AppDataProvider";
import {
  Button,
  ConfirmModal,
  Field,
  FieldLabel,
  Input,
  Modal,
  Select,
  Textarea,
} from "@/components/ui";
import { WeeklyReportTableSkeleton } from "@/components/skeletons";
import { Breadcrumbs, PageHeader, StandardPageLayout } from "@/components/workflows";

function getDefaultWeekStart(): string {
  const now = new Date();
  const day = now.getDay(); // 0=Sun..5=Fri..6=Sat
  // Anchor to the most recent Friday (cut-off day) or Monday if preferred; user can adjust freely
  const diffToFriday = (day + 2) % 7;
  const friday = new Date(now);
  friday.setDate(now.getDate() - diffToFriday);
  return friday.toISOString().slice(0, 10);
}

function formatWeekLabel(dateStr: string): string {
  if (!dateStr) return "—";
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function getNextFridayLabel(weekStart: string): string {
  if (!weekStart) return "—";
  const d = new Date(`${weekStart}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return "—";
  const day = d.getUTCDay();
  const addDays = (5 - day + 7) % 7 || 7;
  d.setUTCDate(d.getUTCDate() + addDays);
  return d.toLocaleDateString("id-ID", {
    weekday: "long",
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function addDaysYmd(ymd: string, days: number): string {
  if (!ymd) return "";
  const d = new Date(`${ymd}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function getWeekStartForDate(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  const day = d.getUTCDay(); // 0=Sun..5=Fri..6=Sat
  const diffToFriday = (day + 2) % 7;
  d.setUTCDate(d.getUTCDate() - diffToFriday);
  return d.toISOString().slice(0, 10);
}

function RagBadge({ status }: { status: WeeklyRagStatus | string }) {
  const cls =
    status === "Merah"
      ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
      : status === "Kuning"
      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
      : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  return (
    <span className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold ${cls}`}>
      {status}
    </span>
  );
}

function AnimatedNumber({ value, duration = 420 }: { value: number; duration?: number }) {
  const prefersReducedMotion =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [display, setDisplay] = useState<number>(() => (prefersReducedMotion ? value : 0));

  useEffect(() => {
    if (prefersReducedMotion) return;
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(value * eased));
      if (progress < 1) rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, duration, prefersReducedMotion]);

  return <>{prefersReducedMotion ? value : display}</>;
}

export default function WeeklyReportPage() {
  const { currentUser, projects } = useAppData();

  const [activeTab, setActiveTab] = useState<"entries" | "pod" | "dept_head">("entries");
  const [weekStart, setWeekStart] = useState<string>(getDefaultWeekStart);
  const [podFilter, setPodFilter] = useState<string>("all");

  const [entries, setEntries] = useState<WeeklyQaEntry[]>([]);
  const [activeSubmitters, setActiveSubmitters] = useState<string[]>([]);
  const [isLeadOrAdmin, setIsLeadOrAdmin] = useState(false);
  const [podSummaries, setPodSummaries] = useState<WeeklyPodSummary[]>([]);
  const [deptHeadPodItems, setDeptHeadPodItems] = useState<WeeklyDeptHeadPodItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // QA Entry modal state
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<WeeklyQaEntry | null>(null);
  const [fQaName, setFQaName] = useState("");
  const [fReportDate, setFReportDate] = useState("");
  const [fPod, setFPod] = useState<string>("BRINSAPP");
  const [fProjectId, setFProjectId] = useState<string>("");
  const [fProjectName, setFProjectName] = useState("");
  const [fTaskSummary, setFTaskSummary] = useState("");
  const [fTcExecuted, setFTcExecuted] = useState("0");
  const [fDefCrit, setFDefCrit] = useState("0");
  const [fDefMaj, setFDefMaj] = useState("0");
  const [fDefMin, setFDefMin] = useState("0");
  const [fBlocker, setFBlocker] = useState("");
  const [fProgress, setFProgress] = useState("100");
  const [fEscalation, setFEscalation] = useState(false);
  const [fNotes, setFNotes] = useState("");
  const [fNextPlan, setFNextPlan] = useState("");
  const [savingEntry, setSavingEntry] = useState(false);
  const [autoFilling, setAutoFilling] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [deletingEntry, setDeletingEntry] = useState<WeeklyQaEntry | null>(null);
  const [deleting, setDeleting] = useState(false);

  // POD Summary modal state
  const [podModalOpen, setPodModalOpen] = useState(false);
  const [editingPod, setEditingPod] = useState<WeeklyPodSummary | null>(null);
  const [pPicName, setPPicName] = useState("");
  const [pActiveMembers, setPActiveMembers] = useState("");
  const [pTotalTc, setPTotalTc] = useState("0");
  const [pDefCrit, setPDefCrit] = useState("0");
  const [pDefMaj, setPDefMaj] = useState("0");
  const [pDefMin, setPDefMin] = useState("0");
  const [pRag, setPRag] = useState<WeeklyRagStatus>("Hijau");
  const [pHighlight, setPHighlight] = useState("");
  const [pLeadDecision, setPLeadDecision] = useState(false);
  const [pNextPlan, setPNextPlan] = useState("");
  const [savingPod, setSavingPod] = useState(false);
  const [syncingPod, setSyncingPod] = useState<string | null>(null);

  // Dept Head modal & strategic summary state
  const [dhModalOpen, setDhModalOpen] = useState(false);
  const [editingDhPod, setEditingDhPod] = useState<WeeklyDeptHeadPodItem | null>(null);
  const [dhRag, setDhRag] = useState<WeeklyRagStatus>("Hijau");
  const [dhHighlight, setDhHighlight] = useState("");
  const [dhResourceIssue, setDhResourceIssue] = useState("-");
  const [dhDecision, setDhDecision] = useState("");
  const [dhFollowUp, setDhFollowUp] = useState("");
  const [savingDhPod, setSavingDhPod] = useState(false);
  const [syncingDhPod, setSyncingDhPod] = useState<string | null>(null);

  const [stratTopRisks, setStratTopRisks] = useState("");
  const [stratHiring, setStratHiring] = useState("");
  const [stratGoNoGo, setStratGoNoGo] = useState("");
  const [stratOther, setStratOther] = useState("");
  const [savingStrategic, setSavingStrategic] = useState(false);
  const [syncingStrategic, setSyncingStrategic] = useState(false);
  const [stratSavedNotice, setStratSavedNotice] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [entRes, podRes, dhRes] = await Promise.all([
        listWeeklyEntries({ weekStart, pod: podFilter }),
        listWeeklyPodSummaries(weekStart),
        getWeeklyDeptHeadReport(weekStart),
      ]);
      setEntries(entRes.entries);
      setActiveSubmitters(entRes.activeSubmitters);
      setIsLeadOrAdmin(entRes.isLeadOrAdmin);
      setPodSummaries(podRes.summaries);
      setDeptHeadPodItems(dhRes.podItems);
      setStratTopRisks(dhRes.strategic.topCrossPodRisks);
      setStratHiring(dhRes.strategic.resourceHiringNeeds);
      setStratGoNoGo(dhRes.strategic.pendingGoNoGo);
      setStratOther(dhRes.strategic.otherNotes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat laporan mingguan.");
    } finally {
      setLoading(false);
    }
  }, [weekStart, podFilter]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void loadAll();
    });
    return () => {
      cancelled = true;
    };
  }, [loadAll]);

  const totals = useMemo(() => {
    return entries.reduce(
      (acc, e) => ({
        tc: acc.tc + e.testCasesExecuted,
        crit: acc.crit + e.defectCritical,
        maj: acc.maj + e.defectMajor,
        min: acc.min + e.defectMinor,
        escalations: acc.escalations + (e.needsEscalation ? 1 : 0),
      }),
      { tc: 0, crit: 0, maj: 0, min: 0, escalations: 0 }
    );
  }, [entries]);

  const weekEnd = useMemo(() => addDaysYmd(weekStart, 6), [weekStart]);

  function openCreateEntryModal() {
    setEditingEntry(null);
    setFQaName(currentUser?.name || currentUser?.email || "");
    const todayYmd = new Date().toISOString().slice(0, 10);
    const defaultDate = todayYmd >= weekStart && todayYmd <= weekEnd ? todayYmd : weekStart;
    setFReportDate(defaultDate);
    setFPod(podFilter !== "all" ? podFilter : "BRINSAPP");
    setFProjectId("");
    setFProjectName("");
    setFTaskSummary("");
    setFTcExecuted("0");
    setFDefCrit("0");
    setFDefMaj("0");
    setFDefMin("0");
    setFBlocker("");
    setFProgress("100");
    setFEscalation(false);
    setFNotes("");
    setFNextPlan("");
    setEntryError(null);
    setEntryModalOpen(true);
  }

  function openEditEntryModal(entry: WeeklyQaEntry) {
    setEditingEntry(entry);
    setFQaName(entry.qaName);
    setFReportDate(entry.reportDate || entry.weekStart);
    setFPod(entry.pod);
    setFProjectId(entry.projectId || "");
    setFProjectName(entry.projectName);
    setFTaskSummary(entry.taskSummary);
    setFTcExecuted(String(entry.testCasesExecuted));
    setFDefCrit(String(entry.defectCritical));
    setFDefMaj(String(entry.defectMajor));
    setFDefMin(String(entry.defectMinor));
    setFBlocker(entry.blockerRisk);
    setFProgress(String(entry.progressPercent));
    setFEscalation(entry.needsEscalation);
    setFNotes(entry.notes);
    setFNextPlan(entry.nextWeekPlan);
    setEntryError(null);
    setEntryModalOpen(true);
  }

  async function handleAutoFillMetrics() {
    if (!fProjectId) return;
    setAutoFilling(true);
    setEntryError(null);
    try {
      const m = await getWeeklyAutoMetrics(weekStart, fProjectId);
      setFTcExecuted(String(m.testCasesExecuted));
      setFDefCrit(String(m.defectCritical));
      setFDefMaj(String(m.defectMajor));
      setFDefMin(String(m.defectMinor));
    } catch (err) {
      setEntryError(err instanceof Error ? err.message : "Gagal mengambil metrik dari Testpilot.");
    } finally {
      setAutoFilling(false);
    }
  }

  async function handleSaveEntry(e: React.FormEvent) {
    e.preventDefault();
    if (!fProjectName.trim()) {
      setEntryError("Nama proyek wajib diisi.");
      return;
    }
    if (!fReportDate) {
      setEntryError("Tanggal laporan wajib diisi.");
      return;
    }
    if (!editingEntry && (fReportDate < weekStart || fReportDate > weekEnd)) {
      setEntryError(`Tanggal laporan harus berada di antara ${formatWeekLabel(weekStart)} s/d ${formatWeekLabel(weekEnd)}.`);
      return;
    }
    setSavingEntry(true);
    setEntryError(null);
    try {
      const effectiveWeekStart =
        editingEntry && (fReportDate < weekStart || fReportDate > weekEnd)
          ? getWeekStartForDate(fReportDate)
          : weekStart;
      const payload = {
        qaName: fQaName.trim() || undefined,
        weekStart: effectiveWeekStart,
        reportDate: fReportDate,
        pod: fPod,
        projectId: fProjectId || null,
        projectName: fProjectName.trim(),
        taskSummary: fTaskSummary.trim(),
        testCasesExecuted: Number(fTcExecuted || 0),
        defectCritical: Number(fDefCrit || 0),
        defectMajor: Number(fDefMaj || 0),
        defectMinor: Number(fDefMin || 0),
        blockerRisk: fBlocker.trim(),
        progressPercent: Number(fProgress || 0),
        needsEscalation: fEscalation,
        notes: fNotes.trim(),
        nextWeekPlan: fNextPlan.trim(),
      };
      if (editingEntry) {
        await updateWeeklyEntry(editingEntry.id, payload);
      } else {
        await createWeeklyEntry(payload);
      }
      setEntryModalOpen(false);
      await loadAll();
    } catch (err) {
      setEntryError(err instanceof Error ? err.message : "Gagal menyimpan laporan.");
    } finally {
      setSavingEntry(false);
    }
  }

  async function handleDeleteEntryConfirm() {
    if (!deletingEntry) return;
    setDeleting(true);
    try {
      await deleteWeeklyEntry(deletingEntry.id);
      setDeletingEntry(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghapus laporan.");
    } finally {
      setDeleting(false);
    }
  }

  function openEditPodModal(summary: WeeklyPodSummary) {
    setEditingPod(summary);
    setPPicName(summary.picName);
    setPActiveMembers(summary.activeMembers);
    setPTotalTc(String(summary.totalTestCases));
    setPDefCrit(String(summary.defectCritical));
    setPDefMaj(String(summary.defectMajor));
    setPDefMin(String(summary.defectMinor));
    setPRag(summary.ragStatus);
    setPHighlight(summary.mainRiskHighlight);
    setPLeadDecision(summary.needsLeadDecision);
    setPNextPlan(summary.nextWeekPlan);
    setPodModalOpen(true);
  }

  async function handleSyncPod(pod: string) {
    setSyncingPod(pod);
    setError(null);
    try {
      await syncWeeklyPodSummary(pod, weekStart);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal sync ringkasan POD.");
    } finally {
      setSyncingPod(null);
    }
  }

  async function handleSavePodSummary(e: React.FormEvent) {
    e.preventDefault();
    if (!editingPod) return;
    setSavingPod(true);
    setError(null);
    try {
      await upsertWeeklyPodSummary(editingPod.pod, {
        weekStart,
        picName: pPicName.trim(),
        activeMembers: pActiveMembers.trim(),
        totalTestCases: Number(pTotalTc || 0),
        defectCritical: Number(pDefCrit || 0),
        defectMajor: Number(pDefMaj || 0),
        defectMinor: Number(pDefMin || 0),
        ragStatus: pRag,
        mainRiskHighlight: pHighlight.trim(),
        needsLeadDecision: pLeadDecision,
        nextWeekPlan: pNextPlan.trim(),
      });
      setPodModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan ringkasan POD.");
    } finally {
      setSavingPod(false);
    }
  }

  function openEditDhModal(item: WeeklyDeptHeadPodItem) {
    setEditingDhPod(item);
    setDhRag(item.ragStatus);
    setDhHighlight(item.highlightMainIssue);
    setDhResourceIssue(item.resourceIssue || "-");
    setDhDecision(item.deptHeadDecision);
    setDhFollowUp(item.followUp);
    setDhModalOpen(true);
  }

  async function handleSyncDhPod(pod: string) {
    setSyncingDhPod(pod);
    setError(null);
    try {
      await syncWeeklyDeptHeadPod(pod, weekStart);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal sync laporan Dept Head.");
    } finally {
      setSyncingDhPod(null);
    }
  }

  async function handleSaveDhPod(e: React.FormEvent) {
    e.preventDefault();
    if (!editingDhPod) return;
    setSavingDhPod(true);
    setError(null);
    try {
      await upsertWeeklyDeptHeadPodItem(editingDhPod.pod, {
        weekStart,
        ragStatus: dhRag,
        highlightMainIssue: dhHighlight.trim(),
        resourceIssue: dhResourceIssue.trim() || "-",
        deptHeadDecision: dhDecision.trim(),
        followUp: dhFollowUp.trim(),
      });
      setDhModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan item Dept Head.");
    } finally {
      setSavingDhPod(false);
    }
  }

  async function handleSyncStrategic() {
    setSyncingStrategic(true);
    setError(null);
    try {
      const updated = await syncWeeklyDeptHeadStrategic(weekStart);
      setStratTopRisks(updated.topCrossPodRisks);
      setStratHiring(updated.resourceHiringNeeds);
      setStratGoNoGo(updated.pendingGoNoGo);
      setStratOther(updated.otherNotes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyusun draft strategis.");
    } finally {
      setSyncingStrategic(false);
    }
  }

  async function handleSaveStrategic(e: React.FormEvent) {
    e.preventDefault();
    setSavingStrategic(true);
    setError(null);
    try {
      await upsertWeeklyDeptHeadStrategic({
        weekStart,
        topCrossPodRisks: stratTopRisks.trim(),
        resourceHiringNeeds: stratHiring.trim(),
        pendingGoNoGo: stratGoNoGo.trim(),
        otherNotes: stratOther.trim(),
      });
      setStratSavedNotice(true);
      setTimeout(() => setStratSavedNotice(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan ringkasan strategis.");
    } finally {
      setSavingStrategic(false);
    }
  }

  return (
    <StandardPageLayout
      header={
        <PageHeader
          title="Weekly Report"
          subtitle={`Laporan mingguan QA Member & Ringkasan per POD · Cut-off ${getNextFridayLabel(weekStart)}`}
          breadcrumb={
            <Breadcrumbs
              items={[
                { label: "Workspace", href: "/projects" },
                { label: "Weekly Report" },
              ]}
            />
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={getWeeklyExportUrl("xlsx", weekStart, activeTab)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--foreground)] transition-[background-color,border-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)] active:scale-[0.98]"
              >
                <IconFileSpreadsheet size={15} stroke={1.75} />
                Export Excel
              </a>
              <a
                href={getWeeklyExportUrl("pdf", weekStart, activeTab)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--foreground)] transition-[background-color,border-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)] active:scale-[0.98]"
              >
                <IconFileText size={15} stroke={1.75} />
                Export PDF
              </a>
              {activeTab === "entries" && (
                <Button variant="primary" onClick={openCreateEntryModal}>
                  <IconPlus size={15} stroke={2} />
                  Tambah Progress
                </Button>
              )}
            </div>
          }
        />
      }
    >
      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div data-slot="card" className="shadow-card rounded-[8px] bg-[var(--card)] px-3.5 py-2.5 tabular-nums">
          <div className="text-[11px] font-medium text-[var(--muted)]">Minggu (Tgl Mulai)</div>
          <div className="mt-1 text-lg font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
            {formatWeekLabel(weekStart)}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--muted)]">
            {activeSubmitters.length > 0 ? `${activeSubmitters.length} QA melapor` : "Belum ada laporan"}
          </div>
        </div>
        <div data-slot="card" className="shadow-card rounded-[8px] bg-[var(--card)] px-3.5 py-2.5 tabular-nums">
          <div className="text-[11px] font-medium text-[var(--muted)]">Total Test Case Dijalankan</div>
          <div className="mt-1 text-lg font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
            <AnimatedNumber value={totals.tc} />
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--muted)]">{entries.length} item task tercatat</div>
        </div>
        <div data-slot="card" className="shadow-card rounded-[8px] bg-[var(--card)] px-3.5 py-2.5 tabular-nums">
          <div className="text-[11px] font-medium text-[var(--muted)]">Defect (Crit / Maj / Min)</div>
          <div className="mt-1 text-lg font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
            <span className={totals.crit > 0 ? "text-rose-600 dark:text-rose-400" : ""}><AnimatedNumber value={totals.crit} /></span>
            {" / "}
            <span className={totals.maj > 0 ? "text-amber-600 dark:text-amber-400" : ""}><AnimatedNumber value={totals.maj} /></span>
            {" / "}
            <span><AnimatedNumber value={totals.min} /></span>
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--muted)]">Akumulasi minggu terpilih</div>
        </div>
        <div data-slot="card" className="shadow-card rounded-[8px] bg-[var(--card)] px-3.5 py-2.5 tabular-nums">
          <div className="text-[11px] font-medium text-[var(--muted)]">Butuh Eskalasi</div>
          <div className="mt-1 text-lg font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
            <span className={totals.escalations > 0 ? "text-rose-600 dark:text-rose-400" : ""}>
              <AnimatedNumber value={totals.escalations} />
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--muted)]">
            {activeSubmitters.length > 0 ? activeSubmitters.join(", ") : "—"}
          </div>
        </div>
      </div>

      {/* Filter & Tabs Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex h-9 items-center rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-secondary)] p-0.5">
          <button
            type="button"
            onClick={() => setActiveTab("entries")}
            className={`h-full rounded-[6px] px-3 text-xs font-medium transition-[background-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.97] ${
              activeTab === "entries"
                ? "bg-[var(--surface)] text-[var(--foreground)] shadow-xs"
                : "text-[var(--muted)] hover:text-[var(--foreground)]"
            }`}
          >
            Laporan Mingguan QA
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("pod")}
            className={`h-full rounded-[6px] px-3 text-xs font-medium transition-[background-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.97] ${
              activeTab === "pod"
                ? "bg-[var(--surface)] text-[var(--foreground)] shadow-xs"
                : "text-[var(--muted)] hover:text-[var(--foreground)]"
            }`}
          >
            Ringkasan per POD (4 POD)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("dept_head")}
            className={`h-full rounded-[6px] px-3 text-xs font-medium transition-[background-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.97] ${
              activeTab === "dept_head"
                ? "bg-[var(--surface)] text-[var(--foreground)] shadow-xs"
                : "text-[var(--muted)] hover:text-[var(--foreground)]"
            }`}
          >
            Laporan ke Dept Head
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] px-3 text-xs">
            <span className="font-medium text-[var(--muted)] whitespace-nowrap">Minggu:</span>
            <input
              type="date"
              value={weekStart}
              onChange={(e) => setWeekStart(e.target.value)}
              className="bg-transparent text-xs font-medium text-[var(--foreground)] outline-none tabular-nums"
            />
          </label>
          {activeTab === "entries" && (
            <label className="flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] px-3 text-xs">
              <span className="font-medium text-[var(--muted)] whitespace-nowrap">POD:</span>
              <select
                value={podFilter}
                onChange={(e) => setPodFilter(e.target.value)}
                className="bg-transparent pr-1 text-xs font-medium text-[var(--foreground)] outline-none"
              >
                <option value="all">Semua POD</option>
                {WEEKLY_PODS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <WeeklyReportTableSkeleton />
      ) : (
        <div key={activeTab} className="animate-enter">
        {activeTab === "entries" ? (
        /* ── Tab 1: Laporan Mingguan QA Member ── */
        <div data-slot="card" className="shadow-card overflow-x-auto rounded-[8px] bg-[var(--card)]">
          <table className="w-full min-w-[1100px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-soft)]">
                <th className="px-3 py-2.5">Nama QA</th>
                <th className="px-3 py-2.5">Pod</th>
                <th className="px-3 py-2.5">Proyek</th>
                <th className="px-3 py-2.5">Ringkasan Task Testing</th>
                <th className="px-3 py-2.5 text-right">TC</th>
                <th className="px-3 py-2.5 text-right">Crit</th>
                <th className="px-3 py-2.5 text-right">Maj</th>
                <th className="px-3 py-2.5 text-right">Min</th>
                <th className="px-3 py-2.5 text-right">Prog</th>
                <th className="px-3 py-2.5">Eskalasi</th>
                <th className="px-3 py-2.5">Blocker / Catatan</th>
                <th className="px-3 py-2.5">Plan Seminggu Kedepan</th>
                <th className="px-3 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {entries.length === 0 ? (
                <tr>
                  <td colSpan={13} className="px-4 py-10 text-center text-xs text-[var(--muted)]">
                    Belum ada laporan QA untuk minggu {formatWeekLabel(weekStart)}. Klik{" "}
                    <strong>Tambah Progress</strong> untuk mengisi laporan Anda.
                  </td>
                </tr>
              ) : (
                entries.map((entry) => {
                  const canManage = entry.userId === currentUser?.userId || isLeadOrAdmin;
                  return (
                    <tr
                      key={entry.id}
                      tabIndex={canManage ? 0 : undefined}
                      onClick={() => {
                        if (canManage) openEditEntryModal(entry);
                      }}
                      onKeyDown={(e) => {
                        if (
                          canManage &&
                          e.target === e.currentTarget &&
                          (e.key === "Enter" || e.key === " ")
                        ) {
                          e.preventDefault();
                          openEditEntryModal(entry);
                        }
                      }}
                      className={`align-top transition-colors hover:bg-[var(--surface-secondary)]/40 ${
                        canManage ? "cursor-pointer" : ""
                      }`}
                    >
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-medium text-[var(--foreground)]">{entry.qaName}</div>
                        <div className="mt-0.5 text-[10.5px] text-[var(--muted)] tabular-nums">
                          {formatWeekLabel(entry.reportDate)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--foreground)]">
                          {entry.pod}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-medium text-[var(--foreground)] min-w-[170px]">
                        {entry.projectName}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--muted)] min-w-[190px] whitespace-pre-wrap">
                        {entry.taskSummary || "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-[var(--foreground)]">
                        {entry.testCasesExecuted}
                      </td>
                      <td className={`px-3 py-2.5 text-right tabular-nums ${entry.defectCritical > 0 ? "font-semibold text-rose-600 dark:text-rose-400" : "text-[var(--muted)]"}`}>
                        {entry.defectCritical}
                      </td>
                      <td className={`px-3 py-2.5 text-right tabular-nums ${entry.defectMajor > 0 ? "font-semibold text-amber-600 dark:text-amber-400" : "text-[var(--muted)]"}`}>
                        {entry.defectMajor}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-[var(--muted)]">
                        {entry.defectMinor}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-medium text-[var(--foreground)]">
                        {entry.progressPercent}%
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {entry.needsEscalation ? (
                          <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                            Ya
                          </span>
                        ) : (
                          <span className="text-[var(--muted)]">Tidak</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--muted)] min-w-[160px] whitespace-pre-wrap">
                        {[entry.blockerRisk, entry.notes].filter(Boolean).join("\n") || "—"}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--foreground)] min-w-[170px] whitespace-pre-wrap">
                        {entry.nextWeekPlan || "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        {canManage ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openEditEntryModal(entry);
                              }}
                              className="rounded p-1 text-[var(--muted)] hover:bg-[var(--surface-secondary)] hover:text-[var(--foreground)]"
                              title="Edit"
                            >
                              <IconEdit size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeletingEntry(entry);
                              }}
                              className="rounded p-1 text-[var(--muted)] hover:bg-rose-500/10 hover:text-rose-600"
                              title="Hapus"
                            >
                              <IconTrash size={14} />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[var(--muted)]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : activeTab === "pod" ? (
        /* ── Tab 2: Ringkasan Mingguan per POD ── */
        <div data-slot="card" className="shadow-card overflow-x-auto rounded-[8px] bg-[var(--card)]">
          <table className="w-full min-w-[1050px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-soft)]">
                <th className="px-3 py-2.5">Pod</th>
                <th className="px-3 py-2.5">PIC</th>
                <th className="px-3 py-2.5">Anggota Aktif</th>
                <th className="px-3 py-2.5 text-right">Total TC</th>
                <th className="px-3 py-2.5 text-right">Crit</th>
                <th className="px-3 py-2.5 text-right">Maj</th>
                <th className="px-3 py-2.5 text-right">Min</th>
                <th className="px-3 py-2.5">Status (RAG)</th>
                <th className="px-3 py-2.5">Risiko Utama / Highlight</th>
                <th className="px-3 py-2.5">Keputusan QA Lead?</th>
                <th className="px-3 py-2.5">Plan Seminggu Kedepan</th>
                <th className="px-3 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {podSummaries.map((s) => (
                <tr key={s.pod} className="align-top transition-colors hover:bg-[var(--surface-secondary)]/40">
                  <td className="px-3 py-3 font-semibold text-[var(--foreground)] whitespace-nowrap">
                    <div>{s.pod}</div>
                    <div className="mt-0.5 text-[10px] font-normal text-[var(--muted)]">
                      {s.liveEntryCount} laporan QA · {s.isSynced ? "Tersimpan" : "Draft live"}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-[var(--foreground)] whitespace-nowrap">
                    {s.picName || "—"}
                  </td>
                  <td className="px-3 py-3 text-[var(--muted)] whitespace-pre-wrap min-w-[120px]">
                    {s.activeMembers || "—"}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums font-medium text-[var(--foreground)]">
                    {s.totalTestCases}
                  </td>
                  <td className={`px-3 py-3 text-right tabular-nums ${s.defectCritical > 0 ? "font-semibold text-rose-600 dark:text-rose-400" : "text-[var(--muted)]"}`}>
                    {s.defectCritical}
                  </td>
                  <td className={`px-3 py-3 text-right tabular-nums ${s.defectMajor > 0 ? "font-semibold text-amber-600 dark:text-amber-400" : "text-[var(--muted)]"}`}>
                    {s.defectMajor}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-[var(--muted)]">
                    {s.defectMinor}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    <RagBadge status={s.ragStatus} />
                  </td>
                  <td className="px-3 py-3 text-[var(--muted)] whitespace-pre-wrap min-w-[150px]">
                    {s.mainRiskHighlight || "—"}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    {s.needsLeadDecision ? (
                      <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                        Ya
                      </span>
                    ) : (
                      <span className="text-[var(--muted)]">Tidak</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-[var(--foreground)] whitespace-pre-wrap min-w-[240px]">
                    {s.nextWeekPlan || "—"}
                  </td>
                  <td className="px-3 py-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={syncingPod === s.pod}
                        onClick={() => void handleSyncPod(s.pod)}
                        title="Tarik & hitung ulang otomatis dari Laporan Mingguan QA di POD ini"
                      >
                        {syncingPod === s.pod ? (
                          <IconLoader2 size={13} className="animate-spin" />
                        ) : (
                          <IconRefresh size={13} />
                        )}
                        Sync
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => openEditPodModal(s)}
                      >
                        <IconEdit size={13} />
                        Edit
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        /* ── Tab 3: Laporan Lead QA ke Dept Head ── */
        <div className="space-y-6">
          <div data-slot="card" className="shadow-card overflow-x-auto rounded-[8px] bg-[var(--card)]">
            <table className="w-full min-w-[1000px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-soft)]">
                  <th className="px-3 py-2.5">Pod</th>
                  <th className="px-3 py-2.5">Status (RAG)</th>
                  <th className="px-3 py-2.5">Highlight / Isu Utama</th>
                  <th className="px-3 py-2.5">Isu Resource</th>
                  <th className="px-3 py-2.5">Keputusan Dibutuhkan Dept Head</th>
                  <th className="px-3 py-2.5">Tindak Lanjut</th>
                  <th className="px-3 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {deptHeadPodItems.map((item) => (
                  <tr key={item.pod} className="align-top transition-colors hover:bg-[var(--surface-secondary)]/40">
                    <td className="px-3 py-3 font-semibold text-[var(--foreground)] whitespace-nowrap">
                      <div>{item.pod}</div>
                      <div className="mt-0.5 text-[10px] font-normal text-[var(--muted)]">
                        {item.isSaved ? "Tersimpan" : "Draft"}
                      </div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <RagBadge status={item.ragStatus} />
                    </td>
                    <td className="px-3 py-3 text-[var(--foreground)] whitespace-pre-wrap min-w-[240px]">
                      {item.highlightMainIssue || "—"}
                    </td>
                    <td className="px-3 py-3 text-[var(--muted)] whitespace-pre-wrap min-w-[110px]">
                      {item.resourceIssue || "-"}
                    </td>
                    <td className="px-3 py-3 text-[var(--muted)] whitespace-pre-wrap min-w-[200px]">
                      {item.deptHeadDecision || "—"}
                    </td>
                    <td className="px-3 py-3 text-[var(--foreground)] whitespace-pre-wrap min-w-[220px]">
                      {item.followUp || "—"}
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={syncingDhPod === item.pod}
                          onClick={() => void handleSyncDhPod(item.pod)}
                          title="Tarik highlight & rencana dari Ringkasan POD"
                        >
                          {syncingDhPod === item.pod ? (
                            <IconLoader2 size={13} className="animate-spin" />
                          ) : (
                            <IconRefresh size={13} />
                          )}
                          Sync
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => openEditDhModal(item)}
                        >
                          <IconEdit size={13} />
                          Edit
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form
            onSubmit={handleSaveStrategic}
            data-slot="card"
            className="shadow-card rounded-[8px] bg-[var(--card)] p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
              <div>
                <h3 className="text-sm font-semibold text-[var(--foreground)]">
                  Ringkasan Strategis Minggu Ini
                </h3>
                <p className="text-xs text-[var(--muted)]">
                  Rangkuman eksekutif lintas POD untuk Dept Head pada minggu {formatWeekLabel(weekStart)}.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={syncingStrategic}
                  onClick={() => void handleSyncStrategic()}
                >
                  {syncingStrategic ? (
                    <IconLoader2 size={13} className="animate-spin" />
                  ) : (
                    <IconSparkles size={13} />
                  )}
                  Draft dari POD
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={savingStrategic}>
                  {savingStrategic ? "Menyimpan…" : stratSavedNotice ? "Tersimpan!" : "Simpan Ringkasan Strategis"}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field>
                <FieldLabel>Top Risiko Lintas POD</FieldLabel>
                <Textarea
                  rows={3}
                  value={stratTopRisks}
                  onChange={(e) => setStratTopRisks(e.target.value)}
                  placeholder="Contoh: Brinesia: defect RAS tercatat 6 Critical/5 Major..."
                />
              </Field>
              <Field>
                <FieldLabel>Kebutuhan Resource / Hiring</FieldLabel>
                <Textarea
                  rows={3}
                  value={stratHiring}
                  onChange={(e) => setStratHiring(e.target.value)}
                  placeholder="Contoh: Dibutuhkan resource tambahan untuk memenuhi kuota QA."
                />
              </Field>
              <Field>
                <FieldLabel>Keputusan Go/No-Go Tertunda</FieldLabel>
                <Textarea
                  rows={3}
                  value={stratGoNoGo}
                  onChange={(e) => setStratGoNoGo(e.target.value)}
                  placeholder="Contoh: Tidak ada permintaan Go/No-Go eksplisit dari PIC..."
                />
              </Field>
              <Field>
                <FieldLabel>Lainnya</FieldLabel>
                <Textarea
                  rows={3}
                  value={stratOther}
                  onChange={(e) => setStratOther(e.target.value)}
                  placeholder="Catatan tambahan untuk Dept Head (opsional)"
                />
              </Field>
            </div>
          </form>
        </div>
      )}
        </div>
      )}

      {/* ── Modal: Add / Edit QA Member Entry ── */}
      <Modal
        open={entryModalOpen}
        onClose={() => !savingEntry && setEntryModalOpen(false)}
        title={editingEntry ? "Edit Laporan Mingguan QA" : "Tambah Progress Mingguan QA"}
        className="max-w-3xl"
      >
        <form onSubmit={handleSaveEntry} className="space-y-5">
          {entryError && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200">
              {entryError}
            </div>
          )}

          {/* Section 1: Identitas & Proyek */}
          <div className="space-y-3.5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel>Tanggal Laporan</FieldLabel>
                  <span className="text-[11px] text-[var(--muted)] tabular-nums">
                    {formatWeekLabel(weekStart)} – {formatWeekLabel(weekEnd)}
                  </span>
                </div>
                <Input
                  type="date"
                  required
                  min={editingEntry ? undefined : weekStart}
                  max={editingEntry ? undefined : weekEnd}
                  value={fReportDate}
                  onChange={(e) => setFReportDate(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel>Nama QA</FieldLabel>
                <Input value={fQaName} onChange={(e) => setFQaName(e.target.value)} placeholder="Nama QA" />
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel>Pod</FieldLabel>
                <Select value={fPod} onChange={(e) => setFPod(e.target.value)}>
                  {WEEKLY_PODS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field>
                <FieldLabel>Progress vs Timeline (%)</FieldLabel>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={fProgress}
                  onChange={(e) => setFProgress(e.target.value)}
                  className="tabular-nums"
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel>Tautkan Proyek Testpilot (Opsional)</FieldLabel>
                <Select
                  value={fProjectId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setFProjectId(id);
                    const matched = projects.find((p) => p.id === id);
                    if (matched) {
                      setFProjectName(matched.name);
                      try {
                        const raw = (matched as unknown as Record<string, unknown>).settings;
                        const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
                        const defPod = parsed?.qaGovernance?.defaultPod;
                        if (typeof defPod === "string" && WEEKLY_PODS.includes(defPod as (typeof WEEKLY_PODS)[number])) {
                          setFPod(defPod);
                        }
                      } catch {
                        // ignore malformed settings
                      }
                    }
                  }}
                >
                  <option value="">-- Input manual / tidak tertaut --</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field>
                <FieldLabel>Nama Proyek *</FieldLabel>
                <Input
                  required
                  value={fProjectName}
                  onChange={(e) => setFProjectName(e.target.value)}
                  placeholder="Contoh: Pengembangan Subrogasi - KPRS"
                />
              </Field>
            </div>
          </div>

          {/* Section 2: Task & Metrik */}
          <div className="space-y-3.5 border-t border-[var(--border)] pt-4">
            <Field>
              <FieldLabel>Ringkasan Task Testing</FieldLabel>
              <Textarea
                rows={2}
                value={fTaskSummary}
                onChange={(e) => setFTaskSummary(e.target.value)}
                placeholder="Contoh: Komite deployment project Risk Alert / Deployment test"
              />
            </Field>

            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--foreground)]">
                  Metrik Eksekusi &amp; Defect
                </span>
                {fProjectId && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={autoFilling}
                    onClick={() => void handleAutoFillMetrics()}
                  >
                    {autoFilling ? (
                      <IconLoader2 size={13} className="animate-spin" />
                    ) : (
                      <IconSparkles size={13} />
                    )}
                    Auto-fill dari Testpilot
                  </Button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Field>
                  <FieldLabel>Test Case Dijalankan</FieldLabel>
                  <Input type="number" min={0} value={fTcExecuted} onChange={(e) => setFTcExecuted(e.target.value)} className="tabular-nums" />
                </Field>
                <Field>
                  <FieldLabel>Defect Critical</FieldLabel>
                  <Input type="number" min={0} value={fDefCrit} onChange={(e) => setFDefCrit(e.target.value)} className="tabular-nums" />
                </Field>
                <Field>
                  <FieldLabel>Defect Major</FieldLabel>
                  <Input type="number" min={0} value={fDefMaj} onChange={(e) => setFDefMaj(e.target.value)} className="tabular-nums" />
                </Field>
                <Field>
                  <FieldLabel>Defect Minor</FieldLabel>
                  <Input type="number" min={0} value={fDefMin} onChange={(e) => setFDefMin(e.target.value)} className="tabular-nums" />
                </Field>
              </div>
            </div>
          </div>

          {/* Section 3: Blocker, Catatan & Rencana */}
          <div className="space-y-3.5 border-t border-[var(--border)] pt-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel>Blocker / Risiko</FieldLabel>
                <Textarea rows={2} value={fBlocker} onChange={(e) => setFBlocker(e.target.value)} placeholder="Kosongkan jika tidak ada" />
              </Field>
              <Field>
                <FieldLabel>Catatan Tambahan</FieldLabel>
                <Textarea rows={2} value={fNotes} onChange={(e) => setFNotes(e.target.value)} placeholder="Opsional" />
              </Field>
            </div>

            <Field>
              <FieldLabel>Plan Seminggu Kedepan</FieldLabel>
              <Textarea
                rows={2}
                value={fNextPlan}
                onChange={(e) => setFNextPlan(e.target.value)}
                placeholder="Contoh: Deployment test (kalau jadi deploy)"
              />
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--foreground)]">
              <input
                type="checkbox"
                checked={fEscalation}
                onChange={(e) => setFEscalation(e.target.checked)}
                className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--cta-primary)]"
              />
              Butuh Eskalasi ke Lead QA?
            </label>

            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" onClick={() => setEntryModalOpen(false)} disabled={savingEntry}>
                Batal
              </Button>
              <Button type="submit" variant="primary" disabled={savingEntry}>
                {savingEntry ? "Menyimpan…" : editingEntry ? "Simpan Perubahan" : "Simpan Progress"}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* ── Modal: Edit POD Summary ── */}
      <Modal
        open={podModalOpen && Boolean(editingPod)}
        onClose={() => !savingPod && setPodModalOpen(false)}
        title={`Edit Ringkasan POD — ${editingPod?.pod || ""}`}
        className="max-w-3xl"
      >
        <form onSubmit={handleSavePodSummary} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>PIC POD</FieldLabel>
              <Input value={pPicName} onChange={(e) => setPPicName(e.target.value)} placeholder="Contoh: Fikri / Noval" />
            </Field>
            <Field>
              <FieldLabel>Status (RAG)</FieldLabel>
              <Select value={pRag} onChange={(e) => setPRag(e.target.value as WeeklyRagStatus)}>
                {WEEKLY_RAG_STATUSES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field>
            <FieldLabel>Anggota Aktif</FieldLabel>
            <Textarea rows={3} value={pActiveMembers} onChange={(e) => setPActiveMembers(e.target.value)} />
          </Field>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field>
              <FieldLabel>Total Test Case</FieldLabel>
              <Input type="number" min={0} value={pTotalTc} onChange={(e) => setPTotalTc(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel>Defect Critical</FieldLabel>
              <Input type="number" min={0} value={pDefCrit} onChange={(e) => setPDefCrit(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel>Defect Major</FieldLabel>
              <Input type="number" min={0} value={pDefMaj} onChange={(e) => setPDefMaj(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel>Defect Minor</FieldLabel>
              <Input type="number" min={0} value={pDefMin} onChange={(e) => setPDefMin(e.target.value)} />
            </Field>
          </div>

          <Field>
            <FieldLabel>Risiko Utama / Highlight</FieldLabel>
            <Textarea rows={2} value={pHighlight} onChange={(e) => setPHighlight(e.target.value)} />
          </Field>

          <Field>
            <FieldLabel>Plan Seminggu Kedepan</FieldLabel>
            <Textarea rows={5} value={pNextPlan} onChange={(e) => setPNextPlan(e.target.value)} />
          </Field>

          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--foreground)]">
            <input
              type="checkbox"
              checked={pLeadDecision}
              onChange={(e) => setPLeadDecision(e.target.checked)}
              className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--cta-primary)]"
            />
            Butuh Keputusan QA Lead?
          </label>

          <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-3">
            <Button type="button" variant="secondary" onClick={() => setPodModalOpen(false)} disabled={savingPod}>
              Batal
            </Button>
            <Button type="submit" variant="primary" disabled={savingPod}>
              {savingPod ? "Menyimpan…" : "Simpan Ringkasan POD"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* ── Modal: Edit Dept Head POD Item ── */}
      <Modal
        open={dhModalOpen && Boolean(editingDhPod)}
        onClose={() => !savingDhPod && setDhModalOpen(false)}
        title={`Edit Laporan Dept Head — ${editingDhPod?.pod || ""}`}
        className="max-w-3xl"
      >
        <form onSubmit={handleSaveDhPod} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>Status (RAG)</FieldLabel>
              <Select value={dhRag} onChange={(e) => setDhRag(e.target.value as WeeklyRagStatus)}>
                {WEEKLY_RAG_STATUSES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </Field>
            <Field>
              <FieldLabel>Isu Resource (jika ada)</FieldLabel>
              <Input
                value={dhResourceIssue}
                onChange={(e) => setDhResourceIssue(e.target.value)}
                placeholder="-"
              />
            </Field>
          </div>

          <Field>
            <FieldLabel>Highlight / Isu Utama</FieldLabel>
            <Textarea
              rows={3}
              value={dhHighlight}
              onChange={(e) => setDhHighlight(e.target.value)}
              placeholder="Ringkasan isu utama, status defect, dan kesiapan UAT/Komdep"
            />
          </Field>

          <Field>
            <FieldLabel>Keputusan yang Dibutuhkan Dept Head</FieldLabel>
            <Textarea
              rows={2}
              value={dhDecision}
              onChange={(e) => setDhDecision(e.target.value)}
              placeholder="Contoh: Monitoring kesiapan UAT/Komdep dan status defect"
            />
          </Field>

          <Field>
            <FieldLabel>Tindak Lanjut</FieldLabel>
            <Textarea
              rows={3}
              value={dhFollowUp}
              onChange={(e) => setDhFollowUp(e.target.value)}
              placeholder="Langkah tindak lanjut minggu depan"
            />
          </Field>

          <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-3">
            <Button type="button" variant="secondary" onClick={() => setDhModalOpen(false)} disabled={savingDhPod}>
              Batal
            </Button>
            <Button type="submit" variant="primary" disabled={savingDhPod}>
              {savingDhPod ? "Menyimpan…" : "Simpan Laporan Dept Head"}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={deletingEntry !== null}
        title="Hapus laporan QA?"
        message={`Laporan untuk "${deletingEntry?.projectName ?? ""}" akan dihapus dari minggu ${formatWeekLabel(weekStart)}.`}
        confirmLabel="Hapus"
        loading={deleting}
        loadingLabel="Menghapus…"
        onConfirm={() => void handleDeleteEntryConfirm()}
        onCancel={() => !deleting && setDeletingEntry(null)}
      />
    </StandardPageLayout>
  );
}
