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
    body { font-family: Arial, Helvetica, sans-serif; font-size: 10pt; line-height: 1.4; color: #111827; margin: 0; }
    .header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 22px; gap: 12px; }
    .brand-left { display: flex; align-items: center; gap: 8px; min-width: 155px; }
    .brand-left-text { font-size: 10.5pt; font-weight: 700; line-height: 1.15; color: #111827; }
    .doc-title { text-align: center; font-size: 13.5pt; font-weight: 700; letter-spacing: 0.4px; margin: 0; flex: 1; }
    .brand-right { display: flex; align-items: center; justify-content: flex-end; gap: 6px; min-width: 155px; }
    .section-heading { font-size: 10pt; font-weight: 700; margin: 0 0 6px 26px; text-transform: uppercase; }
    table.assessment { width: 100%; border-collapse: collapse; margin-bottom: 24px; font-size: 9.5pt; }
    table.assessment td { border: 1px solid #111827; padding: 6px 9px; vertical-align: top; }
    table.assessment td.label { width: 33%; font-weight: 700; }
    .city-date { text-align: center; font-family: "Times New Roman", Times, Georgia, serif; font-size: 11.5pt; margin: 28px 0 24px 0; }
    .sig-grid { display: flex; justify-content: space-around; text-align: center; font-family: "Times New Roman", Times, Georgia, serif; font-size: 11pt; margin-top: 8px; }
    .sig-col { width: 42%; }
    .sig-name { font-weight: 700; text-decoration: underline; margin-top: 4px; }
    .sig-role { margin-top: 2px; }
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
  preconditions: string;
  steps: Array<{ action: string; expectedResult: string }>;
  priority: string;
  type: string;
  status: string;
  automationStatus: string;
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

export function buildTestSuiteCasesPdfHtml(opts: {
  projectName: string;
  suiteName: string;
  exportedAtLabel: string;
  selectionNote?: string;
  includePo?: boolean;
  poName?: string;
  cases: TestSuitePdfCaseItem[];
  steps: SignatureStepForPdf[];
}): string {
  const { projectName, suiteName, exportedAtLabel, selectionNote, includePo, poName, cases, steps } = opts;

  const pembuatStep = steps.find((s) => s.slotKey === "pembuat" && s.status === "signed");
  const mengetahuiStep = steps.find((s) => s.slotKey === "mengetahui" && s.status === "signed");

  const pembuatDate = formatSignatureDateLabel(pembuatStep?.signedAt);
  const mengetahuiDate = formatSignatureDateLabel(mengetahuiStep?.signedAt);
  const showPoSlot = Boolean(includePo || poName?.trim());
  const signColWidth = showPoSlot ? "33.33%" : "50%";

  const rowsHtml =
    cases.length > 0
      ? cases
          .map((tc, idx) => {
            const stepsHtml =
              tc.steps.length > 0
                ? `<ol class="step-list">${tc.steps
                    .map(
                      (st) =>
                        `<li><div>${escHtml(st.action || "-")}</div>${
                          st.expectedResult
                            ? `<div class="expected"><span class="expected-lbl">Expected:</span> ${escHtml(st.expectedResult)}</div>`
                            : ""
                        }</li>`
                    )
                    .join("")}</ol>`
                : `<span class="muted">-</span>`;

            const metaLines = [
              tc.priority ? `<div><span class="meta-k">Priority:</span> ${escHtml(tc.priority)}</div>` : "",
              tc.type ? `<div><span class="meta-k">Type:</span> ${escHtml(tc.type)}</div>` : "",
              tc.status ? `<div><span class="meta-k">Status:</span> ${escHtml(tc.status)}</div>` : "",
              tc.automationStatus ? `<div><span class="meta-k">Auto:</span> ${escHtml(tc.automationStatus)}</div>` : "",
            ]
              .filter(Boolean)
              .join("");

            return `<tr>
              <td class="center">${idx + 1}</td>
              <td class="mono">${escHtml(tc.externalId || "-")}</td>
              <td class="title-cell">${escHtml(tc.title || "-")}</td>
              <td class="pre-cell">${tc.preconditions ? escHtml(tc.preconditions) : `<span class="muted">-</span>`}</td>
              <td>${stepsHtml}</td>
              <td class="meta-cell">${metaLines || `<span class="muted">-</span>`}</td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="6" class="empty-row">Tidak ada test case pada scope ini.</td></tr>`;

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Test Cases — ${escHtml(suiteName)}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm 11mm 13mm 11mm; }
    * { box-sizing: border-box; }
    body {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 9px;
      line-height: 1.38;
      color: #111827;
      margin: 0;
    }
    .doc-header {
      border: 1px solid #cbd5e1;
      border-top: 3px solid #1e3a5f;
      border-radius: 4px;
      padding: 9px 12px;
      margin-bottom: 10px;
      background: #f8fafc;
    }
    .doc-title-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 12px;
      margin-bottom: 6px;
    }
    .doc-title {
      font-size: 13px;
      font-weight: 700;
      color: #1e3a5f;
      letter-spacing: 0.3px;
      text-transform: uppercase;
    }
    .doc-badge {
      font-size: 8.5px;
      font-weight: 700;
      color: #1e3a5f;
      background: #e2e8f0;
      padding: 2px 7px;
      border-radius: 3px;
    }
    .meta-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
      font-size: 8.5px;
      color: #334155;
    }
    .meta-item strong { color: #0f172a; }
    table.tc-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }
    table.tc-table thead { display: table-header-group; }
    table.tc-table th {
      background: #1e3a5f;
      color: #ffffff;
      font-weight: 700;
      font-size: 8.5px;
      text-align: left;
      padding: 5px 6px;
      border: 1px solid #1e3a5f;
    }
    table.tc-table th.center, table.tc-table td.center { text-align: center; }
    table.tc-table td {
      border: 1px solid #cbd5e1;
      padding: 5px 6px;
      vertical-align: top;
      word-wrap: break-word;
      overflow-wrap: break-word;
    }
    table.tc-table tbody tr:nth-child(even) td { background: #f8fafc; }
    table.tc-table tbody tr { break-inside: avoid; page-break-inside: avoid; }
    .mono { font-family: "Courier New", monospace; font-weight: 700; color: #1e3a5f; font-size: 8.5px; }
    .title-cell { font-weight: 600; color: #0f172a; }
    .pre-cell { white-space: pre-wrap; color: #334155; }
    .meta-cell { font-size: 8px; line-height: 1.45; }
    .meta-k { color: #64748b; font-weight: 600; }
    .muted { color: #94a3b8; }
    .empty-row { text-align: center; color: #64748b; padding: 18px; }
    ol.step-list {
      margin: 0;
      padding-left: 14px;
    }
    ol.step-list li {
      margin-bottom: 3px;
    }
    ol.step-list li:last-child { margin-bottom: 0; }
    .expected {
      margin-top: 1px;
      color: #0f766e;
      font-size: 8.3px;
    }
    .expected-lbl {
      font-weight: 700;
    }
    .sign-section {
      margin-top: 16px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .sign-section-title {
      font-size: 9px;
      font-weight: 700;
      color: #1e3a5f;
      text-transform: uppercase;
      letter-spacing: 0.3px;
      margin-bottom: 6px;
    }
    table.sign-table {
      width: 100%;
      border-collapse: collapse;
    }
    table.sign-table td {
      border: 1px solid #cbd5e1;
      padding: 8px 12px;
      text-align: center;
      vertical-align: top;
      background: #ffffff;
    }
    .sign-role {
      font-size: 9px;
      font-weight: 700;
      color: #334155;
      margin-bottom: 4px;
    }
    .sign-name {
      font-size: 9.5px;
      font-weight: 700;
      color: #0f172a;
      border-top: 1px solid #94a3b8;
      display: inline-block;
      min-width: 170px;
      padding-top: 3px;
      margin-top: 4px;
    }
    .sign-sub {
      font-size: 8px;
      color: #64748b;
      margin-top: 2px;
    }
  </style>
</head>
<body>
  <div class="doc-header">
    <div class="doc-title-row">
      <div class="doc-title">Test Case Specification — ${escHtml(suiteName)}</div>
      <div class="doc-badge">Total: ${cases.length} Test Case</div>
    </div>
    <div class="meta-grid">
      <div class="meta-item"><strong>Project:</strong> ${escHtml(projectName)}</div>
      <div class="meta-item"><strong>Test Suite:</strong> ${escHtml(suiteName)}</div>
      <div class="meta-item"><strong>Tanggal Export:</strong> ${escHtml(exportedAtLabel)}</div>
      ${selectionNote ? `<div class="meta-item"><strong>Scope:</strong> ${escHtml(selectionNote)}</div>` : ""}
    </div>
  </div>

  <table class="tc-table">
    <thead>
      <tr>
        <th class="center" style="width:32px;">No</th>
        <th style="width:76px;">ID</th>
        <th style="width:165px;">Title</th>
        <th style="width:135px;">Preconditions</th>
        <th>Test Steps &amp; Expected Result</th>
        <th style="width:105px;">Attributes</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="sign-section">
    <div class="sign-section-title">Lembar Pengesahan</div>
    <table class="sign-table">
      <tr>
        <td style="width:${signColWidth}">
          <div class="sign-role">Pembuat (Tester)</div>
          ${renderSigImg(steps, "pembuat", 56, 50)}
          <div class="sign-name">${escHtml(signedName(steps, "pembuat", "________________________"))}</div>
          <div class="sign-sub">${pembuatDate ? `Ditandatangani: ${escHtml(pembuatDate)}` : "Menunggu tanda tangan"}</div>
        </td>
        <td style="width:${signColWidth}">
          <div class="sign-role">Mengetahui / Menyetujui (Lead QA)</div>
          ${renderSigImg(steps, "mengetahui", 56, 50)}
          <div class="sign-name">${escHtml(signedName(steps, "mengetahui", "________________________"))}</div>
          <div class="sign-sub">${mengetahuiDate ? `Ditandatangani: ${escHtml(mengetahuiDate)}` : "Menunggu tanda tangan"}</div>
        </td>
        ${
          showPoSlot
            ? `<td style="width:${signColWidth}">
          <div class="sign-role">Menyetujui (Project Owner)</div>
          <div style="height:56px;">&nbsp;</div>
          <div class="sign-name">${escHtml(poName?.trim() || "________________________")}</div>
          <div class="sign-sub">Tanda tangan manual / e-sign</div>
        </td>`
            : ""
        }
      </tr>
    </table>
  </div>
</body>
</html>`;
}
