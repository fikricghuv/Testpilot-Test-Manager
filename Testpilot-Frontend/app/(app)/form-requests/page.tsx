"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import {
  IconBan,
  IconDownload,
  IconExternalLink,
  IconFileText,
  IconLoader2,
  IconPencil,
  IconPlus,
  IconSearch,
} from "@tabler/icons-react";
import {
  createGlobalFormRequest,
  deleteGlobalFormRequest,
  downloadFormRequestsCsv,
  FORM_REQUEST_TYPES,
  listGlobalFormRequests,
  listWorkspaceMembers,
  updateGlobalFormRequest,
  type FormRequestRecord,
} from "@/lib/api";
import { normalizeWorkspaceRole, workspaceRoleLabel } from "@/lib/workspaceRoles";
import { Button, Card, Field, FieldLabel, Input, Modal, Select } from "@/components/ui";
import { PageHeader, StandardPageLayout } from "@/components/workflows";

export default function FormRequestsRegisterPage() {
  const [items, setItems] = useState<FormRequestRecord[]>([]);
  const [periods, setPeriods] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [period, setPeriod] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [search, setSearch] = useState("");
  const [exporting, setExporting] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [qaOptions, setQaOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<string>("Project");
  const [newRequestBy, setNewRequestBy] = useState("");
  const [newPicQa, setNewPicQa] = useState("");
  const [newStartDate, setNewStartDate] = useState("");
  const [newEndDate, setNewEndDate] = useState("Ongoing");
  const [deleteTarget, setDeleteTarget] = useState<FormRequestRecord | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [deleting, setDeleting] = useState(false);

  const [editTarget, setEditTarget] = useState<FormRequestRecord | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editName, setEditName] = useState("");
  const [editType, setEditType] = useState<string>("Project");
  const [editRequestBy, setEditRequestBy] = useState("");
  const [editPicQa, setEditPicQa] = useState("");
  const [editStartDate, setEditStartDate] = useState("");
  const [editEndDate, setEditEndDate] = useState("Ongoing");
  const [editStatus, setEditStatus] = useState("Open");
  const [editNotes, setEditNotes] = useState("");

  useEffect(() => {
    let cancelled = false;
    listWorkspaceMembers()
      .then((members) => {
        if (cancelled) return;
        const seen = new Set<string>();
        const opts: Array<{ value: string; label: string }> = [];
        for (const m of members) {
          if (normalizeWorkspaceRole(m.role) === "manager") continue; // Exclude Department Head
          const value = (m.name || m.email || "").trim();
          if (!value || seen.has(value)) continue;
          seen.add(value);
          opts.push({ value, label: `${value} (${workspaceRoleLabel(m.role)})` });
        }
        setQaOptions(opts.sort((a, b) => a.value.localeCompare(b.value)));
      })
      .catch(() => {
        if (!cancelled) setQaOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listGlobalFormRequests({
        period: period || undefined,
        type: typeFilter || undefined,
        search: search.trim() || undefined,
      });
      setItems(res.items);
      setPeriods(res.periods);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat daftar Form Request.");
    } finally {
      setLoading(false);
    }
  }, [period, typeFilter, search]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadData]);

  const handleExport = async () => {
    setExporting(true);
    setError(null);
    try {
      await downloadFormRequestsCsv({
        period: period || undefined,
        type: typeFilter || undefined,
        search: search.trim() || undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengekspor CSV.");
    } finally {
      setExporting(false);
    }
  };

  const handleCreate = async () => {
    if (!newName.trim()) {
      setError("Nama Request wajib diisi.");
      return;
    }
    setCreating(true);
    setError(null);
    try {
      await createGlobalFormRequest({
        requestName: newName.trim(),
        requestType: newType,
        requestBy: newRequestBy.trim(),
        picQa: newPicQa.trim(),
        startDate: newStartDate.trim(),
        endDate: newEndDate.trim() || "Ongoing",
      });
      setCreateOpen(false);
      setNewName("");
      setNewType("Project");
      setNewRequestBy("");
      setNewPicQa("");
      setNewStartDate("");
      setNewEndDate("Ongoing");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menerbitkan nomor Form Request.");
    } finally {
      setCreating(false);
    }
  };

  const openEditModal = (item: FormRequestRecord) => {
    setEditTarget(item);
    setEditName(item.requestName);
    setEditType(item.requestType || "Project");
    setEditRequestBy(item.requestBy || "");
    setEditPicQa(item.picQa || "");
    setEditStartDate(item.startDate || "");
    setEditEndDate(item.endDate || "Ongoing");
    setEditStatus(item.status || "Open");
    setEditNotes(item.notes || "");
    setError(null);
  };

  const handleSaveEdit = async () => {
    if (!editTarget) return;
    if (!editName.trim()) {
      setError("Nama Request wajib diisi.");
      return;
    }
    setSavingEdit(true);
    setError(null);
    try {
      await updateGlobalFormRequest(editTarget.id, {
        requestName: editName.trim(),
        requestType: editType,
        requestBy: editRequestBy.trim(),
        picQa: editPicQa.trim(),
        startDate: editStartDate.trim(),
        endDate: editEndDate.trim() || "Ongoing",
        status: editStatus,
        notes: editNotes.trim(),
      });
      setEditTarget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan perubahan Form Request.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteGlobalFormRequest(deleteTarget.id, cancelReason);
      setDeleteTarget(null);
      setCancelReason("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membatalkan Form Request.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <StandardPageLayout
      header={
        <PageHeader
          title="Form Request Register"
          subtitle="Rekap terpusat penomoran Form Request lintas project (format XXX/QA/FR/MM/YYYY)."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" onClick={() => void handleExport()} disabled={exporting}>
                {exporting ? <IconLoader2 size={16} className="animate-spin" /> : <IconDownload size={16} />}
                Export CSV
              </Button>
              <Button onClick={() => setCreateOpen(true)}>
                <IconPlus size={16} />
                Terbitkan Nomor Baru
              </Button>
            </div>
          }
        />
      }
    >
      <div className="space-y-4">
        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
          >
            {error}
          </div>
        ) : null}

        {/* Filter Bar */}
        <Card className="animate-enter p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="relative">
              <IconSearch
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]"
              />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari no. request, nama, PIC QA…"
                className="pl-9"
              />
            </div>
            <Select value={period} onChange={(e) => setPeriod(e.target.value)}>
              <option value="">Semua Periode (Bulan)</option>
              {periods.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </Select>
            <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="">Semua Type Request</option>
              {FORM_REQUEST_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </div>
        </Card>

        {/* Register Table */}
        <Card className="animate-content-reveal overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                  <th className="px-3 py-2.5">No. Request</th>
                  <th className="px-3 py-2.5">Nama Request</th>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5">Request by</th>
                  <th className="px-3 py-2.5">PIC QA</th>
                  <th className="px-3 py-2.5">Start Date</th>
                  <th className="px-3 py-2.5">End Date</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Project</th>
                  <th className="px-3 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {loading ? (
                  <tr>
                    <td colSpan={10} className="px-3 py-10 text-center text-[var(--muted)]">
                      <span className="inline-flex items-center gap-2">
                        <IconLoader2 size={16} className="animate-spin" />
                        Memuat register Form Request…
                      </span>
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-3 py-12 text-center text-[var(--muted)]">
                      <div className="flex flex-col items-center gap-1.5">
                        <IconFileText size={24} className="opacity-50" />
                        <p className="text-sm font-medium text-[var(--foreground)]">
                          Belum ada Form Request terdaftar
                        </p>
                        <p className="text-xs">
                          Buat dari Tab <strong>Form Request</strong> di halaman QA Assessment project, atau klik{" "}
                          <strong>Terbitkan Nomor Baru</strong>.
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  items.map((item, itemIdx) => {
                    const isCancelled = item.status.toLowerCase() === "cancelled";
                    return (
                    <tr
                      key={item.id}
                      style={{ "--stagger-idx": Math.min(itemIdx, 10) } as CSSProperties}
                      className={`animate-stagger-in transition-colors duration-[var(--motion-fast)] hover:bg-[var(--surface-secondary)]/50 ${isCancelled ? "opacity-60" : ""}`}
                    >
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                        {item.requestNumber}
                      </td>
                      <td className={`max-w-[260px] px-3 py-2.5 font-medium text-[var(--foreground)] ${isCancelled ? "line-through" : ""}`}>
                        {item.requestName}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span className="rounded border border-[var(--border)] bg-[var(--surface-secondary)] px-1.5 py-0.5 text-[11px]">
                          {item.requestType}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-[var(--foreground)]">{item.requestBy || "—"}</td>
                      <td className="px-3 py-2.5 text-[var(--foreground)]">{item.picQa || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-[var(--muted)]">{item.startDate || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-[var(--muted)]">{item.endDate || "Ongoing"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span
                          className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                            isCancelled
                              ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                              : item.status.toLowerCase() === "done"
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : "border-[var(--border)] bg-[var(--surface-secondary)] text-[var(--muted)]"
                          }`}
                        >
                          {item.status || "Open"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        {item.projectId ? (
                          <Link
                            href={`/projects/${encodeURIComponent(item.projectId)}/qa-assessment`}
                            className="inline-flex items-center gap-1 text-[var(--brand-primary)] hover:underline"
                          >
                            <span className="max-w-[160px] truncate">{item.projectName || "Buka Project"}</span>
                            <IconExternalLink size={12} />
                          </Link>
                        ) : (
                          <span className="text-[var(--muted)]">Standalone</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {item.canEdit ? (
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              title="Edit Form Request"
                              className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] transition-[background-color,color,transform] duration-[var(--motion-fast)] hover:bg-[var(--surface-secondary)] hover:text-[var(--foreground)] active:scale-[0.92]"
                            >
                              <IconPencil size={14} />
                            </button>
                          ) : null}
                          {item.canEdit && !isCancelled ? (
                            <button
                              type="button"
                              onClick={() => {
                                setCancelReason("");
                                setDeleteTarget(item);
                              }}
                              title="Batalkan (Void) Form Request"
                              className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] transition-[background-color,color,transform] duration-[var(--motion-fast)] hover:bg-rose-500/10 hover:text-rose-600 active:scale-[0.92]"
                            >
                              <IconBan size={14} />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* Create Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Terbitkan Nomor Form Request Baru"
      >
        <div className="space-y-3.5">
          <Field>
            <FieldLabel>Nama Request</FieldLabel>
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Contoh: Implementasi Nginx"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel>Type Request</FieldLabel>
              <Select value={newType} onChange={(e) => setNewType(e.target.value)}>
                {FORM_REQUEST_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </Field>
            <Field>
              <FieldLabel>PIC QA</FieldLabel>
              <Select value={newPicQa} onChange={(e) => setNewPicQa(e.target.value)}>
                <option value="">Pilih PIC QA…</option>
                {qaOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field>
            <FieldLabel>Request by (Nama / Divisi)</FieldLabel>
            <Input value={newRequestBy} onChange={(e) => setNewRequestBy(e.target.value)} placeholder="Contoh: Ruslan / Dev 1" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel>Start Date</FieldLabel>
              <Input type="date" value={newStartDate} onChange={(e) => setNewStartDate(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel>End Date</FieldLabel>
              <Input value={newEndDate} onChange={(e) => setNewEndDate(e.target.value)} placeholder="Ongoing" />
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Batal
            </Button>
            <Button onClick={() => void handleCreate()} disabled={creating}>
              {creating ? <IconLoader2 size={15} className="animate-spin" /> : null}
              Terbitkan Nomor
            </Button>
          </div>
        </div>
      </Modal>

      {/* Edit Modal */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={`Edit Form Request${editTarget ? ` · ${editTarget.requestNumber}` : ""}`}
      >
        <div className="space-y-3.5">
          <Field>
            <FieldLabel>Nama Request</FieldLabel>
            <Input
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="Nama Request"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel>Type Request</FieldLabel>
              <Select value={editType} onChange={(e) => setEditType(e.target.value)}>
                {FORM_REQUEST_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </Field>
            <Field>
              <FieldLabel>PIC QA</FieldLabel>
              <Select value={editPicQa} onChange={(e) => setEditPicQa(e.target.value)}>
                <option value="">Pilih PIC QA…</option>
                {editPicQa && !qaOptions.some((o) => o.value === editPicQa) ? (
                  <option value={editPicQa}>{editPicQa}</option>
                ) : null}
                {qaOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel>Request by (Nama / Divisi)</FieldLabel>
              <Input
                value={editRequestBy}
                onChange={(e) => setEditRequestBy(e.target.value)}
                placeholder="Contoh: Ruslan / Dev 1"
              />
            </Field>
            <Field>
              <FieldLabel>Status</FieldLabel>
              <Select value={editStatus} onChange={(e) => setEditStatus(e.target.value)}>
                <option value="Open">Open</option>
                <option value="In Progress">In Progress</option>
                <option value="Done">Done</option>
                <option value="Cancelled">Cancelled</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel>Start Date</FieldLabel>
              <Input
                type="date"
                value={/^\d{4}-\d{2}-\d{2}$/.test(editStartDate) ? editStartDate : ""}
                onChange={(e) => setEditStartDate(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel>End Date</FieldLabel>
              <Input
                value={editEndDate}
                onChange={(e) => setEditEndDate(e.target.value)}
                placeholder="Ongoing"
              />
            </Field>
          </div>
          <Field>
            <FieldLabel>Catatan</FieldLabel>
            <Input
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
              placeholder="Catatan opsional"
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setEditTarget(null)}>
              Batal
            </Button>
            <Button onClick={() => void handleSaveEdit()} disabled={savingEdit}>
              {savingEdit ? <IconLoader2 size={15} className="animate-spin" /> : null}
              Simpan Perubahan
            </Button>
          </div>
        </div>
      </Modal>

      {/* Void / Cancel Confirm Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          setDeleteTarget(null);
          setCancelReason("");
        }}
        title="Batalkan (Void) Form Request?"
      >
        <div className="space-y-4 text-sm text-[var(--foreground)]">
          <p>
            Nomor{" "}
            <span className="font-mono font-semibold">{deleteTarget?.requestNumber}</span> (
            {deleteTarget?.requestName}) akan tetap tercatat dengan status{" "}
            <strong>Cancelled</strong> agar urutan penomoran tetap utuh dan aman untuk audit.
          </p>
          <Field>
            <FieldLabel>Alasan Pembatalan (Opsional)</FieldLabel>
            <Input
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Contoh: Duplikat / request dibatalkan oleh requester"
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setDeleteTarget(null);
                setCancelReason("");
              }}
            >
              Tutup
            </Button>
            <Button
              variant="secondary"
              onClick={() => void handleDelete()}
              disabled={deleting}
              className="border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300"
            >
              {deleting ? <IconLoader2 size={15} className="animate-spin" /> : null}
              Batalkan Request
            </Button>
          </div>
        </div>
      </Modal>
    </StandardPageLayout>
  );
}
