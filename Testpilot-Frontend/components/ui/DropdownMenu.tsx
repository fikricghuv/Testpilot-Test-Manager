"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import { cx } from "@/components/ui/cx";
import { POPUP_ENTER, POPUP_EXIT } from "@/lib/motion";

const DropdownMenuContext = createContext<{ close: () => void } | null>(null);

export interface DropdownMenuProps {
  trigger: ReactNode;
  children: ReactNode;
  align?: "start" | "end";
  className?: string;
}

export function DropdownMenu({
  trigger,
  children,
  align = "end",
  className,
}: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onOutside(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <DropdownMenuContext.Provider value={{ close: () => setOpen(false) }}>
      <div ref={rootRef} data-slot="dropdown-menu" className="relative inline-flex">
        <div
          role="button"
          tabIndex={0}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setOpen((v) => !v);
            }
          }}
          className="inline-flex"
        >
          {trigger}
        </div>
        <AnimatePresence>
          {open && (
            <motion.div
              role="menu"
              data-slot="dropdown-menu-content"
              initial={{ opacity: 0, scale: 0.97, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0, transition: POPUP_ENTER }}
              exit={{ opacity: 0, scale: 0.97, y: -4, transition: POPUP_EXIT }}
              style={{ transformOrigin: align === "end" ? "top right" : "top left" }}
              className={cx(
                "shadow-menu absolute top-[calc(100%+4px)] z-40 min-w-[180px] rounded-[8px] bg-[var(--popover)] p-1 text-[var(--popover-foreground)]",
                align === "end" ? "right-0" : "left-0",
                className,
              )}
            >
              {children}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </DropdownMenuContext.Provider>
  );
}

export interface DropdownMenuItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  destructive?: boolean;
  shortcut?: ReactNode;
}

export function DropdownMenuItem({
  destructive = false,
  shortcut,
  className,
  onClick,
  children,
  ...props
}: DropdownMenuItemProps) {
  const ctx = useContext(DropdownMenuContext);

  return (
    <button
      type="button"
      role="menuitem"
      onClick={(e) => {
        onClick?.(e);
        ctx?.close();
      }}
      className={cx(
        "flex w-full cursor-pointer items-center justify-between gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-45",
        destructive
          ? "text-[var(--destructive)] hover:bg-[var(--error-soft)]"
          : "text-[var(--popover-foreground)] hover:bg-[var(--accent)]",
        className,
      )}
      {...props}
    >
      <span className="inline-flex min-w-0 flex-1 items-center gap-2 truncate">{children}</span>
      {shortcut && <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground)]">{shortcut}</span>}
    </button>
  );
}

export function DropdownMenuLabel({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cx("px-2.5 py-1 text-[11px] font-medium tracking-[0.02em] text-[var(--muted-foreground)]", className)}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({ className }: { className?: string }) {
  return <div role="separator" className={cx("my-1 h-[0.5px] bg-[var(--border)]", className)} />;
}
