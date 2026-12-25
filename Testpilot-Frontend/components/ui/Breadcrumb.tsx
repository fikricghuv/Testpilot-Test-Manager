import Link from "next/link";
import type { AnchorHTMLAttributes, HTMLAttributes, LiHTMLAttributes, ReactNode } from "react";
import { IconChevronRight, IconDots } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";

export function Breadcrumb({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <nav aria-label="Breadcrumb" data-slot="breadcrumb" className={className} {...props} />;
}

export function BreadcrumbList({ className, ...props }: HTMLAttributes<HTMLOListElement>) {
  return (
    <ol
      data-slot="breadcrumb-list"
      className={cx(
        "flex flex-wrap items-center gap-1.5 text-[12.5px] font-medium leading-5 text-[var(--muted-foreground)]",
        className,
      )}
      {...props}
    />
  );
}

export function BreadcrumbItem({ className, ...props }: LiHTMLAttributes<HTMLLIElement>) {
  return (
    <li
      data-slot="breadcrumb-item"
      className={cx("inline-flex items-center gap-1.5", className)}
      {...props}
    />
  );
}

export interface BreadcrumbLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
}

export function BreadcrumbLink({ href, className, children, ...props }: BreadcrumbLinkProps) {
  return (
    <Link
      href={href}
      data-slot="breadcrumb-link"
      className={cx(
        "text-[var(--muted-foreground)] transition-colors duration-150 hover:text-[var(--foreground)]",
        className,
      )}
      {...props}
    >
      {children}
    </Link>
  );
}

export function BreadcrumbPage({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      role="link"
      aria-disabled="true"
      aria-current="page"
      data-slot="breadcrumb-page"
      className={cx("font-medium text-[var(--foreground)]", className)}
      {...props}
    />
  );
}

export function BreadcrumbSeparator({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  return (
    <li
      role="presentation"
      aria-hidden="true"
      data-slot="breadcrumb-separator"
      className={cx("inline-flex items-center text-[var(--muted-foreground)]/70", className)}
    >
      {children ?? <IconChevronRight size={13} stroke={1.8} />}
    </li>
  );
}

export function BreadcrumbEllipsis({ className }: { className?: string }) {
  return (
    <span
      role="presentation"
      aria-hidden="true"
      data-slot="breadcrumb-ellipsis"
      className={cx("inline-flex h-5 w-5 items-center justify-center text-[var(--muted-foreground)]", className)}
    >
      <IconDots size={14} stroke={1.8} />
      <span className="sr-only">More</span>
    </span>
  );
}
