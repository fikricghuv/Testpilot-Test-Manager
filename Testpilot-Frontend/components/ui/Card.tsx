import type { HTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="card" className={cx("testpilot-card text-[var(--card-foreground)]", className)} {...props} />;
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="card-header" className={cx("mb-4 flex items-start justify-between gap-3", className)} {...props} />;
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 data-slot="card-title" className={cx("text-[16px] font-medium leading-6 text-balance text-[var(--card-foreground)]", className)} {...props} />;
}

export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="card-content" className={cx("text-[13px] leading-5 text-pretty text-[var(--muted-foreground)]", className)} {...props} />;
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="card-footer" className={cx("mt-4 flex items-center justify-end gap-2", className)} {...props} />;
}
