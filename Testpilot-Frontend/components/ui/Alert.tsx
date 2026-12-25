import type { HTMLAttributes, ReactNode } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import {
  IconAlertCircle,
  IconAlertTriangle,
  IconCircleCheck,
  IconInfoCircle,
} from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";

const alertVariants = cva(
  "flex items-start gap-2.5 rounded-[8px] px-3.5 py-2.5 text-[13px] leading-5",
  {
    variants: {
      variant: {
        default: "shadow-card bg-[var(--card)] text-[var(--card-foreground)]",
        info: "shadow-badge bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
        success: "shadow-badge bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300",
        warning: "shadow-badge bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
        destructive: "shadow-badge bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface AlertProps
  extends HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof alertVariants> {
  icon?: ReactNode;
  hideIcon?: boolean;
}

function defaultIcon(variant: AlertProps["variant"]) {
  switch (variant) {
    case "success":
      return <IconCircleCheck size={15} stroke={1.8} className="mt-[2px] shrink-0" aria-hidden="true" />;
    case "warning":
      return <IconAlertTriangle size={15} stroke={1.8} className="mt-[2px] shrink-0" aria-hidden="true" />;
    case "destructive":
      return <IconAlertCircle size={15} stroke={1.8} className="mt-[2px] shrink-0" aria-hidden="true" />;
    case "info":
    default:
      return <IconInfoCircle size={15} stroke={1.8} className="mt-[2px] shrink-0" aria-hidden="true" />;
  }
}

export { alertVariants };

export function Alert({
  variant = "default",
  icon,
  hideIcon = false,
  className,
  children,
  ...props
}: AlertProps) {
  return (
    <div
      role={variant === "destructive" ? "alert" : "status"}
      data-slot="alert"
      className={cx(alertVariants({ variant }), className)}
      {...props}
    >
      {!hideIcon && (icon ?? defaultIcon(variant))}
      <div className="min-w-0 flex-1 space-y-0.5">{children}</div>
    </div>
  );
}

export function AlertTitle({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="alert-title" className={cx("font-medium leading-5", className)} {...props} />;
}

export function AlertDescription({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="alert-description"
      className={cx("text-[12.5px] leading-5 opacity-90 text-pretty", className)}
      {...props}
    />
  );
}
