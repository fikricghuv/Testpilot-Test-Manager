"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  IconBug,
  IconCheck,
  IconCode,
  IconDeviceFloppy,
  IconDownload,
  IconHistory,
  IconLoader2,
  IconPlayerPlay,
  IconPlayerRecord,
  IconRefresh,
  IconSparkles,
  IconTrash,
  IconWand,
  IconX,
} from "@tabler/icons-react";
import {
  API_BASE,
  activateTestCaseScriptVersion,
  createBug,
  createTestCaseRecorderSession,
  deleteTestCaseScript,
  deleteTestCaseScriptVersion,
  getAutomationAgentJob,
  getTestCaseScript,
  getTestCaseScriptRun,
  reviewTestCaseScript,
  runTestCaseScript,
  saveTestCaseScript,
  startTestCaseAiGenerate,
  startTestCaseAiHeal,
  zyraGenerateTestData,
  zyraTriageFailure,
  type AutomationScriptKind,
  type BugPriority,
  type BugSeverity,
  type RequestedScriptKind,
  type TestAgentJobRecord,
  type TestScriptBrowser,
  type TestScriptRunRecord,
  type TestScriptStateResponse,
  type TestScriptStatus,
  type ZyraFailureTriageResult,
  type ZyraTestDataResult,
} from "@/lib/api";
import { Button, ConfirmModal, CopyButton, Field, FieldLabel, Input, Modal, StatusChip } from "@/components/ui";
import ExecutionEvidencePanel from "@/components/ExecutionEvidencePanel";
import { formatDateTime } from "@/lib/date";

interface TestCaseScriptTabProps {
  projectId: string;
  testcaseId: string;
  testcaseTitle: string;
  testcaseExternalId?: string | null;
  testcaseType?: string | null;
  testcaseTestLayer?: string | null;
  testcaseScenarioType?: string | null;
  testcaseComponent?: string | null;
}

function detectAutoScriptKind(
  testcaseType?: string | null,
  testcaseComponent?: string | null,
  testcaseTitle?: string | null,
  testcaseTestLayer?: string | null
): AutomationScriptKind {
  const normalizedLayer = (testcaseTestLayer || "").trim().toUpperCase();
  if (normalizedLayer === "API") return "api";
  if (normalizedLayer === "UI" || normalizedLayer === "E2E" || normalizedLayer === "MOBILE") return "ui";
  const normalizedType = (testcaseType || "").trim().toUpperCase();
  if (normalizedType === "API") return "api";
  if (normalizedType === "UI") return "ui";
  const httpPrefixRe = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/\S*|https?:\/\/\S+)/i;
  if (
    httpPrefixRe.test((testcaseComponent || "").trim()) ||
    httpPrefixRe.test((testcaseTitle || "").trim())
  ) {
    return "api";
  }
  return "ui";
}

function extractTargetUrlFromComponent(testcaseComponent?: string | null): string {
  const raw = (testcaseComponent || "").trim();
  if (!raw) return "";
  const match = raw.match(/https?:\/\/[^\s"'`]+/i);
  if (!match) return "";
  try {
    return new URL(match[0]).toString();
  } catch {
    return "";
  }
}

function buildStarterTemplate(
  title: string,
  externalId?: string | null,
  targetUrl?: string,
  scriptKind: AutomationScriptKind = "ui"
): string {
  const label = externalId ? `[${externalId}] ${title}` : title || "Automated test";
  const url = targetUrl?.trim() || "https://example.com";
  if (scriptKind === "api") {
    return [
      `import { test, expect } from "@playwright/test";`,
      ``,
      `test(${JSON.stringify(label)}, async ({ request }, testInfo) => {`,
      `  const response = await request.fetch(${JSON.stringify(url)}, {`,
      `    method: "GET",`,
      `    failOnStatusCode: false,`,
      `  });`,
      `  const bodyText = await response.text();`,
      `  await testInfo.attach("api-exchange", {`,
      `    body: JSON.stringify({ request: { method: "GET", url: ${JSON.stringify(url)} }, response: { status: response.status(), body: bodyText } }, null, 2),`,
      `    contentType: "application/json",`,
      `  });`,
      `  expect(response.status()).toBe(200);`,
      `});`,
      ``,
    ].join("\n");
  }
  return [
    `import { test, expect } from "@playwright/test";`,
    ``,
    `test(${JSON.stringify(label)}, async ({ page }) => {`,
    `  await page.goto(${JSON.stringify(url)});`,
    `  await expect(page).toHaveTitle(/.+/);`,
    `});`,
    ``,
  ].join("\n");
}

function runStatusTone(status: TestScriptRunRecord["status"]) {
  if (status === "passed") return "success" as const;
  if (status === "failed" || status === "error") return "error" as const;
  if (status === "running" || status === "queued") return "warning" as const;
  return "neutral" as const;
}

function parsePlaywrightErrorLine(errorMessage?: string | null): number | null {
  if (!errorMessage) return null;
  const match = errorMessage.match(/test\.spec\.ts:(\d+):\d+/);
  if (!match) return null;
  const line = Number(match[1]);
  return Number.isInteger(line) && line > 0 ? line : null;
}

export function TestCaseScriptTab({
  projectId,
  testcaseId,
  testcaseTitle,
  testcaseExternalId,
  testcaseType,
  testcaseTestLayer,
  testcaseScenarioType,
  testcaseComponent,
}: TestCaseScriptTabProps) {
  const autoScriptKind = detectAutoScriptKind(testcaseType, testcaseComponent, testcaseTitle, testcaseTestLayer);
  const [scriptKindOverride, setScriptKindOverride] = useState<RequestedScriptKind>("auto");
  const effectiveScriptKind: AutomationScriptKind =
    scriptKindOverride === "auto" ? autoScriptKind : scriptKindOverride;
  const [state, setState] = useState<TestScriptStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [runMode, setRunMode] = useState<"headless" | "headed">("headless");
  const [selectedBrowser, setSelectedBrowser] = useState<TestScriptBrowser>("chromium");
  const [browserSessionMode, setBrowserSessionMode] = useState<"normal" | "incognito">("normal");
  const [launchingRecorder, setLaunchingRecorder] = useState(false);
  const [extensionReady, setExtensionReady] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [checkingExtension, setCheckingExtension] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [scriptContent, setScriptContent] = useState("");
  const [targetUrl, setTargetUrl] = useState("");
  const [status, setStatus] = useState<TestScriptStatus>("draft");
  const [notes, setNotes] = useState("");
  const [dirty, setDirty] = useState(false);

  const [activeRun, setActiveRun] = useState<TestScriptRunRecord | null>(null);
  const [agentJob, setAgentJob] = useState<TestAgentJobRecord | null>(null);
  const [startingAgent, setStartingAgent] = useState(false);
  const [triagingRun, setTriagingRun] = useState(false);
  const [triageResult, setTriageResult] = useState<ZyraFailureTriageResult | null>(null);
  const [confirmNeedsTriageBug, setConfirmNeedsTriageBug] = useState(false);
  const [reviewingScript, setReviewingScript] = useState(false);
  const [showOriginalDiff, setShowOriginalDiff] = useState(false);
  const [creatingBug, setCreatingBug] = useState(false);
  const [createdBugKey, setCreatedBugKey] = useState<string | null>(null);
  const [generatingData, setGeneratingData] = useState(false);
  const [testDataResult, setTestDataResult] = useState<ZyraTestDataResult | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const handleZyraTriage = async () => {
    if (!activeRun) return;
    setTriagingRun(true);
    setError(null);
    setCreatedBugKey(null);
    setConfirmNeedsTriageBug(false);
    try {
      const res = await zyraTriageFailure(projectId, { runId: activeRun.id, testcaseId });
      setTriageResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Asisten QA failed to triage failure.");
    } finally {
      setTriagingRun(false);
    }
  };

  const handleCreateBugFromTriage = async () => {
    if (!triageResult) return;
    if (triageResult.classification === "needs_triage" && !confirmNeedsTriageBug) {
      setError("Please confirm that you want to create a bug from an unclassified (needs_triage) failure.");
      return;
    }
    setCreatingBug(true);
    setError(null);
    try {
      const bug = await createBug(projectId, {
        title: triageResult.bugDraft.title,
        description: [
          triageResult.bugDraft.description,
          "",
          "**Steps to Reproduce**",
          triageResult.bugDraft.stepsToReproduce,
          "",
          `**Expected:** ${triageResult.bugDraft.expectedResult}`,
          `**Actual:** ${triageResult.bugDraft.actualResult}`,
        ].join("\n"),
        severity: (triageResult.bugDraft.severity.charAt(0).toUpperCase() +
          triageResult.bugDraft.severity.slice(1)) as BugSeverity,
        priority: (triageResult.bugDraft.priority.charAt(0).toUpperCase() +
          triageResult.bugDraft.priority.slice(1)) as BugPriority,
        links: [{ testcaseId }],
      });
      setCreatedBugKey(bug.externalId || bug.id);
      setSuccess(`Bug ${bug.externalId || bug.id} created from Asisten QA triage.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create bug from Asisten QA triage.");
    } finally {
      setCreatingBug(false);
    }
  };

  const handleZyraTestData = async () => {
    setGeneratingData(true);
    setError(null);
    try {
      const res = await zyraGenerateTestData(projectId, { testcaseId });
      setTestDataResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Asisten QA failed to generate test data.");
    } finally {
      setGeneratingData(false);
    }
  };

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const applyLoadedState = useCallback((data: TestScriptStateResponse) => {
    setState(data);
    setScriptContent(data.script?.scriptContent ?? "");
    const componentUrl = extractTargetUrlFromComponent(testcaseComponent);
    setTargetUrl(data.script?.targetUrl || componentUrl);
    setStatus(data.script?.status ?? "draft");
    setNotes("");
    setDirty(false);
    if (data.recentRuns.length > 0) {
      setActiveRun(data.recentRuns[0]);
    } else {
      setActiveRun(null);
    }
  }, [testcaseComponent]);

  const loadScript = useCallback(async () => {
    setError(null);
    try {
      const data = await getTestCaseScript(projectId, testcaseId);
      applyLoadedState(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load automation script.");
    } finally {
      setLoading(false);
    }
  }, [projectId, testcaseId, applyLoadedState]);

  useEffect(() => {
    let cancelled = false;
    getTestCaseScript(projectId, testcaseId)
      .then((data) => {
        if (!cancelled) applyLoadedState(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load automation script.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [projectId, testcaseId, applyLoadedState, stopPolling]);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.source !== window || !event.data || typeof event.data !== "object") return;
      if (event.data.type === "TESTPILOT_RECORDER_PONG") {
        setExtensionReady(true);
      } else if (
        event.data.type === "TESTPILOT_RECORDER_SAVED" &&
        event.data.projectId === projectId &&
        event.data.testcaseId === testcaseId
      ) {
        void loadScript();
      } else if (
        event.data.type === "TESTPILOT_HEADED_RUN_REPORTED" &&
        event.data.projectId === projectId &&
        event.data.testcaseId === testcaseId
      ) {
        void loadScript();
        setSuccess(
          event.data.status === "passed"
            ? "Headed Chrome run passed and report was generated."
            : "Headed Chrome run finished with failures and report was generated."
        );
      }
    }
    function onFocusOrVisible() {
      if (document.visibilityState === "visible" && !dirty) {
        void loadScript();
      }
    }
    window.addEventListener("message", onMessage);
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.postMessage({ type: "TESTPILOT_RECORDER_PING" }, "*");
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [projectId, testcaseId, dirty, loadScript]);

  useEffect(() => {
    if (!activeRun || (activeRun.status !== "queued" && activeRun.status !== "running")) {
      stopPolling();
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await getTestCaseScriptRun(projectId, testcaseId, activeRun.id);
        if (cancelled) return;
        setActiveRun(res.run);
        if (res.run.status === "queued" || res.run.status === "running") {
          pollTimerRef.current = setTimeout(poll, 1500);
        } else {
          setRunning(false);
          const refreshed = await getTestCaseScript(projectId, testcaseId);
          if (!cancelled) setState(refreshed);
        }
      } catch {
        if (!cancelled) {
          setRunning(false);
        }
      }
    };
    pollTimerRef.current = setTimeout(poll, 1500);
    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [activeRun, projectId, testcaseId, stopPolling]);

  useEffect(() => {
    if (!agentJob || agentJob.stage === "completed" || agentJob.stage === "failed") return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await getAutomationAgentJob(projectId, agentJob.id);
        if (cancelled) return;
        setAgentJob(res.job);
        if (res.job.stage === "completed" || res.job.stage === "failed") {
          await loadScript();
          if (res.job.stage === "completed") {
            const wasHealed = res.job.mode === "heal" || res.job.attempt > 1;
            setSuccess(
              wasHealed
                ? "3-Agent healer passed verification and saved the script as 'Requires Review' pending human approval."
                : "3-Agent pipeline verified and saved the Playwright script."
            );
          } else if (res.job.errorMessage) {
            setError(res.job.errorMessage);
          }
        }
      } catch {
        // Ignore transient poll error
      }
    }, 1500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [agentJob, projectId, loadScript]);

  async function handleReviewScript(decision: "approve" | "reject") {
    if (!state?.script) return;
    setReviewingScript(true);
    setError(null);
    setSuccess(null);
    try {
      const updated = await reviewTestCaseScript(projectId, testcaseId, {
        decision,
        versionId: state.script.activeVersionId ?? undefined
      });
      applyLoadedState(updated);
      setShowOriginalDiff(false);
      setSuccess(
        decision === "approve"
          ? "Healed script re-verified and approved as Verified."
          : "Healed script rejected and reverted to previous version."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${decision} healed script.`);
    } finally {
      setReviewingScript(false);
    }
  }

  async function handleSave() {
    if (!scriptContent.trim()) {
      setError("Script content cannot be empty.");
      return;
    }
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const updated = await saveTestCaseScript(projectId, testcaseId, {
        scriptContent,
        framework: "playwright-ts",
        targetUrl: targetUrl.trim() || null,
        status,
        notes: notes.trim() || null,
      });
      applyLoadedState(updated);
      setSuccess(`Saved version v${updated.script?.activeVersion ?? 1}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save automation script.");
    } finally {
      setSaving(false);
    }
  }

  const recheckExtension = useCallback(async (): Promise<boolean> => {
    setCheckingExtension(true);
    try {
      const ok = await new Promise<boolean>((resolve) => {
        const timeout = setTimeout(() => {
          window.removeEventListener("message", onPong);
          resolve(false);
        }, 600);
        function onPong(event: MessageEvent) {
          if (event.source !== window || event.data?.type !== "TESTPILOT_RECORDER_PONG") return;
          clearTimeout(timeout);
          window.removeEventListener("message", onPong);
          resolve(true);
        }
        window.addEventListener("message", onPong);
        window.postMessage({ type: "TESTPILOT_RECORDER_PING" }, "*");
      });
      setExtensionReady(ok);
      if (ok) setShowInstallModal(false);
      return ok;
    } finally {
      setCheckingExtension(false);
    }
  }, []);

  async function handleRun() {
    if (!extensionReady && !(await recheckExtension())) {
      setShowInstallModal(true);
      return;
    }
    if (runMode === "headed") {
      await handleDebugInExtension(true);
      return;
    }
    setError(null);
    setSuccess(null);
    setRunning(true);
    try {
      if (dirty) {
        const updated = await saveTestCaseScript(projectId, testcaseId, {
          scriptContent,
          framework: "playwright-ts",
          targetUrl: targetUrl.trim() || null,
          status,
          notes: notes.trim() || "Auto-saved before run",
        });
        applyLoadedState(updated);
      }
      const res = await runTestCaseScript(projectId, testcaseId, {
        targetUrl: targetUrl.trim() || null,
        browser: selectedBrowser,
      });
      setActiveRun(res.run);
    } catch (err) {
      setRunning(false);
      setError(err instanceof Error ? err.message : "Failed to start script run.");
    }
  }

  async function handleActivateVersion(versionId: string) {
    setError(null);
    setSuccess(null);
    try {
      const updated = await activateTestCaseScriptVersion(projectId, testcaseId, versionId);
      applyLoadedState(updated);
      setSuccess(`Activated version v${updated.script?.activeVersion ?? ""}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to restore version.");
    }
  }

  async function handleDelete() {
    const activeVersionId = state?.script?.activeVersionId;
    const deletedVersionNum = state?.script?.activeVersion;
    setDeleting(true);
    setError(null);
    setSuccess(null);
    try {
      if (activeVersionId) {
        const updated = await deleteTestCaseScriptVersion(projectId, testcaseId, activeVersionId);
        applyLoadedState(updated);
        setSuccess(
          updated.script
            ? `Deleted version v${deletedVersionNum ?? ""}. Active version is now v${updated.script.activeVersion ?? ""}.`
            : "Automation script removed."
        );
      } else {
        await deleteTestCaseScript(projectId, testcaseId);
        setState({ script: null, versions: [], recentRuns: [] });
        setScriptContent("");
        setTargetUrl("");
        setStatus("draft");
        setNotes("");
        setDirty(false);
        setActiveRun(null);
        setSuccess("Automation script removed.");
      }
      setShowDeleteConfirm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete script version.");
      setShowDeleteConfirm(false);
    } finally {
      setDeleting(false);
    }
  }

  async function handleAiGenerate() {
    const trimmedUrl = targetUrl.trim() || extractTargetUrlFromComponent(testcaseComponent);
    if (!trimmedUrl) {
      const comp = (testcaseComponent || "").trim();
      if (effectiveScriptKind === "api" && comp) {
        setError(
          `Endpoint "${comp}" found in Component, but a Base API URL (e.g. https://api.staging.example.com) is required in Target Base API URL below.`
        );
      } else {
        setError("Enter a Target URL below before running the 3-Agent generator.");
      }
      return;
    }
    if (!targetUrl.trim()) {
      setTargetUrl(trimmedUrl);
    }
    setStartingAgent(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await startTestCaseAiGenerate(projectId, testcaseId, {
        targetUrl: trimmedUrl,
        scriptKind: scriptKindOverride,
      });
      setAgentJob(res.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start 3-Agent pipeline.");
    } finally {
      setStartingAgent(false);
    }
  }

  async function handleAiHeal() {
    setStartingAgent(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await startTestCaseAiHeal(projectId, testcaseId, {
        targetUrl: targetUrl.trim() || null,
      });
      setAgentJob(res.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start Healer agent.");
    } finally {
      setStartingAgent(false);
    }
  }

  async function handleLaunchRecorder() {
    if (!extensionReady && !(await recheckExtension())) {
      setShowInstallModal(true);
      return;
    }
    const trimmedUrl = targetUrl.trim();
    if (!trimmedUrl) {
      setError("Enter a Target URL below before launching the Web Recorder.");
      return;
    }
    try {
      const parsed = new URL(trimmedUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        setError("Target URL must use http:// or https://.");
        return;
      }
    } catch {
      setError("Target URL must be a valid URL (e.g. https://staging.example.com).");
      return;
    }

    setLaunchingRecorder(true);
    setError(null);
    setSuccess(null);
    try {
      const session = await createTestCaseRecorderSession(projectId, testcaseId);
      const ack = await new Promise<{ ok: boolean; error?: string | null }>((resolve) => {
        const timeout = setTimeout(() => {
          window.removeEventListener("message", handleAck);
          resolve({
            ok: false,
            error: "RuangQA Web Recorder extension not detected. Load sdk/chrome-recorder in chrome://extensions and reload this page.",
          });
        }, 1200);

        function handleAck(event: MessageEvent) {
          if (event.source !== window || event.data?.type !== "TESTPILOT_START_RECORDING_ACK") return;
          clearTimeout(timeout);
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
              incognito: browserSessionMode === "incognito",
            },
          },
          "*"
        );
      });

      if (!ack.ok) {
        setError(ack.error || "Failed to launch Web Recorder.");
        return;
      }
      setExtensionReady(true);
      setSuccess(
        browserSessionMode === "incognito"
          ? "Web Recorder opened in a clean Incognito window. Click Save Script in the floating modal when done."
          : "Web Recorder opened in a new tab. Click Save Script in the floating modal when done."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start Web Recorder session.");
    } finally {
      setLaunchingRecorder(false);
    }
  }

  async function handleDebugInExtension(autoRun = false) {
    if (!extensionReady && !(await recheckExtension())) {
      setShowInstallModal(true);
      return;
    }
    if (!scriptContent.trim()) {
      setError("Write or record a Playwright spec before debugging.");
      return;
    }
    setLaunchingRecorder(true);
    setError(null);
    setSuccess(null);
    try {
      if (autoRun && dirty) {
        const updated = await saveTestCaseScript(projectId, testcaseId, {
          scriptContent,
          framework: "playwright-ts",
          targetUrl: targetUrl.trim() || null,
          status,
          notes: notes.trim() || "Auto-saved before headed run",
        });
        applyLoadedState(updated);
      }
      const issued = await createTestCaseRecorderSession(projectId, testcaseId);
      const session = {
        apiBaseUrl: API_BASE,
        token: issued.token,
        projectId: issued.projectId,
      };

      const ack = await new Promise<{ ok: boolean; error?: string | null }>((resolve) => {
        const timeout = setTimeout(() => {
          window.removeEventListener("message", handleAck);
          resolve({
            ok: false,
            error: "RuangQA Chrome extension not detected. Load sdk/chrome-recorder in chrome://extensions and reload this page.",
          });
        }, 1200);

        function handleAck(event: MessageEvent) {
          if (event.source !== window || event.data?.type !== "TESTPILOT_START_DEBUG_ACK") return;
          clearTimeout(timeout);
          window.removeEventListener("message", handleAck);
          resolve({ ok: Boolean(event.data.ok), error: event.data.error });
        }

        window.addEventListener("message", handleAck);
        window.postMessage(
          {
            type: "TESTPILOT_START_DEBUG",
            payload: {
              apiBaseUrl: session?.apiBaseUrl || null,
              token: session?.token || null,
              projectId: session?.projectId || null,
              testcaseId,
              testcaseTitle,
              testcaseExternalId,
              targetUrl: targetUrl.trim() || null,
              scriptContent,
              autoRun,
              incognito: browserSessionMode === "incognito",
            },
          },
          "*"
        );
      });

      if (!ack.ok) {
        setError(ack.error || "Failed to launch Chrome Extension runner.");
        return;
      }
      setExtensionReady(true);
      setSuccess(
        autoRun
          ? browserSessionMode === "incognito"
            ? "Playwright started in a clean Incognito window via Extension. Report will appear when execution completes."
            : "Playwright started in visible Chrome tab via Extension. Report will appear when execution completes."
          : browserSessionMode === "incognito"
            ? "Step-by-Step Debugger opened in a clean Incognito window."
            : "Step-by-Step Debugger opened in a new Chrome tab."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to launch Chrome Extension runner.");
    } finally {
      setLaunchingRecorder(false);
    }
  }

  function jumpToLine(lineNumber: number) {
    const el = textareaRef.current;
    if (!el) return;
    const lines = scriptContent.split("\n");
    const targetIdx = Math.max(0, Math.min(lineNumber - 1, lines.length - 1));
    let start = 0;
    for (let i = 0; i < targetIdx; i += 1) {
      start += lines[i].length + 1;
    }
    const end = start + lines[targetIdx].length;
    el.focus();
    el.setSelectionRange(start, end);
  }

  function handleDownload() {
    if (!scriptContent.trim()) return;
    const slug = (testcaseExternalId || testcaseId).replace(/[^a-zA-Z0-9_-]+/g, "-").toLowerCase();
    const blob = new Blob([scriptContent], { type: "text/typescript;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug}.spec.ts`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12">
        <div className="flex items-center gap-2 text-sm text-[var(--muted)]">
          <IconLoader2 size={16} className="animate-spin" />
          Loading automation script...
        </div>
      </div>
    );
  }

  const isRunning = running || activeRun?.status === "queued" || activeRun?.status === "running";

  return (
    <div className="space-y-5 px-6 py-5">
      {error && (
        <p className="rounded-lg border border-[var(--error)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--error-foreground)]">
          {error}
        </p>
      )}
      {success && (
        <p className="rounded-lg border border-[var(--success)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--success-foreground)]">
          {success}
        </p>
      )}

      {/* Header bar: Title/Status + Primary Actions (Save & Run) */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--background)]">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <IconCode size={18} className="shrink-0 text-[var(--brand-primary)]" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[var(--foreground)]">Playwright (TypeScript)</span>
                {state?.script?.activeVersion != null && (
                  <StatusChip tone="brand">v{state.script.activeVersion}</StatusChip>
                )}
                {state?.script?.source && (
                  <StatusChip tone="neutral">{state.script.source}</StatusChip>
                )}
                <StatusChip tone={effectiveScriptKind === "api" ? "brand" : "neutral"}>
                  {effectiveScriptKind === "api" ? "API ({ request })" : "UI ({ page })"}
                </StatusChip>
                {testcaseScenarioType && (
                  <StatusChip tone="neutral">{testcaseScenarioType}</StatusChip>
                )}
                {extensionReady ? (
                  <StatusChip tone="success">Extension Connected</StatusChip>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowInstallModal(true)}
                    className="inline-flex items-center"
                    title="Click to install RuangQA Chrome Extension"
                  >
                    <StatusChip tone="warning">Extension Required</StatusChip>
                  </button>
                )}
              </div>
              <p className="text-xs text-[var(--muted)]">
                Write or paste an executable Playwright spec for this test case.
              </p>
            </div>
          </div>

          {/* Primary Actions: Run */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="shadow-button inline-flex items-center overflow-hidden rounded-[6px] bg-[var(--secondary)]">
              <select
                value={runMode}
                onChange={(e) => setRunMode(e.target.value as "headless" | "headed")}
                aria-label="Playwright run mode"
                className="h-8 bg-transparent px-2 text-xs font-medium text-[var(--foreground)] focus:outline-none"
              >
                <option value="headless">Headless (Server)</option>
                <option value="headed">Headed (Extension)</option>
              </select>
              {runMode === "headless" && (
                <select
                  value={selectedBrowser}
                  onChange={(e) => setSelectedBrowser(e.target.value as TestScriptBrowser)}
                  aria-label="Playwright browser"
                  className="h-8 border-l border-[var(--border)] bg-transparent px-2 text-xs font-medium text-[var(--foreground)] focus:outline-none"
                >
                  <option value="chromium">Chromium</option>
                  <option value="firefox">Firefox</option>
                  <option value="webkit">WebKit (Safari)</option>
                  <option value="all">All Browsers</option>
                </select>
              )}
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleRun}
                disabled={(runMode === "headless" ? isRunning : launchingRecorder) || !scriptContent.trim()}
                className="rounded-none border-l border-[var(--border)]"
              >
                {(runMode === "headless" ? isRunning : launchingRecorder) ? (
                  <IconLoader2 size={14} className="animate-spin" />
                ) : (
                  <IconPlayerPlay size={14} />
                )}
                {runMode === "headless"
                  ? isRunning
                    ? "Running..."
                    : "Run Playwright"
                  : launchingRecorder
                    ? "Launching..."
                    : "Run in Chrome"}
              </Button>
            </div>
          </div>
        </div>

        {/* Secondary Toolbar: Grouped by AI, Extension, and File Utilities */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 px-4 py-2">
          {/* AI & Data group */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--muted-soft)]">
              AI
            </span>
            <select
              value={scriptKindOverride}
              onChange={(e) => setScriptKindOverride(e.target.value as RequestedScriptKind)}
              aria-label="Automation generation mode"
              title="Choose Auto (detect from test case type), API Request ({ request }), or UI Browser ({ page })"
              className="h-7 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-xs font-medium text-[var(--foreground)] focus:outline-none"
            >
              <option value="auto">Auto ({autoScriptKind === "api" ? "API" : "UI"})</option>
              <option value="api">API Request</option>
              <option value="ui">UI Browser</option>
            </select>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleAiGenerate}
              disabled={startingAgent || Boolean(agentJob && agentJob.stage !== "completed" && agentJob.stage !== "failed")}
              title={
                effectiveScriptKind === "api"
                  ? "API Mode: Parse endpoint/payload from test case and generate Playwright APIRequestContext ({ request }) spec"
                  : "UI Mode: Planner inspects live DOM/ARIA, Generator writes grounded spec, Healer verifies"
              }
            >
              {startingAgent || (agentJob && agentJob.stage !== "completed" && agentJob.stage !== "failed") ? (
                <IconLoader2 size={13} className="animate-spin" />
              ) : (
                <IconSparkles size={13} />
              )}
              Generate
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleZyraTestData()}
              disabled={generatingData}
              title="Generate valid, boundary, invalid, and security test datasets with Asisten QA"
            >
              {generatingData ? <IconLoader2 size={13} className="animate-spin" /> : <IconSparkles size={13} />}
              Test Data
            </Button>
            {activeRun && (activeRun.status === "failed" || activeRun.status === "error") && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleAiHeal}
                  disabled={startingAgent || Boolean(agentJob && agentJob.stage !== "completed" && agentJob.stage !== "failed")}
                  title="Analyze failure and auto-fix with Healer agent"
                >
                  <IconWand size={13} />
                  Heal
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleZyraTriage()}
                  disabled={triagingRun}
                  title="Have Asisten QA triage this failure and draft a bug report"
                >
                  {triagingRun ? <IconLoader2 size={13} className="animate-spin" /> : <IconBug size={13} />}
                  Triage Bug
                </Button>
              </>
            )}
          </div>

          {/* Browser Extension group (hidden in API mode) */}
          {effectiveScriptKind !== "api" && (
            <>
              <div className="hidden h-4 w-px bg-[var(--border)] sm:block" />

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--muted-soft)]">
                  Extension
                </span>
                <select
                  value={browserSessionMode}
                  onChange={(e) => setBrowserSessionMode(e.target.value as "normal" | "incognito")}
                  aria-label="Chrome session mode"
                  title="Choose whether to open Chrome in your current profile or a clean Incognito window (requires Allow in Incognito in chrome://extensions)"
                  className="h-7 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-xs font-medium text-[var(--foreground)] focus:outline-none"
                >
                  <option value="normal">Current browser</option>
                  <option value="incognito">Incognito (clean)</option>
                </select>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleLaunchRecorder}
                  disabled={launchingRecorder}
                  title={extensionReady ? "Chrome extension connected" : "Requires sdk/chrome-recorder Chrome extension"}
                >
                  {launchingRecorder ? (
                    <IconLoader2 size={13} className="animate-spin" />
                  ) : (
                    <IconPlayerRecord size={13} className={extensionReady ? "text-[var(--error)]" : undefined} />
                  )}
                  {launchingRecorder ? "Launching..." : "Record"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => handleDebugInExtension(false)}
                  disabled={launchingRecorder || !scriptContent.trim()}
                  title="Step through each Playwright line in Chrome"
                >
                  <IconBug size={13} />
                  Debug
                </Button>
              </div>
            </>
          )}

          {/* Code / File Utilities */}
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {!scriptContent.trim() && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setScriptContent(buildStarterTemplate(testcaseTitle, testcaseExternalId, targetUrl, effectiveScriptKind));
                  setDirty(true);
                }}
              >
                Insert Template
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Live 3-Agent Pipeline Stepper */}
      {agentJob && (
        <div className="space-y-3 rounded-xl border border-[var(--brand-primary)]/40 bg-[var(--background)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <IconSparkles size={16} className="text-[var(--brand-primary)]" />
              <span className="text-xs font-semibold uppercase tracking-wider">3-Agent Pipeline ({agentJob.mode})</span>
              <StatusChip
                tone={
                  agentJob.stage === "completed"
                    ? "success"
                    : agentJob.stage === "failed"
                      ? "error"
                      : "warning"
                }
              >
                {agentJob.stage}
              </StatusChip>
              {agentJob.attempt > 0 && (
                <span className="text-xs text-[var(--muted)]">
                  Attempt {agentJob.attempt}/{agentJob.maxAttempts}
                </span>
              )}
            </div>
            {(agentJob.stage === "completed" || agentJob.stage === "failed") && (
              <button
                type="button"
                onClick={() => setAgentJob(null)}
                className="text-xs text-[var(--muted)] hover:text-[var(--foreground)]"
              >
                Dismiss
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
            {[
              { key: "planning", label: "1. Planner (ARIA Inspect)" },
              { key: "generating", label: "2. Generator (Playwright TS)" },
              { key: "healing", label: "3. Healer (Verify & Fix)" },
            ].map((step, idx) => {
              const stageOrder = ["queued", "planning", "generating", "running", "healing", "completed"];
              const curIdx = stageOrder.indexOf(agentJob.stage);
              const stepIdx = idx === 0 ? 1 : idx === 1 ? 2 : 3;
              const isDone = agentJob.stage === "completed" || curIdx > stepIdx;
              const isActive =
                (idx === 0 && agentJob.stage === "planning") ||
                (idx === 1 && agentJob.stage === "generating") ||
                (idx === 2 && (agentJob.stage === "running" || agentJob.stage === "healing"));
              return (
                <div
                  key={step.key}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${
                    isActive
                      ? "border-[var(--brand-primary)] bg-[var(--brand-primary)]/10"
                      : isDone
                        ? "border-[var(--success)]/40 bg-[var(--surface)]"
                        : "border-[var(--border-subtle)] bg-[var(--surface)] opacity-70"
                  }`}
                >
                  {isActive ? (
                    <IconLoader2 size={14} className="shrink-0 animate-spin text-[var(--brand-primary)]" />
                  ) : isDone ? (
                    <IconCheck size={14} className="shrink-0 text-[var(--success)]" />
                  ) : agentJob.stage === "failed" ? (
                    <IconX size={14} className="shrink-0 text-[var(--error)]" />
                  ) : (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--muted)]" />
                  )}
                  <span className="font-medium">{step.label}</span>
                </div>
              );
            })}
          </div>

          {agentJob.logs.length > 0 && (
            <div className="max-h-28 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-2.5 font-mono text-[11px] text-[var(--muted)] space-y-1">
              {agentJob.logs.slice(-6).map((l, i) => (
                <div key={i}>
                  <span className="text-[var(--foreground)]">[{l.stage}]</span> {l.message}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Metadata fields */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field className="sm:col-span-2">
          <FieldLabel>
            {effectiveScriptKind === "api" ? "Target Base API URL" : "Target Base URL (optional)"}
          </FieldLabel>
          <Input
            type="url"
            value={targetUrl}
            onChange={(e) => {
              setTargetUrl(e.target.value);
              setDirty(true);
            }}
            placeholder={effectiveScriptKind === "api" ? "https://api.staging.example.com" : "https://staging.example.com"}
          />
        </Field>
        <Field>
          <FieldLabel>Script Status</FieldLabel>
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as TestScriptStatus);
              setDirty(true);
            }}
            className="field-surface h-8 w-full rounded-[6px] px-3 text-[13px] font-medium text-[var(--foreground)] focus:outline-none"
          >
            <option value="draft">Draft</option>
            <option value="requires_review" disabled={status !== "requires_review"}>
              Requires Review
            </option>
            <option value="verified" disabled={state?.script?.status === "requires_review"}>
              Verified
            </option>
            <option value="archived">Archived</option>
          </select>
        </Field>
      </div>

      {state?.script?.status === "requires_review" && (() => {
        const activeVer = state.versions.find((v) => v.id === state.script?.activeVersionId) ?? state.versions[0];
        const prevVer = state.versions.find((v) => v.id !== activeVer?.id && v.reviewDecision !== "rejected");
        const analysis = activeVer?.assertionAnalysis;
        const patch = activeVer?.healingPatch;
        const verSummary = activeVer?.verificationSummary;
        const approvalBlocked = verSummary ? !verSummary.eligibleForApproval : false;
        return (
          <div
            data-testid="healer-review-banner"
            className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-soft)] p-4 text-xs space-y-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <StatusChip tone="warning">Requires Review</StatusChip>
                  <span className="font-semibold text-[var(--foreground)]">
                    AI-Healed Script (v{activeVer?.version ?? "?"}) Awaiting Human Approval
                  </span>
                </div>
                <p className="text-[var(--warning-foreground)]">
                  Healed scripts are never auto-promoted to Verified. Inspect the assertion integrity check and approve to re-verify against the target URL, or reject to revert.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {prevVer && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setShowOriginalDiff((v) => !v)}
                  >
                    {showOriginalDiff ? "Hide" : "Compare"} Original (v{prevVer.version})
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={reviewingScript}
                  onClick={() => void handleReviewScript("reject")}
                >
                  <IconX size={13} />
                  Reject &amp; Revert
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={reviewingScript || approvalBlocked}
                  title={approvalBlocked && verSummary?.ineligibleReasons.length ? verSummary.ineligibleReasons.join("; ") : undefined}
                  onClick={() => void handleReviewScript("approve")}
                >
                  {reviewingScript ? <IconLoader2 size={13} className="animate-spin" /> : <IconCheck size={13} />}
                  Approve &amp; Verify
                </Button>
              </div>
            </div>

            {verSummary && (
              <div
                data-testid="differential-verification-summary"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-3 space-y-1.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[var(--foreground)]">Differential Verification:</span>
                  <StatusChip
                    tone={
                      verSummary.finalOutcome === "VERIFIED_PASS"
                        ? "success"
                        : verSummary.finalOutcome === "FLAKY" || verSummary.finalOutcome === "INCONCLUSIVE"
                          ? "warning"
                          : "error"
                    }
                  >
                    {verSummary.outcomeLabel}
                  </StatusChip>
                  <span className="text-[var(--muted)]">
                    Oracle: {verSummary.oracleCompleteness}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] text-[var(--foreground)] pt-1">
                  <div>
                    <span className="font-semibold">Baseline:</span> {verSummary.baselineOutcome} (
                    {verSummary.baseline.passedTests} passed / {verSummary.baseline.failedTests} failed / {verSummary.baseline.skippedTests} skipped)
                  </div>
                  {verSummary.candidate && (
                    <div>
                      <span className="font-semibold">Healed Candidate:</span>{" "}
                      {verSummary.candidate.passedTests} passed / {verSummary.candidate.failedTests} failed / {verSummary.candidate.skippedTests} skipped ({verSummary.candidate.durationMs}ms)
                    </div>
                  )}
                  <div>
                    <span className="font-semibold">Repeat Verification:</span>{" "}
                    {verSummary.repeat.required
                      ? `${verSummary.repeat.passedRuns}/${verSummary.repeat.runsExecuted} passed${verSummary.repeat.flakyDetected ? " (Flaky)" : ""}`
                      : "Not required"}
                  </div>
                </div>
                {verSummary.ineligibleReasons.length > 0 && (
                  <p className="text-[11px] text-[var(--error-foreground)]">
                    Approval blocked: {verSummary.ineligibleReasons.join(" | ")}
                  </p>
                )}
              </div>
            )}

            {analysis && (
              <div
                data-testid="assertion-integrity-summary"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-3 space-y-1.5"
              >
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[var(--foreground)]">Assertion Integrity:</span>
                  <StatusChip
                    tone={
                      analysis.classification === "SAFE" || analysis.status === "preserved"
                        ? "success"
                        : analysis.classification === "BLOCKED" || analysis.status === "modified"
                          ? "error"
                          : "warning"
                    }
                  >
                    {analysis.classification ?? analysis.status}
                  </StatusChip>
                  <span className="text-[var(--muted)]">
                    ({analysis.originalCount} original → {analysis.healedCount} healed)
                  </span>
                </div>
                {patch && (
                  <div className="space-y-1 text-[11px] text-[var(--foreground)]">
                    <div><span className="font-semibold">Diagnosis:</span> {patch.diagnosis}</div>
                    <div><span className="font-semibold">Rationale:</span> {patch.rationale}</div>
                  </div>
                )}
                <p className="text-[var(--foreground)]">{analysis.summary}</p>
                {analysis.affectedAssertions && analysis.affectedAssertions.length > 0 && (
                  <p className="font-mono text-[11px] text-[var(--muted)]">
                    Affected assertions: {analysis.affectedAssertions.join(" | ")}
                  </p>
                )}
                {analysis.removedAssertions.length > 0 && (
                  <p className="font-mono text-[11px] text-[var(--error-foreground)]">
                    Removed: {analysis.removedAssertions.join(" | ")}
                  </p>
                )}
                {analysis.modifiedAssertions.length > 0 && (
                  <p className="font-mono text-[11px] text-[var(--error-foreground)]">
                    Modified: {analysis.modifiedAssertions.join(" | ")}
                  </p>
                )}
                {analysis.addedConditionalAssertions.length > 0 && (
                  <p className="font-mono text-[11px] text-[var(--warning-foreground)]">
                    Conditionalized: {analysis.addedConditionalAssertions.join(" | ")}
                  </p>
                )}
              </div>
            )}

            {showOriginalDiff && prevVer && (
              <div className="space-y-3">
                {patch?.unifiedDiff && (
                  <div className="space-y-1">
                    <div className="font-semibold text-[var(--muted)]">Unified Patch Diff</div>
                    <pre className="max-h-44 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-2.5 font-mono text-[11px] text-[var(--foreground)]">
                      {patch.unifiedDiff}
                    </pre>
                  </div>
                )}
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="space-y-1">
                    <div className="font-semibold text-[var(--muted)]">Original (v{prevVer.version})</div>
                    <pre className="max-h-56 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-2.5 font-mono text-[11px] text-[var(--foreground)]">
                      {prevVer.scriptContent}
                    </pre>
                  </div>
                  <div className="space-y-1">
                    <div className="font-semibold text-[var(--muted)]">Proposed Healed (v{activeVer?.version})</div>
                    <pre className="max-h-56 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-2.5 font-mono text-[11px] text-[var(--foreground)]">
                      {activeVer?.scriptContent}
                    </pre>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Code editor */}
      <Field>
        <div className="flex items-center justify-between gap-2">
          <FieldLabel>Playwright Spec Code</FieldLabel>
          {activeRun && parsePlaywrightErrorLine(activeRun.errorMessage) && (
            <button
              type="button"
              onClick={() => jumpToLine(parsePlaywrightErrorLine(activeRun.errorMessage)!)}
              className="text-xs font-medium text-[var(--error-foreground)] underline hover:opacity-80"
            >
              Jump to failing line {parsePlaywrightErrorLine(activeRun.errorMessage)}
            </button>
          )}
        </div>
        <textarea
          ref={textareaRef}
          value={scriptContent}
          onChange={(e) => {
            setScriptContent(e.target.value);
            setDirty(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Tab") {
              e.preventDefault();
              const target = e.currentTarget;
              const start = target.selectionStart;
              const end = target.selectionEnd;
              const next = scriptContent.slice(0, start) + "  " + scriptContent.slice(end);
              setScriptContent(next);
              setDirty(true);
              requestAnimationFrame(() => {
                target.selectionStart = target.selectionEnd = start + 2;
              });
            }
          }}
          rows={15}
          spellCheck={false}
          placeholder={`import { test, expect } from "@playwright/test";\n\ntest("...", async ({ page }) => {\n  ...\n});`}
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] p-3.5 font-mono text-xs leading-relaxed text-[var(--foreground)] focus:border-[var(--brand-primary)] focus:outline-none"
        />
        <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
          {scriptContent.trim() && (
            <>
              <CopyButton value={scriptContent} label="Copy" />
              <Button type="button" variant="secondary" size="sm" onClick={handleDownload}>
                <IconDownload size={13} />
                .spec.ts
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleSave}
            disabled={saving || !dirty || !scriptContent.trim()}
          >
            <IconDeviceFloppy size={14} />
            {saving ? "Saving..." : "Save Script"}
          </Button>
        </div>
      </Field>

      <Field>
        <FieldLabel>Version Note (optional)</FieldLabel>
        <Input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g. Updated login selector for staging"
        />
      </Field>

      {testDataResult && (
        <div data-slot="card" className="shadow-card rounded-[8px] bg-[var(--card)] p-4 text-xs space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <IconSparkles size={14} className="text-[var(--brand-primary)]" />
              <span className="font-semibold text-[var(--foreground)]">Asisten QA Test Data &amp; Boundary Cases</span>
            </div>
            <div className="flex items-center gap-2">
              <CopyButton value={testDataResult.playwrightFixtureSnippet} label="Copy Fixture" />
              <button
                type="button"
                onClick={() => setTestDataResult(null)}
                className="text-[var(--muted)] hover:text-[var(--foreground)]"
                title="Dismiss"
              >
                <IconX size={14} />
              </button>
            </div>
          </div>
          <p className="text-[var(--foreground-muted)]">{testDataResult.summary}</p>
          <div className="max-h-56 overflow-auto rounded border border-[var(--border-subtle)]">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-[var(--surface-muted)] text-[var(--muted)]">
                <tr>
                  <th className="px-2 py-1.5">Category</th>
                  <th className="px-2 py-1.5">Scenario</th>
                  <th className="px-2 py-1.5">Input</th>
                  <th className="px-2 py-1.5">Expected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {testDataResult.datasets.map((row, idx) => (
                  <tr key={idx}>
                    <td className="px-2 py-1.5 font-mono uppercase">{row.category}</td>
                    <td className="px-2 py-1.5 font-medium text-[var(--foreground)]">{row.name}</td>
                    <td className="px-2 py-1.5 font-mono text-[10px]">{JSON.stringify(row.input)}</td>
                    <td className="px-2 py-1.5 text-[var(--foreground-muted)]">{row.expectedBehavior}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Latest Run Output */}
      {activeRun && (
        <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--background)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                Latest Execution
              </span>
              <StatusChip tone={runStatusTone(activeRun.status)}>{activeRun.status}</StatusChip>
              {activeRun.durationMs != null && (
                <span className="text-xs text-[var(--muted)]">{activeRun.durationMs} ms</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {activeRun.cycleId && (
                <Link
                  href={`/projects/${projectId}/cycles/${activeRun.cycleId}`}
                  className="text-xs font-medium text-[var(--accent-light)] hover:underline"
                >
                  View in Test Runs →
                </Link>
              )}
              <Button type="button" variant="ghost" size="sm" onClick={loadScript} title="Refresh">
                <IconRefresh size={14} />
              </Button>
            </div>
          </div>

          {triageResult && (
            <div
              data-testid="zyra-triage-panel"
              className={`rounded-lg border p-3 text-xs space-y-2 ${
                triageResult.classification === "needs_triage"
                  ? "border-[var(--warning-border)] bg-[var(--warning-soft)]"
                  : "border-[var(--brand-primary)]/40 bg-[var(--brand-primary)]/5"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <IconSparkles
                    size={14}
                    className={
                      triageResult.classification === "needs_triage"
                        ? "text-[var(--warning-foreground)]"
                        : "text-[var(--brand-primary)]"
                    }
                  />
                  <span className="font-semibold text-[var(--foreground)]">Asisten QA Failure Triage</span>
                  <span
                    data-testid="zyra-triage-classification"
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                      triageResult.classification === "needs_triage"
                        ? "border border-[var(--warning-border)] bg-[var(--surface)] text-[var(--warning-foreground)]"
                        : "bg-[var(--brand-primary)]/15 text-[var(--brand-primary)]"
                    }`}
                  >
                    {triageResult.classification.replace(/_/g, " ")}
                  </span>
                  <span className="text-[11px] text-[var(--muted)]">
                    ({triageResult.confidence} confidence)
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {createdBugKey ? (
                    <span className="text-[11px] font-medium text-[var(--success-foreground)]">
                      Bug created: {createdBugKey}
                    </span>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      disabled={creatingBug || (triageResult.classification === "needs_triage" && !confirmNeedsTriageBug)}
                      onClick={() => void handleCreateBugFromTriage()}
                    >
                      {creatingBug ? <IconLoader2 size={12} className="animate-spin" /> : <IconBug size={12} />}
                      Create Bug Draft
                    </Button>
                  )}
                  <button
                    type="button"
                    onClick={() => setTriageResult(null)}
                    className="text-[var(--muted)] hover:text-[var(--foreground)]"
                    title="Dismiss"
                  >
                    <IconX size={14} />
                  </button>
                </div>
              </div>
              {triageResult.classification === "needs_triage" && (
                <div className="rounded border border-[var(--warning-border)] bg-[var(--surface)] px-2.5 py-2 text-[11px] text-[var(--warning-foreground)] space-y-1.5">
                  <p className="font-medium">
                    Manual triage required: AI could not reliably classify this failure as an application bug or test issue.
                  </p>
                  <label className="flex items-center gap-2 cursor-pointer text-[var(--foreground)]">
                    <input
                      type="checkbox"
                      checked={confirmNeedsTriageBug}
                      onChange={(e) => setConfirmNeedsTriageBug(e.target.checked)}
                      className="rounded border-[var(--border)]"
                    />
                    <span>I have reviewed the failure logs and confirm creating a bug draft anyway.</span>
                  </label>
                </div>
              )}
              <p className="text-[var(--foreground)]">
                <span className="font-semibold">Root Cause: </span>
                {triageResult.rootCause}
              </p>
              <p className="text-[var(--foreground-muted)]">
                <span className="font-semibold text-[var(--foreground)]">Suggested Fix: </span>
                {triageResult.suggestedFix}
              </p>
              <div className="rounded border border-[var(--border-subtle)] bg-[var(--surface)] p-2 text-[11px]">
                <div className="font-semibold text-[var(--foreground)]">
                  Bug Draft: {triageResult.bugDraft.title}
                </div>
                <div className="mt-1 text-[var(--muted)]">
                  Severity: {triageResult.bugDraft.severity} · Priority: {triageResult.bugDraft.priority}
                </div>
              </div>
            </div>
          )}

          {activeRun.failureAnalysis && (
            <div className="rounded-lg border border-[var(--error)]/40 bg-[var(--error)]/5 p-3 text-xs space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-[var(--error)]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--error-foreground)]">
                  {activeRun.failureAnalysis.category.replace(/_/g, " ")}
                </span>
                <span className="font-semibold text-[var(--foreground)]">
                  {activeRun.failureAnalysis.title}
                </span>
              </div>
              <p className="text-[var(--foreground-muted)]">{activeRun.failureAnalysis.summary}</p>
              {(activeRun.failureAnalysis.failedLine ||
                activeRun.failureAnalysis.selector ||
                activeRun.failureAnalysis.expected ||
                activeRun.failureAnalysis.received) && (
                <div className="grid gap-1 rounded border border-[var(--border-subtle)] bg-[var(--surface)] p-2 font-mono text-[11px]">
                  {activeRun.failureAnalysis.failedLine && (
                    <div>
                      <span className="text-[var(--foreground-muted)]">Line: </span>
                      <span className="text-[var(--foreground)]">{activeRun.failureAnalysis.failedLine}</span>
                    </div>
                  )}
                  {activeRun.failureAnalysis.selector && (
                    <div>
                      <span className="text-[var(--foreground-muted)]">Selector: </span>
                      <span className="text-[var(--foreground)]">{activeRun.failureAnalysis.selector}</span>
                    </div>
                  )}
                  {activeRun.failureAnalysis.expected && (
                    <div>
                      <span className="text-[var(--foreground-muted)]">Expected: </span>
                      <span className="text-[var(--success-foreground)]">{activeRun.failureAnalysis.expected}</span>
                    </div>
                  )}
                  {activeRun.failureAnalysis.received && (
                    <div>
                      <span className="text-[var(--foreground-muted)]">Received: </span>
                      <span className="text-[var(--error-foreground)]">{activeRun.failureAnalysis.received}</span>
                    </div>
                  )}
                </div>
              )}
              <div className="rounded border border-[var(--border-subtle)] bg-[var(--surface)]/70 px-2.5 py-1.5 text-[11px] text-[var(--foreground)]">
                <span className="font-semibold">Suggestion: </span>
                {activeRun.failureAnalysis.suggestion}
              </div>
            </div>
          )}

          {activeRun.errorMessage && (
            <pre className="max-h-40 overflow-auto rounded-lg border border-[var(--error)]/40 bg-[var(--surface)] p-3 font-mono text-[11px] text-[var(--error-foreground)] whitespace-pre-wrap">
              {activeRun.errorMessage}
            </pre>
          )}
          {activeRun.stdout && (
            <pre className="max-h-48 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-3 font-mono text-[11px] text-[var(--foreground)] whitespace-pre-wrap">
              {activeRun.stdout}
            </pre>
          )}
          {activeRun.cycleId &&
            activeRun.executionId &&
            activeRun.status !== "queued" &&
            activeRun.status !== "running" && (
              <ExecutionEvidencePanel
                key={`${activeRun.executionId}-${activeRun.status}`}
                cycleId={activeRun.cycleId}
                executionId={activeRun.executionId}
                readOnly
              />
            )}
        </div>
      )}

      {/* Version History & Danger Zone */}
      {state && state.versions.length > 0 && (
        <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--background)] p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
              <IconHistory size={14} />
              Version History ({state.versions.length})
            </div>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => setShowDeleteConfirm(true)}
              disabled={deleting}
            >
              <IconTrash size={14} />
              {deleting ? "Deleting..." : "Delete Script"}
            </Button>
          </div>
          <div className="divide-y divide-[var(--border-subtle)]">
            {state.versions.slice(0, 6).map((ver) => {
              const isActive = ver.id === state.script?.activeVersionId;
              return (
                <div key={ver.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-semibold text-[var(--foreground)]">v{ver.version}</span>
                    <span className="ml-2 text-[var(--muted)]">({ver.source})</span>
                    {ver.notes && <span className="ml-2 text-[var(--muted-soft)]">— {ver.notes}</span>}
                    <p className="text-[11px] text-[var(--muted)]">{formatDateTime(ver.createdAt)}</p>
                  </div>
                  {isActive ? (
                    <StatusChip tone="success">Active</StatusChip>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => handleActivateVersion(ver.id)}
                    >
                      Restore
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {showInstallModal && (
        <Modal
          open={showInstallModal}
          onClose={() => setShowInstallModal(false)}
          title="RuangQA Chrome Extension Required"
          className="max-w-2xl"
        >
          <div className="space-y-4 text-sm text-[var(--foreground)]">
            <p className="text-[13px] leading-relaxed text-[var(--muted)]">
              Untuk merekam, debug, atau menjalankan Playwright dari halaman ini, pasang ekstensi{" "}
              <strong className="font-semibold text-[var(--foreground)]">RuangQA Web Recorder</strong> di Google Chrome terlebih dahulu.
            </p>

            <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)]/40">
              <div className="flex items-start gap-3 px-4 py-3">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)] text-[11px] font-semibold text-[var(--foreground)] tabular-nums">
                  1
                </span>
                <div className="text-xs leading-relaxed text-[var(--muted)]">
                  Klik <strong className="text-[var(--foreground)]">Download Extension (.zip)</strong> di bawah lalu ekstrak foldernya.
                </div>
              </div>

              <div className="flex items-start gap-3 px-4 py-3">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)] text-[11px] font-semibold text-[var(--foreground)] tabular-nums">
                  2
                </span>
                <div className="flex flex-1 flex-wrap items-center justify-between gap-2 text-xs leading-relaxed text-[var(--muted)]">
                  <span>
                    Buka{" "}
                    <code className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--foreground)]">
                      chrome://extensions/
                    </code>{" "}
                    di Chrome dan aktifkan <strong className="text-[var(--foreground)]">Developer mode</strong>.
                  </span>
                  <CopyButton value="chrome://extensions/" label="Copy URL" copiedLabel="Copied" variant="secondary" className="h-7 px-2 text-[11px]" />
                </div>
              </div>

              <div className="flex items-start gap-3 px-4 py-3">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)] text-[11px] font-semibold text-[var(--foreground)] tabular-nums">
                  3
                </span>
                <div className="text-xs leading-relaxed text-[var(--muted)]">
                  Klik <strong className="text-[var(--foreground)]">Load unpacked</strong> lalu pilih folder hasil ekstrak yang berisi{" "}
                  <code className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--foreground)]">
                    manifest.json
                  </code>.
                </div>
              </div>

              <div className="flex items-start gap-3 px-4 py-3">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)] text-[11px] font-semibold text-[var(--foreground)] tabular-nums">
                  4
                </span>
                <div className="text-xs leading-relaxed text-[var(--muted)]">
                  <strong className="text-[var(--foreground)]">Refresh halaman RuangQA</strong> (
                  <code className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--foreground)]">
                    Cmd+R
                  </code>{" "}
                  /{" "}
                  <code className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--foreground)]">
                    F5
                  </code>
                  ), lalu tekan <strong className="text-[var(--foreground)]">Re-check Connection</strong>.
                </div>
              </div>
            </div>

            <div className="shadow-card rounded-[8px] bg-[var(--card)] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[var(--muted-foreground)]">
              <strong className="font-semibold text-[var(--foreground)]">Tips Incognito:</strong> Jika ingin menjalankan{" "}
              <strong className="text-[var(--foreground)]">Incognito (clean)</strong>, buka{" "}
              <strong className="text-[var(--foreground)]">Details</strong> pada ekstensi lalu aktifkan{" "}
              <strong className="text-[var(--foreground)]">Allow in Incognito</strong>.
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-4">
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowInstallModal(false)}>
                Tutup
              </Button>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void recheckExtension()}
                  disabled={checkingExtension}
                  className="h-9"
                >
                  {checkingExtension ? <IconLoader2 size={14} className="animate-spin" /> : <IconRefresh size={14} />}
                  Re-check Connection
                </Button>
                <a
                  href="/downloads/testpilot-web-recorder.zip"
                  download="ruangqa-web-recorder.zip"
                  className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--cta-primary)] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[var(--cta-hover)]"
                >
                  <IconDownload size={14} />
                  Download Extension (.zip)
                </a>
              </div>
            </div>
          </div>
        </Modal>
      )}

      <ConfirmModal
        open={showDeleteConfirm}
        title={state?.script?.activeVersionId ? `Delete Script Version v${state.script.activeVersion ?? ""}` : "Delete Automation Script"}
        message={
          state?.script?.activeVersionId && (state?.versions.length ?? 0) > 1
            ? `Delete active version v${state.script.activeVersion ?? ""}? This version will be permanently removed and the previous version will become active.`
            : "Delete this automation script? All saved script content for this version will be permanently removed and cannot be undone."
        }
        confirmLabel="Delete Script"
        loading={deleting}
        loadingLabel="Deleting…"
        onConfirm={() => void handleDelete()}
        onCancel={() => {
          if (!deleting) setShowDeleteConfirm(false);
        }}
      />
    </div>
  );
}
