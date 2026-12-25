"use client";

import { useEffect, useRef, useState } from "react";
import {
  IconAdjustmentsHorizontal,
  IconArrowRight,
  IconCheck,
  IconDeviceFloppy,
  IconDownload,
  IconFileUpload,
  IconLoader2,
  IconSparkles,
} from "@tabler/icons-react";
import {
  downloadProjectFormRequestPdf,
  fetchProjectFormRequestPdfBlobUrl,
  FORM_REQUEST_TYPES,
  parseProjectFormRequestPdf,
  saveProjectFormRequest,
  updateProjectFormRequestStamp,
  type FormRequestRecord,
} from "@/lib/api";
import { Button, Card, Field, FieldLabel, Input, Select, Textarea } from "@/components/ui";

interface MemberOption {
  value: string;
  label: string;
}

interface FormRequestTabPanelProps {
  projectId: string;
  projectName: string;
  formRequest: FormRequestRecord | null;
  memberOptions: MemberOption[];
  defaultPicQa: string;
  onSaved: (item: FormRequestRecord) => void;
  onGoToAssessment: () => void;
}

const STATUS_OPTIONS = ["Open", "In Progress", "Done", "Cancelled"] as const;

export default function FormRequestTabPanel({
  projectId,
  projectName,
  formRequest,
  memberOptions,
  defaultPicQa,
  onSaved,
  onGoToAssessment,
}: FormRequestTabPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [requestName, setRequestName] = useState(formRequest?.requestName || projectName || "");
  const [requestType, setRequestType] = useState<string>(formRequest?.requestType || "Project");
  const [requestBy, setRequestBy] = useState(formRequest?.requestBy || "");
  const [picQa, setPicQa] = useState(formRequest?.picQa || defaultPicQa || "");
  const [startDate, setStartDate] = useState(formRequest?.startDate || "");
  const [endDate, setEndDate] = useState(formRequest?.endDate || "Ongoing");
  const [status, setStatus] = useState(formRequest?.status || "Open");
  const [notes, setNotes] = useState(formRequest?.notes || "");

  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restamping, setRestamping] = useState(false);
  const [showStampAdjust, setShowStampAdjust] = useState(false);
  const [stampX, setStampX] = useState<number>(formRequest?.stampX ?? 221.5);
  const [stampY, setStampY] = useState<number>(formRequest?.stampY ?? 686);
  const [stampFontSize, setStampFontSize] = useState<number>(formRequest?.stampFontSize ?? 9.5);
  const [previewVersion, setPreviewVersion] = useState<number>(() => Date.now());
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!formRequest?.hasOriginalPdf) return;
    let cancelled = false;
    let createdUrl: string | null = null;
    fetchProjectFormRequestPdfBlobUrl(projectId, "stamped")
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setPreviewBlobUrl(url);
        setPreviewError(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setPreviewError(err instanceof Error ? err.message : "Gagal memuat preview PDF.");
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [projectId, formRequest?.id, formRequest?.hasOriginalPdf, previewVersion]);

  const picOptions = (() => {
    const trimmed = picQa.trim();
    if (!trimmed || memberOptions.some((o) => o.value === trimmed)) {
      return memberOptions;
    }
    return [{ value: trimmed, label: trimmed }, ...memberOptions];
  })();

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setNotice(null);
    setPendingFile(file);
    setParsing(true);
    try {
      const parsed = await parseProjectFormRequestPdf(projectId, file);
      const m = parsed.metadata;
      let filledCount = 0;
      if (m.requestName) {
        setRequestName(m.requestName);
        filledCount++;
      }
      if (m.requestType) {
        setRequestType(m.requestType);
        filledCount++;
      }
      if (m.requestBy) {
        const combined = m.productOwner ? `${m.requestBy} / ${m.productOwner}` : m.requestBy;
        setRequestBy(combined);
        filledCount++;
      }
      if (m.startDate) {
        setStartDate(m.startDate);
        filledCount++;
      }
      if (m.endDate) {
        setEndDate(m.endDate);
        filledCount++;
      }
      setNotice(
        filledCount > 0
          ? `Metadata berhasil diekstrak dari "${parsed.fileName}" (${filledCount} field terisi otomatis). Silakan review lalu klik Simpan.`
          : `File "${parsed.fileName}" siap diunggah. Metadata tidak terdeteksi otomatis — silakan isi manual lalu klik Simpan.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membaca file PDF.");
    } finally {
      setParsing(false);
    }
  };

  const handleSave = async () => {
    if (!requestName.trim()) {
      setError("Nama Request wajib diisi.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await saveProjectFormRequest(
        projectId,
        {
          requestName: requestName.trim(),
          requestType,
          requestBy: requestBy.trim(),
          picQa: picQa.trim(),
          startDate: startDate.trim(),
          endDate: endDate.trim() || "Ongoing",
          status,
          notes: notes.trim(),
          stampX,
          stampY,
          stampFontSize,
        },
        pendingFile
      );
      setPendingFile(null);
      setStampX(res.item.stampX);
      setStampY(res.item.stampY);
      setStampFontSize(res.item.stampFontSize);
      setPreviewVersion(Date.now());
      onSaved(res.item);
      setNotice(
        formRequest
          ? `Form Request ${res.item.requestNumber} berhasil diperbarui.`
          : `Nomor Form Request ${res.item.requestNumber} berhasil diterbitkan!`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan Form Request.");
    } finally {
      setSaving(false);
    }
  };

  const handleRestamp = async () => {
    if (!formRequest?.hasOriginalPdf) return;
    setRestamping(true);
    setError(null);
    setNotice(null);
    try {
      const res = await updateProjectFormRequestStamp(projectId, {
        stampX,
        stampY,
        stampFontSize,
      });
      setPreviewVersion(Date.now());
      onSaved(res.item);
      setNotice("Posisi stempel nomor pada PDF berhasil diperbarui.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memperbarui posisi stempel.");
    } finally {
      setRestamping(false);
    }
  };

  const handleDownload = async (variant: "stamped" | "original") => {
    try {
      await downloadProjectFormRequestPdf(projectId, variant);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengunduh PDF Form Request.");
    }
  };

  return (
    <div className="space-y-5">
      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
        >
          {error}
        </div>
      ) : null}

      {notice ? (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
          <IconCheck size={16} className="shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}

      {/* Upload & Auto-Number Card */}
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wide text-[var(--foreground)]">
              Form Request &amp; Auto-Numbering
            </h2>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Upload PDF Form Request dari requester untuk ekstrak data otomatis dan penerbitan nomor{" "}
              <span className="font-mono">XXX/QA/FR/MM/YYYY</span>.
            </p>
          </div>
          {formRequest ? (
            <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5">
              <span className="text-[11px] font-medium uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                No. Request
              </span>
              <span className="font-mono text-sm font-semibold text-emerald-800 dark:text-emerald-200">
                {formRequest.requestNumber}
              </span>
            </div>
          ) : (
            <span className="rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] px-2.5 py-1 text-xs text-[var(--muted)]">
              Nomor terbit otomatis saat disimpan
            </span>
          )}
        </div>

        {/* Upload Drop Button */}
        <div className="mb-5 flex flex-col gap-3 rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface-secondary)]/50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--background)] text-[var(--brand-primary)]">
              {parsing ? <IconLoader2 size={18} className="animate-spin" /> : <IconFileUpload size={18} />}
            </div>
            <div>
              <p className="text-sm font-medium text-[var(--foreground)]">
                {pendingFile
                  ? pendingFile.name
                  : formRequest?.originalPdfName
                    ? `Terunggah: ${formRequest.originalPdfName}`
                    : "Upload PDF Form Request dari requester (opsional)"}
              </p>
              <p className="mt-0.5 flex items-center gap-1 text-xs text-[var(--muted)]">
                <IconSparkles size={13} />
                Sistem mengekstrak metadata otomatis &amp; menempelkan nomor pada sel{" "}
                <em>No. Request (diisi QA)</em> tanpa merusak tanda tangan asli.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
            />
            <Button
              type="button"
              variant="secondary"
              onClick={() => fileInputRef.current?.click()}
              disabled={parsing}
            >
              {parsing ? "Membaca PDF…" : formRequest?.hasOriginalPdf ? "Ganti PDF" : "Pilih File PDF"}
            </Button>
          </div>
        </div>

        {/* Metadata Fields */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field className="md:col-span-2">
            <FieldLabel>Nama Request</FieldLabel>
            <Input
              value={requestName}
              onChange={(e) => setRequestName(e.target.value)}
              placeholder="Contoh: Pengembangan Subrogasi KPRS"
            />
          </Field>

          <Field>
            <FieldLabel>Type Request</FieldLabel>
            <Select value={requestType} onChange={(e) => setRequestType(e.target.value)}>
              {FORM_REQUEST_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </Field>

          <Field>
            <FieldLabel>Status</FieldLabel>
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </Field>

          <Field>
            <FieldLabel>Request by (Nama / Divisi)</FieldLabel>
            <Input
              value={requestBy}
              onChange={(e) => setRequestBy(e.target.value)}
              placeholder="Contoh: Laras / Jupiter"
            />
          </Field>

          <Field>
            <FieldLabel>PIC QA</FieldLabel>
            <Select value={picQa} onChange={(e) => setPicQa(e.target.value)}>
              <option value="">Pilih PIC QA…</option>
              {picOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </Field>

          <Field>
            <FieldLabel>Start Date</FieldLabel>
            <Input
              type="date"
              value={/^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : ""}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </Field>

          <Field>
            <FieldLabel>End Date</FieldLabel>
            <Input
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              placeholder="Ongoing / W5 December / 2026-12-31"
            />
          </Field>

          <Field className="md:col-span-2">
            <FieldLabel>Catatan Tambahan (Opsional)</FieldLabel>
            <Textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan tambahan terkait request…"
            />
          </Field>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-4">
          <div className="flex flex-wrap items-center gap-2">
            {formRequest?.hasOriginalPdf ? (
              <>
                <Button type="button" variant="secondary" onClick={() => void handleDownload("stamped")}>
                  <IconDownload size={15} />
                  PDF Bernomor
                </Button>
                <Button type="button" variant="secondary" onClick={() => void handleDownload("original")}>
                  PDF Asli
                </Button>
              </>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {formRequest ? (
              <Button type="button" variant="secondary" onClick={onGoToAssessment}>
                Lanjut ke Assessment
                <IconArrowRight size={15} />
              </Button>
            ) : null}
            <Button type="button" onClick={() => void handleSave()} disabled={saving}>
              {saving ? (
                <IconLoader2 size={16} className="animate-spin" />
              ) : (
                <IconDeviceFloppy size={16} />
              )}
              {formRequest ? "Simpan Perubahan" : "Simpan & Terbitkan Nomor"}
            </Button>
          </div>
        </div>
      </Card>

      {/* Stamped PDF Preview + Coordinate Adjust */}
      {formRequest?.hasOriginalPdf ? (
        <Card className="p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--foreground)]">
                Preview PDF Form Request (Ter-stamp Nomor)
              </h3>
              <p className="text-xs text-[var(--muted)]">
                Jika posisi nomor agak bergeser dari kotak <em>No. Request (diisi QA)</em>, sesuaikan koordinat X/Y.
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowStampAdjust((v) => !v)}
            >
              <IconAdjustmentsHorizontal size={15} />
              {showStampAdjust ? "Tutup Posisi Stempel" : "Atur Posisi Stempel"}
            </Button>
          </div>

          {showStampAdjust ? (
            <div className="mb-4 grid grid-cols-1 gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)]/50 p-3 sm:grid-cols-4 sm:items-end">
              <Field>
                <FieldLabel>X (pt dari kiri)</FieldLabel>
                <Input
                  type="number"
                  value={stampX}
                  onChange={(e) => setStampX(Number(e.target.value))}
                />
              </Field>
              <Field>
                <FieldLabel>Y (pt dari bawah)</FieldLabel>
                <Input
                  type="number"
                  value={stampY}
                  onChange={(e) => setStampY(Number(e.target.value))}
                />
              </Field>
              <Field>
                <FieldLabel>Ukuran Font (pt)</FieldLabel>
                <Input
                  type="number"
                  value={stampFontSize}
                  onChange={(e) => setStampFontSize(Number(e.target.value))}
                />
              </Field>
              <Button type="button" onClick={() => void handleRestamp()} disabled={restamping}>
                {restamping ? <IconLoader2 size={15} className="animate-spin" /> : null}
                Terapkan Stempel
              </Button>
            </div>
          ) : null}

          <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)]">
            {previewLoading ? (
              <div className="flex h-[640px] items-center justify-center gap-2 text-sm text-[var(--muted)]">
                <IconLoader2 size={18} className="animate-spin" />
                Memuat preview PDF…
              </div>
            ) : previewError ? (
              <div className="flex h-[240px] flex-col items-center justify-center gap-2 px-4 text-center text-sm text-rose-600 dark:text-rose-300">
                <p>{previewError}</p>
                <Button type="button" variant="secondary" onClick={() => setPreviewVersion(Date.now())}>
                  Coba Muat Ulang
                </Button>
              </div>
            ) : previewBlobUrl ? (
              <iframe
                key={`${formRequest.id}-${previewVersion}`}
                src={previewBlobUrl}
                title="Preview PDF Form Request"
                className="h-[640px] w-full bg-white"
              />
            ) : (
              <div className="flex h-[240px] items-center justify-center text-sm text-[var(--muted)]">
                Preview PDF belum tersedia.
              </div>
            )}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
