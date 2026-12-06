"use client";

import { useState } from "react";
import { IconCheck, IconLoader2, IconPlus, IconPrinter, IconTrash } from "@tabler/icons-react";
import { Button, Input, Select, Textarea } from "@/components/ui";
import { downloadQaTestPlanPdf, type DocumentSignatureWorkflow } from "@/lib/api";
import DocumentSignaturePanel, { type SignatureSlotConfig } from "@/components/signatures/DocumentSignaturePanel";

export type QaPlanKind = "Project Baru" | "Adhoc/CR" | "Hotfix";

export interface QaTestPlanData {
  projectModuleName: string;
  jenis: QaPlanKind;
  picQa: string;
  picDevelopment: string;
  picBaPo: string;
  planDate: string;
  targetRelease: string;
  scope: {
    transactionTypes: string[];
    areaChecks: string[];
    brinesiaFrontend: string[];
    brinesiaFrontendOther: string;
    brinesiaBackend: string[];
    brinsappFrontend: string[];
    brinsappFrontendOther: string;
    brinsappBackend: string[];
    coreSystem: string[];
    dataEngineer: string[];
    outOfScope: string;
    impactedModule: string;
    dependencyIntegration: string;
  };
  testingTypes: string[];
  testingTypeOther: string;
  deliverables: string[];
  deliverableOther: string;
  environment: {
    envBuild: string;
    testAccountData: string;
    dependency: string;
    notes: string;
  };
  approach: {
    scenarioCoverage: string;
    regression: string;
    additional: string;
  };
  resources: Array<{ role: string; nama: string; responsibility: string }>;
  schedule: Array<{ activity: string; start: string; end: string; pic: string; status: string }>;
  entryCriteria: string[];
  exitCriteria: string[];
  signOff: {
    cityDate: string;
    makerName: string;
    makerRole: string;
    reviewer1Name: string;
    reviewer1Role: string;
    reviewer2Name: string;
    reviewer2Role: string;
    approver1Name: string;
    approver1Role: string;
    approver2Name: string;
    approver2Role: string;
  };
}

export function createDefaultQaTestPlan(
  planName = "",
  targetRelease = ""
): QaTestPlanData {
  return {
    projectModuleName: planName,
    jenis: "Adhoc/CR",
    picQa: "",
    picDevelopment: "",
    picBaPo: "",
    planDate: new Date().toISOString().slice(0, 10),
    targetRelease,
    scope: {
      transactionTypes: ["Transaksional"],
      areaChecks: [],
      brinesiaFrontend: [],
      brinesiaFrontendOther: "",
      brinesiaBackend: [],
      brinsappFrontend: [],
      brinsappFrontendOther: "",
      brinsappBackend: [],
      coreSystem: [],
      dataEngineer: [],
      outOfScope: "",
      impactedModule: "",
      dependencyIntegration: "",
    },
    testingTypes: ["Smoke", "SIT / Integration", "E2E Testing", "Regression", "UAT"],
    testingTypeOther: "",
    deliverables: [
      "Test Plan",
      "Test Scenario / Test Case",
      "Evidence Testing",
      "Defect List",
      "Regression Result",
      "Test Summary Report",
      "QA Sign-off / Release Recommendation",
    ],
    deliverableOther: "",
    environment: {
      envBuild: "",
      testAccountData: "",
      dependency: "",
      notes: "-",
    },
    approach: {
      scenarioCoverage: "Positive, negative, dan boundary sesuai requirement/risk",
      regression: "",
      additional: "",
    },
    resources: [
      { role: "QA Lead", nama: "", responsibility: "Review & approval" },
      { role: "PIC QA", nama: "", responsibility: "Prepare, execute, report & retest" },
      { role: "Developer", nama: "", responsibility: "Fix & technical support" },
      { role: "BA / PO / User", nama: "", responsibility: "Requirement clarification / UAT" },
    ],
    schedule: [
      { activity: "Requirement Review", start: "", end: "", pic: "", status: "" },
      { activity: "Test Case Preparation", start: "", end: "", pic: "", status: "" },
      { activity: "Smoke Test", start: "", end: "", pic: "", status: "" },
      { activity: "Functional / SIT", start: "", end: "", pic: "", status: "" },
      { activity: "Defect Retest", start: "", end: "", pic: "", status: "" },
      { activity: "Regression Test", start: "", end: "", pic: "", status: "" },
      { activity: "UAT Support", start: "", end: "", pic: "", status: "" },
      { activity: "QA Sign-off", start: "", end: "", pic: "", status: "" },
    ],
    entryCriteria: [
      "Requirement & scope clear",
      "Build & environment ready",
      "Account/data/dependency ready",
      "PIC terkait available",
    ],
    exitCriteria: [],
    signOff: {
      cityDate: `Jakarta, ${new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}`,
      makerName: "",
      makerRole: "QA Member",
      reviewer1Name: "",
      reviewer1Role: "Team Leader QA",
      reviewer2Name: "",
      reviewer2Role: "Dept Head QA",
      approver1Name: "",
      approver1Role: "Business Analyst",
      approver2Name: "",
      approver2Role: "User / Business Owner",
    },
  };
}

export function normalizeQaTestPlan(
  raw: unknown,
  fallbackName = "",
  fallbackRelease = ""
): QaTestPlanData {
  const def = createDefaultQaTestPlan(fallbackName, fallbackRelease);
  if (!raw || typeof raw !== "object") return def;
  const src = raw as Partial<QaTestPlanData>;
  return {
    ...def,
    ...src,
    scope: { ...def.scope, ...(src.scope ?? {}) },
    environment: { ...def.environment, ...(src.environment ?? {}) },
    approach: { ...def.approach, ...(src.approach ?? {}) },
    signOff: { ...def.signOff, ...(src.signOff ?? {}) },
    resources: Array.isArray(src.resources) && src.resources.length > 0 ? src.resources : def.resources,
    schedule: Array.isArray(src.schedule) && src.schedule.length > 0 ? src.schedule : def.schedule,
  };
}

function toggleItem(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

function esc(val: string | undefined | null): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function chk(checked: boolean, label: string): string {
  return `<span class="chk">${checked ? "&#9745;" : "&#9744;"} ${esc(label)}</span>`;
}

export function exportQaTestPlanPdf(
  data: QaTestPlanData,
  workflow?: DocumentSignatureWorkflow | null
) {
  const win = window.open("", "_blank", "width=980,height=900");
  if (!win) return;

  const findSigned = (slotKey: string) =>
    workflow?.steps.find((s) => s.slotKey === slotKey && s.status === "signed");
  const sigMaker = findSigned("maker");
  const sigRev1 = findSigned("reviewer1");
  const sigRev2 = findSigned("reviewer2");
  const renderSigImg = (sig?: { signatureDataUrl: string | null }) =>
    sig?.signatureDataUrl
      ? `<div class="sign-img-wrap"><img src="${sig.signatureDataUrl}" alt="TTD" /></div>`
      : `<div class="sign-img-wrap"></div>`;

  const testingTypeOptions = [
    "Smoke",
    "SIT / Integration",
    "E2E Testing",
    "Regression",
    "API",
    "Database",
    "Performance",
    "UAT",
    "Post-Deployment Validation",
  ];
  const deliverableOptions = [
    "Test Plan",
    "Test Scenario / Test Case",
    "Evidence Testing",
    "Defect List",
    "Regression Result",
    "Test Summary Report",
    "QA Sign-off / Release Recommendation",
  ];
  const entryOptions = [
    "Requirement & scope clear",
    "Build & environment ready",
    "Account/data/dependency ready",
    "PIC terkait available",
  ];
  const exitOptions = [
    "Scope/priority test completed",
    "No open Critical/High tanpa risk acceptance",
    "Regression/evidence completed (jika diperlukan)",
    "QA release recommendation issued",
  ];

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>FORM QA TEST PLAN - ${esc(data.projectModuleName)}</title>
  <style>
    @page { size: A4; margin: 12mm 14mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5px; color: #111827; margin: 0; line-height: 1.38; }
    .header-title { text-align: center; font-weight: 700; color: #1f4e79; font-size: 12px; letter-spacing: 0.4px; margin-bottom: 4px; }
    .header-sub { text-align: center; font-weight: 700; color: #1f4e79; font-size: 13px; margin-bottom: 10px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
    th, td { border: 1px solid #374151; padding: 4px 6px; vertical-align: top; text-align: left; }
    th.navy { background: #3b6998; color: #ffffff; font-weight: 700; font-size: 10.5px; }
    td.label-bg { background: #d9e2ec; font-weight: 700; color: #1f4e79; width: 18%; }
    .section-title { font-weight: 700; color: #1f4e79; font-size: 11px; margin: 10px 0 4px; }
    .chk { display: inline-block; margin-right: 12px; white-space: nowrap; }
    .sub-block { margin: 4px 0 2px 14px; }
    .sub-indent { margin: 2px 0 2px 24px; }
    .page-break { page-break-before: always; }
    .sign-table td { text-align: center; padding: 8px 10px; height: 108px; vertical-align: middle; }
    .sign-role { font-weight: 700; margin-bottom: 4px; }
    .sign-img-wrap { width: 100%; height: 54px; display: flex; align-items: center; justify-content: center; margin: 4px 0; }
    .sign-img-wrap img { max-height: 48px; max-width: 170px; object-fit: contain; display: block; margin: 0 auto; }
    .sign-name { font-weight: 700; }
    .sign-title { font-size: 9.5px; color: #374151; }
    .sev-crit { background: #dbeafe; font-weight: 700; color: #1e3a8a; text-align: center; }
    .sev-high { background: #e0f2fe; font-weight: 700; color: #1e40af; text-align: center; }
    .sev-med { background: #eff6ff; font-weight: 700; color: #1d4ed8; text-align: center; }
    .sev-low { background: #f8fafc; font-weight: 700; color: #334155; text-align: center; }
    @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  </style>
</head>
<body>
  <div class="header-title">FORM QA TEST PLAN</div>
  <div class="header-sub">Project / Change Request / Adhoc / Hotfix</div>

  <table>
    <tr>
      <td class="label-bg">Nama Project / Modul</td>
      <td colspan="3">${esc(data.projectModuleName)}</td>
    </tr>
    <tr>
      <td class="label-bg">Jenis</td>
      <td>
        ${chk(data.jenis === "Project Baru", "Project Baru")}
        ${chk(data.jenis === "Adhoc/CR", "Adhoc/CR")}
        ${chk(data.jenis === "Hotfix", "Hotfix")}
      </td>
      <td class="label-bg">PIC QA</td>
      <td>${esc(data.picQa)}</td>
    </tr>
    <tr>
      <td class="label-bg">PIC Development</td>
      <td>${esc(data.picDevelopment)}</td>
      <td class="label-bg">PIC BA / Product Owner</td>
      <td>${esc(data.picBaPo)}</td>
    </tr>
    <tr>
      <td class="label-bg">Tanggal Test Plan</td>
      <td>${esc(data.planDate)}</td>
      <td class="label-bg">Target Release</td>
      <td>${esc(data.targetRelease)}</td>
    </tr>
  </table>

  <div class="section-title">A. TEST SCOPE</div>
  <table>
    <thead>
      <tr>
        <th class="navy" style="width: 22%">Area</th>
        <th class="navy">Detail</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="font-weight:700">In Scope</td>
        <td>
          <div><strong>Jenis Transaksi:</strong><br/>
            ${chk(data.scope.transactionTypes.includes("Transaksional"), "Transaksional")}
            ${chk(data.scope.transactionTypes.includes("Non-Transaksional"), "Non-Transaksional")}
          </div>
          <div style="margin-top:4px"><strong>Area Pengujian:</strong><br/>
            ${chk(data.scope.areaChecks.includes("Brinesia"), "Brinesia")}
            ${chk(data.scope.areaChecks.includes("Brinsapp"), "Brinsapp")}
            ${chk(data.scope.areaChecks.includes("Core System"), "Core System")}
            ${chk(data.scope.areaChecks.includes("Data"), "Data")}
          </div>
          <div style="margin-top:4px">${chk(data.scope.areaChecks.includes("Brinesia"), "Jika Brinesia:")}
            <div class="sub-block">Frontend (Website):<br/>
              <div class="sub-indent">
                ${chk(data.scope.brinesiaFrontend.includes("BRINESIA UWREAS"), "BRINESIA UWREAS")}
                ${chk(data.scope.brinesiaFrontend.includes("BRINESIA Cabang"), "BRINESIA Cabang")}
                ${chk(Boolean(data.scope.brinesiaFrontendOther), data.scope.brinesiaFrontendOther || "....")}
              </div>
              Backend:<br/>
              <div class="sub-indent">
                ${chk(data.scope.brinesiaBackend.includes("Melalui Middleware"), "Melalui Middleware")}
                ${chk(data.scope.brinesiaBackend.includes("Proses Backend Brinesia (tanpa middleware)"), "Proses Backend Brinesia (tanpa middleware)")}
              </div>
            </div>
          </div>
          <div style="margin-top:4px">${chk(data.scope.areaChecks.includes("Brinsapp"), "Jika Brinsapp:")}
            <div class="sub-block">Frontend (Website/Aplikasi):<br/>
              <div class="sub-indent">
                ${chk(data.scope.brinsappFrontend.includes("Brinsurf"), "Brinsurf")}
                ${chk(data.scope.brinsappFrontend.includes("E-office"), "E-office")}
                ${chk(Boolean(data.scope.brinsappFrontendOther), data.scope.brinsappFrontendOther || "....")}
              </div>
              Backend:<br/>
              <div class="sub-indent">
                ${chk(data.scope.brinsappBackend.includes("Melalui Middleware"), "Melalui Middleware")}
                ${chk(data.scope.brinsappBackend.includes("Proses Backend Brinsapp (tanpa middleware)"), "Proses Backend Brinsapp (tanpa middleware)")}
              </div>
            </div>
          </div>
          <div style="margin-top:4px">${chk(data.scope.areaChecks.includes("Core System"), "Jika Core System:")}
            <div class="sub-indent">
              ${chk(data.scope.coreSystem.includes("Claim"), "Claim")}
              ${chk(data.scope.coreSystem.includes("Policy Processing"), "Policy Processing")}
              ${chk(data.scope.coreSystem.includes("Reasuransi"), "Reasuransi")}<br/>
              ${chk(data.scope.coreSystem.includes("Finance"), "Finance")}
              ${chk(data.scope.coreSystem.includes("Upload"), "Upload")}
              ${chk(data.scope.coreSystem.includes("Master Data"), "Master Data")}
            </div>
          </div>
          <div style="margin-top:4px">${chk(data.scope.areaChecks.includes("Data"), "Jika Data:")}
            <div class="sub-block">Data Engineer:
              <div class="sub-indent">
                ${chk(data.scope.dataEngineer.includes("Validasi Matching Data"), "Validasi Matching Data")}
                ${chk(data.scope.dataEngineer.includes("Functional Application"), "Functional Application")}
                ${chk(data.scope.dataEngineer.includes("Performance Test"), "Performance Test")}<br/>
                ${chk(data.scope.dataEngineer.includes("Load Test"), "Load Test")}
                ${chk(data.scope.dataEngineer.includes("Job Ingestion"), "Job Ingestion")}
              </div>
            </div>
          </div>
        </td>
      </tr>
      <tr><td style="font-weight:700">Out of Scope</td><td>${esc(data.scope.outOfScope)}</td></tr>
      <tr><td style="font-weight:700">Impacted Module / Area</td><td>${esc(data.scope.impactedModule)}</td></tr>
      <tr><td style="font-weight:700">Dependency / Integration</td><td>${esc(data.scope.dependencyIntegration)}</td></tr>
    </tbody>
  </table>

  <div class="section-title">B. TESTING TYPE</div>
  <div style="margin-bottom:8px">
    ${testingTypeOptions.map((t) => chk(data.testingTypes.includes(t), t)).join(" ")}
    ${chk(Boolean(data.testingTypeOther), `Other: ${data.testingTypeOther || "__________________"}`)}
  </div>

  <div class="section-title">C. TEST DELIVERABLES</div>
  <div style="margin-bottom:8px">
    ${deliverableOptions.map((d) => chk(data.deliverables.includes(d), d)).join(" ")}
    ${chk(Boolean(data.deliverableOther), `Other: ${data.deliverableOther || "__________________"}`)}
  </div>

  <div class="section-title">D. TEST ENVIRONMENT &amp; TEST DATA</div>
  <table>
    <thead>
      <tr><th class="navy" style="width: 28%">Item</th><th class="navy">Detail</th></tr>
    </thead>
    <tbody>
      <tr><td style="font-weight:700">Environment / Build</td><td>${esc(data.environment.envBuild)}</td></tr>
      <tr><td style="font-weight:700">Test Account &amp; Data</td><td>${esc(data.environment.testAccountData)}</td></tr>
      <tr><td style="font-weight:700">Dependency</td><td>${esc(data.environment.dependency)}</td></tr>
      <tr><td style="font-weight:700">Notes</td><td>${esc(data.environment.notes)}</td></tr>
    </tbody>
  </table>

  <div class="page-break"></div>
  <div class="header-title">FORM QA TEST PLAN</div>

  <div class="section-title">E. TEST APPROACH</div>
  <table>
    <thead>
      <tr><th class="navy" style="width: 28%">Approach</th><th class="navy">Plan / Notes</th></tr>
    </thead>
    <tbody>
      <tr><td style="font-weight:700">Scenario Coverage</td><td>${esc(data.approach.scenarioCoverage)}</td></tr>
      <tr><td style="font-weight:700">Regression</td><td>${esc(data.approach.regression)}</td></tr>
      <tr><td style="font-weight:700">Additional</td><td>${esc(data.approach.additional)}</td></tr>
    </tbody>
  </table>

  <div class="section-title">F. RESOURCE &amp; RESPONSIBILITY</div>
  <table>
    <thead>
      <tr><th class="navy" style="width: 24%">Role</th><th class="navy" style="width: 30%">Nama</th><th class="navy">Responsibility</th></tr>
    </thead>
    <tbody>
      ${data.resources.map((r) => `<tr><td style="font-weight:700">${esc(r.role)}</td><td>${esc(r.nama)}</td><td>${esc(r.responsibility)}</td></tr>`).join("")}
    </tbody>
  </table>

  <div class="section-title">G. TESTING SCHEDULE</div>
  <table>
    <thead>
      <tr>
        <th class="navy" style="width: 26%">Activity</th>
        <th class="navy" style="width: 16%">Start</th>
        <th class="navy" style="width: 16%">End</th>
        <th class="navy" style="width: 22%">PIC</th>
        <th class="navy" style="width: 20%">Status</th>
      </tr>
    </thead>
    <tbody>
      ${data.schedule.map((s) => `<tr><td style="font-weight:700">${esc(s.activity)}</td><td>${esc(s.start)}</td><td>${esc(s.end)}</td><td>${esc(s.pic)}</td><td>${esc(s.status)}</td></tr>`).join("")}
    </tbody>
  </table>

  <div class="section-title">F. Entry &amp; Exit Criteria</div>
  <table>
    <thead>
      <tr><th class="navy" style="width: 50%">Entry Criteria</th><th class="navy" style="width: 50%">Exit Criteria</th></tr>
    </thead>
    <tbody>
      ${[0, 1, 2, 3].map((i) => `<tr><td>${chk(data.entryCriteria.includes(entryOptions[i]), entryOptions[i])}</td><td>${chk(data.exitCriteria.includes(exitOptions[i]), exitOptions[i])}</td></tr>`).join("")}
    </tbody>
  </table>

  <div class="section-title">H. Defect Severity Reference</div>
  <table>
    <thead>
      <tr><th class="navy" style="width: 18%">Severity</th><th class="navy" style="width: 44%">Definition</th><th class="navy">Expected Handling</th></tr>
    </thead>
    <tbody>
      <tr><td class="sev-crit">Critical</td><td>Main flow/system blocked, dampak sangat luas</td><td>Block release / immediate fix</td></tr>
      <tr><td class="sev-high">High</td><td>Fungsi utama gagal, dampak signifikan</td><td>Fix before release atau risk acceptance</td></tr>
      <tr><td class="sev-med">Medium</td><td>Dampak terbatas, ada workaround</td><td>Fix sesuai prioritas</td></tr>
      <tr><td class="sev-low">Low</td><td>Minor/kosmetik, dampak kecil</td><td>Bisa dijadwalkan</td></tr>
    </tbody>
  </table>

  <div class="page-break"></div>
  <div class="header-title">FORM QA TEST PLAN</div>
  <div style="text-align:center; margin: 4px 0 12px;">${esc(data.signOff.cityDate)}</div>

  <table class="sign-table">
    <tr>
      <td style="width:33.33%">
        <div class="sign-role">Pembuat,</div>
        ${renderSigImg(sigMaker)}
        <div class="sign-name">${esc(sigMaker?.signedName || data.signOff.makerName)}</div>
        <div class="sign-title">${esc(data.signOff.makerRole)}</div>
      </td>
      <td style="width:33.33%">
        <div class="sign-role">Mengetahui,</div>
        ${renderSigImg(sigRev1)}
        <div class="sign-name">${esc(sigRev1?.signedName || data.signOff.reviewer1Name)}</div>
        <div class="sign-title">${esc(data.signOff.reviewer1Role)}</div>
      </td>
      <td style="width:33.33%">
        <div class="sign-role">Mengetahui,</div>
        ${renderSigImg(sigRev2)}
        <div class="sign-name">${esc(sigRev2?.signedName || data.signOff.reviewer2Name)}</div>
        <div class="sign-title">${esc(data.signOff.reviewer2Role)}</div>
      </td>
    </tr>
  </table>
  <table class="sign-table" style="margin-top:-11px">
    <tr>
      <td style="width:50%">
        <div class="sign-role">Disetujui,</div>
        <div class="sign-img-wrap"></div>
        <div class="sign-name">${esc(data.signOff.approver1Name)}</div>
        <div class="sign-title">${esc(data.signOff.approver1Role)}</div>
      </td>
      <td style="width:50%">
        <div class="sign-role">Disetujui,</div>
        <div class="sign-img-wrap"></div>
        <div class="sign-name">${esc(data.signOff.approver2Name)}</div>
        <div class="sign-title">${esc(data.signOff.approver2Role)}</div>
      </td>
    </tr>
  </table>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  const imgs = Array.from(win.document.images);
  Promise.all(
    imgs.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((res) => {
            img.onload = () => res();
            img.onerror = () => res();
          })
    )
  ).then(() => {
    win.focus();
    setTimeout(() => win.print(), 150);
  });
}

const TESTING_TYPE_OPTIONS = [
  "Smoke",
  "SIT / Integration",
  "E2E Testing",
  "Regression",
  "API",
  "Database",
  "Performance",
  "UAT",
  "Post-Deployment Validation",
];

const DELIVERABLE_OPTIONS = [
  "Test Plan",
  "Test Scenario / Test Case",
  "Evidence Testing",
  "Defect List",
  "Regression Result",
  "Test Summary Report",
  "QA Sign-off / Release Recommendation",
];

const ENTRY_CRITERIA_OPTIONS = [
  "Requirement & scope clear",
  "Build & environment ready",
  "Account/data/dependency ready",
  "PIC terkait available",
];

const EXIT_CRITERIA_OPTIONS = [
  "Scope/priority test completed",
  "No open Critical/High tanpa risk acceptance",
  "Regression/evidence completed (jika diperlukan)",
  "QA release recommendation issued",
];

export default function QaTestPlanForm({
  value,
  onChange,
  onSave,
  saving,
  saved,
  projectId,
  planId,
  signatureWorkflow,
  onSignatureWorkflowChange,
}: {
  value: QaTestPlanData;
  onChange: (next: QaTestPlanData) => void;
  onSave: () => void;
  saving?: boolean;
  saved?: boolean;
  projectId?: string;
  planId?: string;
  signatureWorkflow?: DocumentSignatureWorkflow | null;
  onSignatureWorkflowChange?: (wf: DocumentSignatureWorkflow) => void;
}) {
  const [activeSection, setActiveSection] = useState<"all" | "scope" | "schedule" | "signoff">("all");
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const signatureSlots: SignatureSlotConfig[] = [
    { slotKey: "maker", slotLabel: "Pembuat (Tester)", roleLabel: value.signOff.makerRole },
    { slotKey: "reviewer1", slotLabel: "Mengetahui 1 (QA Lead)", roleLabel: value.signOff.reviewer1Role },
    { slotKey: "reviewer2", slotLabel: "Mengetahui 2 (Dept Head)", roleLabel: value.signOff.reviewer2Role },
  ];

  const updateScope = (patch: Partial<QaTestPlanData["scope"]>) =>
    onChange({ ...value, scope: { ...value.scope, ...patch } });

  const checkboxItem = (
    checked: boolean,
    onToggle: () => void,
    label: string
  ) => (
    <label key={label} className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--foreground)]">
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
      />
      <span>{label}</span>
    </label>
  );

  return (
    <div className="space-y-5">
      {/* Top action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["all", "All Sections"],
              ["scope", "A–D Scope & Env"],
              ["schedule", "E–H Approach & Schedule"],
              ["signoff", "Sign-off"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveSection(id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                activeSection === id
                  ? "bg-[var(--brand-primary)] text-white"
                  : "bg-[var(--surface-secondary)] text-[var(--muted)] hover:text-[var(--foreground)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {saved && (
            <span className="inline-flex items-center gap-1 text-xs text-[var(--success-foreground,#15803D)]">
              <IconCheck size={13} /> Saved
            </span>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!projectId || !planId || exportingPdf}
            onClick={async () => {
              if (!projectId || !planId) return;
              setExportingPdf(true);
              setPdfError(null);
              try {
                await downloadQaTestPlanPdf(projectId, planId);
              } catch (err) {
                setPdfError(err instanceof Error ? err.message : "Gagal mengunduh PDF QA Test Plan.");
              } finally {
                setExportingPdf(false);
              }
            }}
          >
            {exportingPdf ? <IconLoader2 size={14} className="animate-spin" /> : <IconPrinter size={14} />}
            Download PDF
          </Button>
          <Button type="button" size="sm" onClick={onSave} disabled={saving}>
            {saving ? "Saving…" : "Save QA Test Plan"}
          </Button>
        </div>
      </div>

      {pdfError && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          {pdfError}
        </div>
      )}

      {/* Header metadata */}
      {(activeSection === "all" || activeSection === "scope") && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-light)]">
            FORM QA TEST PLAN — Informasi Umum
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Nama Project / Modul</label>
              <Input
                value={value.projectModuleName}
                onChange={(e) => onChange({ ...value, projectModuleName: e.target.value })}
                placeholder="e.g. CR AKUA Endorsement Sistem CARE..."
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Jenis</label>
              <Select
                value={value.jenis}
                onChange={(e) => onChange({ ...value, jenis: e.target.value as QaPlanKind })}
              >
                <option value="Project Baru">Project Baru</option>
                <option value="Adhoc/CR">Adhoc/CR</option>
                <option value="Hotfix">Hotfix</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">PIC QA</label>
              <Input
                value={value.picQa}
                onChange={(e) => onChange({ ...value, picQa: e.target.value })}
                placeholder="Nama PIC QA"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">PIC Development</label>
              <Input
                value={value.picDevelopment}
                onChange={(e) => onChange({ ...value, picDevelopment: e.target.value })}
                placeholder="Nama PIC Developer"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">PIC BA / Product Owner</label>
              <Input
                value={value.picBaPo}
                onChange={(e) => onChange({ ...value, picBaPo: e.target.value })}
                placeholder="Nama PIC BA / PO"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Tanggal Test Plan</label>
              <Input
                type="date"
                value={value.planDate}
                onChange={(e) => onChange({ ...value, planDate: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Target Release</label>
              <Input
                value={value.targetRelease}
                onChange={(e) => onChange({ ...value, targetRelease: e.target.value })}
                placeholder="e.g. v1.5 / 15 Nov 2026"
              />
            </div>
          </div>
        </div>
      )}

      {/* A. TEST SCOPE */}
      {(activeSection === "all" || activeSection === "scope") && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-light)]">
            A. TEST SCOPE
          </h3>
          <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-3">
            <div>
              <p className="mb-1.5 text-xs font-semibold text-[var(--foreground)]">Jenis Transaksi</p>
              <div className="flex flex-wrap gap-4">
                {["Transaksional", "Non-Transaksional"].map((t) =>
                  checkboxItem(
                    value.scope.transactionTypes.includes(t),
                    () => updateScope({ transactionTypes: toggleItem(value.scope.transactionTypes, t) }),
                    t
                  )
                )}
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-xs font-semibold text-[var(--foreground)]">Area Pengujian</p>
              <div className="flex flex-wrap gap-4">
                {["Brinesia", "Brinsapp", "Core System", "Data"].map((area) =>
                  checkboxItem(
                    value.scope.areaChecks.includes(area),
                    () => updateScope({ areaChecks: toggleItem(value.scope.areaChecks, area) }),
                    area
                  )
                )}
              </div>
            </div>

            <div className="grid gap-3 pt-1 sm:grid-cols-2">
              <div className="space-y-1.5 rounded border border-[var(--border)] bg-[var(--background)] p-2.5">
                <p className="text-xs font-semibold text-[var(--foreground)]">Brinesia</p>
                <div className="flex flex-wrap gap-3">
                  {["BRINESIA UWREAS", "BRINESIA Cabang"].map((f) =>
                    checkboxItem(
                      value.scope.brinesiaFrontend.includes(f),
                      () => updateScope({ brinesiaFrontend: toggleItem(value.scope.brinesiaFrontend, f) }),
                      f
                    )
                  )}
                </div>
                <Input
                  value={value.scope.brinesiaFrontendOther}
                  onChange={(e) => updateScope({ brinesiaFrontendOther: e.target.value })}
                  placeholder="Frontend lain…"
                  className="h-7 text-xs"
                />
                <div className="flex flex-wrap gap-3 pt-1">
                  {["Melalui Middleware", "Proses Backend Brinesia (tanpa middleware)"].map((b) =>
                    checkboxItem(
                      value.scope.brinesiaBackend.includes(b),
                      () => updateScope({ brinesiaBackend: toggleItem(value.scope.brinesiaBackend, b) }),
                      b
                    )
                  )}
                </div>
              </div>

              <div className="space-y-1.5 rounded border border-[var(--border)] bg-[var(--background)] p-2.5">
                <p className="text-xs font-semibold text-[var(--foreground)]">Brinsapp</p>
                <div className="flex flex-wrap gap-3">
                  {["Brinsurf", "E-office"].map((f) =>
                    checkboxItem(
                      value.scope.brinsappFrontend.includes(f),
                      () => updateScope({ brinsappFrontend: toggleItem(value.scope.brinsappFrontend, f) }),
                      f
                    )
                  )}
                </div>
                <Input
                  value={value.scope.brinsappFrontendOther}
                  onChange={(e) => updateScope({ brinsappFrontendOther: e.target.value })}
                  placeholder="Aplikasi lain…"
                  className="h-7 text-xs"
                />
                <div className="flex flex-wrap gap-3 pt-1">
                  {["Melalui Middleware", "Proses Backend Brinsapp (tanpa middleware)"].map((b) =>
                    checkboxItem(
                      value.scope.brinsappBackend.includes(b),
                      () => updateScope({ brinsappBackend: toggleItem(value.scope.brinsappBackend, b) }),
                      b
                    )
                  )}
                </div>
              </div>

              <div className="space-y-1.5 rounded border border-[var(--border)] bg-[var(--background)] p-2.5">
                <p className="text-xs font-semibold text-[var(--foreground)]">Core System</p>
                <div className="flex flex-wrap gap-3">
                  {["Claim", "Policy Processing", "Reasuransi", "Finance", "Upload", "Master Data"].map((c) =>
                    checkboxItem(
                      value.scope.coreSystem.includes(c),
                      () => updateScope({ coreSystem: toggleItem(value.scope.coreSystem, c) }),
                      c
                    )
                  )}
                </div>
              </div>

              <div className="space-y-1.5 rounded border border-[var(--border)] bg-[var(--background)] p-2.5">
                <p className="text-xs font-semibold text-[var(--foreground)]">Data Engineer</p>
                <div className="flex flex-wrap gap-3">
                  {[
                    "Validasi Matching Data",
                    "Functional Application",
                    "Performance Test",
                    "Load Test",
                    "Job Ingestion",
                  ].map((d) =>
                    checkboxItem(
                      value.scope.dataEngineer.includes(d),
                      () => updateScope({ dataEngineer: toggleItem(value.scope.dataEngineer, d) }),
                      d
                    )
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Out of Scope</label>
              <Textarea
                rows={2}
                value={value.scope.outOfScope}
                onChange={(e) => updateScope({ outOfScope: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Impacted Module / Area</label>
              <Textarea
                rows={2}
                value={value.scope.impactedModule}
                onChange={(e) => updateScope({ impactedModule: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Dependency / Integration</label>
              <Textarea
                rows={2}
                value={value.scope.dependencyIntegration}
                onChange={(e) => updateScope({ dependencyIntegration: e.target.value })}
              />
            </div>
          </div>
        </div>
      )}

      {/* B. TESTING TYPE & C. TEST DELIVERABLES */}
      {(activeSection === "all" || activeSection === "scope") && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-light)]">
              B. TESTING TYPE
            </h3>
            <div className="flex flex-wrap gap-3">
              {TESTING_TYPE_OPTIONS.map((t) =>
                checkboxItem(
                  value.testingTypes.includes(t),
                  () => onChange({ ...value, testingTypes: toggleItem(value.testingTypes, t) }),
                  t
                )
              )}
            </div>
            <Input
              value={value.testingTypeOther}
              onChange={(e) => onChange({ ...value, testingTypeOther: e.target.value })}
              placeholder="Other testing type…"
              className="h-8 text-xs"
            />
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-light)]">
              C. TEST DELIVERABLES
            </h3>
            <div className="flex flex-wrap gap-3">
              {DELIVERABLE_OPTIONS.map((d) =>
                checkboxItem(
                  value.deliverables.includes(d),
                  () => onChange({ ...value, deliverables: toggleItem(value.deliverables, d) }),
                  d
                )
              )}
            </div>
            <Input
              value={value.deliverableOther}
              onChange={(e) => onChange({ ...value, deliverableOther: e.target.value })}
              placeholder="Other deliverable…"
              className="h-8 text-xs"
            />
          </div>
        </div>
      )}

      {/* D. TEST ENVIRONMENT & TEST DATA */}
      {(activeSection === "all" || activeSection === "scope") && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-light)]">
            D. TEST ENVIRONMENT &amp; TEST DATA
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Environment / Build</label>
              <Input
                value={value.environment.envBuild}
                onChange={(e) =>
                  onChange({ ...value, environment: { ...value.environment, envBuild: e.target.value } })
                }
                placeholder="e.g. Development / https://dev-app-..."
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Test Account &amp; Data</label>
              <Input
                value={value.environment.testAccountData}
                onChange={(e) =>
                  onChange({ ...value, environment: { ...value.environment, testAccountData: e.target.value } })
                }
                placeholder="e.g. Account Rexy / Admin"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Dependency</label>
              <Input
                value={value.environment.dependency}
                onChange={(e) =>
                  onChange({ ...value, environment: { ...value.environment, dependency: e.target.value } })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Notes</label>
              <Input
                value={value.environment.notes}
                onChange={(e) =>
                  onChange({ ...value, environment: { ...value.environment, notes: e.target.value } })
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* E. TEST APPROACH & F. RESOURCE */}
      {(activeSection === "all" || activeSection === "schedule") && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-light)]">
              E. TEST APPROACH
            </h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Scenario Coverage</label>
                <Textarea
                  rows={2}
                  value={value.approach.scenarioCoverage}
                  onChange={(e) =>
                    onChange({ ...value, approach: { ...value.approach, scenarioCoverage: e.target.value } })
                  }
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Regression</label>
                <Textarea
                  rows={2}
                  value={value.approach.regression}
                  onChange={(e) =>
                    onChange({ ...value, approach: { ...value.approach, regression: e.target.value } })
                  }
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Additional</label>
                <Textarea
                  rows={2}
                  value={value.approach.additional}
                  onChange={(e) =>
                    onChange({ ...value, approach: { ...value.approach, additional: e.target.value } })
                  }
                />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-light)]">
                F. RESOURCE &amp; RESPONSIBILITY
              </h3>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  onChange({
                    ...value,
                    resources: [...value.resources, { role: "", nama: "", responsibility: "" }],
                  })
                }
              >
                <IconPlus size={13} /> Add Row
              </Button>
            </div>
            <div className="space-y-2">
              {value.resources.map((res, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_1fr_1.5fr_auto] gap-2">
                  <Input
                    value={res.role}
                    placeholder="Role"
                    onChange={(e) => {
                      const next = [...value.resources];
                      next[idx] = { ...res, role: e.target.value };
                      onChange({ ...value, resources: next });
                    }}
                  />
                  <Input
                    value={res.nama}
                    placeholder="Nama"
                    onChange={(e) => {
                      const next = [...value.resources];
                      next[idx] = { ...res, nama: e.target.value };
                      onChange({ ...value, resources: next });
                    }}
                  />
                  <Input
                    value={res.responsibility}
                    placeholder="Responsibility"
                    onChange={(e) => {
                      const next = [...value.resources];
                      next[idx] = { ...res, responsibility: e.target.value };
                      onChange({ ...value, resources: next });
                    }}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      onChange({ ...value, resources: value.resources.filter((_, i) => i !== idx) })
                    }
                    className="px-2 text-[var(--muted)] hover:text-[var(--error-foreground)]"
                  >
                    <IconTrash size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-light)]">
                G. TESTING SCHEDULE
              </h3>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  onChange({
                    ...value,
                    schedule: [...value.schedule, { activity: "", start: "", end: "", pic: "", status: "" }],
                  })
                }
              >
                <IconPlus size={13} /> Add Activity
              </Button>
            </div>
            <div className="space-y-2">
              {value.schedule.map((row, idx) => (
                <div key={idx} className="grid grid-cols-[1.4fr_1fr_1fr_1fr_1fr_auto] gap-2">
                  <Input
                    value={row.activity}
                    placeholder="Activity"
                    onChange={(e) => {
                      const next = [...value.schedule];
                      next[idx] = { ...row, activity: e.target.value };
                      onChange({ ...value, schedule: next });
                    }}
                  />
                  <Input
                    type="date"
                    value={row.start}
                    onChange={(e) => {
                      const next = [...value.schedule];
                      next[idx] = { ...row, start: e.target.value };
                      onChange({ ...value, schedule: next });
                    }}
                  />
                  <Input
                    type="date"
                    value={row.end}
                    onChange={(e) => {
                      const next = [...value.schedule];
                      next[idx] = { ...row, end: e.target.value };
                      onChange({ ...value, schedule: next });
                    }}
                  />
                  <Input
                    value={row.pic}
                    placeholder="PIC"
                    onChange={(e) => {
                      const next = [...value.schedule];
                      next[idx] = { ...row, pic: e.target.value };
                      onChange({ ...value, schedule: next });
                    }}
                  />
                  <Input
                    value={row.status}
                    placeholder="Status"
                    onChange={(e) => {
                      const next = [...value.schedule];
                      next[idx] = { ...row, status: e.target.value };
                      onChange({ ...value, schedule: next });
                    }}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      onChange({ ...value, schedule: value.schedule.filter((_, i) => i !== idx) })
                    }
                    className="px-2 text-[var(--muted)] hover:text-[var(--error-foreground)]"
                  >
                    <IconTrash size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-light)]">
                Entry Criteria
              </h3>
              <div className="flex flex-col gap-2">
                {ENTRY_CRITERIA_OPTIONS.map((item) =>
                  checkboxItem(
                    value.entryCriteria.includes(item),
                    () => onChange({ ...value, entryCriteria: toggleItem(value.entryCriteria, item) }),
                    item
                  )
                )}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-light)]">
                Exit Criteria
              </h3>
              <div className="flex flex-col gap-2">
                {EXIT_CRITERIA_OPTIONS.map((item) =>
                  checkboxItem(
                    value.exitCriteria.includes(item),
                    () => onChange({ ...value, exitCriteria: toggleItem(value.exitCriteria, item) }),
                    item
                  )
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SIGN-OFF */}
      {(activeSection === "all" || activeSection === "signoff") && (
        <div className="space-y-4">
          {projectId && planId && onSignatureWorkflowChange && (
            <DocumentSignaturePanel
              projectId={projectId}
              docType="qa_test_plan"
              docId={planId}
              docTitle={`QA Test Plan - ${value.projectModuleName || "Test Plan"}`}
              slots={signatureSlots}
              workflow={signatureWorkflow ?? null}
              onWorkflowChange={onSignatureWorkflowChange}
            />
          )}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-light)]">
            Sign-off &amp; Approval
          </h3>
          <div className="max-w-xs">
            <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Kota &amp; Tanggal</label>
            <Input
              value={value.signOff.cityDate}
              onChange={(e) =>
                onChange({ ...value, signOff: { ...value.signOff, cityDate: e.target.value } })
              }
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5 rounded-lg border border-[var(--border)] p-3">
              <p className="text-xs font-semibold text-[var(--muted)]">Pembuat</p>
              <Input
                value={value.signOff.makerName}
                placeholder="Nama"
                onChange={(e) =>
                  onChange({ ...value, signOff: { ...value.signOff, makerName: e.target.value } })
                }
              />
              <Input
                value={value.signOff.makerRole}
                placeholder="Jabatan"
                onChange={(e) =>
                  onChange({ ...value, signOff: { ...value.signOff, makerRole: e.target.value } })
                }
              />
            </div>
            <div className="space-y-1.5 rounded-lg border border-[var(--border)] p-3">
              <p className="text-xs font-semibold text-[var(--muted)]">Mengetahui 1</p>
              <Input
                value={value.signOff.reviewer1Name}
                placeholder="Nama"
                onChange={(e) =>
                  onChange({ ...value, signOff: { ...value.signOff, reviewer1Name: e.target.value } })
                }
              />
              <Input
                value={value.signOff.reviewer1Role}
                placeholder="Jabatan"
                onChange={(e) =>
                  onChange({ ...value, signOff: { ...value.signOff, reviewer1Role: e.target.value } })
                }
              />
            </div>
            <div className="space-y-1.5 rounded-lg border border-[var(--border)] p-3">
              <p className="text-xs font-semibold text-[var(--muted)]">Mengetahui 2</p>
              <Input
                value={value.signOff.reviewer2Name}
                placeholder="Nama"
                onChange={(e) =>
                  onChange({ ...value, signOff: { ...value.signOff, reviewer2Name: e.target.value } })
                }
              />
              <Input
                value={value.signOff.reviewer2Role}
                placeholder="Jabatan"
                onChange={(e) =>
                  onChange({ ...value, signOff: { ...value.signOff, reviewer2Role: e.target.value } })
                }
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 rounded-lg border border-[var(--border)] p-3">
              <p className="text-xs font-semibold text-[var(--muted)]">Disetujui 1</p>
              <Input
                value={value.signOff.approver1Name}
                placeholder="Nama"
                onChange={(e) =>
                  onChange({ ...value, signOff: { ...value.signOff, approver1Name: e.target.value } })
                }
              />
              <Input
                value={value.signOff.approver1Role}
                placeholder="Jabatan"
                onChange={(e) =>
                  onChange({ ...value, signOff: { ...value.signOff, approver1Role: e.target.value } })
                }
              />
            </div>
            <div className="space-y-1.5 rounded-lg border border-[var(--border)] p-3">
              <p className="text-xs font-semibold text-[var(--muted)]">Disetujui 2</p>
              <Input
                value={value.signOff.approver2Name}
                placeholder="Nama"
                onChange={(e) =>
                  onChange({ ...value, signOff: { ...value.signOff, approver2Name: e.target.value } })
                }
              />
              <Input
                value={value.signOff.approver2Role}
                placeholder="Jabatan"
                onChange={(e) =>
                  onChange({ ...value, signOff: { ...value.signOff, approver2Role: e.target.value } })
                }
              />
            </div>
          </div>
        </div>
        </div>
      )}
    </div>
  );
}
