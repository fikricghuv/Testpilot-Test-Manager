import type { HTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      data-slot="kbd"
      className={cx(
        "shadow-button inline-flex h-5 min-w-5 items-center justify-center rounded-[4px] bg-[var(--card)] px-1 font-mono text-[10px] font-medium leading-none tracking-[0.02em] text-[var(--muted-foreground)] select-none dark:bg-[var(--secondary)]",
        className,
      )}
      {...props}
    />
  );
}
