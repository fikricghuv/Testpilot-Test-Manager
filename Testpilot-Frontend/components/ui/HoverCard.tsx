"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { cx } from "@/components/ui/cx";
import { POPUP_ENTER, POPUP_EXIT } from "@/lib/motion";

export interface HoverCardProps {
  trigger: ReactNode;
  children: ReactNode;
  openDelay?: number;
  closeDelay?: number;
  align?: "start" | "center" | "end";
  className?: string;
}

const ALIGN_CLASSES = {
  start: "left-0",
  center: "left-1/2 -translate-x-1/2",
  end: "right-0",
} as const;

export function HoverCard({
  trigger,
  children,
  openDelay = 180,
  closeDelay = 140,
  align = "center",
  className,
}: HoverCardProps) {
  const [open, setOpen] = useState(false);
  const timerRef = useRef<number | null>(null);

  function schedule(next: boolean, delay: number) {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setOpen(next), delay);
  }

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <span
      data-slot="hover-card"
      className="relative inline-flex"
      onMouseEnter={() => schedule(true, openDelay)}
      onMouseLeave={() => schedule(false, closeDelay)}
      onFocus={() => schedule(true, 60)}
      onBlur={() => schedule(false, closeDelay)}
    >
      {trigger}
      <AnimatePresence>
        {open && (
          <motion.div
            data-slot="hover-card-content"
            initial={{ opacity: 0, scale: 0.97, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: POPUP_ENTER }}
            exit={{ opacity: 0, scale: 0.97, y: -4, transition: POPUP_EXIT }}
            style={{ transformOrigin: `top ${align === "end" ? "right" : align === "center" ? "center" : "left"}` }}
            className={cx(
              "shadow-menu absolute top-[calc(100%+6px)] z-40 w-64 rounded-[8px] bg-[var(--popover)] p-3 text-[13px] text-[var(--popover-foreground)]",
              ALIGN_CLASSES[align],
              className,
            )}
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </span>
  );
}
