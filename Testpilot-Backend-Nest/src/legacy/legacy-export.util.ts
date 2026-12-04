import type { Response } from "express";
import ExcelJS from "exceljs";
import { ExportLocale, resolveExportLocale, UTF8_BOM } from "../common/export-i18n";
import { AuthenticatedRequest } from "../common/request.types";
import { cellValue, rowsToCsv } from "../common/spreadsheet-safe";

export function exportLocale(req: AuthenticatedRequest, query: Record<string, any> = {}): ExportLocale {
  return resolveExportLocale(req.headers["accept-language"], query.lang);
}

/**
 * A non-English CSV is prefixed with a UTF-8 BOM: without it Excel on Windows decodes the file in
 * the ANSI codepage and every Cyrillic header and value reads as mojibake, and SheetJS (which the
 * import modal parses uploads with) does the same. English files stay byte-for-byte what they
 * were, BOM-less, for any parser that already reads them by their first header.
 */
export function sendCsv(res: Response, locale: ExportLocale, fileName: string, headers: string[], rows: Record<string, unknown>[]) {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  res.send((locale === "en" ? "" : UTF8_BOM) + rowsToCsv(headers, rows));
}

export async function sendWorkbook(
  res: Response,
  fileName: string,
  sheetName: string,
  rows: Record<string, unknown>[],
  headers?: string[]
) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(sheetName);
  const columns = headers ?? Object.keys(rows[0] ?? {});
  worksheet.addRow(columns);
  for (const row of rows) {
    worksheet.addRow(columns.map((column) => cellValue(row[column])));
  }
  const buffer = await workbook.xlsx.writeBuffer();
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  res.send(Buffer.from(buffer));
}
