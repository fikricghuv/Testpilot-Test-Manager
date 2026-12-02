"use client";

import { IconPlus, IconTrash } from "@tabler/icons-react";
import { Button, FieldLabel, Input } from "@/components/ui";

export type HeaderRow = {
  key: string;
  value: string;
};

export function headersRecordToRows(headers?: Record<string, string> | null): HeaderRow[] {
  if (!headers || typeof headers !== "object") return [];
  return Object.entries(headers).map(([key, value]) => ({
    key,
    value: String(value ?? ""),
  }));
}

export function headerRowsToRecord(rows: HeaderRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    const k = row.key.trim();
    if (k) out[k] = row.value;
  }
  return out;
}

export function PerformanceHeadersEditor({
  rows,
  onChange,
}: {
  rows: HeaderRow[];
  onChange: (next: HeaderRow[]) => void;
}) {
  const addRow = (key = "", value = "") => {
    onChange([...rows, { key, value }]);
  };

  const updateRow = (idx: number, patch: Partial<HeaderRow>) => {
    onChange(rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const removeRow = (idx: number) => {
    onChange(rows.filter((_, i) => i !== idx));
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel className="mb-0">HTTP Headers (optional)</FieldLabel>
        <div className="flex flex-wrap items-center gap-1.5">
          {!rows.some((r) => r.key.toLowerCase() === "authorization") && (
            <button
              type="button"
              onClick={() => addRow("Authorization", "Bearer ")}
              className="rounded border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--muted)] hover:border-[var(--brand-primary)] hover:text-[var(--foreground)]"
            >
              + Bearer Auth
            </button>
          )}
          {!rows.some((r) => r.key.toLowerCase() === "content-type") && (
            <button
              type="button"
              onClick={() => addRow("Content-Type", "application/json")}
              className="rounded border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--muted)] hover:border-[var(--brand-primary)] hover:text-[var(--foreground)]"
            >
              + JSON Content-Type
            </button>
          )}
          <Button type="button" variant="secondary" size="sm" onClick={() => addRow()}>
            <IconPlus size={13} stroke={1.75} />
            Add Header
          </Button>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-md border border-dashed border-[var(--border)] px-3 py-2 text-[12px] text-[var(--muted-soft)]">
          No custom headers configured. Click &ldquo;Add Header&rdquo; to pass Authorization, Content-Type, API keys, etc.
        </p>
      ) : (
        <div className="space-y-2">
          {rows.map((row, idx) => (
            <div key={idx} className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)_auto] items-center gap-2">
              <Input
                type="text"
                placeholder="Header name (e.g. Authorization)"
                value={row.key}
                onChange={(e) => updateRow(idx, { key: e.target.value })}
                className="font-mono text-xs"
              />
              <Input
                type="text"
                placeholder="Header value (e.g. Bearer token)"
                value={row.value}
                onChange={(e) => updateRow(idx, { value: e.target.value })}
                className="font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => removeRow(idx)}
                title="Remove header"
                aria-label="Remove header"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border)] text-[var(--muted)] hover:border-[var(--error)] hover:text-[var(--error-foreground)]"
              >
                <IconTrash size={14} stroke={1.75} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
