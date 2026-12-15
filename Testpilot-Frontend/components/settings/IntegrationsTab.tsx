"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { IconBrandTelegram } from "@tabler/icons-react";
import {
  getBillingInfo,
  getIntegrationStatus,
  getTelegramIntegration,
  disconnectIntegration,
  type BillingInfo,
  type IntegrationConnectionStatus,
  type IntegrationProvider,
  type TelegramIntegrationStatus,
} from "@/lib/api";
import { Button, Card, Select, Skeleton } from "@/components/ui";
import PricingModal from "@/components/PricingModal";
import { useAppData } from "@/components/app/AppDataProvider";

const PROVIDERS: {
  id: IntegrationProvider;
  name: string;
  description: string;
  proOnly: boolean;
  icon: React.ReactNode;
}[] = [
  {
    id: "jira",
    name: "Jira",
    description: "Import tickets from Jira to use as knowledge base for test generation.",
    proOnly: false,
    icon: (
      <svg viewBox="0 0 24 24" className="w-6 h-6 text-white dark:text-[#09090b]" fill="currentColor">
        <path d="M11.53 2c0 2.4 1.97 4.35 4.35 4.35h1.78v1.7c0 2.4 1.94 4.34 4.34 4.35V2.84a.84.84 0 0 0-.84-.84H11.53ZM6.77 6.8a4.362 4.362 0 0 0 4.34 4.34h1.8v1.72a4.362 4.362 0 0 0 4.34 4.34V7.63a.84.84 0 0 0-.84-.84H6.77ZM2 11.6c0 2.4 1.95 4.34 4.35 4.35h1.78v1.71c0 2.4 1.95 4.35 4.35 4.35V12.44a.84.84 0 0 0-.84-.84H2Z" />
      </svg>
    ),
  },
  {
    id: "linear",
    name: "Linear",
    description: "Import issues from Linear to use as knowledge base for test generation.",
    proOnly: true,
    icon: (
      <svg viewBox="0 0 24 24" className="w-6 h-6 text-white dark:text-[#09090b]" fill="currentColor">
        <path d="M2.28 15.36 8.64 21.7c-3.14-.55-5.79-3.2-6.36-6.34Zm-.27-2.06L14.7 22c.34.02.68.02 1.02 0L1.99 8.98c-.02.34-.02.68.02 1.02Zm.5-3.14L15.84 21.5a10.9 10.9 0 0 0 1.87-1.1L3.6 6.29a10.9 10.9 0 0 0-1.09 1.87Zm1.9-2.98L18.82 18.5a11 11 0 0 0 1.28-1.55L5.06 5.9a11 11 0 0 0-1.55 1.28Zm2.71-2.2L21.02 15.87A11 11 0 0 0 22 1.98L8.12 1a11 11 0 0 0-1.9 1.98Z" />
      </svg>
    ),
  },
  {
    id: "notion",
    name: "Notion",
    description: "Import pages from a Notion database to use as knowledge base for test generation.",
    proOnly: false,
    icon: (
      <svg viewBox="0 0 24 24" className="w-6 h-6 text-white dark:text-[#09090b]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round">
        <rect x="4" y="3.5" width="16" height="17" rx="2.5" />
        <path d="M9 16.5v-9l6 9v-9" />
      </svg>
    ),
  },
];

export default function IntegrationsTab() {
  const { workspace, projects } = useAppData();
  const [billingInfo, setBillingInfo] = useState<BillingInfo | null>(null);
  const [statuses, setStatuses] = useState<Record<string, IntegrationConnectionStatus>>({});
  const [selectedTelegramProjectId, setSelectedTelegramProjectId] = useState<string>("");
  const [telegramStatus, setTelegramStatus] = useState<TelegramIntegrationStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [disconnectingProvider, setDisconnectingProvider] = useState<IntegrationProvider | null>(null);
  // A real synchronous guard: two clicks fired before React flushes setDisconnectingProvider both
  // read the same stale (null) state, so that alone doesn't stop a fast double-click. A ref is
  // mutated and read back immediately, in the same tick.
  const disconnectingRef = useRef(false);
  const [pricingOpen, setPricingOpen] = useState(false);

  const canManage = (workspace?.role || "member").toLowerCase() === "owner";
  const isPro = billingInfo?.enabled === false || billingInfo?.plan === "pro";

  const loadData = useCallback(async () => {
    try {
      const [billing, jira, linear, notion] = await Promise.all([
        getBillingInfo().catch(() => null),
        getIntegrationStatus("jira").catch(() => ({ connected: false }) as IntegrationConnectionStatus),
        getIntegrationStatus("linear").catch(() => ({ connected: false }) as IntegrationConnectionStatus),
        getIntegrationStatus("notion").catch(() => ({ connected: false }) as IntegrationConnectionStatus),
      ]);
      setBillingInfo(billing);
      setStatuses({ jira, linear, notion });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load integrations.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => { void loadData(); });
  }, [loadData]);

  const activeTelegramProjectId = selectedTelegramProjectId || projects[0]?.id || "";

  useEffect(() => {
    if (!activeTelegramProjectId) return;
    let cancelled = false;
    getTelegramIntegration(activeTelegramProjectId)
      .then((res) => {
        if (!cancelled) setTelegramStatus(res);
      })
      .catch(() => {
        if (!cancelled) setTelegramStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTelegramProjectId]);

  async function handleDisconnect(provider: IntegrationProvider) {
    if (!canManage) return;
    if (disconnectingRef.current) return;
    disconnectingRef.current = true;
    setDisconnectingProvider(provider);
    setMessage(null);
    setError(null);
    try {
      await disconnectIntegration(provider);
      setMessage(`${PROVIDERS.find((p) => p.id === provider)?.name ?? "Integration"} disconnected.`);
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to disconnect.");
    } finally {
      disconnectingRef.current = false;
      setDisconnectingProvider(null);
    }
  }

  if (loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-semibold text-[var(--foreground)]">Integrations</h2>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Connect Jira, Linear, Notion, and more once for the whole workspace, then pick which projects use them.
        </p>
      </div>

      {message && (
        <p className="rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)] px-3 py-2 text-sm text-[var(--foreground)]">
          {message}
        </p>
      )}
      {error && (
        <p className="rounded-lg border border-[var(--error)]/40 bg-[color-mix(in_oklab,var(--error)_8%,white)] px-3 py-2 text-sm text-[var(--error-foreground)]">
          {error}
        </p>
      )}

      <Card className="p-4 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-[var(--foreground)]">App integrations</h3>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Once connected, go to a project&apos;s Settings → Integrations tab to pick which remote project, team or database feeds it.
          </p>
        </div>

        {PROVIDERS.map((provider) => {
          const status = statuses[provider.id];
          const locked = provider.proOnly && !isPro && !status?.connected;
          return (
            <div
              key={provider.id}
              data-testid={`integration-card-${provider.id}`}
              className={`rounded-lg border border-[var(--border)] p-4 flex items-start gap-4 ${locked ? "opacity-75" : ""}`}
            >
              <div className={`shrink-0 w-10 h-10 rounded-lg flex items-center justify-center ${locked ? "bg-[var(--surface-tertiary)]" : "bg-[var(--brand-primary)]"}`}>
                {locked ? (
                  <svg viewBox="0 0 24 24" className="w-5 h-5 text-[var(--muted-soft)]" fill="none" stroke="currentColor" strokeWidth={2}>
                    <rect x="4" y="10" width="16" height="10" rx="2" />
                    <path d="M8 10V7a4 4 0 0 1 8 0v3" strokeLinecap="round" />
                  </svg>
                ) : (
                  provider.icon
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-[var(--foreground)]">{provider.name}</h3>
                  {provider.proOnly && !isPro && (
                    <span className="inline-flex items-center rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--accent-light)]">
                      Requires Pro
                    </span>
                  )}
                </div>
                <p className="text-xs text-[var(--muted)] mt-0.5">{provider.description}</p>
                {status?.connected && (
                  <div className="mt-2 space-y-1">
                    <div className="flex items-center gap-2">
                      {status.needsReconnect ? (
                        <>
                          <span className="inline-block w-2 h-2 rounded-full bg-[var(--warning)]" />
                          <span data-testid={`integration-needs-reconnect-${provider.id}`} className="text-xs text-[var(--warning-foreground)] font-medium">
                            {provider.name} needs to be reconnected
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="inline-block w-2 h-2 rounded-full bg-[var(--success)]" />
                          <span className="text-xs text-[var(--success-foreground)] font-medium">Connected</span>
                        </>
                      )}
                      {status.siteUrl && (
                        <>
                          <span className="text-xs text-[var(--muted-soft)]">·</span>
                          <a
                            href={status.siteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs text-[var(--accent-light)] hover:underline truncate"
                          >
                            {status.siteUrl}
                          </a>
                        </>
                      )}
                    </div>
                    {status.connectedProjects && status.connectedProjects.length > 0 && (
                      <p className="text-xs text-[var(--muted)]">
                        Used by {status.connectedProjects.length} project{status.connectedProjects.length > 1 ? "s" : ""}:{" "}
                        {/* The key is immutable, so labelling by it made a renamed project look un-renamed.
                            The name comes live from the API; the key is only the fallback for a blank name. */}
                        {status.connectedProjects.map((p) => p.projectName?.trim() || p.projectKey).join(", ")}
                      </p>
                    )}
                  </div>
                )}
              </div>
              <div className="shrink-0 flex flex-col gap-2">
                {status?.connected ? (
                  <>
                    <Link
                      href={`/settings/integrations/${provider.id}`}
                      data-testid={`integration-manage-${provider.id}`}
                      // A connection this deployment can no longer renew is fixed on the Manage page (disconnect, then connect again).
                      aria-label={status.needsReconnect ? `Reconnect ${provider.name}` : undefined}
                      className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-secondary)] transition-colors text-center"
                    >
                      {status.needsReconnect ? "Reconnect" : "Manage"}
                    </Link>
                    {canManage && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleDisconnect(provider.id)}
                        data-testid={`integration-disconnect-${provider.id}`}
                        disabled={disconnectingProvider === provider.id}
                        className="border-[var(--error)]/50 text-[var(--error-foreground)] hover:bg-[color-mix(in_oklab,var(--error)_8%,white)]"
                      >
                        Disconnect
                      </Button>
                    )}
                  </>
                ) : locked ? (
                  <Button type="button" size="sm" data-testid={`integration-upgrade-${provider.id}`} onClick={() => setPricingOpen(true)}>
                    Upgrade to Pro
                  </Button>
                ) : (
                  <Link
                    href={`/settings/integrations/${provider.id}`}
                    data-testid={`integration-configure-${provider.id}`}
                    className="inline-flex h-9 items-center justify-center rounded-[10px] border border-transparent bg-[var(--brand-primary)] px-3.5 text-[13px] font-semibold text-white dark:text-[#09090b] shadow-sm transition-colors hover:bg-[var(--brand-hover)]"
                  >
                    Configure
                  </Link>
                )}
              </div>
            </div>
          );
        })}

        {/* Telegram Integration (configured per project) */}
        <div
          data-testid="integration-card-telegram"
          className="rounded-lg border border-[var(--border)] p-4 flex items-start gap-4"
        >
          <div className="shrink-0 w-10 h-10 rounded-lg bg-[var(--brand-primary)] flex items-center justify-center">
            <IconBrandTelegram className="w-5 h-5 text-white dark:text-[#09090b]" stroke={1.75} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-[var(--foreground)]">Telegram</h3>
              {activeTelegramProjectId && telegramStatus?.connected && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    telegramStatus.enabled
                      ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "bg-[var(--surface-tertiary)] text-[var(--muted)]"
                  }`}
                >
                  {telegramStatus.enabled ? "Connected" : "Paused"}
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--muted)] mt-0.5">
              Send project notifications (bugs, test runs, comments, and Asisten QA updates) to a Telegram chat or group. Configured per project.
            </p>
            {projects.length > 0 ? (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {projects.length > 1 && (
                  <Select
                    value={activeTelegramProjectId}
                    onChange={(e) => setSelectedTelegramProjectId(e.target.value)}
                    aria-label="Select project for Telegram integration"
                    className="h-8 w-auto min-w-[180px] px-2 py-1 text-xs"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.key})
                      </option>
                    ))}
                  </Select>
                )}
                {activeTelegramProjectId && telegramStatus?.connected && (
                  <span className="text-xs text-[var(--muted)]">
                    Forwarding to chat {telegramStatus.chatId}
                  </span>
                )}
              </div>
            ) : (
              <p className="mt-2 text-xs text-[var(--muted-soft)]">Create a project first to configure Telegram notifications.</p>
            )}
          </div>
          <div className="shrink-0">
            {activeTelegramProjectId ? (
              <Link
                href={`/projects/${activeTelegramProjectId}/settings/integrations/telegram`}
                data-testid="integration-configure-telegram"
                className="inline-flex h-9 items-center justify-center rounded-[10px] border border-transparent bg-[var(--brand-primary)] px-3.5 text-[13px] font-semibold text-white dark:text-[#09090b] shadow-sm transition-colors hover:bg-[var(--brand-hover)]"
              >
                {activeTelegramProjectId && telegramStatus?.connected ? "Manage" : "Configure"}
              </Link>
            ) : (
              <Link
                href="/projects"
                className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-secondary)] transition-colors inline-block"
              >
                Go to Projects
              </Link>
            )}
          </div>
        </div>

        {!canManage && (
          <p className="text-xs text-[var(--muted)]">Only the workspace owner can connect or disconnect integrations.</p>
        )}

        {/* Placeholder for future integrations */}
        <div className="rounded-lg border border-dashed border-[var(--border)] p-4 flex items-center gap-4 opacity-60">
          <div className="shrink-0 w-10 h-10 rounded-lg bg-[var(--surface-tertiary)] flex items-center justify-center">
            <svg className="w-5 h-5 text-[var(--muted-soft)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
          </div>
          <div>
            <h3 className="text-sm font-medium text-[var(--muted)]">More integrations coming soon</h3>
            <p className="text-xs text-[var(--muted-soft)] mt-0.5">Slack, GitHub, Azure DevOps and more.</p>
          </div>
        </div>
      </Card>

      <PricingModal open={pricingOpen} onClose={() => setPricingOpen(false)} billingInfo={billingInfo} />
    </div>
  );
}
