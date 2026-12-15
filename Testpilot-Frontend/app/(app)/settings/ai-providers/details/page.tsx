"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { IconRefresh } from "@tabler/icons-react";
import {
  getWorkspaceAiKeyBalance,
  listWorkspaceAiKeys,
  type WorkspaceAiKey,
  type WorkspaceAiKeyBalance,
} from "@/lib/api";
import { Button, Card, StatusChip } from "@/components/ui";
import { AiProvidersDetailsSkeleton } from "@/components/skeletons";
import { PageHeader, StandardPageLayout, Breadcrumbs } from "@/components/workflows";
import { useAppData } from "@/components/app/AppDataProvider";

function formatBalanceAmount(currency: string, amount: string): string {
  const symbol = currency === "CNY" ? "¥" : currency === "USD" ? "$" : `${currency} `;
  return `${symbol}${amount} ${currency}`;
}

export default function AiProviderDetailsPage() {
  const router = useRouter();
  const { currentUser, workspace } = useAppData();
  const [keys, setKeys] = useState<WorkspaceAiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshingKeyId, setRefreshingKeyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const role = (workspace?.role || "member").toLowerCase();

  const loadData = useCallback(async () => {
    try {
      const aiData = await listWorkspaceAiKeys();
      setKeys(aiData.keys || []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load AI providers.");
    } finally {
      setLoading(false);
    }
  }, []);

  async function handleRefreshBalance(keyId: string) {
    setRefreshingKeyId(keyId);
    try {
      const balance: WorkspaceAiKeyBalance = await getWorkspaceAiKeyBalance(keyId);
      setKeys((prev) => prev.map((item) => (item.id === keyId ? { ...item, creditBalance: balance } : item)));
    } catch (err) {
      setKeys((prev) =>
        prev.map((item) =>
          item.id === keyId
            ? {
                ...item,
                creditBalance: {
                  available: false,
                  balances: [],
                  error: err instanceof Error ? err.message : "Failed to refresh balance",
                },
              }
            : item,
        ),
      );
    } finally {
      setRefreshingKeyId(null);
    }
  }

  useEffect(() => {
    if (!currentUser) router.replace("/login");
    else void loadData();
  }, [loadData, router, currentUser]);

  const breadcrumb = (
    <Breadcrumbs
      items={[
        { label: workspace?.name || "Workspace", href: "/dashboard" },
        { label: "Workspace settings", href: "/settings?tab=ai" },
        { label: "AI provider details" },
      ]}
    />
  );

  if (loading) {
    return (
      <StandardPageLayout header={<PageHeader title="AI provider details" breadcrumb={breadcrumb} />}>
        <AiProvidersDetailsSkeleton />
      </StandardPageLayout>
    );
  }

  return (
    <StandardPageLayout
      header={
        <PageHeader
          title="AI provider details"
          subtitle="Review workspace provider configuration, custom API endpoints, authentication headers, and model names."
          breadcrumb={breadcrumb}
          actions={<Link href="/settings?tab=ai" className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--surface-secondary)]">Back to AI providers</Link>}
        />
      }
    >
      {error && <p className="rounded-lg border border-[var(--error)]/40 bg-[var(--error-soft)] px-3 py-2 text-sm text-[var(--error-foreground)]">{error}</p>}
      {role !== "owner" && (
        <Card className="p-4">
          <p className="text-sm text-[var(--muted)]">Only workspace owners can add or change providers. This page is read-only for your role.</p>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {keys.map((key) => (
          <Card key={key.id} className="p-4 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[var(--foreground)]">{key.name}</h2>
                <p className="mt-1 text-sm text-[var(--muted)]">{key.provider.toUpperCase()}</p>
              </div>
              <StatusChip tone={key.active ? "success" : "neutral"}>{key.active ? "Active" : "Inactive"}</StatusChip>
            </div>
            <dl className="grid gap-3 text-sm">
              <div>
                <dt className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--muted-soft)]">Model</dt>
                <dd className="mt-1 text-[var(--foreground)]">{key.defaultModel || "Default provider model"}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--muted-soft)]">API URL</dt>
                <dd className="mt-1 break-all text-[var(--foreground)]">
                  {key.baseUrl ||
                    (key.provider === "anthropic"
                      ? "https://api.anthropic.com/v1/messages"
                      : key.provider === "deepseek"
                        ? "https://api.deepseek.com/v1/chat/completions"
                        : "https://api.openai.com/v1/chat/completions")}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--muted-soft)]">Authentication</dt>
                <dd className="mt-1 text-[var(--foreground)]">{key.authHeaderName || "Authorization"}: {(key.authScheme || "Bearer") ? `${key.authScheme || "Bearer"} ${key.maskedKey}` : key.maskedKey}</dd>
              </div>
              {key.provider.toLowerCase() === "deepseek" && (
                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)]/50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--muted-soft)]">
                      Remaining Credit
                    </dt>
                    <div className="flex items-center gap-2">
                      {key.creditBalance && !key.creditBalance.error && (
                        <StatusChip tone={key.creditBalance.available ? "success" : "warning"}>
                          {key.creditBalance.available ? "Available" : "Depleted"}
                        </StatusChip>
                      )}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={refreshingKeyId === key.id}
                        onClick={() => void handleRefreshBalance(key.id)}
                        className="!h-7 !px-2 text-xs"
                      >
                        <IconRefresh size={13} className={refreshingKeyId === key.id ? "animate-spin" : ""} />
                        {refreshingKeyId === key.id ? "Checking…" : "Refresh"}
                      </Button>
                    </div>
                  </div>
                  <dd className="mt-2">
                    {key.creditBalance?.error ? (
                      <p className="text-xs text-[var(--error-foreground)]">{key.creditBalance.error}</p>
                    ) : key.creditBalance?.balances && key.creditBalance.balances.length > 0 ? (
                      <div className="space-y-1.5">
                        {key.creditBalance.balances.map((b) => (
                          <div key={b.currency} className="flex flex-wrap items-baseline justify-between gap-2">
                            <span className="font-mono text-base font-semibold text-[var(--foreground)]">
                              {formatBalanceAmount(b.currency, b.totalBalance)}
                            </span>
                            <span className="text-xs text-[var(--muted)]">
                              Topped-up: {b.toppedUpBalance} · Granted: {b.grantedBalance}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--muted)]">
                        {key.active ? "Click Refresh to check balance." : "Key is inactive."}
                      </p>
                    )}
                  </dd>
                </div>
              )}
            </dl>
          </Card>
        ))}
        {keys.length === 0 && (
          <Card className="p-8 text-center text-sm text-[var(--muted)]">
            No AI providers have been added yet.
          </Card>
        )}
      </div>
    </StandardPageLayout>
  );
}
