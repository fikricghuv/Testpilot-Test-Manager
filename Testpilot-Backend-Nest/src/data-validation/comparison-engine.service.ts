import { BadRequestException, Injectable } from "@nestjs/common";
import {
  CHUNK_YIELD_ROWS,
  ColumnMappingRule,
  ComputedDiffItem,
  DataValidationConfig,
  DataValidationMode,
  DataValidationRunSummary,
  FieldDiffDetail,
  NormalizationConfig,
  ToleranceRule
} from "./data-validation.types";

const MONTH_MAP: Record<string, string> = {
  jan: "01", january: "01", januari: "01",
  feb: "02", february: "02", februari: "02", peb: "02",
  mar: "03", march: "03", maret: "03",
  apr: "04", april: "04",
  may: "05", mei: "05",
  jun: "06", june: "06", juni: "06",
  jul: "07", july: "07", juli: "07",
  aug: "08", august: "08", agustus: "08", agt: "08", agu: "08",
  sep: "09", sept: "09", september: "09",
  oct: "10", october: "10", oktober: "10", okt: "10",
  nov: "11", november: "11", nop: "11", nopember: "11",
  dec: "12", december: "12", desember: "12", des: "12"
};

/**
 * Parses currency, Indonesian/US locale numbers, accounting negatives `(1,500)`, and percentages
 * into a clean finite number when appropriate. Returns null if the string is not numeric.
 */
export function tryParseNormalizedNumber(
  raw: string,
  norm: NormalizationConfig
): { value: number; isPercent: boolean } | null {
  if (!norm.parseNumbers) return null;
  let s = raw.trim();
  if (!s) return null;

  // Accounting negative: (Rp 1.500.000) -> -Rp 1.500.000
  let isNegative = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    isNegative = true;
    s = s.slice(1, -1).trim();
  }

  let isPercent = false;
  if (norm.normalizePercentages && s.endsWith("%")) {
    isPercent = true;
    s = s.slice(0, -1).trim();
  }

  if (norm.stripCurrencySymbols) {
    s = s.replace(/^(?:rp\.?|idr|usd|sgd|eur|gbp|jpy|myr|rm|\$|€|£|¥)\s*/i, "");
    s = s.replace(/\s*(?:rp\.?|idr|usd|sgd|eur|gbp|jpy|myr)$/i, "");
  }

  if (s.startsWith("-")) {
    isNegative = !isNegative;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) {
    s = s.slice(1).trim();
  }

  if (!s || !/^\d[\d.,\s]*$/.test(s)) return null;
  s = s.replace(/\s+/g, "");

  // Protect leading-zero identifiers like "00123" from turning into 123 unless "0" or "0.xx" / "0,xx"
  if (/^0\d+$/.test(s)) return null;

  const dotCount = (s.match(/\./g) || []).length;
  const commaCount = (s.match(/,/g) || []).length;

  let canonical = s;
  if (dotCount > 0 && commaCount > 0) {
    const lastDot = s.lastIndexOf(".");
    const lastComma = s.lastIndexOf(",");
    if (lastComma > lastDot) {
      // Indonesian / European: 1.500.000,50
      canonical = s.replace(/\./g, "").replace(",", ".");
    } else {
      // US / International: 1,500,000.50
      canonical = s.replace(/,/g, "");
    }
  } else if (dotCount > 1) {
    // Multiple dots -> thousand separators: 1.500.000
    canonical = s.replace(/\./g, "");
  } else if (commaCount > 1) {
    // Multiple commas -> thousand separators: 1,500,000
    canonical = s.replace(/,/g, "");
  } else if (dotCount === 1 && commaCount === 0) {
    // Single dot: check if 1.500 (exact 3 digits after non-zero integer in ID locale) vs decimal!
    // Wait: in Indonesian UI "Rp 1.500" or "25.000" has 3 digits after dot. However "12.500" in CSV might be float if scientific,
    // wait: if raw had "Rp" / "IDR", "Rp 25.000" is definitely 25000! Without currency, "1.500" in UI vs "1500" in DB:
    // Let's check if raw had Rp/IDR: if so, 3 digits after dot is thousands! Otherwise standard float unless >3 digits!
    const hadIdrCurrency = /(?:rp\.?|idr)/i.test(raw);
    const parts = s.split(".");
    if (hadIdrCurrency && parts[0] !== "0" && parts[1].length === 3) {
      canonical = parts[0] + parts[1];
    } else {
      canonical = s;
    }
  } else if (commaCount === 1 && dotCount === 0) {
    const parts = s.split(",");
    // Single comma: if 3 digits after non-zero integer (e.g. "25,000" without IDR), treat as thousands; otherwise decimal (e.g. "12,5" or "0,125")
    const hadIdrCurrency = /(?:rp\.?|idr)/i.test(raw);
    if (!hadIdrCurrency && parts[0] !== "0" && parts[1].length === 3) {
      canonical = parts[0] + parts[1];
    } else {
      canonical = `${parts[0]}.${parts[1]}`;
    }
  }

  const parsed = Number(canonical);
  if (!Number.isFinite(parsed)) return null;
  const signed = isNegative ? -parsed : parsed;
  return { value: signed === 0 ? 0 : signed, isPercent };
}

export function tryParseNormalizedDate(raw: string, norm: NormalizationConfig): string | null {
  if (!norm.normalizeDates) return null;
  const s = raw.trim();
  if (s.length < 8 || s.length > 40) return null;

  // ISO YYYY-MM-DD (optionally with T00:00:00...)
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (iso) {
    const [, y, m, d] = iso;
    const mm = Number(m);
    const dd = Number(d);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${y}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(s);
  if (dmy) {
    const [, d, m, y] = dmy;
    const dd = Number(d);
    const mm = Number(m);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${y}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    }
  }

  // DD MMM YYYY (e.g. "06 Des 2026", "6 December 2026")
  const named = /^(\d{1,2})\s+([a-zA-Z]+)[.,]?\s+(\d{4})$/.exec(s);
  if (named) {
    const [, d, monRaw, y] = named;
    const mm = MONTH_MAP[monRaw.toLowerCase()];
    const dd = Number(d);
    if (mm && dd >= 1 && dd <= 31) {
      return `${y}-${mm}-${String(dd).padStart(2, "0")}`;
    }
  }

  return null;
}

export function normalizeTextKey(raw: string, norm: NormalizationConfig): string {
  let s = String(raw ?? "");
  if (norm.trimWhitespace) s = s.trim().replace(/\s+/g, " ");
  const dateNorm = tryParseNormalizedDate(s, norm);
  if (dateNorm) return dateNorm;
  if (norm.caseInsensitiveText) s = s.toLowerCase();
  return s;
}

export function compareCellValues(
  uiRawInput: string,
  refRawInput: string,
  uiCol: string,
  refCol: string,
  norm: NormalizationConfig,
  tolerance: ToleranceRule
): FieldDiffDetail {
  const uiRaw = String(uiRawInput ?? "");
  const refRaw = String(refRawInput ?? "");

  const uiTrimmed = norm.trimWhitespace ? uiRaw.trim() : uiRaw;
  const refTrimmed = norm.trimWhitespace ? refRaw.trim() : refRaw;

  // Treat "-", "N/A", "null", "" consistently when both represent empty? Keep explicit empty check first:
  if (uiTrimmed === "" && refTrimmed === "") {
    return {
      uiColumn: uiCol,
      refColumn: refCol,
      uiRaw,
      refRaw,
      uiNormalized: "",
      refNormalized: "",
      diff: null,
      diffPercent: null,
      isMatch: true
    };
  }

  // 1. Date comparison first (so "2026-12-06" doesn't try numeric parsing)
  const uiDate = tryParseNormalizedDate(uiTrimmed, norm);
  const refDate = tryParseNormalizedDate(refTrimmed, norm);
  if (uiDate && refDate) {
    return {
      uiColumn: uiCol,
      refColumn: refCol,
      uiRaw,
      refRaw,
      uiNormalized: uiDate,
      refNormalized: refDate,
      diff: null,
      diffPercent: null,
      isMatch: uiDate === refDate
    };
  }

  // 2. Numeric / Currency / Percentage comparison
  const uiNum = tryParseNormalizedNumber(uiTrimmed, norm);
  const refNum = tryParseNormalizedNumber(refTrimmed, norm);
  if (uiNum !== null && refNum !== null) {
    let a = uiNum.value;
    let b = refNum.value;

    // Smart percentage alignment: e.g. UI shows "12.5%" (isPercent=true, value=12.5) while DB CSV has "0.125" (isPercent=false, |b| <= 1)
    if (norm.normalizePercentages && uiNum.isPercent !== refNum.isPercent) {
      if (uiNum.isPercent && !refNum.isPercent && Math.abs(b) <= 1 && Math.abs(a) > 1) {
        b = Number((b * 100).toPrecision(12));
      } else if (!uiNum.isPercent && refNum.isPercent && Math.abs(a) <= 1 && Math.abs(b) > 1) {
        a = Number((a * 100).toPrecision(12));
      }
    }

    // Also handle thousand-dot heuristic when one side is plain integer (e.g. UI "25.000" -> parsed 25 vs Ref "25000")
    if (
      a !== b &&
      /^\d{1,3}\.\d{3}$/.test(uiTrimmed) &&
      Math.abs(a * 1000 - b) < 1e-6
    ) {
      a = a * 1000;
    } else if (
      a !== b &&
      /^\d{1,3}\.\d{3}$/.test(refTrimmed) &&
      Math.abs(a - b * 1000) < 1e-6
    ) {
      b = b * 1000;
    }

    const diff = Number((a - b).toPrecision(12));
    const absDiff = Math.abs(diff);
    const denom = Math.abs(b);
    const diffPercent = denom > 1e-12 ? Number(((diff / denom) * 100).toFixed(4)) : a === 0 ? 0 : null;

    let isMatch = false;
    if (tolerance.type === "exact") {
      isMatch = absDiff <= 1e-9;
    } else if (tolerance.type === "absolute") {
      isMatch = absDiff <= Math.max(0, tolerance.value) + 1e-9;
    } else if (tolerance.type === "percent") {
      if (denom <= 1e-12) {
        isMatch = absDiff <= 1e-9;
      } else {
        isMatch = (absDiff / denom) * 100 <= Math.max(0, tolerance.value) + 1e-9;
      }
    }

    return {
      uiColumn: uiCol,
      refColumn: refCol,
      uiRaw,
      refRaw,
      uiNormalized: a,
      refNormalized: b,
      diff,
      diffPercent,
      isMatch
    };
  }

  // 3. Text comparison
  const uiText = normalizeTextKey(uiTrimmed, norm);
  const refText = normalizeTextKey(refTrimmed, norm);
  return {
    uiColumn: uiCol,
    refColumn: refCol,
    uiRaw,
    refRaw,
    uiNormalized: uiText,
    refNormalized: refText,
    diff: null,
    diffPercent: null,
    isMatch: uiText === refText
  };
}

class ConcurrencyLimiter {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

@Injectable()
export class ComparisonEngineService {
  // Cap concurrent heavy dataset comparisons per Node process to protect heap & event loop
  private readonly semaphore = new ConcurrencyLimiter(4);

  async compare(params: {
    dataMode: DataValidationMode;
    uiRows: Array<Record<string, string>>;
    refRows: Array<Record<string, string>>;
    config: DataValidationConfig;
  }): Promise<{
    items: ComputedDiffItem[];
    summary: Omit<DataValidationRunSummary, "isTruncatedMatchedInDb">;
  }> {
    return this.semaphore.run(() => this.executeCompare(params));
  }

  private async executeCompare(params: {
    dataMode: DataValidationMode;
    uiRows: Array<Record<string, string>>;
    refRows: Array<Record<string, string>>;
    config: DataValidationConfig;
  }): Promise<{
    items: ComputedDiffItem[];
    summary: Omit<DataValidationRunSummary, "isTruncatedMatchedInDb">;
  }> {
    const { dataMode, uiRows, refRows, config } = params;
    const norm = config.normalization;
    const tolerance = config.tolerance;

    let mappings: ColumnMappingRule[] = config.columnMappings.filter(
      (m) => m.uiColumn.trim() !== "" && m.refColumn.trim() !== ""
    );

    if (dataMode === "kpi") {
      mappings = [
        { uiColumn: "metric", refColumn: "metric" },
        { uiColumn: "value", refColumn: "value" }
      ];
    }

    if (mappings.length === 0) {
      throw new BadRequestException({
        error: "At least one column mapping between UI Data and Reference Data is required."
      });
    }

    const uiToRefCol = new Map<string, string>();
    for (const m of mappings) {
      uiToRefCol.set(m.uiColumn, m.refColumn);
    }

    const keyUiCols =
      dataMode === "kpi"
        ? ["metric"]
        : config.keyColumns.filter((k) => uiToRefCol.has(k));

    if (keyUiCols.length === 0) {
      throw new BadRequestException({
        error: "Please select at least one mapped Key Column to match rows."
      });
    }

    // Build O(N) hash maps using Map (completely immune to __proto__/constructor prototype pollution)
    // Support duplicate keys gracefully by appending occurrence index `#2`, `#3` so no rows are silently dropped!
    const buildIndexedRows = async (
      rows: Array<Record<string, string>>,
      isUi: boolean
    ): Promise<Map<string, { displayKey: string; row: Record<string, string> }>> => {
      const indexed = new Map<string, { displayKey: string; row: Record<string, string> }>();
      const occurrenceCounter = new Map<string, number>();

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const rawParts: string[] = [];
        const normParts: string[] = [];

        for (const uiKeyCol of keyUiCols) {
          const colName = isUi ? uiKeyCol : (uiToRefCol.get(uiKeyCol) ?? uiKeyCol);
          const cellVal = Object.prototype.hasOwnProperty.call(row, colName) ? String(row[colName] ?? "") : "";
          rawParts.push(cellVal.trim());
          normParts.push(normalizeTextKey(cellVal, norm));
        }

        const baseNormKey = normParts.join(" | ");
        const baseDisplayKey = rawParts.join(" | ") || `(Row ${i + 1})`;
        const seenCount = (occurrenceCounter.get(baseNormKey) ?? 0) + 1;
        occurrenceCounter.set(baseNormKey, seenCount);

        const finalNormKey = seenCount === 1 ? baseNormKey : `${baseNormKey}__dup#${seenCount}`;
        const finalDisplayKey = seenCount === 1 ? baseDisplayKey : `${baseDisplayKey} (#${seenCount})`;

        indexed.set(finalNormKey, { displayKey: finalDisplayKey, row });

        if ((i + 1) % CHUNK_YIELD_ROWS === 0) {
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      }
      return indexed;
    };

    const uiMap = await buildIndexedRows(uiRows, true);
    const refMap = await buildIndexedRows(refRows, false);

    const rawItems: Omit<ComputedDiffItem, "seqNo">[] = [];
    let matchedCount = 0;
    let mismatchCount = 0;
    let missingInUiCount = 0;
    let extraInUiCount = 0;

    // 1. Iterate Reference rows first (Expected source of truth)
    let processed = 0;
    for (const [normKey, refEntry] of refMap.entries()) {
      const uiEntry = uiMap.get(normKey);
      const refProjected = this.projectRow(refEntry.row, mappings, false);

      if (!uiEntry) {
        missingInUiCount++;
        const fieldDiffs: FieldDiffDetail[] = mappings.map((m) => ({
          uiColumn: m.uiColumn,
          refColumn: m.refColumn,
          uiRaw: "",
          refRaw: refProjected[m.refColumn] ?? "",
          uiNormalized: null,
          refNormalized: refProjected[m.refColumn] ?? "",
          diff: null,
          diffPercent: null,
          isMatch: false
        }));
        rawItems.push({
          rowKey: refEntry.displayKey,
          status: "missing_in_ui",
          uiValues: {},
          refValues: refProjected,
          fieldDiffs
        });
      } else {
        const uiProjected = this.projectRow(uiEntry.row, mappings, true);
        const fieldDiffs: FieldDiffDetail[] = [];
        let allFieldsMatch = true;

        for (const m of mappings) {
          const detail = compareCellValues(
            uiProjected[m.uiColumn] ?? "",
            refProjected[m.refColumn] ?? "",
            m.uiColumn,
            m.refColumn,
            norm,
            tolerance
          );
          if (!detail.isMatch) allFieldsMatch = false;
          fieldDiffs.push(detail);
        }

        if (allFieldsMatch) {
          matchedCount++;
          rawItems.push({
            rowKey: refEntry.displayKey,
            status: "matched",
            uiValues: uiProjected,
            refValues: refProjected,
            fieldDiffs
          });
        } else {
          mismatchCount++;
          rawItems.push({
            rowKey: refEntry.displayKey,
            status: "mismatch",
            uiValues: uiProjected,
            refValues: refProjected,
            fieldDiffs
          });
        }
      }

      processed++;
      if (processed % CHUNK_YIELD_ROWS === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }

    // 2. Find Extra rows in UI that do not exist in Reference
    for (const [normKey, uiEntry] of uiMap.entries()) {
      if (refMap.has(normKey)) continue;
      extraInUiCount++;
      const uiProjected = this.projectRow(uiEntry.row, mappings, true);
      const fieldDiffs: FieldDiffDetail[] = mappings.map((m) => ({
        uiColumn: m.uiColumn,
        refColumn: m.refColumn,
        uiRaw: uiProjected[m.uiColumn] ?? "",
        refRaw: "",
        uiNormalized: uiProjected[m.uiColumn] ?? "",
        refNormalized: null,
        diff: null,
        diffPercent: null,
        isMatch: false
      }));
      rawItems.push({
        rowKey: uiEntry.displayKey,
        status: "extra_in_ui",
        uiValues: uiProjected,
        refValues: {},
        fieldDiffs
      });

      processed++;
      if (processed % CHUNK_YIELD_ROWS === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }

    // Order actionable discrepancies first (mismatch -> missing_in_ui -> extra_in_ui -> matched)
    const statusPriority: Record<string, number> = {
      mismatch: 0,
      missing_in_ui: 1,
      extra_in_ui: 2,
      matched: 3
    };
    rawItems.sort((a, b) => (statusPriority[a.status] ?? 9) - (statusPriority[b.status] ?? 9));

    const items: ComputedDiffItem[] = rawItems.map((item, idx) => ({
      ...item,
      seqNo: idx + 1
    }));

    const totalItems = items.length;
    const matchRate = totalItems === 0 ? 100 : Number(((matchedCount / totalItems) * 100).toFixed(2));

    return {
      items,
      summary: {
        matchRate,
        totalItems,
        matchedCount,
        mismatchCount,
        missingInUiCount,
        extraInUiCount
      }
    };
  }

  private projectRow(
    row: Record<string, string>,
    mappings: ColumnMappingRule[],
    isUi: boolean
  ): Record<string, string> {
    const out = Object.create(null) as Record<string, string>;
    for (const m of mappings) {
      const col = isUi ? m.uiColumn : m.refColumn;
      out[col] = Object.prototype.hasOwnProperty.call(row, col) ? String(row[col] ?? "") : "";
    }
    return out;
  }
}
