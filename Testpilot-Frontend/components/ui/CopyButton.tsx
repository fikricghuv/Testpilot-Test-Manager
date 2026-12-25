"use client";

import { useState, type ComponentType } from "react";
import { AnimatePresence, motion } from "motion/react";
import { IconCheck, IconCopy } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";
import { EASE_OUT } from "@/lib/motion";

type IconComponent = ComponentType<{ size?: number; stroke?: number }>;

export type CopyButtonProps = {
  value: string;
  label?: string;
  copiedLabel?: string;
  iconOnly?: boolean;
  size?: "sm" | "md";
  variant?: "subtle" | "secondary";
  className?: string;
  /** Resting-state icon, e.g. a share glyph instead of the default copy icon. */
  icon?: IconComponent;
};

export default function CopyButton({
  value,
  label = "Copy",
  copiedLabel = "Copied",
  iconOnly = false,
  size = "sm",
  variant = "secondary",
  className,
  icon: Icon = IconCopy,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = value;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  }

  const iconSize = size === "sm" ? 13 : 15;

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={iconOnly ? (copied ? copiedLabel : label) : undefined}
      className={cx(
        "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-[6px] font-medium whitespace-nowrap transition-[background-color,box-shadow,color,transform] duration-150 ease-[var(--ease-out)] focus:outline-none focus-visible:outline-2 focus-visible:outline-[var(--ring)] focus-visible:outline-offset-2 active:scale-[0.95]",
        variant === "secondary"
          ? "shadow-button bg-[var(--secondary)] text-[var(--secondary-foreground)] hover:bg-[var(--accent)]"
          : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
        size === "sm" ? "h-7 px-2.5 text-[11px] tracking-[0.01em]" : "h-8 px-3 text-[13px]",
        iconOnly && "w-7 px-0",
        iconOnly && size === "md" && "w-8",
        className,
      )}
    >
      <span className="relative inline-flex items-center justify-center">
        <AnimatePresence mode="popLayout" initial={false}>
          {copied ? (
            <motion.span
              key="check"
              initial={{ opacity: 0, scale: 0.65, filter: "blur(2px)" }}
              animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
              exit={{ opacity: 0, scale: 0.65, filter: "blur(2px)" }}
              transition={{ duration: 0.14, ease: EASE_OUT }}
              className="inline-flex text-[var(--status-pass-text)]"
            >
              <IconCheck size={iconSize} stroke={2.2} />
            </motion.span>
          ) : (
            <motion.span
              key="copy"
              initial={{ opacity: 0, scale: 0.65, filter: "blur(2px)" }}
              animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
              exit={{ opacity: 0, scale: 0.65, filter: "blur(2px)" }}
              transition={{ duration: 0.14, ease: EASE_OUT }}
              className="inline-flex"
            >
              <Icon size={iconSize} stroke={1.9} />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
      {!iconOnly && (copied ? copiedLabel : label)}
    </button>
  );
}
