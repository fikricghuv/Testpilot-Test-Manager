import { Injectable } from "@nestjs/common";
import { AutoMapSuggestionResponse, ColumnMappingRule, DataValidationMode } from "./data-validation.types";

const SYNONYM_GROUPS: string[][] = [
  ["id", "identifier", "kode", "code", "uid", "uuid", "nomor", "no"],
  ["date", "tanggal", "tgl", "createdat", "updatedat", "waktu", "timestamp", "periode", "period"],
  ["name", "nama", "title", "judul", "label"],
  ["revenue", "pendapatan", "omzet", "sales", "penjualan", "grosssales", "netsales", "income"],
  ["amount", "total", "jumlah", "nilai", "value", "sum", "nominal"],
  ["count", "qty", "quantity", "kuantitas", "banyak", "volume", "totalcount"],
  ["price", "harga", "tarif", "rate", "biaya", "cost", "fee"],
  ["profit", "laba", "untung", "margin", "netincome"],
  ["user", "users", "pengguna", "customer", "pelanggan", "member", "client"],
  ["merchant", "toko", "store", "seller", "penjual", "vendor", "mitra"],
  ["product", "produk", "item", "barang", "sku"],
  ["status", "state", "kondisi", "keterangan"],
  ["category", "kategori", "type", "tipe", "jenis", "segmen", "segment"],
  ["percentage", "percent", "persen", "pct", "ratio", "rasio", "conversion", "konversi"]
];

function canonicalTokens(input: string): string[] {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!cleaned) return [];
  return cleaned.split(/\s+/).map((tok) => {
    for (const group of SYNONYM_GROUPS) {
      if (group.includes(tok)) return group[0];
    }
    return tok;
  });
}

function compactNormalized(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function bigrams(str: string): Set<string> {
  const out = new Set<string>();
  if (str.length < 2) {
    if (str.length === 1) out.add(str);
    return out;
  }
  for (let i = 0; i < str.length - 1; i++) {
    out.add(str.slice(i, i + 2));
  }
  return out;
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const bgA = bigrams(a);
  const bgB = bigrams(b);
  if (bgA.size === 0 || bgB.size === 0) return 0;
  let intersection = 0;
  for (const g of bgA) {
    if (bgB.has(g)) intersection++;
  }
  return (2 * intersection) / (bgA.size + bgB.size);
}

export function computeColumnSimilarity(uiCol: string, refCol: string): number {
  const rawA = uiCol.trim().toLowerCase();
  const rawB = refCol.trim().toLowerCase();
  if (!rawA || !rawB) return 0;
  if (rawA === rawB) return 1;

  const compA = compactNormalized(rawA);
  const compB = compactNormalized(rawB);
  if (compA && compA === compB) return 0.98;

  const tokA = canonicalTokens(rawA);
  const tokB = canonicalTokens(rawB);
  if (tokA.length > 0 && tokB.length > 0) {
    const joinedA = tokA.join("_");
    const joinedB = tokB.join("_");
    if (joinedA === joinedB) return 0.95;

    const setB = new Set(tokB);
    let overlap = 0;
    for (const t of tokA) {
      if (setB.has(t)) overlap++;
    }
    const tokenScore = (2 * overlap) / (tokA.length + tokB.length);
    const charScore = diceSimilarity(compA, compB);
    return Number(Math.max(tokenScore * 0.9, charScore * 0.85, tokenScore * 0.6 + charScore * 0.4).toFixed(3));
  }

  return Number((diceSimilarity(compA, compB) * 0.85).toFixed(3));
}

@Injectable()
export class MappingService {
  suggestMappings(params: {
    dataMode: DataValidationMode;
    uiHeaders: string[];
    refHeaders: string[];
    uiSampleRows?: Array<Record<string, string>>;
  }): AutoMapSuggestionResponse {
    const { dataMode, uiHeaders, refHeaders, uiSampleRows = [] } = params;

    if (dataMode === "kpi") {
      return {
        columnMappings: [
          { uiColumn: "metric", refColumn: "metric", confidence: 1 },
          { uiColumn: "value", refColumn: "value", confidence: 1 }
        ],
        suggestedKeyColumns: ["metric"]
      };
    }

    const candidates: Array<{ uiColumn: string; refColumn: string; confidence: number }> = [];
    for (const uiCol of uiHeaders) {
      for (const refCol of refHeaders) {
        const confidence = computeColumnSimilarity(uiCol, refCol);
        if (confidence >= 0.35) {
          candidates.push({ uiColumn: uiCol, refColumn: refCol, confidence });
        }
      }
    }

    // Greedy 1-to-1 assignment sorted by highest confidence
    candidates.sort((a, b) => b.confidence - a.confidence);
    const usedUi = new Set<string>();
    const usedRef = new Set<string>();
    const assigned = new Map<string, ColumnMappingRule>();

    for (const cand of candidates) {
      if (usedUi.has(cand.uiColumn) || usedRef.has(cand.refColumn)) continue;
      usedUi.add(cand.uiColumn);
      usedRef.add(cand.refColumn);
      assigned.set(cand.uiColumn, {
        uiColumn: cand.uiColumn,
        refColumn: cand.refColumn,
        confidence: cand.confidence
      });
    }

    // Preserve UI column order for predictable UX
    const columnMappings: ColumnMappingRule[] = [];
    for (const uiCol of uiHeaders) {
      const match = assigned.get(uiCol);
      if (match) {
        columnMappings.push(match);
      }
    }

    const suggestedKeyColumns = this.suggestKeyColumns(
      columnMappings.map((m) => m.uiColumn),
      uiSampleRows
    );

    return { columnMappings, suggestedKeyColumns };
  }

  private suggestKeyColumns(mappedUiCols: string[], sampleRows: Array<Record<string, string>>): string[] {
    if (mappedUiCols.length === 0) return [];

    const keyNamePattern = /(^id$|_id$|id$|^kode|^code|^sku|^key|^no$|^nomor|^email|^username|merchant|order|trx|transaksi)/i;
    const dateOrNamePattern = /(^date|tanggal|^tgl|^name|^nama|periode|period|produk|product)/i;

    // Check uniqueness in sample rows if we have >= 2 rows
    const uniqueness = new Map<string, number>();
    if (sampleRows.length >= 2) {
      for (const col of mappedUiCols) {
        const values = new Set<string>();
        let nonEmpty = 0;
        for (const row of sampleRows) {
          const val = String(row[col] ?? "").trim().toLowerCase();
          if (val) {
            nonEmpty++;
            values.add(val);
          }
        }
        const ratio = nonEmpty === 0 ? 0 : values.size / sampleRows.length;
        uniqueness.set(col, ratio);
      }
    }

    // 1. Prefer unique ID-like column
    for (const col of mappedUiCols) {
      const uniq = uniqueness.get(col) ?? 1;
      if (keyNamePattern.test(col) && uniq >= 0.95) {
        return [col];
      }
    }

    // 2. Any 100% unique first/leading column that doesn't look like a pure metric/amount
    const metricPattern = /(total|amount|revenue|pendapatan|harga|price|sum|avg|rate|pct|persen|qty|count|jumlah|nilai|laba|profit)/i;
    for (const col of mappedUiCols) {
      const uniq = uniqueness.get(col) ?? 0;
      if (uniq === 1 && !metricPattern.test(col)) {
        return [col];
      }
    }

    // 3. Date or Name column
    for (const col of mappedUiCols) {
      if (dateOrNamePattern.test(col)) {
        return [col];
      }
    }

    // Fallback to the first mapped column
    return [mappedUiCols[0]];
  }
}
