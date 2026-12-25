"use client";

import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";

type ConfirmModalProps = {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: "destructive" | "primary";
  loading?: boolean;
  // What the confirm button says while `loading` — defaults to the original "Removing…" so every
  // existing caller renders exactly as before.
  loadingLabel?: string;
  // Shown under the message; lets a caller keep the dialog open on a failed confirm and say why,
  // with the confirm button left enabled to retry.
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * A shared Yes/No confirmation dialog for destructive actions — styled like the rest of the app
 * (Modal + Button) instead of the browser's native window.confirm(), which can't be themed and
 * looks out of place next to everything else here.
 */
export default function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  confirmVariant = "destructive",
  loading = false,
  loadingLabel = "Removing…",
  error = null,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  return (
    <Modal
      open={open}
      onClose={() => {
        if (!loading) onCancel();
      }}
      title={title}
    >
      <div className="space-y-4">
        <p className="text-[13px] leading-5 text-pretty text-[var(--muted-foreground)]">{message}</p>
        {error && <p role="alert" className="text-[12px] text-[var(--destructive)]">{error}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={confirmVariant === "destructive" ? "destructiveSolid" : "primary"}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? loadingLabel : confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
