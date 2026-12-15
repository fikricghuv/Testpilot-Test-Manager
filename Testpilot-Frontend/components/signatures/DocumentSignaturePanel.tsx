"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  IconAlertCircle,
  IconCheck,
  IconClock,
  IconLoader2,
  IconSend,
  IconSignature,
  IconX,
} from "@tabler/icons-react";
import {
  rejectDocumentStep,
  requestDocumentSignature,
  signDocumentStep,
  type DocumentSignatureWorkflow,
} from "@/lib/api";
import { Button, Card, Input, Select } from "@/components/ui";
import { useAppData } from "@/components/app/AppDataProvider";
import { useProjectData } from "@/components/project/ProjectDataProvider";

export interface SignatureSlotConfig {
  slotKey: string;
  slotLabel: string;
  roleLabel: string;
}

interface DocumentSignaturePanelProps {
  projectId: string;
  docType: string;
  docId: string;
  docTitle: string;
  slots: SignatureSlotConfig[];
  workflow: DocumentSignatureWorkflow | null;
  onWorkflowChange: (wf: DocumentSignatureWorkflow) => void;
  embedded?: boolean;
  defaultSlotAssignments?: Record<string, string>;
}

export default function DocumentSignaturePanel({
  projectId,
  docType,
  docId,
  docTitle,
  slots,
  workflow,
  onWorkflowChange,
  embedded = false,
  defaultSlotAssignments,
}: DocumentSignaturePanelProps) {
  const { currentUser } = useAppData();
  const { projectMembers } = useProjectData();

  const [userOverrides, setUserOverrides] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const assignments = useMemo(() => {
    const next: Record<string, string> = {};
    slots.forEach((slot, idx) => {
      if (userOverrides[slot.slotKey]) {
        next[slot.slotKey] = userOverrides[slot.slotKey];
      } else {
        const existing = workflow?.steps.find((s) => s.slotKey === slot.slotKey)?.assignedUserId;
        if (existing) {
          next[slot.slotKey] = existing;
        } else if (defaultSlotAssignments?.[slot.slotKey]) {
          next[slot.slotKey] = defaultSlotAssignments[slot.slotKey];
        } else if (idx === 0 && currentUser?.userId) {
          next[slot.slotKey] = currentUser.userId;
        }
      }
    });
    return next;
  }, [slots, workflow, currentUser, userOverrides, defaultSlotAssignments]);

  const hasSignature = Boolean(currentUser?.signatureDataUrl);
  const activePendingStep = useMemo(
    () => (workflow?.status === "pending" ? workflow.steps.find((s) => s.status === "pending") ?? null : null),
    [workflow]
  );
  const isMyTurn = Boolean(activePendingStep && currentUser?.userId && activePendingStep.assignedUserId === currentUser.userId);
  const canRequest = !workflow || workflow.status === "draft" || workflow.status === "rejected";
  const firstSlotKey = slots[0]?.slotKey;
  const isFirstSlotSelf = Boolean(firstSlotKey && currentUser?.userId && assignments[firstSlotKey] === currentUser.userId);

  async function handleRequestSign() {
    setError(null);
    if (!hasSignature) {
      setError("Anda belum mengupload tanda tangan (TTD) di halaman My Account.");
      return;
    }
    const stepsPayload = slots.map((slot) => ({
      slotKey: slot.slotKey,
      slotLabel: slot.slotLabel,
      roleLabel: slot.roleLabel,
      assignedUserId: assignments[slot.slotKey] || "",
    }));
    const missing = stepsPayload.find((s) => !s.assignedUserId);
    if (missing) {
      setError(`Pilih user untuk "${missing.slotLabel}" terlebih dahulu.`);
      return;
    }

    setSubmitting(true);
    try {
      const updated = await requestDocumentSignature(projectId, docType, docId, {
        docTitle,
        steps: stepsPayload,
      });
      onWorkflowChange(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengajukan permintaan tanda tangan.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignCurrentStep() {
    setError(null);
    if (!hasSignature) {
      setError("Anda belum mengupload tanda tangan (TTD) di halaman My Account.");
      return;
    }
    setSubmitting(true);
    try {
      const updated = await signDocumentStep(projectId, docType, docId);
      onWorkflowChange(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menandatangani dokumen.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRejectCurrentStep() {
    setError(null);
    if (!rejectReason.trim()) {
      setError("Catatan alasan penolakan (Reject) wajib diisi.");
      return;
    }
    setSubmitting(true);
    try {
      const updated = await rejectDocumentStep(projectId, docType, docId, rejectReason.trim());
      onWorkflowChange(updated);
      setRejectOpen(false);
      setRejectReason("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menolak dokumen.");
    } finally {
      setSubmitting(false);
    }
  }

  const statusBadge = (() => {
    switch (workflow?.status) {
      case "completed":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--success-soft,#DCFCE7)] px-2.5 py-0.5 text-xs font-semibold text-[var(--success-foreground,#15803D)]">
            <IconCheck size={12} /> Semua TTD Selesai
          </span>
        );
      case "pending":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--brand-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-light)]">
            <IconClock size={12} /> Menunggu TTD Berjenjang
          </span>
        );
      case "rejected":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--error-soft,#FEE2E2)] px-2.5 py-0.5 text-xs font-semibold text-[var(--error-foreground,#B91C1C)]">
            <IconX size={12} /> Ditolak
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-tertiary)] px-2.5 py-0.5 text-xs font-medium text-[var(--muted)]">
            Draft (Belum Diajukan)
          </span>
        );
    }
  })();

  const Wrapper = embedded ? "div" : Card;
  const wrapperClassName = embedded ? "space-y-4" : "p-5 space-y-4";
  const requestGridCols = slots.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3";
  const stepGridCols = (workflow?.steps.length ?? slots.length) === 2 ? "md:grid-cols-2" : "md:grid-cols-3";

  return (
    <Wrapper className={wrapperClassName}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <IconSignature size={18} className="text-[var(--accent-light)]" />
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--foreground)]">Auto-Sign Berjenjang</h2>
            <p className="text-xs text-[var(--muted)]">
              Tester mengajukan Request Sign dan menandatangani lebih dulu, lalu diteruskan berjenjang ke approver berikutnya.
            </p>
          </div>
        </div>
        {statusBadge}
      </div>

      {!hasSignature && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <IconAlertCircle size={15} className="shrink-0" />
            <span>Anda belum mengupload tanda tangan (TTD) di profil Anda.</span>
          </div>
          <Link href="/account" className="font-semibold underline">
            Upload TTD di My Account
          </Link>
        </div>
      )}

      {workflow?.status === "rejected" && workflow.rejectionReason && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
          <strong>Ditolak oleh {workflow.rejectedByName || "Reviewer"}:</strong> {workflow.rejectionReason}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </div>
      )}

      {canRequest ? (
        <div className="space-y-3">
          <div className={`grid grid-cols-1 gap-3 ${requestGridCols}`}>
            {slots.map((slot, idx) => {
              const isTester = idx === 0;
              const assignedId = assignments[slot.slotKey] || "";
              const showMySigPreview = isTester && assignedId === currentUser?.userId && currentUser?.signatureDataUrl;
              return (
                <div key={slot.slotKey} className="rounded-lg border border-[var(--border)] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[var(--foreground)]">
                      Tahap {idx + 1}: {slot.slotLabel}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--muted)]">{slot.roleLabel}</div>
                  <Select
                    value={assignedId}
                    onChange={(e) => setUserOverrides((prev) => ({ ...prev, [slot.slotKey]: e.target.value }))}
                    className="text-xs"
                  >
                    <option value="">-- Pilih Penandatangan --</option>
                    {projectMembers.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.name || m.email} ({m.role})
                      </option>
                    ))}
                  </Select>
                  {showMySigPreview && (
                    <div className="rounded border border-[var(--border)] bg-white p-1.5 text-center">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={currentUser.signatureDataUrl!}
                        alt={`TTD ${currentUser?.name || "Pembuat"}`}
                        className="mx-auto h-12 object-contain"
                      />
                      <div className="mt-1 text-[10px] text-gray-500">
                        TTD dari My Account siap dipakai (Auto-sign saat Request)
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {!isFirstSlotSelf ? (
              <span className="text-xs text-[var(--muted)]">
                Hanya penandatangan <strong>Tahap 1</strong> yang dapat menekan tombol Sign &amp; Request Sign.
              </span>
            ) : (
              <span />
            )}
            <Button
              type="button"
              variant="primary"
              onClick={() => void handleRequestSign()}
              disabled={submitting || !hasSignature || !isFirstSlotSelf}
            >
              {submitting ? <IconLoader2 size={15} className="animate-spin" /> : <IconSend size={15} />}
              {submitting ? "Mengajukan…" : "Sign & Request Sign"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className={`grid grid-cols-1 gap-3 ${stepGridCols}`}>
            {workflow?.steps.map((step) => {
              const isCurrent = activePendingStep?.id === step.id;
              return (
                <div
                  key={step.id}
                  className={`rounded-lg border p-3 space-y-2 ${
                    isCurrent
                      ? "border-[var(--brand-primary)] bg-[var(--brand-soft)]/25"
                      : "border-[var(--border)] bg-[var(--background)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--foreground)]">
                      {step.stepOrder}. {step.slotLabel}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${
                        step.status === "signed"
                          ? "bg-[var(--success-soft,#DCFCE7)] text-[var(--success-foreground,#15803D)]"
                          : step.status === "rejected"
                            ? "bg-[var(--error-soft,#FEE2E2)] text-[var(--error-foreground,#B91C1C)]"
                            : isCurrent
                              ? "bg-[var(--brand-soft)] text-[var(--accent-light)]"
                              : "bg-[var(--surface-tertiary)] text-[var(--muted)]"
                      }`}
                    >
                      {step.status === "signed"
                        ? "Signed"
                        : step.status === "rejected"
                          ? "Rejected"
                          : isCurrent
                            ? "Giliran TTD"
                            : "Menunggu"}
                    </span>
                  </div>
                  <div className="text-xs text-[var(--muted)]">
                    {step.assignedUserName || "—"} · {step.roleLabel}
                  </div>
                  {step.status === "signed" && step.signatureDataUrl && (
                    <div className="rounded border border-[var(--border)] bg-white p-1.5 text-center">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={step.signatureDataUrl}
                        alt={`TTD ${step.signedName || ""}`}
                        className="mx-auto h-12 object-contain"
                      />
                      <div className="mt-1 text-[11px] font-semibold text-gray-900">{step.signedName}</div>
                      {step.signedAt && (
                        <div className="text-[10px] text-gray-500">
                          {new Date(step.signedAt).toLocaleString("id-ID")}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {isMyTurn && (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-3">
              {rejectOpen ? (
                <div className="flex w-full flex-wrap items-center gap-2">
                  <Input
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Tulis alasan penolakan / revisi..."
                    className="flex-1 text-xs"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setRejectOpen(false);
                      setRejectReason("");
                    }}
                    disabled={submitting}
                  >
                    Batal
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => void handleRejectCurrentStep()}
                    disabled={submitting}
                  >
                    Kirim Reject
                  </Button>
                </div>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setRejectOpen(true)}
                    disabled={submitting}
                  >
                    <IconX size={14} />
                    Reject
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => void handleSignCurrentStep()}
                    disabled={submitting || !hasSignature}
                  >
                    {submitting ? <IconLoader2 size={14} className="animate-spin" /> : <IconSignature size={14} />}
                    Sign Document
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </Wrapper>
  );
}
