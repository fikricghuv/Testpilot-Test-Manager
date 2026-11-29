"use client";

import React, { useState } from "react";
import {
  classifyDefectRootCause,
  EvalDefectRow,
  EvalRootCauseRecord,
  ROOT_CAUSE_LAYERS
} from "@/lib/aiEvalApi";

export function DefectDetailDrawer({
  runId,
  defect,
  rootCauseRecord,
  onClose,
  onUpdated
}: {
  runId: string;
  defect: EvalDefectRow;
  rootCauseRecord: EvalRootCauseRecord | null;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const [layer, setLayer] = useState(defect.rootCauseLayer || "UNKNOWN");
  const [status, setStatus] = useState<"CONFIRMED" | "SUSPECTED" | "UNKNOWN">(
    defect.rootCauseStatus || "UNKNOWN"
  );
  const [evidenceSummary, setEvidenceSummary] = useState(rootCauseRecord?.evidenceSummary || "");
  const [rationale, setRationale] = useState(rootCauseRecord?.rationale || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await classifyDefectRootCause(runId, defect.datasetId, {
        defectId: defect.defectId,
        layer,
        status,
        evidenceSummary,
        rationale
      });
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save root cause classification");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50">
      <div className="flex h-full w-full max-w-lg flex-col border-l border-[var(--glass-border)] bg-[var(--surface)] p-5 text-[var(--foreground)] shadow-xl">
        <div className="flex items-start justify-between border-b border-[var(--glass-border)] pb-3">
          <div>
            <div className="font-mono text-xs text-[var(--muted)]">
              {defect.datasetId} · {defect.defectId}
            </div>
            <h3 className="mt-0.5 text-base font-semibold">{defect.category}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-[var(--glass-border)] px-2.5 py-1 text-xs text-[var(--muted)] hover:text-[var(--foreground)]"
          >
            Close
          </button>
        </div>

        <div className="mt-4 flex-1 space-y-5 overflow-y-auto pr-1 text-sm">
          <div className="space-y-2 rounded border border-[var(--glass-border)] bg-[var(--glass-surface-muted)] p-3 text-xs">
            <div><strong>Severity:</strong> {defect.severity}</div>
            <div><strong>Description:</strong> {defect.description}</div>
            <div><strong>Affected Behaviors:</strong> {defect.affectedBehaviorIds.join(", ") || "None"}</div>
            <div><strong>Affected Drafts:</strong> {defect.affectedDraftIds.join(", ") || "None"}</div>
            <div><strong>Reviewer Evidence:</strong> {defect.evidenceReference || "—"}</div>
          </div>

          <form onSubmit={handleSave} className="space-y-3 rounded border border-[var(--glass-border)] p-4">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                Root Cause Classification (Mutating)
              </h4>
              <span className="text-[11px] text-[var(--muted)]">Preserves original defect</span>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]">Root Cause Layer</label>
              <select
                value={layer}
                onChange={(e) => setLayer(e.target.value)}
                className="w-full rounded border border-[var(--glass-border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
              >
                {ROOT_CAUSE_LAYERS.map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as "CONFIRMED" | "SUSPECTED" | "UNKNOWN")}
                className="w-full rounded border border-[var(--glass-border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
              >
                <option value="UNKNOWN">UNKNOWN</option>
                <option value="SUSPECTED">SUSPECTED</option>
                <option value="CONFIRMED">CONFIRMED</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]">Evidence Summary</label>
              <textarea
                rows={2}
                value={evidenceSummary}
                onChange={(e) => setEvidenceSummary(e.target.value)}
                placeholder="Cite raw/parsed/prompt artifact evidence..."
                className="w-full rounded border border-[var(--glass-border)] bg-[var(--surface)] p-2 text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]">Rationale</label>
              <textarea
                rows={2}
                value={rationale}
                onChange={(e) => setRationale(e.target.value)}
                placeholder="Explain why this layer caused the defect..."
                className="w-full rounded border border-[var(--glass-border)] bg-[var(--surface)] p-2 text-xs"
              />
            </div>

            {error && <p className="text-xs text-red-400">{error}</p>}

            <button
              type="submit"
              disabled={saving}
              className="rounded border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/25 disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save Root Cause Classification"}
            </button>
          </form>

          {rootCauseRecord && (
            <div className="space-y-2 rounded border border-[var(--glass-border)] p-3 text-xs">
              <div className="font-semibold text-[var(--muted)]">Classification Audit</div>
              <div>
                Classified by <span className="font-mono">{rootCauseRecord.classifiedBy}</span> at{" "}
                {new Date(rootCauseRecord.classifiedAt).toLocaleString()}
              </div>
              {rootCauseRecord.revisions?.length > 0 && (
                <div className="mt-2 space-y-1.5 border-t border-[var(--glass-border)] pt-2">
                  <div className="font-medium text-[var(--muted)]">Revision History</div>
                  {rootCauseRecord.revisions.map((rev) => (
                    <div key={rev.revisionNumber} className="rounded bg-[var(--glass-surface-muted)] p-2">
                      <div>
                        #{rev.revisionNumber}: {rev.previousLayer} ({rev.previousStatus}) — edited by{" "}
                        <span className="font-mono">{rev.editedBy}</span>
                      </div>
                      <div className="text-[var(--muted)]">{rev.previousRationale}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
