import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

export const FORM_REQUEST_TYPES = ["Project", "CR", "Adhoc", "Bug", "Hotfix"] as const;
export type FormRequestType = (typeof FORM_REQUEST_TYPES)[number];

export interface FormRequestStampOptions {
  x?: number | null;
  y?: number | null;
  fontSize?: number | null;
  maskBackground?: boolean;
}

export interface ExtractedFormRequestMetadata {
  requestName: string | null;
  requestType: FormRequestType | null;
  requestBy: string | null;
  productOwner: string | null;
  startDate: string | null;
  endDate: string | null;
  environment: string | null;
  description: string | null;
}

/**
 * Default stamp coordinates calibrated for A4 Portrait (595.28 x 841.89 pt)
 * "FORM REQUEST TESTING" template — right cell of the first row
 * ("No. Request (diisi QA)").
 */
export const DEFAULT_FORM_REQUEST_STAMP = {
  x: 214,
  y: 731,
  fontSize: 10
};

const ID_MONTH_MAP: Record<string, string> = {
  januari: "01",
  februari: "02",
  maret: "03",
  april: "04",
  mei: "05",
  juni: "06",
  juli: "07",
  agustus: "08",
  september: "09",
  oktober: "10",
  november: "11",
  desember: "12",
  january: "01",
  february: "02",
  march: "03",
  may: "05",
  june: "06",
  july: "07",
  august: "08",
  october: "10",
  december: "12"
};

/**
 * Returns registration period `YYYY-MM` in Asia/Jakarta (WIB) so requests
 * submitted near midnight match the Indonesian business calendar.
 */
export function getRegistrationPeriod(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit"
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value ?? String(date.getUTCFullYear());
  const month = parts.find((p) => p.type === "month")?.value ?? String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

/**
 * Formats a sequential number and `YYYY-MM` period into `XXX/QA/FR/MM/YYYY`.
 */
export function formatFormRequestNumber(seq: number, period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period.trim());
  if (!match) {
    throw new Error(`Invalid form request period: ${period}`);
  }
  const [, year, month] = match;
  const seqStr = String(Math.max(1, Math.floor(seq))).padStart(3, "0");
  return `${seqStr}/QA/FR/${month}/${year}`;
}

export function normalizeFormRequestType(value: unknown): FormRequestType {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw === "cr" || raw.includes("change request")) return "CR";
  if (raw === "adhoc" || raw.includes("ad-hoc")) return "Adhoc";
  if (raw === "bug" || raw.includes("issue")) return "Bug";
  if (raw === "hotfix" || raw.includes("urgent")) return "Hotfix";
  return "Project";
}

function parseIndoOrIsoDate(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleaned);
  if (iso) return cleaned;
  const indo = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(cleaned);
  if (indo) {
    const [, dayStr, monthName, year] = indo;
    const monthNum = ID_MONTH_MAP[monthName.toLowerCase()];
    if (monthNum) {
      return `${year}-${monthNum}-${dayStr.padStart(2, "0")}`;
    }
  }
  return cleaned;
}

const KNOWN_LABELS = [
  "No\\.\\s*Request\\s*\\(diisi QA\\)",
  "Jenis Request",
  "Tanggal Pengajuan",
  "Nama Project\\s*/\\s*Aplikasi",
  "\\(Nama\\s*/\\s*Team\\)",
  "Product Owner",
  "Deskripsi Request\\s*/\\s*Perubahan\\s*/\\s*Issue",
  "Link Requirement\\s*/\\s*BRS\\s*/\\s*User Story",
  "Steps to Reproduce",
  "Environment Testing",
  "Target Tanggal Mulai Testing",
  "Target Release\\s*/\\s*Verification",
  "Lampiran\\s*/\\s*Evidence"
];

function extractAfterLabel(text: string, labelPattern: string, singleLine = true): string | null {
  const stopPattern = KNOWN_LABELS.join("|");
  const flags = singleLine ? "i" : "is";
  const regex = new RegExp(`(?:^|\\n)\\s*${labelPattern}\\s*[:\\t ]+([\\s\\S]*?)(?=\\n\\s*(?:${stopPattern})|$)`, flags);
  const match = regex.exec(text);
  if (!match) return null;
  const value = match[1]
    .replace(/\r/g, "")
    .replace(/\s*\*\s*(?:Project\s*\/\s*Change Request|adhoc\s*\/\s*urgent fix)\s*/gi, "")
    .trim();
  if (!value) return null;
  if (singleLine) {
    const firstLine = value.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
    return firstLine || null;
  }
  return value.replace(/\n{3,}/g, "\n\n").slice(0, 1000);
}

/**
 * Extracts structured Form Request metadata from text produced by `pdf-parse`.
 * Works best on the standard "FORM REQUEST TESTING" PDF template.
 */
export function extractFormRequestMetadataFromText(rawText: string): ExtractedFormRequestMetadata {
  const normalized = (rawText || "").replace(/\r\n/g, "\n").replace(/\u00a0/g, " ");

  const requestName = extractAfterLabel(normalized, "Nama Project\\s*\\/\\s*Aplikasi", true);
  const requestBy = extractAfterLabel(normalized, "\\(Nama\\s*\\/\\s*Team\\)", true);
  const productOwner = extractAfterLabel(normalized, "Product Owner", true);
  const rawStartDate =
    extractAfterLabel(normalized, "Target Tanggal Mulai Testing", true) ||
    extractAfterLabel(normalized, "Tanggal Pengajuan", true);
  const rawEndDate = extractAfterLabel(normalized, "Target Release\\s*\\/\\s*Verification", true);
  const environment = extractAfterLabel(normalized, "Environment Testing", true);
  const description = extractAfterLabel(normalized, "Deskripsi Request\\s*\\/\\s*Perubahan\\s*\\/\\s*Issue", false);

  let requestType: FormRequestType | null = null;
  const jenisMatch = /Jenis Request([\s\S]{0,220}?)(?:Tanggal Pengajuan|$)/i.exec(normalized);
  if (jenisMatch) {
    const chunk = jenisMatch[1];
    if (/(?:☑|✓|✔|\[x\])\s*Change Request/i.test(chunk)) requestType = "CR";
    else if (/(?:☑|✓|✔|\[x\])\s*Hotfix/i.test(chunk)) requestType = "Hotfix";
    else if (/(?:☑|✓|✔|\[x\])\s*Adhoc/i.test(chunk)) requestType = "Adhoc";
    else if (/(?:☑|✓|✔|\[x\])\s*Project/i.test(chunk)) requestType = "Project";
  }

  return {
    requestName,
    requestType,
    requestBy,
    productOwner,
    startDate: parseIndoOrIsoDate(rawStartDate),
    endDate: parseIndoOrIsoDate(rawEndDate),
    environment,
    description
  };
}

/**
 * Stamps `requestNumber` onto page 1 of the original requester PDF without
 * re-rendering any pages, keeping requester signatures on page 2+ intact.
 */
export async function stampFormRequestPdf(
  pdfBuffer: Buffer,
  requestNumber: string,
  opts: FormRequestStampOptions = {}
): Promise<Buffer> {
  const doc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
  const pages = doc.getPages();
  if (pages.length === 0) {
    throw new Error("Uploaded PDF has no pages.");
  }

  const page = pages[0];
  const { width, height } = page.getSize();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  const x = typeof opts.x === "number" && Number.isFinite(opts.x)
    ? Math.max(0, Math.min(width - 40, opts.x))
    : DEFAULT_FORM_REQUEST_STAMP.x;
  const y = typeof opts.y === "number" && Number.isFinite(opts.y)
    ? Math.max(10, Math.min(height - 10, opts.y))
    : DEFAULT_FORM_REQUEST_STAMP.y;
  const fontSize = typeof opts.fontSize === "number" && Number.isFinite(opts.fontSize)
    ? Math.max(6, Math.min(24, opts.fontSize))
    : DEFAULT_FORM_REQUEST_STAMP.fontSize;

  if (opts.maskBackground !== false) {
    page.drawRectangle({
      x: Math.max(0, x - 3),
      y: Math.max(0, y - 3),
      width: Math.min(width - x + 3, 250),
      height: fontSize + 7,
      color: rgb(1, 1, 1)
    });
  }

  page.drawText(requestNumber.trim(), {
    x,
    y,
    size: fontSize,
    font,
    color: rgb(0.067, 0.094, 0.153) // #111827
  });

  const saved = await doc.save();
  return Buffer.from(saved);
}

/**
 * Concatenates all pages of the stamped Form Request PDF followed by all pages
 * of the generated QA Assessment PDF into a single approval packet.
 */
export async function mergeFormRequestAndAssessmentPdfs(
  formRequestPdfBuffer: Buffer,
  qaAssessmentPdfBuffer: Buffer
): Promise<Buffer> {
  const merged = await PDFDocument.create();
  const frDoc = await PDFDocument.load(formRequestPdfBuffer, { ignoreEncryption: true });
  const qaDoc = await PDFDocument.load(qaAssessmentPdfBuffer, { ignoreEncryption: true });

  const frPages = await merged.copyPages(frDoc, frDoc.getPageIndices());
  for (const p of frPages) merged.addPage(p);

  const qaPages = await merged.copyPages(qaDoc, qaDoc.getPageIndices());
  for (const p of qaPages) merged.addPage(p);

  const saved = await merged.save();
  return Buffer.from(saved);
}
