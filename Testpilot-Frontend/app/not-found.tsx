import Link from "next/link";
import { BrandLogo } from "@/components/BrandLogo";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col justify-between bg-[var(--background)] px-6 py-8 text-[var(--foreground)] sm:px-12 sm:py-10">
      <header>
        <Link
          href="/dashboard"
          aria-label="RuangQA Home"
          className="inline-flex rounded-[6px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--accent-light)]"
        >
          <BrandLogo className="h-14 gap-3.5" textClassName="text-[28px]" />
        </Link>
      </header>

      <section className="nf-settle mx-auto flex w-full max-w-4xl flex-col gap-10 py-12 md:flex-row md:items-end md:justify-between">
        <div className="max-w-lg">
          <div className="relative inline-block select-none" aria-hidden="true">
            <span className="block font-sans text-[clamp(5.5rem,18vw,9.5rem)] font-semibold leading-[0.88] tracking-[-0.06em] text-[var(--foreground)] tabular-nums">
              404
            </span>
            {/* Single-shot QA red-pen annotation drawn once on arrival; zero loops, zero glow. */}
            <svg
              viewBox="0 0 320 24"
              fill="none"
              className="mt-2 h-6 w-full max-w-[280px] text-[var(--error)]"
            >
              <path
                d="M4 16C72 7 154 5 224 10C258 12.5 292 11 316 7"
                stroke="currentColor"
                strokeWidth="3.2"
                strokeLinecap="round"
                pathLength="1"
                className="nf-ink-stroke"
              />
            </svg>
          </div>

          <h1 className="mt-6 text-[28px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--foreground)] sm:text-[32px]">
            This page failed to turn up.
          </h1>
          <p className="mt-3 max-w-md text-[15px] leading-[1.6] text-[var(--muted)]">
            No route matches this address in RuangQA. It may have been moved,
            deleted, or entered with a typo.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/dashboard"
              className="inline-flex h-11 items-center rounded-[8px] bg-[var(--cta-primary)] px-5 text-[14px] font-medium text-white transition-[background-color,transform] duration-150 ease-out hover:bg-[var(--cta-hover)] active:scale-[0.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-light)]"
            >
              Back to Dashboard
            </Link>
            <Link
              href="/projects"
              className="inline-flex h-11 items-center rounded-[8px] border border-[var(--border)] bg-[var(--surface)] px-5 text-[14px] font-medium text-[var(--foreground)] transition-[background-color,transform] duration-150 ease-out hover:bg-[var(--surface-secondary)] active:scale-[0.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-light)]"
            >
              Open Projects
            </Link>
          </div>
        </div>

        {/* Restrained flat QA check summary: no shadows, no glass, no fake pulsing dots */}
        <dl className="w-full max-w-[260px] border-t border-[var(--border)] pt-5 text-[13px] md:border-l md:border-t-0 md:pl-8 md:pt-1">
          <div className="flex justify-between py-2 border-b border-[var(--border)]">
            <dt className="text-[var(--muted)]">Status</dt>
            <dd className="font-mono text-[12.5px] font-medium text-[var(--error-foreground)]">
              404 Not Found
            </dd>
          </div>
          <div className="flex justify-between py-2 border-b border-[var(--border)]">
            <dt className="text-[var(--muted)]">Expected</dt>
            <dd className="font-mono text-[12.5px] text-[var(--foreground)]">
              200 OK
            </dd>
          </div>
          <div className="flex justify-between py-2">
            <dt className="text-[var(--muted)]">Check</dt>
            <dd className="text-[var(--foreground)]">Route lookup</dd>
          </div>
        </dl>
      </section>

      <footer className="text-[12.5px] text-[var(--muted)]">
        If you reached this link from inside RuangQA, check the URL or return to your workspace.
      </footer>
    </main>
  );
}
