"use client";

import React, { useEffect, useState } from "react";
import { EvalArtifactsBundle, fetchEvalArtifacts } from "@/lib/aiEvalApi";

export function ArtifactInspectorModal({
  runId,
  onClose
}: {
  runId: string;
  onClose: () => void;
}) {
  const [bundle, setBundle] = useState<EvalArtifactsBundle | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchEvalArtifacts(runId)
      .then(setBundle)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load artifacts"));
  }, [runId]);

  const active = bundle?.attempts[selectedIndex];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="flex max-h-[85vh] w-full max-w-4xl flex-col rounded-[var(--radius-card)] border border-[var(--glass-border)] bg-[var(--surface)] p-5 text-[var(--foreground)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--glass-border)] pb-3">
          <div>
            <h3 className="text-base font-semibold">Underlying Evaluation Artifacts (Read-Only)</h3>
            <p className="font-mono text-xs text-[var(--muted)]">{runId}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-[var(--glass-border)] px-2.5 py-1 text-xs"
          >
            Close
          </button>
        </div>

        {error && <div className="mt-3 text-xs text-red-400">{error}</div>}
        {!bundle && !error && <div className="mt-4 text-xs text-[var(--muted)]">Loading artifacts…</div>}

        {bundle && active && (
          <div className="mt-4 flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
            <div className="flex flex-wrap items-center gap-2">
              {bundle.attempts.map((a, idx) => (
                <button
                  key={`${a.datasetId}-${a.attemptNumber}`}
                  type="button"
                  onClick={() => setSelectedIndex(idx)}
                  className={`rounded border px-2.5 py-1 font-mono text-xs ${
                    idx === selectedIndex
                      ? "border-amber-500/50 bg-amber-500/15 text-amber-300"
                      : "border-[var(--glass-border)] text-[var(--muted)]"
                  }`}
                >
                  {a.datasetId} #{a.attemptNumber} ({a.executionMeta.status})
                </button>
              ))}
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto md:grid-cols-2">
              <div className="rounded border border-[var(--glass-border)] p-3">
                <div className="mb-1.5 text-xs font-semibold text-[var(--muted)]">
                  Raw LLM Output (finishReason: {active.rawLlmOutputMeta.finishReason || "N/A"})
                </div>
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap text-[11px]">
                  {active.rawLlmOutput || "null"}
                </pre>
              </div>
              <div className="rounded border border-[var(--glass-border)] p-3">
                <div className="mb-1.5 text-xs font-semibold text-[var(--muted)]">
                  Normalized Drafts & Validation (Pass Rate: {active.validationResults.structuralPassRate})
                </div>
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap text-[11px]">
                  {JSON.stringify(
                    {
                      parseMode: active.parsedOutput.parseMode,
                      fallbackFieldsByIndex: active.normalizedOutput.fallbackFieldsByIndex,
                      drafts: active.normalizedOutput.drafts
                    },
                    null,
                    2
                  )}
                </pre>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
