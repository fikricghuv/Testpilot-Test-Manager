"use client";

import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, type PanInfo } from "motion/react";
import { cx } from "@/components/ui/cx";
import { DIALOG_ENTER, DRAWER_TRANSITION, POPUP_EXIT } from "@/lib/motion";

export interface BottomDrawerProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * Vega Drawer: rises from the bottom edge and drags closed cleanly.
 */
export function BottomDrawer({
  open,
  onClose,
  title,
  description,
  children,
  className,
}: BottomDrawerProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (typeof document === "undefined") return null;

  function handleDragEnd(_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) {
    if (info.offset.y > 90 || info.velocity.y > 400) {
      onClose();
    }
  }

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: DIALOG_ENTER }}
          exit={{ opacity: 0, transition: POPUP_EXIT }}
          className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--overlay-backdrop)] backdrop-blur-[2px]"
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            data-slot="drawer-content"
            initial={{ y: "100%" }}
            animate={{ y: 0, transition: DRAWER_TRANSITION }}
            exit={{ y: "100%", transition: DRAWER_TRANSITION }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.05, bottom: 0.6 }}
            onDragEnd={handleDragEnd}
            onClick={(e) => e.stopPropagation()}
            className={cx(
              "shadow-modal flex max-h-[85dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-[14px] bg-[var(--popover)] text-[var(--popover-foreground)]",
              className,
            )}
          >
            <div className="flex justify-center pb-1 pt-2.5">
              <span aria-hidden="true" className="h-1 w-9 rounded-full bg-[var(--border-strong)]" />
            </div>
            {(title || description) && (
              <div className="shrink-0 border-b-[0.5px] border-[var(--border)] px-5 pb-3 pt-2">
                {title && <h2 className="text-[16px] font-medium leading-6 text-[var(--foreground)]">{title}</h2>}
                {description && (
                  <p className="mt-0.5 text-[12.5px] leading-4 text-[var(--muted-foreground)]">{description}</p>
                )}
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
              {children}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
