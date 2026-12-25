"use client";

import { useState, type ButtonHTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cx } from "@/components/ui/cx";

const toggleVariants = cva(
  [
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] font-medium",
    "transition-[background-color,box-shadow,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96]",
    "focus-visible:outline-2 focus-visible:outline-[var(--ring)] focus-visible:outline-offset-2",
    "cursor-pointer disabled:cursor-not-allowed disabled:opacity-45",
  ],
  {
    variants: {
      variant: {
        default:
          "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] data-[state=on]:bg-[var(--muted-surface)] data-[state=on]:text-[var(--foreground)]",
        outline:
          "shadow-button bg-[var(--secondary)] text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] data-[state=on]:bg-[var(--primary)] data-[state=on]:text-[var(--primary-foreground)] data-[state=on]:shadow-primary",
      },
      size: {
        xs: "h-6 px-2 text-[11px]",
        sm: "h-7 px-2.5 text-[12px]",
        md: "h-8 px-3 text-[13px]",
        lg: "h-9 px-3.5 text-[13px]",
        icon: "h-8 w-8 p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "md",
    },
  },
);

export interface ToggleProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange">,
    VariantProps<typeof toggleVariants> {
  pressed?: boolean;
  defaultPressed?: boolean;
  onPressedChange?: (pressed: boolean) => void;
}

export { toggleVariants };

export default function Toggle({
  pressed,
  defaultPressed = false,
  onPressedChange,
  variant = "default",
  size = "md",
  className,
  onClick,
  ...props
}: ToggleProps) {
  const [internalPressed, setInternalPressed] = useState(defaultPressed);
  const isControlled = pressed !== undefined;
  const isOn = isControlled ? pressed : internalPressed;

  return (
    <button
      type="button"
      aria-pressed={isOn}
      data-slot="toggle"
      data-state={isOn ? "on" : "off"}
      onClick={(e) => {
        const next = !isOn;
        if (!isControlled) setInternalPressed(next);
        onPressedChange?.(next);
        onClick?.(e);
      }}
      className={cx(toggleVariants({ variant, size }), className)}
      {...props}
    />
  );
}
