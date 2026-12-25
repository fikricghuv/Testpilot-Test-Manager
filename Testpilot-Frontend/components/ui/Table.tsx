import type {
  HTMLAttributes,
  TableHTMLAttributes,
  TdHTMLAttributes,
  ThHTMLAttributes,
} from "react";
import { cx } from "@/components/ui/cx";

export function Table({ className, ...props }: TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div
      data-slot="table-container"
      className="shadow-table relative w-full overflow-x-auto rounded-[8px] border-[0.5px] border-[var(--border)] bg-[var(--card)]"
    >
      <table
        data-slot="table"
        className={cx("w-full caption-bottom border-collapse text-[13px]", className)}
        {...props}
      />
    </div>
  );
}

export function TableHeader({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead
      data-slot="table-header"
      className={cx("[&_tr]:border-b-[0.5px] [&_tr]:border-[var(--border)]", className)}
      {...props}
    />
  );
}

export function TableBody({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <tbody
      data-slot="table-body"
      className={cx("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  );
}

export function TableFooter({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cx(
        "border-t-[0.5px] border-[var(--border)] bg-[var(--muted-surface)]/40 font-medium [&>tr]:last:border-b-0",
        className,
      )}
      {...props}
    />
  );
}

export function TableRow({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      data-slot="table-row"
      className={cx(
        "border-b-[0.5px] border-[var(--border)]/70 transition-colors duration-100 hover:bg-[var(--accent)] data-[state=selected]:bg-[var(--accent)]",
        className,
      )}
      {...props}
    />
  );
}

export function TableHead({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      data-slot="table-head"
      className={cx(
        "h-9 px-3 text-left align-middle text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--muted-foreground)] whitespace-nowrap",
        className,
      )}
      {...props}
    />
  );
}

export function TableCell({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      data-slot="table-cell"
      className={cx(
        "px-3 py-2.5 align-middle text-[13px] font-medium tabular-nums text-[var(--foreground)]",
        className,
      )}
      {...props}
    />
  );
}

export function TableCaption({ className, ...props }: HTMLAttributes<HTMLTableCaptionElement>) {
  return (
    <caption
      data-slot="table-caption"
      className={cx("mt-3 text-[12px] text-[var(--muted-foreground)]", className)}
      {...props}
    />
  );
}
