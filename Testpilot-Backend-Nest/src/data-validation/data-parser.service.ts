import { BadRequestException, Injectable } from "@nestjs/common";
import ExcelJS from "exceljs";
import { Readable } from "node:stream";
import {
  CHUNK_YIELD_ROWS,
  DataValidationMode,
  ExtractedDataset,
  MAX_CELL_LENGTH,
  MAX_SPREADSHEET_BYTES,
  MAX_TABLE_COLS,
  MAX_TABLE_ROWS,
  MAX_UNCOMPRESSED_XLSX_BYTES,
  MAX_XLSX_ZIP_ENTRIES
} from "./data-validation.types";

const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function sanitizeHeaderName(raw: unknown, index: number, seen: Set<string>): string {
  let clean = String(raw ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .trim()
    .slice(0, 120);
  if (!clean || FORBIDDEN_OBJECT_KEYS.has(clean.toLowerCase())) {
    clean = `Column_${index + 1}`;
  }
  let candidate = clean;
  let suffix = 2;
  while (seen.has(candidate)) {
    candidate = `${clean}_${suffix}`;
    suffix += 1;
  }
  seen.add(candidate);
  return candidate;
}

export function sanitizeCellText(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? "" : raw.toISOString().slice(0, 10);
  }
  if (typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if ("result" in obj && obj.result !== undefined && obj.result !== null) {
      return sanitizeCellText(obj.result);
    }
    if ("text" in obj && typeof obj.text === "string") {
      return obj.text.slice(0, MAX_CELL_LENGTH);
    }
    if ("richText" in obj && Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text?: unknown }).text ?? "") : ""))
        .join("")
        .slice(0, MAX_CELL_LENGTH);
    }
    return "";
  }
  return String(raw).replace(/\u0000/g, "").slice(0, MAX_CELL_LENGTH);
}

/**
 * Inspects ZIP Central Directory / Local File headers in O(entries) before handing an .xlsx
 * archive to ExcelJS, blocking zip-bombs and excessive XML decompression in memory.
 */
export function assertSafeXlsxArchive(buffer: Buffer): void {
  if (buffer.length < 4) {
    throw new BadRequestException({ error: "Uploaded spreadsheet file is empty or truncated." });
  }
  // Reject legacy OLE2 Compound Document (.xls) explicitly
  if (
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0
  ) {
    throw new BadRequestException({
      error: "Legacy .xls format is not supported for security reasons. Please save and upload as .xlsx or .csv."
    });
  }
  // Standard ZIP magic bytes: PK\x03\x04
  if (
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    buffer[2] !== 0x03 ||
    buffer[3] !== 0x04
  ) {
    throw new BadRequestException({
      error: "Invalid .xlsx file signature. Only genuine .xlsx or .csv files are accepted."
    });
  }

  // Locate End of Central Directory (EOCD: 0x06054b50) in the last 65 KB
  const minSearchOffset = Math.max(0, buffer.length - 65_557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minSearchOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new BadRequestException({ error: "Corrupted .xlsx archive (missing directory header)." });
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buffer.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > MAX_XLSX_ZIP_ENTRIES) {
    throw new BadRequestException({
      error: `Spreadsheet archive contains too many internal entries (${totalEntries} > ${MAX_XLSX_ZIP_ENTRIES}).`
    });
  }
  if (centralDirOffset + centralDirSize > buffer.length) {
    throw new BadRequestException({ error: "Corrupted .xlsx central directory bounds." });
  }

  let totalUncompressed = 0;
  let ptr = centralDirOffset;
  for (let idx = 0; idx < totalEntries && ptr + 46 <= centralDirOffset + centralDirSize; idx++) {
    const sig = buffer.readUInt32LE(ptr);
    if (sig !== 0x02014b50) break;
    const uncompressedSize = buffer.readUInt32LE(ptr + 24);
    const fileNameLen = buffer.readUInt16LE(ptr + 28);
    const extraLen = buffer.readUInt16LE(ptr + 30);
    const commentLen = buffer.readUInt16LE(ptr + 32);
    if (uncompressedSize === 0xffffffff) {
      throw new BadRequestException({ error: "ZIP64 spreadsheets exceed maximum allowed size." });
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_XLSX_BYTES) {
      throw new BadRequestException({
        error: `Uncompressed spreadsheet content exceeds the ${Math.round(MAX_UNCOMPRESSED_XLSX_BYTES / (1024 * 1024))} MB safety limit.`
      });
    }
    ptr += 46 + fileNameLen + extraLen + commentLen;
  }
}

export function assertSafeCsvBuffer(buffer: Buffer): string {
  if (buffer.length === 0) {
    throw new BadRequestException({ error: "Uploaded CSV file is empty." });
  }
  if (buffer.length > MAX_SPREADSHEET_BYTES) {
    throw new BadRequestException({ error: "CSV file exceeds the 10 MB limit." });
  }
  // Reject binary files masquerading as .csv (ZIP/PNG/PDF/OLE/null bytes)
  const checkLen = Math.min(buffer.length, 4096);
  for (let i = 0; i < checkLen; i++) {
    if (buffer[i] === 0x00) {
      throw new BadRequestException({ error: "Invalid CSV file: binary content detected." });
    }
  }
  let text = buffer.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1); // Strip UTF-8 BOM
  }
  return text;
}

function detectCsvDelimiter(sampleLine: string): string {
  const candidates = [",", ";", "\t", "|"];
  let best = ",";
  let bestCount = 0;
  for (const delim of candidates) {
    let inQuotes = false;
    let count = 0;
    for (let i = 0; i < sampleLine.length; i++) {
      const ch = sampleLine[i];
      if (ch === '"') {
        if (inQuotes && sampleLine[i + 1] === '"') i++;
        else inQuotes = !inQuotes;
      } else if (ch === delim && !inQuotes) {
        count++;
      }
    }
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return best;
}

@Injectable()
export class DataParserService {
  async parseFile(params: {
    buffer: Buffer;
    fileName: string;
    mimeType?: string;
    dataMode: DataValidationMode;
    sheetName?: string;
  }): Promise<ExtractedDataset> {
    const { buffer, fileName, dataMode, sheetName } = params;
    if (!buffer || buffer.length === 0) {
      throw new BadRequestException({ error: "Uploaded file is empty." });
    }
    if (buffer.length > MAX_SPREADSHEET_BYTES) {
      throw new BadRequestException({ error: "Spreadsheet file exceeds the maximum 10 MB limit." });
    }

    const lowerName = (fileName || "").toLowerCase();
    const looksLikeZip = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
    const looksLikeLegacyXls = buffer.length >= 4 && buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;

    if (lowerName.endsWith(".xls") || looksLikeLegacyXls) {
      assertSafeXlsxArchive(buffer); // throws clear legacy .xls message
    }

    if (lowerName.endsWith(".xlsx") || looksLikeZip) {
      return this.parseXlsx(buffer, dataMode, sheetName);
    }

    if (lowerName.endsWith(".csv") || lowerName.endsWith(".tsv") || lowerName.endsWith(".txt")) {
      return this.parseCsv(buffer, dataMode);
    }

    throw new BadRequestException({
      error: "Unsupported file type. Please upload an .xlsx or .csv file, or use Screenshot extraction."
    });
  }

  async parseCsv(buffer: Buffer, dataMode: DataValidationMode): Promise<ExtractedDataset> {
    const text = assertSafeCsvBuffer(buffer);
    const firstNewline = text.indexOf("\n");
    const firstLine = (firstNewline === -1 ? text : text.slice(0, firstNewline)).replace(/\r$/, "");
    const delimiter = detectCsvDelimiter(firstLine);

    const rawRows: string[][] = [];
    let currentRow: string[] = [];
    let currentField = "";
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            currentField += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          currentField += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        currentRow.push(currentField.slice(0, MAX_CELL_LENGTH));
        currentField = "";
        if (currentRow.length > MAX_TABLE_COLS) {
          throw new BadRequestException({
            error: `CSV exceeds maximum allowed columns (${MAX_TABLE_COLS}).`
          });
        }
      } else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        currentRow.push(currentField.slice(0, MAX_CELL_LENGTH));
        currentField = "";
        if (currentRow.some((cell) => cell.trim() !== "")) {
          rawRows.push(currentRow);
          if (rawRows.length > MAX_TABLE_ROWS + 1) {
            throw new BadRequestException({
              error: `CSV exceeds maximum allowed rows (${MAX_TABLE_ROWS.toLocaleString()}).`
            });
          }
          if (rawRows.length % CHUNK_YIELD_ROWS === 0) {
            await new Promise<void>((resolve) => setImmediate(resolve));
          }
        }
        currentRow = [];
      } else {
        currentField += ch;
      }
    }
    if (currentField.length > 0 || currentRow.length > 0) {
      currentRow.push(currentField.slice(0, MAX_CELL_LENGTH));
      if (currentRow.some((cell) => cell.trim() !== "")) {
        rawRows.push(currentRow);
        if (rawRows.length > MAX_TABLE_ROWS + 1) {
          throw new BadRequestException({
            error: `CSV exceeds maximum allowed rows (${MAX_TABLE_ROWS.toLocaleString()}).`
          });
        }
      }
    }

    if (rawRows.length === 0) {
      throw new BadRequestException({ error: "CSV file contains no readable rows." });
    }

    return this.normalizeMatrixToDataset(rawRows, "csv", dataMode);
  }

  async parseXlsx(buffer: Buffer, dataMode: DataValidationMode, requestedSheet?: string): Promise<ExtractedDataset> {
    assertSafeXlsxArchive(buffer);

    const workbook = new ExcelJS.Workbook();
    // Stream through Readable to avoid extra intermediate copy where supported
    await workbook.xlsx.read(Readable.from(buffer));

    const worksheets = workbook.worksheets.filter((ws) => ws.rowCount > 0);
    if (worksheets.length === 0) {
      throw new BadRequestException({ error: "Workbook contains no non-empty sheets." });
    }

    const availableSheets = worksheets.map((ws) => ws.name);
    const targetSheet =
      (requestedSheet ? worksheets.find((ws) => ws.name === requestedSheet) : undefined) ?? worksheets[0];

    if (targetSheet.actualRowCount > MAX_TABLE_ROWS + 1) {
      throw new BadRequestException({
        error: `Sheet "${targetSheet.name}" exceeds maximum allowed rows (${MAX_TABLE_ROWS.toLocaleString()}).`
      });
    }
    if (targetSheet.actualColumnCount > MAX_TABLE_COLS) {
      throw new BadRequestException({
        error: `Sheet "${targetSheet.name}" exceeds maximum allowed columns (${MAX_TABLE_COLS}).`
      });
    }

    const rawRows: string[][] = [];
    const colLimit = Math.min(Math.max(targetSheet.columnCount, 1), MAX_TABLE_COLS);

    for (let r = 1; r <= targetSheet.rowCount; r++) {
      const row = targetSheet.getRow(r);
      if (!row.hasValues) continue;
      const cells: string[] = [];
      let nonEmpty = false;
      for (let c = 1; c <= colLimit; c++) {
        const text = sanitizeCellText(row.getCell(c).value);
        if (text.trim() !== "") nonEmpty = true;
        cells.push(text);
      }
      if (nonEmpty) {
        rawRows.push(cells);
        if (rawRows.length > MAX_TABLE_ROWS + 1) {
          throw new BadRequestException({
            error: `Sheet "${targetSheet.name}" exceeds maximum allowed rows (${MAX_TABLE_ROWS.toLocaleString()}).`
          });
        }
        if (rawRows.length % CHUNK_YIELD_ROWS === 0) {
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      }
    }

    if (rawRows.length === 0) {
      throw new BadRequestException({ error: `Sheet "${targetSheet.name}" contains no readable data.` });
    }

    const dataset = this.normalizeMatrixToDataset(rawRows, "excel", dataMode);
    dataset.availableSheets = availableSheets;
    dataset.selectedSheet = targetSheet.name;
    return dataset;
  }

  private normalizeMatrixToDataset(
    matrix: string[][],
    sourceType: "csv" | "excel",
    dataMode: DataValidationMode
  ): ExtractedDataset {
    if (dataMode === "kpi") {
      // Support either 2-column (Metric, Value) rows or 1-header + 1-value row
      if (matrix.length === 2 && matrix[0].length > 2) {
        const rows: Array<Record<string, string>> = [];
        for (let c = 0; c < matrix[0].length; c++) {
          const metric = matrix[0][c]?.trim();
          if (!metric) continue;
          const record = Object.create(null) as Record<string, string>;
          record.metric = metric;
          record.value = (matrix[1][c] ?? "").trim();
          rows.push(record);
        }
        return {
          dataMode: "kpi",
          sourceType,
          headers: ["metric", "value"],
          rows,
          totalRows: rows.length
        };
      }

      // Check if row 0 is a header like ["Metric", "Value"] or ["KPI", "Nilai"]
      const firstCell = (matrix[0][0] ?? "").trim().toLowerCase();
      const startIdx =
        matrix.length > 1 && ["metric", "kpi", "label", "name", "nama", "indikator", "field", "key"].includes(firstCell)
          ? 1
          : 0;
      const rows: Array<Record<string, string>> = [];
      for (let r = startIdx; r < matrix.length; r++) {
        const metric = (matrix[r][0] ?? "").trim();
        if (!metric) continue;
        const record = Object.create(null) as Record<string, string>;
        record.metric = metric;
        record.value = (matrix[r][1] ?? "").trim();
        rows.push(record);
      }
      return {
        dataMode: "kpi",
        sourceType,
        headers: ["metric", "value"],
        rows,
        totalRows: rows.length
      };
    }

    // Table mode: Trim trailing completely-empty columns
    let maxColUsed = 0;
    for (const row of matrix) {
      for (let c = row.length - 1; c >= 0; c--) {
        if ((row[c] ?? "").trim() !== "") {
          if (c + 1 > maxColUsed) maxColUsed = c + 1;
          break;
        }
      }
    }
    maxColUsed = Math.min(Math.max(maxColUsed, 1), MAX_TABLE_COLS);

    const seenHeaders = new Set<string>();
    const headers: string[] = [];
    const headerRow = matrix[0] ?? [];
    for (let c = 0; c < maxColUsed; c++) {
      headers.push(sanitizeHeaderName(headerRow[c], c, seenHeaders));
    }

    const rows: Array<Record<string, string>> = [];
    for (let r = 1; r < matrix.length; r++) {
      const src = matrix[r];
      const record = Object.create(null) as Record<string, string>;
      for (let c = 0; c < headers.length; c++) {
        record[headers[c]] = src[c] ?? "";
      }
      rows.push(record);
    }

    return {
      dataMode: "table",
      sourceType,
      headers,
      rows,
      totalRows: rows.length
    };
  }
}
