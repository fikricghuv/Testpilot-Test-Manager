"use client";

import type { ButtonHTMLAttributes } from "react";
import { motion } from "motion/react";
import { cx } from "@/components/ui/cx";
import { SPRING_KNOB } from "@/lib/motion";

export interface SwitchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  size?: "sm" | "md";
}

export default function Switch({
  checked,
  onCheckedChange,
  size = "md",
  disabled,
  className,
  ...props
}: SwitchProps) {
  const isSm = size === "sm";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onCheckedChange(!checked);
      }}
      className={cx(
        "hit-area relative inline-flex shrink-0 cursor-pointer items-center rounded-full p-0.5",
        "transition-colors duration-200 ease-[var(--ease-out)] active:scale-[0.96]",
        "focus-visible:outline-2 focus-visible:outline-[var(--ring)] focus-visible:outline-offset-2",
        "disabled:cursor-not-allowed disabled:opacity-45",
        checked
          ? "justify-end bg-[var(--primary)]"
          : "justify-start bg-[var(--muted-surface)] shadow-[inset_0_0_0_0.5px_rgb(0_0_0_/_0.08)] dark:shadow-[inset_0_0_0_0.5px_rgb(255_255_255_/_0.1)]",
        isSm ? "h-[18px] w-8" : "h-5 w-9",
        className,
      )}
      {...props}
    >
      <motion.span
        layout
        transition={SPRING_KNOB}
        aria-hidden="true"
        className={cx(
          "shadow-button pointer-events-none block rounded-full bg-white dark:bg-[#fcfcfc]",
          isSm ? "h-3.5 w-3.5" : "h-4 w-4",
        )}
      />
    </button>
  );
}
