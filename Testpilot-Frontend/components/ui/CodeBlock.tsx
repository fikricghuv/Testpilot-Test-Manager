"use client";

import CopyButton from "@/components/ui/CopyButton";
import { cx } from "@/components/ui/cx";

export interface CodeBlockProps {
  code: string;
  language?: string;
  title?: string;
  showLineNumbers?: boolean;
  maxHeightClassName?: string;
  className?: string;
}

export function CodeBlock({
  code,
  language,
  title,
  showLineNumbers = true,
  maxHeightClassName = "max-h-[420px]",
  className,
}: CodeBlockProps) {
  const lines = code.replace(/\n$/, "").split("\n");

  return (
    <div
      data-slot="code-block"
      className={cx("shadow-card overflow-hidden rounded-[8px] bg-[var(--card)]", className)}
    >
      <div className="flex items-center justify-between gap-2 border-b-[0.5px] border-[var(--border)] bg-[var(--muted-surface)]/45 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          {title && (
            <span className="truncate font-mono text-[11px] font-medium text-[var(--foreground)]">
              {title}
            </span>
          )}
          {language && (
            <span className="font-mono text-[10px] font-medium uppercase tracking-[0.04em] text-[var(--muted-foreground)]">
              {language}
            </span>
          )}
        </div>
        <CopyButton value={code} size="sm" variant="subtle" iconOnly />
      </div>
      <div className={cx("overflow-auto p-3", maxHeightClassName)}>
        <pre className="m-0 font-mono text-[12px] leading-[1.6] text-[var(--foreground)]">
          <code>
            {showLineNumbers ? (
              lines.map((line, i) => (
                <span key={i} className="flex">
                  <span
                    aria-hidden="true"
                    className="mr-4 inline-block w-7 shrink-0 select-none text-right tabular-nums text-[var(--muted-foreground)]/60"
                  >
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre">{line || " "}</span>
                </span>
              ))
            ) : (
              code
            )}
          </code>
        </pre>
      </div>
    </div>
  );
}
