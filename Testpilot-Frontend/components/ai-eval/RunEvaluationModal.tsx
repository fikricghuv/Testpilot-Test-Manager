"use client";

import React, { useEffect, useState } from "react";
import { IconPlayerPlay } from "@tabler/icons-react";
import { Button, Field, FieldLabel, Input, Modal, Select } from "@/components/ui";
import { EvalDatasetSummary, fetchEvalDatasets, triggerEvalRun } from "@/lib/aiEvalApi";

const PROVIDER_DEFAULTS: Record<string, string> = {
  deepseek: "deepseek-chat",
  openai: "gpt-4o",
  anthropic: "claude-sonnet-4-6",
  google: "gemini-2.0-flash",
  groq: "llama-3.3-70b-versatile",
  openrouter: "deepseek/deepseek-chat",
  ollama: "llama3.1"
};

export function RunEvaluationModal({
  onClose,
  onCompleted
}: {
  onClose: () => void;
  onCompleted: (runId: string) => void;
}) {
  const [datasets, setDatasets] = useState<EvalDatasetSummary[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [provider, setProvider] = useState("deepseek");
  const [model, setModel] = useState("deepseek-chat");
  const [apiKey, setApiKey] = useState("");
  const [repetitions, setRepetitions] = useState(1);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchEvalDatasets()
      .then((res) => {
        setDatasets(res.datasets || []);
        setSelectedIds((res.datasets || []).map((d) => d.datasetId));
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load datasets"));
  }, []);

  const handleProviderChange = (nextProvider: string) => {
    setProvider(nextProvider);
    setModel(PROVIDER_DEFAULTS[nextProvider] || "");
  };

  const toggleItem = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) {
      setError("Select at least one dataset item.");
      return;
    }
    setRunning(true);
    setError(null);
    try {
      const res = await triggerEvalRun({
        provider,
        model,
        apiKey: apiKey.trim() || undefined,
        datasetItemIds: selectedIds,
        repetitions
      });
      onCompleted(res.runId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Evaluation run failed");
      setRunning(false);
    }
  };

  return (
    <Modal open onClose={running ? () => {} : onClose} title="Run Asisten QA Evaluation">
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <p className="text-[var(--muted)]">
          Executes Asisten QA in isolated dry-run mode (zero production DB writes).
        </p>

        <div className="grid grid-cols-2 gap-3">
          <Field>
            <FieldLabel>Provider</FieldLabel>
            <Select
              value={provider}
              disabled={running}
              onChange={(e) => handleProviderChange(e.target.value)}
            >
              {Object.keys(PROVIDER_DEFAULTS).map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </Select>
          </Field>
          <Field>
            <FieldLabel>Model</FieldLabel>
            <Input
              value={model}
              disabled={running}
              onChange={(e) => setModel(e.target.value)}
              className="font-mono"
            />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field>
            <FieldLabel>Repetitions (k)</FieldLabel>
            <Select
              value={String(repetitions)}
              disabled={running}
              onChange={(e) => setRepetitions(Number(e.target.value))}
            >
              <option value="1">k = 1 (Quick Pilot)</option>
              <option value="3">k = 3 (Consistency Min)</option>
              <option value="5">k = 5 (Consistency Default)</option>
            </Select>
          </Field>
          <Field>
            <FieldLabel>API Key (optional if in .env)</FieldLabel>
            <Input
              type="password"
              value={apiKey}
              disabled={running}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Uses server .env if blank"
            />
          </Field>
        </div>

        <Field>
          <FieldLabel>Golden Dataset Items</FieldLabel>
          <div className="max-h-40 space-y-1.5 overflow-y-auto rounded border border-[var(--border)] p-2.5">
            {datasets.map((d) => (
              <label key={d.datasetId} className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  disabled={running}
                  checked={selectedIds.includes(d.datasetId)}
                  onChange={() => toggleItem(d.datasetId)}
                />
                <span className="font-mono font-medium">{d.datasetId}</span>
                <span className="rounded border border-[var(--border)] px-1 text-[10px] uppercase text-[var(--muted)]">
                  {d.category}
                </span>
                <span className="truncate text-[var(--muted)]">{d.title}</span>
              </label>
            ))}
          </div>
        </Field>

        {error && <div className="text-red-400">{error}</div>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" disabled={running} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={running || selectedIds.length === 0}>
            <IconPlayerPlay size={16} />
            {running ? "Running Evaluation…" : `Run Evaluation (${selectedIds.length} × k=${repetitions})`}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
