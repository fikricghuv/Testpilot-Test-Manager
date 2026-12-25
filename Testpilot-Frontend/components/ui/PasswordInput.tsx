"use client";

import { forwardRef, useState } from "react";
import { IconEye, IconEyeOff } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";
import type { InputProps } from "@/components/ui/Input";

const PasswordInput = forwardRef<HTMLInputElement, InputProps>(function PasswordInput(
  { className, ...props },
  ref,
) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <input
        ref={ref}
        type={visible ? "text" : "password"}
        className={cx(
          "field-surface h-8 w-full rounded-[var(--radius-control)] px-3 pr-9 text-[13px] font-medium text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/70",
          "focus:outline-none",
          "disabled:cursor-not-allowed disabled:opacity-60",
          className,
        )}
        {...props}
      />
      <button
        type="button"
        onClick={() => setVisible((value) => !value)}
        tabIndex={-1}
        aria-label={visible ? "Hide password" : "Show password"}
        className="hit-area absolute right-2 top-1/2 -translate-y-1/2 rounded-[4px] p-0.5 text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)]"
      >
        {visible ? <IconEyeOff size={16} stroke={1.6} /> : <IconEye size={16} stroke={1.6} />}
      </button>
    </div>
  );
});

export default PasswordInput;
