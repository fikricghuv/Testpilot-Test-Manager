"use client";

import { TabsList, TabsTrigger } from "@/components/ui";

export type AuthMode = "password" | "otp";

type AuthModeToggleProps = {
  mode: AuthMode;
  onChange: (mode: AuthMode) => void;
  disabled?: boolean;
};

export function AuthModeToggle({ mode, onChange, disabled }: AuthModeToggleProps) {
  return (
    <TabsList aria-label="Metode masuk" className="mb-6 flex w-full">
      {(
        [
          { value: "password", label: "Password" },
          { value: "otp", label: "Kode email" },
        ] as const
      ).map((option) => (
        <TabsTrigger
          key={option.value}
          active={mode === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className="flex-1"
        >
          {option.label}
        </TabsTrigger>
      ))}
    </TabsList>
  );
}
