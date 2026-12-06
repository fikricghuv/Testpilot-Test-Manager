import type { DocumentSignatureWorkflow } from "@/lib/api";

export type RiskLevelOption = "High" | "Medium" | "Low" | "N/A" | "";
export type SeverityOption = "Critical" | "High" | "Medium" | "Low" | "N/A" | "";
export type ImpactAreaOption =
  | "Website"
  | "Android"
  | "Database"
  | "Third party Application"
  | "configuration server";

export const RISK_LEVEL_OPTIONS: Array<Exclude<RiskLevelOption, "">> = ["High", "Medium", "Low", "N/A"];
export const SEVERITY_OPTIONS: Array<Exclude<SeverityOption, "">> = ["Critical", "High", "Medium", "Low", "N/A"];
export const IMPACT_AREA_OPTIONS: ImpactAreaOption[] = [
  "Website",
  "Android",
  "Database",
  "Third party Application",
  "configuration server",
];

export interface QaAssessmentData {
  qaLeadReviewer: string;
  assessmentDate: string; // YYYY-MM-DD
  assessmentTime: string; // HH:mm optional
  picQa: string;
  finalRiskLevel: RiskLevelOption;
  finalSeverity: SeverityOption;
  impactAreas: string[];
  impactAreaOtherEnabled: boolean;
  impactAreaOtherText: string;
  notesReason: string;
  cityDateLabel: string;
  makerName: string;
  makerRole: string;
  approverName: string;
  approverRole: string;
}

const INDONESIAN_MONTHS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

export function formatIndonesianDateTime(dateStr: string, timeStr?: string): string {
  if (!dateStr) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return dateStr;
  const [, year, monthStr, dayStr] = m;
  const monthIdx = Number(monthStr) - 1;
  const monthName = INDONESIAN_MONTHS[monthIdx] || monthStr;
  const base = `${dayStr} ${monthName} ${year}`;
  return timeStr?.trim() ? `${base}, ${timeStr.trim()} WIB` : base;
}

export function formatCityDateFromAssessment(dateStr: string, city = "Jakarta"): string {
  const formatted = formatIndonesianDateTime(dateStr);
  if (formatted) return `${city}, ${formatted}`;
  const now = new Date();
  const day = String(now.getDate()).padStart(2, "0");
  const monthName = INDONESIAN_MONTHS[now.getMonth()] || "";
  return `${city}, ${day} ${monthName} ${now.getFullYear()}`;
}

export function createDefaultQaAssessment(): QaAssessmentData {
  const today = new Date().toISOString().slice(0, 10);
  return {
    qaLeadReviewer: "",
    assessmentDate: today,
    assessmentTime: "",
    picQa: "",
    finalRiskLevel: "",
    finalSeverity: "",
    impactAreas: [],
    impactAreaOtherEnabled: false,
    impactAreaOtherText: "",
    notesReason: "",
    cityDateLabel: formatCityDateFromAssessment(today),
    makerName: "",
    makerRole: "QA Member",
    approverName: "",
    approverRole: "QA Leader",
  };
}

export function normalizeQaAssessment(raw: unknown): QaAssessmentData {
  const base = createDefaultQaAssessment();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const obj = raw as Record<string, unknown>;
  return {
    qaLeadReviewer: typeof obj.qaLeadReviewer === "string" ? obj.qaLeadReviewer : base.qaLeadReviewer,
    assessmentDate: typeof obj.assessmentDate === "string" ? obj.assessmentDate : base.assessmentDate,
    assessmentTime: typeof obj.assessmentTime === "string" ? obj.assessmentTime : base.assessmentTime,
    picQa: typeof obj.picQa === "string" ? obj.picQa : base.picQa,
    finalRiskLevel:
      obj.finalRiskLevel === "High" ||
      obj.finalRiskLevel === "Medium" ||
      obj.finalRiskLevel === "Low" ||
      obj.finalRiskLevel === "N/A"
        ? obj.finalRiskLevel
        : "",
    finalSeverity:
      obj.finalSeverity === "Critical" ||
      obj.finalSeverity === "High" ||
      obj.finalSeverity === "Medium" ||
      obj.finalSeverity === "Low" ||
      obj.finalSeverity === "N/A"
        ? obj.finalSeverity
        : "",
    impactAreas: Array.isArray(obj.impactAreas)
      ? obj.impactAreas.filter((v): v is string => typeof v === "string")
      : base.impactAreas,
    impactAreaOtherEnabled: Boolean(obj.impactAreaOtherEnabled),
    impactAreaOtherText:
      typeof obj.impactAreaOtherText === "string" ? obj.impactAreaOtherText : base.impactAreaOtherText,
    notesReason: typeof obj.notesReason === "string" ? obj.notesReason : base.notesReason,
    cityDateLabel:
      typeof obj.cityDateLabel === "string" && obj.cityDateLabel.trim()
        ? obj.cityDateLabel
        : formatCityDateFromAssessment(
            typeof obj.assessmentDate === "string" ? obj.assessmentDate : base.assessmentDate
          ),
    makerName: typeof obj.makerName === "string" ? obj.makerName : base.makerName,
    makerRole: typeof obj.makerRole === "string" && obj.makerRole.trim() ? obj.makerRole : base.makerRole,
    approverName: typeof obj.approverName === "string" ? obj.approverName : base.approverName,
    approverRole:
      typeof obj.approverRole === "string" && obj.approverRole.trim()
        ? obj.approverRole
        : base.approverRole,
  };
}

function esc(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function checkboxSymbol(checked: boolean): string {
  return checked
    ? `<span style="display:inline-block;width:11px;height:11px;border:1px solid #111827;text-align:center;line-height:10px;font-size:9px;font-weight:700;vertical-align:middle;margin-right:3px;">&#10003;</span>`
    : `<span style="display:inline-block;width:11px;height:11px;border:1px solid #111827;vertical-align:middle;margin-right:3px;">&nbsp;</span>`;
}

export function exportQaAssessmentPdf(
  data: QaAssessmentData,
  projectName = "",
  workflow?: DocumentSignatureWorkflow | null
): void {
  const findSigned = (slotKey: string) =>
    workflow?.steps.find((s) => s.slotKey === slotKey && s.status === "signed");
  const sigPembuat = findSigned("pembuat");
  const sigMengetahui = findSigned("mengetahui");

  const renderSigImg = (sig?: { signatureDataUrl: string | null }) =>
    sig?.signatureDataUrl
      ? `<div style="display:flex;align-items:center;justify-content:center;width:100%;height:68px;"><img src="${esc(sig.signatureDataUrl)}" alt="TTD" style="max-height:60px;max-width:190px;object-fit:contain;display:block;margin:0 auto;" /></div>`
      : `<div style="height:68px;">&nbsp;</div>`;

  const riskHtml = RISK_LEVEL_OPTIONS.map(
    (opt) =>
      `<span style="display:inline-block;margin-right:14px;">${checkboxSymbol(data.finalRiskLevel === opt)} ${esc(opt)}</span>`
  ).join("");

  const severityHtml = SEVERITY_OPTIONS.map(
    (opt) =>
      `<span style="display:inline-block;margin-right:14px;">${checkboxSymbol(data.finalSeverity === opt)} ${esc(opt)}</span>`
  ).join("");

  const impactHtml = [
    ...IMPACT_AREA_OPTIONS.map(
      (opt) =>
        `<span style="display:inline-block;margin-right:12px;margin-bottom:4px;">${checkboxSymbol(data.impactAreas.includes(opt))} ${esc(opt)}</span>`
    ),
    `<div style="margin-top:2px;">${checkboxSymbol(data.impactAreaOtherEnabled)} Other: <span style="display:inline-block;min-width:110px;border-bottom:1px solid #111827;">${esc(data.impactAreaOtherText || "")}</span></div>`,
  ].join("");

  const makerDisplayName = sigPembuat?.signedName || data.makerName || data.picQa || "Team Member QA";
  const approverDisplayName =
    sigMengetahui?.signedName || data.approverName || data.qaLeadReviewer || "QA Leader";

  const formattedDate = formatIndonesianDateTime(data.assessmentDate, data.assessmentTime);

  const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>QA Assessment${projectName ? ` — ${esc(projectName)}` : ""}</title>
  <style>
    @page { size: A4 portrait; margin: 16mm 18mm; }
    * { box-sizing: border-box; }
    body {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 10pt;
      line-height: 1.4;
      color: #111827;
      margin: 0;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 22px;
      gap: 12px;
    }
    .brand-left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 155px;
    }
    .brand-left-text {
      font-size: 10.5pt;
      font-weight: 700;
      line-height: 1.15;
      color: #111827;
    }
    .doc-title {
      text-align: center;
      font-size: 13.5pt;
      font-weight: 700;
      letter-spacing: 0.4px;
      margin: 0;
      flex: 1;
    }
    .brand-right {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 6px;
      min-width: 155px;
    }
    .section-heading {
      font-size: 10pt;
      font-weight: 700;
      margin: 0 0 6px 26px;
      text-transform: uppercase;
    }
    table.assessment {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 24px;
      font-size: 9.5pt;
    }
    table.assessment td {
      border: 1px solid #111827;
      padding: 6px 9px;
      vertical-align: top;
    }
    table.assessment td.label {
      width: 33%;
      font-weight: 700;
    }
    .city-date {
      text-align: center;
      font-family: "Times New Roman", Times, Georgia, serif;
      font-size: 11.5pt;
      margin: 28px 0 24px 0;
    }
    .sig-grid {
      display: flex;
      justify-content: space-around;
      text-align: center;
      font-family: "Times New Roman", Times, Georgia, serif;
      font-size: 11pt;
      margin-top: 8px;
    }
    .sig-col {
      width: 42%;
    }
    .sig-name {
      font-weight: 700;
      text-decoration: underline;
      margin-top: 4px;
    }
    .sig-role {
      margin-top: 2px;
    }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand-left">
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
        <rect x="2" y="2" width="28" height="28" rx="6" fill="#111827" />
        <path d="M9 17.5C13 11.5 21 9.5 25 11.5C21.5 13 17.5 16.5 15 22.5L9 17.5Z" fill="#dc2626" />
        <circle cx="11.5" cy="11" r="2.2" fill="#ffffff" />
      </svg>
      <div class="brand-left-text">Danantara<br/>Indonesia</div>
    </div>
    <h1 class="doc-title">QA ASSESSMENT</h1>
    <div class="brand-right">
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
        <rect x="2" y="2" width="28" height="28" rx="6" fill="#00529c" />
        <path d="M9 8h8.5a4.5 4.5 0 0 1 0 9H9V8zm0 9h9.5a4.5 4.5 0 0 1 0 9H9v-9z" fill="none" stroke="#ffffff" stroke-width="2.4" />
      </svg>
      <div style="text-align:left;line-height:1.1;">
        <div style="font-size:13pt;font-weight:800;color:#00529c;letter-spacing:0.3px;">BRI</div>
        <div style="font-size:8pt;font-weight:600;color:#00529c;">Insurance</div>
      </div>
    </div>
  </div>

  <p class="section-heading">HASIL REVIEW &amp; ASSESSMENT QA</p>

  <table class="assessment">
    <tbody>
      <tr>
        <td class="label">QA Lead / Reviewer</td>
        <td>${esc(data.qaLeadReviewer)}</td>
      </tr>
      <tr>
        <td class="label">Tanggal &amp; Jam Assessment</td>
        <td>${esc(formattedDate)}</td>
      </tr>
      <tr>
        <td class="label">PIC QA yang Ditunjuk</td>
        <td>${esc(data.picQa)}</td>
      </tr>
      <tr>
        <td class="label">Final Risk Level</td>
        <td>${riskHtml}</td>
      </tr>
      <tr>
        <td class="label">Final Severity (jika defect)</td>
        <td>${severityHtml}</td>
      </tr>
      <tr>
        <td class="label">Impact Area ( Platform )</td>
        <td>${impactHtml}</td>
      </tr>
      <tr>
        <td class="label" style="height:56px;">Notes / Reason</td>
        <td style="white-space:pre-wrap;">${esc(data.notesReason)}</td>
      </tr>
    </tbody>
  </table>

  <div class="city-date">${esc(data.cityDateLabel)}</div>

  <div class="sig-grid">
    <div class="sig-col">
      <div>Pembuat,</div>
      ${renderSigImg(sigPembuat)}
      <div class="sig-name">[${esc(makerDisplayName)}]</div>
      <div class="sig-role">[${esc(data.makerRole)}]</div>
    </div>
    <div class="sig-col">
      <div>Mengetahui,</div>
      ${renderSigImg(sigMengetahui)}
      <div class="sig-name">[${esc(approverDisplayName)}]</div>
      <div class="sig-role">[${esc(data.approverRole)}]</div>
    </div>
  </div>

  <script>
    (function () {
      var imgs = Array.prototype.slice.call(document.images || []);
      var waitImgs = Promise.all(imgs.map(function (img) {
        if (img.complete) return Promise.resolve();
        return new Promise(function (res) { img.onload = res; img.onerror = res; });
      }));
      waitImgs.then(function () {
        setTimeout(function () { window.focus(); window.print(); }, 150);
      });
    })();
  </script>
</body>
</html>`;

  const win = window.open("", "_blank", "width=900,height=1020");
  if (win) {
    win.document.open();
    win.document.write(html);
    win.document.close();
    return;
  }

  // Fallback to hidden iframe if browser blocks pop-up windows
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    throw new Error("Tidak dapat membuka dialog cetak PDF di browser ini.");
  }
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    iframe.remove();
  }, 60_000);
}
