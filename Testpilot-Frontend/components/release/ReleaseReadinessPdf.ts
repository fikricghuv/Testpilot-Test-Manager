import type { DocumentSignatureWorkflow } from "@/lib/api";

export type ReleaseType = "Project Baru/Enhancement" | "TRD/CR" | "Adhoc";

export type ChecklistStatus = "P" | "F" | "N/A" | "";

export interface MainChecklistRow {
  no: number;
  area: string;
  checklist: string;
  projectBaruReq: "Wajib" | "Kondisional" | "-";
  trdCrReq: "Wajib" | "Kondisional" | "-";
  status: ChecklistStatus;
  evidenceLabel: string;
  evidenceUrl: string;
}

export interface AdhocChecklistRow {
  no: number;
  checklist: string;
  status: "Pass" | "Fail" | "N/A" | "";
  evidenceRemarks: string;
}

export interface DefectSummaryRow {
  severity: "Critical" | "High" | "Medium" | "Low";
  total: string;
  open: string;
  inProgress: string;
  reopened: string;
  closed: string;
}

export type ReleaseDecisionType = "GO" | "CONDITIONAL_GO" | "NO_GO" | "";

export interface ReleaseReadinessData {
  subtitle: string;
  applicationProject: string;
  releaseVersion: string;
  releaseType: ReleaseType;
  linkProjectDocLabel: string;
  linkProjectDocUrl: string;
  businessOwnerPo: string;
  baPm: string;
  qaPic: string;
  developmentPic: string;
  plannedReleaseDate: string;
  environment: string;
  mainChecklist: MainChecklistRow[];
  adhocChecklist: AdhocChecklistRow[];
  adhocDecision: "GO" | "NO_GO" | "";
  defectSummary: DefectSummaryRow[];
  releaseDecision: ReleaseDecisionType;
  conditionalRiskNote: string;
  qaNote: string;
  signOff: {
    pelaksanaName: string;
    pelaksanaRole: string;
    menyetujuiName: string;
    menyetujuiRole: string;
    mengetahuiName: string;
    mengetahuiRole: string;
  };
}

const DEFAULT_MAIN_CHECKLIST: Omit<MainChecklistRow, "status" | "evidenceLabel" | "evidenceUrl">[] = [
  { no: 1, area: "Requirement", checklist: "BRS/BRD/Form TRD/CR direview, jelas dan testable", projectBaruReq: "Wajib", trdCrReq: "Wajib" },
  { no: 2, area: "Scope", checklist: "Project Charter/Form CR/TRD — scope & business process terdefinisi", projectBaruReq: "Wajib", trdCrReq: "Wajib" },
  { no: 3, area: "Risk Assessment", checklist: "Risk Register & Risk Review dilakukan", projectBaruReq: "Wajib", trdCrReq: "Kondisional" },
  { no: 4, area: "Test Plan", checklist: "Test Plan tersedia dan direview QA Lead", projectBaruReq: "Wajib", trdCrReq: "Wajib" },
  { no: 5, area: "Test Scenario", checklist: "Test scenario & test script tersedia dan direview", projectBaruReq: "Wajib", trdCrReq: "Wajib" },
  { no: 6, area: "Smoke & Internal Testing", checklist: "Smoke test dan internal testing dilakukan", projectBaruReq: "Wajib", trdCrReq: "Wajib" },
  { no: 7, area: "Additional Testing", checklist: "SIT / Regression / Performance / Security — sesuai kebutuhan", projectBaruReq: "Kondisional", trdCrReq: "Kondisional" },
  { no: 8, area: "UAT", checklist: "UAT selesai dan mendapat approval User/PO", projectBaruReq: "Wajib", trdCrReq: "Wajib" },
  { no: 9, area: "Documentation", checklist: "Kelengkapan dokumen telah diverifikasi sesuai Matrix Dokumen project yang berlaku", projectBaruReq: "Wajib", trdCrReq: "Kondisional" },
  { no: 10, area: "Deployment & Rollback", checklist: "Deployment plan & rollback plan tersedia dan diverifikasi", projectBaruReq: "Wajib", trdCrReq: "Wajib" },
  { no: 11, area: "Governance Sign-off", checklist: "Berita Acara Top Table / Komite Deploy dilaksanakan", projectBaruReq: "Wajib", trdCrReq: "Wajib" },
  { no: 12, area: "Operational Readiness", checklist: "Monitoring, support, dan PIC operasional siap", projectBaruReq: "Wajib", trdCrReq: "Wajib" },
  { no: 13, area: "Segregation of Duties", checklist: "Tester bukan orang yang sama dengan Developer yang mengerjakan perubahan ini", projectBaruReq: "Wajib", trdCrReq: "Wajib" },
];

const DEFAULT_ADHOC_CHECKLIST: Omit<AdhocChecklistRow, "status" | "evidenceRemarks">[] = [
  { no: 1, checklist: "Timeline tercatat di Jira" },
  { no: 2, checklist: "Smoke test dasar dilakukan dan hasilnya Pass" },
  { no: 3, checklist: "Segregation of Duties terpenuhi (tester ≠ developer)" },
  { no: 4, checklist: "Rollback plan siap jika diperlukan" },
];

export function getSubtitleForReleaseType(releaseType: ReleaseType): string {
  switch (releaseType) {
    case "Project Baru/Enhancement":
      return "Project Baru / Enhancement";
    case "TRD/CR":
      return "TRD / CR";
    case "Adhoc":
      return "Adhoc";
  }
}

export function createDefaultReleaseReadiness(projectName = ""): ReleaseReadinessData {
  const defaultReleaseType: ReleaseType = "TRD/CR";
  return {
    subtitle: getSubtitleForReleaseType(defaultReleaseType),
    applicationProject: projectName,
    releaseVersion: "v.1",
    releaseType: defaultReleaseType,
    linkProjectDocLabel: "",
    linkProjectDocUrl: "",
    businessOwnerPo: "",
    baPm: "",
    qaPic: "",
    developmentPic: "",
    plannedReleaseDate: "",
    environment: "Production",
    mainChecklist: DEFAULT_MAIN_CHECKLIST.map((r) => ({
      ...r,
      status: "",
      evidenceLabel: `Evidence ${r.area}`,
      evidenceUrl: "",
    })),
    adhocChecklist: DEFAULT_ADHOC_CHECKLIST.map((r) => ({
      ...r,
      status: "",
      evidenceRemarks: "",
    })),
    adhocDecision: "",
    defectSummary: [
      { severity: "Critical", total: "0", open: "0", inProgress: "0", reopened: "0", closed: "0" },
      { severity: "High", total: "0", open: "0", inProgress: "0", reopened: "0", closed: "0" },
      { severity: "Medium", total: "0", open: "0", inProgress: "0", reopened: "0", closed: "0" },
      { severity: "Low", total: "0", open: "0", inProgress: "0", reopened: "0", closed: "0" },
    ],
    releaseDecision: "",
    conditionalRiskNote: "",
    qaNote: "",
    signOff: {
      pelaksanaName: "",
      pelaksanaRole: "Quality Assurance Tester",
      menyetujuiName: "",
      menyetujuiRole: "Quality Assurance Lead",
      mengetahuiName: "",
      mengetahuiRole: "Quality Assurance Department Head",
    },
  };
}

export function normalizeReleaseReadiness(raw: unknown, projectName = ""): ReleaseReadinessData {
  const base = createDefaultReleaseReadiness(projectName);
  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Record<string, unknown>;
  const str = (k: string, fb = "") => (typeof obj[k] === "string" ? (obj[k] as string) : fb);

  const releaseTypeRaw = str("releaseType", base.releaseType);
  const releaseType: ReleaseType =
    releaseTypeRaw === "Project Baru/Enhancement" || releaseTypeRaw === "TRD/CR" || releaseTypeRaw === "Adhoc"
      ? releaseTypeRaw
      : base.releaseType;

  const mainChecklist = Array.isArray(obj.mainChecklist) && obj.mainChecklist.length > 0
    ? base.mainChecklist.map((def, idx) => {
        const item = obj.mainChecklist && typeof (obj.mainChecklist as unknown[])[idx] === "object"
          ? ((obj.mainChecklist as Record<string, unknown>[])[idx] ?? {})
          : {};
        const st = item.status;
        const rawLabel = typeof item.evidenceLabel === "string" ? item.evidenceLabel.trim() : "";
        return {
          ...def,
          status: (st === "P" || st === "F" || st === "N/A" ? st : "") as ChecklistStatus,
          evidenceLabel: rawLabel && rawLabel !== "QA" && rawLabel !== "-" ? rawLabel : def.evidenceLabel,
          evidenceUrl: typeof item.evidenceUrl === "string" ? item.evidenceUrl : "",
        };
      })
    : base.mainChecklist;

  const adhocChecklist = Array.isArray(obj.adhocChecklist) && obj.adhocChecklist.length > 0
    ? base.adhocChecklist.map((def, idx) => {
        const item = obj.adhocChecklist && typeof (obj.adhocChecklist as unknown[])[idx] === "object"
          ? ((obj.adhocChecklist as Record<string, unknown>[])[idx] ?? {})
          : {};
        const st = item.status;
        return {
          ...def,
          status: (st === "Pass" || st === "Fail" || st === "N/A" ? st : "") as AdhocChecklistRow["status"],
          evidenceRemarks: typeof item.evidenceRemarks === "string" ? item.evidenceRemarks : "",
        };
      })
    : base.adhocChecklist;

  const defectSummary = Array.isArray(obj.defectSummary) && obj.defectSummary.length === 4
    ? base.defectSummary.map((def, idx) => {
        const item = ((obj.defectSummary as Record<string, unknown>[])[idx] ?? {});
        const total =
          typeof item.total === "string"
            ? item.total
            : typeof item.totalFound === "string"
              ? item.totalFound
              : def.total;
        return {
          severity: def.severity,
          total,
          open: typeof item.open === "string" ? item.open : def.open,
          inProgress: typeof item.inProgress === "string" ? item.inProgress : def.inProgress,
          reopened: typeof item.reopened === "string" ? item.reopened : def.reopened,
          closed: typeof item.closed === "string" ? item.closed : def.closed,
        };
      })
    : base.defectSummary;

  const so = obj.signOff && typeof obj.signOff === "object" ? (obj.signOff as Record<string, unknown>) : {};
  const computedSubtitle = getSubtitleForReleaseType(releaseType);
  const rawSubtitle = str("subtitle").trim();

  return {
    subtitle: rawSubtitle && rawSubtitle !== "TRD" ? rawSubtitle : computedSubtitle,
    applicationProject: projectName || str("applicationProject", base.applicationProject),
    releaseVersion: str("releaseVersion", base.releaseVersion),
    releaseType,
    linkProjectDocLabel: str("linkProjectDocLabel"),
    linkProjectDocUrl: str("linkProjectDocUrl"),
    businessOwnerPo: str("businessOwnerPo"),
    baPm: str("baPm"),
    qaPic: str("qaPic"),
    developmentPic: str("developmentPic"),
    plannedReleaseDate: str("plannedReleaseDate"),
    environment: str("environment", base.environment),
    mainChecklist,
    adhocChecklist,
    adhocDecision: obj.adhocDecision === "GO" || obj.adhocDecision === "NO_GO" ? obj.adhocDecision : "",
    defectSummary,
    releaseDecision:
      obj.releaseDecision === "GO" || obj.releaseDecision === "CONDITIONAL_GO" || obj.releaseDecision === "NO_GO"
        ? obj.releaseDecision
        : "",
    conditionalRiskNote: str("conditionalRiskNote"),
    qaNote: str("qaNote"),
    signOff: {
      pelaksanaName: typeof so.pelaksanaName === "string" ? so.pelaksanaName : "",
      pelaksanaRole: typeof so.pelaksanaRole === "string" ? so.pelaksanaRole : base.signOff.pelaksanaRole,
      menyetujuiName: typeof so.menyetujuiName === "string" ? so.menyetujuiName : "",
      menyetujuiRole: typeof so.menyetujuiRole === "string" ? so.menyetujuiRole : base.signOff.menyetujuiRole,
      mengetahuiName: typeof so.mengetahuiName === "string" ? so.mengetahuiName : "",
      mengetahuiRole:
        typeof so.mengetahuiRole === "string"
          ? so.mengetahuiRole.replace(/\s*\(Project Baru\/TRD-CR\)/g, "").trim() || base.signOff.mengetahuiRole
          : base.signOff.mengetahuiRole,
    },
  };
}

function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function box(checked: boolean): string {
  return checked ? "&#9745;" : "&#9744;";
}

export function exportReleaseReadinessPdf(
  data: ReleaseReadinessData,
  workflow?: DocumentSignatureWorkflow | null
) {
  const win = window.open("", "_blank", "width=1024,height=780");
  if (!win) {
    alert("Popup diblokir browser. Izinkan popup untuk mencetak atau menyimpan PDF.");
    return;
  }

  const docLinkHtml = data.linkProjectDocUrl
    ? `<a href="${esc(data.linkProjectDocUrl)}" target="_blank">${esc(data.linkProjectDocLabel || data.linkProjectDocUrl)}</a>`
    : esc(data.linkProjectDocLabel || "—");

  const mainRowsHtml = data.mainChecklist
    .map((r) => {
      const evHtml = r.evidenceUrl
        ? `<a href="${esc(r.evidenceUrl)}" target="_blank">${esc(r.evidenceLabel || "QA")}</a>`
        : esc(r.evidenceLabel || "-");
      return `
        <tr>
          <td class="center">${r.no}</td>
          <td><strong>${esc(r.area)}</strong></td>
          <td>${esc(r.checklist)}</td>
          <td class="center">${r.projectBaruReq === "Wajib" ? "<strong>Wajib</strong>" : esc(r.projectBaruReq)}</td>
          <td class="center">${r.trdCrReq === "Wajib" ? "<strong>Wajib</strong>" : esc(r.trdCrReq)}</td>
          <td class="nowrap">${box(r.status === "P")} P &nbsp;${box(r.status === "F")} F &nbsp;${box(r.status === "N/A")} N/A</td>
          <td>${evHtml}</td>
        </tr>`;
    })
    .join("");

  const adhocRowsHtml = data.adhocChecklist
    .map(
      (r) => `
        <tr>
          <td class="center">${r.no}</td>
          <td>${esc(r.checklist)}</td>
          <td class="center nowrap">${box(r.status === "Pass")} Pass &nbsp;${box(r.status === "Fail")} Fail &nbsp;${box(r.status === "N/A")} N/A</td>
          <td>${esc(r.evidenceRemarks)}</td>
        </tr>`
    )
    .join("");

  const defectRowsHtml = data.defectSummary
    .map(
      (d) => `
        <tr>
          <td><strong>${esc(d.severity)}</strong></td>
          <td class="center">${esc(d.total || "0")}</td>
          <td class="center">${esc(d.open || "0")}</td>
          <td class="center">${esc(d.inProgress || "0")}</td>
          <td class="center">${esc(d.reopened || "0")}</td>
          <td class="center">${esc(d.closed || "0")}</td>
        </tr>`
    )
    .join("");

  const findSigned = (slotKey: string) =>
    workflow?.steps.find((s) => s.slotKey === slotKey && s.status === "signed");
  const sigPelaksana = findSigned("pelaksana");
  const sigMenyetujui = findSigned("menyetujui");
  const sigMengetahui = findSigned("mengetahui");
  const renderSigImg = (sig?: { signatureDataUrl: string | null }) =>
    sig?.signatureDataUrl
      ? `<div style="display:flex;align-items:center;justify-content:center;width:100%;height:56px;"><img src="${sig.signatureDataUrl}" alt="TTD" style="max-height:50px;max-width:170px;object-fit:contain;display:block;margin:0 auto;" /></div>`
      : "";

  const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Quality Assurance Readiness Release - ${esc(data.applicationProject || "Project")}</title>
  <style>
    @page { size: A4 landscape; margin: 8mm 11mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "Times New Roman", Times, Georgia, serif;
      font-size: 8.5pt;
      line-height: 1.25;
      color: #111827;
      margin: 0;
    }
    .doc-title {
      text-align: center;
      font-size: 12.5pt;
      font-weight: 700;
      letter-spacing: 0.4px;
      margin: 0;
      text-transform: uppercase;
    }
    .doc-subtitle {
      text-align: center;
      font-size: 9.5pt;
      font-weight: 600;
      margin: 1px 0 6px 0;
    }
    h2 {
      font-size: 10pt;
      font-weight: 700;
      margin: 7px 0 3px 0;
      color: #111827;
    }
    .subnote {
      font-size: 8pt;
      font-style: italic;
      margin: 0 0 4px 0;
      color: #1f2937;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 5px;
      font-size: 8pt;
    }
    th, td {
      border: 1px solid #1f2937;
      padding: 2.5px 5px;
      vertical-align: middle;
      text-align: left;
    }
    th {
      background: #f8fafc;
      font-weight: 700;
    }
    .info-table td.label {
      width: 16%;
      font-weight: 700;
      background: #ffffff;
    }
    .info-table td.val {
      width: 34%;
    }
    .center { text-align: center !important; }
    .nowrap { white-space: nowrap; }
    a { color: #2563eb; text-decoration: underline; }
    .legend {
      font-size: 7.8pt;
      font-style: italic;
      margin-top: 2px;
      margin-bottom: 4px;
    }
    .page-break { page-break-before: always; break-before: page; }
    .avoid-break { page-break-inside: avoid; break-inside: avoid; }
    .signoff th {
      background: #1b365d;
      color: #ffffff;
      text-align: center;
      font-weight: 700;
      padding: 5px 8px;
    }
    .signoff td.sig-space {
      height: 62px;
      text-align: center;
      vertical-align: middle;
      padding: 3px 6px;
    }
    .signoff td.sig-name {
      text-align: center;
      font-size: 9pt;
      padding: 4px 6px;
    }
    .signoff td.sig-role {
      text-align: center;
      font-size: 8.5pt;
      padding: 4px 6px;
    }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <h1 class="doc-title">QUALITY ASSURANCE READINESS RELEASE</h1>
  <div class="doc-subtitle">${esc(data.subtitle || getSubtitleForReleaseType(data.releaseType))}</div>

  <h2>General Information</h2>
  <table class="info-table">
    <tr>
      <td class="label">Application / Project</td>
      <td class="val">${esc(data.applicationProject || "—")}</td>
      <td class="label">Release / Version</td>
      <td class="val">${esc(data.releaseVersion || "—")}</td>
    </tr>
    <tr>
      <td class="label">Jalur / Release Type</td>
      <td class="val">
        ${box(data.releaseType === "Project Baru/Enhancement")} Project Baru/Enhancement &nbsp;
        ${box(data.releaseType === "TRD/CR")} TRD/CR &nbsp;
        ${box(data.releaseType === "Adhoc")} Adhoc
      </td>
      <td class="label">Link project document</td>
      <td class="val">${docLinkHtml}</td>
    </tr>
    <tr>
      <td class="label">Business Owner / PO</td>
      <td class="val">${esc(data.businessOwnerPo || "—")}</td>
      <td class="label">BA / PM</td>
      <td class="val">${esc(data.baPm || "—")}</td>
    </tr>
    <tr>
      <td class="label">QA PIC</td>
      <td class="val">${esc(data.qaPic || "—")}</td>
      <td class="label">Development PIC</td>
      <td class="val">${esc(data.developmentPic || "—")}</td>
    </tr>
    <tr>
      <td class="label">Planned Release Date</td>
      <td class="val">${esc(data.plannedReleaseDate || "—")}</td>
      <td class="label">Environment</td>
      <td class="val">${esc(data.environment || "—")}</td>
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
    ${box(data.adhocDecision === "GO")} GO &nbsp;&nbsp;
    ${box(data.adhocDecision === "NO_GO")} NO GO (kembalikan ke Developer)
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
    <tr>
      <td style="width:34%;"><strong>${box(data.releaseDecision === "GO")} &nbsp;GO – Ready for Release</strong></td>
      <td>Mandatory criteria terpenuhi dan tidak ada blocker.</td>
    </tr>
    <tr>
      <td><strong>${box(data.releaseDecision === "CONDITIONAL_GO")} &nbsp;CONDITIONAL GO – Risk Acceptance</strong></td>
      <td>Outstanding issue dianalisis &amp; mendapat risk acceptance (Risk Owner, Risk Acceptance By, Reason, Target Resolution Date).${
        data.conditionalRiskNote ? `<br/><em>Note: ${esc(data.conditionalRiskNote)}</em>` : ""
      }</td>
    </tr>
    <tr>
      <td><strong>${box(data.releaseDecision === "NO_GO")} &nbsp;NO GO – Not Ready for Release</strong></td>
      <td>Defect, risiko, atau readiness criteria belum terpenuhi.</td>
    </tr>
  </table>

  <div class="page-break"></div>

  <h2>G. Note</h2>
  <table>
    <thead>
      <tr><th>Catatan Quality Assurance</th></tr>
    </thead>
    <tbody>
      <tr>
        <td style="height:64px; vertical-align:top;">${data.qaNote ? esc(data.qaNote).replaceAll("\n", "<br/>") : "&nbsp;"}</td>
      </tr>
    </tbody>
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
        <td class="sig-space">${renderSigImg(sigPelaksana)}</td>
        <td class="sig-space">${renderSigImg(sigMenyetujui)}</td>
        <td class="sig-space">${renderSigImg(sigMengetahui)}</td>
      </tr>
      <tr>
        <td class="sig-name">( ${esc(sigPelaksana?.signedName || data.signOff.pelaksanaName || "____________________")} )</td>
        <td class="sig-name">( ${esc(sigMenyetujui?.signedName || data.signOff.menyetujuiName || "____________________")} )</td>
        <td class="sig-name">( ${esc(sigMengetahui?.signedName || data.signOff.mengetahuiName || "____________________")} )</td>
      </tr>
      <tr>
        <td class="sig-role">${esc(data.signOff.pelaksanaRole)}</td>
        <td class="sig-role">${esc(data.signOff.menyetujuiRole)}</td>
        <td class="sig-role">${esc(data.signOff.mengetahuiRole)}</td>
      </tr>
    </tbody>
  </table>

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

  win.document.open();
  win.document.write(html);
  win.document.close();
}
