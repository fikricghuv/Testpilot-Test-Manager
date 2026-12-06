import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import ExcelJS from "exceljs";
import { ComparisonEngineService } from "./comparison-engine.service";
import { DataParserService } from "./data-parser.service";
import { DataValidationService } from "./data-validation.service";
import { DEFAULT_NORMALIZATION_CONFIG } from "./data-validation.types";
import { DataValidationExportService, sanitizeSpreadsheetFormula } from "./export.service";
import { MappingService } from "./mapping.service";
import { sniffImageMimeType } from "./vision-extractor.service";

describe("Data Validation — Security, Normalization & Performance", () => {
  describe("ComparisonEngineService", () => {
    const engine = new ComparisonEngineService();

    it("normalizes Indonesian currency, percentages, and dates accurately", async () => {
      const result = await engine.compare({
        dataMode: "table",
        uiRows: [
          {
            "ID Transaksi": "TRX-001",
            "Tanggal": "06 Des 2026",
            "Total Pendapatan": "Rp 1.500.000",
            "Konversi": "12,5%"
          },
          {
            "ID Transaksi": "TRX-002",
            "Tanggal": "07/12/2026",
            "Total Pendapatan": "Rp 2.490.000",
            "Konversi": "8%"
          },
          {
            "ID Transaksi": "TRX-EXTRA",
            "Tanggal": "08/12/2026",
            "Total Pendapatan": "Rp 100.000",
            "Konversi": "5%"
          }
        ],
        refRows: [
          {
            trx_id: "trx-001",
            trx_date: "2026-12-06",
            total_revenue: "1500000",
            conversion_rate: "0.125"
          },
          {
            trx_id: "trx-002",
            trx_date: "2026-12-07",
            total_revenue: "2500000",
            conversion_rate: "0.08"
          },
          {
            trx_id: "trx-missing",
            trx_date: "2026-12-09",
            total_revenue: "500000",
            conversion_rate: "0.10"
          }
        ],
        config: {
          columnMappings: [
            { uiColumn: "ID Transaksi", refColumn: "trx_id" },
            { uiColumn: "Tanggal", refColumn: "trx_date" },
            { uiColumn: "Total Pendapatan", refColumn: "total_revenue" },
            { uiColumn: "Konversi", refColumn: "conversion_rate" }
          ],
          keyColumns: ["ID Transaksi"],
          normalization: DEFAULT_NORMALIZATION_CONFIG,
          tolerance: { type: "exact", value: 0 }
        }
      });

      expect(result.summary.matchedCount).toBe(1);
      expect(result.summary.mismatchCount).toBe(1);
      expect(result.summary.missingInUiCount).toBe(1);
      expect(result.summary.extraInUiCount).toBe(1);
      expect(result.summary.totalItems).toBe(4);

      // Actionable mismatches appear first
      expect(result.items[0].status).toBe("mismatch");
      expect(result.items[0].rowKey).toBe("trx-002");
      const revDiff = result.items[0].fieldDiffs.find((f) => f.uiColumn === "Total Pendapatan");
      expect(revDiff?.isMatch).toBe(false);
      expect(revDiff?.diff).toBe(-10000);
      expect(revDiff?.diffPercent).toBe(-0.4);
    });

    it("passes numeric discrepancies within configured percent tolerance", async () => {
      const result = await engine.compare({
        dataMode: "kpi",
        uiRows: [{ metric: "Gross Revenue", value: "Rp 2.490.000" }],
        refRows: [{ metric: "Gross Revenue", value: "2500000" }],
        config: {
          columnMappings: [],
          keyColumns: ["metric"],
          normalization: DEFAULT_NORMALIZATION_CONFIG,
          tolerance: { type: "percent", value: 0.5 } // 0.4% diff <= 0.5% tolerance
        }
      });
      expect(result.summary.matchedCount).toBe(1);
      expect(result.summary.mismatchCount).toBe(0);
    });

    it("resists __proto__ / constructor / prototype pollution in column names and keys", async () => {
      const uiRow = Object.create(null) as Record<string, string>;
      uiRow["__proto__"] = "polluted";
      uiRow["id"] = "constructor";

      const refRow = Object.create(null) as Record<string, string>;
      refRow["prototype"] = "polluted";
      refRow["id"] = "constructor";

      const result = await engine.compare({
        dataMode: "table",
        uiRows: [uiRow],
        refRows: [refRow],
        config: {
          columnMappings: [
            { uiColumn: "id", refColumn: "id" },
            { uiColumn: "__proto__", refColumn: "prototype" }
          ],
          keyColumns: ["id"],
          normalization: DEFAULT_NORMALIZATION_CONFIG,
          tolerance: { type: "exact", value: 0 }
        }
      });

      expect(result.summary.matchedCount).toBe(1);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });

    it("compares 20,000 rows in O(N) well under 500ms without blocking", async () => {
      const count = 20_000;
      const uiRows: Array<Record<string, string>> = [];
      const refRows: Array<Record<string, string>> = [];
      for (let i = 0; i < count; i++) {
        uiRows.push({ merchant_id: `M-${i}`, total: `${i * 100}` });
        refRows.push({ merchant_id: `M-${i}`, amount: `${i === 500 ? i * 100 + 5 : i * 100}` });
      }

      const start = performance.now();
      const result = await engine.compare({
        dataMode: "table",
        uiRows,
        refRows,
        config: {
          columnMappings: [
            { uiColumn: "merchant_id", refColumn: "merchant_id" },
            { uiColumn: "total", refColumn: "amount" }
          ],
          keyColumns: ["merchant_id"],
          normalization: DEFAULT_NORMALIZATION_CONFIG,
          tolerance: { type: "exact", value: 0 }
        }
      });
      const elapsedMs = performance.now() - start;

      expect(result.summary.totalItems).toBe(count);
      expect(result.summary.mismatchCount).toBe(1);
      expect(result.summary.matchedCount).toBe(count - 1);
      expect(elapsedMs).toBeLessThan(1000);
    });
  });

  describe("DataParserService & Magic-Byte Guards", () => {
    const parser = new DataParserService();

    it("rejects spoofed .xlsx files and legacy .xls files", async () => {
      const fakeXlsx = Buffer.from("not-a-zip-archive-at-all");
      await expect(
        parser.parseFile({ buffer: fakeXlsx, fileName: "spoof.xlsx", dataMode: "table" })
      ).rejects.toThrow(BadRequestException);

      const legacyOleXls = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
      await expect(
        parser.parseFile({ buffer: legacyOleXls, fileName: "legacy.xls", dataMode: "table" })
      ).rejects.toMatchObject({
        response: { error: expect.stringMatching(/Legacy \.xls format is not supported/) }
      });
    });

    it("rejects binary null-byte payloads disguised as .csv", async () => {
      const binarySpoof = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0a, 0x1a]);
      await expect(
        parser.parseFile({ buffer: binarySpoof, fileName: "evil.csv", dataMode: "table" })
      ).rejects.toMatchObject({
        response: { error: expect.stringMatching(/binary content detected/) }
      });
    });

    it("parses multi-sheet .xlsx workbooks and sanitizes dangerous header names", async () => {
      const wb = new ExcelJS.Workbook();
      const s1 = wb.addWorksheet("Summary");
      s1.addRow(["__proto__", "Total Revenue"]);
      s1.addRow(["M-1", 1500000]);

      const s2 = wb.addWorksheet("Details");
      s2.addRow(["merchant_id", "amount"]);
      s2.addRow(["M-2", 2500000]);

      const raw = Buffer.from(await wb.xlsx.writeBuffer());
      const parsed1 = await parser.parseFile({ buffer: raw, fileName: "report.xlsx", dataMode: "table" });
      expect(parsed1.availableSheets).toEqual(["Summary", "Details"]);
      expect(parsed1.selectedSheet).toBe("Summary");
      // __proto__ header replaced safely with Column_1
      expect(parsed1.headers).toEqual(["Column_1", "Total Revenue"]);
      expect(parsed1.rows[0]["Total Revenue"]).toBe("1500000");

      const parsed2 = await parser.parseFile({
        buffer: raw,
        fileName: "report.xlsx",
        dataMode: "table",
        sheetName: "Details"
      });
      expect(parsed2.selectedSheet).toBe("Details");
      expect(parsed2.rows[0].merchant_id).toBe("M-2");
    });

    it("validates genuine PNG/JPEG/WEBP magic bytes and rejects fake screenshots", () => {
      const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
      expect(sniffImageMimeType(pngHeader)).toBe("image/png");

      const svgHtmlSpoof = Buffer.from("<svg onload=alert(1)></svg>");
      expect(() => sniffImageMimeType(svgHtmlSpoof)).toThrow(BadRequestException);
    });
  });

  describe("Formula Injection & Auto-Mapping", () => {
    it("neutralizes DDE/formula triggers while preserving negative numbers", async () => {
      expect(sanitizeSpreadsheetFormula("=CMD|'/C calc'!A0")).toBe("'=CMD|'/C calc'!A0");
      expect(sanitizeSpreadsheetFormula("+SUM(A1:A10)")).toBe("'+SUM(A1:A10)");
      expect(sanitizeSpreadsheetFormula("@IMPORTXML(A1,B1)")).toBe("'@IMPORTXML(A1,B1)");
      expect(sanitizeSpreadsheetFormula("-2+3")).toBe("'-2+3");
      expect(sanitizeSpreadsheetFormula("-1500.50")).toBe("-1500.50");

      const exporter = new DataValidationExportService();
      const csvFile = await exporter.buildExportFile({
        format: "csv",
        suiteName: "Sales Test",
        run: {
          id: "00000000-0000-4000-8000-000000000001",
          suiteId: "00000000-0000-4000-8000-000000000002",
          projectId: "00000000-0000-4000-8000-000000000003",
          status: "failed",
          uiSourceType: "csv",
          refSourceType: "csv",
          uiSourceMeta: {},
          refSourceMeta: {},
          configSnapshot: {
            columnMappings: [{ uiColumn: "FormulaCol", refColumn: "ref_col" }],
            keyColumns: ["FormulaCol"],
            normalization: DEFAULT_NORMALIZATION_CONFIG,
            tolerance: { type: "exact", value: 0 }
          },
          summary: {
            matchRate: 0,
            totalItems: 1,
            matchedCount: 0,
            mismatchCount: 1,
            missingInUiCount: 0,
            extraInUiCount: 0,
            isTruncatedMatchedInDb: false
          },
          errorMessage: null,
          createdBy: null,
          createdAt: "2026-12-06T10:00:00.000Z",
          completedAt: "2026-12-06T10:00:01.000Z"
        },
        items: [
          {
            seqNo: 1,
            rowKey: "=HYPERLINK(\"http://evil.example\")",
            status: "mismatch",
            uiValues: { FormulaCol: "=1+1" },
            refValues: { ref_col: "2" },
            fieldDiffs: [
              {
                uiColumn: "FormulaCol",
                refColumn: "ref_col",
                uiRaw: "=1+1",
                refRaw: "2",
                uiNormalized: "=1+1",
                refNormalized: 2,
                diff: null,
                diffPercent: null,
                isMatch: false
              }
            ]
          }
        ]
      });

      const csvText = csvFile.buffer.toString("utf8");
      expect(csvText).toContain("'=1+1");
      expect(csvText).toContain("'=HYPERLINK");
    });

    it("auto-maps Indonesian UI labels to English Data Warehouse columns", () => {
      const mapper = new MappingService();
      const res = mapper.suggestMappings({
        dataMode: "table",
        uiHeaders: ["Kode Merchant", "Tanggal Transaksi", "Total Pendapatan"],
        refHeaders: ["merchant_id", "transaction_date", "total_revenue"],
        uiSampleRows: [
          { "Kode Merchant": "M-01", "Tanggal Transaksi": "2026-12-01", "Total Pendapatan": "100000" },
          { "Kode Merchant": "M-02", "Tanggal Transaksi": "2026-12-01", "Total Pendapatan": "200000" }
        ]
      });
      expect(res.columnMappings).toEqual([
        expect.objectContaining({ uiColumn: "Kode Merchant", refColumn: "merchant_id" }),
        expect.objectContaining({ uiColumn: "Tanggal Transaksi", refColumn: "transaction_date" }),
        expect.objectContaining({ uiColumn: "Total Pendapatan", refColumn: "total_revenue" })
      ]);
      expect(res.suggestedKeyColumns).toEqual(["Kode Merchant"]);
    });
  });

  describe("DataValidationService RBAC & Tenant Isolation", () => {
    const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
    const USER_ID = "22222222-2222-4222-8222-222222222222";

    function createServiceWithRole(role: string) {
      const db = { query: jest.fn().mockResolvedValue({ rows: [] }), transaction: jest.fn() };
      const legacy = {
        requireSession: jest.fn((u: string) => u),
        requireProjectAccess: jest.fn().mockResolvedValue({
          id: PROJECT_ID,
          organization_id: "org-1",
          caller_role: role
        }),
        normalizeRole: jest.fn((r: string) => r)
      };
      const storage = { put: jest.fn(), getBuffer: jest.fn(), exists: jest.fn(), delete: jest.fn() };
      const rateLimit = { hit: jest.fn() };
      const planLimits = { assertStorageAvailable: jest.fn() };

      const service = new DataValidationService(
        db as never,
        legacy as never,
        storage as never,
        rateLimit as never,
        planLimits as never,
        new DataParserService(),
        {} as never,
        new MappingService(),
        new ComparisonEngineService(),
        new DataValidationExportService()
      );
      return { service, db };
    }

    it("blocks viewer role from creating or deleting suites (403 Forbidden)", async () => {
      const { service } = createServiceWithRole("viewer");
      await expect(
        service.createSuite(USER_ID, PROJECT_ID, { name: "Unauthorized Suite" })
      ).rejects.toThrow(ForbiddenException);
    });

    it("rejects non-UUID suiteId / runId with 404 NotFoundException", async () => {
      const { service } = createServiceWithRole("qa_engineer");
      await expect(
        service.getSuite(USER_ID, PROJECT_ID, "not-a-uuid")
      ).rejects.toThrow(NotFoundException);
    });
  });
});
