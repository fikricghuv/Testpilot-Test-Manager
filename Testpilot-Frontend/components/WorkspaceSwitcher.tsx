"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { IconChevronDown, IconCheck, IconPlus } from "@tabler/icons-react";
import { POPUP_ENTER, POPUP_EXIT } from "@/lib/motion";
import {
  createAdditionalWorkspace,
  listWorkspaces,
  switchWorkspace,
  type WorkspaceListItem,
} from "@/lib/api";
import { Button, Field, FieldError, FieldLabel, Input, Modal } from "@/components/ui";
import { avatarColor } from "@/lib/avatarColors";

function roleLabel(role?: string): string {
  const n = (role ?? "").trim().toLowerCase();
  if (n === "owner") return "Owner";
  if (n === "manager") return "Manager";
  return "QA Engineer";
}

function planLabel(plan?: string): string {
  return plan === "pro" ? "Pro" : "Launch";
}

export default function WorkspaceSwitcher({ isCollapsed }: { isCollapsed: boolean }) {
  const [workspaces, setWorkspaces] = useState<WorkspaceListItem[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);

  const loadWorkspaces = async () => {
    try {
      const data = await listWorkspaces();
      setWorkspaces(data);
    } catch {
      // Not onboarded yet, or request failed — switcher just stays empty.
    }
  };

  useEffect(() => {
    queueMicrotask(() => {
    loadWorkspaces();
  });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setIsOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [isOpen]);

  const active = workspaces.find((w) => w.isActive) ?? workspaces[0];
  if (!active) return null;

  async function handleSwitch(id: string) {
    if (id === active.id) {
      setIsOpen(false);
      return;
    }
    setError("");
    setSwitchingId(id);
    try {
      await switchWorkspace(id);
      setIsOpen(false);
      // Hard navigation: /projects and every other page here fetch their data
      // client-side on mount, so a same-route router.push()/refresh() would not
      // re-run those fetches. A full reload guarantees everything reflects the
      // newly active workspace.
      window.location.assign("/projects");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to switch workspace");
      setSwitchingId(null);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreateError("");
    if (!orgName.trim()) {
      setCreateError("Workspace name is required");
      return;
    }
    setCreating(true);
    try {
      await createAdditionalWorkspace({ orgName: orgName.trim() });
      setOrgName("");
      setIsCreateOpen(false);
      window.location.assign("/projects");
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Failed to create workspace");
      setCreating(false);
    }
  }

  return (
    <div ref={menuRef} className="relative border-b-[0.5px] border-[var(--sidebar-border)] p-[var(--sb-pad)]">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        title={isCollapsed ? active.name : undefined}
        className="sb-row border border-transparent text-left transition-colors hover:bg-[var(--sidebar-accent)]"
        aria-label="Switch workspace"
      >
        {/* Proportional monogram box (--sb-icon × --sb-icon, radius --sb-icon / 4) centered on spine. */}
        <span
          className="sb-icon-box rounded-[calc(var(--sb-icon)/4)] text-[length:calc(var(--sb-icon)*0.625)] font-semibold leading-none text-white"
          style={{ backgroundColor: avatarColor(active.id || active.name) }}
        >
          {active.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="sb-label flex min-w-0 flex-1 items-center gap-[var(--sb-gap)]">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium leading-tight text-[var(--foreground)]">{active.name}</span>
          </span>
          <IconChevronDown stroke={1.5} className="h-[var(--sb-icon)] w-[var(--sb-icon)] shrink-0 text-[var(--muted-soft)]" />
        </span>
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            data-slot="popover-content"
            initial={{ opacity: 0, scale: 0.97, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: POPUP_ENTER }}
            exit={{ opacity: 0, scale: 0.97, y: -4, transition: POPUP_EXIT }}
            style={{ transformOrigin: "top left" }}
            className="shadow-menu absolute left-2 top-full z-40 mt-1 flex max-h-[min(70vh,26rem)] w-64 flex-col rounded-[8px] bg-[var(--popover)] p-1 text-[var(--popover-foreground)]"
          >
            <div data-testid="workspace-switcher-list" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {workspaces.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  disabled={switchingId === w.id}
                  onClick={() => handleSwitch(w.id)}
                  className="flex w-full items-center gap-2.5 rounded-[4px] px-2.5 py-1.5 text-left text-[13px] font-medium text-[var(--popover-foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-60"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{w.name}</span>
                    <span className="block truncate text-[11px] text-[var(--muted-foreground)]">
                      {roleLabel(w.role)} · {planLabel(w.plan)}
                    </span>
                  </span>
                  {w.isActive && <IconCheck className="h-[14px] w-[14px] shrink-0 text-[var(--foreground)]" />}
                </button>
              ))}
            </div>
            {error && <p className="px-2.5 py-1 text-[11px] text-[var(--destructive)]">{error}</p>}
            <div className="my-1 shrink-0 border-t-[0.5px] border-[var(--border)]" />
            <button
              type="button"
              data-testid="create-workspace-action"
              onClick={() => {
                setIsOpen(false);
                setIsCreateOpen(true);
              }}
              className="flex w-full shrink-0 items-center gap-2.5 rounded-[4px] px-2.5 py-1.5 text-left text-[13px] font-medium text-[var(--popover-foreground)] transition-colors hover:bg-[var(--accent)]"
            >
              <IconPlus className="h-[14px] w-[14px] shrink-0" />
              Create new workspace
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <Modal open={isCreateOpen} onClose={() => setIsCreateOpen(false)} title="Create workspace" className="max-w-[420px]">
        <form onSubmit={handleCreate} className="space-y-4">
          <Field>
            <FieldLabel htmlFor="newOrgName">Organization / workspace name</FieldLabel>
            <Input
              id="newOrgName"
              type="text"
              value={orgName}
              onChange={(e) => {
                setOrgName(e.target.value);
                if (createError) setCreateError("");
              }}
              placeholder="My Team"
              disabled={creating}
              autoFocus
              aria-invalid={Boolean(createError)}
            />
            {createError && <FieldError>{createError}</FieldError>}
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setIsCreateOpen(false)} disabled={creating}>
              Cancel
            </Button>
            <Button type="submit" disabled={creating}>
              {creating ? "Creating…" : "Create"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
