import type { HTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cx } from "@/components/ui/cx";

const badgeVariants = cva(
  "shadow-badge inline-flex h-5 max-w-full items-center gap-1 rounded-full px-2 text-[11px] font-medium leading-4 tracking-[0.02em] whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "bg-[var(--primary)] text-[var(--primary-foreground)]",
        secondary: "bg-[var(--muted-surface)] text-[var(--foreground)]",
        outline: "bg-[var(--card)] text-[var(--foreground)]",
        success: "bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300",
        warning: "bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
        info: "bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
        destructive: "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300",
      },
    },
    defaultVariants: {
      variant: "secondary",
    },
  },
);

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export { badgeVariants };

export default function Badge({ variant = "secondary", className, ...props }: BadgeProps) {
  return (
    <span
      data-slot="badge"
      className={cx(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}
