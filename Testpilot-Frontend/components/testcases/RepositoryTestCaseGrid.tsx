"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconCheck,
  IconClipboardText,
  IconCopy,
  IconExternalLink,
  IconLoader2,
  IconMessageCircle,
  IconPlus,
  IconTextWrap,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import {
  BULK_CREATE_BATCH_SIZE,
  bulkCreateTestCases,
  bulkDeleteTestCases,
  bulkUpdateTestCases,
  createTestCase,
  createTestCaseComment,
  deleteTestCase,
  deleteTestCaseComment,
  getUserErrorMessage,
  listTestCaseComments,
  updateTestCase,
  updateTestCaseComment,
  type ManualRequirementItem,
  type SuiteNode,
  type TestCaseComment,
  type TestCaseListItem,
} from "@/lib/api";
import { ConfirmModal } from "@/components/ui";
import { parseSpreadsheetPaste, type ParsedSpreadsheetRow } from "@/lib/spreadsheet-paste";

const GRID_PRIORITIES = ["P0", "P1", "P2", "P3", "Not set"];
const GRID_STATUSES = ["Draft", "In Review", "Approved", "Deprecated", "Archived"];
const GRID_TYPES = [
  "Functional",
  "Regression",
  "Smoke",
  "Sanity",
  "Integration",
  "Performance",
  "Security",
  "Acceptance",
  "Usability",
  "Compatibility",
  "Exploratory",
  "Other",
];
const GRID_TEST_LAYERS = ["UI", "API", "E2E", "Mobile", "DB"];
const GRID_AUTOMATION = ["Automated", "Not Automated", "To Be Automated", "Can't Automate"];
const GRID_SCENARIO_TYPES = ["Positive", "Negative", "Edge Case"];
const ID_PREFIX_OPTIONS = ["Auto", "SMOKE", "IT", "UAT", "REG", "DT"] as const;

type EditableTextField =
  | "externalId"
  | "component"
  | "title"
  | "preconditions"
  | "testData"
  | "steps"
  | "expectedResult"
  | "description";

type GridColKey =
  | EditableTextField
  | "manualRequirements"
  | "suiteId"
  | "testLayer"
  | "type"
  | "scenarioType"
  | "priority"
  | "status"
  | "automationStatus";

type GridColumnDef = {
  key: GridColKey;
  label: string;
  isText: boolean;
  multiline?: boolean;
  minWidth: number;
};

const COMPACT_COLUMNS: GridColumnDef[] = [
  { key: "externalId", label: "Test Case ID", isText: true, minWidth: 120 },
  { key: "component", label: "Module / Menu / Endpoint", isText: true, minWidth: 140 },
  { key: "title", label: "Scenario / Test Case", isText: true, multiline: true, minWidth: 180 },
  { key: "suiteId", label: "Suite", isText: false, minWidth: 110 },
  { key: "testLayer", label: "Type Layer", isText: false, minWidth: 95 },
  { key: "scenarioType", label: "Scenario Type", isText: false, minWidth: 120 },
  { key: "type", label: "Type", isText: false, minWidth: 100 },
  { key: "priority", label: "Priority", isText: false, minWidth: 80 },
  { key: "status", label: "Status", isText: false, minWidth: 95 },
  { key: "automationStatus", label: "Automation", isText: false, minWidth: 115 },
];

const FULLSCREEN_COLUMNS: GridColumnDef[] = [
  { key: "component", label: "Module / Menu / Endpoint", isText: true, minWidth: 140 },
  { key: "title", label: "Scenario / Test Case", isText: true, multiline: true, minWidth: 220 },
  { key: "externalId", label: "Test Case ID", isText: true, minWidth: 130 },
  { key: "preconditions", label: "Pre-Condition", isText: true, multiline: true, minWidth: 180 },
  { key: "testData", label: "Test Data", isText: true, multiline: true, minWidth: 170 },
  { key: "steps", label: "Test Steps", isText: true, multiline: true, minWidth: 240 },
  { key: "scenarioType", label: "Scenario Type", isText: false, minWidth: 120 },
  { key: "expectedResult", label: "Expected Result", isText: true, multiline: true, minWidth: 220 },
  { key: "description", label: "Notes", isText: true, multiline: true, minWidth: 180 },
  { key: "manualRequirements", label: "Requirements", isText: false, minWidth: 165 },
  { key: "suiteId", label: "Suite", isText: false, minWidth: 120 },
  { key: "priority", label: "Priority", isText: false, minWidth: 85 },
  { key: "testLayer", label: "Type Layer", isText: false, minWidth: 100 },
  { key: "type", label: "Test Type", isText: false, minWidth: 110 },
  { key: "status", label: "Status", isText: false, minWidth: 100 },
  { key: "automationStatus", label: "Automation", isText: false, minWidth: 120 },
];

const DEFAULT_COL_WIDTHS: Record<GridColKey, number> = {
  externalId: 170,
  component: 170,
  title: 300,
  preconditions: 220,
  testData: 200,
  steps: 300,
  expectedResult: 260,
  description: 220,
  manualRequirements: 175,
  suiteId: 145,
  testLayer: 105,
  type: 120,
  scenarioType: 125,
  priority: 90,
  status: 110,
  automationStatus: 135,
};

type StepRecord = { stepNumber: number; action: string; expectedResult: string };

function parseCaseSteps(raw: unknown): StepRecord[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return raw
        .split(/\n+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((action, idx) => ({ stepNumber: idx + 1, action, expectedResult: "" }));
    }
  }
  return list
    .map((item, idx): StepRecord | null => {
      if (typeof item === "string") {
        const action = item.trim();
        return action ? { stepNumber: idx + 1, action, expectedResult: "" } : null;
      }
      if (item && typeof item === "object") {
        const obj = item as Record<string, unknown>;
        const action = String(obj.action ?? obj.step ?? obj.description ?? "").trim();
        const expectedResult = String(obj.expectedResult ?? obj.expected ?? "").trim();
        if (!action && !expectedResult) return null;
        return {
          stepNumber: typeof obj.stepNumber === "number" ? obj.stepNumber : idx + 1,
          action,
          expectedResult,
        };
      }
      return null;
    })
    .filter((s): s is StepRecord => s !== null);
}

function looksLikeJson(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

export function formatStepsOnly(raw: unknown): string {
  const steps = parseCaseSteps(raw).filter((s) => s.action.length > 0);
  if (steps.length === 0) return "";
  if (steps.length === 1 && looksLikeJson(steps[0].action)) {
    return steps[0].action;
  }
  return steps.map((s, idx) => `${idx + 1}. ${s.action}`).join("\n");
}

export function formatExpectedResult(raw: unknown): string {
  const steps = parseCaseSteps(raw);
  const nonEmptyCount = steps.filter((s) => s.expectedResult.length > 0).length;
  if (nonEmptyCount === 0) return "";
  if (nonEmptyCount === 1) {
    return steps.find((s) => s.expectedResult.length > 0)?.expectedResult ?? "";
  }
  return steps
    .map((s, idx) => (s.expectedResult ? `${idx + 1}. ${s.expectedResult}` : ""))
    .filter(Boolean)
    .join("\n");
}

function parseStepActions(stepsText: string): string[] {
  return stepsText
    .split(/\n+/)
    .map((line) => line.replace(/^\s*\d+[\.\)]\s*/, "").trim())
    .filter(Boolean);
}

function mapExpectedTextToSteps(expectedText: string, stepCount: number): string[] {
  const result = Array.from({ length: stepCount }, () => "");
  const trimmed = expectedText.trim();
  if (!trimmed || stepCount === 0) return result;

  const lines = trimmed.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const numberedMatches = lines.map((line) => line.match(/^(\d+)[\.\)]\s*(.*)$/));
  const hasAnyNumbering = numberedMatches.some((m) => m !== null);

  if (hasAnyNumbering) {
    let lastStepIdx = 0;
    for (let i = 0; i < lines.length; i++) {
      const m = numberedMatches[i];
      if (m) {
        const idx = Math.max(0, Math.min(stepCount - 1, Number(m[1]) - 1));
        const text = m[2].trim();
        result[idx] = result[idx] ? `${result[idx]}\n${text}` : text;
        lastStepIdx = idx;
      } else {
        result[lastStepIdx] = result[lastStepIdx] ? `${result[lastStepIdx]}\n${lines[i]}` : lines[i];
      }
    }
    return result;
  }

  if (lines.length === 1) {
    result[stepCount - 1] = lines[0];
    return result;
  }

  for (let i = 0; i < lines.length; i++) {
    const targetIdx = Math.min(i, stepCount - 1);
    result[targetIdx] = result[targetIdx] ? `${result[targetIdx]}\n${lines[i]}` : lines[i];
  }
  return result;
}

function buildStepsWithActionsAndExpected(stepsText: string, expectedText: string): StepRecord[] {
  const trimmedSteps = stepsText.trim();
  const expected = expectedText.trim();
  if (trimmedSteps && looksLikeJson(trimmedSteps)) {
    return [{ stepNumber: 1, action: trimmedSteps, expectedResult: expected }];
  }
  const actions = parseStepActions(stepsText);
  if (actions.length === 0) {
    return expected ? [{ stepNumber: 1, action: "", expectedResult: expected }] : [];
  }
  const mappedExpected = mapExpectedTextToSteps(expectedText, actions.length);
  return actions.map((action, idx) => ({
    stepNumber: idx + 1,
    action,
    expectedResult: mappedExpected[idx] ?? "",
  }));
}

function buildStepsWithUpdatedActions(existingRaw: unknown, stepsText: string): StepRecord[] {
  const existingSteps = parseCaseSteps(existingRaw);
  const trimmedSteps = stepsText.trim();
  if (trimmedSteps && looksLikeJson(trimmedSteps)) {
    return [{ stepNumber: 1, action: trimmedSteps, expectedResult: existingSteps[0]?.expectedResult ?? "" }];
  }
  const actions = parseStepActions(stepsText);
  if (actions.length === 0) {
    const fallbackExpected = formatExpectedResult(existingRaw);
    return fallbackExpected ? [{ stepNumber: 1, action: "", expectedResult: fallbackExpected }] : [];
  }
  return actions.map((action, idx) => ({
    stepNumber: idx + 1,
    action,
    expectedResult: existingSteps[idx]?.expectedResult ?? "",
  }));
}

function buildStepsWithUpdatedExpected(existingRaw: unknown, expectedText: string): StepRecord[] {
  const existingSteps = parseCaseSteps(existingRaw);
  const expected = expectedText.trim();
  if (existingSteps.length === 0) {
    return expected ? [{ stepNumber: 1, action: "", expectedResult: expected }] : [];
  }
  if (existingSteps.length === 1 && looksLikeJson(existingSteps[0].action)) {
    return [{ stepNumber: 1, action: existingSteps[0].action, expectedResult: expected }];
  }
  const mappedExpected = mapExpectedTextToSteps(expectedText, existingSteps.length);
  return existingSteps.map((step, idx) => ({
    stepNumber: idx + 1,
    action: step.action,
    expectedResult: mappedExpected[idx] ?? "",
  }));
}

export type RepositoryTestCaseGridProps = {
  projectId: string;
  cases: TestCaseListItem[];
  suites: SuiteNode[];
  manualRequirements?: ManualRequirementItem[];
  activeSuiteId: string | null;
  selectedCaseIdSet: Set<string>;
  areAllCasesSelected: boolean;
  onToggleSelectAll: () => void;
  onToggleCase: (id: string) => void;
  onSelectRange: (ids: string[]) => void;
  onOpenRow: (id: string) => void;
  onPatchCaseLocal: (id: string, patch: Partial<TestCaseListItem>) => void;
  onCasesChanged: () => Promise<void> | void;
};

function buildAutoExternalId(prefix: string, moduleName: string, cases: TestCaseListItem[]): string {
  const cleanMod = moduleName
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 16) || "GEN";
  const head = `${prefix}-${cleanMod}-`;
  let maxNum = 0;
  for (const tc of cases) {
    if (tc.externalId.toUpperCase().startsWith(head)) {
      const suffix = tc.externalId.slice(head.length);
      const n = Number.parseInt(suffix, 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `${head}${String(maxNum + 1).padStart(3, "0")}`;
}

export function RepositoryTestCaseGrid({
  projectId,
  cases,
  suites,
  manualRequirements = [],
  activeSuiteId,
  selectedCaseIdSet,
  areAllCasesSelected,
  onToggleSelectAll,
  onToggleCase,
  onSelectRange,
  onOpenRow,
  onPatchCaseLocal,
  onCasesChanged,
}: RepositoryTestCaseGridProps) {
  const [editingCell, setEditingCell] = useState<{ rowId: string; field: EditableTextField } | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [activeCell, setActiveCell] = useState<{ rowIdx: number; colIdx: number } | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [wrapText, setWrapText] = useState(true);
  const [colWidths, setColWidths] = useState<Record<GridColKey, number>>(DEFAULT_COL_WIDTHS);
  const [rowHeights, setRowHeights] = useState<Record<string, number>>({});
  const [copiedCell, setCopiedCell] = useState(false);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);
  const [deletingRows, setDeletingRows] = useState(false);
  const [bulkUpdatingStatus, setBulkUpdatingStatus] = useState(false);
  const [fillingDown, setFillingDown] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);

  // Quick-add row state
  const [newPrefix, setNewPrefix] = useState<(typeof ID_PREFIX_OPTIONS)[number]>("Auto");
  const [newModule, setNewModule] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newPreconditions, setNewPreconditions] = useState("");
  const [newTestData, setNewTestData] = useState("");
  const [newSteps, setNewSteps] = useState("");
  const [newExpectedResult, setNewExpectedResult] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [newTestLayer, setNewTestLayer] = useState("");
  const [newType, setNewType] = useState("Functional");
  const [newScenarioType, setNewScenarioType] = useState("");
  const [newPriority, setNewPriority] = useState("P2");
  const [newStatus, setNewStatus] = useState("Draft");
  const [newAutomation, setNewAutomation] = useState("Not Automated");
  const [creatingRow, setCreatingRow] = useState(false);

  // Paste from Google Sheet / Excel state
  const [pasteRows, setPasteRows] = useState<ParsedSpreadsheetRow[] | null>(null);
  const [pasteSuiteIdOverride, setPasteSuiteIdOverride] = useState<string | null>(null);
  const pasteSuiteId = pasteSuiteIdOverride ?? activeSuiteId ?? "";
  const [pasteManualOpen, setPasteManualOpen] = useState(false);
  const [pasteManualText, setPasteManualText] = useState("");
  const [importingPaste, setImportingPaste] = useState(false);

  // Review comment drawer/modal state
  const [reviewTc, setReviewTc] = useState<TestCaseListItem | null>(null);
  const [reviewComments, setReviewComments] = useState<TestCaseComment[]>([]);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewDraft, setReviewDraft] = useState("");
  const [reviewField, setReviewField] = useState("General");
  const [reviewSubmitting, setReviewSubmitting] = useState(false);

  // Manual Requirement picker modal state
  const [reqPickerTc, setReqPickerTc] = useState<TestCaseListItem | null>(null);
  const [reqPickerIds, setReqPickerIds] = useState<Set<string>>(new Set());
  const [reqPickerSearch, setReqPickerSearch] = useState("");
  const [reqPickerSaving, setReqPickerSaving] = useState(false);

  const lastCheckedIdxRef = useRef<number | null>(null);
  const gridContainerRef = useRef<HTMLDivElement>(null);
  const quickTitleRef = useRef<HTMLInputElement>(null);
  const savedTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
      if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    function onWindowKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (editingCell || pasteManualOpen || reviewTc || pasteRows || reqPickerTc) return;
      e.preventDefault();
      setIsFullscreen(false);
    }
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [isFullscreen, editingCell, pasteManualOpen, reviewTc, pasteRows, reqPickerTc]);

  const markSaved = useCallback(() => {
    setSaveState("saved");
    if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => setSaveState("idle"), 2000);
  }, []);

  const persistField = useCallback(
    async (tc: TestCaseListItem, patch: Partial<TestCaseListItem> & Record<string, unknown>) => {
      setSaveState("saving");
      setSaveError(null);
      onPatchCaseLocal(tc.id, patch);
      try {
        await updateTestCase(projectId, tc.id, patch);
        markSaved();
      } catch (err) {
        setSaveState("error");
        setSaveError(getUserErrorMessage(err, "Failed to save cell"));
        await onCasesChanged();
      }
    },
    [markSaved, onCasesChanged, onPatchCaseLocal, projectId]
  );

  const visibleColumns = useMemo(
    () => (isFullscreen ? FULLSCREEN_COLUMNS : COMPACT_COLUMNS),
    [isFullscreen]
  );

  const getFieldTextValue = useCallback((tc: TestCaseListItem, field: EditableTextField): string => {
    switch (field) {
      case "externalId":
        return tc.externalId;
      case "component":
        return tc.component ?? "";
      case "title":
        return tc.title;
      case "preconditions":
        return tc.preconditions ?? "";
      case "testData":
        return tc.testData ?? "";
      case "steps":
        return formatStepsOnly(tc.steps);
      case "expectedResult":
        return formatExpectedResult(tc.steps);
      case "description":
        return tc.description ?? "";
    }
  }, []);

  const startEditing = useCallback(
    (tc: TestCaseListItem, field: EditableTextField, initialValue?: string) => {
      const rowIdx = cases.findIndex((c) => c.id === tc.id);
      const colIdx = visibleColumns.findIndex((c) => c.key === field);
      if (rowIdx >= 0 && colIdx >= 0) {
        setActiveCell({ rowIdx, colIdx });
      }
      const val = initialValue !== undefined ? initialValue : getFieldTextValue(tc, field);
      setEditingCell({ rowId: tc.id, field });
      setEditDraft(val);
    },
    [cases, getFieldTextValue, visibleColumns]
  );

  const commitEditing = useCallback(
    async (move?: "down" | "next" | "prev") => {
      if (!editingCell) return;
      const idx = cases.findIndex((c) => c.id === editingCell.rowId);
      const tc = idx >= 0 ? cases[idx] : null;
      const field = editingCell.field;
      const trimmed = editDraft.trim();
      setEditingCell(null);

      if (tc) {
        if (field === "steps") {
          if (trimmed !== formatStepsOnly(tc.steps)) {
            const nextSteps = buildStepsWithUpdatedActions(tc.steps, editDraft);
            await persistField(tc, { steps: JSON.stringify(nextSteps) });
          }
        } else if (field === "expectedResult") {
          if (trimmed !== formatExpectedResult(tc.steps)) {
            const nextSteps = buildStepsWithUpdatedExpected(tc.steps, editDraft);
            await persistField(tc, { steps: JSON.stringify(nextSteps) });
          }
        } else {
          const currentVal = getFieldTextValue(tc, field);
          if (trimmed !== currentVal && (field !== "title" || trimmed.length > 0)) {
            await persistField(tc, { [field]: trimmed || null });
          }
        }
      }

      if (idx >= 0) {
        const colIdx = visibleColumns.findIndex((c) => c.key === field);
        if (colIdx >= 0) {
          if (move === "down" && idx + 1 < cases.length) {
            setActiveCell({ rowIdx: idx + 1, colIdx });
          } else if (move === "next") {
            if (colIdx + 1 < visibleColumns.length) {
              setActiveCell({ rowIdx: idx, colIdx: colIdx + 1 });
            } else if (idx + 1 < cases.length) {
              setActiveCell({ rowIdx: idx + 1, colIdx: 0 });
            }
          } else if (move === "prev") {
            if (colIdx > 0) {
              setActiveCell({ rowIdx: idx, colIdx: colIdx - 1 });
            } else if (idx > 0) {
              setActiveCell({ rowIdx: idx - 1, colIdx: visibleColumns.length - 1 });
            }
          }
        }
      }
      if (move) {
        requestAnimationFrame(() => gridContainerRef.current?.focus({ preventScroll: true }));
      }
    },
    [cases, editDraft, editingCell, getFieldTextValue, persistField, visibleColumns]
  );

  const startResize = useCallback(
    (colKey: GridColKey, minWidth: number, e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startWidth = colWidths[colKey];

      function onMouseMove(moveEvent: MouseEvent) {
        const nextWidth = Math.max(minWidth, startWidth + (moveEvent.clientX - startX));
        setColWidths((prev) => ({ ...prev, [colKey]: nextWidth }));
      }

      function onMouseUp() {
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
      }

      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    },
    [colWidths]
  );

  const startRowResize = useCallback(
    (rowId: string, e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rowEl = (e.currentTarget as HTMLElement).closest("tr");
      const startY = e.clientY;
      const startHeight = rowHeights[rowId] ?? rowEl?.getBoundingClientRect().height ?? 36;

      function onMouseMove(moveEvent: MouseEvent) {
        const nextHeight = Math.max(32, Math.round(startHeight + (moveEvent.clientY - startY)));
        setRowHeights((prev) => ({ ...prev, [rowId]: nextHeight }));
      }

      function onMouseUp() {
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
      }

      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    },
    [rowHeights]
  );

  const confirmDeleteRows = useCallback(async () => {
    if (!pendingDeleteIds?.length || deletingRows) return;
    setDeletingRows(true);
    setDeleteError(null);
    try {
      if (pendingDeleteIds.length === 1) {
        await deleteTestCase(projectId, pendingDeleteIds[0]);
      } else {
        await bulkDeleteTestCases(projectId, { testcaseIds: pendingDeleteIds });
      }
      setPendingDeleteIds(null);
      setActiveCell(null);
      markSaved();
      await onCasesChanged();
    } catch (err) {
      setDeleteError(getUserErrorMessage(err, "Failed to delete test case(s)"));
    } finally {
      setDeletingRows(false);
    }
  }, [deletingRows, markSaved, onCasesChanged, pendingDeleteIds, projectId]);

  const handleBulkStatusChange = useCallback(
    async (nextStatus: string) => {
      if (!nextStatus || selectedCaseIdSet.size === 0 || bulkUpdatingStatus) return;
      const ids = Array.from(selectedCaseIdSet);
      setBulkUpdatingStatus(true);
      setSaveState("saving");
      setSaveError(null);
      for (const id of ids) {
        onPatchCaseLocal(id, { status: nextStatus });
      }
      try {
        await bulkUpdateTestCases(projectId, { testcaseIds: ids, status: nextStatus });
        markSaved();
        await onCasesChanged();
      } catch (err) {
        setSaveState("error");
        setSaveError(getUserErrorMessage(err, "Failed to update status"));
        await onCasesChanged();
      } finally {
        setBulkUpdatingStatus(false);
      }
    },
    [bulkUpdatingStatus, markSaved, onCasesChanged, onPatchCaseLocal, projectId, selectedCaseIdSet]
  );

  const handleFillDown = useCallback(
    async (rowIdx: number, colIdx: number) => {
      if (fillingDown || rowIdx < 0 || rowIdx >= cases.length - 1) return;
      const sourceTc = cases[rowIdx];
      const col = visibleColumns[colIdx];
      if (!sourceTc || !col) return;
      if (col.key === "manualRequirements" || col.key === "externalId") return;

      const targetRows = cases.slice(rowIdx + 1);
      if (targetRows.length === 0) return;

      type RowUpdate = {
        tc: TestCaseListItem;
        patch: Partial<TestCaseListItem> & Record<string, unknown>;
      };
      const updates: RowUpdate[] = [];

      if (col.isText) {
        const field = col.key as EditableTextField;
        const sourceText = getFieldTextValue(sourceTc, field);
        const trimmedSource = sourceText.trim();
        if (!trimmedSource) return;

        for (const targetTc of targetRows) {
          if (field === "steps") {
            if (formatStepsOnly(targetTc.steps) === trimmedSource) continue;
            const nextSteps = buildStepsWithUpdatedActions(targetTc.steps, sourceText);
            updates.push({ tc: targetTc, patch: { steps: JSON.stringify(nextSteps) } });
          } else if (field === "expectedResult") {
            if (formatExpectedResult(targetTc.steps) === trimmedSource) continue;
            const nextSteps = buildStepsWithUpdatedExpected(targetTc.steps, sourceText);
            updates.push({ tc: targetTc, patch: { steps: JSON.stringify(nextSteps) } });
          } else {
            if (getFieldTextValue(targetTc, field) === trimmedSource) continue;
            updates.push({ tc: targetTc, patch: { [field]: trimmedSource } });
          }
        }
      } else {
        const selectKey = col.key as
          | "suiteId"
          | "testLayer"
          | "type"
          | "scenarioType"
          | "priority"
          | "status"
          | "automationStatus";
        const sourceVal =
          selectKey === "suiteId"
            ? (sourceTc.suiteId ?? null)
            : selectKey === "testLayer"
              ? (sourceTc.testLayer ?? null)
              : selectKey === "scenarioType"
                ? (sourceTc.scenarioType ?? null)
                : sourceTc[selectKey];

        for (const targetTc of targetRows) {
          const targetVal =
            selectKey === "suiteId"
              ? (targetTc.suiteId ?? null)
              : selectKey === "testLayer"
                ? (targetTc.testLayer ?? null)
                : selectKey === "scenarioType"
                  ? (targetTc.scenarioType ?? null)
                  : targetTc[selectKey];
          if (targetVal === sourceVal) continue;
          updates.push({ tc: targetTc, patch: { [selectKey]: sourceVal } });
        }
      }

      if (updates.length === 0) return;

      setFillingDown(true);
      setSaveState("saving");
      setSaveError(null);
      for (const { tc, patch } of updates) {
        onPatchCaseLocal(tc.id, patch);
      }

      try {
        const bulkSupported =
          col.key === "priority" ||
          col.key === "status" ||
          col.key === "automationStatus" ||
          col.key === "suiteId" ||
          col.key === "testLayer";

        if (bulkSupported) {
          const ids = updates.map((u) => u.tc.id);
          const bulkPayload: {
            testcaseIds: string[];
            priority?: string;
            suiteId?: string;
            status?: string;
            automationStatus?: string;
            testLayer?: string;
          } = { testcaseIds: ids };

          if (col.key === "suiteId") {
            bulkPayload.suiteId = sourceTc.suiteId ?? "none";
          } else if (col.key === "testLayer") {
            bulkPayload.testLayer = sourceTc.testLayer || "none";
          } else if (col.key === "priority") {
            bulkPayload.priority = sourceTc.priority;
          } else if (col.key === "status") {
            bulkPayload.status = sourceTc.status;
          } else if (col.key === "automationStatus") {
            bulkPayload.automationStatus = sourceTc.automationStatus;
          }

          await bulkUpdateTestCases(projectId, bulkPayload);
        } else {
          const CONCURRENCY = 5;
          for (let i = 0; i < updates.length; i += CONCURRENCY) {
            const batch = updates.slice(i, i + CONCURRENCY);
            await Promise.all(batch.map(({ tc, patch }) => updateTestCase(projectId, tc.id, patch)));
          }
        }

        markSaved();
        if (col.key === "suiteId") {
          await onCasesChanged();
        }
      } catch (err) {
        setSaveState("error");
        setSaveError(getUserErrorMessage(err, "Failed to fill down cells"));
        await onCasesChanged();
      } finally {
        setFillingDown(false);
      }
    },
    [
      cases,
      fillingDown,
      getFieldTextValue,
      markSaved,
      onCasesChanged,
      onPatchCaseLocal,
      projectId,
      visibleColumns,
    ]
  );

  const getCellDisplayValue = useCallback(
    (tc: TestCaseListItem, colKey: GridColKey): string => {
      switch (colKey) {
        case "manualRequirements":
          return (tc.manualRequirements ?? []).map((r) => r.reqKey).join(", ");
        case "suiteId":
          return suites.find((s) => s.id === tc.suiteId)?.name ?? "Unassigned";
        case "testLayer":
          return tc.testLayer ?? "";
        case "type":
          return tc.type;
        case "scenarioType":
          return tc.scenarioType ?? "";
        case "priority":
          return tc.priority;
        case "status":
          return tc.status;
        case "automationStatus":
          return tc.automationStatus;
        default:
          return getFieldTextValue(tc, colKey);
      }
    },
    [getFieldTextValue, suites]
  );

  const handleDuplicateRow = useCallback(
    async (tc: TestCaseListItem) => {
      if (creatingRow) return;
      setCreatingRow(true);
      setSaveError(null);
      try {
        await createTestCase(projectId, {
          suiteId: tc.suiteId ?? activeSuiteId ?? undefined,
          component: tc.component || undefined,
          title: `${tc.title} (Copy)`,
          description: tc.description || undefined,
          preconditions: tc.preconditions || undefined,
          testData: tc.testData || undefined,
          testLayer: tc.testLayer || undefined,
          type: tc.type,
          scenarioType: tc.scenarioType || undefined,
          priority: tc.priority,
          status: tc.status,
          automationStatus: tc.automationStatus,
          steps: JSON.stringify(parseCaseSteps(tc.steps)),
        });
        markSaved();
        await onCasesChanged();
      } catch (err) {
        setSaveError(getUserErrorMessage(err, "Failed to duplicate test case"));
      } finally {
        setCreatingRow(false);
      }
    },
    [activeSuiteId, creatingRow, markSaved, onCasesChanged, projectId]
  );

  const handleGridKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (editingCell || pasteManualOpen || reviewTc || pasteRows || reqPickerTc) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      if (target && target.tagName === "SELECT" && (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === " ")) {
        return;
      }

      if (e.key === "Escape" && isFullscreen) {
        e.preventDefault();
        setIsFullscreen(false);
        return;
      }

      if (!cases.length) return;
      const cur = activeCell ?? { rowIdx: 0, colIdx: 2 };
      const maxRow = cases.length - 1;
      const maxCol = visibleColumns.length - 1;

      const moveTo = (rowIdx: number, colIdx: number) => {
        const clampedRow = Math.max(0, Math.min(maxRow, rowIdx));
        const clampedCol = Math.max(0, Math.min(maxCol, colIdx));
        setActiveCell({ rowIdx: clampedRow, colIdx: clampedCol });
        const cellEl = gridContainerRef.current?.querySelector<HTMLElement>(
          `[data-grid-cell="${clampedRow}-${clampedCol}"]`
        );
        cellEl?.scrollIntoView({ block: "nearest", inline: "nearest" });
      };

      if (e.key === "ArrowUp") {
        e.preventDefault();
        moveTo(cur.rowIdx - 1, cur.colIdx);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        moveTo(cur.rowIdx + 1, cur.colIdx);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        moveTo(cur.rowIdx, cur.colIdx - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        moveTo(cur.rowIdx, cur.colIdx + 1);
      } else if (e.key === "Tab") {
        e.preventDefault();
        if (e.shiftKey) {
          if (cur.colIdx > 0) moveTo(cur.rowIdx, cur.colIdx - 1);
          else if (cur.rowIdx > 0) moveTo(cur.rowIdx - 1, maxCol);
        } else {
          if (cur.colIdx < maxCol) moveTo(cur.rowIdx, cur.colIdx + 1);
          else if (cur.rowIdx < maxRow) moveTo(cur.rowIdx + 1, 0);
        }
      } else if (e.key === "Enter" || e.key === "F2") {
        e.preventDefault();
        const tc = cases[cur.rowIdx];
        const col = visibleColumns[cur.colIdx];
        if (!tc || !col) return;
        if (col.isText) {
          startEditing(tc, col.key as EditableTextField);
        } else {
          const selectEl = gridContainerRef.current?.querySelector<HTMLSelectElement>(
            `[data-grid-cell="${cur.rowIdx}-${cur.colIdx}"] select`
          );
          selectEl?.focus();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        const tc = cases[cur.rowIdx];
        const col = visibleColumns[cur.colIdx];
        if (!tc || !col) return;
        e.preventDefault();
        const text = getCellDisplayValue(tc, col.key);
        void navigator.clipboard?.writeText(text).then(() => {
          setCopiedCell(true);
          if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
          copiedTimerRef.current = window.setTimeout(() => setCopiedCell(false), 1500);
        });
      } else if (
        e.key.length === 1 &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        const tc = cases[cur.rowIdx];
        const col = visibleColumns[cur.colIdx];
        if (tc && col?.isText) {
          e.preventDefault();
          startEditing(tc, col.key as EditableTextField, e.key);
        }
      }
    },
    [
      activeCell,
      cases,
      editingCell,
      getCellDisplayValue,
      isFullscreen,
      pasteManualOpen,
      pasteRows,
      reviewTc,
      reqPickerTc,
      startEditing,
      visibleColumns,
    ]
  );

  const handleCheckboxClick = useCallback(
    (idx: number, id: string, shiftKey: boolean) => {
      if (shiftKey && lastCheckedIdxRef.current !== null && lastCheckedIdxRef.current !== idx) {
        const start = Math.min(lastCheckedIdxRef.current, idx);
        const end = Math.max(lastCheckedIdxRef.current, idx);
        const rangeIds = cases.slice(start, end + 1).map((c) => c.id);
        onSelectRange(rangeIds);
      } else {
        onToggleCase(id);
      }
      lastCheckedIdxRef.current = idx;
    },
    [cases, onSelectRange, onToggleCase]
  );

  const handleQuickCreate = useCallback(async () => {
    const title = newTitle.trim();
    if (!title || creatingRow) return;
    setCreatingRow(true);
    setSaveError(null);
    try {
      const externalId =
        newPrefix !== "Auto" ? buildAutoExternalId(newPrefix, newModule, cases) : undefined;
      await createTestCase(projectId, {
        suiteId: activeSuiteId ?? undefined,
        externalId,
        component: newModule.trim() || undefined,
        title,
        description: newNotes.trim() || undefined,
        preconditions: newPreconditions.trim() || undefined,
        testData: newTestData.trim() || undefined,
        testLayer: newTestLayer || undefined,
        type: newType,
        scenarioType: newScenarioType || undefined,
        priority: newPriority,
        status: newStatus,
        automationStatus: newAutomation,
        steps: JSON.stringify(buildStepsWithActionsAndExpected(newSteps, newExpectedResult)),
      });
      setNewTitle("");
      setNewPreconditions("");
      setNewTestData("");
      setNewSteps("");
      setNewExpectedResult("");
      setNewNotes("");
      markSaved();
      await onCasesChanged();
      quickTitleRef.current?.focus();
    } catch (err) {
      setSaveError(getUserErrorMessage(err, "Failed to create test case"));
    } finally {
      setCreatingRow(false);
    }
  }, [activeSuiteId, cases, creatingRow, markSaved, newAutomation, newExpectedResult, newModule, newNotes, newPreconditions, newPrefix, newPriority, newScenarioType, newStatus, newSteps, newTestData, newTestLayer, newTitle, newType, onCasesChanged, projectId]);

  const handleGridPaste = useCallback((e: React.ClipboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!text.includes("\t") && !text.includes("\n")) return;
    const parsed = parseSpreadsheetPaste(text);
    if (parsed.length > 0) {
      e.preventDefault();
      setPasteRows(parsed);
    setPasteSuiteIdOverride(null);
    }
  }, []);

  const handleManualPasteParse = useCallback(() => {
    const parsed = parseSpreadsheetPaste(pasteManualText);
    if (parsed.length === 0) {
      setSaveError("No valid rows detected. Copy rows from Google Sheets or Excel and paste again.");
      return;
    }
    setPasteManualOpen(false);
    setPasteManualText("");
    setPasteRows(parsed);
    setPasteSuiteIdOverride(null);
  }, [pasteManualText]);

  const handleConfirmPasteImport = useCallback(async () => {
    if (!pasteRows || pasteRows.length === 0 || importingPaste) return;
    setImportingPaste(true);
    setSaveError(null);
    try {
      const payloadRows = pasteRows.map((r) => ({
        suiteId: pasteSuiteId || undefined,
        externalId: r.externalId,
        component: r.component,
        title: r.title,
        description: r.notes || undefined,
        preconditions: r.preconditions,
        testData: r.testData,
        steps: JSON.stringify(r.steps),
        type: r.type,
        scenarioType: r.scenarioType || undefined,
        priority: "P2",
        status: "Draft",
        automationStatus: "Not Automated",
      }));

      for (let i = 0; i < payloadRows.length; i += BULK_CREATE_BATCH_SIZE) {
        const batch = payloadRows.slice(i, i + BULK_CREATE_BATCH_SIZE);
        await bulkCreateTestCases(projectId, { testcases: batch });
      }
      setPasteRows(null);
      markSaved();
      await onCasesChanged();
    } catch (err) {
      setSaveError(getUserErrorMessage(err, "Failed to import pasted rows"));
    } finally {
      setImportingPaste(false);
    }
  }, [importingPaste, markSaved, onCasesChanged, pasteRows, pasteSuiteId, projectId]);

  const openReviewModal = useCallback(
    async (tc: TestCaseListItem) => {
      setReviewTc(tc);
      setReviewComments([]);
      setReviewDraft("");
      setReviewField("General");
      setReviewLoading(true);
      try {
        const res = await listTestCaseComments(projectId, tc.id);
        setReviewComments(res.list ?? []);
      } catch (err) {
        setSaveError(getUserErrorMessage(err, "Failed to load review comments"));
      } finally {
        setReviewLoading(false);
      }
    },
    [projectId]
  );

  const handleSubmitReviewComment = useCallback(
    async (markStatus?: "In Review" | "Approved") => {
      if (!reviewTc || !reviewDraft.trim() || reviewSubmitting) return;
      setReviewSubmitting(true);
      try {
        const created = await createTestCaseComment(projectId, reviewTc.id, {
          body: reviewDraft.trim(),
          targetField: reviewField,
          markStatus,
        });
        const nextComments = [...reviewComments, created];
        setReviewComments(nextComments);
        setReviewDraft("");
        const nextUnresolved = nextComments.filter((c) => !c.resolved).length;
        const patch: Partial<TestCaseListItem> = {
          unresolvedCommentCount: nextUnresolved,
          totalCommentCount: nextComments.length,
          ...(markStatus ? { status: markStatus } : {}),
        };
        onPatchCaseLocal(reviewTc.id, patch);
        setReviewTc((cur) => (cur ? { ...cur, ...patch } : cur));
        if (markStatus) {
          void onCasesChanged();
        }
        markSaved();
      } catch (err) {
        setSaveError(getUserErrorMessage(err, "Failed to add review comment"));
      } finally {
        setReviewSubmitting(false);
      }
    },
    [markSaved, onCasesChanged, onPatchCaseLocal, projectId, reviewComments, reviewDraft, reviewField, reviewSubmitting, reviewTc]
  );

  const handleToggleResolveComment = useCallback(
    async (comment: TestCaseComment) => {
      if (!reviewTc) return;
      try {
        const updated = await updateTestCaseComment(projectId, reviewTc.id, comment.id, {
          resolved: !comment.resolved,
        });
        const nextComments = reviewComments.map((c) =>
          c.id === comment.id ? { ...c, resolved: updated.resolved } : c
        );
        setReviewComments(nextComments);
        onPatchCaseLocal(reviewTc.id, {
          unresolvedCommentCount: nextComments.filter((c) => !c.resolved).length,
          totalCommentCount: nextComments.length,
        });
      } catch (err) {
        setSaveError(getUserErrorMessage(err, "Failed to update comment"));
      }
    },
    [onPatchCaseLocal, projectId, reviewComments, reviewTc]
  );

  const handleDeleteComment = useCallback(
    async (commentId: string) => {
      if (!reviewTc) return;
      try {
        await deleteTestCaseComment(projectId, reviewTc.id, commentId);
        const nextComments = reviewComments.filter((c) => c.id !== commentId);
        setReviewComments(nextComments);
        onPatchCaseLocal(reviewTc.id, {
          unresolvedCommentCount: nextComments.filter((c) => !c.resolved).length,
          totalCommentCount: nextComments.length,
        });
      } catch (err) {
        setSaveError(getUserErrorMessage(err, "Failed to delete comment"));
      }
    },
    [onPatchCaseLocal, projectId, reviewComments, reviewTc]
  );

  const selectedRow = activeCell ? cases[activeCell.rowIdx] : null;
  const selectedCol = activeCell ? visibleColumns[activeCell.colIdx] : null;
  const selectedCellValue =
    selectedRow && selectedCol ? getCellDisplayValue(selectedRow, selectedCol.key) : "";

  const renderFillHandle = (rowIdx: number, colIdx: number) => (
    <span
      role="button"
      tabIndex={-1}
      aria-label="Fill down"
      title={
        rowIdx < cases.length - 1
          ? "Double-click to fill down to all rows below"
          : "No rows below to fill"
      }
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDoubleClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void handleFillDown(rowIdx, colIdx);
      }}
      className="absolute -bottom-[4px] -right-[4px] z-20 h-2.5 w-2.5 cursor-crosshair rounded-[1px] border border-[var(--background)] bg-[var(--brand-primary)] shadow-sm transition-transform hover:scale-125"
    />
  );

  const gridContent = (
    <div
      ref={gridContainerRef}
      className={
        isFullscreen
          ? "fixed inset-0 z-40 flex flex-col bg-[var(--background)] outline-none"
          : "flex min-h-0 flex-1 flex-col outline-none"
      }
      tabIndex={0}
      onKeyDown={handleGridKeyDown}
      onPaste={handleGridPaste}
    >
      <ConfirmModal
        open={pendingDeleteIds !== null}
        title={
          pendingDeleteIds && pendingDeleteIds.length > 1
            ? `Delete ${pendingDeleteIds.length} test cases?`
            : "Delete test case?"
        }
        message={
          pendingDeleteIds && pendingDeleteIds.length > 1
            ? `${pendingDeleteIds.length} selected test cases will be deleted from this repository.`
            : "This test case will be deleted from this repository."
        }
        confirmLabel="Delete"
        loading={deletingRows}
        loadingLabel="Deleting…"
        error={deleteError}
        onConfirm={() => void confirmDeleteRows()}
        onCancel={() => {
          setPendingDeleteIds(null);
          setDeleteError(null);
        }}
      />
      {/* Grid helper bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-secondary)] px-4 py-1.5 text-[11.5px] text-[var(--muted)]">
        <div className="flex flex-wrap items-center gap-3">
          <span>
            <kbd className="rounded border border-[var(--border)] bg-[var(--background)] px-1 py-0.5 text-[10px]">↑↓←→</kbd> navigate &middot;{" "}
            <kbd className="rounded border border-[var(--border)] bg-[var(--background)] px-1 py-0.5 text-[10px]">Enter</kbd> /{" "}
            <kbd className="rounded border border-[var(--border)] bg-[var(--background)] px-1 py-0.5 text-[10px]">F2</kbd> edit &middot;{" "}
            <kbd className="rounded border border-[var(--border)] bg-[var(--background)] px-1 py-0.5 text-[10px]">Ctrl+C</kbd> copy &middot;{" "}
            <kbd className="rounded border border-[var(--border)] bg-[var(--background)] px-1 py-0.5 text-[10px]">Shift+Click</kbd> range &middot;{" "}
            <span>Double-click corner to fill down</span>
          </span>
          {saveState === "saving" && (
            <span className="inline-flex items-center gap-1 text-[var(--brand-primary)]">
              <IconLoader2 size={12} stroke={2} className="animate-spin" />
              Saving…
            </span>
          )}
          {saveState === "saved" && (
            <span className="inline-flex items-center gap-1 text-[var(--success-foreground,#15803D)]">
              <IconCheck size={12} stroke={2.5} />
              Saved
            </span>
          )}
          {copiedCell && (
            <span className="inline-flex items-center gap-1 text-[var(--brand-primary)]">
              <IconCheck size={12} stroke={2.5} />
              Copied cell
            </span>
          )}
          {saveError && <span className="text-[var(--error-foreground)]">{saveError}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {selectedCaseIdSet.size > 0 && (
            <>
              <button
                type="button"
                disabled={bulkUpdatingStatus}
                onClick={() => void handleBulkStatusChange("Approved")}
                title="Approve all selected test cases"
                className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--success-foreground,#15803D)]/40 bg-[var(--success-soft,#DCFCE7)]/80 px-2.5 py-1 text-[11.5px] font-medium text-[var(--success-foreground,#15803D)] hover:opacity-90 disabled:opacity-50"
              >
                <IconCheck size={13} stroke={2.2} />
                Approve ({selectedCaseIdSet.size})
              </button>
              <select
                value=""
                disabled={bulkUpdatingStatus}
                aria-label="Bulk update status"
                onChange={(e) => {
                  const val = e.target.value;
                  if (val) void handleBulkStatusChange(val);
                }}
                className="rounded-[5px] border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[11.5px] font-medium text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)] disabled:opacity-50"
              >
                <option value="" disabled>
                  Set Status ({selectedCaseIdSet.size})…
                </option>
                {GRID_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  setDeleteError(null);
                  setPendingDeleteIds(Array.from(selectedCaseIdSet));
                }}
                className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--error-foreground,#B91C1C)]/40 bg-[var(--error-soft,#FEE2E2)]/70 px-2.5 py-1 text-[11.5px] font-medium text-[var(--error-foreground,#B91C1C)] hover:opacity-90"
              >
                <IconTrash size={13} stroke={1.8} />
                Delete ({selectedCaseIdSet.size})
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setWrapText((v) => !v)}
            title="Toggle text wrapping inside cells"
            className={`inline-flex items-center gap-1 rounded-[5px] border px-2 py-1 text-[11.5px] font-medium transition-colors ${
              wrapText
                ? "border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--accent-light)]"
                : "border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] hover:border-[var(--brand-primary)]"
            }`}
          >
            <IconTextWrap size={13} stroke={1.8} />
            Wrap
          </button>
          <button
            type="button"
            onClick={() => setPasteManualOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-[5px] border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--foreground)] hover:border-[var(--brand-primary)] hover:text-[var(--accent-light)]"
          >
            <IconClipboardText size={13} stroke={1.8} />
            Paste from Google Sheet / Excel
          </button>
          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            title={isFullscreen ? "Exit fullscreen sheet (Esc)" : "Expand sheet to fullscreen"}
            className={`inline-flex items-center gap-1 rounded-[5px] border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
              isFullscreen
                ? "border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--accent-light)]"
                : "border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] hover:border-[var(--brand-primary)] hover:text-[var(--accent-light)]"
            }`}
          >
            {isFullscreen ? <IconArrowsMinimize size={13} stroke={1.8} /> : <IconArrowsMaximize size={13} stroke={1.8} />}
            {isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
          </button>
        </div>
      </div>

      {/* Excel-style Formula / Cell Editor Bar */}
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--background)] px-4 py-1 text-[12px]">
        <span className="min-w-[140px] shrink-0 rounded border border-[var(--border)] bg-[var(--surface-secondary)] px-2 py-0.5 font-mono text-[11px] text-[var(--muted)]">
          {selectedRow && selectedCol
            ? `R${activeCell!.rowIdx + 1} · ${selectedCol.label}`
            : "No cell selected"}
        </span>
        {selectedRow && selectedCol?.isText ? (
          selectedCol.multiline ? (
            <textarea
              rows={2}
              value={
                editingCell?.rowId === selectedRow.id && editingCell.field === selectedCol.key
                  ? editDraft
                  : selectedCellValue
              }
              onFocus={() => {
                if (!editingCell || editingCell.rowId !== selectedRow.id || editingCell.field !== selectedCol.key) {
                  startEditing(selectedRow, selectedCol.key as EditableTextField);
                }
              }}
              onChange={(e) => setEditDraft(e.target.value)}
              onBlur={() => void commitEditing()}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void commitEditing("down");
                } else if (e.key === "Escape") {
                  setEditingCell(null);
                  gridContainerRef.current?.focus({ preventScroll: true });
                }
              }}
              placeholder={`Edit ${selectedCol.label} (Ctrl+Enter to save)...`}
              className="min-w-0 flex-1 resize-y rounded border border-transparent bg-transparent px-2 py-0.5 text-[12px] text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)] focus:bg-[var(--surface-secondary)]/50"
            />
          ) : (
            <input
              value={
                editingCell?.rowId === selectedRow.id && editingCell.field === selectedCol.key
                  ? editDraft
                  : selectedCellValue
              }
              onFocus={() => {
                if (!editingCell || editingCell.rowId !== selectedRow.id || editingCell.field !== selectedCol.key) {
                  startEditing(selectedRow, selectedCol.key as EditableTextField);
                }
              }}
              onChange={(e) => setEditDraft(e.target.value)}
              onBlur={() => void commitEditing()}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void commitEditing("down");
                } else if (e.key === "Escape") {
                  setEditingCell(null);
                  gridContainerRef.current?.focus({ preventScroll: true });
                }
              }}
              placeholder={`Edit ${selectedCol.label}...`}
              className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-2 py-0.5 text-[12px] text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)] focus:bg-[var(--surface-secondary)]/50"
            />
          )
        ) : (
          <span className="min-w-0 flex-1 truncate px-2 py-0.5 text-[12px] text-[var(--muted)]">
            {selectedRow ? selectedCellValue || "—" : "Click any cell or use arrow keys to navigate"}
          </span>
        )}
      </div>

      {/* Spreadsheet Grid */}
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-max min-w-full table-fixed border-collapse text-left text-[12.5px]">
          <thead className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-soft)]">
            <tr>
              <th className="sticky left-0 z-30 w-9 border-r border-[var(--border)] bg-[var(--surface-secondary)] px-2.5 py-2 text-center">
                <input
                  type="checkbox"
                  checked={areAllCasesSelected}
                  onChange={onToggleSelectAll}
                  aria-label="Select all"
                  className="h-3.5 w-3.5 rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
                />
              </th>
              <th className="sticky left-9 z-30 w-10 border-r border-[var(--border)] bg-[var(--surface-secondary)] px-2 py-2 text-center">#</th>
              {visibleColumns.map((col, colIdx) => {
                const isFirstFrozen = colIdx === 0;
                return (
                  <th
                    key={col.key}
                    style={{ width: colWidths[col.key] }}
                    className={`relative select-none border-r border-[var(--border)] bg-[var(--surface-secondary)] px-2.5 py-2 ${
                      isFirstFrozen ? "sticky left-[76px] z-30" : ""
                    }`}
                  >
                    <span className="block truncate pr-1.5">{col.label}</span>
                    <span
                      role="separator"
                      aria-orientation="vertical"
                      onMouseDown={(e) => startResize(col.key, col.minWidth, e)}
                      title="Drag to resize column"
                      className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-[var(--brand-primary)]/50"
                    />
                  </th>
                );
              })}
              <th className="w-16 border-r border-[var(--border)] px-2 py-2 text-center">Review</th>
              <th className="w-24 px-2 py-2 text-center">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {cases.map((tc, idx) => {
              const isSelected = selectedCaseIdSet.has(tc.id);
              const isCellActive = (colIdx: number) =>
                activeCell?.rowIdx === idx && activeCell.colIdx === colIdx;
              const cellRingClass = (colIdx: number) =>
                isCellActive(colIdx)
                  ? "ring-2 ring-inset ring-[var(--brand-primary)] bg-[var(--brand-soft)]/30"
                  : "";
              const textDisplayClass = wrapText
                ? "block whitespace-pre-wrap break-words"
                : "block truncate";

              return (
                <tr
                  key={tc.id}
                  style={rowHeights[tc.id] ? { height: rowHeights[tc.id] } : undefined}
                  className={`group transition-colors ${
                    isSelected ? "bg-[var(--brand-soft)]" : "hover:bg-[var(--surface-secondary)]/60"
                  }`}
                >
                  <td className="sticky left-0 z-10 border-r border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-center group-hover:bg-[var(--surface-secondary)]">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => {}}
                      onClick={(e) => handleCheckboxClick(idx, tc.id, e.shiftKey)}
                      aria-label={`Select ${tc.externalId}`}
                      className="h-3.5 w-3.5 cursor-pointer rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
                    />
                  </td>
                  <td className="sticky left-9 z-10 relative select-none border-r border-[var(--border)] bg-[var(--background)] px-2 py-1.5 text-center text-[11px] text-[var(--muted-soft)] group-hover:bg-[var(--surface-secondary)]">
                    {idx + 1}
                    <span
                      role="separator"
                      aria-orientation="horizontal"
                      onMouseDown={(e) => startRowResize(tc.id, e)}
                      title="Drag to resize row height"
                      className="absolute bottom-0 left-0 h-1.5 w-full cursor-row-resize hover:bg-[var(--brand-primary)]/50"
                    />
                  </td>

                  {visibleColumns.map((col, colIdx) => {
                    const isFrozen = colIdx === 0;
                    const frozenCls = isFrozen
                      ? "sticky left-[76px] z-10 bg-[var(--background)] group-hover:bg-[var(--surface-secondary)]"
                      : "";

                    if (col.key === "manualRequirements") {
                      const linkedReqs = tc.manualRequirements ?? [];
                      return (
                        <td
                          key={col.key}
                          data-grid-cell={`${idx}-${colIdx}`}
                          onClick={() => {
                            setActiveCell({ rowIdx: idx, colIdx });
                            setReqPickerSearch("");
                            setReqPickerIds(new Set(linkedReqs.map((r) => r.id)));
                            setReqPickerTc(tc);
                          }}
                          className={`cursor-pointer border-r border-[var(--border)] px-2 py-1 align-top ${frozenCls} ${cellRingClass(colIdx)}`}
                        >
                          {linkedReqs.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {linkedReqs.map((r) => (
                                <span
                                  key={r.id}
                                  title={r.title}
                                  className="inline-block rounded bg-[var(--brand-soft)] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--accent-light)]"
                                >
                                  {r.reqKey}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[11.5px] text-[var(--muted-soft)] hover:text-[var(--accent-light)]">
                              + Link req
                            </span>
                          )}
                        </td>
                      );
                    }

                    if (!col.isText) {
                      const selectVal =
                        col.key === "suiteId"
                          ? (tc.suiteId ?? "")
                          : col.key === "testLayer"
                            ? (tc.testLayer ?? "")
                            : col.key === "type"
                              ? tc.type
                              : col.key === "scenarioType"
                                ? (tc.scenarioType ?? "")
                                : col.key === "priority"
                                  ? tc.priority
                                  : col.key === "status"
                                    ? tc.status
                                    : tc.automationStatus;
                      const options =
                        col.key === "suiteId"
                          ? null
                          : col.key === "testLayer"
                            ? GRID_TEST_LAYERS
                            : col.key === "type"
                              ? (tc.type && !GRID_TYPES.includes(tc.type) ? [tc.type, ...GRID_TYPES] : GRID_TYPES)
                              : col.key === "scenarioType"
                                ? GRID_SCENARIO_TYPES
                                : col.key === "priority"
                                  ? GRID_PRIORITIES
                                  : col.key === "status"
                                    ? GRID_STATUSES
                                    : GRID_AUTOMATION;

                      return (
                        <td
                          key={col.key}
                          data-grid-cell={`${idx}-${colIdx}`}
                          onClick={() => setActiveCell({ rowIdx: idx, colIdx })}
                          className={`relative border-r border-[var(--border)] px-1.5 py-1 align-top ${frozenCls} ${cellRingClass(colIdx)}`}
                        >
                          <select
                            value={selectVal}
                            onChange={(e) => {
                              const v = e.target.value;
                              if (col.key === "suiteId") void persistField(tc, { suiteId: v || null });
                              else if (col.key === "testLayer") void persistField(tc, { testLayer: v || null });
                              else if (col.key === "scenarioType") void persistField(tc, { scenarioType: v || null });
                              else void persistField(tc, { [col.key]: v });
                            }}
                            className={`w-full cursor-pointer rounded bg-transparent px-1 py-0.5 text-[12px] text-[var(--foreground)] outline-none focus:bg-[var(--background)] focus:ring-1 focus:ring-[var(--brand-primary)] ${
                              col.key === "priority" ? "font-medium" : ""
                            }`}
                          >
                            {col.key === "suiteId" ? (
                              <>
                                <option value="">Unassigned</option>
                                {suites.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.name}
                                  </option>
                                ))}
                              </>
                            ) : (
                              <>
                                {(col.key === "scenarioType" || col.key === "testLayer") && <option value="">—</option>}
                                {options!.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </>
                            )}
                          </select>
                          {isCellActive(colIdx) && renderFillHandle(idx, colIdx)}
                        </td>
                      );
                    }

                    const field = col.key as EditableTextField;
                    const isEditingThis =
                      editingCell?.rowId === tc.id && editingCell.field === field;
                    const displayVal = getFieldTextValue(tc, field);
                    const isMono = field === "externalId";
                    const isTitle = field === "title";
                    const isLongStepOrExpected =
                      (field === "steps" || field === "expectedResult") && displayVal.length > 260;
                    const previewVal = isLongStepOrExpected ? `${displayVal.slice(0, 260)}…` : displayVal;

                    const isFillableTextCol = field !== "externalId";

                    return (
                      <td
                        key={col.key}
                        data-grid-cell={`${idx}-${colIdx}`}
                        onClick={() => {
                          if (isEditingThis) return;
                          if (isCellActive(colIdx)) startEditing(tc, field);
                          else setActiveCell({ rowIdx: idx, colIdx });
                        }}
                        onDoubleClick={() => !isEditingThis && startEditing(tc, field)}
                        className={`relative cursor-cell border-r border-[var(--border)] px-2 py-1 align-top ${frozenCls} ${
                          isMono
                            ? "font-mono text-[11.5px] text-[var(--foreground)]"
                            : isTitle
                              ? "font-medium text-[var(--foreground)]"
                              : "text-[12px] text-[var(--foreground)]"
                        } ${cellRingClass(colIdx)}`}
                      >
                        {isEditingThis ? (
                          col.multiline ? (
                            <textarea
                              autoFocus
                              rows={field === "steps" || field === "expectedResult" ? 3 : 2}
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              onBlur={() => void commitEditing()}
                              onKeyDown={(e) => {
                                const saveOnEnter =
                                  field === "title"
                                    ? e.key === "Enter" && !e.shiftKey
                                    : e.key === "Enter" && (e.ctrlKey || e.metaKey);
                                if (saveOnEnter) {
                                  e.preventDefault();
                                  void commitEditing("down");
                                } else if (e.key === "Tab") {
                                  e.preventDefault();
                                  void commitEditing(e.shiftKey ? "prev" : "next");
                                } else if (e.key === "Escape") {
                                  setEditingCell(null);
                                  gridContainerRef.current?.focus({ preventScroll: true });
                                }
                              }}
                              className="w-full resize-y rounded border border-[var(--brand-primary)] bg-[var(--background)] px-1.5 py-0.5 text-[12px] leading-snug text-[var(--foreground)] outline-none"
                            />
                          ) : (
                            <input
                              autoFocus
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              onBlur={() => void commitEditing()}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  void commitEditing("down");
                                } else if (e.key === "Tab") {
                                  e.preventDefault();
                                  void commitEditing(e.shiftKey ? "prev" : "next");
                                } else if (e.key === "Escape") {
                                  setEditingCell(null);
                                  gridContainerRef.current?.focus({ preventScroll: true });
                                }
                              }}
                              className={`w-full rounded border border-[var(--brand-primary)] bg-[var(--background)] px-1.5 py-0.5 outline-none ${
                                isMono ? "font-mono text-[11.5px]" : "text-[12px]"
                              }`}
                            />
                          )
                        ) : (
                          <span
                            title={
                              isLongStepOrExpected
                                ? `${displayVal.length} chars — double-click to view/edit full text`
                                : undefined
                            }
                            className={`${textDisplayClass} ${
                              looksLikeJson(displayVal)
                                ? "max-h-[140px] overflow-y-auto font-mono text-[11px] leading-relaxed"
                                : col.multiline
                                  ? "max-h-[140px] overflow-y-auto"
                                  : ""
                            }`}
                          >
                            {previewVal || <span className="opacity-30">—</span>}
                          </span>
                        )}
                        {isCellActive(colIdx) && !isEditingThis && isFillableTextCol && renderFillHandle(idx, colIdx)}
                      </td>
                    );
                  })}

                  {/* Review Comment */}
                  <td className="border-r border-[var(--border)] px-2 py-1 text-center">
                    <button
                      type="button"
                      onClick={() => void openReviewModal(tc)}
                      title={
                        (tc.unresolvedCommentCount ?? 0) > 0
                          ? `${tc.unresolvedCommentCount} unresolved review comment(s)`
                          : (tc.totalCommentCount ?? 0) > 0
                            ? "All review comments resolved"
                            : "Add review comment"
                      }
                      className={`inline-flex h-6 items-center justify-center gap-1 rounded px-1.5 text-[11px] font-medium transition-colors ${
                        (tc.unresolvedCommentCount ?? 0) > 0
                          ? "bg-[var(--warning-soft,#FEF3C7)] text-[var(--warning-foreground,#B45309)] hover:opacity-90"
                          : (tc.totalCommentCount ?? 0) > 0
                            ? "bg-[var(--success-soft,#DCFCE7)] text-[var(--success-foreground,#15803D)] hover:opacity-90"
                            : "text-[var(--muted)] hover:bg-[var(--brand-soft)] hover:text-[var(--accent-light)]"
                      }`}
                    >
                      <IconMessageCircle size={13} stroke={1.8} />
                      {(tc.unresolvedCommentCount ?? 0) > 0 ? (
                        <span>{tc.unresolvedCommentCount}</span>
                      ) : (tc.totalCommentCount ?? 0) > 0 ? (
                        <IconCheck size={11} stroke={2.5} />
                      ) : null}
                    </button>
                  </td>

                  {/* Duplicate & Open detail */}
                  <td className="px-2 py-1 text-center">
                    <div className="inline-flex items-center justify-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => void handleDuplicateRow(tc)}
                        disabled={creatingRow}
                        title="Duplicate row"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--brand-soft)] hover:text-[var(--accent-light)] disabled:opacity-40"
                      >
                        <IconCopy size={13} stroke={1.8} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenRow(tc.id)}
                        title="Open full test case details (Steps, Preconditions, Evidence)"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--brand-soft)] hover:text-[var(--accent-light)]"
                      >
                        <IconExternalLink size={14} stroke={1.8} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setPendingDeleteIds([tc.id]);
                        }}
                        title="Delete row"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--error-soft,#FEE2E2)] hover:text-[var(--error-foreground,#B91C1C)]"
                      >
                        <IconTrash size={13} stroke={1.8} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}

            {/* Quick Add Row */}
            <tr className="bg-[var(--surface-secondary)]/40">
              <td className="sticky left-0 z-10 border-r border-[var(--border)] bg-[var(--surface-secondary)] px-2 py-1.5 text-center text-[var(--brand-primary)]">
                <IconPlus size={14} stroke={2} className="mx-auto" />
              </td>
              <td className="sticky left-9 z-10 border-r border-[var(--border)] bg-[var(--surface-secondary)] px-2 py-1.5 text-center text-[11px] text-[var(--muted-soft)]">
                New
              </td>
              {visibleColumns.map((col, colIdx) => {
                const frozenCls =
                  colIdx === 0 ? "sticky left-[76px] z-10 bg-[var(--surface-secondary)]" : "";
                switch (col.key) {
                  case "externalId":
                    return (
                      <td key={col.key} className={`border-r border-[var(--border)] px-1.5 py-1 ${frozenCls}`}>
                        <select
                          value={newPrefix}
                          onChange={(e) =>
                            setNewPrefix(e.target.value as (typeof ID_PREFIX_OPTIONS)[number])
                          }
                          title="Test Case ID prefix"
                          className="w-full rounded border border-[var(--border)] bg-[var(--background)] px-1.5 py-1 font-mono text-[11.5px] text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)]"
                        >
                          {ID_PREFIX_OPTIONS.map((p) => (
                            <option key={p} value={p}>
                              {p === "Auto" ? "ID: Auto" : `${p}-...`}
                            </option>
                          ))}
                        </select>
                      </td>
                    );
                  case "component":
                    return (
                      <td key={col.key} className={`border-r border-[var(--border)] px-1.5 py-1 ${frozenCls}`}>
                        <input
                          value={newModule}
                          onChange={(e) => setNewModule(e.target.value)}
                          placeholder="Module (e.g. Login)"
                          className="w-full rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[12px] text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)]"
                        />
                      </td>
                    );
                  case "title":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-1.5 py-1">
                        <input
                          ref={quickTitleRef}
                          value={newTitle}
                          onChange={(e) => setNewTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void handleQuickCreate();
                            }
                          }}
                          placeholder="+ Ketik judul skenario lalu tekan Enter..."
                          className="w-full rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[12.5px] text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)]"
                        />
                      </td>
                    );
                  case "preconditions":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-1.5 py-1">
                        <textarea
                          rows={1}
                          value={newPreconditions}
                          onChange={(e) => setNewPreconditions(e.target.value)}
                          placeholder="Pre-condition..."
                          className="w-full resize-y rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[11.5px] text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)]"
                        />
                      </td>
                    );
                  case "testData":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-1.5 py-1">
                        <textarea
                          rows={1}
                          value={newTestData}
                          onChange={(e) => setNewTestData(e.target.value)}
                          placeholder="Test data..."
                          className="w-full resize-y rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[11.5px] text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)]"
                        />
                      </td>
                    );
                  case "steps":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-1.5 py-1">
                        <textarea
                          rows={1}
                          value={newSteps}
                          onChange={(e) => setNewSteps(e.target.value)}
                          placeholder="1. Step action..."
                          className="w-full resize-y rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[11.5px] text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)]"
                        />
                      </td>
                    );
                  case "expectedResult":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-1.5 py-1">
                        <textarea
                          rows={1}
                          value={newExpectedResult}
                          onChange={(e) => setNewExpectedResult(e.target.value)}
                          placeholder="Expected result..."
                          className="w-full resize-y rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[11.5px] text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)]"
                        />
                      </td>
                    );
                  case "description":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-1.5 py-1">
                        <textarea
                          rows={1}
                          value={newNotes}
                          onChange={(e) => setNewNotes(e.target.value)}
                          placeholder="Notes..."
                          className="w-full resize-y rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[11.5px] text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)]"
                        />
                      </td>
                    );
                  case "manualRequirements":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--muted-soft)]">
                        —
                      </td>
                    );
                  case "suiteId":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--muted)]">
                        {activeSuiteId ? "Current suite" : "Unassigned"}
                      </td>
                    );
                  case "testLayer":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-1.5 py-1">
                        <select
                          value={newTestLayer}
                          onChange={(e) => setNewTestLayer(e.target.value)}
                          className="w-full rounded border border-[var(--border)] bg-[var(--background)] px-1 py-1 text-[12px] outline-none"
                        >
                          <option value="">—</option>
                          {GRID_TEST_LAYERS.map((layer) => (
                            <option key={layer} value={layer}>
                              {layer}
                            </option>
                          ))}
                        </select>
                      </td>
                    );
                  case "type":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-1.5 py-1">
                        <select
                          value={newType}
                          onChange={(e) => setNewType(e.target.value)}
                          className="w-full rounded border border-[var(--border)] bg-[var(--background)] px-1 py-1 text-[12px] outline-none"
                        >
                          {GRID_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </td>
                    );
                  case "scenarioType":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-1.5 py-1">
                        <select
                          value={newScenarioType}
                          onChange={(e) => setNewScenarioType(e.target.value)}
                          className="w-full rounded border border-[var(--border)] bg-[var(--background)] px-1 py-1 text-[12px] outline-none"
                        >
                          <option value="">—</option>
                          {GRID_SCENARIO_TYPES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </td>
                    );
                  case "priority":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-1.5 py-1">
                        <select
                          value={newPriority}
                          onChange={(e) => setNewPriority(e.target.value)}
                          className="w-full rounded border border-[var(--border)] bg-[var(--background)] px-1 py-1 text-[12px] outline-none"
                        >
                          {GRID_PRIORITIES.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </td>
                    );
                  case "status":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-1.5 py-1">
                        <select
                          value={newStatus}
                          onChange={(e) => setNewStatus(e.target.value)}
                          className="w-full rounded border border-[var(--border)] bg-[var(--background)] px-1 py-1 text-[12px] outline-none"
                        >
                          {GRID_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </td>
                    );
                  case "automationStatus":
                    return (
                      <td key={col.key} className="border-r border-[var(--border)] px-1.5 py-1">
                        <select
                          value={newAutomation}
                          onChange={(e) => setNewAutomation(e.target.value)}
                          className="w-full rounded border border-[var(--border)] bg-[var(--background)] px-1 py-1 text-[12px] outline-none"
                        >
                          {GRID_AUTOMATION.map((a) => (
                            <option key={a} value={a}>
                              {a}
                            </option>
                          ))}
                        </select>
                      </td>
                    );
                }
              })}
              <td colSpan={2} className="px-2 py-1">
                <button
                  type="button"
                  disabled={!newTitle.trim() || creatingRow}
                  onClick={() => void handleQuickCreate()}
                  className="inline-flex h-7 items-center gap-1 rounded-[5px] bg-[var(--cta-primary)] px-2.5 text-[11.5px] font-medium text-white hover:bg-[var(--cta-hover)] disabled:opacity-40"
                >
                  {creatingRow ? (
                    <IconLoader2 size={12} stroke={2} className="animate-spin" />
                  ) : (
                    <IconPlus size={12} stroke={2.2} />
                  )}
                  Add row
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Manual Paste Modal */}
      {pasteManualOpen && (
        <div
          role="presentation"
          onClick={() => setPasteManualOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4 backdrop-blur-sm animate-modal-backdrop"
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-[10px] border border-[var(--border)] bg-[var(--surface-overlay)] p-5 shadow-[var(--shadow-elevated)] animate-modal-scale"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[var(--foreground)]">
                Paste from Google Sheets / Excel
              </h3>
              <button
                type="button"
                onClick={() => setPasteManualOpen(false)}
                className="text-[var(--muted)] hover:text-[var(--foreground)]"
              >
                <IconX size={18} />
              </button>
            </div>
            <p className="mt-1 text-[12px] text-[var(--muted)]">
              Copy baris dari Google Sheet atau Excel (format kolom standar QA: No, Module, Scenario, Test Case ID, Pre-Condition, Test Data, Test Steps, Test Type, Expected Result) lalu paste di bawah.
            </p>
            <textarea
              autoFocus
              rows={8}
              value={pasteManualText}
              onChange={(e) => setPasteManualText(e.target.value)}
              placeholder="Paste rows here (Ctrl+V / Cmd+V)..."
              className="mt-3 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)] p-3 font-mono text-[12px] text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)]"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteManualOpen(false)}
                className="rounded-md border border-[var(--border)] px-3 py-1.5 text-[12.5px] text-[var(--muted)] hover:text-[var(--foreground)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleManualPasteParse}
                disabled={!pasteManualText.trim()}
                className="rounded-md bg-[var(--cta-primary)] px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:bg-[var(--cta-hover)] disabled:opacity-50"
              >
                Preview rows
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Paste Preview & Confirm Modal */}
      {pasteRows && (
        <div
          role="presentation"
          onClick={() => setPasteRows(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4 backdrop-blur-sm animate-modal-backdrop"
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85vh] w-full max-w-6xl flex-col rounded-[10px] border border-[var(--border)] bg-[var(--surface-overlay)] p-5 shadow-[var(--shadow-elevated)] animate-modal-scale"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-semibold text-[var(--foreground)]">
                  Import {pasteRows.length} pasted test case{pasteRows.length > 1 ? "s" : ""}
                </h3>
                <p className="mt-0.5 text-[12px] text-[var(--muted)]">
                  Periksa hasil parsing kolom &amp; steps sebelum disimpan ke RuangQA.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPasteRows(null)}
                className="text-[var(--muted)] hover:text-[var(--foreground)]"
              >
                <IconX size={18} />
              </button>
            </div>

            <div className="mt-3 flex items-center gap-2 text-[12.5px]">
              <span className="font-medium text-[var(--muted)]">Target Suite:</span>
              <select
                value={pasteSuiteId}
                onChange={(e) => setPasteSuiteIdOverride(e.target.value)}
                className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-[12.5px] text-[var(--foreground)] outline-none"
              >
                <option value="">Unassigned (No Suite)</option>
                {suites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-3 min-h-0 flex-1 overflow-auto rounded-lg border border-[var(--border)]">
              <table className="w-full border-collapse text-left text-[12px]">
                <thead className="sticky top-0 border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[11px] font-semibold uppercase text-[var(--muted-soft)]">
                  <tr>
                    <th className="px-2.5 py-2">ID</th>
                    <th className="px-2.5 py-2">Module / Menu / Endpoint</th>
                    <th className="px-2.5 py-2">Scenario / Title</th>
                    <th className="px-2.5 py-2">Pre-Condition</th>
                    <th className="px-2.5 py-2">Test Data</th>
                    <th className="px-2.5 py-2">Steps</th>
                    <th className="px-2.5 py-2">Test Type</th>
                    <th className="px-2.5 py-2">Scenario Type</th>
                    <th className="px-2.5 py-2">Expected Result</th>
                    <th className="px-2.5 py-2">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {pasteRows.map((row, idx) => (
                    <tr key={idx}>
                      <td className="px-2.5 py-2 font-mono text-[11px]">
                        {row.externalId ? (
                          <span className="inline-flex items-center gap-1">
                            {row.detectedPrefix && (
                              <span className="rounded bg-[var(--brand-soft)] px-1 py-0.5 text-[10px] font-semibold text-[var(--accent-light)]">
                                {row.detectedPrefix}
                              </span>
                            )}
                            {row.externalId}
                          </span>
                        ) : (
                          <span className="text-[var(--muted-soft)]">Auto</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-[var(--muted)]">{row.component || "—"}</td>
                      <td className="px-2.5 py-2 font-medium text-[var(--foreground)]">{row.title}</td>
                      <td className="max-w-[180px] truncate px-2.5 py-2 text-[var(--muted)]">
                        {row.preconditions || "—"}
                      </td>
                      <td className="max-w-[160px] truncate px-2.5 py-2 text-[var(--muted)]">
                        {row.testData || "—"}
                      </td>
                      <td className="px-2.5 py-2 text-[var(--muted)]">{row.steps.length} step(s)</td>
                      <td className="px-2.5 py-2">{row.type}</td>
                      <td className="px-2.5 py-2 text-[var(--muted)]">{row.scenarioType || "—"}</td>
                      <td className="max-w-[220px] truncate px-2.5 py-2 text-[var(--muted)]">
                        {row.expectedResult || "—"}
                      </td>
                      <td className="max-w-[160px] truncate px-2.5 py-2 text-[var(--muted)]">
                        {row.notes || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteRows(null)}
                className="rounded-md border border-[var(--border)] px-3 py-1.5 text-[12.5px] text-[var(--muted)] hover:text-[var(--foreground)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importingPaste}
                onClick={() => void handleConfirmPasteImport()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--cta-primary)] px-4 py-1.5 text-[12.5px] font-medium text-white hover:bg-[var(--cta-hover)] disabled:opacity-50"
              >
                {importingPaste && <IconLoader2 size={13} stroke={2} className="animate-spin" />}
                Import {pasteRows.length} test case{pasteRows.length > 1 ? "s" : ""}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Review Comments Modal */}
      {reviewTc && (
        <div
          role="presentation"
          onClick={() => setReviewTc(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4 backdrop-blur-sm animate-modal-backdrop"
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-[10px] border border-[var(--border)] bg-[var(--surface-overlay)] p-5 shadow-[var(--shadow-elevated)] animate-modal-scale"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11.5px] text-[var(--muted)]">{reviewTc.externalId}</span>
                  <span className="rounded-full bg-[var(--surface-secondary)] px-2 py-0.5 text-[11px] font-medium text-[var(--foreground)]">
                    {reviewTc.status}
                  </span>
                </div>
                <h3 className="mt-1 truncate text-[15px] font-semibold text-[var(--foreground)]">
                  Review Notes: {reviewTc.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReviewTc(null)}
                className="text-[var(--muted)] hover:text-[var(--foreground)]"
              >
                <IconX size={18} />
              </button>
            </div>

            <div className="mt-3 min-h-[120px] flex-1 space-y-2.5 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)]/40 p-3">
              {reviewLoading ? (
                <div className="flex items-center justify-center py-8 text-[12px] text-[var(--muted)]">
                  <IconLoader2 size={14} className="mr-1.5 animate-spin" />
                  Loading comments…
                </div>
              ) : reviewComments.length === 0 ? (
                <p className="py-8 text-center text-[12px] text-[var(--muted-soft)]">
                  Belum ada catatan review. Tambahkan komentar untuk kolom/bagian tertentu di bawah.
                </p>
              ) : (
                reviewComments.map((c) => (
                  <div
                    key={c.id}
                    className={`rounded-lg border border-[var(--border)] bg-[var(--background)] p-2.5 text-[12px] ${
                      c.resolved ? "opacity-60" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[var(--foreground)]">{c.authorName}</span>
                        <span className="rounded bg-[var(--brand-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-light)]">
                          {c.targetField}
                        </span>
                        {c.resolved && (
                          <span className="rounded bg-[var(--success-soft,#DCFCE7)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--success-foreground,#15803D)]">
                            Resolved
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleToggleResolveComment(c)}
                          className="text-[11px] font-medium text-[var(--brand-primary)] hover:underline"
                        >
                          {c.resolved ? "Reopen" : "Resolve"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteComment(c.id)}
                          title="Delete comment"
                          className="text-[var(--muted)] hover:text-[var(--error-foreground)]"
                        >
                          <IconTrash size={12} />
                        </button>
                      </div>
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-[var(--foreground)]">{c.body}</p>
                  </div>
                ))
              )}
            </div>

            <div className="mt-3 space-y-2">
              <div className="flex items-center gap-2 text-[12px]">
                <span className="text-[var(--muted)]">Target cell / field:</span>
                <select
                  value={reviewField}
                  onChange={(e) => setReviewField(e.target.value)}
                  className="rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[12px] text-[var(--foreground)] outline-none"
                >
                  <option value="General">General</option>
                  <option value="Test Case ID">Test Case ID</option>
                  <option value="Module">Module</option>
                  <option value="Title">Scenario / Title</option>
                  <option value="Pre-Condition">Pre-Condition</option>
                  <option value="Test Data">Test Data</option>
                  <option value="Test Steps">Test Steps</option>
                  <option value="Expected Result">Expected Result</option>
                </select>
              </div>
              <textarea
                rows={3}
                value={reviewDraft}
                onChange={(e) => setReviewDraft(e.target.value)}
                placeholder="Tulis catatan review (misal: Tolong tambahin negative case untuk password salah)..."
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)] p-2.5 text-[12.5px] text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)]"
              />
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={!reviewDraft.trim() || reviewSubmitting}
                  onClick={() => void handleSubmitReviewComment("In Review")}
                  className="rounded-md border border-[var(--border)] px-3 py-1.5 text-[12px] font-medium text-[var(--foreground)] hover:border-[var(--warning-foreground,#B45309)] disabled:opacity-40"
                >
                  Comment &amp; Set In Review
                </button>
                <button
                  type="button"
                  disabled={!reviewDraft.trim() || reviewSubmitting}
                  onClick={() => void handleSubmitReviewComment("Approved")}
                  className="rounded-md border border-[var(--border)] px-3 py-1.5 text-[12px] font-medium text-[var(--success-foreground,#15803D)] hover:border-[var(--success-foreground,#15803D)] disabled:opacity-40"
                >
                  Comment &amp; Approve
                </button>
                <button
                  type="button"
                  disabled={!reviewDraft.trim() || reviewSubmitting}
                  onClick={() => void handleSubmitReviewComment()}
                  className="inline-flex items-center gap-1 rounded-md bg-[var(--cta-primary)] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--cta-hover)] disabled:opacity-40"
                >
                  {reviewSubmitting && <IconLoader2 size={12} className="animate-spin" />}
                  Add Note
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Manual Requirement Picker Modal */}
      {reqPickerTc && (
        <div
          role="presentation"
          onClick={() => setReqPickerTc(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4 backdrop-blur-sm animate-modal-backdrop"
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-[10px] border border-[var(--border)] bg-[var(--surface-overlay)] p-5 shadow-[var(--shadow-elevated)] animate-modal-scale"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-semibold text-[var(--foreground)]">
                  Link Requirements — {reqPickerTc.externalId}
                </h3>
                <p className="mt-0.5 truncate text-[12px] text-[var(--muted)]">{reqPickerTc.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setReqPickerTc(null)}
                className="text-[var(--muted)] hover:text-[var(--foreground)]"
              >
                <IconX size={18} />
              </button>
            </div>
            <input
              value={reqPickerSearch}
              onChange={(e) => setReqPickerSearch(e.target.value)}
              placeholder="Search requirement by ID, title, or module…"
              className="mt-3 w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-[12.5px] text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)]"
            />
            <div className="mt-3 min-h-[180px] flex-1 overflow-y-auto rounded-lg border border-[var(--border)] divide-y divide-[var(--border-subtle)]">
              {manualRequirements.length === 0 ? (
                <p className="py-8 text-center text-[12px] text-[var(--muted)]">
                  No manual requirements in this project yet. Create them in the Requirements menu.
                </p>
              ) : (
                manualRequirements
                  .filter((r) => {
                    const q = reqPickerSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      r.reqKey.toLowerCase().includes(q) ||
                      r.title.toLowerCase().includes(q) ||
                      r.module.toLowerCase().includes(q)
                    );
                  })
                  .map((req) => {
                    const checked = reqPickerIds.has(req.id);
                    return (
                      <label
                        key={req.id}
                        className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-[12px] hover:bg-[var(--surface-secondary)]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setReqPickerIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(req.id)) next.delete(req.id);
                              else next.add(req.id);
                              return next;
                            });
                          }}
                          className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                        />
                        <span className="shrink-0 font-mono text-[11px] font-semibold text-[var(--accent-light)]">
                          {req.reqKey}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[var(--foreground)]">
                          {req.title}
                        </span>
                      </label>
                    );
                  })
              )}
            </div>
            <div className="mt-4 flex items-center justify-between">
              <span className="text-[12px] text-[var(--muted)]">{reqPickerIds.size} selected</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setReqPickerTc(null)}
                  className="rounded-md border border-[var(--border)] px-3 py-1.5 text-[12px] text-[var(--muted)] hover:text-[var(--foreground)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={reqPickerSaving}
                  onClick={async () => {
                    setReqPickerSaving(true);
                    const ids = Array.from(reqPickerIds);
                    const selectedObjs = manualRequirements
                      .filter((r) => reqPickerIds.has(r.id))
                      .map((r) => ({ id: r.id, reqKey: r.reqKey, title: r.title }));
                    try {
                      await persistField(reqPickerTc, {
                        manualRequirementIds: ids,
                        manualRequirements: selectedObjs,
                      });
                      setReqPickerTc(null);
                    } finally {
                      setReqPickerSaving(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-[var(--cta-primary)] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--cta-hover)] disabled:opacity-50"
                >
                  {reqPickerSaving ? <IconLoader2 size={12} className="animate-spin" /> : <IconCheck size={12} />}
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (isFullscreen && typeof document !== "undefined") {
    return createPortal(gridContent, document.body);
  }

  return gridContent;
}
