"use client";

import { useEffect, useMemo, useState } from "react";
import {
  IconCheck,
  IconDeviceFloppy,
  IconLoader2,
  IconPrinter,
  IconRefresh,
  IconShieldCheck,
} from "@tabler/icons-react";
import { useParams } from "@/lib/routeParams";
import {
  downloadReleaseReadinessPdf,
  getDocumentSignatureWorkflow,
  getQaAssessment,
  getReleaseReadiness,
  listBugs,
  saveReleaseReadiness,
  type BugItem,
  type DocumentSignatureWorkflow,
} from "@/lib/api";
import { normalizeQaAssessment } from "@/components/assessment/QaAssessmentPdf";
import DocumentSignaturePanel, { type SignatureSlotConfig } from "@/components/signatures/DocumentSignaturePanel";
import {
  Button,
  Card,
  Field,
  FieldLabel,
  Input,
  Select,
  Textarea,
} from "@/components/ui";
import { ReleaseReadinessSkeleton } from "@/components/skeletons";
import { Breadcrumbs, PageHeader, StandardPageLayout } from "@/components/workflows";
import { useProjectData } from "@/components/project/ProjectDataProvider";
import {
  createDefaultReleaseReadiness,
  getSubtitleForReleaseType,
  normalizeReleaseReadiness,
  type ChecklistStatus,
  type DefectSummaryRow,
  type ReleaseDecisionType,
  type ReleaseReadinessData,
  type ReleaseType,
} from "@/components/release/ReleaseReadinessPdf";

const RELEASE_TYPES: ReleaseType[] = ["Project Baru/Enhancement", "TRD/CR", "Adhoc"];
const MAIN_STATUSES: Array<{ value: ChecklistStatus; label: string }> = [
  { value: "P", label: "P" },
  { value: "F", label: "F" },
  { value: "N/A", label: "N/A" },
];
const ADHOC_STATUSES: Array<"Pass" | "Fail" | "N/A"> = ["Pass", "Fail", "N/A"];
const DEFECT_SEVERITIES: DefectSummaryRow["severity"][] = ["Critical", "High", "Medium", "Low"];

function buildDefectSummaryFromBugs(bugs: BugItem[]): DefectSummaryRow[] {
  return DEFECT_SEVERITIES.map((severity) => {
    const matching = bugs.filter((b) => b.severity === severity);
    return {
      severity,
      total: String(matching.length),
      open: String(matching.filter((b) => b.status === "Open").length),
      inProgress: String(matching.filter((b) => b.status === "In Progress").length),
      reopened: String(matching.filter((b) => b.status === "Reopened").length),
      closed: String(matching.filter((b) => b.status === "Closed").length),
    };
  });
}

export default function ReleaseReadinessPage() {
  const params = useParams();
  const projectId = params.id as string;
  const { project, projectMembers } = useProjectData();
  const projectName = typeof project?.name === "string" ? project.name : "";

  const qaMembers = useMemo(() => {
    const filtered = projectMembers.filter((m) => m.role.toLowerCase().includes("qa"));
    return filtered.length > 0 ? filtered : projectMembers;
  }, [projectMembers]);

  const [data, setData] = useState<ReleaseReadinessData>(() => createDefaultReleaseReadiness(projectName));
  const [signatureWorkflow, setSignatureWorkflow] = useState<DocumentSignatureWorkflow | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncingBugs, setSyncingBugs] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getReleaseReadiness(projectId),
      listBugs(projectId).catch(() => null),
      getDocumentSignatureWorkflow(projectId, "release_readiness", "default").catch(() => null),
      getQaAssessment(projectId).catch(() => null),
    ])
      .then(([res, bugs, wf, qaAssRes]) => {
        if (!cancelled) {
          const normalized = normalizeReleaseReadiness(res.data, projectName);
          if (!res.updatedAt && Array.isArray(bugs)) {
            normalized.defectSummary = buildDefectSummaryFromBugs(bugs);
          }
          if (qaAssRes?.data) {
            const qaAss = normalizeQaAssessment(qaAssRes.data);
            if (!normalized.qaPic && qaAss.picQa) {
              normalized.qaPic = qaAss.picQa;
            }
            if (!normalized.signOff.pelaksanaName && qaAss.picQa) {
              normalized.signOff.pelaksanaName = qaAss.picQa;
            }
            if (!normalized.signOff.menyetujuiName && qaAss.qaLeadReviewer) {
              normalized.signOff.menyetujuiName = qaAss.qaLeadReviewer;
            }
          }
          setData(normalized);
          setSignatureWorkflow(wf);
          setSavedAt(res.updatedAt);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load release readiness.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, projectName]);

  const signatureSlots = useMemo<SignatureSlotConfig[]>(() => {
    return [
      { slotKey: "pelaksana", slotLabel: "Pelaksana Testing", roleLabel: data.signOff.pelaksanaRole },
      { slotKey: "menyetujui", slotLabel: "Menyetujui (QA Lead)", roleLabel: data.signOff.menyetujuiRole },
      { slotKey: "mengetahui", slotLabel: "Mengetahui (QA Dept Head)", roleLabel: data.signOff.mengetahuiRole },
    ];
  }, [data.signOff.pelaksanaRole, data.signOff.menyetujuiRole, data.signOff.mengetahuiRole]);

  const handleWorkflowChange = (wf: DocumentSignatureWorkflow) => {
    setSignatureWorkflow(wf);
    const pel = wf.steps.find((s) => s.slotKey === "pelaksana" && s.status === "signed")?.signedName;
    const men = wf.steps.find((s) => s.slotKey === "menyetujui" && s.status === "signed")?.signedName;
    const mgt = wf.steps.find((s) => s.slotKey === "mengetahui" && s.status === "signed")?.signedName;
    if (pel || men || mgt) {
      setData((prev) => ({
        ...prev,
        signOff: {
          ...prev.signOff,
          pelaksanaName: pel || prev.signOff.pelaksanaName,
          menyetujuiName: men || prev.signOff.menyetujuiName,
          mengetahuiName: mgt || prev.signOff.mengetahuiName,
        },
      }));
    }
  };

  const handleSyncBugs = async () => {
    setSyncingBugs(true);
    setError(null);
    try {
      const bugs = await listBugs(projectId);
      setData((prev) => ({
        ...prev,
        defectSummary: buildDefectSummaryFromBugs(bugs),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to sync defects from Bugs.");
    } finally {
      setSyncingBugs(false);
    }
  };

  const progressStats = useMemo(() => {
    if (data.releaseType === "Adhoc") {
      const total = data.adhocChecklist.length;
      const done = data.adhocChecklist.filter((r) => r.status === "Pass" || r.status === "N/A").length;
      const failed = data.adhocChecklist.filter((r) => r.status === "Fail").length;
      return {
        total,
        done,
        failed,
        pct: total > 0 ? Math.round((done / total) * 100) : 0,
        decisionLabel: data.adhocDecision === "GO" ? "GO" : data.adhocDecision === "NO_GO" ? "NO GO" : "Pending",
      };
    }
    const total = data.mainChecklist.length;
    const done = data.mainChecklist.filter((r) => r.status === "P" || r.status === "N/A").length;
    const failed = data.mainChecklist.filter((r) => r.status === "F").length;
    return {
      total,
      done,
      failed,
      pct: total > 0 ? Math.round((done / total) * 100) : 0,
      decisionLabel:
        data.releaseDecision === "GO"
          ? "GO – Ready"
          : data.releaseDecision === "CONDITIONAL_GO"
            ? "CONDITIONAL GO"
            : data.releaseDecision === "NO_GO"
              ? "NO GO"
              : "Pending",
    };
  }, [data]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await saveReleaseReadiness(projectId, data as unknown as Record<string, unknown>);
      setSavedAt(res.updatedAt);
      const wf = await getDocumentSignatureWorkflow(projectId, "release_readiness", "default").catch(() => null);
      if (wf) setSignatureWorkflow(wf);
      setSavedNotice("QA Readiness Release berhasil disimpan.");
      setTimeout(() => setSavedNotice(null), 3500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save release readiness.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <ReleaseReadinessSkeleton />;
  }

  return (
    <StandardPageLayout
      className="animate-enter"
      header={
        <PageHeader
          title="QA Readiness Release"
          subtitle="Form kelayakan rilis QA (Project Baru/Enhancement, TRD/CR, Adhoc) dan generator PDF resmi."
          breadcrumb={
            <Breadcrumbs
              items={[
                { label: "Projects", href: "/projects" },
                { label: projectName || "Project", href: `/projects/${projectId}/dashboard` },
                { label: "Release Readiness" },
              ]}
            />
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                disabled={exportingPdf}
                onClick={async () => {
                  setExportingPdf(true);
                  setError(null);
                  try {
                    await downloadReleaseReadinessPdf(projectId);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Failed to download Release Readiness PDF.");
                  } finally {
                    setExportingPdf(false);
                  }
                }}
              >
                {exportingPdf ? <IconLoader2 size={15} className="animate-spin" /> : <IconPrinter size={15} stroke={1.75} />}
                Download PDF
              </Button>
              <Button variant="primary" onClick={() => void handleSave()} disabled={saving}>
                {saving ? <IconLoader2 size={15} className="animate-spin" /> : <IconDeviceFloppy size={15} />}
                {saving ? "Saving…" : "Save"}
              </Button>
            </div>
          }
        />
      }
    >
      {/* Progress Monitoring Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--brand-soft)] text-[var(--accent-light)]">
            <IconShieldCheck size={20} stroke={1.8} />
          </div>
          <div>
            <div className="text-[13px] font-semibold text-[var(--foreground)]">
              Progress Checklist ({data.releaseType}): {progressStats.done} / {progressStats.total} ({progressStats.pct}%)
            </div>
            <div className="text-[11.5px] text-[var(--muted)]">
              {progressStats.failed > 0 ? `${progressStats.failed} item Fail · ` : ""}
              Decision: <strong className="text-[var(--foreground)]">{progressStats.decisionLabel}</strong>
              {savedAt ? ` · Last saved ${new Date(savedAt).toLocaleString()}` : ""}
            </div>
          </div>
        </div>
        <div className="w-full max-w-[220px]">
          <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-tertiary)]">
            <div
              className="h-full origin-left rounded-full bg-[var(--success)] transition-[width] duration-[var(--motion-base)] ease-[var(--ease-out)]"
              style={{ width: `${progressStats.pct}%` }}
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </div>
      )}

      {savedNotice && (
        <div className="animate-enter flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
          <IconCheck size={16} />
          {savedNotice}
        </div>
      )}

      {/* 1. General Information */}
      <Card className="p-5">
        <h2 className="mb-4 text-[15px] font-semibold text-[var(--foreground)]">General Information</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field>
            <FieldLabel className="text-[13px]">Document Subtitle</FieldLabel>
            <Input
              value={data.subtitle}
              onChange={(e) => setData({ ...data, subtitle: e.target.value })}
              placeholder="e.g. TRD / Project Baru / Adhoc"
            />
          </Field>
          <Field>
            <FieldLabel className="text-[13px]">Application / Project</FieldLabel>
            <Input
              value={data.applicationProject}
              onChange={(e) => setData({ ...data, applicationProject: e.target.value })}
              placeholder="e.g. TRD - Pembuatan Mekanisme..."
            />
          </Field>
          <Field>
            <FieldLabel className="text-[13px]">Release / Version</FieldLabel>
            <Input
              value={data.releaseVersion}
              onChange={(e) => setData({ ...data, releaseVersion: e.target.value })}
              placeholder="e.g. v.1"
            />
          </Field>

          <Field className="sm:col-span-2 lg:col-span-3">
            <FieldLabel className="text-[13px]">Jalur / Release Type</FieldLabel>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {RELEASE_TYPES.map((rt) => (
                <label
                  key={rt}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-[13px] transition-[border-color,background-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.98] ${
                    data.releaseType === rt
                      ? "border-[var(--brand-primary)] bg-[var(--brand-soft)] font-medium text-[var(--foreground)]"
                      : "border-[var(--border)] bg-[var(--background)] text-[var(--muted)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <input
                    type="radio"
                    name="releaseType"
                    checked={data.releaseType === rt}
                    onChange={() =>
                      setData({
                        ...data,
                        releaseType: rt,
                        subtitle: getSubtitleForReleaseType(rt),
                      })
                    }
                    className="accent-[var(--brand-primary)]"
                  />
                  {rt}
                </label>
              ))}
            </div>
          </Field>

          <Field>
            <FieldLabel className="text-[13px]">Link Project Document (Label)</FieldLabel>
            <Input
              value={data.linkProjectDocLabel}
              onChange={(e) => setData({ ...data, linkProjectDocLabel: e.target.value })}
              placeholder="e.g. Dokumen TRD - ..."
            />
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel className="text-[13px]">Link Project Document (URL)</FieldLabel>
            <Input
              type="url"
              value={data.linkProjectDocUrl}
              onChange={(e) => setData({ ...data, linkProjectDocUrl: e.target.value })}
              placeholder="https://..."
            />
          </Field>

          <Field>
            <FieldLabel className="text-[13px]">Business Owner / PO</FieldLabel>
            <Input
              value={data.businessOwnerPo}
              onChange={(e) => setData({ ...data, businessOwnerPo: e.target.value })}
              placeholder="e.g. TSI - Operasional"
            />
          </Field>
          <Field>
            <FieldLabel className="text-[13px]">BA / PM</FieldLabel>
            <Input
              value={data.baPm}
              onChange={(e) => setData({ ...data, baPm: e.target.value })}
              placeholder="Nama BA / PM"
            />
          </Field>
          <Field>
            <FieldLabel className="text-[13px]">QA PIC</FieldLabel>
            <Select
              value={data.qaPic}
              onChange={(e) => setData({ ...data, qaPic: e.target.value })}
            >
              <option value="">-- Pilih QA PIC --</option>
              {qaMembers.map((m) => {
                const label = m.name || m.email;
                return (
                  <option key={m.userId} value={label}>
                    {label}
                  </option>
                );
              })}
              {data.qaPic && !qaMembers.some((m) => (m.name || m.email) === data.qaPic) && (
                <option value={data.qaPic}>{data.qaPic}</option>
              )}
            </Select>
          </Field>
          <Field>
            <FieldLabel className="text-[13px]">Development PIC</FieldLabel>
            <Input
              value={data.developmentPic}
              onChange={(e) => setData({ ...data, developmentPic: e.target.value })}
              placeholder="Nama Development PIC"
            />
          </Field>
          <Field>
            <FieldLabel className="text-[13px]">Planned Release Date</FieldLabel>
            <Input
              value={data.plannedReleaseDate}
              onChange={(e) => setData({ ...data, plannedReleaseDate: e.target.value })}
              placeholder="e.g. 04 Desember 2026"
            />
          </Field>
          <Field>
            <FieldLabel className="text-[13px]">Environment</FieldLabel>
            <Input
              value={data.environment}
              onChange={(e) => setData({ ...data, environment: e.target.value })}
              placeholder="e.g. Production"
            />
          </Field>
        </div>
      </Card>

      {/* 2. QA Readiness Checklist — Project Baru/Enhancement & TRD/CR */}
      <Card className="overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-3.5">
          <h2 className="text-[15px] font-semibold text-[var(--foreground)]">
            QA Readiness Checklist — Project Baru/Enhancement &amp; TRD/CR
          </h2>
          <p className="mt-0.5 text-xs text-[var(--muted)]">
            Isi kolom Status (P / F / N/A) &amp; Evidence sesuai jalur yang dipilih. Untuk jalur Adhoc, langsung ke bagian Khusus Adhoc di bawah.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-soft)]">
                <th className="w-10 px-3 py-2.5 text-center">No</th>
                <th className="w-[140px] px-3 py-2.5">Area</th>
                <th className="min-w-[240px] px-3 py-2.5">Checklist</th>
                <th className="w-[100px] px-3 py-2.5 text-center">Project Baru</th>
                <th className="w-[90px] px-3 py-2.5 text-center">TRD / CR</th>
                <th className="w-[155px] px-3 py-2.5">Status (Isi)</th>
                <th className="w-[110px] px-3 py-2.5">Evidence Label</th>
                <th className="w-[170px] px-3 py-2.5">Evidence URL</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {data.mainChecklist.map((row, idx) => (
                <tr key={row.no} className="transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/30">
                  <td className="px-3 py-2 text-center font-mono text-xs text-[var(--muted-soft)]">{row.no}</td>
                  <td className="px-3 py-2 font-medium text-[var(--foreground)]">{row.area}</td>
                  <td className="px-3 py-2 text-[var(--foreground)]">{row.checklist}</td>
                  <td className="px-3 py-2 text-center text-xs font-medium">
                    {row.projectBaruReq === "Wajib" ? (
                      <span className="text-[var(--foreground)] font-semibold">Wajib</span>
                    ) : (
                      <span className="text-[var(--muted)]">{row.projectBaruReq}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center text-xs font-medium">
                    {row.trdCrReq === "Wajib" ? (
                      <span className="text-[var(--foreground)] font-semibold">Wajib</span>
                    ) : (
                      <span className="text-[var(--muted)]">{row.trdCrReq}</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="inline-flex items-center gap-1">
                      {MAIN_STATUSES.map((opt) => {
                        const active = row.status === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() =>
                              setData((prev) => ({
                                ...prev,
                                mainChecklist: prev.mainChecklist.map((r, i) =>
                                  i === idx ? { ...r, status: active ? "" : opt.value } : r
                                ),
                              }))
                            }
                            className={`cursor-pointer rounded border px-2 py-0.5 text-[11.5px] font-semibold transition-[border-color,background-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.97] ${
                              active
                                ? opt.value === "P"
                                  ? "border-[var(--success-foreground,#15803D)] bg-[var(--success-soft,#DCFCE7)] text-[var(--success-foreground,#15803D)]"
                                  : opt.value === "F"
                                    ? "border-[var(--error-foreground,#B91C1C)] bg-[var(--error-soft,#FEE2E2)] text-[var(--error-foreground,#B91C1C)]"
                                    : "border-[var(--border-strong)] bg-[var(--surface-tertiary)] text-[var(--foreground)]"
                                : "border-[var(--border)] bg-[var(--background)] text-[var(--muted)] hover:border-[var(--brand-primary)]"
                            }`}
                          >
                            {active && <IconCheck size={10} className="mr-0.5 inline" />}
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </td>
                  <td className="px-3 py-1.5">
                    <Input
                      value={row.evidenceLabel}
                      onChange={(e) =>
                        setData((prev) => ({
                          ...prev,
                          mainChecklist: prev.mainChecklist.map((r, i) =>
                            i === idx ? { ...r, evidenceLabel: e.target.value } : r
                          ),
                        }))
                      }
                      placeholder={`Evidence ${row.area}`}
                      className="h-7 text-xs"
                    />
                  </td>
                  <td className="px-3 py-1.5">
                    <Input
                      value={row.evidenceUrl}
                      onChange={(e) =>
                        setData((prev) => ({
                          ...prev,
                          mainChecklist: prev.mainChecklist.map((r, i) =>
                            i === idx ? { ...r, evidenceUrl: e.target.value } : r
                          ),
                        }))
                      }
                      placeholder="https://... (opsional)"
                      className="h-7 text-xs"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* 3. Khusus Adhoc */}
      <Card className="overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-3.5">
          <h2 className="text-[15px] font-semibold text-[var(--foreground)]">Khusus Adhoc</h2>
          <p className="mt-0.5 text-xs text-[var(--muted)]">
            Gunakan section ini sebagai pengganti checklist utama jika Jalur = Adhoc Minor.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-soft)]">
                <th className="w-10 px-3 py-2.5 text-center">No</th>
                <th className="min-w-[260px] px-3 py-2.5">Checklist</th>
                <th className="w-[180px] px-3 py-2.5">Status</th>
                <th className="min-w-[200px] px-3 py-2.5">Evidence / Remarks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {data.adhocChecklist.map((row, idx) => (
                <tr key={row.no} className="transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/30">
                  <td className="px-3 py-2 text-center font-mono text-xs text-[var(--muted-soft)]">{row.no}</td>
                  <td className="px-3 py-2 text-[var(--foreground)]">{row.checklist}</td>
                  <td className="px-3 py-2">
                    <div className="inline-flex items-center gap-1">
                      {ADHOC_STATUSES.map((st) => {
                        const active = row.status === st;
                        return (
                          <button
                            key={st}
                            type="button"
                            onClick={() =>
                              setData((prev) => ({
                                ...prev,
                                adhocChecklist: prev.adhocChecklist.map((r, i) =>
                                  i === idx ? { ...r, status: active ? "" : st } : r
                                ),
                              }))
                            }
                            className={`cursor-pointer rounded border px-2 py-0.5 text-[11.5px] font-semibold transition-[border-color,background-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.97] ${
                              active
                                ? "border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--accent-light)]"
                                : "border-[var(--border)] bg-[var(--background)] text-[var(--muted)] hover:border-[var(--brand-primary)]"
                            }`}
                          >
                            {st}
                          </button>
                        );
                      })}
                    </div>
                  </td>
                  <td className="px-3 py-1.5">
                    <Input
                      value={row.evidenceRemarks}
                      onChange={(e) =>
                        setData((prev) => ({
                          ...prev,
                          adhocChecklist: prev.adhocChecklist.map((r, i) =>
                            i === idx ? { ...r, evidenceRemarks: e.target.value } : r
                          ),
                        }))
                      }
                      placeholder="Link / catatan"
                      className="h-7 text-xs"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-[var(--border)] px-5 py-3 text-[13px]">
          <span className="font-semibold text-[var(--foreground)]">Keputusan Rilis Adhoc:</span>
          {(["GO", "NO_GO"] as const).map((dec) => (
            <label key={dec} className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="radio"
                name="adhocDecision"
                checked={data.adhocDecision === dec}
                onChange={() => setData({ ...data, adhocDecision: dec })}
                className="accent-[var(--brand-primary)]"
              />
              {dec === "GO" ? "GO" : "NO GO (kembalikan ke Developer)"}
            </label>
          ))}
        </div>
      </Card>

      {/* 4. C. Defect Summary */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-5 py-3.5">
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--foreground)]">C. Defect Summary</h2>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Berlaku untuk jalur Project Baru/Enhancement dan TRD/CR (status konsisten dengan menu Bugs).
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void handleSyncBugs()} disabled={syncingBugs}>
            {syncingBugs ? <IconLoader2 size={14} className="animate-spin" /> : <IconRefresh size={14} />}
            {syncingBugs ? "Syncing…" : "Sync from Bugs"}
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-soft)]">
                <th className="px-4 py-2.5">Severity</th>
                <th className="px-4 py-2.5 text-center">Total</th>
                <th className="px-4 py-2.5 text-center">Open</th>
                <th className="px-4 py-2.5 text-center">In Progress</th>
                <th className="px-4 py-2.5 text-center">Reopened</th>
                <th className="px-4 py-2.5 text-center">Closed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {data.defectSummary.map((row, idx) => (
                <tr key={row.severity}>
                  <td className="px-4 py-2 font-semibold text-[var(--foreground)]">{row.severity}</td>
                  {(["total", "open", "inProgress", "reopened", "closed"] as const).map((field) => (
                    <td key={field} className="px-3 py-1.5">
                      <Input
                        value={row[field]}
                        onChange={(e) =>
                          setData((prev) => ({
                            ...prev,
                            defectSummary: prev.defectSummary.map((d, i) =>
                              i === idx ? { ...d, [field]: e.target.value } : d
                            ),
                          }))
                        }
                        className="h-7 text-center font-mono text-xs"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* 5. D. Release Decision & G. Note */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-3 text-[15px] font-semibold text-[var(--foreground)]">D. Release Decision</h2>
          <div className="space-y-2.5">
            {(
              [
                {
                  val: "GO" as ReleaseDecisionType,
                  title: "GO – Ready for Release",
                  desc: "Mandatory criteria terpenuhi dan tidak ada blocker.",
                },
                {
                  val: "CONDITIONAL_GO" as ReleaseDecisionType,
                  title: "CONDITIONAL GO – Risk Acceptance",
                  desc: "Outstanding issue dianalisis & mendapat risk acceptance.",
                },
                {
                  val: "NO_GO" as ReleaseDecisionType,
                  title: "NO GO – Not Ready for Release",
                  desc: "Defect, risiko, atau readiness criteria belum terpenuhi.",
                },
              ] as const
            ).map((opt) => (
              <label
                key={opt.val}
                className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-[border-color,background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.99] ${
                  data.releaseDecision === opt.val
                    ? "border-[var(--brand-primary)] bg-[var(--brand-soft)]/50"
                    : "border-[var(--border)] bg-[var(--background)] hover:border-[var(--border-strong)]"
                }`}
              >
                <input
                  type="radio"
                  name="releaseDecision"
                  checked={data.releaseDecision === opt.val}
                  onChange={() => setData({ ...data, releaseDecision: opt.val })}
                  className="mt-1 accent-[var(--brand-primary)]"
                />
                <div>
                  <div className="text-[13px] font-semibold text-[var(--foreground)]">{opt.title}</div>
                  <div className="text-xs text-[var(--muted)]">{opt.desc}</div>
                </div>
              </label>
            ))}
          </div>
          {data.releaseDecision === "CONDITIONAL_GO" && (
            <div className="animate-enter mt-3">
              <FieldLabel className="mb-1 text-xs">Risk Acceptance Note</FieldLabel>
              <Input
                value={data.conditionalRiskNote}
                onChange={(e) => setData({ ...data, conditionalRiskNote: e.target.value })}
                placeholder="Risk Owner, Risk Acceptance By, Reason, Target Resolution Date"
              />
            </div>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 text-[15px] font-semibold text-[var(--foreground)]">G. Note — Catatan Quality Assurance</h2>
          <Textarea
            rows={7}
            value={data.qaNote}
            onChange={(e) => setData({ ...data, qaNote: e.target.value })}
            placeholder="Catatan tambahan dari Quality Assurance..."
          />
        </Card>
      </div>

      {/* 6. H. Approval / Sign-Off & Auto-Sign Berjenjang */}
      <DocumentSignaturePanel
        projectId={projectId}
        docType="release_readiness"
        docId="default"
        docTitle={`QA Readiness Release - ${data.applicationProject || projectName || "Project"}`}
        slots={signatureSlots}
        workflow={signatureWorkflow}
        onWorkflowChange={handleWorkflowChange}
      />

      <Card className="p-5">
        <h2 className="mb-3 text-[15px] font-semibold text-[var(--foreground)]">H. Approval / Sign-Off</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="space-y-2 rounded-lg border border-[var(--border)] p-3.5">
            <div className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-soft)]">Pelaksana Testing</div>
            <Input
              value={data.signOff.pelaksanaName}
              onChange={(e) => setData({ ...data, signOff: { ...data.signOff, pelaksanaName: e.target.value } })}
              placeholder="Nama Pelaksana Testing"
            />
            <Input
              value={data.signOff.pelaksanaRole}
              onChange={(e) => setData({ ...data, signOff: { ...data.signOff, pelaksanaRole: e.target.value } })}
              placeholder="Role / Jabatan"
              className="text-xs"
            />
          </div>
          <div className="space-y-2 rounded-lg border border-[var(--border)] p-3.5">
            <div className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-soft)]">Menyetujui</div>
            <Input
              value={data.signOff.menyetujuiName}
              onChange={(e) => setData({ ...data, signOff: { ...data.signOff, menyetujuiName: e.target.value } })}
              placeholder="Nama QA Lead"
            />
            <Input
              value={data.signOff.menyetujuiRole}
              onChange={(e) => setData({ ...data, signOff: { ...data.signOff, menyetujuiRole: e.target.value } })}
              placeholder="Role / Jabatan"
              className="text-xs"
            />
          </div>
          <div className="space-y-2 rounded-lg border border-[var(--border)] p-3.5">
            <div className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-soft)]">Mengetahui</div>
            <Input
              value={data.signOff.mengetahuiName}
              onChange={(e) => setData({ ...data, signOff: { ...data.signOff, mengetahuiName: e.target.value } })}
              placeholder="Nama QA Dept Head"
            />
            <Input
              value={data.signOff.mengetahuiRole}
              onChange={(e) => setData({ ...data, signOff: { ...data.signOff, mengetahuiRole: e.target.value } })}
              placeholder="Role / Jabatan"
              className="text-xs"
            />
          </div>
        </div>
      </Card>
    </StandardPageLayout>
  );
}
