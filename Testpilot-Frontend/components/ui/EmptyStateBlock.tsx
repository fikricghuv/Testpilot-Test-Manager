import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";

type EmptyStateBlockProps = {
  title: string;
  description: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
};

export default function EmptyStateBlock({
  title,
  description,
  icon,
  action,
  className,
}: EmptyStateBlockProps) {
  return (
    <div data-slot="card" className={cx("shadow-card flex flex-col items-center rounded-[8px] bg-[var(--card)] px-6 py-10 text-center", className)}>
      {icon ? (
        <div className="mb-3.5 inline-flex rounded-[8px] bg-[var(--muted-surface)] p-2.5 text-[var(--muted-foreground)]">
          {icon}
        </div>
      ) : null}
      <p className="text-[16px] font-medium leading-6 text-balance text-[var(--foreground)]">{title}</p>
      <p className="mt-1.5 max-w-[420px] text-[13px] leading-5 text-pretty text-[var(--muted-foreground)]">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
