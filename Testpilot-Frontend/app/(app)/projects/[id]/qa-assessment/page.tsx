"use client";

import { useEffect, useMemo, useState } from "react";
import {
  IconCheck,
  IconClipboardCheck,
  IconDeviceFloppy,
  IconFileText,
  IconFiles,
  IconLoader2,
  IconPrinter,
} from "@tabler/icons-react";
import { useParams } from "@/lib/routeParams";
import {
  downloadMergedQaAssessmentPdf,
  downloadQaAssessmentPdf,
  getDocumentSignatureWorkflow,
  getProjectFormRequest,
  getQaAssessment,
  saveQaAssessment,
  type DocumentSignatureWorkflow,
  type FormRequestRecord,
} from "@/lib/api";
import FormRequestTabPanel from "@/components/assessment/FormRequestTabPanel";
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
import { QaAssessmentSkeleton } from "@/components/skeletons";
import { workspaceRoleLabel } from "@/lib/workspaceRoles";
import { Breadcrumbs, PageHeader, StandardPageLayout } from "@/components/workflows";
import { useProjectData } from "@/components/project/ProjectDataProvider";
import { useAppData } from "@/components/app/AppDataProvider";
import {
  createDefaultQaAssessment,
  formatCityDateFromAssessment,
  IMPACT_AREA_OPTIONS,
  normalizeQaAssessment,
  RISK_LEVEL_OPTIONS,
  SEVERITY_OPTIONS,
  type QaAssessmentData,
} from "@/components/assessment/QaAssessmentPdf";

export default function QaAssessmentPage() {
  const params = useParams();
  const projectId = params.id as string;
  const { project, projectMembers } = useProjectData();
  const { currentUser } = useAppData();
  const projectName = typeof project?.name === "string" ? project.name : "";

  const memberOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ value: string; label: string; roleLabel: string }> = [];
    for (const m of projectMembers) {
      const value = (m.name || m.email || "").trim();
      if (!value || seen.has(value)) continue;
      seen.add(value);
      const rLabel = workspaceRoleLabel(m.role);
      list.push({
        value,
        label: `${value} (${rLabel})`,
        roleLabel: rLabel,
      });
    }
    return list.sort((a, b) => a.value.localeCompare(b.value));
  }, [projectMembers]);

  const withCurrentOption = (currentValue: string) => {
    const trimmed = currentValue.trim();
    if (!trimmed || memberOptions.some((o) => o.value === trimmed)) {
      return memberOptions;
    }
    return [{ value: trimmed, label: trimmed, roleLabel: "" }, ...memberOptions];
  };

  const [activeTab, setActiveTab] = useState<"form-request" | "assessment">("form-request");
  const [formRequest, setFormRequest] = useState<FormRequestRecord | null>(null);
  const [exportingMerged, setExportingMerged] = useState(false);
  const [data, setData] = useState<QaAssessmentData>(() => createDefaultQaAssessment());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [signatureWorkflow, setSignatureWorkflow] = useState<DocumentSignatureWorkflow | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getQaAssessment(projectId),
      getDocumentSignatureWorkflow(projectId, "qa_assessment", "default").catch(() => null),
      getProjectFormRequest(projectId).catch(() => ({ item: null })),
    ])
      .then(([res, wf, frRes]) => {
        if (cancelled) return;
        setFormRequest(frRes.item);
        if (res.data) {
          const norm = normalizeQaAssessment(res.data);
          // Upgrade legacy "Kota, Bulan Tahun" (without day) using assessmentDate
          if (norm.assessmentDate && /^[^,]+,\s*[a-zA-Z]+\s+\d{4}$/.test(norm.cityDateLabel.trim())) {
            const city = norm.cityDateLabel.split(",")[0]?.trim() || "Jakarta";
            norm.cityDateLabel = formatCityDateFromAssessment(norm.assessmentDate, city);
          }
          setData(norm);
        } else {
          const def = createDefaultQaAssessment();
          if (currentUser?.name) {
            def.picQa = currentUser.name;
            def.makerName = currentUser.name;
          }
          setData(def);
        }
        setUpdatedAt(res.updatedAt);
        setSignatureWorkflow(wf);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Gagal memuat data QA Assessment.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, currentUser?.name]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const payload: QaAssessmentData = {
        ...data,
        makerName: data.makerName.trim() || data.picQa.trim(),
        approverName: data.approverName.trim() || data.qaLeadReviewer.trim(),
      };
      const res = await saveQaAssessment(projectId, payload as unknown as Record<string, unknown>);
      setData(normalizeQaAssessment(res.data));
      setUpdatedAt(res.updatedAt);
      const wf = await getDocumentSignatureWorkflow(projectId, "qa_assessment", "default").catch(() => null);
      setSignatureWorkflow(wf);
      setSavedNotice("QA Assessment berhasil disimpan.");
      setTimeout(() => setSavedNotice(null), 3500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan QA Assessment.");
    } finally {
      setSaving(false);
    }
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    setError(null);
    try {
      await downloadQaAssessmentPdf(projectId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengunduh PDF QA Assessment.");
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportMergedPdf = async () => {
    setExportingMerged(true);
    setError(null);
    try {
      await downloadMergedQaAssessmentPdf(projectId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengunduh PDF gabungan.");
    } finally {
      setExportingMerged(false);
    }
  };

  const toggleImpactArea = (area: string) => {
    setData((prev) => ({
      ...prev,
      impactAreas: prev.impactAreas.includes(area)
        ? prev.impactAreas.filter((a) => a !== area)
        : [...prev.impactAreas, area],
    }));
  };

  const handleWorkflowChange = (wf: DocumentSignatureWorkflow) => {
    setSignatureWorkflow(wf);
    const sigPembuat = wf.steps.find((s) => s.slotKey === "pembuat" && s.status === "signed")?.signedName;
    const sigMengetahui = wf.steps.find((s) => s.slotKey === "mengetahui" && s.status === "signed")?.signedName;
    if (sigPembuat || sigMengetahui) {
      setData((prev) => ({
        ...prev,
        makerName: sigPembuat || prev.makerName,
        approverName: sigMengetahui || prev.approverName,
      }));
    }
  };

  const signatureSlots: SignatureSlotConfig[] = useMemo(
    () => [
      {
        slotKey: "pembuat",
        slotLabel: "Pembuat",
        roleLabel: data.makerRole || "QA Member",
      },
      {
        slotKey: "mengetahui",
        slotLabel: "Mengetahui",
        roleLabel: data.approverRole || "QA Leader",
      },
    ],
    [data.makerRole, data.approverRole]
  );

  if (loading) {
    return <QaAssessmentSkeleton />;
  }

  return (
    <StandardPageLayout
      header={
        <PageHeader
          breadcrumb={
            <Breadcrumbs
              items={[
                { label: projectName || "Project", href: `/projects/${projectId}` },
                { label: "QA Assessment" },
              ]}
            />
          }
          title="QA Assessment"
          subtitle="Form observasi awal QA & handover ke Tim Dev sebagai penanda pengujian dimulai."
          actions={
            activeTab === "assessment" ? (
              <div className="flex flex-wrap items-center gap-2">
                {formRequest?.hasOriginalPdf ? (
                  <Button
                    variant="secondary"
                    onClick={() => void handleExportMergedPdf()}
                    disabled={exportingMerged}
                  >
                    {exportingMerged ? (
                      <IconLoader2 size={16} className="animate-spin" />
                    ) : (
                      <IconFiles size={16} />
                    )}
                    Download Merged PDF
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={() => void handleExportPdf()} disabled={exportingPdf}>
                  {exportingPdf ? (
                    <IconLoader2 size={16} className="animate-spin" />
                  ) : (
                    <IconPrinter size={16} />
                  )}
                  Download PDF
                </Button>
                <Button onClick={() => void handleSave()} disabled={saving}>
                  {saving ? (
                    <IconLoader2 size={16} className="animate-spin" />
                  ) : (
                    <IconDeviceFloppy size={16} />
                  )}
                  Simpan Assessment
                </Button>
              </div>
            ) : formRequest ? (
              <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5">
                <span className="text-[11px] font-medium uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                  No. Request
                </span>
                <span className="font-mono text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                  {formRequest.requestNumber}
                </span>
              </div>
            ) : undefined
          }
        />
      }
    >
      <div className="animate-enter space-y-5">
        {/* 2-Tab Navigation */}
        <div
          role="tablist"
          aria-label="Tahapan QA Assessment"
          className="flex flex-wrap items-center gap-1 border-b border-[var(--border)]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "form-request"}
            onClick={() => setActiveTab("form-request")}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
              activeTab === "form-request"
                ? "border-[var(--brand-primary)] text-[var(--foreground)]"
                : "border-transparent text-[var(--muted)] hover:text-[var(--foreground)]"
            }`}
          >
            <IconFileText size={16} />
            <span>1. Form Request</span>
            {formRequest ? (
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                {formRequest.requestNumber}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "assessment"}
            onClick={() => setActiveTab("assessment")}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
              activeTab === "assessment"
                ? "border-[var(--brand-primary)] text-[var(--foreground)]"
                : "border-transparent text-[var(--muted)] hover:text-[var(--foreground)]"
            }`}
          >
            <IconClipboardCheck size={16} />
            <span>2. Assessment</span>
          </button>
        </div>

        {activeTab === "form-request" ? (
          <FormRequestTabPanel
            projectId={projectId}
            projectName={projectName}
            formRequest={formRequest}
            memberOptions={memberOptions}
            defaultPicQa={data.picQa || currentUser?.name || ""}
            onSaved={(saved) => {
              setFormRequest(saved);
              if (saved.picQa && !data.picQa) {
                setData((prev) => ({ ...prev, picQa: saved.picQa, makerName: prev.makerName || saved.picQa }));
              }
            }}
            onGoToAssessment={() => setActiveTab("assessment")}
          />
        ) : (
        <>
        {formRequest ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)]/60 px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-[var(--foreground)]">
              <span className="font-medium">No. Request terhubung:</span>
              <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                {formRequest.requestNumber}
              </span>
              <span className="text-[var(--muted)]">({formRequest.requestName})</span>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab("form-request")}
              className="font-medium text-[var(--brand-primary)] hover:underline"
            >
              Lihat Form Request
            </button>
          </div>
        ) : null}
        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
          >
            {error}
          </div>
        ) : null}

        {savedNotice ? (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
            <IconCheck size={16} />
            {savedNotice}
          </div>
        ) : null}

        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
            <div className="flex items-center gap-2">
              <IconClipboardCheck size={18} className="text-[var(--brand-primary)]" />
              <h2 className="text-sm font-semibold uppercase tracking-wide text-[var(--foreground)]">
                Hasil Review &amp; Assessment QA
              </h2>
            </div>
            {updatedAt ? (
              <span className="text-xs text-[var(--muted)]">
                Terakhir disimpan:{" "}
                {new Date(updatedAt).toLocaleString("id-ID", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </span>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* QA Lead / Reviewer */}
            <Field>
              <FieldLabel>QA Lead / Reviewer</FieldLabel>
              <Select
                value={data.qaLeadReviewer}
                onChange={(e) => {
                  const nextName = e.target.value;
                  const matched = memberOptions.find((o) => o.value === nextName);
                  setData((prev) => ({
                    ...prev,
                    qaLeadReviewer: nextName,
                    approverName: nextName,
                    ...(matched?.roleLabel ? { approverRole: matched.roleLabel } : {}),
                  }));
                }}
              >
                <option value="">Pilih QA Lead / Reviewer…</option>
                {withCurrentOption(data.qaLeadReviewer).map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </Field>

            {/* PIC QA yang Ditunjuk */}
            <Field>
              <FieldLabel>PIC QA yang Ditunjuk</FieldLabel>
              <Select
                value={data.picQa}
                onChange={(e) => {
                  const nextName = e.target.value;
                  const matched = memberOptions.find((o) => o.value === nextName);
                  setData((prev) => ({
                    ...prev,
                    picQa: nextName,
                    makerName: nextName,
                    ...(matched?.roleLabel ? { makerRole: matched.roleLabel } : {}),
                  }));
                }}
              >
                <option value="">Pilih PIC QA…</option>
                {withCurrentOption(data.picQa).map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </Field>

            {/* Tanggal & Jam Assessment */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel>Tanggal Assessment</FieldLabel>
                <Input
                  type="date"
                  value={data.assessmentDate}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    setData((prev) => {
                      const city = prev.cityDateLabel.split(",")[0]?.trim() || "Jakarta";
                      return {
                        ...prev,
                        assessmentDate: nextDate,
                        cityDateLabel: nextDate
                          ? formatCityDateFromAssessment(nextDate, city)
                          : prev.cityDateLabel,
                      };
                    });
                  }}
                />
              </Field>
              <Field>
                <FieldLabel>Jam Assessment (Opsional)</FieldLabel>
                <Input
                  type="time"
                  value={data.assessmentTime}
                  onChange={(e) => setData((prev) => ({ ...prev, assessmentTime: e.target.value }))}
                />
              </Field>
            </div>

            {/* Kota & Bulan Tahun Surat */}
            <Field>
              <FieldLabel>Tempat &amp; Periode Tanda Tangan</FieldLabel>
              <Input
                value={data.cityDateLabel}
                onChange={(e) => setData((prev) => ({ ...prev, cityDateLabel: e.target.value }))}
                placeholder="Jakarta, Agustus 2026"
              />
            </Field>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-5 border-t border-[var(--border)] pt-5 md:grid-cols-2">
            {/* Final Risk Level */}
            <Field>
              <FieldLabel>Final Risk Level</FieldLabel>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {RISK_LEVEL_OPTIONS.map((opt) => {
                  const selected = data.finalRiskLevel === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() =>
                        setData((prev) => ({
                          ...prev,
                          finalRiskLevel: prev.finalRiskLevel === opt ? "" : opt,
                        }))
                      }
                      className={`min-h-[40px] sm:min-h-0 rounded-md border px-3 py-1.5 text-xs font-medium transition-[background-color,border-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
                        selected
                          ? "border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white"
                          : "border-[var(--border)] bg-[var(--surface-secondary)] text-[var(--foreground)] hover:opacity-90"
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </Field>

            {/* Final Severity */}
            <Field>
              <FieldLabel>Final Severity (jika defect)</FieldLabel>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {SEVERITY_OPTIONS.map((opt) => {
                  const selected = data.finalSeverity === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() =>
                        setData((prev) => ({
                          ...prev,
                          finalSeverity: prev.finalSeverity === opt ? "" : opt,
                        }))
                      }
                      className={`min-h-[40px] sm:min-h-0 rounded-md border px-3 py-1.5 text-xs font-medium transition-[background-color,border-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
                        selected
                          ? "border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white"
                          : "border-[var(--border)] bg-[var(--surface-secondary)] text-[var(--foreground)] hover:opacity-90"
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </Field>
          </div>

          {/* Impact Area (Platform) */}
          <div className="mt-5 border-t border-[var(--border)] pt-5">
            <Field>
              <FieldLabel>Impact Area (Platform)</FieldLabel>
              <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2.5 text-sm">
                {IMPACT_AREA_OPTIONS.map((area) => (
                  <label
                    key={area}
                    className="inline-flex cursor-pointer items-center gap-2 text-[var(--foreground)]"
                  >
                    <input
                      type="checkbox"
                      checked={data.impactAreas.includes(area)}
                      onChange={() => toggleImpactArea(area)}
                      className="h-4 w-4 rounded border-[var(--border)]"
                    />
                    <span>{area}</span>
                  </label>
                ))}
                <div className="inline-flex items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-[var(--foreground)]">
                    <input
                      type="checkbox"
                      checked={data.impactAreaOtherEnabled}
                      onChange={(e) =>
                        setData((prev) => ({ ...prev, impactAreaOtherEnabled: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-[var(--border)]"
                    />
                    <span>Other:</span>
                  </label>
                  <Input
                    value={data.impactAreaOtherText}
                    disabled={!data.impactAreaOtherEnabled}
                    onChange={(e) =>
                      setData((prev) => ({ ...prev, impactAreaOtherText: e.target.value }))
                    }
                    placeholder="Sebutkan area lain…"
                    className="w-48 py-1 text-xs"
                  />
                </div>
              </div>
            </Field>
          </div>

          {/* Notes / Reason */}
          <div className="mt-5 border-t border-[var(--border)] pt-5">
            <Field>
              <FieldLabel>Notes / Reason</FieldLabel>
              <Textarea
                rows={4}
                value={data.notesReason}
                onChange={(e) => setData((prev) => ({ ...prev, notesReason: e.target.value }))}
                placeholder="Catatan hasil observasi QA, prasyarat environment/akun dari tim Dev, atau alasan penetapan risk/severity…"
              />
            </Field>
          </div>

          {/* Sign-off Roles */}
          <div className="mt-5 grid grid-cols-1 gap-4 border-t border-[var(--border)] pt-5 md:grid-cols-2">
            <Field>
              <FieldLabel>Pembuat (Nama &amp; Jabatan di Dokumen)</FieldLabel>
              <div className="grid grid-cols-2 gap-2">
                <Select
                  value={data.makerName}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    const matched = memberOptions.find((o) => o.value === nextName);
                    setData((prev) => ({
                      ...prev,
                      makerName: nextName,
                      ...(matched?.roleLabel ? { makerRole: matched.roleLabel } : {}),
                    }));
                  }}
                >
                  <option value="">Pilih Pembuat…</option>
                  {withCurrentOption(data.makerName).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
                <Input
                  value={data.makerRole}
                  onChange={(e) => setData((prev) => ({ ...prev, makerRole: e.target.value }))}
                  placeholder="Tester / Team Lead"
                />
              </div>
            </Field>
            <Field>
              <FieldLabel>Mengetahui (Nama &amp; Jabatan di Dokumen)</FieldLabel>
              <div className="grid grid-cols-2 gap-2">
                <Select
                  value={data.approverName}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    const matched = memberOptions.find((o) => o.value === nextName);
                    setData((prev) => ({
                      ...prev,
                      approverName: nextName,
                      ...(matched?.roleLabel ? { approverRole: matched.roleLabel } : {}),
                    }));
                  }}
                >
                  <option value="">Pilih Mengetahui…</option>
                  {withCurrentOption(data.approverName).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
                <Input
                  value={data.approverRole}
                  onChange={(e) => setData((prev) => ({ ...prev, approverRole: e.target.value }))}
                  placeholder="Team Lead / Department Head"
                />
              </div>
            </Field>
          </div>
        </Card>

        {/* Tanda Tangan Digital Berjenjang */}
        <DocumentSignaturePanel
          projectId={projectId}
          docType="qa_assessment"
          docId="default"
          docTitle={`QA Assessment — ${projectName || "Project"}`}
          slots={signatureSlots}
          workflow={signatureWorkflow}
          onWorkflowChange={handleWorkflowChange}
        />
        </>
        )}
      </div>
    </StandardPageLayout>
  );
}
