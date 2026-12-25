"use client";

import { useCallback, useEffect, useState } from "react";
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconDownload,
  IconLoader2,
  IconPlayerPlay,
  IconPlayerRecord,
} from "@tabler/icons-react";
import {
  API_BASE,
  createTestCaseRecorderSession,
  getCycleScriptRuns,
  getTestCaseScript,
  runCycleScripts,
  type ExecutionItem,
  type TestScriptBrowser,
  type TestScriptRunRecord,
} from "@/lib/api";
import { Button, Input, Select, StatusChip } from "@/components/ui";
import { useProjectData } from "@/components/project/ProjectDataProvider";

const RECORDER_URL_STORAGE_KEY = "tp_recorder_target_url";

function extractDefaultEnvUrls(settings: unknown): Array<{ name: string; url: string }> {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return [];
  const raw = (settings as { testRunEnvironments?: unknown }).testRunEnvironments;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const name = typeof (item as { name?: unknown }).name === "string" ? (item as { name: string }).name.trim() : "";
      const url = typeof (item as { url?: unknown }).url === "string" ? (item as { url: string }).url.trim() : "";
      return url ? { name: name || url, url } : null;
    })
    .filter((v): v is { name: string; url: string } => v !== null);
}

export type ExecutionAutomationActionsProps = {
  projectId: string;
  cycleId: string;
  execution: ExecutionItem;
  knownHasScript?: boolean;
  knownScriptRun?: TestScriptRunRecord | null;
  defaultBrowser?: TestScriptBrowser;
  onRunStarted?: () => void;
  onScriptSaved?: () => void;
};

export function ExecutionAutomationActions({
  projectId,
  cycleId,
  execution,
  knownHasScript,
  knownScriptRun,
  defaultBrowser = "chromium",
  onRunStarted,
  onScriptSaved,
}: ExecutionAutomationActionsProps) {
  const { project } = useProjectData();
  const envUrls = extractDefaultEnvUrls(project?.settings);

  const [fetchedHasScript, setFetchedHasScript] = useState<boolean>(false);
  const [savedHasScript, setSavedHasScript] = useState<boolean>(false);
  const [fetchedCheckingScript, setFetchedCheckingScript] = useState<boolean>(knownHasScript === undefined);
  const [localScriptRun, setLocalScriptRun] = useState<TestScriptRunRecord | null>(null);
  const [browser, setBrowser] = useState<TestScriptBrowser>(defaultBrowser);
  const [runningScript, setRunningScript] = useState(false);

  const [extensionReady, setExtensionReady] = useState(false);
  const [targetUrl, setTargetUrl] = useState<string>(() => {
    try {
      const stored = window.localStorage.getItem(RECORDER_URL_STORAGE_KEY);
      if (stored) return stored;
    } catch {
      // Ignore storage access errors
    }
    return envUrls[0]?.url ?? "";
  });
  const [launchingRecorder, setLaunchingRecorder] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const hasScript = savedHasScript || (knownHasScript !== undefined ? knownHasScript : fetchedHasScript);
  const checkingScript = knownHasScript === undefined && fetchedCheckingScript;
  const effectiveTargetUrl = targetUrl || envUrls[0]?.url || "";

  const refreshScriptStatus = useCallback(async () => {
    try {
      const state = await getTestCaseScript(projectId, execution.testcaseId);
      setFetchedHasScript(Boolean(state?.script && state.script.status !== "archived"));
    } catch {
      // Keep current state if check fails
    } finally {
      setFetchedCheckingScript(false);
    }
  }, [projectId, execution.testcaseId]);

  useEffect(() => {
    if (knownHasScript !== undefined) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setFetchedCheckingScript(true);
      void refreshScriptStatus();
    });
    return () => {
      cancelled = true;
    };
  }, [knownHasScript, refreshScriptStatus]);

  const refreshLocalScriptRun = useCallback(async () => {
    if (knownScriptRun !== undefined) return;
    try {
      const res = await getCycleScriptRuns(projectId, cycleId);
      const match = res.runs.find((r) => r.executionId === execution.id) ?? null;
      setLocalScriptRun(match);
      if (res.runnableTestcaseIds?.includes(execution.testcaseId)) {
        setFetchedHasScript(true);
      }
    } catch {
      // Non-critical
    }
  }, [knownScriptRun, projectId, cycleId, execution.id, execution.testcaseId]);

  useEffect(() => {
    if (knownScriptRun !== undefined) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void refreshLocalScriptRun();
    });
    return () => {
      cancelled = true;
    };
  }, [knownScriptRun, refreshLocalScriptRun]);

  const effectiveScriptRun = knownScriptRun !== undefined ? knownScriptRun : localScriptRun;
  const isScriptActive = effectiveScriptRun?.status === "queued" || effectiveScriptRun?.status === "running";
  const visibleFeedback =
    effectiveScriptRun &&
    !isScriptActive &&
    feedback?.text === "Automation script masuk antrean eksekusi."
      ? null
      : feedback;

  useEffect(() => {
    if (knownScriptRun !== undefined || !isScriptActive) return;
    const timer = window.setInterval(() => {
      void refreshLocalScriptRun();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [knownScriptRun, isScriptActive, refreshLocalScriptRun]);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.source !== window || !event.data || typeof event.data !== "object") return;
      if (event.data.type === "TESTPILOT_RECORDER_PONG") {
        setExtensionReady(true);
      } else if (
        event.data.type === "TESTPILOT_RECORDER_SAVED" &&
        event.data.projectId === projectId &&
        event.data.testcaseId === execution.testcaseId
      ) {
        setSavedHasScript(true);
        setFetchedHasScript(true);
        setFeedback({
          kind: "success",
          text: "Rekaman berhasil disimpan sebagai Playwright script untuk test case ini.",
        });
        void refreshScriptStatus();
        onScriptSaved?.();
      }
    }

    window.addEventListener("message", onMessage);
    window.postMessage({ type: "TESTPILOT_RECORDER_PING" }, "*");
    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, [projectId, execution.testcaseId, refreshScriptStatus, onScriptSaved]);

  async function handleRunScript() {
    setRunningScript(true);
    setFeedback(null);
    try {
      await runCycleScripts(projectId, cycleId, {
        browser,
        testcaseId: execution.testcaseId,
      });
      setFeedback({
        kind: "success",
        text: "Automation script masuk antrean eksekusi.",
      });
      onRunStarted?.();
      if (knownScriptRun === undefined) {
        await refreshLocalScriptRun();
      }
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Gagal menjalankan script automation.",
      });
    } finally {
      setRunningScript(false);
    }
  }

  async function handleStartRecord() {
    const trimmedUrl = effectiveTargetUrl.trim();
    if (!trimmedUrl) {
      setFeedback({
        kind: "error",
        text: "Masukkan Target URL terlebih dahulu sebelum mulai merekam.",
      });
      return;
    }
    try {
      const parsed = new URL(trimmedUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        setFeedback({
          kind: "error",
          text: "Target URL harus diawali http:// atau https://.",
        });
        return;
      }
    } catch {
      setFeedback({
        kind: "error",
        text: "Target URL tidak valid (contoh: https://staging.example.com).",
      });
      return;
    }

    try {
      window.localStorage.setItem(RECORDER_URL_STORAGE_KEY, trimmedUrl);
    } catch {
      // Ignore storage quota errors
    }

    setLaunchingRecorder(true);
    setFeedback(null);
    try {
      const session = await createTestCaseRecorderSession(projectId, execution.testcaseId);
      const ack = await new Promise<{ ok: boolean; error?: string | null }>((resolve) => {
        const timeout = window.setTimeout(() => {
          window.removeEventListener("message", handleAck);
          resolve({
            ok: false,
            error:
              "Ekstensi RuangQA Web Recorder tidak terdeteksi. Install ekstensi Chrome terlebih dahulu lalu reload halaman ini.",
          });
        }, 1200);

        function handleAck(event: MessageEvent) {
          if (event.source !== window || event.data?.type !== "TESTPILOT_START_RECORDING_ACK") return;
          window.clearTimeout(timeout);
          window.removeEventListener("message", handleAck);
          resolve({ ok: Boolean(event.data.ok), error: event.data.error });
        }

        window.addEventListener("message", handleAck);
        window.postMessage(
          {
            type: "TESTPILOT_START_RECORDING",
            payload: {
              apiBaseUrl: API_BASE.startsWith("http") ? API_BASE : window.location.origin,
              token: session.token,
              projectId: session.projectId,
              testcaseId: session.testcaseId,
              testcaseTitle: session.testcaseTitle,
              testcaseExternalId: session.testcaseExternalId,
              targetUrl: trimmedUrl,
            },
          },
          "*"
        );
      });

      if (!ack.ok) {
        setFeedback({
          kind: "error",
          text: ack.error || "Gagal membuka Web Recorder.",
        });
        return;
      }

      setExtensionReady(true);
      setFeedback({
        kind: "success",
        text: "Web Recorder terbuka di tab baru. Lakukan pengujian manual, lalu klik Save Script di modal recorder.",
      });
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Gagal memulai sesi Web Recorder.",
      });
    } finally {
      setLaunchingRecorder(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-secondary)]/40 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[12.5px] font-semibold text-[var(--foreground)]">Automation &amp; Web Recorder</p>
          <p className="text-[11.5px] text-[var(--muted)]">
            Jalankan script Playwright atau rekam pengujian manual menjadi automation script.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {checkingScript ? (
            <StatusChip tone="neutral">Checking script…</StatusChip>
          ) : hasScript ? (
            <StatusChip tone="success">Script ready</StatusChip>
          ) : (
            <StatusChip tone="neutral">No script</StatusChip>
          )}
          {effectiveScriptRun && (
            <StatusChip
              tone={
                effectiveScriptRun.status === "passed"
                  ? "success"
                  : effectiveScriptRun.status === "failed" || effectiveScriptRun.status === "error"
                    ? "error"
                    : "info"
              }
            >
              {effectiveScriptRun.status === "running"
                ? "Running…"
                : effectiveScriptRun.status === "queued"
                  ? "Queued"
                  : `Last run: ${effectiveScriptRun.status}`}
            </StatusChip>
          )}
        </div>
      </div>

      {/* Run existing Playwright script */}
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={browser}
          onChange={(e) => setBrowser(e.target.value as TestScriptBrowser)}
          disabled={runningScript || isScriptActive}
          className="h-8 w-[120px] text-xs"
          aria-label="Automation browser"
        >
          <option value="chromium">Chromium</option>
          <option value="firefox">Firefox</option>
          <option value="webkit">WebKit</option>
        </Select>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!hasScript || runningScript || isScriptActive}
          onClick={() => void handleRunScript()}
        >
          {runningScript || isScriptActive ? (
            <>
              <IconLoader2 size={14} className="animate-spin" />
              {isScriptActive ? "Running…" : "Starting…"}
            </>
          ) : (
            <>
              <IconPlayerPlay size={14} />
              Run Script
            </>
          )}
        </Button>
      </div>

      {/* Record manual test in browser -> save as automation script */}
      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-[11.5px] font-medium text-[var(--muted)]">
            Target URL untuk Web Recorder
          </label>
          <div className="flex items-center gap-2 text-[11px]">
            {extensionReady ? (
              <span className="inline-flex items-center gap-1 text-[var(--success)]">
                <IconCheck size={12} />
                Extension connected
              </span>
            ) : (
              <a
                href="/downloads/testpilot-web-recorder.zip"
                download="ruangqa-web-recorder.zip"
                className="inline-flex items-center gap-1 text-[var(--brand-primary)] hover:underline"
              >
                <IconDownload size={12} />
                Download Web Recorder Extension
              </a>
            )}
          </div>
        </div>
        {envUrls.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {envUrls.map((env) => (
              <button
                key={`${env.name}-${env.url}`}
                type="button"
                onClick={() => setTargetUrl(env.url)}
                className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] text-[var(--muted)] hover:border-[var(--brand-primary)] hover:text-[var(--foreground)]"
              >
                {env.name}
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="url"
            value={effectiveTargetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            placeholder="https://staging.example.com/login"
            className="h-8 min-w-[200px] flex-1 text-xs"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={launchingRecorder}
            onClick={() => void handleStartRecord()}
          >
            {launchingRecorder ? (
              <>
                <IconLoader2 size={14} className="animate-spin" />
                Opening…
              </>
            ) : (
              <>
                <IconPlayerRecord size={14} className="text-[var(--error)]" />
                Record &amp; Save Script
              </>
            )}
          </Button>
        </div>
      </div>

      {visibleFeedback && (
        <p
          className={`text-xs ${
            visibleFeedback.kind === "error" ? "text-[var(--error)]" : "text-[var(--success)]"
          }`}
        >
          {visibleFeedback.text}
        </p>
      )}

      {effectiveScriptRun && !isScriptActive && (
        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
            <span className="font-medium text-[var(--muted)]">
              Hasil Script Run
              {effectiveScriptRun.durationMs != null
                ? ` · ${(effectiveScriptRun.durationMs / 1000).toFixed(2)}s`
                : ""}
            </span>
            {(effectiveScriptRun.stdout || effectiveScriptRun.stderr) && (
              <button
                type="button"
                onClick={() => setShowLogs((prev) => !prev)}
                className="inline-flex items-center gap-1 font-medium text-[var(--brand-primary)] hover:underline"
              >
                {showLogs ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
                {showLogs ? "Sembunyikan Log" : "Lihat Log"}
              </button>
            )}
          </div>

          {effectiveScriptRun.errorMessage && (
            <div className="rounded-lg border border-[var(--error-border)] bg-[var(--error-soft)]/70 p-2.5 text-xs text-[var(--error-foreground)]">
              <p className="font-medium">Error:</p>
              <p className="mt-0.5 whitespace-pre-wrap break-words font-mono text-[11px]">
                {effectiveScriptRun.errorMessage}
              </p>
            </div>
          )}

          {effectiveScriptRun.failureAnalysis && (
            <div className="rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)]/60 p-2.5 text-xs text-[var(--warning-foreground)]">
              <p className="font-medium">
                Analisis Kegagalan ({effectiveScriptRun.failureAnalysis.category})
              </p>
              <p className="mt-0.5">{effectiveScriptRun.failureAnalysis.summary}</p>
              {effectiveScriptRun.failureAnalysis.suggestion && (
                <p className="mt-1 text-[11px] opacity-90">
                  Saran: {effectiveScriptRun.failureAnalysis.suggestion}
                </p>
              )}
            </div>
          )}

          {showLogs && (effectiveScriptRun.stdout || effectiveScriptRun.stderr) && (
            <pre className="max-h-48 overflow-auto rounded-lg border border-[var(--border)] bg-[var(--background)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--foreground)]">
              {[effectiveScriptRun.stdout, effectiveScriptRun.stderr].filter(Boolean).join("\n")}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
