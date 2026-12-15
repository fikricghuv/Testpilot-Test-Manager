"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  IconCheck,
  IconClipboardCheck,
  IconCopy,
  IconEdit,
  IconExternalLink,
  IconLoader2,
  IconMail,
  IconPlus,
  IconPrinter,
  IconSearch,
  IconSparkles,
  IconTrash,
} from "@tabler/icons-react";
import { useParams } from "@/lib/routeParams";
import {
  createDocumentChecklistItem,
  deleteDocumentChecklistItem,
  downloadDocumentChecklistPdf,
  listDocumentChecklist,
  seedDefaultDocumentChecklist,
  updateDocumentChecklistItem,
  type DocumentChecklistItem,
  type DocumentChecklistScope,
  type DocumentChecklistStatus,
} from "@/lib/api";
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
import { DocumentChecklistSkeleton } from "@/components/skeletons";
import { Breadcrumbs, PageHeader, StandardPageLayout } from "@/components/workflows";
import { useProjectData } from "@/components/project/ProjectDataProvider";
import { useAppData } from "@/components/app/AppDataProvider";
import { formatDate } from "@/lib/date";

const DOC_CATEGORIES = [
  "A. Perencanaan",
  "B. Requirement",
  "C. Desain Teknis",
  "D. Development Internal",
  "E. Perencanaan Test (QA)",
  "F. Eksekusi Test",
  "G. UAT & Sign-off",
  "H. Deployment & Governance",
] as const;
const DOC_STATUSES: DocumentChecklistStatus[] = ["Pending", "In Progress", "Ready", "Not Applicable"];

const PROJECT_SCOPES: Array<{
  id: DocumentChecklistScope;
  label: string;
  description: string;
  badge: string;
}> = [
    {
      id: "new_project",
      label: "New Project / Enhancement",
      description: "Matrix lengkap 41 dokumen (Fase A–H) termasuk Izin Prinsip, BRD, Desain Teknis, QA, UAT & Governance.",
      badge: "41 dokumen",
    },
    {
      id: "cr_trd",
      label: "CR / TRD",
      description: "Matrix 40 dokumen (Fase A–H) dengan fokus Form TRD, Change Request, QA Test, UAT & Governance.",
      badge: "40 dokumen",
    },
    {
      id: "adhoc_hotfix",
      label: "Adhoc / Hot Fix / Bug",
      description: "Matrix ringkas 5 dokumen untuk perbaikan cepat / hotfix (Form Request, Timeline, Summary Report Testing, dll).",
      badge: "5 dokumen",
    },
    {
      id: "external_app",
      label: "External Application",
      description: "Matrix lengkap 41 dokumen (Fase A–H) termasuk PKS External, NFR, SIT Third Party, Performance, Security & Juklak.",
      badge: "41 dokumen",
    },
  ];

function statusStyle(status: DocumentChecklistStatus): string {
  switch (status) {
    case "Ready":
      return "border-[var(--success-foreground,#15803D)]/30 bg-[var(--success-soft,#DCFCE7)] text-[var(--success-foreground,#15803D)]";
    case "In Progress":
      return "border-[var(--brand-primary)]/30 bg-[var(--brand-soft)] text-[var(--accent-light)]";
    case "Not Applicable":
      return "border-[var(--border)] bg-[var(--surface-tertiary)] text-[var(--muted-soft)]";
    default:
      return "border-[var(--warning-foreground,#B45309)]/30 bg-[var(--warning-soft,#FEF3C7)] text-[var(--warning-foreground,#B45309)]";
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function exportChecklistPdf({
  items,
  projectName,
  preparedBy,
  isDeployReady,
  mandatoryReadyCount,
  mandatoryTotalCount,
}: {
  items: DocumentChecklistItem[];
  projectName: string;
  preparedBy: string;
  isDeployReady: boolean;
  mandatoryReadyCount: number;
  mandatoryTotalCount: number;
}) {
  const win = window.open("", "_blank", "width=980,height=760");
  if (!win) {
    alert("Popup diblokir browser. Izinkan popup untuk mencetak atau menyimpan PDF.");
    return;
  }

  const generatedAt = new Date().toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const rows = items
    .map((item, idx) => {
      const checkedMark = item.status === "Ready" ? "&#9745;" : item.status === "Not Applicable" ? "&#9744; N/A" : "&#9744;";
      return `
        <tr>
          <td class="center">${idx + 1}</td>
          <td class="center" style="font-size:12pt;">${checkedMark}</td>
          <td>
            <strong>${escapeHtml(item.docName)}</strong>
            ${item.notes ? `<div class="note">${escapeHtml(item.notes)}</div>` : ""}
            ${item.docUrl ? `<div class="url">${escapeHtml(item.docUrl)}</div>` : ""}
          </td>
          <td>${escapeHtml(item.category)}</td>
          <td class="center">${item.isMandatory ? "<strong>Mandatory</strong>" : "Optional"}</td>
          <td>${escapeHtml(item.status)}</td>
          <td>${escapeHtml(item.picName || "—")}</td>
          <td>${escapeHtml(item.checkedByName ? `${item.checkedByName}${item.checkedAt ? ` (${formatDate(item.checkedAt)})` : ""}` : "—")}</td>
        </tr>`;
    })
    .join("");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Komite Deploy Document Checklist - ${escapeHtml(projectName || "Project")}</title>
  <style>
    @page { size: A4; margin: 14mm 12mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 9.5pt; color: #1e293b; margin: 0; }
    .header { border-bottom: 2.5px solid #2b4c7e; padding-bottom: 10px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end; }
    .title { font-size: 14pt; font-weight: 700; color: #1e3a5f; margin: 0 0 3px 0; }
    .sub { font-size: 9pt; color: #475569; margin: 0; }
    .meta { text-align: right; font-size: 8.5pt; color: #475569; }
    .verdict { padding: 8px 12px; border-radius: 5px; margin-bottom: 12px; font-weight: 700; font-size: 10pt; border: 1px solid; }
    .verdict.ready { background: #dcfce7; color: #15803d; border-color: #86efac; }
    .verdict.pending { background: #fef3c7; color: #b45309; border-color: #fcd34d; }
    table { width: 100%; border-collapse: collapse; font-size: 8.5pt; margin-bottom: 18px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px; text-align: left; vertical-align: top; }
    th { background: #3b6998; color: #ffffff; font-weight: 700; }
    tr:nth-child(even) td { background: #f8fafc; }
    .center { text-align: center !important; }
    .note { font-size: 8pt; color: #475569; margin-top: 2px; }
    .url { font-size: 7.5pt; color: #2563eb; margin-top: 2px; word-break: break-all; }
    .signoff { width: 100%; border-collapse: collapse; margin-top: 12px; }
    .signoff th { background: #f1f5f9; color: #1e293b; text-align: center; }
    .signoff td { height: 55px; text-align: center; vertical-align: bottom; font-size: 8.5pt; color: #64748b; }
    @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="title">PRE-DEPLOY DOCUMENT READINESS CHECKLIST</h1>
      <p class="sub">Project: <strong>${escapeHtml(projectName || "Project")}</strong> &middot; Komite Deploy Verification</p>
    </div>
    <div class="meta">
      <div>Generated: ${escapeHtml(generatedAt)}</div>
      <div>Prepared By: ${escapeHtml(preparedBy || "QA Team")}</div>
    </div>
  </div>

  <div class="verdict ${isDeployReady ? "ready" : "pending"}">
    Deploy Committee Status: ${isDeployReady
      ? `READY FOR DEPLOY (${mandatoryReadyCount}/${mandatoryTotalCount} Mandatory Docs Ready)`
      : `NOT READY (${mandatoryReadyCount}/${mandatoryTotalCount} Mandatory Docs Ready)`
    }
  </div>

  <table>
    <thead>
      <tr>
        <th class="center" style="width:26px;">#</th>
        <th class="center" style="width:34px;">Done</th>
        <th>Document Name &amp; Notes</th>
        <th style="width:110px;">Fase</th>
        <th class="center" style="width:70px;">Req.</th>
        <th style="width:78px;">Status</th>
        <th style="width:110px;">Pemilik / PIC</th>
        <th style="width:105px;">Verified By</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>

  <table class="signoff">
    <thead>
      <tr>
        <th>Prepared By (QA)</th>
        <th>Reviewed By (Tech Lead / PM)</th>
        <th>Approved By (Deploy Committee)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>Name / Date: ____________________</td>
        <td>Name / Date: ____________________</td>
        <td>Name / Date: ____________________</td>
      </tr>
    </tbody>
  </table>

  <script>
    setTimeout(function () { window.focus(); window.print(); }, 180);
  </script>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}

export default function DocumentChecklistPage() {
  const params = useParams();
  const projectId = params.id as string;
  const { project } = useProjectData();
  const projectName = typeof project?.name === "string" ? project.name : "";
  const qaGovernance = useMemo(() => {
    const raw = project?.settings;
    let obj: Record<string, unknown> = {};
    if (raw && typeof raw === "object" && !Array.isArray(raw)) obj = raw as Record<string, unknown>;
    else if (typeof raw === "string") {
      try {
        obj = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        obj = {};
      }
    }
    const gov = obj.qaGovernance;
    return gov && typeof gov === "object" ? (gov as Record<string, unknown>) : {};
  }, [project?.settings]);
  const { currentUser, workspace } = useAppData();

  const [items, setItems] = useState<DocumentChecklistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [selectedScope, setSelectedScope] = useState<DocumentChecklistScope>(() => {
    const s = qaGovernance.defaultScope;
    return s === "cr_trd" || s === "adhoc_hotfix" || s === "external_app" ? s : "new_project";
  });

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  // Add / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<DocumentChecklistItem | null>(null);
  const [docName, setDocName] = useState("");
  const [category, setCategory] = useState<string>("A. Perencanaan");
  const [isMandatory, setIsMandatory] = useState(true);
  const [status, setStatus] = useState<DocumentChecklistStatus>("Pending");
  const [picName, setPicName] = useState("");
  const [docUrl, setDocUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete confirm
  const [deletingItem, setDeletingItem] = useState<DocumentChecklistItem | null>(null);

  // Security Testing Outlook modal
  const [secModalOpen, setSecModalOpen] = useState(false);
  const [secTo, setSecTo] = useState("");
  const [secProjectLabel, setSecProjectLabel] = useState("");
  const [secLinksText, setSecLinksText] = useState("");
  const [secExtraNotes, setSecExtraNotes] = useState("");
  const [secCopied, setSecCopied] = useState(false);

  const normalizedSecProject = useMemo(() => {
    const raw = (secProjectLabel || projectName || "Project").trim();
    return /^project\b/i.test(raw) ? raw : `Project ${raw}`;
  }, [secProjectLabel, projectName]);

  const secEmailSubject = useMemo(
    () => `Permohonan Security Testing - ${normalizedSecProject}`,
    [normalizedSecProject]
  );

  const secEmailBody = useMemo(() => {
    const links = secLinksText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const linkBlock = links.length > 0 ? links.join("\n") : "-";
    const extra = secExtraNotes.trim();
    return [
      "Dear Tim Security,",
      "",
      `Sehubungan dengan pengembangan ${normalizedSecProject}, kami mohon bantuan Tim Security untuk melakukan Security Testing terhadap aplikasi tersebut sebelum aplikasi digunakan lebih lanjut.`,
      "Berikut kami sampaikan informasi yang diperlukan untuk pelaksanaan pengujian:",
      "",
      "Link :",
      linkBlock,
      ...(extra ? ["", extra] : []),
      "",
      "Apabila terdapat dokumen atau informasi tambahan yang perlu kami lengkapi, mohon dapat diinformasikan kepada kami.",
      "Demikian kami sampaikan. Atas perhatian dan kerjasamanya, kami ucapkan terima kasih.",
    ].join("\n");
  }, [normalizedSecProject, secLinksText, secExtraNotes]);

  function openSecurityModal() {
    setSecProjectLabel((prev) => prev || projectName || "");
    const projEmail = typeof qaGovernance.securityTeamEmail === "string" ? qaGovernance.securityTeamEmail : "";
    let wsEmail = "";
    const wsRaw = workspace?.settings;
    try {
      const wsObj = typeof wsRaw === "string" ? JSON.parse(wsRaw) : wsRaw;
      if (wsObj && typeof wsObj === "object" && typeof (wsObj as Record<string, any>).qaOperations?.securityTeamEmail === "string") {
        wsEmail = (wsObj as Record<string, any>).qaOperations.securityTeamEmail;
      }
    } catch {
      // ignore
    }
    const defTo = projEmail || wsEmail;
    const defUrls = typeof qaGovernance.securityTargetUrls === "string" ? qaGovernance.securityTargetUrls : "";
    if (defTo && !secTo) setSecTo(defTo);
    if (defUrls && !secLinksText) setSecLinksText(defUrls);
    setSecCopied(false);
    setSecModalOpen(true);
  }
  const [deleting, setDeleting] = useState(false);

  // Load template confirm
  const [confirmSeedScope, setConfirmSeedScope] = useState<DocumentChecklistScope | null>(null);

  const loadChecklist = useCallback(async () => {
    try {
      const res = await listDocumentChecklist(projectId);
      setItems(res.list ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load document checklist.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    listDocumentChecklist(projectId)
      .then((res) => {
        if (!cancelled) {
          setItems(res.list ?? []);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load document checklist.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const openCreateModal = () => {
    setEditingItem(null);
    setDocName("");
    setCategory("A. Perencanaan");
    setIsMandatory(true);
    setStatus("Pending");
    setPicName("");
    setDocUrl("");
    setNotes("");
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (item: DocumentChecklistItem) => {
    setEditingItem(item);
    setDocName(item.docName);
    setCategory(item.category || "QA");
    setIsMandatory(item.isMandatory);
    setStatus(item.status);
    setPicName(item.picName || "");
    setDocUrl(item.docUrl || "");
    setNotes(item.notes || "");
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docName.trim()) {
      setFormError("Document name is required.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      if (editingItem) {
        await updateDocumentChecklistItem(projectId, editingItem.id, {
          docName: docName.trim(),
          category,
          isMandatory,
          status,
          picName: picName.trim(),
          docUrl: docUrl.trim(),
          notes: notes.trim(),
        });
      } else {
        await createDocumentChecklistItem(projectId, {
          docName: docName.trim(),
          category,
          isMandatory,
          status,
          picName: picName.trim(),
          docUrl: docUrl.trim(),
          notes: notes.trim(),
        });
      }
      setModalOpen(false);
      await loadChecklist();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to save checklist item.");
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatusChange = async (item: DocumentChecklistItem, nextStatus: DocumentChecklistStatus) => {
    const prev = items;
    setItems((list) => list.map((x) => (x.id === item.id ? { ...x, status: nextStatus } : x)));
    try {
      const updated = await updateDocumentChecklistItem(projectId, item.id, { status: nextStatus });
      setItems((list) => list.map((x) => (x.id === item.id ? { ...x, ...updated } : x)));
    } catch (err) {
      setItems(prev);
      setError(err instanceof Error ? err.message : "Failed to update status.");
    }
  };

  const handleQuickMandatoryChange = async (item: DocumentChecklistItem, nextMandatory: boolean) => {
    const prev = items;
    setItems((list) => list.map((x) => (x.id === item.id ? { ...x, isMandatory: nextMandatory } : x)));
    try {
      const updated = await updateDocumentChecklistItem(projectId, item.id, { isMandatory: nextMandatory });
      setItems((list) => list.map((x) => (x.id === item.id ? { ...x, ...updated } : x)));
    } catch (err) {
      setItems(prev);
      setError(err instanceof Error ? err.message : "Failed to update requirement.");
    }
  };

  const handleSeedDefaults = async (scope: DocumentChecklistScope = selectedScope) => {
    setSeeding(true);
    setError(null);
    try {
      await seedDefaultDocumentChecklist(projectId, scope);
      await loadChecklist();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load template.");
    } finally {
      setSeeding(false);
    }
  };

  const confirmDelete = async () => {
    if (!deletingItem) return;
    setDeleting(true);
    try {
      await deleteDocumentChecklistItem(projectId, deletingItem.id);
      setDeletingItem(null);
      await loadChecklist();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete document item.");
    } finally {
      setDeleting(false);
    }
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter && item.category !== categoryFilter) return false;
      if (statusFilter && item.status !== statusFilter) return false;
      if (
        q &&
        !item.docName.toLowerCase().includes(q) &&
        !item.category.toLowerCase().includes(q) &&
        !item.picName.toLowerCase().includes(q) &&
        !item.notes.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, search, categoryFilter, statusFilter]);

  const readyCount = items.filter((i) => i.status === "Ready").length;
  const pendingCount = items.filter((i) => i.status === "Pending" || i.status === "In Progress").length;
  const mandatoryItems = items.filter((i) => i.isMandatory);
  const mandatoryReady = mandatoryItems.filter(
    (i) => i.status === "Ready" || i.status === "Not Applicable"
  );
  const mandatoryPct =
    mandatoryItems.length > 0 ? Math.round((mandatoryReady.length / mandatoryItems.length) * 100) : 0;
  const isDeployReady = mandatoryItems.length > 0 && mandatoryReady.length === mandatoryItems.length;

  if (loading) {
    return <DocumentChecklistSkeleton />;
  }

  return (
    <StandardPageLayout
      className="animate-enter"
      header={
        <PageHeader
          title="Document Checklist"
          subtitle="Pre-deploy documentation readiness checklist before Komite Deploy."
          breadcrumb={
            <Breadcrumbs
              items={[
                { label: "Projects", href: "/projects" },
                { label: projectName || "Project", href: `/projects/${projectId}/dashboard` },
                { label: "Document Checklist" },
              ]}
            />
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                onClick={openSecurityModal}
              >
                <IconMail size={15} stroke={1.75} />
                Request Security (Outlook)
              </Button>
              <Button
                variant="secondary"
                disabled={items.length === 0 || exportingPdf}
                onClick={async () => {
                  setExportingPdf(true);
                  setError(null);
                  try {
                    await downloadDocumentChecklistPdf(projectId);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Failed to download PDF.");
                  } finally {
                    setExportingPdf(false);
                  }
                }}
              >
                {exportingPdf ? <IconLoader2 size={15} className="animate-spin" /> : <IconPrinter size={15} stroke={1.75} />}
                Download PDF
              </Button>
              <Button variant="primary" onClick={openCreateModal}>
                <IconPlus size={15} stroke={2} />
                Add Document
              </Button>
            </div>
          }
        />
      }
    >
      {/* Readiness Banner & Stats */}
      {items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div
            className={`inline-flex items-center gap-2.5 rounded-lg border px-3.5 py-2 text-[13px] font-semibold transition-colors duration-[var(--motion-base)] ease-[var(--ease-out)] ${isDeployReady
                ? "border-[var(--success-foreground,#15803D)]/30 bg-[var(--success-soft,#DCFCE7)] text-[var(--success-foreground,#15803D)]"
                : "border-[var(--warning-foreground,#B45309)]/30 bg-[var(--warning-soft,#FEF3C7)] text-[var(--warning-foreground,#B45309)]"
              }`}
          >
            <IconClipboardCheck size={17} stroke={2} />
            {isDeployReady
              ? `Ready for Komite Deploy (${mandatoryReady.length}/${mandatoryItems.length} mandatory complete)`
              : `Not Ready for Deploy — ${mandatoryItems.length - mandatoryReady.length} mandatory document(s) pending`}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-[54px] min-w-[76px] flex-col justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-center">
              <div className="text-base font-semibold leading-tight tabular-nums text-[var(--foreground)]">{items.length}</div>
              <div className="mt-0.5 text-[10px] uppercase tracking-wide text-[var(--muted-soft)]">Total</div>
            </div>
            <div className="flex h-[54px] min-w-[76px] flex-col justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-center">
              <div className="text-base font-semibold leading-tight tabular-nums text-[var(--success-foreground)]">{readyCount}</div>
              <div className="mt-0.5 text-[10px] uppercase tracking-wide text-[var(--muted-soft)]">Ready</div>
            </div>
            <div className="flex h-[54px] min-w-[76px] flex-col justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-center">
              <div className="text-base font-semibold leading-tight tabular-nums text-[var(--warning-foreground)]">{pendingCount}</div>
              <div className="mt-0.5 text-[10px] uppercase tracking-wide text-[var(--muted-soft)]">Pending</div>
            </div>
            <div className="flex h-[54px] min-w-[144px] flex-col justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3">
              <div className="mb-1.5 flex items-baseline justify-between gap-2">
                <span className="text-[10px] uppercase tracking-wide text-[var(--muted-soft)]">Mandatory</span>
                <span className="text-sm font-semibold leading-none tabular-nums text-[var(--foreground)]">{mandatoryPct}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-tertiary)]">
                <div
                  className="h-full origin-left rounded-full bg-[var(--success)] transition-[width] duration-[var(--motion-base)] ease-[var(--ease-out)]"
                  style={{ width: `${mandatoryPct}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </div>
      )}

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-8">
          <div className="text-center">
            <IconClipboardCheck size={40} stroke={1.3} className="mx-auto text-[var(--muted-soft)]" />
            <h2 className="mt-3 text-base font-semibold text-[var(--foreground)]">Pilih Scope Project untuk Template Dokumen</h2>
            <p className="mx-auto mt-1.5 max-w-xl text-sm text-[var(--muted)]">
              Setiap scope memiliki kebutuhan dokumen yang berbeda sebelum Komite Deploy. Pilih scope project di bawah untuk mengisi daftar checklist otomatis, atau tambah dokumen manual.
            </p>
          </div>

          <div className="mx-auto mt-6 grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2">
            {PROJECT_SCOPES.map((sc) => {
              const active = selectedScope === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => setSelectedScope(sc.id)}
                  className={`cursor-pointer rounded-xl border p-4 text-left transition-[border-color,background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.98] ${active
                      ? "border-[var(--brand-primary)] bg-[var(--brand-soft)]/50 ring-1 ring-[var(--brand-primary)]"
                      : "border-[var(--border)] bg-[var(--background)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-secondary)]/50"
                    }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13.5px] font-semibold text-[var(--foreground)]">{sc.label}</span>
                    <span className="rounded-full bg-[var(--surface-secondary)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--muted)]">
                      {sc.badge}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--muted)]">{sc.description}</p>
                </button>
              );
            })}
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <Button variant="primary" onClick={() => setConfirmSeedScope(selectedScope)} disabled={seeding}>
              {seeding ? <IconLoader2 size={15} className="animate-spin" /> : <IconSparkles size={15} />}
              Load Template ({PROJECT_SCOPES.find((s) => s.id === selectedScope)?.label})
            </Button>
            <Button variant="secondary" onClick={openCreateModal}>
              <IconPlus size={15} />
              Add Custom Document
            </Button>
          </div>
        </div>
      ) : (
        <>
          {/* Filter bar */}
          <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap">
            <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
              <IconSearch
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-soft)]"
              />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search document, PIC, notes…"
                className="pl-9 text-[13px]"
              />
            </div>
            <div className="w-52 shrink-0">
              <Select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="text-[13px]"
              >
                <option value="">All Fases</option>
                {DOC_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </Select>
            </div>
            <div className="w-40 shrink-0">
              <Select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="text-[13px]"
              >
                <option value="">All Statuses</option>
                {DOC_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </Select>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <div className="w-48 shrink-0">
                <Select
                  aria-label="Template scope"
                  value={selectedScope}
                  onChange={(e) => setSelectedScope(e.target.value as DocumentChecklistScope)}
                  className="text-[12.5px]"
                >
                  {PROJECT_SCOPES.map((sc) => (
                    <option key={sc.id} value={sc.id}>
                      {sc.label}
                    </option>
                  ))}
                </Select>
              </div>
              <Button variant="secondary" size="sm" onClick={() => setConfirmSeedScope(selectedScope)} disabled={seeding}>
                {seeding ? <IconLoader2 size={14} className="animate-spin" /> : <IconSparkles size={14} />}
                Load Template
              </Button>
            </div>
          </div>

          {/* Checklist table */}
          <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-soft)]">
                  <th className="w-10 px-3 py-2.5 text-center">No</th>
                  <th className="w-12 px-3 py-2.5 text-center">Done</th>
                  <th className="w-[180px] px-3.5 py-2.5">Fase</th>
                  <th className="min-w-[230px] px-3.5 py-2.5">Dokumen</th>
                  <th className="w-[165px] px-3.5 py-2.5">Pemilik / PIC</th>
                  <th className="w-[100px] px-3.5 py-2.5">Req.</th>
                  <th className="w-[135px] px-3.5 py-2.5">Status</th>
                  <th className="w-[68px] px-3 py-2.5 text-center">Link</th>
                  <th className="w-[80px] px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredItems.map((item, idx) => {
                  const isReady = item.status === "Ready";
                  return (
                    <tr key={item.id} className="transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/30">
                      <td className="px-3 py-2.5 text-center align-top font-mono text-xs text-[var(--muted-soft)]">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-2.5 text-center align-top">
                        <button
                          type="button"
                          onClick={() => void handleQuickStatusChange(item, isReady ? "Pending" : "Ready")}
                          aria-label={isReady ? `Mark ${item.docName} as Pending` : `Mark ${item.docName} as Ready`}
                          className={`inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded border transition-[background-color,border-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.95] ${isReady
                              ? "border-[var(--success-foreground,#15803D)] bg-[var(--success-foreground,#15803D)] text-white"
                              : "border-[var(--border-strong)] bg-[var(--background)] hover:border-[var(--brand-primary)]"
                            }`}
                        >
                          {isReady && <IconCheck size={13} stroke={2.5} />}
                        </button>
                      </td>
                      <td className="px-3.5 py-2.5 align-top">
                        <span className="inline-flex rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] px-2 py-0.5 text-[11px] font-medium text-[var(--foreground)]">
                          {item.category}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 align-top">
                        <div className="font-medium text-[var(--foreground)]">
                          {item.docName}
                        </div>
                        {item.notes && (
                          <p className="mt-0.5 text-xs text-[var(--muted)]">{item.notes}</p>
                        )}
                        {item.checkedByName && item.status === "Ready" && (
                          <p className="mt-0.5 text-[11px] text-[var(--muted-soft)]">
                            Verified by {item.checkedByName}
                            {item.checkedAt ? ` · ${formatDate(item.checkedAt)}` : ""}
                          </p>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 align-top text-xs text-[var(--foreground)]">
                        {item.picName || <span className="text-[var(--muted)] opacity-40">—</span>}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2 align-top">
                        <select
                          aria-label={`Requirement type for ${item.docName}`}
                          value={item.isMandatory ? "mandatory" : "optional"}
                          onChange={(e) =>
                            void handleQuickMandatoryChange(item, e.target.value === "mandatory")
                          }
                          className={`min-h-[44px] sm:min-h-0 sm:h-7 cursor-pointer rounded border px-2 text-[12px] font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${item.isMandatory
                              ? "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400"
                              : "border-[var(--border)] bg-[var(--surface-tertiary)] text-[var(--muted)]"
                            }`}
                        >
                          <option value="mandatory" className="bg-[var(--background)] text-[var(--foreground)]">
                            Mandatory
                          </option>
                          <option value="optional" className="bg-[var(--background)] text-[var(--foreground)]">
                            Optional
                          </option>
                        </select>
                      </td>
                      <td className="px-3.5 py-2 align-top">
                        <select
                          value={item.status}
                          onChange={(e) =>
                            void handleQuickStatusChange(item, e.target.value as DocumentChecklistStatus)
                          }
                          className={`min-h-[44px] sm:min-h-0 sm:h-7 w-full cursor-pointer rounded border px-2 text-[12px] font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${statusStyle(
                            item.status
                          )}`}
                        >
                          {DOC_STATUSES.map((s) => (
                            <option key={s} value={s} className="bg-[var(--background)] text-[var(--foreground)]">
                              {s}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2.5 text-center align-top">
                        {item.docUrl ? (
                          <a
                            href={item.docUrl}
                            target="_blank"
                            rel="noreferrer"
                            title={item.docUrl}
                            className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:h-7 sm:w-7 items-center justify-center rounded border border-[var(--border)] text-[var(--accent-light)] transition-[border-color,background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:border-[var(--brand-primary)] hover:bg-[var(--brand-soft)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                          >
                            <IconExternalLink size={14} />
                          </a>
                        ) : (
                          <span className="text-xs text-[var(--muted)] opacity-35">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right align-top">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            title="Edit document item"
                            className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:h-7 sm:w-7 cursor-pointer items-center justify-center rounded text-[var(--muted)] transition-[background-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--brand-soft)] hover:text-[var(--accent-light)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                          >
                            <IconEdit size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingItem(item)}
                            title="Delete document item"
                            className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:h-7 sm:w-7 cursor-pointer items-center justify-center rounded text-[var(--muted)] transition-[background-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--error-soft,#FEE2E2)] hover:text-[var(--error-foreground,#B91C1C)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                          >
                            <IconTrash size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredItems.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-sm text-[var(--muted)]">
                      No documents match your current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Add / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingItem ? "Edit Document Checklist Item" : "Add Document to Checklist"}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
              {formError}
            </div>
          )}

          <Field>
            <FieldLabel>Document Name *</FieldLabel>
            <Input
              required
              value={docName}
              onChange={(e) => setDocName(e.target.value)}
              placeholder="e.g. UAT Sign-off / Berita Acara"
              autoFocus
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>Fase</FieldLabel>
              <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                {DOC_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </Select>
            </Field>
            <Field>
              <FieldLabel>Status</FieldLabel>
              <Select value={status} onChange={(e) => setStatus(e.target.value as DocumentChecklistStatus)}>
                {DOC_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>Pemilik / PIC</FieldLabel>
              <Input
                value={picName}
                onChange={(e) => setPicName(e.target.value)}
                placeholder="e.g. Quality Assurance / Product Owner"
              />
            </Field>
            <Field>
              <FieldLabel>Document Link (URL)</FieldLabel>
              <Input
                type="url"
                value={docUrl}
                onChange={(e) => setDocUrl(e.target.value)}
                placeholder="https://drive.google.com/..."
              />
            </Field>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--foreground)]">
            <input
              type="checkbox"
              checked={isMandatory}
              onChange={(e) => setIsMandatory(e.target.checked)}
              className="h-4 w-4 accent-[var(--brand-primary)]"
            />
            Mandatory for Komite Deploy
          </label>

          <Field>
            <FieldLabel>Notes (optional)</FieldLabel>
            <Textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan kelengkapan atau nomor dokumen..."
            />
          </Field>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : editingItem ? "Save Changes" : "Add Document"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={secModalOpen}
        onClose={() => setSecModalOpen(false)}
        title="Request Security Testing (Outlook)"
        className="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>Nama Project</FieldLabel>
              <Input
                value={secProjectLabel}
                onChange={(e) => setSecProjectLabel(e.target.value)}
                placeholder="Contoh: CR Subrogation PARI"
              />
            </Field>
            <Field>
              <FieldLabel>Email Tim Security (Opsional)</FieldLabel>
              <Input
                value={secTo}
                onChange={(e) => setSecTo(e.target.value)}
                placeholder="Kosongkan untuk pilih langsung di Outlook"
              />
            </Field>
          </div>

          <Field>
            <FieldLabel>Daftar Link Aplikasi yang Diuji (1 link per baris)</FieldLabel>
            <Textarea
              rows={4}
              value={secLinksText}
              onChange={(e) => setSecLinksText(e.target.value)}
              placeholder={"https://dev-app-brisurf.brins.co.id/Informasi/infoClaimSubro\nhttps://dev-app-brisurf.brins.co.id/subrovalidation/pari"}
            />
          </Field>

          <Field>
            <FieldLabel>Informasi Tambahan / Catatan (Opsional)</FieldLabel>
            <Input
              value={secExtraNotes}
              onChange={(e) => setSecExtraNotes(e.target.value)}
              placeholder="Contoh: Akun/environment testing tersedia di dokumen TRD terlampir"
            />
          </Field>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)] p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[var(--foreground)]">Preview Email</span>
              <span className="text-[var(--muted)]">Subject: {secEmailSubject}</span>
            </div>
            <pre className="max-h-52 overflow-y-auto whitespace-pre-wrap rounded border border-[var(--border)] bg-[var(--surface)] p-3 font-sans text-xs leading-relaxed text-[var(--foreground)]">
              {secEmailBody}
            </pre>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-3">
            <Button
              type="button"
              variant="secondary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(`Subject: ${secEmailSubject}\n\n${secEmailBody}`);
                  setSecCopied(true);
                  setTimeout(() => setSecCopied(false), 2500);
                } catch {
                  // ignore clipboard fallback
                }
              }}
            >
              {secCopied ? <IconCheck size={15} /> : <IconCopy size={15} />}
              {secCopied ? "Tersalin!" : "Copy Teks Email"}
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                const to = secTo.trim();
                const mailtoUrl = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(secEmailSubject)}&body=${encodeURIComponent(secEmailBody)}`;
                window.location.href = mailtoUrl;
              }}
            >
              <IconMail size={15} />
              Buka di Outlook
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        open={deletingItem !== null}
        title="Delete document item?"
        message={`"${deletingItem?.docName ?? ""}" will be removed from this project's deploy checklist.`}
        confirmLabel="Delete"
        loading={deleting}
        loadingLabel="Deleting…"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeletingItem(null)}
      />

      <ConfirmModal
        open={confirmSeedScope !== null}
        title="Load template dokumen?"
        message={(() => {
          const meta = PROJECT_SCOPES.find((s) => s.id === confirmSeedScope);
          return `Template "${meta?.label ?? ""}" (${meta?.badge ?? ""}) akan ditambahkan ke checklist project ini. Item yang sudah ada tidak akan tertimpa.`;
        })()}
        confirmLabel="Ya, Load Template"
        loading={seeding}
        loadingLabel="Memuat template…"
        onConfirm={async () => {
          if (!confirmSeedScope) return;
          const scopeToLoad = confirmSeedScope;
          await handleSeedDefaults(scopeToLoad);
          setConfirmSeedScope(null);
        }}
        onCancel={() => {
          if (!seeding) setConfirmSeedScope(null);
        }}
      />
    </StandardPageLayout>
  );
}
