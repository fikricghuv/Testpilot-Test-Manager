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
  bulkDeleteDocumentChecklistItems,
  createDocumentChecklistItem,
  deleteDocumentChecklistItem,
  downloadDocumentChecklistPdf,
  getDocumentChecklistTemplates,
  listDocumentChecklist,
  seedDefaultDocumentChecklist,
  updateDocumentChecklistItem,
  type DocumentChecklistItem,
  type DocumentChecklistScope,
  type DocumentChecklistStatus,
  type DocumentChecklistTemplateItem,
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
  const { workspace } = useAppData();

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
      const qaOps =
        wsObj && typeof wsObj === "object"
          ? (wsObj as { qaOperations?: { securityTeamEmail?: unknown } }).qaOperations
          : undefined;
      if (typeof qaOps?.securityTeamEmail === "string") {
        wsEmail = qaOps.securityTeamEmail;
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

  // Bulk select, status update & delete
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkStatusValue, setBulkStatusValue] = useState<DocumentChecklistStatus>("Ready");
  const [bulkUpdatingStatus, setBulkUpdatingStatus] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // Load template preview & selection
  const [confirmSeedScope, setConfirmSeedScope] = useState<DocumentChecklistScope | null>(null);
  const [templateMap, setTemplateMap] = useState<Record<string, DocumentChecklistTemplateItem[]> | null>(null);
  const [templateLoading, setTemplateLoading] = useState(false);
  const [selectedTemplateDocs, setSelectedTemplateDocs] = useState<Set<string>>(() => new Set());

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

  const existingDocNameSet = useMemo(
    () => new Set(items.map((item) => item.docName.trim().toLowerCase())),
    [items]
  );

  const openTemplatePreview = async (scope: DocumentChecklistScope) => {
    setConfirmSeedScope(scope);
    let source = templateMap;
    if (!source) {
      setTemplateLoading(true);
      try {
        const res = await getDocumentChecklistTemplates(projectId);
        source = res.templates ?? {};
        setTemplateMap(source);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load template preview.");
        setConfirmSeedScope(null);
        return;
      } finally {
        setTemplateLoading(false);
      }
    }
    const list = source[scope] ?? [];
    const defaultSelected = new Set(
      list
        .filter((item) => !existingDocNameSet.has(item.docName.trim().toLowerCase()))
        .map((item) => item.docName)
    );
    setSelectedTemplateDocs(defaultSelected);
  };

  const handleSeedDefaults = async (
    scope: DocumentChecklistScope = selectedScope,
    selectedDocNames?: string[]
  ) => {
    setSeeding(true);
    setError(null);
    try {
      await seedDefaultDocumentChecklist(projectId, scope, selectedDocNames);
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
      setSelectedIds((prev) => {
        if (!prev.has(deletingItem.id)) return prev;
        const next = new Set(prev);
        next.delete(deletingItem.id);
        return next;
      });
      setDeletingItem(null);
      await loadChecklist();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete document item.");
    } finally {
      setDeleting(false);
    }
  };

  const handleBulkStatusUpdate = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkUpdatingStatus(true);
    setError(null);
    const idSet = new Set(ids);
    const prev = items;
    setItems((curr) =>
      curr.map((item) => (idSet.has(item.id) ? { ...item, status: bulkStatusValue } : item))
    );
    try {
      await Promise.all(
        ids.map((id) => updateDocumentChecklistItem(projectId, id, { status: bulkStatusValue }))
      );
      setSelectedIds(new Set());
      await loadChecklist();
    } catch (err) {
      setItems(prev);
      setError(err instanceof Error ? err.message : "Failed to update status for selected documents.");
    } finally {
      setBulkUpdatingStatus(false);
    }
  };

  const confirmBulkDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkDeleting(true);
    setError(null);
    try {
      await bulkDeleteDocumentChecklistItems(projectId, ids);
      setSelectedIds(new Set());
      setBulkDeleteOpen(false);
      await loadChecklist();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete selected document items.");
    } finally {
      setBulkDeleting(false);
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
            <div data-slot="card" className="shadow-card flex h-[54px] min-w-[76px] flex-col justify-center rounded-[8px] bg-[var(--card)] px-3 text-center tabular-nums">
              <div className="text-base font-semibold leading-tight tabular-nums text-[var(--foreground)]">{items.length}</div>
              <div className="mt-0.5 text-[10px] uppercase tracking-wide text-[var(--muted-soft)]">Total</div>
            </div>
            <div data-slot="card" className="shadow-card flex h-[54px] min-w-[76px] flex-col justify-center rounded-[8px] bg-[var(--card)] px-3 text-center tabular-nums">
              <div className="text-base font-semibold leading-tight tabular-nums text-[var(--success-foreground)]">{readyCount}</div>
              <div className="mt-0.5 text-[10px] uppercase tracking-wide text-[var(--muted-soft)]">Ready</div>
            </div>
            <div data-slot="card" className="shadow-card flex h-[54px] min-w-[76px] flex-col justify-center rounded-[8px] bg-[var(--card)] px-3 text-center tabular-nums">
              <div className="text-base font-semibold leading-tight tabular-nums text-[var(--warning-foreground)]">{pendingCount}</div>
              <div className="mt-0.5 text-[10px] uppercase tracking-wide text-[var(--muted-soft)]">Pending</div>
            </div>
            <div data-slot="card" className="shadow-card flex h-[54px] min-w-[144px] flex-col justify-center rounded-[8px] bg-[var(--card)] px-3 tabular-nums">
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
            <Button variant="primary" onClick={() => void openTemplatePreview(selectedScope)} disabled={seeding}>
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
              <Button variant="secondary" size="sm" onClick={() => void openTemplatePreview(selectedScope)} disabled={seeding}>
                {seeding ? <IconLoader2 size={14} className="animate-spin" /> : <IconSparkles size={14} />}
                Load Template
              </Button>
            </div>
          </div>

          {selectedIds.size > 0 && (
            <div data-slot="card" className="shadow-card flex flex-wrap items-center justify-between gap-3 rounded-[8px] bg-[var(--card)] px-3.5 py-2 text-[13px]">
              <div className="flex items-center gap-3">
                <span className="font-medium tabular-nums text-[var(--foreground)]">
                  {selectedIds.size} dokumen dipilih
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="cursor-pointer text-xs text-[var(--muted)] transition-colors hover:text-[var(--foreground)] hover:underline"
                >
                  Batal pilih
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <div className="w-[152px]">
                    <Select
                      aria-label="Bulk status target"
                      value={bulkStatusValue}
                      onChange={(e) => setBulkStatusValue(e.target.value as DocumentChecklistStatus)}
                      disabled={bulkUpdatingStatus || bulkDeleting}
                      className="text-[12.5px]"
                    >
                      {DOC_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleBulkStatusUpdate()}
                    disabled={bulkUpdatingStatus || bulkDeleting}
                  >
                    {bulkUpdatingStatus && <IconLoader2 size={14} className="animate-spin" />}
                    Ubah Status
                  </Button>
                </div>
                <span aria-hidden="true" className="h-4 w-px bg-[var(--border)]" />
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => setBulkDeleteOpen(true)}
                  disabled={bulkDeleting || bulkUpdatingStatus}
                >
                  <IconTrash size={14} />
                  Hapus ({selectedIds.size})
                </Button>
              </div>
            </div>
          )}

          {/* Checklist table */}
          <div data-slot="card" className="shadow-card overflow-x-auto rounded-[8px] bg-[var(--card)]">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-[11px] font-medium text-[var(--muted)]">
                  <th className="w-10 px-3 py-2.5 text-center">
                    <input
                      type="checkbox"
                      aria-label="Select all visible documents"
                      checked={filteredItems.length > 0 && filteredItems.every((item) => selectedIds.has(item.id))}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (checked) {
                            for (const item of filteredItems) next.add(item.id);
                          } else {
                            for (const item of filteredItems) next.delete(item.id);
                          }
                          return next;
                        });
                      }}
                      className="h-4 w-4 cursor-pointer accent-[var(--brand-primary)]"
                    />
                  </th>
                  <th className="w-10 px-2.5 py-2.5 text-center tabular-nums">No</th>
                  <th className="w-[180px] px-3.5 py-2.5">Fase</th>
                  <th className="min-w-[240px] px-3.5 py-2.5">Dokumen</th>
                  <th className="w-[165px] px-3.5 py-2.5">Pemilik / PIC</th>
                  <th className="w-[100px] px-3.5 py-2.5">Req.</th>
                  <th className="w-[140px] px-3.5 py-2.5">Status</th>
                  <th className="w-[64px] px-3 py-2.5 text-center">Link</th>
                  <th className="w-[80px] px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredItems.map((item, idx) => {
                  const isSelected = selectedIds.has(item.id);
                  return (
                    <tr
                      key={item.id}
                      className={`transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] ${
                        isSelected ? "bg-[var(--surface-secondary)]" : "hover:bg-[var(--surface-secondary)]/40"
                      }`}
                    >
                      <td className="px-3 py-2.5 text-center align-top">
                        <input
                          type="checkbox"
                          aria-label={`Select ${item.docName}`}
                          checked={isSelected}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (checked) next.add(item.id);
                              else next.delete(item.id);
                              return next;
                            });
                          }}
                          className="mt-0.5 h-4 w-4 cursor-pointer accent-[var(--brand-primary)]"
                        />
                      </td>
                      <td className="px-2.5 py-2.5 text-center align-top text-xs tabular-nums text-[var(--muted-soft)]">
                        {idx + 1}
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
        title="Hapus dokumen ini?"
        message={`Dokumen "${deletingItem?.docName ?? ""}" akan dihapus dari checklist project ini. File asli di luar checklist tidak ikut terhapus.`}
        confirmLabel="Ya, Hapus"
        cancelLabel="Batal"
        confirmVariant="destructive"
        loading={deleting}
        loadingLabel="Menghapus…"
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!deleting) setDeletingItem(null);
        }}
      />

      <Modal
        open={bulkDeleteOpen}
        onClose={() => {
          if (!bulkDeleting) setBulkDeleteOpen(false);
        }}
        title={`Konfirmasi hapus ${selectedIds.size} dokumen`}
        className="max-w-lg"
      >
        {(() => {
          const selectedItems = items.filter((item) => selectedIds.has(item.id));
          return (
            <div className="space-y-4">
              <p className="text-sm text-[var(--muted)]">
                Dokumen berikut akan dihapus dari checklist project ini. Tindakan ini tidak menghapus file asli di luar checklist.
              </p>
              <div className="max-h-56 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)]/30 p-3">
                <ul className="space-y-1.5 text-sm">
                  {selectedItems.map((item) => (
                    <li key={item.id} className="flex items-start justify-between gap-2">
                      <span className="font-medium text-[var(--foreground)]">{item.docName}</span>
                      <span className="shrink-0 text-[11px] text-[var(--muted-soft)]">{item.category}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={bulkDeleting}
                  onClick={() => setBulkDeleteOpen(false)}
                >
                  Batal
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={bulkDeleting || selectedIds.size === 0}
                  onClick={() => void confirmBulkDelete()}
                >
                  {bulkDeleting && <IconLoader2 size={14} className="animate-spin" />}
                  {bulkDeleting ? "Menghapus…" : `Ya, Hapus ${selectedIds.size} Dokumen`}
                </Button>
              </div>
            </div>
          );
        })()}
      </Modal>

      <Modal
        open={confirmSeedScope !== null}
        onClose={() => {
          if (!seeding) setConfirmSeedScope(null);
        }}
        title={(() => {
          const meta = PROJECT_SCOPES.find((s) => s.id === confirmSeedScope);
          return `Pilih dokumen dari template "${meta?.label ?? ""}"`;
        })()}
        className="max-w-2xl"
      >
        {(() => {
          const list = confirmSeedScope && templateMap ? templateMap[confirmSeedScope] ?? [] : [];
          const newItems = list.filter((t) => !existingDocNameSet.has(t.docName.trim().toLowerCase()));
          const grouped = new Map<string, DocumentChecklistTemplateItem[]>();
          for (const entry of list) {
            const group = grouped.get(entry.category) ?? [];
            group.push(entry);
            grouped.set(entry.category, group);
          }

          return (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
                <span>
                  Centang dokumen yang ingin ditambahkan. Item yang sudah ada otomatis dilewati.
                </span>
                {newItems.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedTemplateDocs(new Set(newItems.map((i) => i.docName)))}
                      className="cursor-pointer font-medium text-[var(--brand-primary)] hover:underline"
                    >
                      Pilih semua
                    </button>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => setSelectedTemplateDocs(new Set())}
                      className="cursor-pointer font-medium text-[var(--muted)] hover:text-[var(--foreground)] hover:underline"
                    >
                      Kosongkan
                    </button>
                  </div>
                )}
              </div>

              {templateLoading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-sm text-[var(--muted)]">
                  <IconLoader2 size={16} className="animate-spin" />
                  Memuat daftar dokumen template…
                </div>
              ) : (
                <div className="max-h-[50vh] space-y-4 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)]/30 p-3">
                  {Array.from(grouped.entries()).map(([category, groupItems]) => (
                    <div key={category}>
                      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-soft)]">
                        {category}
                      </p>
                      <div className="space-y-1">
                        {groupItems.map((entry) => {
                          const exists = existingDocNameSet.has(entry.docName.trim().toLowerCase());
                          const checked = selectedTemplateDocs.has(entry.docName);
                          return (
                            <label
                              key={entry.docName}
                              className={`flex items-start gap-2.5 rounded-md px-2 py-1.5 text-sm ${
                                exists
                                  ? "cursor-not-allowed opacity-55"
                                  : "cursor-pointer hover:bg-[var(--surface-secondary)]"
                              }`}
                            >
                              <input
                                type="checkbox"
                                disabled={exists || seeding}
                                checked={exists ? false : checked}
                                onChange={(e) => {
                                  const isChecked = e.target.checked;
                                  setSelectedTemplateDocs((prev) => {
                                    const next = new Set(prev);
                                    if (isChecked) next.add(entry.docName);
                                    else next.delete(entry.docName);
                                    return next;
                                  });
                                }}
                                className="mt-0.5 h-4 w-4 accent-[var(--brand-primary)]"
                              />
                              <span className="min-w-0 flex-1">
                                <span className="font-medium text-[var(--foreground)]">{entry.docName}</span>
                                <span className="ml-2 text-[11px] text-[var(--muted)]">
                                  {entry.picName}
                                  {entry.isMandatory ? " · Wajib" : " · Opsional"}
                                </span>
                                {exists && (
                                  <span className="ml-2 rounded bg-[var(--surface-secondary)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted-soft)]">
                                    Sudah ada
                                  </span>
                                )}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-xs text-[var(--muted)]">
                  {selectedTemplateDocs.size} dari {newItems.length} dokumen baru dipilih
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={seeding}
                    onClick={() => setConfirmSeedScope(null)}
                  >
                    Batal
                  </Button>
                  <Button
                    type="button"
                    disabled={seeding || templateLoading || selectedTemplateDocs.size === 0}
                    onClick={async () => {
                      if (!confirmSeedScope) return;
                      await handleSeedDefaults(confirmSeedScope, Array.from(selectedTemplateDocs));
                      setConfirmSeedScope(null);
                    }}
                  >
                    {seeding && <IconLoader2 size={14} className="animate-spin" />}
                    {seeding ? "Memuat…" : `Load ${selectedTemplateDocs.size} Dokumen`}
                  </Button>
                </div>
              </div>
            </div>
          );
        })()}
      </Modal>
    </StandardPageLayout>
  );
}
