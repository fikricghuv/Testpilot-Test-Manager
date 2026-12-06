"use client";

import { useCallback, useState, type ClipboardEvent } from "react";
import {
  IconArrowRight,
  IconArrowsRightLeft,
  IconCheck,
  IconFileSpreadsheet,
  IconLoader2,
  IconPhoto,
  IconPlus,
  IconTrash,
  IconUpload,
} from "@tabler/icons-react";
import {
  executeDataValidationRun,
  extractDataValidationSource,
  reselectDataValidationSheet,
  suggestDataValidationMapping,
  type ColumnMappingRule,
  type DataValidationConfig,
  type DataValidationRunRecord,
  type DataValidationSuiteRecord,
  type DataValidationToleranceType,
  type ExtractSourceResponse,
  type NormalizationConfig,
} from "@/lib/api";
import {
  Button,
  Card,
  Field,
  FieldLabel,
  Input,
  Modal,
  Select,
} from "@/components/ui";

interface ValidationRunWizardProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  suite: DataValidationSuiteRecord;
  onRunCompleted: (run: DataValidationRunRecord) => void;
}

type InputMethod = "spreadsheet" | "screenshot";

export function ValidationRunWizard({
  open,
  onClose,
  projectId,
  suite,
  onRunCompleted,
}: ValidationRunWizardProps) {
  const [step, setStep] = useState<1 | 2>(1);

  // Panel 1: UI Data (Actual)
  const [uiMethod, setUiMethod] = useState<InputMethod>("spreadsheet");
  const [uiExtracted, setUiExtracted] = useState<ExtractSourceResponse | null>(null);
  const [uiRows, setUiRows] = useState<Array<Record<string, string>>>([]);
  const [uiExtracting, setUiExtracting] = useState(false);

  // Panel 2: Reference Data (Expected / Data Team)
  const [refMethod, setRefMethod] = useState<InputMethod>("spreadsheet");
  const [refExtracted, setRefExtracted] = useState<ExtractSourceResponse | null>(null);
  const [refRows, setRefRows] = useState<Array<Record<string, string>>>([]);
  const [refExtracting, setRefExtracting] = useState(false);

  // Step 2: Preview tab + Mapping & Tolerance config
  const [previewSide, setPreviewSide] = useState<"ui" | "ref">("ui");
  const [mappings, setMappings] = useState<ColumnMappingRule[]>(suite.config.columnMappings);
  const [keyColumns, setKeyColumns] = useState<string[]>(suite.config.keyColumns);
  const [normalization, setNormalization] = useState<NormalizationConfig>(suite.config.normalization);
  const [toleranceType, setToleranceType] = useState<DataValidationToleranceType>(
    suite.config.tolerance.type
  );
  const [toleranceValue, setToleranceValue] = useState<string>(
    String(suite.config.tolerance.value ?? 0)
  );
  const [saveConfigToSuite, setSaveConfigToSuite] = useState(true);

  const [autoMappingBusy, setAutoMappingBusy] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUploadFiles = useCallback(
    async (side: "ui" | "ref", method: InputMethod, fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;
      setError(null);
      if (side === "ui") setUiExtracting(true);
      else setRefExtracting(true);

      try {
        const res = await extractDataValidationSource({
          projectId,
          sourceKind: method,
          dataMode: suite.dataMode,
          files,
        });
        if (side === "ui") {
          setUiExtracted(res);
          setUiRows(res.previewRows.map((r) => ({ ...r })));
        } else {
          setRefExtracted(res);
          setRefRows(res.previewRows.map((r) => ({ ...r })));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to extract data from uploaded file.");
      } finally {
        if (side === "ui") setUiExtracting(false);
        else setRefExtracting(false);
      }
    },
    [projectId, suite.dataMode]
  );

  const handlePasteScreenshot = useCallback(
    (side: "ui" | "ref", e: ClipboardEvent<HTMLDivElement>) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedImages: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const f = items[i].getAsFile();
          if (f) pastedImages.push(f);
        }
      }
      if (pastedImages.length > 0) {
        e.preventDefault();
        if (side === "ui") setUiMethod("screenshot");
        else setRefMethod("screenshot");
        void handleUploadFiles(side, "screenshot", pastedImages);
      }
    },
    [handleUploadFiles]
  );

  const handleChangeSheet = async (side: "ui" | "ref", sheetName: string) => {
    const target = side === "ui" ? uiExtracted : refExtracted;
    if (!target) return;
    setError(null);
    if (side === "ui") setUiExtracting(true);
    else setRefExtracting(true);

    try {
      const res = await reselectDataValidationSheet({
        projectId,
        extractionToken: target.extractionToken,
        sheetName,
      });
      if (side === "ui") {
        setUiExtracted(res);
        setUiRows(res.previewRows.map((r) => ({ ...r })));
      } else {
        setRefExtracted(res);
        setRefRows(res.previewRows.map((r) => ({ ...r })));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to switch worksheet.");
    } finally {
      if (side === "ui") setUiExtracting(false);
      else setRefExtracting(false);
    }
  };

  const handleProceedToStep2 = async () => {
    if (!uiExtracted || !refExtracted) return;
    setError(null);

    if (suite.dataMode === "kpi") {
      setMappings([
        { uiColumn: "metric", refColumn: "metric", confidence: 1 },
        { uiColumn: "value", refColumn: "value", confidence: 1 },
      ]);
      setKeyColumns(["metric"]);
      setStep(2);
      return;
    }

    // Reuse saved suite config if all mapped columns exist in both current uploads; otherwise run smart auto-map!
    const uiHeaderSet = new Set(uiExtracted.headers);
    const refHeaderSet = new Set(refExtracted.headers);
    const savedValid =
      suite.config.columnMappings.length > 0 &&
      suite.config.columnMappings.every(
        (m) => uiHeaderSet.has(m.uiColumn) && refHeaderSet.has(m.refColumn)
      );

    if (savedValid) {
      setMappings(suite.config.columnMappings);
      setKeyColumns(
        suite.config.keyColumns.filter((k) => uiHeaderSet.has(k)).length > 0
          ? suite.config.keyColumns.filter((k) => uiHeaderSet.has(k))
          : [suite.config.columnMappings[0].uiColumn]
      );
      setStep(2);
      return;
    }

    setAutoMappingBusy(true);
    try {
      const suggested = await suggestDataValidationMapping({
        projectId,
        dataMode: suite.dataMode,
        uiHeaders: uiExtracted.headers,
        refHeaders: refExtracted.headers,
        uiSampleRows: uiRows.slice(0, 30),
      });
      if (suggested.columnMappings.length > 0) {
        setMappings(suggested.columnMappings);
        setKeyColumns(suggested.suggestedKeyColumns);
      } else if (uiExtracted.headers.length > 0 && refExtracted.headers.length > 0) {
        setMappings([{ uiColumn: uiExtracted.headers[0], refColumn: refExtracted.headers[0] }]);
        setKeyColumns([uiExtracted.headers[0]]);
      }
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to suggest column mapping.");
    } finally {
      setAutoMappingBusy(false);
    }
  };

  const handleEditCell = (side: "ui" | "ref", rowIndex: number, col: string, val: string) => {
    const updater = (prev: Array<Record<string, string>>) => {
      const copy = [...prev];
      copy[rowIndex] = { ...copy[rowIndex], [col]: val };
      return copy;
    };
    if (side === "ui") setUiRows(updater);
    else setRefRows(updater);
  };

  const handleToggleKeyColumn = (uiCol: string) => {
    setKeyColumns((prev) =>
      prev.includes(uiCol) ? prev.filter((c) => c !== uiCol) : [...prev, uiCol]
    );
  };

  const handleRunComparison = async () => {
    if (!uiExtracted || !refExtracted) return;
    setExecuting(true);
    setError(null);

    const parsedTol = Number(toleranceValue);
    const config: DataValidationConfig = {
      columnMappings: mappings.filter((m) => m.uiColumn && m.refColumn),
      keyColumns: suite.dataMode === "kpi" ? ["metric"] : keyColumns,
      normalization,
      tolerance: {
        type: toleranceType,
        value: toleranceType === "exact" || !Number.isFinite(parsedTol) ? 0 : Math.max(0, parsedTol),
      },
    };

    try {
      const res = await executeDataValidationRun({
        projectId,
        suiteId: suite.id,
        uiExtractionToken: uiExtracted.extractionToken,
        refExtractionToken: refExtracted.extractionToken,
        uiPreviewEdits: uiRows,
        refPreviewEdits: refRows,
        config,
        saveConfigToSuite,
      });
      onRunCompleted(res.run);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Comparison failed.");
    } finally {
      setExecuting(false);
    }
  };

  const renderUploadPanel = (
    side: "ui" | "ref",
    title: string,
    subtitle: string,
    method: InputMethod,
    setMethod: (m: InputMethod) => void,
    extracted: ExtractSourceResponse | null,
    extracting: boolean
  ) => {
    const inputId = `dv-upload-${side}`;
    return (
      <Card
        className="flex flex-col justify-between p-4 focus-within:ring-2 focus-within:ring-[var(--brand-primary)]"
        onPaste={(e) => handlePasteScreenshot(side, e)}
        tabIndex={0}
      >
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--foreground)]">{title}</h3>
              <p className="text-xs text-[var(--muted)]">{subtitle}</p>
            </div>
            <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] p-0.5">
              <button
                type="button"
                onClick={() => setMethod("spreadsheet")}
                className={`min-h-[36px] sm:min-h-0 inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
                  method === "spreadsheet"
                    ? "bg-[var(--surface)] text-[var(--foreground)] shadow-xs"
                    : "text-[var(--muted)] hover:text-[var(--foreground)]"
                }`}
              >
                <IconFileSpreadsheet size={14} />
                Excel / CSV
              </button>
              <button
                type="button"
                onClick={() => setMethod("screenshot")}
                className={`min-h-[36px] sm:min-h-0 inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
                  method === "screenshot"
                    ? "bg-[var(--surface)] text-[var(--foreground)] shadow-xs"
                    : "text-[var(--muted)] hover:text-[var(--foreground)]"
                }`}
              >
                <IconPhoto size={14} />
                Screenshot
              </button>
            </div>
          </div>

          <label
            htmlFor={inputId}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files?.length) {
                void handleUploadFiles(side, method, e.dataTransfer.files);
              }
            }}
            className="mt-3 flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface-secondary)]/50 px-4 py-7 text-center transition-colors hover:bg-[var(--surface-secondary)]"
          >
            <input
              id={inputId}
              type="file"
              className="sr-only"
              multiple={method === "screenshot"}
              accept={
                method === "spreadsheet"
                  ? ".xlsx,.csv,.tsv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  : "image/png,image/jpeg,image/webp"
              }
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleUploadFiles(side, method, e.target.files);
                  e.target.value = "";
                }
              }}
            />
            {extracting ? (
              <div className="flex flex-col items-center gap-2 text-xs text-[var(--muted)]">
                <IconLoader2 size={22} className="animate-spin text-[var(--brand-primary)]" />
                <span>
                  {method === "screenshot"
                    ? "Extracting structured data via AI Vision…"
                    : "Parsing spreadsheet…"}
                </span>
              </div>
            ) : (
              <>
                <IconUpload size={22} className="text-[var(--muted)]" />
                <p className="mt-2 text-xs font-medium text-[var(--foreground)]">
                  {method === "spreadsheet"
                    ? "Click or drop an .xlsx or .csv file (max 10 MB)"
                    : "Click, drop, or paste (Ctrl/Cmd+V) up to 5 screenshots"}
                </p>
                <p className="mt-1 text-[11px] text-[var(--muted)]">
                  {method === "spreadsheet"
                    ? "Supports up to 50,000 rows and multi-sheet Excel workbooks"
                    : "PNG, JPG, or WEBP (max 5 MB each) — AI extracts tables or KPI cards"}
                </p>
              </>
            )}
          </label>
        </div>

        {extracted ? (
          <div className="mt-3 space-y-2 rounded-md border border-[var(--border)] bg-[var(--surface-secondary)]/60 px-3 py-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                <IconCheck size={14} />
                Extracted {extracted.totalRows.toLocaleString()} rows &middot;{" "}
                {extracted.headers.length} columns
              </span>
              <span className="truncate font-mono text-[11px] text-[var(--muted)]">
                {extracted.sourceMeta.fileNames.join(", ")}
              </span>
            </div>

            {extracted.availableSheets && extracted.availableSheets.length > 1 ? (
              <div className="flex items-center gap-2 pt-1">
                <span className="text-[var(--muted)]">Worksheet:</span>
                <Select
                  value={extracted.selectedSheet || extracted.availableSheets[0]}
                  onChange={(e) => void handleChangeSheet(side, e.target.value)}
                  className="py-1 text-xs"
                >
                  {extracted.availableSheets.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}
          </div>
        ) : null}
      </Card>
    );
  };

  const activePreviewExtracted = previewSide === "ui" ? uiExtracted : refExtracted;
  const activePreviewRows = previewSide === "ui" ? uiRows : refRows;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!executing && !uiExtracting && !refExtracting) onClose();
      }}
      title={`New Validation Run — ${suite.name}`}
      className="max-w-6xl w-[95vw]"
    >
      <div className="space-y-4">
        {/* Stepper Header */}
        <div className="flex items-center gap-2 border-b border-[var(--border)] pb-3 text-xs font-medium">
          <button
            type="button"
            onClick={() => setStep(1)}
            className={`rounded-md px-2.5 py-1 ${
              step === 1
                ? "bg-[var(--brand-primary)] text-white"
                : "bg-[var(--surface-secondary)] text-[var(--foreground)]"
            }`}
          >
            1. Upload UI &amp; Reference Sources
          </button>
          <IconArrowRight size={14} className="text-[var(--muted)]" />
          <span
            className={`rounded-md px-2.5 py-1 ${
              step === 2
                ? "bg-[var(--brand-primary)] text-white"
                : "bg-[var(--surface-secondary)] text-[var(--muted)]"
            }`}
          >
            2. Preview, Mapping &amp; Rules
          </span>
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
          >
            {error}
          </div>
        ) : null}

        {step === 1 ? (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {renderUploadPanel(
                "ui",
                "UI Data (Actual)",
                "Screenshot or Excel/CSV exported from the application UI",
                uiMethod,
                setUiMethod,
                uiExtracted,
                uiExtracting
              )}
              {renderUploadPanel(
                "ref",
                "Reference Data (Expected / Data Team)",
                "Baseline Excel/CSV or query screenshot from the Data Team",
                refMethod,
                setRefMethod,
                refExtracted,
                refExtracting
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button
                disabled={!uiExtracted || !refExtracted || uiExtracting || refExtracting || autoMappingBusy}
                onClick={() => void handleProceedToStep2()}
              >
                {autoMappingBusy ? (
                  <IconLoader2 size={15} className="animate-spin" />
                ) : (
                  <IconArrowRight size={15} />
                )}
                Review Preview &amp; Mapping
              </Button>
            </div>
          </>
        ) : (
          <div className="space-y-4">
            {/* Editable Data Preview (especially useful after AI Vision OCR) */}
            <Card className="p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPreviewSide("ui")}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                      previewSide === "ui"
                        ? "bg-[var(--brand-primary)] text-white"
                        : "bg-[var(--surface-secondary)] text-[var(--foreground)]"
                    }`}
                  >
                    UI Preview ({uiExtracted?.totalRows.toLocaleString()} rows)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewSide("ref")}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                      previewSide === "ref"
                        ? "bg-[var(--brand-primary)] text-white"
                        : "bg-[var(--surface-secondary)] text-[var(--foreground)]"
                    }`}
                  >
                    Reference Preview ({refExtracted?.totalRows.toLocaleString()} rows)
                  </button>
                </div>
                <span className="text-xs text-[var(--muted)]">
                  Showing first {activePreviewRows.length} rows — click any cell to correct OCR or formatting before compare.
                </span>
              </div>

              {activePreviewExtracted ? (
                <div className="max-h-56 overflow-auto rounded border border-[var(--border)]">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-[var(--surface-secondary)] text-[var(--muted)]">
                      <tr>
                        <th className="w-10 px-2.5 py-2 font-medium">#</th>
                        {activePreviewExtracted.headers.map((h) => (
                          <th key={h} className="min-w-[140px] px-2.5 py-2 font-medium text-[var(--foreground)]">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {activePreviewRows.slice(0, 50).map((row, rIdx) => (
                        <tr key={rIdx}>
                          <td className="px-2.5 py-1.5 font-mono text-[var(--muted)]">{rIdx + 1}</td>
                          {activePreviewExtracted.headers.map((h) => (
                            <td key={h} className="px-1.5 py-1">
                              <input
                                type="text"
                                value={row[h] ?? ""}
                                onChange={(e) => handleEditCell(previewSide, rIdx, h, e.target.value)}
                                aria-label={`${h} row ${rIdx + 1}`}
                                className="w-full rounded border border-transparent bg-transparent px-1.5 py-1 font-mono text-xs text-[var(--foreground)] hover:border-[var(--border)] focus:border-[var(--brand-primary)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--brand-primary)]"
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </Card>

            {/* Column Mapping & Rules */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {suite.dataMode === "table" && uiExtracted && refExtracted ? (
                <Card className="p-3.5 lg:col-span-2">
                  <div className="flex items-center justify-between pb-2.5">
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--foreground)]">
                        Column Mapping &amp; Primary Key
                      </h4>
                      <p className="text-xs text-[var(--muted)]">
                        Check <strong>Key</strong> on unique identifier column(s) used to align UI and Reference rows.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setMappings((prev) => [
                          ...prev,
                          {
                            uiColumn: uiExtracted.headers[0] || "",
                            refColumn: refExtracted.headers[0] || "",
                          },
                        ])
                      }
                    >
                      <IconPlus size={14} />
                      Add Column
                    </Button>
                  </div>

                  <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                    {mappings.map((m, idx) => {
                      const isKey = keyColumns.includes(m.uiColumn);
                      return (
                        <div
                          key={idx}
                          className="grid grid-cols-12 items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-secondary)]/30 p-2 text-xs"
                        >
                          <label className="col-span-2 inline-flex cursor-pointer items-center gap-1.5 font-medium text-[var(--foreground)]">
                            <input
                              type="checkbox"
                              checked={isKey}
                              onChange={() => handleToggleKeyColumn(m.uiColumn)}
                              className="h-4 w-4 rounded border-[var(--border)]"
                            />
                            Key
                          </label>
                          <div className="col-span-4">
                            <Select
                              value={m.uiColumn}
                              aria-label={`UI Column ${idx + 1}`}
                              onChange={(e) => {
                                const nextCol = e.target.value;
                                setMappings((prev) =>
                                  prev.map((item, i) => (i === idx ? { ...item, uiColumn: nextCol } : item))
                                );
                              }}
                              className="py-1 text-xs"
                            >
                              {uiExtracted.headers.map((h) => (
                                <option key={h} value={h}>
                                  UI: {h}
                                </option>
                              ))}
                            </Select>
                          </div>
                          <div className="col-span-1 flex justify-center text-[var(--muted)]">
                            <IconArrowsRightLeft size={14} />
                          </div>
                          <div className="col-span-4">
                            <Select
                              value={m.refColumn}
                              aria-label={`Reference Column ${idx + 1}`}
                              onChange={(e) => {
                                const nextCol = e.target.value;
                                setMappings((prev) =>
                                  prev.map((item, i) => (i === idx ? { ...item, refColumn: nextCol } : item))
                                );
                              }}
                              className="py-1 text-xs"
                            >
                              {refExtracted.headers.map((h) => (
                                <option key={h} value={h}>
                                  Ref: {h}
                                </option>
                              ))}
                            </Select>
                          </div>
                          <div className="col-span-1 flex justify-end">
                            <button
                              type="button"
                              aria-label="Remove mapping row"
                              onClick={() => setMappings((prev) => prev.filter((_, i) => i !== idx))}
                              className="rounded p-1 text-[var(--muted)] hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                            >
                              <IconTrash size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              ) : (
                <Card className="p-3.5 lg:col-span-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--foreground)]">
                    KPI Metric Key-Value Matching
                  </h4>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    In KPI mode, each metric name in UI Data is matched directly against the corresponding metric name in Reference Data (case-insensitive &amp; whitespace-trimmed).
                  </p>
                </Card>
              )}

              <Card className="space-y-3 p-3.5">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--foreground)]">
                  Normalization &amp; Tolerance
                </h4>

                <Field>
                  <FieldLabel>Numeric Tolerance</FieldLabel>
                  <Select
                    value={toleranceType}
                    onChange={(e) => setToleranceType(e.target.value as DataValidationToleranceType)}
                    className="text-xs"
                  >
                    <option value="exact">Exact Match (0 diff)</option>
                    <option value="absolute">Absolute Tolerance (± value)</option>
                    <option value="percent">Percentage Tolerance (± %)</option>
                  </Select>
                </Field>

                {toleranceType !== "exact" ? (
                  <Field>
                    <FieldLabel>
                      {toleranceType === "percent" ? "Max Allowed Diff (%)" : "Max Allowed Absolute Diff"}
                    </FieldLabel>
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      value={toleranceValue}
                      onChange={(e) => setToleranceValue(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </Field>
                ) : null}

                <div className="space-y-1.5 pt-1 text-xs">
                  <label className="flex cursor-pointer items-center gap-2 text-[var(--foreground)]">
                    <input
                      type="checkbox"
                      checked={normalization.stripCurrencySymbols}
                      onChange={(e) =>
                        setNormalization((n) => ({ ...n, stripCurrencySymbols: e.target.checked }))
                      }
                    />
                    Normalize currency &amp; thousand separators (Rp 1.500.000 = 1500000)
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-[var(--foreground)]">
                    <input
                      type="checkbox"
                      checked={normalization.normalizePercentages}
                      onChange={(e) =>
                        setNormalization((n) => ({ ...n, normalizePercentages: e.target.checked }))
                      }
                    />
                    Align percentages (12.5% = 0.125)
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-[var(--foreground)]">
                    <input
                      type="checkbox"
                      checked={normalization.normalizeDates}
                      onChange={(e) =>
                        setNormalization((n) => ({ ...n, normalizeDates: e.target.checked }))
                      }
                    />
                    Normalize dates (06 Des 2026 = 2026-12-06)
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 pt-1 font-medium text-[var(--foreground)]">
                    <input
                      type="checkbox"
                      checked={saveConfigToSuite}
                      onChange={(e) => setSaveConfigToSuite(e.target.checked)}
                    />
                    Save mapping &amp; rules to Suite template
                  </label>
                </div>
              </Card>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2">
              <Button variant="secondary" disabled={executing} onClick={() => setStep(1)}>
                Back to Uploads
              </Button>
              <div className="flex items-center gap-2">
                <Button variant="secondary" disabled={executing} onClick={onClose}>
                  Cancel
                </Button>
                <Button disabled={executing} onClick={() => void handleRunComparison()}>
                  {executing ? (
                    <IconLoader2 size={15} className="animate-spin" />
                  ) : (
                    <IconCheck size={15} />
                  )}
                  Run Data Comparison
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
