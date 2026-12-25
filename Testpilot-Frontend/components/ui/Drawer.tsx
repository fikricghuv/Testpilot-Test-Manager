"use client";

import type { ReactNode } from "react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { IconX } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";
import { DIALOG_ENTER, DRAWER_TRANSITION, POPUP_EXIT } from "@/lib/motion";

type DrawerProps = {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  /** Rendered in the header, between the title and the close button — e.g. a Share icon button. */
  headerExtra?: ReactNode;
  children: ReactNode;
  className?: string;
};

export default function Drawer({ open, onClose, title, headerExtra, children, className }: DrawerProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: DIALOG_ENTER }}
          exit={{ opacity: 0, transition: POPUP_EXIT }}
          className="fixed inset-0 z-50 flex justify-end bg-[var(--overlay-backdrop)] backdrop-blur-[2px]"
          onClick={onClose}
        >
          <motion.div
            role="presentation"
            data-slot="sheet-content"
            initial={{ x: "100%" }}
            animate={{ x: 0, transition: DRAWER_TRANSITION }}
            exit={{ x: "100%", transition: DRAWER_TRANSITION }}
            className={cx(
              "shadow-modal flex h-full w-full flex-col bg-[var(--popover)] text-[var(--popover-foreground)]",
              className === undefined ? "max-w-[480px]" : className,
            )}
            onClick={(event) => event.stopPropagation()}
          >
            {title ? (
              <div className="flex shrink-0 items-start justify-between gap-3 border-b-[0.5px] border-[var(--border)] px-5 py-3.5">
                <div className="min-w-0 flex-1">{title}</div>
                {headerExtra && <div className="flex shrink-0 items-center">{headerExtra}</div>}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close panel"
                  className="hit-area flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] active:scale-[0.95]"
                >
                  <IconX size={16} stroke={1.75} />
                </button>
              </div>
            ) : null}
            <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
