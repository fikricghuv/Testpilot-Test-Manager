"use client";

import { useState } from "react";
import { IconCheck, IconDownload } from "@tabler/icons-react";
import { listWorkspaceMembers, updateWorkspace } from "@/lib/api";
import { useAppData } from "@/components/app/AppDataProvider";
import { Button, Field, FieldLabel, Input, Select } from "@/components/ui";

function parseWorkspaceSettings(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return {};
}

export default function QaOperationsTab() {
  const { workspace, refetchCurrentUser } = useAppData();

  const initialQaOps = (() => {
    const settings = parseWorkspaceSettings(workspace?.settings);
    const ops = settings.qaOperations;
    return ops && typeof ops === "object" ? (ops as Record<string, unknown>) : {};
  })();

  const [securityTeamEmail, setSecurityTeamEmail] = useState<string>(() =>
    typeof initialQaOps.securityTeamEmail === "string" ? initialQaOps.securityTeamEmail : ""
  );
  const [weeklyCutoffDay, setWeeklyCutoffDay] = useState<string>(() =>
    typeof initialQaOps.weeklyCutoffDay === "string" ? initialQaOps.weeklyCutoffDay : "friday"
  );
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const role = String(workspace?.role || "qa_engineer").toLowerCase();
  const canEdit = role === "owner" || role === "manager";

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit) return;
    setSaving(true);
    setError(null);
    setSavedNotice(false);
    try {
      const currentSettings = parseWorkspaceSettings(workspace?.settings);
      const nextSettings = {
        ...currentSettings,
        qaOperations: {
          securityTeamEmail: securityTeamEmail.trim() || undefined,
          weeklyCutoffDay,
        },
      };
      await updateWorkspace({ settings: nextSettings });
      refetchCurrentUser();
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan pengaturan QA Operations.");
    } finally {
      setSaving(false);
    }
  }

  async function handleExportBackup() {
    setExporting(true);
    setError(null);
    try {
      const members = await listWorkspaceMembers().catch(() => []);
      const snapshot = {
        exportedAt: new Date().toISOString(),
        workspace: {
          id: workspace?.id,
          name: workspace?.name,
          slug: workspace?.slug,
          country: workspace?.country ?? null,
          timezone: workspace?.timezone ?? null,
          settings: parseWorkspaceSettings(workspace?.settings),
        },
        members: members.map((m) => ({
          userId: m.userId,
          name: m.name,
          email: m.email,
          role: m.role,
          hasSignature: Boolean(m.hasSignature),
        })),
      };
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `workspace-config-${workspace?.slug || "backup"}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengunduh backup konfigurasi.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleSave}
        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-5"
      >
        <div className="border-b border-[var(--border)] pb-3">
          <h2 className="text-base font-semibold text-[var(--foreground)]">QA Operations</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Pengaturan standar operasional QA untuk seluruh project di workspace ini.
          </p>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel>Default Email Tim Security (Outlook)</FieldLabel>
            <Input
              type="email"
              value={securityTeamEmail}
              onChange={(e) => setSecurityTeamEmail(e.target.value)}
              placeholder="Contoh: security@brins.co.id"
              disabled={!canEdit}
            />
            <p className="mt-1 text-[11px] text-[var(--muted)]">
              Otomatis dipakai pada modal Request Security Testing jika project belum mengatur email khusus.
            </p>
          </Field>

          <Field>
            <FieldLabel>Hari Cut-off Weekly Report</FieldLabel>
            <Select
              value={weeklyCutoffDay}
              onChange={(e) => setWeeklyCutoffDay(e.target.value)}
              disabled={!canEdit}
            >
              <option value="friday">Jumat (Default)</option>
              <option value="thursday">Kamis</option>
              <option value="monday">Senin</option>
            </Select>
            <p className="mt-1 text-[11px] text-[var(--muted)]">
              Acuan jadwal cut-off pengumpulan laporan mingguan QA Member &amp; POD.
            </p>
          </Field>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
          <span className="text-xs text-[var(--muted)]">
            {!canEdit ? "Hanya Owner / Manager yang dapat mengubah pengaturan ini." : ""}
          </span>
          <Button type="submit" variant="primary" disabled={saving || !canEdit}>
            {savedNotice ? <IconCheck size={15} /> : null}
            {saving ? "Menyimpan…" : savedNotice ? "Tersimpan!" : "Save QA Operations"}
          </Button>
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div>
          <h3 className="text-sm font-semibold text-[var(--foreground)]">Backup Konfigurasi Workspace</h3>
          <p className="mt-0.5 text-xs text-[var(--muted)]">
            Unduh snapshot JSON konfigurasi workspace, pengaturan QA Operations, dan daftar role/status TTD member.
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={() => void handleExportBackup()} disabled={exporting}>
          <IconDownload size={14} />
          {exporting ? "Mengunduh…" : "Export Config (.json)"}
        </Button>
      </div>
    </div>
  );
}
