"use client";

import { cx } from "@/components/ui/cx";

export type AuthMode = "password" | "otp";

type AuthModeToggleProps = {
  mode: AuthMode;
  onChange: (mode: AuthMode) => void;
  disabled?: boolean;
};

export function AuthModeToggle({ mode, onChange, disabled }: AuthModeToggleProps) {
  const isOtp = mode === "otp";
  return (
    <div
      role="tablist"
      aria-label="Metode masuk"
      className="relative mb-6 flex border-b border-[var(--border)]"
    >
      <span
        aria-hidden="true"
        className={cx(
          "pointer-events-none absolute -bottom-px left-0 h-[2px] w-1/2 bg-[var(--status-pass-dot)] transition-transform duration-200 ease-[var(--ease-out)]",
          isOtp ? "translate-x-full" : "translate-x-0",
        )}
      />
      {(
        [
          { value: "password", label: "Password" },
          { value: "otp", label: "Kode email" },
        ] as const
      ).map((option) => {
        const active = mode === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={cx(
              "flex-1 cursor-pointer pb-2.5 text-[13px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-pass-dot)] disabled:cursor-not-allowed disabled:opacity-60",
              active
                ? "text-[var(--foreground)]"
                : "text-[var(--muted)] hover:text-[var(--foreground)]",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
