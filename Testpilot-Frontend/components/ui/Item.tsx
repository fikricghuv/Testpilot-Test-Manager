import type { HTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

export interface ItemProps extends HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
}

export function Item({ interactive = false, className, ...props }: ItemProps) {
  return (
    <div
      data-slot="item"
      className={cx(
        "flex items-center gap-3 rounded-[8px] px-3 py-2.5 text-[13px] transition-colors duration-150 ease-[var(--ease-out)]",
        interactive && "cursor-pointer hover:bg-[var(--accent)]",
        className,
      )}
      {...props}
    />
  );
}

export function ItemMedia({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="item-media"
      className={cx("flex shrink-0 items-center justify-center text-[var(--muted-foreground)]", className)}
      {...props}
    />
  );
}

export function ItemContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="item-content" className={cx("min-w-0 flex-1 space-y-0.5", className)} {...props} />;
}

export function ItemTitle({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="item-title"
      className={cx("truncate text-[13px] font-medium leading-5 text-[var(--foreground)]", className)}
      {...props}
    />
  );
}

export function ItemDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      data-slot="item-description"
      className={cx("truncate text-[12px] font-medium leading-4 text-[var(--muted-foreground)]", className)}
      {...props}
    />
  );
}

export function ItemActions({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div data-slot="item-actions" className={cx("flex shrink-0 items-center gap-1.5", className)} {...props} />
  );
}
