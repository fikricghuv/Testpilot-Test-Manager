import { Injectable } from "@nestjs/common";
import ExcelJS from "exceljs";
import { renderPdfFromHtml } from "../common/playwright-rpc.util";
import {
  ComputedDiffItem,
  DataValidationConfig,
  DataValidationDiffItemRecord,
  DataValidationRunRecord
} from "./data-validation.types";

const FORMULA_TRIGGERS = new Set(["=", "+", "-", "@", "\t", "\r"]);

/**
 * Neutralizes CSV/Excel Formula Injection (DDE / formula execution) while preserving legitimate
 * plain negative numbers like "-1500" or "-12.50".
 */
export function sanitizeSpreadsheetFormula(raw: unknown): string {
  const s = String(raw ?? "");
  if (!s) return "";
  const first = s[0];
  if (!FORMULA_TRIGGERS.has(first)) return s;

  // Allow plain negative numbers (e.g. -1200, -0.45) without leading formula injection
  if (first === "-" && /^-\d+(?:\.\d+)?$/.test(s.trim())) {
    return s.trim();
  }
  return `'${s}`;
}

function escapeCsvCell(raw: unknown): string {
  const safe = sanitizeSpreadsheetFormula(raw);
  if (safe.includes('"') || safe.includes(",") || safe.includes("\n") || safe.includes("\r")) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

@Injectable()
export class DataValidationExportService {
  async buildExportFile(params: {
    format: "csv" | "xlsx" | "pdf";
    suiteName: string;
    run: DataValidationRunRecord;
    items: Array<DataValidationDiffItemRecord | ComputedDiffItem>;
  }): Promise<{ fileName: string; contentType: string; buffer: Buffer }> {
    const { format, suiteName, run, items } = params;
    const slug = suiteName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "data-validation";
    const datePart = run.createdAt.slice(0, 10);

    if (format === "csv") {
      const buffer = this.buildCsvBuffer(run.configSnapshot, items);
      return {
        fileName: `${slug}-${datePart}.csv`,
        contentType: "text/csv; charset=utf-8",
        buffer
      };
    }

    if (format === "pdf") {
      const buffer = await this.buildPdfBuffer(suiteName, run, items);
      return {
        fileName: `${slug}-${datePart}.pdf`,
        contentType: "application/pdf",
        buffer
      };
    }

    const buffer = await this.buildXlsxBuffer(suiteName, run, items);
    return {
      fileName: `${slug}-${datePart}.xlsx`,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer
    };
  }

  private escapeHtml(raw: unknown): string {
    return String(raw ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  private async buildPdfBuffer(
    suiteName: string,
    run: DataValidationRunRecord,
    items: Array<DataValidationDiffItemRecord | ComputedDiffItem>
  ): Promise<Buffer> {
    const mappings = run.configSnapshot.columnMappings;
    const capped = items.slice(0, 500);
    const rowsHtml = capped
      .map((item) => {
        const triage = "triageStatus" in item ? item.triageStatus : "open";
        const diffMap = new Map(item.fieldDiffs.map((f) => [f.uiColumn, f]));
        const fieldCells = mappings
          .map((m) => {
            const fd = diffMap.get(m.uiColumn);
            const uiVal = fd ? fd.uiRaw : (item.uiValues[m.uiColumn] ?? "");
            const refVal = fd ? fd.refRaw : (item.refValues[m.refColumn] ?? "");
            const mismatchStyle =
              fd && !fd.isMatch ? "background:#fef2f2;color:#991b1b;font-weight:600;" : "";
            return `<td style="${mismatchStyle}">${this.escapeHtml(uiVal || "—")} <span style="color:#64748b;font-weight:400;">vs</span> ${this.escapeHtml(refVal || "—")}</td>`;
          })
          .join("");
        return `<tr>
          <td><strong>${this.escapeHtml(item.rowKey)}</strong></td>
          <td>${this.escapeHtml(item.status.replaceAll("_", " ").toUpperCase())}</td>
          <td>${this.escapeHtml(triage)}</td>
          ${fieldCells}
        </tr>`;
      })
      .join("");

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Data Validation Report — ${this.escapeHtml(suiteName)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 0; font-size: 9.5pt; }
    h1 { font-size: 14pt; margin: 0 0 4px; }
    .meta { color: #475569; margin-bottom: 12px; font-size: 8.5pt; }
    .kpis { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 14px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 5px; padding: 8px 10px; }
    .kpi-label { font-size: 8pt; color: #475569; }
    .kpi-val { font-size: 13pt; font-weight: 700; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 8pt; }
    th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; font-weight: 600; }
  </style>
</head>
<body>
  <h1>Data Validation Report: ${this.escapeHtml(suiteName)}</h1>
  <div class="meta">
    UI Source: <strong>${this.escapeHtml(run.uiSourceType.toUpperCase())}</strong> &bull;
    Reference Source: <strong>${this.escapeHtml(run.refSourceType.toUpperCase())}</strong> &bull;
    Tolerance: <strong>${this.escapeHtml(run.configSnapshot.tolerance.type)} (${this.escapeHtml(run.configSnapshot.tolerance.value)})</strong> &bull;
    Executed: ${this.escapeHtml(new Date(run.createdAt).toLocaleString())}
  </div>
  <div class="kpis">
    <div class="kpi"><div class="kpi-label">Match Rate</div><div class="kpi-val">${this.escapeHtml(run.summary.matchRate)}%</div></div>
    <div class="kpi"><div class="kpi-label">Matched</div><div class="kpi-val">${this.escapeHtml(run.summary.matchedCount)}</div></div>
    <div class="kpi"><div class="kpi-label">Mismatch</div><div class="kpi-val">${this.escapeHtml(run.summary.mismatchCount)}</div></div>
    <div class="kpi"><div class="kpi-label">Missing in UI</div><div class="kpi-val">${this.escapeHtml(run.summary.missingInUiCount)}</div></div>
    <div class="kpi"><div class="kpi-label">Extra in UI</div><div class="kpi-val">${this.escapeHtml(run.summary.extraInUiCount)}</div></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Row / Metric Key</th>
        <th>Status</th>
        <th>Triage</th>
        ${mappings.map((m) => `<th>${this.escapeHtml(m.uiColumn)} (UI vs Ref)</th>`).join("")}
      </tr>
    </thead>
    <tbody>${rowsHtml || `<tr><td colspan="${3 + mappings.length}">No rows in this run.</td></tr>`}</tbody>
  </table>
</body>
</html>`;

    return renderPdfFromHtml({
      html,
      footerTemplate: `<div style="width:100%;font-size:8px;color:#64748b;padding:0 12mm;display:flex;justify-content:space-between;"><span>TestPilot Data Validation Report</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      margin: { top: "12mm", bottom: "14mm", left: "10mm", right: "10mm" },
      landscape: mappings.length > 3
    });
  }

  private buildCsvBuffer(
    config: DataValidationConfig,
    items: Array<DataValidationDiffItemRecord | ComputedDiffItem>
  ): Buffer {
    const mappings = config.columnMappings;
    const headers: string[] = ["Row Key", "Status", "Triage"];
    for (const m of mappings) {
      headers.push(`UI: ${m.uiColumn}`, `Ref: ${m.refColumn}`, `Diff (${m.uiColumn})`, `Match (${m.uiColumn})`);
    }

    const lines: string[] = [headers.map(escapeCsvCell).join(",")];
    for (const item of items) {
      const triage = "triageStatus" in item ? item.triageStatus : "open";
      const rowCells: string[] = [item.rowKey, item.status, triage];
      const diffByUiCol = new Map(item.fieldDiffs.map((fd) => [fd.uiColumn, fd]));

      for (const m of mappings) {
        const fd = diffByUiCol.get(m.uiColumn);
        const uiVal = fd ? fd.uiRaw : (item.uiValues[m.uiColumn] ?? "");
        const refVal = fd ? fd.refRaw : (item.refValues[m.refColumn] ?? "");
        const diffStr =
          fd && fd.diff !== null
            ? fd.diffPercent !== null
              ? `${fd.diff} (${fd.diffPercent}%)`
              : String(fd.diff)
            : "";
        const matchStr = fd ? (fd.isMatch ? "PASS" : "MISMATCH") : "";
        rowCells.push(uiVal, refVal, diffStr, matchStr);
      }
      lines.push(rowCells.map(escapeCsvCell).join(","));
    }

    // Include UTF-8 BOM so Microsoft Excel opens UTF-8 characters properly
    return Buffer.from("\uFEFF" + lines.join("\r\n"), "utf8");
  }

  private async buildXlsxBuffer(
    suiteName: string,
    run: DataValidationRunRecord,
    items: Array<DataValidationDiffItemRecord | ComputedDiffItem>
  ): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = "Testpilot Data Validation";
    wb.created = new Date();

    const summarySheet = wb.addWorksheet("Summary");
    summarySheet.columns = [
      { header: "Field", key: "field", width: 28 },
      { header: "Value", key: "value", width: 42 }
    ];
    summarySheet.getRow(1).font = { bold: true };

    const summaryRows: Array<[string, string | number]> = [
      ["Validation Suite", sanitizeSpreadsheetFormula(suiteName)],
      ["Run ID", run.id],
      ["Status", run.status.toUpperCase()],
      ["UI Source", run.uiSourceType.toUpperCase()],
      ["Reference Source", run.refSourceType.toUpperCase()],
      ["Tolerance", `${run.configSnapshot.tolerance.type} (${run.configSnapshot.tolerance.value})`],
      ["Match Rate (%)", `${run.summary.matchRate}%`],
      ["Total Evaluated Items", run.summary.totalItems],
      ["Matched", run.summary.matchedCount],
      ["Mismatch", run.summary.mismatchCount],
      ["Missing in UI", run.summary.missingInUiCount],
      ["Extra in UI", run.summary.extraInUiCount],
      ["Executed At", run.createdAt]
    ];
    for (const [field, value] of summaryRows) {
      summarySheet.addRow({ field, value });
    }

    const detailSheet = wb.addWorksheet("Diff Details");
    const mappings = run.configSnapshot.columnMappings;
    const cols: Array<{ header: string; width: number }> = [
      { header: "Row Key", width: 26 },
      { header: "Status", width: 16 },
      { header: "Triage", width: 14 }
    ];
    for (const m of mappings) {
      cols.push(
        { header: sanitizeSpreadsheetFormula(`UI: ${m.uiColumn}`), width: 22 },
        { header: sanitizeSpreadsheetFormula(`Ref: ${m.refColumn}`), width: 22 },
        { header: sanitizeSpreadsheetFormula(`Diff (${m.uiColumn})`), width: 18 },
        { header: sanitizeSpreadsheetFormula(`Check (${m.uiColumn})`), width: 14 }
      );
    }
    detailSheet.columns = cols;
    detailSheet.getRow(1).font = { bold: true };

    for (const item of items) {
      const triage = "triageStatus" in item ? item.triageStatus : "open";
      const values: string[] = [
        sanitizeSpreadsheetFormula(item.rowKey),
        item.status,
        triage
      ];
      const diffByUiCol = new Map(item.fieldDiffs.map((fd) => [fd.uiColumn, fd]));
      for (const m of mappings) {
        const fd = diffByUiCol.get(m.uiColumn);
        const uiVal = sanitizeSpreadsheetFormula(fd ? fd.uiRaw : (item.uiValues[m.uiColumn] ?? ""));
        const refVal = sanitizeSpreadsheetFormula(fd ? fd.refRaw : (item.refValues[m.refColumn] ?? ""));
        const diffStr =
          fd && fd.diff !== null
            ? fd.diffPercent !== null
              ? `${fd.diff} (${fd.diffPercent}%)`
              : String(fd.diff)
            : "";
        const checkStr = fd ? (fd.isMatch ? "MATCH" : "MISMATCH") : "";
        values.push(uiVal, refVal, sanitizeSpreadsheetFormula(diffStr), checkStr);
      }
      detailSheet.addRow(values);
    }

    const arrayBuf = await wb.xlsx.writeBuffer();
    return Buffer.from(arrayBuf);
  }
}
