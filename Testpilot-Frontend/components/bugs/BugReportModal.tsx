"use client";

import { useState } from "react";
import { IconFileSpreadsheet, IconLoader2, IconPrinter } from "@tabler/icons-react";
import { downloadBugsPdfReport, getBugAttachmentDownloadUrl, type BugItem } from "@/lib/api";
import { markdownToPlainText } from "@/lib/markdown";
import { formatDate } from "@/lib/date";
import { Button, Modal } from "@/components/ui";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function csvCell(value: unknown): string {
  const str = String(value ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

export function exportBugsCsv(bugs: BugItem[], projectName: string) {
  const headers = [
    "Bug ID",
    "Title",
    "Status",
    "Severity",
    "Priority",
    "Assignee",
    "Reporter",
    "Linked Test Cases",
    "Linked Test Runs",
    "External Issue",
    "BetterBugs URL",
    "Evidence Files",
    "Created Date",
    "Due Date",
    "Description",
  ];

  const rows = bugs.map((b) => {
    const linkedCases = b.links
      .filter((l) => l.testcaseExternalId || l.testcaseTitle)
      .map((l) => [l.testcaseExternalId, l.testcaseTitle].filter(Boolean).join(" - "))
      .join("; ");
    const linkedRuns = [...new Set(b.links.map((l) => l.cycleName).filter(Boolean))].join("; ");
    const evidenceFiles = b.attachments.map((a) => a.fileName).join("; ");

    return [
      b.externalId,
      b.title,
      b.status,
      b.severity ?? "Unspecified",
      b.priority ?? "Untriaged",
      b.assigneeName ?? "Unassigned",
      b.reporterName || b.reporterEmail || "",
      linkedCases,
      linkedRuns,
      b.integrationIssueKey || b.externalUrl || "",
      b.betterbugsUrl || "",
      evidenceFiles,
      b.createdAt ? formatDate(b.createdAt) : "",
      b.dueDate ?? "",
      markdownToPlainText(b.description || ""),
    ]
      .map(csvCell)
      .join(",");
  });

  const csvContent = "\uFEFF" + [headers.map(csvCell).join(","), ...rows].join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const safeProject = (projectName || "project").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const dateTag = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `bug-report-${safeProject || "project"}-${dateTag}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function badgeColors(kind: "status" | "severity" | "priority", value: string): { bg: string; fg: string; border: string } {
  if (kind === "status") {
    switch (value) {
      case "Open":
        return { bg: "#fee2e2", fg: "#b91c1c", border: "#fca5a5" };
      case "In Progress":
        return { bg: "#dbeafe", fg: "#1d4ed8", border: "#93c5fd" };
      case "Reopened":
        return { bg: "#fef3c7", fg: "#b45309", border: "#fcd34d" };
      case "Closed":
        return { bg: "#dcfce7", fg: "#15803d", border: "#86efac" };
      default:
        return { bg: "#f1f5f9", fg: "#475569", border: "#cbd5e1" };
    }
  }
  if (kind === "severity") {
    switch (value) {
      case "Critical":
        return { bg: "#fee2e2", fg: "#991b1b", border: "#fca5a5" };
      case "High":
        return { bg: "#ffedd5", fg: "#c2410c", border: "#fdba74" };
      case "Medium":
        return { bg: "#fef3c7", fg: "#b45309", border: "#fcd34d" };
      case "Low":
        return { bg: "#e0f2fe", fg: "#0369a1", border: "#7dd3fc" };
      default:
        return { bg: "#f1f5f9", fg: "#475569", border: "#cbd5e1" };
    }
  }
  return { bg: "#f1f5f9", fg: "#334155", border: "#cbd5e1" };
}

function renderPill(kind: "status" | "severity" | "priority", label: string): string {
  const c = badgeColors(kind, label);
  return `<span class="pill" style="background:${c.bg};color:${c.fg};border-color:${c.border};">${escapeHtml(label)}</span>`;
}

export function exportBugsPdfReport({
  bugs,
  projectId,
  projectName,
  generatedBy,
  filterSummary,
  includeEvidence,
  includeDetails,
}: {
  bugs: BugItem[];
  projectId: string;
  projectName: string;
  generatedBy: string;
  filterSummary: string;
  includeEvidence: boolean;
  includeDetails: boolean;
}) {
  const win = window.open("", "_blank", "width=1024,height=780");
  if (!win) {
    alert("Popup diblokir browser. Izinkan popup untuk mencetak atau menyimpan PDF.");
    return;
  }

  const counts = {
    total: bugs.length,
    open: bugs.filter((b) => b.status === "Open").length,
    inProgress: bugs.filter((b) => b.status === "In Progress").length,
    reopened: bugs.filter((b) => b.status === "Reopened").length,
    closed: bugs.filter((b) => b.status === "Closed").length,
    critical: bugs.filter((b) => b.severity === "Critical").length,
    high: bugs.filter((b) => b.severity === "High").length,
    medium: bugs.filter((b) => b.severity === "Medium").length,
    low: bugs.filter((b) => b.severity === "Low").length,
  };

  const generatedAt = new Date().toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const summaryRows = bugs
    .map((b, idx) => {
      const linkedCases = b.links
        .filter((l) => l.testcaseExternalId || l.testcaseTitle)
        .map((l) => [l.testcaseExternalId, l.testcaseTitle].filter(Boolean).join(" "))
        .join(", ");
      const evidenceTotal = b.attachments.length + (b.betterbugsUrl ? 1 : 0);
      return `
        <tr>
          <td class="center">${idx + 1}</td>
          <td class="mono">${escapeHtml(b.externalId || "—")}</td>
          <td>${escapeHtml(b.title)}</td>
          <td>${renderPill("status", b.status)}</td>
          <td>${renderPill("severity", b.severity ?? "Unspecified")}</td>
          <td>${renderPill("priority", b.priority ?? "—")}</td>
          <td>${escapeHtml(b.assigneeName ?? "Unassigned")}</td>
          <td>${escapeHtml(linkedCases || "—")}</td>
          <td class="center">${evidenceTotal}</td>
          <td>${escapeHtml(b.createdAt ? formatDate(b.createdAt) : "—")}</td>
        </tr>`;
    })
    .join("");

  const detailCards = includeDetails
    ? bugs
        .map((b, idx) => {
          const descText = markdownToPlainText(b.description || "").trim();
          const linkedList = b.links
            .map((l) => {
              const tc = [l.testcaseExternalId, l.testcaseTitle].filter(Boolean).join(" — ");
              const run = l.cycleName ? `Run: ${l.cycleName}` : "";
              return [tc, run].filter(Boolean).join(" | ");
            })
            .filter(Boolean);

          const imageAttachments = includeEvidence
            ? b.attachments.filter((a) => a.contentType.startsWith("image/"))
            : [];
          const otherAttachments = includeEvidence
            ? b.attachments.filter((a) => !a.contentType.startsWith("image/"))
            : [];

          const evidenceHtml = includeEvidence
            ? `
              <div class="evidence-section">
                <div class="sub-label">Evidence / Attachments (${b.attachments.length})</div>
                ${
                  b.betterbugsUrl
                    ? `<div class="meta-line">BetterBugs: <span class="mono">${escapeHtml(b.betterbugsUrl)}</span></div>`
                    : ""
                }
                ${
                  imageAttachments.length > 0
                    ? `<div class="evidence-grid">
                        ${imageAttachments
                          .map(
                            (att) => `
                          <div class="evidence-item">
                            <img src="${escapeHtml(getBugAttachmentDownloadUrl(projectId, att.id))}" alt="${escapeHtml(att.fileName)}" />
                            <div class="evidence-caption">${escapeHtml(att.fileName)}</div>
                          </div>`
                          )
                          .join("")}
                      </div>`
                    : ""
                }
                ${
                  otherAttachments.length > 0
                    ? `<ul class="file-list">
                        ${otherAttachments
                          .map((att) => `<li>${escapeHtml(att.fileName)} (${Math.max(1, Math.round(att.fileSize / 1024))} KB)</li>`)
                          .join("")}
                      </ul>`
                    : ""
                }
                ${
                  b.attachments.length === 0 && !b.betterbugsUrl
                    ? `<div class="muted-note">No evidence attached.</div>`
                    : ""
                }
              </div>`
            : "";

          return `
            <div class="bug-card">
              <div class="bug-card-header">
                <div>
                  <span class="bug-index">#${idx + 1}</span>
                  <span class="bug-key">${escapeHtml(b.externalId || "BUG")}</span>
                  <span class="bug-title">${escapeHtml(b.title)}</span>
                </div>
                <div class="bug-pills">
                  ${renderPill("status", b.status)}
                  ${renderPill("severity", b.severity ?? "Unspecified")}
                  ${b.priority ? renderPill("priority", b.priority) : ""}
                </div>
              </div>
              <table class="meta-table">
                <tr>
                  <th>Reporter</th><td>${escapeHtml(b.reporterName || b.reporterEmail || "—")}</td>
                  <th>Assignee</th><td>${escapeHtml(b.assigneeName ?? "Unassigned")}</td>
                </tr>
                <tr>
                  <th>Created Date</th><td>${escapeHtml(b.createdAt ? formatDate(b.createdAt) : "—")}</td>
                  <th>Due Date</th><td>${escapeHtml(b.dueDate || "—")}</td>
                </tr>
                ${
                  b.integrationIssueKey || b.externalUrl
                    ? `<tr><th>External Tracker</th><td colspan="3">${escapeHtml([b.integrationIssueKey, b.externalUrl].filter(Boolean).join(" — "))}</td></tr>`
                    : ""
                }
                ${
                  linkedList.length > 0
                    ? `<tr><th>Linked Test Cases / Runs</th><td colspan="3">${linkedList.map(escapeHtml).join("<br/>")}</td></tr>`
                    : ""
                }
              </table>
              <div class="desc-box">
                <div class="sub-label">Description / Steps &amp; Findings</div>
                <div class="desc-text">${descText ? escapeHtml(descText).replaceAll("\n", "<br/>") : '<span class="muted-note">No description provided.</span>'}</div>
              </div>
              ${evidenceHtml}
            </div>`;
        })
        .join("")
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Bug Findings Report - ${escapeHtml(projectName || "Project")}</title>
  <style>
    @page { size: A4; margin: 14mm 12mm 14mm 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 10pt;
      line-height: 1.4;
      color: #1e293b;
      margin: 0;
      padding: 0;
    }
    .doc-header {
      border-bottom: 2.5px solid #2b4c7e;
      padding-bottom: 10px;
      margin-bottom: 14px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 12px;
    }
    .doc-title {
      font-size: 15pt;
      font-weight: 700;
      color: #1e3a5f;
      letter-spacing: 0.4px;
      margin: 0 0 3px 0;
    }
    .doc-subtitle {
      font-size: 9.5pt;
      color: #475569;
      margin: 0;
    }
    .doc-meta {
      text-align: right;
      font-size: 8.5pt;
      color: #475569;
    }
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 8px;
      margin-bottom: 10px;
    }
    .stat-box {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 6px 8px;
      background: #f8fafc;
      text-align: center;
    }
    .stat-label { font-size: 8pt; color: #64748b; text-transform: uppercase; font-weight: 700; }
    .stat-val { font-size: 13pt; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .severity-bar {
      font-size: 8.5pt;
      color: #334155;
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 5px 10px;
      margin-bottom: 14px;
    }
    .section-heading {
      font-size: 11pt;
      font-weight: 700;
      color: #1e3a5f;
      margin: 14px 0 6px 0;
      border-left: 3.5px solid #3b6998;
      padding-left: 8px;
    }
    table.summary-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 8.5pt;
      margin-bottom: 16px;
    }
    table.summary-table th, table.summary-table td {
      border: 1px solid #cbd5e1;
      padding: 5px 6px;
      vertical-align: top;
      text-align: left;
    }
    table.summary-table th {
      background: #3b6998;
      color: #ffffff;
      font-weight: 700;
    }
    table.summary-table tr:nth-child(even) td { background: #f8fafc; }
    .center { text-align: center !important; }
    .mono { font-family: "Courier New", Courier, monospace; font-size: 8.5pt; }
    .pill {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 999px;
      border: 1px solid transparent;
      font-size: 7.5pt;
      font-weight: 700;
      white-space: nowrap;
    }
    .bug-card {
      border: 1px solid #cbd5e1;
      border-radius: 5px;
      margin-bottom: 12px;
      break-inside: avoid;
      page-break-inside: avoid;
      overflow: hidden;
    }
    .bug-card-header {
      background: #f1f5f9;
      border-bottom: 1px solid #cbd5e1;
      padding: 7px 10px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    .bug-index { font-size: 8.5pt; color: #64748b; font-weight: 700; margin-right: 5px; }
    .bug-key { font-family: "Courier New", Courier, monospace; font-size: 9pt; font-weight: 700; color: #1e3a5f; margin-right: 6px; }
    .bug-title { font-weight: 700; font-size: 9.5pt; color: #0f172a; }
    .bug-pills { display: flex; gap: 4px; flex-shrink: 0; }
    table.meta-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 8.5pt;
    }
    table.meta-table th, table.meta-table td {
      border-bottom: 1px solid #e2e8f0;
      border-right: 1px solid #e2e8f0;
      padding: 4px 8px;
      text-align: left;
      vertical-align: top;
    }
    table.meta-table th {
      width: 16%;
      background: #f8fafc;
      color: #475569;
      font-weight: 700;
    }
    table.meta-table td { width: 34%; }
    .desc-box, .evidence-section {
      padding: 8px 10px;
      border-bottom: 1px solid #e2e8f0;
    }
    .evidence-section { border-bottom: none; }
    .sub-label {
      font-size: 8pt;
      font-weight: 700;
      text-transform: uppercase;
      color: #475569;
      margin-bottom: 4px;
    }
    .desc-text { font-size: 9pt; color: #1e293b; white-space: normal; }
    .muted-note { font-size: 8.5pt; color: #94a3b8; font-style: italic; }
    .meta-line { font-size: 8.5pt; margin-bottom: 6px; }
    .evidence-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 8px;
      margin-top: 4px;
    }
    .evidence-item {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 4px;
      background: #ffffff;
      text-align: center;
    }
    .evidence-item img {
      max-width: 100%;
      max-height: 220px;
      object-fit: contain;
      display: block;
      margin: 0 auto;
    }
    .evidence-caption {
      font-size: 7.5pt;
      color: #475569;
      margin-top: 3px;
      word-break: break-all;
    }
    ul.file-list { margin: 4px 0 0 18px; padding: 0; font-size: 8.5pt; }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="doc-header">
    <div>
      <h1 class="doc-title">BUG / DEFECT FINDINGS REPORT</h1>
      <p class="doc-subtitle">Project: <strong>${escapeHtml(projectName || "Project")}</strong> &middot; Scope: ${escapeHtml(filterSummary)}</p>
    </div>
    <div class="doc-meta">
      <div>Generated: ${escapeHtml(generatedAt)}</div>
      <div>Prepared By: ${escapeHtml(generatedBy || "QA Team")}</div>
    </div>
  </div>

  <div class="stats-grid">
    <div class="stat-box"><div class="stat-label">Total Bugs</div><div class="stat-val">${counts.total}</div></div>
    <div class="stat-box"><div class="stat-label">Open</div><div class="stat-val" style="color:#b91c1c">${counts.open}</div></div>
    <div class="stat-box"><div class="stat-label">In Progress</div><div class="stat-val" style="color:#1d4ed8">${counts.inProgress}</div></div>
    <div class="stat-box"><div class="stat-label">Reopened</div><div class="stat-val" style="color:#b45309">${counts.reopened}</div></div>
    <div class="stat-box"><div class="stat-label">Closed</div><div class="stat-val" style="color:#15803d">${counts.closed}</div></div>
  </div>

  <div class="severity-bar">
    <strong>Severity Breakdown:</strong>
    Critical: <strong>${counts.critical}</strong> &nbsp;|&nbsp;
    High: <strong>${counts.high}</strong> &nbsp;|&nbsp;
    Medium: <strong>${counts.medium}</strong> &nbsp;|&nbsp;
    Low: <strong>${counts.low}</strong>
  </div>

  <div class="section-heading">1. Summary List of Findings (${bugs.length})</div>
  <table class="summary-table">
    <thead>
      <tr>
        <th class="center" style="width:26px;">#</th>
        <th style="width:90px;">Bug ID</th>
        <th>Title</th>
        <th style="width:74px;">Status</th>
        <th style="width:68px;">Severity</th>
        <th style="width:52px;">Priority</th>
        <th style="width:90px;">Assignee</th>
        <th style="width:115px;">Linked Case</th>
        <th class="center" style="width:50px;">Evid.</th>
        <th style="width:75px;">Created</th>
      </tr>
    </thead>
    <tbody>
      ${summaryRows || `<tr><td colspan="10" class="center">No bugs in selected scope.</td></tr>`}
    </tbody>
  </table>

  ${
    includeDetails && bugs.length > 0
      ? `<div class="section-heading">2. Detailed Bug Findings &amp; Evidence</div>${detailCards}`
      : ""
  }

  <script>
    (function () {
      var imgs = Array.prototype.slice.call(document.images || []);
      var triggered = false;
      function triggerPrint() {
        if (triggered) return;
        triggered = true;
        window.focus();
        window.print();
      }
      if (imgs.length === 0) {
        setTimeout(triggerPrint, 150);
        return;
      }
      var remaining = imgs.length;
      function done() {
        remaining -= 1;
        if (remaining <= 0) setTimeout(triggerPrint, 150);
      }
      imgs.forEach(function (img) {
        if (img.complete) {
          done();
        } else {
          img.addEventListener("load", done, { once: true });
          img.addEventListener("error", done, { once: true });
        }
      });
      setTimeout(triggerPrint, 4000);
    })();
  </script>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}

export default function BugReportModal({
  open,
  onClose,
  projectId,
  projectName,
  generatedBy,
  allBugs,
  filteredBugs,
  hasActiveFilters,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  projectName: string;
  generatedBy: string;
  allBugs: BugItem[];
  filteredBugs: BugItem[];
  hasActiveFilters: boolean;
}) {
  const [scope, setScope] = useState<"filtered" | "all">(hasActiveFilters ? "filtered" : "all");
  const [includeDetails, setIncludeDetails] = useState(true);
  const [includeEvidence, setIncludeEvidence] = useState(true);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const selectedBugs = scope === "filtered" ? filteredBugs : allBugs;
  const filterSummary =
    scope === "filtered" && hasActiveFilters
      ? `Filtered findings (${selectedBugs.length} of ${allBugs.length} bugs)`
      : `All findings (${selectedBugs.length} bugs)`;

  return (
    <Modal open={open} onClose={onClose} title="Export Bug Findings Report">
      <div className="space-y-4">
        <p className="text-[13px] text-[var(--muted)]">
          Generate a structured Defect Findings &amp; Evidence report for stakeholders or audit documentation.
        </p>

        <div className="space-y-2">
          <label className="block text-[12px] font-medium text-[var(--foreground)]">Scope</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setScope("filtered")}
              className={`rounded-lg border px-3 py-2 text-left text-[12.5px] transition-colors ${
                scope === "filtered"
                  ? "border-[var(--brand-primary)] bg-[var(--brand-soft)]/50 text-[var(--foreground)]"
                  : "border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-secondary)]"
              }`}
            >
              <div className="font-medium">Current View / Filtered</div>
              <div className="text-[11px] opacity-80">{filteredBugs.length} bugs</div>
            </button>
            <button
              type="button"
              onClick={() => setScope("all")}
              className={`rounded-lg border px-3 py-2 text-left text-[12.5px] transition-colors ${
                scope === "all"
                  ? "border-[var(--brand-primary)] bg-[var(--brand-soft)]/50 text-[var(--foreground)]"
                  : "border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-secondary)]"
              }`}
            >
              <div className="font-medium">All Project Bugs</div>
              <div className="text-[11px] opacity-80">{allBugs.length} bugs</div>
            </button>
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)]/50 p-3">
          <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--foreground)]">
            <input
              type="checkbox"
              checked={includeDetails}
              onChange={(e) => setIncludeDetails(e.target.checked)}
              className="accent-[var(--brand-primary)]"
            />
            Include detailed bug cards &amp; descriptions (PDF)
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--foreground)]">
            <input
              type="checkbox"
              checked={includeEvidence}
              disabled={!includeDetails}
              onChange={(e) => setIncludeEvidence(e.target.checked)}
              className="accent-[var(--brand-primary)] disabled:opacity-50"
            />
            Include screenshot evidence &amp; attachments (PDF)
          </label>
        </div>

        {pdfError ? (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            {pdfError}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <Button variant="secondary" disabled={exportingPdf} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="secondary"
            disabled={selectedBugs.length === 0 || exportingPdf}
            onClick={() => {
              exportBugsCsv(selectedBugs, projectName);
              onClose();
            }}
          >
            <IconFileSpreadsheet size={15} stroke={1.75} />
            Export CSV
          </Button>
          <Button
            variant="primary"
            disabled={selectedBugs.length === 0 || exportingPdf}
            onClick={async () => {
              setExportingPdf(true);
              setPdfError(null);
              try {
                await downloadBugsPdfReport(projectId, {
                  bugIds: selectedBugs.map((b) => b.id),
                  includeDetails,
                  includeEvidence: includeDetails && includeEvidence,
                  filterSummary,
                });
                onClose();
              } catch (err) {
                setPdfError(err instanceof Error ? err.message : "Failed to download Bug Report PDF.");
              } finally {
                setExportingPdf(false);
              }
            }}
          >
            {exportingPdf ? <IconLoader2 size={15} className="animate-spin" /> : <IconPrinter size={15} stroke={1.75} />}
            Download PDF
          </Button>
        </div>
      </div>
    </Modal>
  );
}
