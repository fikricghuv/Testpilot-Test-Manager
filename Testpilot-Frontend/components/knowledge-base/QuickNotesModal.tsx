"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { JSONContent } from "@tiptap/react";
import { IconExternalLink, IconFileText, IconNotes, IconPlus, IconSearch, IconX } from "@tabler/icons-react";
import {
  createKnowledgeDocument,
  getKnowledgeDocument,
  getKnowledgeFolderTree,
  listKnowledgeDocuments,
  updateKnowledgeDocument,
  type KnowledgeDocument,
  type KnowledgeFolderTreeNode,
} from "@/lib/api";
import { useAppData } from "@/components/app/AppDataProvider";
import { flattenFolders } from "@/components/knowledge-base/FolderTree";
import RichTextEditor from "@/components/knowledge-base/RichTextEditor";
import { Button, Input } from "@/components/ui";
import { formatDate } from "@/lib/date";

const DOC_TYPES = [
  { value: "general", label: "General Note" },
  { value: "requirement_note", label: "Requirement / Flow" },
  { value: "test_data_note", label: "Test Data / Rumus" },
  { value: "api_note", label: "API Note" },
  { value: "release_note", label: "Release Note" },
];

export default function QuickNotesModal({
  open,
  onClose,
  activeProjectId,
}: {
  open: boolean;
  onClose: () => void;
  activeProjectId: string | null;
}) {
  const { projects } = useAppData();
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [tree, setTree] = useState<KnowledgeFolderTreeNode | null>(null);
  const [docs, setDocs] = useState<KnowledgeDocument[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [filterText, setFilterText] = useState("");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [folderId, setFolderId] = useState("");
  const [documentType, setDocumentType] = useState("general");
  const [contentJson, setContentJson] = useState<JSONContent | null>(null);
  const [contentHtml, setContentHtml] = useState<string>("");
  const [contentText, setContentText] = useState<string>("");
  const [editorResetKey, setEditorResetKey] = useState(0);

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => {
      if (activeProjectId && projects.some((p) => p.id === activeProjectId)) {
        setSelectedProjectId(activeProjectId);
      } else if (!selectedProjectId && projects.length > 0) {
        setSelectedProjectId(projects[0].id);
      }
    });
  }, [open, activeProjectId, projects, selectedProjectId]);

  const flatFolders = useMemo(() => (tree ? flattenFolders(tree) : []), [tree]);

  const startNewNote = useCallback(
    (rootId?: string) => {
      setEditingId(null);
      setTitle("");
      setDocumentType("general");
      setContentJson({ type: "doc", content: [{ type: "paragraph" }] });
      setContentHtml("<p></p>");
      setContentText("");
      setFolderId(rootId || tree?.id || "");
      setEditorResetKey((k) => k + 1);
      setStatusMsg(null);
      setError(null);
    },
    [tree?.id]
  );

  const loadProjectNotes = useCallback(async (projectId: string) => {
    if (!projectId) return;
    setLoadingList(true);
    setError(null);
    try {
      const [folderTree, docRes] = await Promise.all([
        getKnowledgeFolderTree(projectId),
        listKnowledgeDocuments(projectId),
      ]);
      setTree(folderTree);
      setDocs(docRes.list.filter((d) => d.title !== "Zyra AI Memory" && d.title !== "Asisten QA Memory"));
      setFolderId((prev) => prev || folderTree.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load notes.");
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !selectedProjectId) return;
    queueMicrotask(() => {
      void loadProjectNotes(selectedProjectId);
    });
  }, [open, selectedProjectId, loadProjectNotes]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const openExistingNote = async (docId: string) => {
    if (!selectedProjectId) return;
    setError(null);
    setStatusMsg(null);
    try {
      const full = await getKnowledgeDocument(selectedProjectId, docId);
      setEditingId(full.id);
      setTitle(full.title);
      setFolderId(full.folderId);
      setDocumentType(full.documentType || "general");
      setContentJson((full.contentJson as JSONContent) || null);
      setContentHtml(full.contentHtml || "<p></p>");
      setContentText(full.contentText || "");
      setEditorResetKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open note.");
    }
  };

  const handleSave = async () => {
    if (!selectedProjectId) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Please enter a note title.");
      return;
    }
    const targetFolderId = folderId || tree?.id;
    if (!targetFolderId) {
      setError("No target folder found.");
      return;
    }
    setSaving(true);
    setError(null);
    setStatusMsg(null);
    try {
      if (editingId) {
        const updated = await updateKnowledgeDocument(selectedProjectId, editingId, {
          title: trimmedTitle,
          documentType,
          contentJson,
          contentHtml,
          contentText,
        });
        setDocs((prev) => prev.map((d) => (d.id === updated.id ? { ...d, ...updated } : d)));
        setStatusMsg("Saved to Knowledge Base");
      } else {
        const created = await createKnowledgeDocument(selectedProjectId, {
          folderId: targetFolderId,
          title: trimmedTitle,
          documentType,
          contentJson,
          contentHtml,
          contentText,
        });
        setEditingId(created.id);
        setDocs((prev) => [created, ...prev]);
        setStatusMsg("Note created in Knowledge Base");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save note.");
    } finally {
      setSaving(false);
    }
  };

  const filteredDocs = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return docs.slice(0, 30);
    return docs
      .filter((d) => d.title.toLowerCase().includes(q) || (d.contentText || "").toLowerCase().includes(q))
      .slice(0, 30);
  }, [docs, filterText]);

  if (!open) return null;

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4 backdrop-blur-sm animate-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick Notes"
        className="flex h-[min(85vh,720px)] w-full max-w-5xl flex-col overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--surface-overlay)] shadow-[var(--shadow-elevated)] animate-modal-scale"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <IconNotes size={18} className="text-[var(--accent-light)]" />
            <h2 className="text-[15px] font-semibold text-[var(--foreground)]">Quick Notes</h2>
            {projects.length > 0 && (
              <select
                aria-label="Select project"
                value={selectedProjectId}
                onChange={(e) => {
                  setSelectedProjectId(e.target.value);
                  startNewNote();
                }}
                className="ml-2 h-8 rounded-[6px] border border-[var(--border)] bg-[var(--surface-secondary)] px-2.5 text-[12px] font-medium text-[var(--foreground)] focus:border-[var(--brand-primary)] focus:outline-none"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.key})
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex items-center gap-2">
            {selectedProjectId && (
              <Link
                href={
                  editingId
                    ? `/projects/${selectedProjectId}/knowledge-base/documents/${editingId}`
                    : `/projects/${selectedProjectId}/knowledge-base`
                }
                onClick={onClose}
                className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border)] px-2.5 text-[12px] font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-secondary)] hover:text-[var(--foreground)]"
              >
                <IconExternalLink size={13} />
                Open in Knowledge Base
              </Link>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Quick Notes"
              className="flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--muted)] hover:bg-[var(--surface-secondary)] hover:text-[var(--foreground)]"
            >
              <IconX size={16} />
            </button>
          </div>
        </div>

        {/* Body */}
        {projects.length === 0 ? (
          <div className="flex flex-1 items-center justify-center p-8 text-sm text-[var(--muted)]">
            Create or join a project first to save notes to its Knowledge Base.
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            {/* Left sidebar: recent notes */}
            <div className="flex w-full shrink-0 flex-col border-b border-[var(--border)] bg-[var(--surface-secondary)]/40 md:w-64 md:border-b-0 md:border-r">
              <div className="flex items-center gap-1.5 border-b border-[var(--border)] p-2.5">
                <div className="relative flex-1">
                  <IconSearch size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-soft)]" />
                  <input
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                    placeholder="Filter notes…"
                    className="h-8 w-full rounded-[6px] border border-[var(--border)] bg-[var(--surface)] pl-7 pr-2 text-[12px] text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                </div>
                <Button size="sm" onClick={() => startNewNote()} title="New note">
                  <IconPlus size={14} />
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                {loadingList ? (
                  <p className="px-2 py-3 text-[12px] text-[var(--muted-soft)]">Loading notes…</p>
                ) : filteredDocs.length === 0 ? (
                  <p className="px-2 py-3 text-[12px] text-[var(--muted-soft)]">No notes yet. Write your first note on the right.</p>
                ) : (
                  filteredDocs.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => void openExistingNote(d.id)}
                      className={`mb-0.5 flex w-full items-start gap-2 rounded-[6px] px-2.5 py-2 text-left transition-colors ${
                        editingId === d.id
                          ? "bg-[var(--brand-soft)] text-[var(--foreground)]"
                          : "text-[var(--muted)] hover:bg-[var(--surface-secondary)] hover:text-[var(--foreground)]"
                      }`}
                    >
                      <IconFileText size={14} className="mt-0.5 shrink-0 text-[var(--info)]" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12px] font-medium text-[var(--foreground)]">{d.title}</div>
                        <div className="text-[11px] text-[var(--muted-soft)]">{formatDate(d.updatedAt)}</div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Right editor */}
            <div className="flex min-h-0 flex-1 flex-col p-4">
              <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <Input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Note title (e.g. Rumus Premi, Flow Claim UI)…"
                    className="w-full"
                  />
                </div>
                <div className="flex gap-2">
                  <select
                    aria-label="Folder"
                    value={folderId}
                    onChange={(e) => setFolderId(e.target.value)}
                    disabled={Boolean(editingId)}
                    className="h-9 min-w-0 flex-1 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 text-[12px] text-[var(--foreground)] disabled:opacity-60"
                  >
                    {flatFolders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Note type"
                    value={documentType}
                    onChange={(e) => setDocumentType(e.target.value)}
                    className="h-9 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 text-[12px] text-[var(--foreground)]"
                  >
                    {DOC_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto">
                <RichTextEditor
                  contentJson={contentJson}
                  contentHtml={contentHtml}
                  resetKey={editorResetKey}
                  onUpdate={({ json, html, text }) => {
                    setContentJson(json);
                    setContentHtml(html);
                    setContentText(text);
                  }}
                />
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
                <div className="text-[12px]">
                  {error && <span className="text-[var(--error-foreground)]">{error}</span>}
                  {!error && statusMsg && <span className="text-[var(--success)]">{statusMsg}</span>}
                </div>
                <div className="flex items-center gap-2">
                  {editingId && (
                    <Button variant="secondary" onClick={() => startNewNote()}>
                      New Note
                    </Button>
                  )}
                  <Button onClick={() => void handleSave()} disabled={saving}>
                    {saving ? "Saving…" : editingId ? "Update Note" : "Save Note"}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
