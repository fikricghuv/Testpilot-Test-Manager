export interface SignatureStepForPdf {
  slotKey: string;
  status: string;
  signedName: string | null;
  signatureDataUrl: string | null;
  signedAt?: string | null;
}

export function escHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeHrefUrl(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (/^https?:\/\//i.test(s)) return s;
  return "";
}

function safeSignatureDataUrl(raw: string | null | undefined): string {
  const s = String(raw ?? "").trim();
  if (/^data:image\/(?:png|jpeg|jpg|webp);base64,[a-z0-9+/=]+$/i.test(s)) return s;
  return "";
}

function renderSigImg(
  steps: SignatureStepForPdf[],
  slotKey: string,
  height = 56,
  maxImgHeight = 50
): string {
  const step = steps.find((s) => s.slotKey === slotKey && s.status === "signed");
  const dataUrl = safeSignatureDataUrl(step?.signatureDataUrl);
  if (!dataUrl) return `<div style="height:${height}px;">&nbsp;</div>`;
  return `<div style="display:flex;align-items:center;justify-content:center;width:100%;height:${height}px;"><img src="${dataUrl}" alt="TTD" style="max-height:${maxImgHeight}px;max-width:170px;object-fit:contain;display:block;margin:0 auto;" /></div>`;
}

function signedName(steps: SignatureStepForPdf[], slotKey: string, fallback: unknown): string {
  const step = steps.find((s) => s.slotKey === slotKey && s.status === "signed");
  return String(step?.signedName || fallback || "");
}

// ── 1. QA Assessment PDF HTML (A4 Portrait) ──

const ID_MONTHS = [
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
  "Desember"
];

function formatIndoDate(dateStr: string, timeStr?: string): string {
  if (!dateStr) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return dateStr;
  const [, year, monthStr, dayStr] = m;
  const monthName = ID_MONTHS[Number(monthStr) - 1] || monthStr;
  const base = `${dayStr} ${monthName} ${year}`;
  return timeStr?.trim() ? `${base}, ${timeStr.trim()} WIB` : base;
}

function squareCheckbox(checked: boolean): string {
  return checked
    ? `<span style="display:inline-block;width:11px;height:11px;border:1px solid #111827;text-align:center;line-height:10px;font-size:9px;font-weight:700;vertical-align:middle;margin-right:3px;">&#10003;</span>`
    : `<span style="display:inline-block;width:11px;height:11px;border:1px solid #111827;vertical-align:middle;margin-right:3px;">&nbsp;</span>`;
}

export function buildQaAssessmentPdfHtml(
  rawData: Record<string, unknown>,
  projectName: string,
  steps: SignatureStepForPdf[]
): string {
  const d = rawData ?? {};
  const riskOptions = ["High", "Medium", "Low", "N/A"];
  const severityOptions = ["Critical", "High", "Medium", "Low", "N/A"];
  const impactOptions = ["Website", "Android", "Database", "Third party Application", "configuration server"];
  const impactAreas = Array.isArray(d.impactAreas) ? d.impactAreas.map(String) : [];

  const now = new Date();
  const assessmentDateOnly = formatIndoDate(String(d.assessmentDate || ""));
  const fallbackDay = String(now.getDate()).padStart(2, "0");
  const defaultCityDate = `Jakarta, ${assessmentDateOnly || `${fallbackDay} ${ID_MONTHS[now.getMonth()] || ""} ${now.getFullYear()}`}`;
  let cityDateLabel = String(d.cityDateLabel || "").trim();
  if (!cityDateLabel) {
    cityDateLabel = defaultCityDate;
  } else if (assessmentDateOnly && /^[^,]+,\s*[a-zA-Z]+\s+\d{4}$/.test(cityDateLabel)) {
    const city = cityDateLabel.split(",")[0]?.trim() || "Jakarta";
    cityDateLabel = `${city}, ${assessmentDateOnly}`;
  }
  const formattedDate = formatIndoDate(String(d.assessmentDate || ""), String(d.assessmentTime || ""));

  const makerDisplayName = signedName(steps, "pembuat", d.makerName || d.picQa || "Team Member QA");
  const approverDisplayName = signedName(steps, "mengetahui", d.approverName || d.qaLeadReviewer || "QA Leader");

  const riskHtml = riskOptions
    .map((opt) => `<span style="display:inline-block;margin-right:14px;">${squareCheckbox(d.finalRiskLevel === opt)} ${escHtml(opt)}</span>`)
    .join("");
  const severityHtml = severityOptions
    .map((opt) => `<span style="display:inline-block;margin-right:14px;">${squareCheckbox(d.finalSeverity === opt)} ${escHtml(opt)}</span>`)
    .join("");
  const impactHtml = [
    ...impactOptions.map(
      (opt) => `<span style="display:inline-block;margin-right:12px;margin-bottom:4px;">${squareCheckbox(impactAreas.includes(opt))} ${escHtml(opt)}</span>`
    ),
    `<div style="margin-top:2px;">${squareCheckbox(Boolean(d.impactAreaOtherEnabled))} Other: <span style="display:inline-block;min-width:110px;border-bottom:1px solid #111827;">${escHtml(d.impactAreaOtherText || "")}</span></div>`
  ].join("");

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>QA Assessment — ${escHtml(projectName || "Project")}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 9.5pt; line-height: 1.4; color: #000000; margin: 0; }
    .header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 24px; gap: 12px; }
    .brand-left { display: flex; align-items: center; width: 140px; flex-shrink: 0; }
    .doc-title { text-align: center; font-size: 13.5pt; font-weight: 700; letter-spacing: 0.3px; margin: 0; flex: 1; color: #000000; }
    .brand-right-spacer { width: 140px; flex-shrink: 0; }
    .section-heading { font-size: 10pt; font-weight: 700; margin: 0 0 6px 32px; text-transform: uppercase; color: #000000; }
    table.assessment { width: 100%; border-collapse: collapse; margin-bottom: 26px; font-size: 9.5pt; }
    table.assessment td { border: 1px solid #000000; padding: 6px 9px; vertical-align: top; color: #000000; }
    table.assessment td.label { width: 33%; font-weight: 700; }
    .city-date { text-align: center; font-family: "Times New Roman", Times, Georgia, serif; font-size: 12pt; margin: 28px 0 28px 0; color: #000000; }
    .sig-grid { display: flex; justify-content: space-around; text-align: center; font-family: "Times New Roman", Times, Georgia, serif; font-size: 11.5pt; margin-top: 10px; color: #000000; }
    .sig-col { width: 42%; }
    .sig-name { font-weight: 700; text-decoration: underline; margin-top: 4px; }
    .sig-role { margin-top: 2px; }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand-left">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 957.2 252" style="height:30px;width:auto;display:block;" role="img" aria-label="Danantara Indonesia" data-name="Layer 2"><g data-name="Layer 1"><g style="font-weight:700;font-size:152.003px;font-family:&quot;Neue Haas Grotesk Display Pro&quot;;-inkscape-font-specification:&quot;Neue Haas Grotesk Display Pro Bold&quot;;fill:#000;stroke-width:51.3012;stop-color:#000"><path d="M288 86h15.8q13 0 20-7.9 6.8-8 6.8-23 0-15.1-7-23.8-7-8.8-19.5-8.8h-16zm-26.9 22.7V0h46.4q22.6 0 36.4 15 13.9 15.1 13.9 40 0 29.4-18.9 43.8-13.2 9.9-33.1 9.9zm127.8 2q-12 0-19.3-6.3-7.3-6.2-7.3-17.5 0-11.8 8-17.1 7.8-5.5 21.8-7.3 11.4-1.4 15.5-3 4.3-1.9 4.3-5.7 0-8.4-10.6-8.4-11.4 0-12.7 10h-22.8q.5-11.5 9.5-19 9-7.7 25.8-7.7 16.7 0 25.2 6.4 10 7.2 10 22.2v39.2q0 9.3 2.6 11.1v1h-24q-1.5-2-2.6-8.6h-.3q-7.4 10.7-23 10.7m7.8-15.9q7 0 11.3-3.8 4.4-3.9 4.4-10.1v-9.3q-3.6 1.8-12.8 4.1-7.4 1.7-10.5 4-3 2.2-3 6.5 0 8.6 10.6 8.6m51.4 13.9V30.9h23.9v10.6h.4q9-13 24-13 12.7 0 19.8 8.3 7.3 8 7.3 21.3v50.6h-24.8V63q0-6.4-3.2-10-3-3.9-9-3.9t-9.8 4.6q-3.8 4.6-3.8 11.9v43zm109.6 2q-12 0-19.3-6.3-7.3-6.2-7.3-17.5 0-11.8 8-17.1 7.8-5.5 21.8-7.3 11.4-1.4 15.5-3 4.3-1.9 4.3-5.7 0-8.4-10.7-8.4-11.4 0-12.6 10h-22.8q.5-11.5 9.4-19 9.2-7.7 25.9-7.7t25.2 6.4q9.9 7.2 9.9 22.2v39.2q0 9.3 2.7 11.1v1h-24q-1.5-2-2.6-8.6h-.3q-7.4 10.7-23 10.7m7.8-15.9q7 0 11.3-3.8 4.4-3.9 4.4-10.1v-9.3q-3.7 1.8-12.8 4.1-7.4 1.7-10.5 4-3 2.2-3 6.5 0 8.6 10.6 8.6m51.4 13.9V30.9H641v10.6h.4q9-13 24-13 12.6 0 19.8 8.3 7.3 8 7.3 21.3v50.6h-24.8V63q0-6.4-3.2-10-3-3.9-9-3.9t-9.8 4.6q-3.8 4.6-3.8 11.9v43zm116 .9q-11.9 0-18.4-4.7-6.4-4.9-6.4-16.7V46.4H698V30.9h10.3V6.2h24.2V31h14.1v15.5h-14.1v36.4q0 4.3 2 6 2.4 1.6 6.6 1.6h3.2l2.3-.1v18q-4.3 1.3-13.5 1.3m47 1q-12 0-19.4-6.2-7.3-6.2-7.3-17.5 0-11.8 8-17.1 7.9-5.5 21.8-7.3 11.4-1.4 15.5-3 4.3-1.9 4.3-5.7 0-8.4-10.6-8.4-11.4 0-12.7 10H757q.5-11.5 9.5-19 9-7.7 25.8-7.7 16.7 0 25.2 6.4 10 7.2 10 22.2v39.2q0 9.3 2.7 11.1v1h-24q-1.6-2-2.6-8.6h-.4q-7.4 10.7-23 10.7m7.8-15.9q7 0 11.3-3.8 4.4-3.9 4.4-10.1v-9.3q-3.6 1.8-12.8 4.1-7.4 1.7-10.5 4-3 2.2-3 6.5 0 8.6 10.6 8.6m51.4 13.9V30.9H863V43h.5q7.9-13.4 21.3-13.4 3.5 0 4.8.6v21.3h-.6q-11.5-1.6-18.2 4.1-6.7 5.7-6.7 18.1v35zm79 2q-12 0-19.4-6.3-7.3-6.2-7.3-17.5 0-11.8 8-17.1 7.8-5.5 21.8-7.3 11.4-1.4 15.5-3 4.3-1.9 4.3-5.7 0-8.4-10.7-8.4-11.4 0-12.6 10h-22.8q.5-11.5 9.4-19 9.2-7.7 25.9-7.7t25.2 6.4q9.9 7.2 9.9 22.2v39.2q0 9.3 2.7 11.1v1h-24q-1.5-2-2.6-8.6h-.3q-7.4 10.7-23 10.7m7.8-15.9q7 0 11.3-3.8 4.4-3.9 4.4-10.1v-9.3q-3.7 1.8-12.8 4.1-7.4 1.7-10.5 4-3 2.2-3 6.5 0 8.6 10.6 8.6" aria-label="Danantara" style="fill:#000" transform="matrix(.99132 0 0 1.0247 -2.6 0)"/></g><g style="font-weight:700;font-size:152.899px;font-family:&quot;Neue Haas Grotesk Display Pro&quot;;-inkscape-font-specification:&quot;Neue Haas Grotesk Display Pro Bold&quot;;fill:#000;stroke-width:51.6033;stop-color:#000"><path d="M262.8 242V132.5h27v109.3zm40.5 0v-78.4h24v10.7h.5q9-13 24.1-13 12.7 0 20 8.3 7.3 8.1 7.3 21.4v51h-25v-46q0-6.4-3.2-10-3-3.9-9-3.9-6.1 0-10 4.6-3.8 4.6-3.8 12v43.2zm117.9 2.4q-15.3 0-24.8-11.2-9.4-11.2-9.4-30.4 0-18.4 9.4-29.8 9.7-11.7 24.8-11.7 14 0 21.9 11.2h.4v-39.9h25v109.3h-24v-10.5h-.2q-7.7 13-23.1 13m6.4-19.8q7.7 0 12.1-6 4.4-6 4.4-15.8 0-10.3-4-16.4-4.2-6.2-12.2-6.2-7.3 0-11.6 6-4.1 6.2-4.1 16.3 0 10.2 4.1 16.2t11.3 6m78.8-4.5q4.2 6.4 12.2 6.4 8 0 12.2-6.4 4.5-6.4 4.5-17.3 0-10.8-4.5-17.2-4.3-6.6-12.2-6.6-8 0-12.2 6.4-4.3 6.4-4.3 17.4 0 10.9 4.3 17.3m42.5 12.4q-11.5 11.8-30.1 11.8-18.7 0-30.3-11.8-11.6-11.8-11.6-29.7t11.6-29.6q11.6-11.8 30.3-11.8 18.6 0 30 11.8 11.7 11.7 11.7 29.6 0 18-11.6 29.7m20 9.3v-78.3h24v10.7h.5q9-13 24.1-13 12.7 0 19.9 8.3 7.3 8.1 7.3 21.4v51h-24.9v-46q0-6.4-3.2-10-3-3.9-9-3.9-6.1 0-10 4.6-3.8 4.6-3.8 12v43.2zm125.4 2.3q-19 0-30.4-11.6-11.4-11.8-11.4-30 0-17.7 11.2-29.5 11.3-11.8 29-11.8 16.1 0 26.8 9.8 14 12.9 13.8 38.1H677q1.2 8.1 5.7 12.7 4.4 4.4 11.9 4.4 9.6 0 13-7.8h24.3q-2.8 11.3-13.2 18.5-10.2 7.2-24.4 7.2m-17.1-49.8H708q-.6-7-4.7-11.2-4-4.1-10-4.1-13.4 0-16.1 15.3m97.8 50q-17.1 0-27.4-7.4-10-7.5-10.7-20.5h23.6q1.4 11.7 14.4 11.7 5.6 0 8.8-2 3.4-2.2 3.4-5.8 0-1.3-.3-2.2-.3-.9-1-1.7l-1.6-1.3q-.6-.6-2-1.1l-2.5-1-2.9-.5q-1.8-.5-2.9-.6-1-.4-3.3-.7l-3.4-.6q-4.9-.7-8.2-1.5-3.4-1-7.5-2.7-4-1.9-6.6-4.2-2.5-2.4-4.1-6.4-1.7-4.1-1.7-9.5 0-11.9 9.6-18.5t24.2-6.6q16.3 0 25.3 6.8 9 6.5 10 18.3h-23q-1.2-9.2-12.5-9.2-4.9 0-8 1.9-2.8 1.8-2.8 5.3 0 1 .3 1.7.3.8.9 1.4l1.4 1q.7.5 2 1l2 .7 2.8.7 3 .6q1.2.1 3.2.6l3.2.4 8.5 1.7q3.4.8 7.8 2.8 4.6 1.8 7.2 4.4 2.6 2.5 4.4 6.9 2 4.3 2 10 0 12.6-9.9 19.3-9.8 6.8-25.7 6.8m43.7-2.5v-78.3h25V242zm0-89.1v-20.2h25v20.2zm60 91.1q-12.1 0-19.4-6.3-7.4-6.2-7.4-17.5 0-12 8-17.3 8-5.5 22-7.4 11.5-1.3 15.6-3 4.3-1.9 4.3-5.7 0-8.4-10.7-8.4-11.5 0-12.7 10.1h-23q.5-11.6 9.5-19.3 9.2-7.6 26-7.6t25.4 6.4q10 7.2 10 22.3v39.5q0 9.3 2.7 11.2v1h-24.2q-1.5-2.1-2.6-8.7h-.3q-7.5 10.7-23.2 10.7m8-15.9q7 0 11.2-3.8 4.5-4 4.5-10.3v-9.3q-3.7 1.9-12.9 4.1-7.5 1.7-10.5 4t-3 6.6q0 8.7 10.6 8.7" style="fill:#000" transform="matrix(.98792 0 0 1.02654 -3.4 1.2)"/></g><path d="M211.5 119v18.7c0 60.8-49.3 110-110.1 110H0V9h101.4c60.8 0 110 49.3 110 110.1"/><path d="M185.8 144.6c-6-8.4-18.1-7.4-18.1-7.4-48.2 0-65.4 50.2-65.4 50.2l-41.6-36.8.2-.3c.3-.3 24.6-35.4 95.3-35.4 7 0 13.9.8 20.6 2 3 .7 6 1.9 8.4 3.8 11.6 9.3.6 24 .6 24" style="fill:#fff"/><path d="M173.3 110.3c-5.6-.9-11.3-1.3-17.1-1.3-71.3 0-97.2 33.6-100 37.7l-43.5-38.5s42.5-24.9 106.1-24.9c37.2 0 50.1 14.7 54.5 27" style="fill:red"/></g></svg>
    </div>
    <h1 class="doc-title">QA ASSESSMENT</h1>
    <div class="brand-right-spacer" aria-hidden="true"></div>
  </div>
  <p class="section-heading">HASIL REVIEW &amp; ASSESSMENT QA</p>
  <table class="assessment">
    <tbody>
      <tr><td class="label">QA Lead / Reviewer</td><td>${escHtml(d.qaLeadReviewer || "")}</td></tr>
      <tr><td class="label">Tanggal &amp; Jam Assessment</td><td>${escHtml(formattedDate)}</td></tr>
      <tr><td class="label">PIC QA yang Ditunjuk</td><td>${escHtml(d.picQa || "")}</td></tr>
      <tr><td class="label">Final Risk Level</td><td>${riskHtml}</td></tr>
      <tr><td class="label">Final Severity (jika defect)</td><td>${severityHtml}</td></tr>
      <tr><td class="label">Impact Area ( Platform )</td><td>${impactHtml}</td></tr>
      <tr><td class="label" style="height:56px;">Notes / Reason</td><td style="white-space:pre-wrap;">${escHtml(d.notesReason || "")}</td></tr>
    </tbody>
  </table>
  <div class="city-date">${escHtml(cityDateLabel)}</div>
  <div class="sig-grid">
    <div class="sig-col">
      <div>Pembuat,</div>
      ${renderSigImg(steps, "pembuat", 68, 60)}
      <div class="sig-name">[${escHtml(makerDisplayName)}]</div>
      <div class="sig-role">[${escHtml(d.makerRole || "QA Member")}]</div>
    </div>
    <div class="sig-col">
      <div>Mengetahui,</div>
      ${renderSigImg(steps, "mengetahui", 68, 60)}
      <div class="sig-name">[${escHtml(approverDisplayName)}]</div>
      <div class="sig-role">[${escHtml(d.approverRole || "QA Leader")}]</div>
    </div>
  </div>
</body>
</html>`;
}

// ── 2. Release Readiness PDF HTML (A4 Landscape) ──

function chkBox(checked: boolean): string {
  return checked ? "&#9745;" : "&#9744;";
}

export function buildReleaseReadinessPdfHtml(
  rawData: Record<string, unknown>,
  projectName: string,
  steps: SignatureStepForPdf[]
): string {
  const d = rawData ?? {};
  const releaseType = String(d.releaseType || "Project Baru/Enhancement");
  const subtitle =
    String(d.subtitle || "") ||
    (releaseType === "Project Baru/Enhancement"
      ? "(Jalur Project Baru / Enhancement)"
      : releaseType === "TRD/CR"
        ? "(Jalur TRD / Change Request)"
        : "(Jalur Adhoc / Hotfix)");

  const docUrl = safeHrefUrl(d.linkProjectDocUrl);
  const docLinkHtml = docUrl
    ? `<a href="${escHtml(docUrl)}">${escHtml(d.linkProjectDocLabel || docUrl)}</a>`
    : escHtml(d.linkProjectDocLabel || "—");

  const mainChecklist = Array.isArray(d.mainChecklist) ? (d.mainChecklist as Array<Record<string, unknown>>) : [];
  const adhocChecklist = Array.isArray(d.adhocChecklist) ? (d.adhocChecklist as Array<Record<string, unknown>>) : [];
  const defectSummary = Array.isArray(d.defectSummary) ? (d.defectSummary as Array<Record<string, unknown>>) : [];
  const signOff = (d.signOff && typeof d.signOff === "object" ? d.signOff : {}) as Record<string, unknown>;

  const mainRowsHtml = mainChecklist
    .map((r) => {
      const evUrl = safeHrefUrl(r.evidenceUrl);
      const evHtml = evUrl
        ? `<a href="${escHtml(evUrl)}">${escHtml(r.evidenceLabel || "QA")}</a>`
        : escHtml(r.evidenceLabel || "-");
      return `<tr>
        <td class="center">${escHtml(r.no)}</td>
        <td><strong>${escHtml(r.area)}</strong></td>
        <td>${escHtml(r.checklist)}</td>
        <td class="center">${r.projectBaruReq === "Wajib" ? "<strong>Wajib</strong>" : escHtml(r.projectBaruReq)}</td>
        <td class="center">${r.trdCrReq === "Wajib" ? "<strong>Wajib</strong>" : escHtml(r.trdCrReq)}</td>
        <td class="nowrap">${chkBox(r.status === "P")} P &nbsp;${chkBox(r.status === "F")} F &nbsp;${chkBox(r.status === "N/A")} N/A</td>
        <td>${evHtml}</td>
      </tr>`;
    })
    .join("");

  const adhocRowsHtml = adhocChecklist
    .map(
      (r) => `<tr>
        <td class="center">${escHtml(r.no)}</td>
        <td>${escHtml(r.checklist)}</td>
        <td class="center nowrap">${chkBox(r.status === "Pass")} Pass &nbsp;${chkBox(r.status === "Fail")} Fail &nbsp;${chkBox(r.status === "N/A")} N/A</td>
        <td>${escHtml(r.evidenceRemarks)}</td>
      </tr>`
    )
    .join("");

  const defectRowsHtml = defectSummary
    .map(
      (df) => `<tr>
        <td><strong>${escHtml(df.severity)}</strong></td>
        <td class="center">${escHtml(df.total || "0")}</td>
        <td class="center">${escHtml(df.open || "0")}</td>
        <td class="center">${escHtml(df.inProgress || "0")}</td>
        <td class="center">${escHtml(df.reopened || "0")}</td>
        <td class="center">${escHtml(df.closed || "0")}</td>
      </tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Quality Assurance Readiness Release - ${escHtml(d.applicationProject || projectName || "Project")}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: "Times New Roman", Times, Georgia, serif; font-size: 8.5pt; line-height: 1.25; color: #111827; margin: 0; }
    .doc-title { text-align: center; font-size: 12.5pt; font-weight: 700; letter-spacing: 0.4px; margin: 0; text-transform: uppercase; }
    .doc-subtitle { text-align: center; font-size: 9.5pt; font-weight: 600; margin: 1px 0 6px 0; }
    h2 { font-size: 10pt; font-weight: 700; margin: 7px 0 3px 0; color: #111827; }
    .subnote { font-size: 8pt; font-style: italic; margin: 0 0 4px 0; color: #1f2937; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 5px; font-size: 8pt; }
    th, td { border: 1px solid #1f2937; padding: 2.5px 5px; vertical-align: middle; text-align: left; }
    th { background: #f8fafc; font-weight: 700; }
    .info-table td.label { width: 16%; font-weight: 700; background: #ffffff; }
    .info-table td.val { width: 34%; }
    .center { text-align: center; }
    .nowrap { white-space: nowrap; }
    .legend { font-size: 7.5pt; margin: 1px 0 5px 0; color: #1f2937; }
    .page-break { page-break-before: always; break-before: page; }
    .signoff td.sig-space { height: 60px; vertical-align: middle; text-align: center; padding: 4px 6px; }
    .signoff td.sig-name { text-align: center; font-size: 9pt; padding: 4px 6px; }
    .signoff td.sig-role { text-align: center; font-size: 8.5pt; padding: 4px 6px; }
  </style>
</head>
<body>
  <h1 class="doc-title">QUALITY ASSURANCE READINESS RELEASE</h1>
  <div class="doc-subtitle">${escHtml(subtitle)}</div>

  <h2>General Information</h2>
  <table class="info-table">
    <tr>
      <td class="label">Application / Project</td><td class="val">${escHtml(d.applicationProject || projectName || "—")}</td>
      <td class="label">Release / Version</td><td class="val">${escHtml(d.releaseVersion || "—")}</td>
    </tr>
    <tr>
      <td class="label">Jalur / Release Type</td>
      <td class="val">${chkBox(releaseType === "Project Baru/Enhancement")} Project Baru/Enhancement &nbsp; ${chkBox(releaseType === "TRD/CR")} TRD/CR &nbsp; ${chkBox(releaseType === "Adhoc")} Adhoc</td>
      <td class="label">Link project document</td><td class="val">${docLinkHtml}</td>
    </tr>
    <tr>
      <td class="label">Business Owner / PO</td><td class="val">${escHtml(d.businessOwnerPo || "—")}</td>
      <td class="label">BA / PM</td><td class="val">${escHtml(d.baPm || "—")}</td>
    </tr>
    <tr>
      <td class="label">QA PIC</td><td class="val">${escHtml(d.qaPic || "—")}</td>
      <td class="label">Development PIC</td><td class="val">${escHtml(d.developmentPic || "—")}</td>
    </tr>
    <tr>
      <td class="label">Planned Release Date</td><td class="val">${escHtml(d.plannedReleaseDate || "—")}</td>
      <td class="label">Environment</td><td class="val">${escHtml(d.environment || "—")}</td>
    </tr>
  </table>

  <h2>QA Readiness Checklist — Project Baru/Enhancement &amp; TRD/CR</h2>
  <p class="subnote"><strong>Kolom 3 jalur menunjukkan status wajib/kondisional per dokumen (acuan dari Matrix Dokumen). Isi kolom Status &amp; Evidence sesuai jalur yang dipilih di atas. Untuk jalur Adhoc, langsung ke Section F.</strong></p>
  <table>
    <thead>
      <tr>
        <th class="center" style="width:28px;">No</th>
        <th style="width:125px;">Area</th>
        <th>Checklist</th>
        <th class="center" style="width:92px;">Project Baru / Enhancement</th>
        <th class="center" style="width:76px;">TRD / CR</th>
        <th style="width:118px;">Status (Isi)</th>
        <th style="width:130px;">Evidence / Remarks</th>
      </tr>
    </thead>
    <tbody>${mainRowsHtml}</tbody>
  </table>
  <p class="legend"><strong>Legenda:</strong> Wajib = harus selalu tersedia &middot; Kondisional = tergantung risiko/kompleksitas &middot; (-) = tidak berlaku pada jalur tersebut &middot; P=Pass, F=Fail, N/A=Not Applicable.</p>

  <div class="page-break"></div>

  <h2>Khusus Adhoc</h2>
  <p class="subnote"><strong>Gunakan section ini SEBAGAI PENGGANTI Section B jika Jalur = Adhoc Minor. Tidak perlu mengisi Section Project Checklist, Defect dan Release Decision secara detail — cukup lengkapi checklist ringkas berikut.</strong></p>
  <table>
    <thead>
      <tr>
        <th class="center" style="width:32px;">No</th>
        <th style="width:38%;">Checklist</th>
        <th class="center" style="width:150px;">Status</th>
        <th>Evidence / Remarks</th>
      </tr>
    </thead>
    <tbody>${adhocRowsHtml}</tbody>
  </table>
  <p class="legend"><strong>W* = tidak tercantum wajib di Matrix Dokumen resmi, namun direkomendasikan sebagai kontrol kualitas minimum untuk Adhoc Minor. K = Kondisional sesuai Matrix Dokumen.</strong></p>
  <p style="margin:4px 0 12px 0; font-size:9.5pt;">
    <strong>Keputusan Rilis Adhoc:</strong> &nbsp;
    ${chkBox(d.adhocDecision === "GO")} GO &nbsp;&nbsp;
    ${chkBox(d.adhocDecision === "NO_GO")} NO GO (kembalikan ke Developer)
  </p>

  <h2>C. Defect Summary</h2>
  <p class="subnote"><strong>Berlaku untuk jalur Project Baru/Enhancement dan TRD/CR (mengacu pada status di menu Bugs).</strong></p>
  <table>
    <thead>
      <tr>
        <th style="width:20%;">Severity</th>
        <th class="center" style="width:16%;">Total</th>
        <th class="center" style="width:16%;">Open</th>
        <th class="center" style="width:16%;">In Progress</th>
        <th class="center" style="width:16%;">Reopened</th>
        <th class="center" style="width:16%;">Closed</th>
      </tr>
    </thead>
    <tbody>${defectRowsHtml}</tbody>
  </table>

  <h2>D. Release Decision</h2>
  <p class="subnote"><strong>Berlaku untuk jalur Project Baru/Enhancement dan TRD/CR. Untuk Adhoc Minor, keputusan cukup di Section F.</strong></p>
  <table>
    <tr><td style="width:34%;"><strong>${chkBox(d.releaseDecision === "GO")} &nbsp;GO – Ready for Release</strong></td><td>Mandatory criteria terpenuhi dan tidak ada blocker.</td></tr>
    <tr><td><strong>${chkBox(d.releaseDecision === "CONDITIONAL_GO")} &nbsp;CONDITIONAL GO – Risk Acceptance</strong></td><td>Outstanding issue dianalisis &amp; mendapat risk acceptance.${d.conditionalRiskNote ? `<br/><em>Note: ${escHtml(d.conditionalRiskNote)}</em>` : ""}</td></tr>
    <tr><td><strong>${chkBox(d.releaseDecision === "NO_GO")} &nbsp;NO GO – Not Ready for Release</strong></td><td>Defect, risiko, atau readiness criteria belum terpenuhi.</td></tr>
  </table>

  <div class="page-break"></div>

  <h2>G. Note</h2>
  <table>
    <thead><tr><th>Catatan Quality Assurance</th></tr></thead>
    <tbody><tr><td style="height:64px; vertical-align:top;">${d.qaNote ? escHtml(d.qaNote).replaceAll("\n", "<br/>") : "&nbsp;"}</td></tr></tbody>
  </table>

  <h2>H. Approval / Sign-Off</h2>
  <p class="subnote"><strong>Untuk jalur Adhoc Minor, cukup sign-off Pelaksana Testing dan QA Lead (Mengetahui bersifat opsional).</strong></p>
  <table class="signoff">
    <thead>
      <tr>
        <th style="width:33.3%;">Pelaksana Testing</th>
        <th style="width:33.3%;">Menyetujui</th>
        <th style="width:33.4%;">Mengetahui</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td class="sig-space">${renderSigImg(steps, "pelaksana", 56, 50)}</td>
        <td class="sig-space">${renderSigImg(steps, "menyetujui", 56, 50)}</td>
        <td class="sig-space">${renderSigImg(steps, "mengetahui", 56, 50)}</td>
      </tr>
      <tr>
        <td class="sig-name">( ${escHtml(signedName(steps, "pelaksana", signOff.pelaksanaName) || "____________________")} )</td>
        <td class="sig-name">( ${escHtml(signedName(steps, "menyetujui", signOff.menyetujuiName) || "____________________")} )</td>
        <td class="sig-name">( ${escHtml(signedName(steps, "mengetahui", signOff.mengetahuiName) || "____________________")} )</td>
      </tr>
      <tr>
        <td class="sig-role">${escHtml(signOff.pelaksanaRole || "QA Member")}</td>
        <td class="sig-role">${escHtml(signOff.menyetujuiRole || "QA Lead")}</td>
        <td class="sig-role">${escHtml(signOff.mengetahuiRole || "QA Dept Head")}</td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;
}

// ── 3. Document Checklist PDF HTML (A4 Portrait) ──

export function buildDocumentChecklistPdfHtml(params: {
  items: Array<Record<string, any>>;
  projectName: string;
  preparedBy: string;
}): string {
  const { items, projectName, preparedBy } = params;
  const mandatoryItems = items.filter((i) => i.isMandatory && i.status !== "Not Applicable");
  const mandatoryReady = mandatoryItems.filter((i) => i.status === "Ready").length;
  const isDeployReady = mandatoryItems.length > 0 && mandatoryReady === mandatoryItems.length;
  const generatedAt = new Date().toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });

  const rowsHtml = items
    .map((item, idx) => {
      const mark = item.status === "Ready" ? "&#9745;" : item.status === "Not Applicable" ? "&#9744; N/A" : "&#9744;";
      const checkedDate = item.checkedAt ? new Date(item.checkedAt).toISOString().slice(0, 10) : "";
      const checkedBy = item.checkedByName
        ? `${item.checkedByName}${checkedDate ? ` (${checkedDate})` : ""}`
        : "—";
      return `<tr>
        <td class="center">${idx + 1}</td>
        <td class="center" style="font-size:12pt;">${mark}</td>
        <td>
          <strong>${escHtml(item.docName)}</strong>
          ${item.notes ? `<div class="note">${escHtml(item.notes)}</div>` : ""}
          ${item.docUrl ? `<div class="url">${escHtml(item.docUrl)}</div>` : ""}
        </td>
        <td>${escHtml(item.category)}</td>
        <td class="center">${item.isMandatory ? "<strong>Mandatory</strong>" : "Optional"}</td>
        <td>${escHtml(item.status)}</td>
        <td>${escHtml(item.picName || "—")}</td>
        <td>${escHtml(checkedBy)}</td>
      </tr>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Komite Deploy Document Checklist - ${escHtml(projectName || "Project")}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 9pt; color: #1e293b; margin: 0; }
    .header { border-bottom: 2.5px solid #2b4c7e; padding-bottom: 10px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end; }
    .title { font-size: 14pt; font-weight: 700; color: #1e3a5f; margin: 0 0 3px 0; }
    .sub { font-size: 9pt; color: #475569; margin: 0; }
    .badge { padding: 4px 10px; border-radius: 4px; font-weight: 700; font-size: 9pt; }
    .ready { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
    .pending { background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; }
    .meta { display: flex; gap: 20px; font-size: 8.5pt; color: #475569; margin-bottom: 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 8pt; }
    th { background: #2b4c7e; color: #ffffff; padding: 6px; text-align: left; font-weight: 700; }
    td { border: 1px solid #cbd5e1; padding: 5px 6px; vertical-align: top; }
    tr:nth-child(even) td { background: #f8fafc; }
    .center { text-align: center; }
    .note { font-size: 7.5pt; color: #475569; margin-top: 2px; }
    .url { font-size: 7.5pt; color: #2563eb; margin-top: 2px; word-break: break-all; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="title">KOMITE DEPLOY — DOCUMENT READINESS CHECKLIST</h1>
      <p class="sub">Project: <strong>${escHtml(projectName || "Project")}</strong></p>
    </div>
    <span class="badge ${isDeployReady ? "ready" : "pending"}">
      ${isDeployReady ? "DEPLOY READY" : "IN PROGRESS"} (${mandatoryReady}/${mandatoryItems.length} Mandatory Ready)
    </span>
  </div>
  <div class="meta">
    <span><strong>Prepared by:</strong> ${escHtml(preparedBy || "QA Team")}</span>
    <span><strong>Generated at:</strong> ${escHtml(generatedAt)}</span>
    <span><strong>Total Documents:</strong> ${items.length}</span>
  </div>
  <table>
    <thead>
      <tr>
        <th class="center" style="width:28px;">No</th>
        <th class="center" style="width:44px;">Check</th>
        <th>Document Name &amp; Link</th>
        <th style="width:110px;">Category</th>
        <th class="center" style="width:74px;">Type</th>
        <th style="width:78px;">Status</th>
        <th style="width:95px;">PIC</th>
        <th style="width:115px;">Checked By</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`;
}

// ── 4. QA Test Plan PDF HTML (A4 Portrait) ──

export function buildQaTestPlanPdfHtml(
  rawData: Record<string, unknown>,
  planName: string,
  targetRelease: string,
  steps: SignatureStepForPdf[]
): string {
  const d = rawData ?? {};
  const scope = (d.scope && typeof d.scope === "object" ? d.scope : {}) as Record<string, unknown>;
  const env = (d.environment && typeof d.environment === "object" ? d.environment : {}) as Record<string, unknown>;
  const approach = (d.approach && typeof d.approach === "object" ? d.approach : {}) as Record<string, unknown>;
  const signOff = (d.signOff && typeof d.signOff === "object" ? d.signOff : {}) as Record<string, unknown>;

  const arr = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  const txTypes = arr(scope.transactionTypes);
  const areaChecks = arr(scope.areaChecks);
  const brinesiaFe = arr(scope.brinesiaFrontend);
  const brinesiaBe = arr(scope.brinesiaBackend);
  const brinsappFe = arr(scope.brinsappFrontend);
  const brinsappBe = arr(scope.brinsappBackend);
  const coreSystem = arr(scope.coreSystem);
  const dataEngineer = arr(scope.dataEngineer);
  const testingTypes = arr(d.testingTypes);
  const deliverables = arr(d.deliverables);
  const entryCriteria = arr(d.entryCriteria);
  const exitCriteria = arr(d.exitCriteria);
  const resources = Array.isArray(d.resources) ? (d.resources as Array<Record<string, unknown>>) : [];
  const schedule = Array.isArray(d.schedule) ? (d.schedule as Array<Record<string, unknown>>) : [];

  const chk = (checked: boolean, label: string) =>
    `<span class="chk">${checked ? "&#9745;" : "&#9744;"} ${escHtml(label)}</span>`;

  const testingTypeOptions = [
    "Smoke",
    "SIT / Integration",
    "E2E Testing",
    "Regression",
    "API",
    "Database",
    "Performance",
    "UAT",
    "Post-Deployment Validation"
  ];
  const deliverableOptions = [
    "Test Plan",
    "Test Scenario / Test Case",
    "Evidence Testing",
    "Defect List",
    "Regression Result",
    "Test Summary Report",
    "QA Sign-off / Release Recommendation"
  ];
  const entryOptions = [
    "Requirement & scope clear",
    "Build & environment ready",
    "Account/data/dependency ready",
    "PIC terkait available"
  ];
  const exitOptions = [
    "Scope/priority test completed",
    "No open Critical/High tanpa risk acceptance",
    "Regression/evidence completed (jika diperlukan)",
    "QA release recommendation issued"
  ];

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>FORM QA TEST PLAN - ${escHtml(d.projectModuleName || planName)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 10px; color: #111827; margin: 0; line-height: 1.38; }
    .header-title { text-align: center; font-weight: 700; color: #1f4e79; font-size: 12px; letter-spacing: 0.4px; margin-bottom: 4px; }
    .header-sub { text-align: center; font-weight: 700; color: #1f4e79; font-size: 13px; margin-bottom: 10px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
    th, td { border: 1px solid #374151; padding: 4px 6px; vertical-align: top; text-align: left; }
    th.navy { background: #3b6998; color: #ffffff; font-weight: 700; font-size: 10px; }
    td.label-bg { background: #d9e2ec; font-weight: 700; color: #1f4e79; width: 18%; }
    .section-title { font-weight: 700; color: #1f4e79; font-size: 10.5px; margin: 10px 0 4px; }
    .chk { display: inline-block; margin-right: 12px; white-space: nowrap; }
    .sub-block { margin: 4px 0 2px 14px; }
    .sub-indent { margin: 2px 0 2px 24px; }
    .page-break { page-break-before: always; break-before: page; }
    .sign-table td { text-align: center; padding: 8px 10px; height: 108px; vertical-align: middle; }
    .sign-role { font-weight: 700; margin-bottom: 4px; }
    .sign-name { font-weight: 700; }
    .sign-title { font-size: 9.5px; color: #374151; }
    .sev-crit { background: #dbeafe; font-weight: 700; color: #1e3a8a; text-align: center; }
    .sev-high { background: #e0f2fe; font-weight: 700; color: #1e40af; text-align: center; }
    .sev-med { background: #eff6ff; font-weight: 700; color: #1d4ed8; text-align: center; }
    .sev-low { background: #f8fafc; font-weight: 700; color: #334155; text-align: center; }
  </style>
</head>
<body>
  <div class="header-title">FORM QA TEST PLAN</div>
  <div class="header-sub">Project / Change Request / Adhoc / Hotfix</div>
  <table>
    <tr><td class="label-bg">Nama Project / Modul</td><td colspan="3">${escHtml(d.projectModuleName || planName)}</td></tr>
    <tr>
      <td class="label-bg">Jenis</td>
      <td>${chk(d.jenis === "Project Baru", "Project Baru")} ${chk(d.jenis === "Adhoc/CR", "Adhoc/CR")} ${chk(d.jenis === "Hotfix", "Hotfix")}</td>
      <td class="label-bg">PIC QA</td><td>${escHtml(d.picQa || "")}</td>
    </tr>
    <tr>
      <td class="label-bg">PIC Development</td><td>${escHtml(d.picDevelopment || "")}</td>
      <td class="label-bg">PIC BA / Product Owner</td><td>${escHtml(d.picBaPo || "")}</td>
    </tr>
    <tr>
      <td class="label-bg">Tanggal Test Plan</td><td>${escHtml(d.planDate || "")}</td>
      <td class="label-bg">Target Release</td><td>${escHtml(d.targetRelease || targetRelease || "")}</td>
    </tr>
  </table>

  <div class="section-title">A. TEST SCOPE</div>
  <table>
    <thead><tr><th class="navy" style="width: 22%">Area</th><th class="navy">Detail</th></tr></thead>
    <tbody>
      <tr>
        <td style="font-weight:700">In Scope</td>
        <td>
          <div><strong>Jenis Transaksi:</strong><br/>${chk(txTypes.includes("Transaksional"), "Transaksional")} ${chk(txTypes.includes("Non-Transaksional"), "Non-Transaksional")}</div>
          <div style="margin-top:4px"><strong>Area Pengujian:</strong><br/>${chk(areaChecks.includes("Brinesia"), "Brinesia")} ${chk(areaChecks.includes("Brinsapp"), "Brinsapp")} ${chk(areaChecks.includes("Core System"), "Core System")} ${chk(areaChecks.includes("Data"), "Data")}</div>
          <div style="margin-top:4px">${chk(areaChecks.includes("Brinesia"), "Jika Brinesia:")}
            <div class="sub-block">Frontend (Website):<br/>
              <div class="sub-indent">${chk(brinesiaFe.includes("BRINESIA UWREAS"), "BRINESIA UWREAS")} ${chk(brinesiaFe.includes("BRINESIA Cabang"), "BRINESIA Cabang")} ${chk(Boolean(scope.brinesiaFrontendOther), String(scope.brinesiaFrontendOther || "...."))}</div>
              Backend:<br/>
              <div class="sub-indent">${chk(brinesiaBe.includes("Melalui Middleware"), "Melalui Middleware")} ${chk(brinesiaBe.includes("Proses Backend Brinesia (tanpa middleware)"), "Proses Backend Brinesia (tanpa middleware)")}</div>
            </div>
          </div>
          <div style="margin-top:4px">${chk(areaChecks.includes("Brinsapp"), "Jika Brinsapp:")}
            <div class="sub-block">Frontend (Website/Aplikasi):<br/>
              <div class="sub-indent">${chk(brinsappFe.includes("Brinsurf"), "Brinsurf")} ${chk(brinsappFe.includes("E-office"), "E-office")} ${chk(Boolean(scope.brinsappFrontendOther), String(scope.brinsappFrontendOther || "...."))}</div>
              Backend:<br/>
              <div class="sub-indent">${chk(brinsappBe.includes("Melalui Middleware"), "Melalui Middleware")} ${chk(brinsappBe.includes("Proses Backend Brinsapp (tanpa middleware)"), "Proses Backend Brinsapp (tanpa middleware)")}</div>
            </div>
          </div>
          <div style="margin-top:4px">${chk(areaChecks.includes("Core System"), "Jika Core System:")}
            <div class="sub-indent">${chk(coreSystem.includes("Claim"), "Claim")} ${chk(coreSystem.includes("Policy Processing"), "Policy Processing")} ${chk(coreSystem.includes("Reasuransi"), "Reasuransi")}<br/>${chk(coreSystem.includes("Finance"), "Finance")} ${chk(coreSystem.includes("Upload"), "Upload")} ${chk(coreSystem.includes("Master Data"), "Master Data")}</div>
          </div>
          <div style="margin-top:4px">${chk(areaChecks.includes("Data"), "Jika Data:")}
            <div class="sub-block">Data Engineer:
              <div class="sub-indent">${chk(dataEngineer.includes("Validasi Matching Data"), "Validasi Matching Data")} ${chk(dataEngineer.includes("Functional Application"), "Functional Application")} ${chk(dataEngineer.includes("Performance Test"), "Performance Test")}<br/>${chk(dataEngineer.includes("Load Test"), "Load Test")} ${chk(dataEngineer.includes("Job Ingestion"), "Job Ingestion")}</div>
            </div>
          </div>
        </td>
      </tr>
      <tr><td style="font-weight:700">Out of Scope</td><td>${escHtml(scope.outOfScope || "")}</td></tr>
      <tr><td style="font-weight:700">Impacted Module / Area</td><td>${escHtml(scope.impactedModule || "")}</td></tr>
      <tr><td style="font-weight:700">Dependency / Integration</td><td>${escHtml(scope.dependencyIntegration || "")}</td></tr>
    </tbody>
  </table>

  <div class="section-title">B. TESTING TYPE</div>
  <div style="margin-bottom:8px">${testingTypeOptions.map((t) => chk(testingTypes.includes(t), t)).join(" ")} ${chk(Boolean(d.testingTypeOther), `Other: ${d.testingTypeOther || "__________________"}`)}</div>

  <div class="section-title">C. TEST DELIVERABLES</div>
  <div style="margin-bottom:8px">${deliverableOptions.map((del) => chk(deliverables.includes(del), del)).join(" ")} ${chk(Boolean(d.deliverableOther), `Other: ${d.deliverableOther || "__________________"}`)}</div>

  <div class="section-title">D. TEST ENVIRONMENT &amp; TEST DATA</div>
  <table>
    <thead><tr><th class="navy" style="width: 28%">Item</th><th class="navy">Detail</th></tr></thead>
    <tbody>
      <tr><td style="font-weight:700">Environment / Build</td><td>${escHtml(env.envBuild || "")}</td></tr>
      <tr><td style="font-weight:700">Test Account &amp; Data</td><td>${escHtml(env.testAccountData || "")}</td></tr>
      <tr><td style="font-weight:700">Dependency</td><td>${escHtml(env.dependency || "")}</td></tr>
      <tr><td style="font-weight:700">Notes</td><td>${escHtml(env.notes || "")}</td></tr>
    </tbody>
  </table>

  <div class="page-break"></div>
  <div class="header-title">FORM QA TEST PLAN</div>
  <div class="section-title">E. TEST APPROACH</div>
  <table>
    <thead><tr><th class="navy" style="width: 28%">Approach</th><th class="navy">Plan / Notes</th></tr></thead>
    <tbody>
      <tr><td style="font-weight:700">Scenario Coverage</td><td>${escHtml(approach.scenarioCoverage || "")}</td></tr>
      <tr><td style="font-weight:700">Regression</td><td>${escHtml(approach.regression || "")}</td></tr>
      <tr><td style="font-weight:700">Additional</td><td>${escHtml(approach.additional || "")}</td></tr>
    </tbody>
  </table>

  <div class="section-title">F. RESOURCE &amp; RESPONSIBILITY</div>
  <table>
    <thead><tr><th class="navy" style="width: 24%">Role</th><th class="navy" style="width: 30%">Nama</th><th class="navy">Responsibility</th></tr></thead>
    <tbody>${resources.map((r) => `<tr><td style="font-weight:700">${escHtml(r.role)}</td><td>${escHtml(r.nama)}</td><td>${escHtml(r.responsibility)}</td></tr>`).join("")}</tbody>
  </table>

  <div class="section-title">G. TESTING SCHEDULE</div>
  <table>
    <thead><tr><th class="navy" style="width: 26%">Activity</th><th class="navy" style="width: 16%">Start</th><th class="navy" style="width: 16%">End</th><th class="navy" style="width: 22%">PIC</th><th class="navy" style="width: 20%">Status</th></tr></thead>
    <tbody>${schedule.map((s) => `<tr><td style="font-weight:700">${escHtml(s.activity)}</td><td>${escHtml(s.start)}</td><td>${escHtml(s.end)}</td><td>${escHtml(s.pic)}</td><td>${escHtml(s.status)}</td></tr>`).join("")}</tbody>
  </table>

  <div class="section-title">F. Entry &amp; Exit Criteria</div>
  <table>
    <thead><tr><th class="navy" style="width: 50%">Entry Criteria</th><th class="navy" style="width: 50%">Exit Criteria</th></tr></thead>
    <tbody>${[0, 1, 2, 3].map((i) => `<tr><td>${chk(entryCriteria.includes(entryOptions[i]), entryOptions[i])}</td><td>${chk(exitCriteria.includes(exitOptions[i]), exitOptions[i])}</td></tr>`).join("")}</tbody>
  </table>

  <div class="section-title">H. Defect Severity Reference</div>
  <table>
    <thead><tr><th class="navy" style="width: 18%">Severity</th><th class="navy" style="width: 44%">Definition</th><th class="navy">Expected Handling</th></tr></thead>
    <tbody>
      <tr><td class="sev-crit">Critical</td><td>Main flow/system blocked, dampak sangat luas</td><td>Block release / immediate fix</td></tr>
      <tr><td class="sev-high">High</td><td>Fungsi utama gagal, dampak signifikan</td><td>Fix before release atau risk acceptance</td></tr>
      <tr><td class="sev-med">Medium</td><td>Dampak terbatas, ada workaround</td><td>Fix sesuai prioritas</td></tr>
      <tr><td class="sev-low">Low</td><td>Minor/kosmetik, dampak kecil</td><td>Bisa dijadwalkan</td></tr>
    </tbody>
  </table>

  <div class="page-break"></div>
  <div class="header-title">FORM QA TEST PLAN</div>
  <div style="text-align:center; margin: 4px 0 12px;">${escHtml(signOff.cityDate || "")}</div>

  <table class="sign-table">
    <tr>
      <td style="width:33.33%"><div class="sign-role">Pembuat,</div>${renderSigImg(steps, "maker", 54, 48)}<div class="sign-name">${escHtml(signedName(steps, "maker", signOff.makerName))}</div><div class="sign-title">${escHtml(signOff.makerRole || "")}</div></td>
      <td style="width:33.33%"><div class="sign-role">Mengetahui,</div>${renderSigImg(steps, "reviewer1", 54, 48)}<div class="sign-name">${escHtml(signedName(steps, "reviewer1", signOff.reviewer1Name))}</div><div class="sign-title">${escHtml(signOff.reviewer1Role || "")}</div></td>
      <td style="width:33.33%"><div class="sign-role">Mengetahui,</div>${renderSigImg(steps, "reviewer2", 54, 48)}<div class="sign-name">${escHtml(signedName(steps, "reviewer2", signOff.reviewer2Name))}</div><div class="sign-title">${escHtml(signOff.reviewer2Role || "")}</div></td>
    </tr>
  </table>
  <table class="sign-table" style="margin-top:-11px">
    <tr>
      <td style="width:50%"><div class="sign-role">Disetujui,</div><div style="height:54px;"></div><div class="sign-name">${escHtml(signOff.approver1Name || "")}</div><div class="sign-title">${escHtml(signOff.approver1Role || "")}</div></td>
      <td style="width:50%"><div class="sign-role">Disetujui,</div><div style="height:54px;"></div><div class="sign-name">${escHtml(signOff.approver2Name || "")}</div><div class="sign-title">${escHtml(signOff.approver2Role || "")}</div></td>
    </tr>
  </table>
</body>
</html>`;
}

// ── 5. Test Suite Test Cases PDF HTML (A4 Landscape) ──

export interface TestSuitePdfCaseItem {
  externalId: string;
  title: string;
  moduleName?: string;
  preconditions: string;
  testData?: string;
  steps: Array<{ action: string; expectedResult: string }>;
  priority: string;
  type: string;
  status: string;
  automationStatus: string;
  actualResult?: string;
  executionResult?: string;
  defectLinks?: string[];
  evidence?: string;
  notes?: string;
}

function formatSignatureDateLabel(raw: string | null | undefined): string {
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export type TestScenarioTemplateKey = "smoke" | "internal" | "uat" | "regression" | "deployment";

export const TEST_SCENARIO_TEMPLATES: Record<
  TestScenarioTemplateKey,
  { label: string; title: string; subtitle: string }
> = {
  smoke: {
    label: "Smoke Test",
    title: "QA SMOKE TEST SCENARIO",
    subtitle: "Validasi fungsi utama / critical flow sebelum testing dilanjutkan",
  },
  internal: {
    label: "Internal Test",
    title: "QA INTERNAL TEST SCENARIO",
    subtitle: "Validasi menyeluruh fungsi, flow, integrasi, dan end-to-end pada modul yang dikembangkan sesuai scope development.",
  },
  uat: {
    label: "User Acceptance Testing (UAT)",
    title: "QA USER ACCEPTANCE TESTING (UAT) SCENARIO",
    subtitle: "Validasi business process dan acceptance terhadap requirement/user need",
  },
  regression: {
    label: "Regression Test",
    title: "QA REGRESSION TEST SCENARIO",
    subtitle: "Validasi existing function/impacted area setelah perubahan atau fixing",
  },
  deployment: {
    label: "Deployment Test",
    title: "QA DEPLOYMENT TEST SCENARIO",
    subtitle: "Validasi fungsi utama dan impacted area setelah deployment.",
  },
};

export function resolveTestScenarioTemplate(rawType?: string, suiteName?: string): {
  key: TestScenarioTemplateKey;
  label: string;
  title: string;
  subtitle: string;
} {
  const matchFrom = (text: string): TestScenarioTemplateKey | null => {
    const t = text.trim().toLowerCase();
    if (!t) return null;
    if (/\b(uat|user\s*acceptance)\b/.test(t)) return "uat";
    if (/\b(deploy|deployment|post[- ]?deploy)\b/.test(t)) return "deployment";
    if (/\b(regression|regresi)\b/.test(t)) return "regression";
    if (/\b(internal)\b/.test(t)) return "internal";
    if (/\b(smoke)\b/.test(t)) return "smoke";
    return null;
  };
  const key = matchFrom(String(rawType || "")) ?? matchFrom(String(suiteName || "")) ?? "smoke";
  return { key, ...TEST_SCENARIO_TEMPLATES[key] };
}

function resultBadgeMeta(raw: string | undefined): { label: string; cls: string } {
  const norm = String(raw || "").trim().toLowerCase();
  if (norm === "passed" || norm === "pass") return { label: "Passed", cls: "res-pass" };
  if (norm === "failed" || norm === "fail") return { label: "Failed", cls: "res-fail" };
  if (norm === "blocked") return { label: "Blocked", cls: "res-blocked" };
  if (norm === "retest") return { label: "Retest", cls: "res-retest" };
  if (norm === "skipped") return { label: "Skipped", cls: "res-skipped" };
  return { label: "Not Run", cls: "res-notrun" };
}

const PDF_LONG_TEXT_LIMIT = 900;

function formatLongCellHtml(raw: string | undefined): string {
  const text = String(raw || "").trim();
  if (!text) return "";
  const isTruncated = text.length > PDF_LONG_TEXT_LIMIT;
  const display = isTruncated ? text.slice(0, PDF_LONG_TEXT_LIMIT).trimEnd() : text;
  const looksLikePayload = /\{\s*"/.test(display) || /\[\s*\{/.test(display) || /https?:\/\/\S{40,}/.test(display);
  const bodyHtml = escHtml(display);
  const suffix = isTruncated
    ? `<div class="trunc-note">… (+ ${text.length - PDF_LONG_TEXT_LIMIT} karakter, lihat lengkap di RuangQA)</div>`
    : "";
  if (looksLikePayload) {
    return `<div class="payload-box">${bodyHtml}</div>${suffix}`;
  }
  return `<div class="pre-text">${bodyHtml}</div>${suffix}`;
}

export function buildTestSuiteCasesPdfHtml(opts: {
  projectName: string;
  suiteName: string;
  exportedAtLabel: string;
  selectionNote?: string;
  includePo?: boolean;
  poName?: string;
  environment?: string;
  buildVersion?: string;
  testingType?: string;
  testDateLabel?: string;
  referenceBrd?: string;
  defectCounts?: { critical: number; high: number; medium: number; low: number };
  cases: TestSuitePdfCaseItem[];
  steps: SignatureStepForPdf[];
}): string {
  const {
    projectName,
    suiteName,
    exportedAtLabel,
    selectionNote,
    includePo,
    poName,
    environment,
    buildVersion,
    testingType,
    testDateLabel,
    referenceBrd,
    defectCounts,
    cases,
    steps,
  } = opts;

  const pembuatStep = steps.find((s) => s.slotKey === "pembuat" && s.status === "signed");
  const mengetahuiStep = steps.find((s) => s.slotKey === "mengetahui" && s.status === "signed");
  const pembuatName = signedName(steps, "pembuat", "");
  const mengetahuiName = signedName(steps, "mengetahui", "");
  const pembuatDate = formatSignatureDateLabel(pembuatStep?.signedAt);
  const mengetahuiDate = formatSignatureDateLabel(mengetahuiStep?.signedAt);
  const showPoSlot = Boolean(includePo || poName?.trim());
  const signColWidth = showPoSlot ? "33.33%" : "50%";

  let passedCount = 0;
  let failedCount = 0;
  let blockedCount = 0;
  let notRunCount = 0;
  for (const tc of cases) {
    const res = resultBadgeMeta(tc.executionResult).label;
    if (res === "Passed") passedCount += 1;
    else if (res === "Failed") failedCount += 1;
    else if (res === "Blocked" || res === "Retest") blockedCount += 1;
    else notRunCount += 1;
  }
  const totalCount = cases.length;
  const executedCount = passedCount + failedCount + blockedCount;
  const progressPct = totalCount > 0 ? Math.round((executedCount / totalCount) * 100) : 0;
  const passRatePct = executedCount > 0 ? Math.round((passedCount / executedCount) * 100) : 0;

  const criticalCount = defectCounts?.critical ?? 0;
  const highCount = defectCounts?.high ?? 0;
  const mediumCount = defectCounts?.medium ?? 0;
  const lowCount = defectCounts?.low ?? 0;
  const totalDefects = criticalCount + highCount + mediumCount + lowCount;

  const rowsHtml =
    cases.length > 0
      ? cases
          .map((tc, idx) => {
            const actionLines =
              tc.steps.length > 0
                ? `<ol class="cell-list">${tc.steps
                    .map((st) => `<li>${formatLongCellHtml(st.action || "-")}</li>`)
                    .join("")}</ol>`
                : `<span class="muted">-</span>`;
            const expectedItems = tc.steps.map((st) => st.expectedResult).filter(Boolean);
            const expectedHtml =
              expectedItems.length > 1
                ? `<ol class="cell-list">${expectedItems.map((ex) => `<li>${formatLongCellHtml(ex)}</li>`).join("")}</ol>`
                : expectedItems.length === 1
                  ? formatLongCellHtml(expectedItems[0])
                  : `<span class="muted">-</span>`;
            const badge = resultBadgeMeta(tc.executionResult);
            const defectText =
              tc.defectLinks && tc.defectLinks.length > 0
                ? tc.defectLinks.map((d) => escHtml(d)).join("<br/>")
                : "";
            return `<tr>
              <td class="center num">${idx + 1}</td>
              <td>${escHtml(tc.moduleName || suiteName)}</td>
              <td class="strong">${escHtml(tc.title || "-")}</td>
              <td class="id-cell">${escHtml(tc.externalId || "-")}</td>
              <td>${tc.preconditions ? formatLongCellHtml(tc.preconditions) : ""}</td>
              <td>${tc.testData ? formatLongCellHtml(tc.testData) : ""}</td>
              <td>${actionLines}</td>
              <td class="center">${escHtml(tc.type || "Positive")}</td>
              <td>${expectedHtml}</td>
              <td>${tc.actualResult ? formatLongCellHtml(tc.actualResult) : ""}</td>
              <td class="center"><span class="res-badge ${badge.cls}">${badge.label}</span></td>
              <td class="id-cell">${defectText}</td>
              <td>${tc.evidence ? escHtml(tc.evidence) : ""}</td>
              <td>${tc.notes ? escHtml(tc.notes) : ""}</td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="14" class="empty-row">Tidak ada test case pada suite / filter ini.</td></tr>`;

  const scenarioTemplate = resolveTestScenarioTemplate(testingType, suiteName);
  const bannerTitle = scenarioTemplate.title;
  const bannerSubtitle = scenarioTemplate.subtitle;

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>${escHtml(bannerTitle)} - ${escHtml(suiteName)}</title>
  <style>
    @page { size: A4 landscape; margin: 8mm 7mm 11mm 7mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 7pt;
      line-height: 1.32;
      color: #0f172a;
      background: #ffffff;
    }
    .banner {
      background: #1b365d;
      color: #ffffff;
      text-align: center;
      padding: 8px 14px 7px;
      border: 1px solid #132844;
    }
    .banner-title {
      font-size: 11.5pt;
      font-weight: 700;
      letter-spacing: 0.04em;
      line-height: 1.2;
    }
    .banner-sub {
      margin-top: 2px;
      font-size: 7.2pt;
      font-style: italic;
      color: #dbeafe;
    }
    .top-grid {
      display: table;
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      margin-top: 6px;
      margin-bottom: 7px;
    }
    .top-col-meta {
      display: table-cell;
      width: 56%;
      vertical-align: top;
      padding-right: 6px;
    }
    .top-col-status {
      display: table-cell;
      width: 22%;
      vertical-align: top;
      padding-right: 6px;
    }
    .top-col-defect {
      display: table-cell;
      width: 22%;
      vertical-align: top;
    }
    table.kv-table,
    table.summary-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }
    table.kv-table td {
      border: 1px solid #cbd5e1;
      padding: 3.5px 6px;
      font-size: 6.7pt;
      vertical-align: middle;
      overflow-wrap: break-word;
    }
    table.kv-table td.k {
      background: #f1f5f9;
      font-weight: 700;
      color: #1e293b;
      width: 21%;
    }
    table.kv-table td.v {
      background: #ffffff;
      color: #0f172a;
      width: 29%;
    }
    table.summary-table th {
      background: #1b365d;
      color: #ffffff;
      border: 1px solid #132844;
      padding: 3.5px 5px;
      font-size: 6.4pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      text-align: left;
    }
    table.summary-table th.num,
    table.summary-table td.num {
      text-align: center;
      font-variant-numeric: tabular-nums;
    }
    table.summary-table td {
      border: 1px solid #cbd5e1;
      padding: 3px 5px;
      font-size: 6.6pt;
      background: #ffffff;
    }
    table.summary-table td.lbl {
      font-weight: 600;
      color: #1e293b;
    }
    table.summary-table td.metric-hi {
      background: #f1f5f9;
      font-weight: 700;
    }
    table.tc-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: 6.4pt;
    }
    table.tc-table thead { display: table-header-group; }
    table.tc-table tr { break-inside: auto; page-break-inside: auto; }
    .pre-text { white-space: pre-wrap; overflow-wrap: anywhere; }
    .payload-box {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 5.5pt;
      line-height: 1.28;
      white-space: pre-wrap;
      word-break: break-all;
      overflow-wrap: anywhere;
      background: #f1f5f9;
      border: 1px solid #e2e8f0;
      border-radius: 2px;
      padding: 2.5px 3.5px;
      margin-top: 1px;
      color: #0f172a;
    }
    .trunc-note {
      margin-top: 2px;
      font-size: 5.4pt;
      font-style: italic;
      color: #64748b;
    }
    table.tc-table th {
      background: #1b365d;
      color: #ffffff;
      border: 1px solid #132844;
      padding: 5px 4px;
      font-size: 6.2pt;
      font-weight: 700;
      text-align: left;
      vertical-align: middle;
      line-height: 1.2;
      overflow-wrap: break-word;
    }
    table.tc-table th.center { text-align: center; }
    table.tc-table td {
      border: 1px solid #cbd5e1;
      padding: 4.5px 4px;
      vertical-align: top;
      overflow-wrap: break-word;
      word-break: break-word;
    }
    table.tc-table tbody tr:nth-child(even) td { background: #f8fafc; }
    table.tc-table td.center { text-align: center; }
    table.tc-table td.num {
      font-variant-numeric: tabular-nums;
      color: #475569;
      font-weight: 600;
    }
    table.tc-table td.strong { font-weight: 600; color: #0f172a; }
    table.tc-table td.id-cell {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 5.9pt;
      color: #334155;
    }
    .cell-list { margin: 0; padding-left: 11px; }
    .cell-list li { margin-bottom: 1.5px; }
    .cell-list li:last-child { margin-bottom: 0; }
    .muted { color: #94a3b8; }
    .empty-row { text-align: center; padding: 16px !important; color: #64748b; }
    .res-badge {
      display: inline-block;
      padding: 1.5px 5px;
      border-radius: 3px;
      font-size: 5.9pt;
      font-weight: 700;
      white-space: nowrap;
      border: 1px solid transparent;
    }
    .res-pass { background: #dcfce7; color: #166534; border-color: #86efac; }
    .res-fail { background: #fee2e2; color: #991b1b; border-color: #fca5a5; }
    .res-blocked { background: #fef3c7; color: #92400e; border-color: #fcd34d; }
    .res-retest { background: #e0f2fe; color: #075985; border-color: #7dd3fc; }
    .res-skipped { background: #f1f5f9; color: #475569; border-color: #cbd5e1; }
    .res-notrun { background: #f1f5f9; color: #475569; border-color: #cbd5e1; }
    .sign-section {
      margin-top: 10px;
      width: ${showPoSlot ? "62%" : "44%"};
      max-width: ${showPoSlot ? "175mm" : "125mm"};
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .sign-banner {
      background: #1b365d;
      color: #ffffff;
      text-align: left;
      padding: 3px 8px;
      font-size: 6.3pt;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      border: 1px solid #132844;
      border-bottom: none;
    }
    table.sign-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }
    table.sign-table th {
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      padding: 4px 8px;
      font-size: 6.8pt;
      font-weight: 700;
      color: #1e293b;
      text-align: center;
    }
    table.sign-table td {
      border: 1px solid #cbd5e1;
      padding: 4px 8px;
      font-size: 6.6pt;
      vertical-align: middle;
      background: #ffffff;
      overflow-wrap: break-word;
    }
    table.sign-table td.sk {
      background: #f8fafc;
      font-weight: 600;
      color: #334155;
      white-space: nowrap;
    }
    .sig-box {
      height: 36px;
      display: flex;
      align-items: center;
      justify-content: flex-start;
    }
  </style>
</head>
<body>
  <div class="banner">
    <div class="banner-title">${escHtml(bannerTitle)}</div>
    <div class="banner-sub">${escHtml(bannerSubtitle)}${selectionNote ? ` · ${escHtml(selectionNote)}` : ""}</div>
  </div>

  <div class="top-grid">
    <div class="top-col-meta">
      <table class="kv-table">
        <tr>
          <td class="k">Project / CR / Adhoc / Hotfix</td>
          <td class="v">${escHtml(projectName)}</td>
          <td class="k">Testing Type</td>
          <td class="v">${escHtml(scenarioTemplate.label)}</td>
        </tr>
        <tr>
          <td class="k">PIC QA</td>
          <td class="v">${escHtml(pembuatName || "-")}</td>
          <td class="k">Test Date</td>
          <td class="v">${escHtml(testDateLabel || exportedAtLabel)}</td>
        </tr>
        <tr>
          <td class="k">Environment</td>
          <td class="v">${escHtml(environment || "-")}</td>
          <td class="k">Reference BRD / CR</td>
          <td class="v">${escHtml(referenceBrd || "-")}</td>
        </tr>
        <tr>
          <td class="k">Application / Module</td>
          <td class="v">${escHtml(suiteName)}</td>
          <td class="k">Reviewer / QA Lead</td>
          <td class="v">${escHtml(mengetahuiName || "-")}</td>
        </tr>
        <tr>
          <td class="k">Build / Version</td>
          <td class="v">${escHtml(buildVersion || "-")}</td>
          <td class="k">Review Date</td>
          <td class="v">${escHtml(mengetahuiDate || "-")}</td>
        </tr>
      </table>
    </div>

    <div class="top-col-status">
      <table class="summary-table">
        <thead>
          <tr>
            <th>Status Summary</th>
            <th class="num" style="width:36%;">Count</th>
          </tr>
        </thead>
        <tbody>
          <tr><td class="lbl">Passed</td><td class="num">${passedCount}</td></tr>
          <tr><td class="lbl">Failed</td><td class="num">${failedCount}</td></tr>
          <tr><td class="lbl">Blocked / Pending</td><td class="num">${blockedCount}</td></tr>
          <tr><td class="lbl">Not Run</td><td class="num">${notRunCount}</td></tr>
          <tr><td class="lbl metric-hi">Execution Progress</td><td class="num metric-hi">${progressPct}%</td></tr>
        </tbody>
      </table>
    </div>

    <div class="top-col-defect">
      <table class="summary-table">
        <thead>
          <tr>
            <th colspan="4">Defect Summary</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="lbl" style="width:34%;">Critical</td><td class="num" style="width:16%;">${criticalCount}</td>
            <td class="lbl" style="width:34%;">High</td><td class="num" style="width:16%;">${highCount}</td>
          </tr>
          <tr>
            <td class="lbl">Medium</td><td class="num">${mediumCount}</td>
            <td class="lbl">Low</td><td class="num">${lowCount}</td>
          </tr>
          <tr>
            <td class="lbl metric-hi">Total Defect</td><td class="num metric-hi">${totalDefects}</td>
            <td class="lbl metric-hi">Pass Rate</td><td class="num metric-hi">${passRatePct}%</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <table class="tc-table">
    <thead>
      <tr>
        <th class="center" style="width:2.3%;">No</th>
        <th style="width:7%;">Module / Menu / Endpoint</th>
        <th style="width:8.5%;">Scenario / Test Case</th>
        <th style="width:7%;">Test Case ID</th>
        <th style="width:6.2%;">Pre-Condition</th>
        <th style="width:6%;">Test Data</th>
        <th style="width:15%;">Test Steps</th>
        <th class="center" style="width:4.2%;">Test Type</th>
        <th style="width:13.5%;">Expected Result</th>
        <th style="width:12%;">Actual Result</th>
        <th class="center" style="width:5%;">Result</th>
        <th style="width:5%;">Defect ID / Link</th>
        <th style="width:4.3%;">Evidence</th>
        <th style="width:4%;">Notes</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="sign-section">
    <div class="sign-banner">Approval / Sign-Off</div>
    <table class="sign-table">
      <thead>
        <tr>
          <th colspan="2" style="width:${signColWidth};">Prepared by</th>
          <th colspan="2" style="width:${signColWidth};">Reviewed by</th>
          ${showPoSlot ? `<th colspan="2" style="width:${signColWidth};">Approved by</th>` : ""}
        </tr>
      </thead>
      <tbody>
        <tr>
          <td class="sk" style="width:${showPoSlot ? "11%" : "16%"};">QA Member</td>
          <td>${escHtml(pembuatName || "-")}</td>
          <td class="sk" style="width:${showPoSlot ? "11%" : "16%"};">QA Lead</td>
          <td>${escHtml(mengetahuiName || "-")}</td>
          ${showPoSlot ? `<td class="sk" style="width:11%;">PO</td><td>${escHtml(poName?.trim() || "-")}</td>` : ""}
        </tr>
        <tr>
          <td class="sk">Name / Sign</td>
          <td><div class="sig-box">${renderSigImg(steps, "pembuat", 32, 32)}</div></td>
          <td class="sk">Name / Sign</td>
          <td><div class="sig-box">${renderSigImg(steps, "mengetahui", 32, 32)}</div></td>
          ${showPoSlot ? `<td class="sk">Name / Sign</td><td><div class="sig-box">&nbsp;</div></td>` : ""}
        </tr>
        <tr>
          <td class="sk">Date</td>
          <td>${escHtml(pembuatDate || "-")}</td>
          <td class="sk">Date</td>
          <td>${escHtml(mengetahuiDate || "-")}</td>
          ${showPoSlot ? `<td class="sk">Date</td><td>-</td>` : ""}
        </tr>
      </tbody>
    </table>
  </div>
</body>
</html>`;
}
