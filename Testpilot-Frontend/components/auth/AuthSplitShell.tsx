import type { ReactNode } from "react";
import Link from "next/link";
import { IconBug, IconChecklist, IconClipboardList, IconPlayerPlay } from "@tabler/icons-react";
import { BrandLogo } from "@/components/BrandLogo";

const MODULES = [
  {
    icon: IconClipboardList,
    label: "Test Cases dan Suites",
    detail: "Susun skenario per fitur dan modul",
  },
  {
    icon: IconPlayerPlay,
    label: "Test Runs",
    detail: "Eksekusi dan rekam hasil per environment",
  },
  {
    icon: IconBug,
    label: "Bugs",
    detail: "Tautkan temuan langsung ke hasil uji",
  },
  {
    icon: IconChecklist,
    label: "Doc Checklist dan Release Readiness",
    detail: "Pastikan dokumen rilis lengkap sebelum tayang",
  },
] as const;

export function AuthSplitShell({ children }: { children: ReactNode }) {
  const year = new Date().getFullYear();

  return (
    <div className="flex min-h-screen w-full overflow-x-clip bg-[var(--background)] text-[var(--foreground)]">
      {/* Left panel: project Zinc surface + single Amber signature rule */}
      <aside className="hidden w-full max-w-[500px] shrink-0 flex-col justify-between border-r border-[var(--border)] bg-[var(--surface)] px-12 py-12 lg:flex xl:max-w-[560px] xl:px-14">
        <div className="flex items-center justify-between">
          <BrandLogo className="h-9 w-auto object-contain" />
        </div>

        <div className="my-auto py-10">
          <div className="auth-accent-line mb-6 h-[2px] w-10 rounded-full" aria-hidden="true" />
          <h1 className="min-w-0 break-words text-[34px] font-semibold leading-[1.12] tracking-[-0.03em] text-[var(--foreground)] xl:text-[38px]">
            Rilis lebih terkendali.
          </h1>
          <p className="mt-4 max-w-[380px] text-[15px] leading-[1.6] text-[var(--muted)]">
            Ruang kerja manajemen pengujian agar tim QA dapat bekerja rapi dari rencana hingga siap rilis.
          </p>

          <ul className="mt-10 divide-y divide-[var(--border)] border-y border-[var(--border)]">
            {MODULES.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.label} className="flex items-start gap-3.5 py-3.5">
                  <Icon
                    size={18}
                    stroke={1.5}
                    className="mt-0.5 shrink-0 text-[var(--status-pass-dot)]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium text-[var(--foreground)]">
                      {item.label}
                    </p>
                    <p className="mt-0.5 text-[12.5px] text-[var(--muted)]">
                      {item.detail}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="flex items-center justify-between text-[12px] text-[var(--muted)]">
          <span>© {year} RuangQA</span>
          <div className="flex items-center gap-4">
            <Link
              href="/privacy-policy"
              className="rounded-sm transition-colors hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-pass-dot)]"
            >
              Privasi
            </Link>
            <Link
              href="/terms-and-conditions"
              className="rounded-sm transition-colors hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-pass-dot)]"
            >
              Ketentuan
            </Link>
          </div>
        </div>
      </aside>

      {/* Right panel: calm centered auth form directly on canvas (no card-inside-card) */}
      <main className="flex flex-1 flex-col items-center justify-center px-6 py-12 sm:px-10">
        <div className="mb-10 lg:hidden">
          <BrandLogo className="h-9 w-auto object-contain" />
        </div>
        <div className="w-full max-w-[380px]">{children}</div>
        <div className="mt-10 flex items-center gap-4 text-[12px] text-[var(--muted)] lg:hidden">
          <span>© {year} RuangQA</span>
          <Link
            href="/privacy-policy"
            className="rounded-sm transition-colors hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-pass-dot)]"
          >
            Privasi
          </Link>
          <Link
            href="/terms-and-conditions"
            className="rounded-sm transition-colors hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-pass-dot)]"
          >
            Ketentuan
          </Link>
        </div>
      </main>
    </div>
  );
}
