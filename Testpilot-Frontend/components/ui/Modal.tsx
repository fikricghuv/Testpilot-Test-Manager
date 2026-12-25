"use client";

import type { ReactNode } from "react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { cx } from "@/components/ui/cx";
import { DIALOG_ENTER, DIALOG_EXIT, POPUP_EXIT } from "@/lib/motion";

type ModalProps = {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  className?: string;
};

export default function Modal({ open, onClose, title, children, className }: ModalProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  /*
   * The app shell scrolls `main`, not `body`. Lock every scroller for the open
   * duration and keep overflow contained on the dialog body.
   */
  useEffect(() => {
    if (!open) return;
    const html = document.documentElement;
    const main = document.querySelector("main");
    const prev = {
      html: html.style.overflow,
      body: document.body.style.overflow,
      main: main instanceof HTMLElement ? main.style.overflow : "",
    };
    html.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    if (main instanceof HTMLElement) main.style.overflow = "hidden";
    return () => {
      html.style.overflow = prev.html;
      document.body.style.overflow = prev.body;
      if (main instanceof HTMLElement) main.style.overflow = prev.main;
    };
  }, [open]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: DIALOG_ENTER }}
          exit={{ opacity: 0, transition: POPUP_EXIT }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4 backdrop-blur-[2px]"
          onClick={onClose}
        >
          <motion.div
            role="presentation"
            data-slot="dialog-content"
            initial={{ opacity: 0, y: 14, scale: 0.97, filter: "blur(4px)" }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)", transition: DIALOG_ENTER }}
            exit={{ opacity: 0, y: 6, scale: 0.98, filter: "blur(2px)", transition: DIALOG_EXIT }}
            className={cx(
              "shadow-modal flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-hidden rounded-[8px] bg-[var(--popover)] text-[var(--popover-foreground)]",
              className === undefined ? "max-w-[560px]" : className,
            )}
            onClick={(event) => event.stopPropagation()}
          >
            {title ? (
              <h2 className="mb-0 shrink-0 px-5 pt-5 text-[16px] font-medium leading-6 text-balance text-[var(--foreground)]">
                {title}
              </h2>
            ) : null}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-3.5">
              {children}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
