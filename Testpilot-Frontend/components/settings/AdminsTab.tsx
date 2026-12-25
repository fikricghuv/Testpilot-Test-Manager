"use client";

import { useEffect, useState } from "react";
import {
  authMe,
  getAdminList,
  getUserErrorMessage,
  addPlatformAdmin,
  removePlatformAdmin,
} from "@/lib/api";
import { ConfirmModal, ErrorBanner } from "@/components/ui";
import { avatarColor } from "@/lib/avatarColors";
import { formatDate } from "@/lib/date";

type PlatformAdmin = {
  id: string;
  userId: string;
  role: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  createdAt: string;
  grantedBy?: {
    email: string;
    name: string;
  };
};

export default function AdminsTab() {
  const [admins, setAdmins] = useState<PlatformAdmin[]>([]);
  const [loading, setLoading] = useState(true);
  const [isOwner, setIsOwner] = useState(false);
  const [email, setEmail] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [addSuccess, setAddSuccess] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<PlatformAdmin | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([authMe(), getAdminList()])
      .then(([me, list]) => {
        if (me) {
          const currentAdmin = list.find(
            (a: PlatformAdmin) => a.userId === me.userId
          );
          setIsOwner(currentAdmin?.role === "owner");
        }
        setAdmins(list);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleAdd = async () => {
    if (!email.trim()) return;
    setAdding(true);
    setAddError(null);
    setAddSuccess(null);

    try {
      await addPlatformAdmin(email.trim());
      setAddSuccess(`${email.trim()} added as platform admin`);
      setEmail("");
      const list = await getAdminList();
      setAdmins(list);
    } catch (e) {
      setAddError(getUserErrorMessage(e, "Failed to add admin"));
    } finally {
      setAdding(false);
    }
  };

  const handleRemove = async (admin: PlatformAdmin) => {
    setRemovingId(admin.id);
    setRemoveError(null);
    try {
      await removePlatformAdmin(admin.id);
      setAdmins((prev) => prev.filter((a) => a.id !== admin.id));
      setPendingRemoval(null);
    } catch (e) {
      setRemoveError(getUserErrorMessage(e, "Failed to remove admin"));
    } finally {
      setRemovingId(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-base font-semibold text-[var(--foreground)]">Manage Admins</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">Loading...</p>
        </div>
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div
              key={i}
              className="h-[72px] animate-pulse rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)]"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h2 className="text-base font-semibold text-[var(--foreground)]">Manage Admins</h2>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Platform administrators who can access and manage workspace-level settings.
        </p>
      </div>

      {/* Add admin form (owner only) */}
      {isOwner && (
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5">
          <h3 className="text-[15px] font-semibold text-[var(--foreground)] mb-3">
            Add Platform Admin
          </h3>
          <div className="flex items-center gap-3">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAdd()}
              placeholder="Enter user email address"
              className="flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-4 py-2.5 text-[14px] text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:border-[var(--brand-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--brand-primary)]"
            />
            <button
              type="button"
              onClick={handleAdd}
              disabled={adding || !email.trim()}
              className="cursor-pointer rounded-xl bg-[var(--brand-primary)] px-5 py-2.5 text-[14px] font-semibold text-white hover:bg-[var(--brand-hover)] transition-colors disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
            >
              {adding ? "Adding..." : "Add Admin"}
            </button>
          </div>
          <ErrorBanner
            message={addError}
            onDismiss={() => setAddError(null)}
            compact
            className="mt-2.5"
          />
          {addSuccess && (
            <p className="mt-2 text-[13px] text-[var(--success-foreground)]">
              {addSuccess}
            </p>
          )}
          <p className="mt-2 text-[12px] text-[var(--muted)]">
            The user must already have a RuangQA account. Admins can view all
            platform data. Only owners can manage other admins.
          </p>
        </div>
      )}

      {/* Admins list */}
      <div className="space-y-3">
        {admins.map((admin) => (
          <div
            key={admin.id}
            className="flex items-center justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] px-5 py-4"
          >
            <div className="flex items-center gap-4">
              {/* Avatar */}
              {/* Seeded like every other person avatar — part of Basecamp 10198836413. Id first: it's
                  the one field that can't be edited or changed, unlike email or name. */}
              <div
                className="flex h-10 w-10 items-center justify-center rounded-full text-[14px] font-medium text-white"
                style={{ backgroundColor: avatarColor(admin.id || admin.email || admin.name || "") }}
              >
                {admin.name
                  ? admin.name
                      .split(" ")
                      .map((n) => n[0])
                      .join("")
                      .slice(0, 2)
                      .toUpperCase()
                  : admin.email[0].toUpperCase()}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[15px] font-semibold text-[var(--foreground)]">
                    {admin.name || admin.email.split("@")[0]}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${
                      admin.role === "owner"
                        ? "bg-[var(--ai-soft)] text-[var(--ai-primary)]"
                        : "bg-[var(--brand-soft)] text-[var(--accent-light)]"
                    }`}
                  >
                    {admin.role}
                  </span>
                </div>
                <p className="text-[13px] text-[var(--muted)]">
                  {admin.email}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4">
              <div className="text-right">
                {admin.grantedBy && (
                  <p className="text-[12px] text-[var(--muted)]">
                    Added by {admin.grantedBy.name || admin.grantedBy.email}
                  </p>
                )}
                <p className="text-[12px] text-[var(--muted)]">{formatDate(admin.createdAt)}</p>
              </div>

              {isOwner && admin.role !== "owner" && (
                <button
                  type="button"
                  onClick={() => {
                    setRemoveError(null);
                    setPendingRemoval(admin);
                  }}
                  disabled={removingId === admin.id}
                  className="cursor-pointer rounded-xl border border-[var(--error)]/30 px-3 py-1.5 text-[13px] font-semibold text-[var(--error-foreground)] hover:bg-[var(--error-soft)] transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {removingId === admin.id ? "Removing..." : "Remove"}
                </button>
              )}
            </div>
          </div>
        ))}

        {admins.length === 0 && (
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] px-5 py-12 text-center text-[15px] text-[var(--muted)]">
            No platform admins configured
          </div>
        )}
      </div>

      <ConfirmModal
        open={pendingRemoval !== null}
        title="Remove platform admin?"
        message={
          pendingRemoval
            ? `${pendingRemoval.name || pendingRemoval.email} (${pendingRemoval.email}) will lose platform admin access.`
            : ""
        }
        confirmLabel="Remove"
        loading={removingId !== null}
        loadingLabel="Removing…"
        error={removeError}
        onConfirm={() => {
          if (pendingRemoval) void handleRemove(pendingRemoval);
        }}
        onCancel={() => {
          if (removingId !== null) return;
          setPendingRemoval(null);
          setRemoveError(null);
        }}
      />
    </div>
  );
}
