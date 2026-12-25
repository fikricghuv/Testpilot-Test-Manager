"use client";

import { useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { cx } from "@/components/ui/cx";
import { POPUP_ENTER, POPUP_EXIT } from "@/lib/motion";

export interface TooltipProps {
  content: ReactNode;
  children: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  className?: string;
}

const SIDE_CONFIG = {
  top: { className: "bottom-full left-1/2 -translate-x-1/2 mb-1.5", offset: { y: 3, x: 0 }, origin: "bottom center" },
  bottom: { className: "top-full left-1/2 -translate-x-1/2 mt-1.5", offset: { y: -3, x: 0 }, origin: "top center" },
  left: { className: "right-full top-1/2 -translate-y-1/2 mr-1.5", offset: { x: 3, y: 0 }, origin: "right center" },
  right: { className: "left-full top-1/2 -translate-y-1/2 ml-1.5", offset: { x: -3, y: 0 }, origin: "left center" },
} as const;

export function Tooltip({ content, children, side = "top", className }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const cfg = SIDE_CONFIG[side];

  return (
    <span
      className={cx("relative inline-flex", className)}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      <AnimatePresence>
        {open && content ? (
          <motion.span
            role="tooltip"
            initial={{ opacity: 0, scale: 0.95, ...cfg.offset }}
            animate={{ opacity: 1, scale: 1, x: 0, y: 0, transition: POPUP_ENTER }}
            exit={{ opacity: 0, scale: 0.95, ...cfg.offset, transition: POPUP_EXIT }}
            style={{ transformOrigin: cfg.origin }}
            className={cx(
              "pointer-events-none absolute z-[130] whitespace-nowrap rounded-[6px] bg-[var(--primary)] px-2 py-1 text-[11px] font-medium leading-4 tracking-[0.02em] text-[var(--primary-foreground)] shadow-menu",
              cfg.className,
            )}
          >
            {content}
          </motion.span>
        ) : null}
      </AnimatePresence>
    </span>
  );
}
