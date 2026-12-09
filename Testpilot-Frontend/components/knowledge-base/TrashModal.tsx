"use client";

import { useCallback, useEffect, useState } from "react";
import { IconFile, IconFileText, IconFolder, IconRestore, IconTrash } from "@tabler/icons-react";
import {
  listKnowledgeTrash,
  permanentDeleteKnowledgeDocument,
  permanentDeleteKnowledgeFile,
  permanentDeleteKnowledgeFolder,
  restoreKnowledgeDocument,
  restoreKnowledgeFile,
  restoreKnowledgeFolder,
  type KnowledgeTrashItem,
} from "@/lib/api";
import { Button, ConfirmModal, Modal } from "@/components/ui";
import { formatDateTime } from "@/lib/date";

export default function TrashModal({
  open,
  onClose,
  projectId,
  onRestored,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  onRestored: () => void | Promise<void>;
}) {
  const [items, setItems] = useState<KnowledgeTrashItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmPermanent, setConfirmPermanent] = useState<KnowledgeTrashItem | null>(null);

  const loadTrash = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await listKnowledgeTrash(projectId);
      setItems(res.list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load trash.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (open) {
      queueMicrotask(() => {
        void loadTrash();
      });
    }
  }, [open, loadTrash]);

  const itemName = (item: KnowledgeTrashItem) =>
    item.type === "folder"
      ? item.name || "Untitled folder"
      : item.type === "document"
        ? item.title || "Untitled document"
        : item.originalFileName || "Untitled file";

  const handleRestore = async (item: KnowledgeTrashItem) => {
    setBusyId(item.id);
    setError(null);
    try {
      if (item.type === "folder") await restoreKnowledgeFolder(projectId, item.id);
      else if (item.type === "document") await restoreKnowledgeDocument(projectId, item.id);
      else await restoreKnowledgeFile(projectId, item.id);
      await loadTrash();
      await onRestored();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to restore item.");
    } finally {
      setBusyId(null);
    }
  };

  const handlePermanentDelete = async (item: KnowledgeTrashItem) => {
    setBusyId(item.id);
    setError(null);
    try {
      if (item.type === "folder") await permanentDeleteKnowledgeFolder(projectId, item.id);
      else if (item.type === "document") await permanentDeleteKnowledgeDocument(projectId, item.id);
      else await permanentDeleteKnowledgeFile(projectId, item.id);
      setConfirmPermanent(null);
      await loadTrash();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to permanently delete item.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <Modal open={open} onClose={onClose} title="Trash">
        <div className="space-y-3">
          <p className="text-[13px] text-[var(--muted)]">
            Restore deleted folders, documents, or files back into the Knowledge Base, or delete them permanently.
          </p>
          {error && (
            <div className="rounded-lg border border-[var(--error)]/30 bg-[var(--error-soft)] px-3 py-2 text-[12px] text-[var(--error-foreground)]">
              {error}
            </div>
          )}
          <div className="max-h-[380px] overflow-y-auto rounded-lg border border-[var(--border)]">
            {loading ? (
              <p className="p-4 text-center text-[13px] text-[var(--muted-soft)]">Loading trash…</p>
            ) : items.length === 0 ? (
              <p className="p-6 text-center text-[13px] text-[var(--muted-soft)]">Trash is empty.</p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {items.map((item) => {
                  const name = itemName(item);
                  const isBusy = busyId === item.id;
                  return (
                    <li key={`${item.type}-${item.id}`} className="flex items-center justify-between gap-3 px-3 py-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        {item.type === "folder" ? (
                          <IconFolder size={16} className="shrink-0 text-[var(--accent-light)]" />
                        ) : item.type === "document" ? (
                          <IconFileText size={16} className="shrink-0 text-[var(--info)]" />
                        ) : (
                          <IconFile size={16} className="shrink-0 text-[var(--muted)]" />
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium text-[var(--foreground)]">{name}</p>
                          <p className="text-[11px] text-[var(--muted-soft)]">
                            {item.type} · Deleted {formatDateTime(item.deletedAt || item.updatedAt)}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={isBusy}
                          onClick={() => void handleRestore(item)}
                          title="Restore"
                        >
                          <IconRestore size={14} />
                          Restore
                        </Button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmPermanent(item)}
                          title="Delete permanently"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--border)] text-[var(--error-foreground)] transition-colors hover:bg-[var(--error-soft)] disabled:opacity-50"
                        >
                          <IconTrash size={14} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div className="flex justify-end pt-1">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        open={Boolean(confirmPermanent)}
        title="Delete permanently"
        message={
          confirmPermanent
            ? `Permanently delete "${itemName(confirmPermanent)}"? This cannot be undone.`
            : ""
        }
        confirmLabel="Delete permanently"
        confirmVariant="destructive"
        loading={Boolean(confirmPermanent && busyId === confirmPermanent.id)}
        loadingLabel="Deleting…"
        onConfirm={() => {
          if (confirmPermanent) void handlePermanentDelete(confirmPermanent);
        }}
        onCancel={() => {
          if (!busyId) setConfirmPermanent(null);
        }}
      />
    </>
  );
}
