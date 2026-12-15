import { api } from "./client";

export interface OnboardingResponse {
  organizationId: string;
  projectId: string;
  projectKey: string;
}

export interface CreateWorkspaceResponse {
  organizationId: string;
}

export async function createWorkspace(data: {
  orgName: string;
  /** ISO 3166-1 alpha-2. Soft signal for currency detection at checkout. */
  country?: string;
}): Promise<CreateWorkspaceResponse> {
  return api<CreateWorkspaceResponse>("/api/onboarding/workspace", {
    method: "POST",
    body: data,
  });
}

export async function createOrgAndProject(data: {
  orgName: string;
  projectKey: string;
  projectName: string;
  projectDescription?: string;
}): Promise<OnboardingResponse> {
  return api<OnboardingResponse>("/api/onboarding/org-and-project", {
    method: "POST",
    body: data,
  });
}

// Workspace (organization) – team members at workspace level; project access is by allocation
export interface WorkspaceInfo {
  id: string;
  name: string;
  slug: string;
  plan?: "launch" | "pro";
  role?: string;
  /** Self-reported ISO 3166-1 alpha-2 country; null when never provided. */
  country?: string | null;
  /** IANA zone that plan/run due dates ("due today", "overdue") are judged in. */
  timezone?: string;
  settings?: Record<string, unknown> | string;
  createdAt: string;
}

export interface WorkspaceMember {
  userId: string;
  email: string;
  name: string;
  role: string;
  joinedAt: string;
  hasSignature?: boolean;
}

export type WorkspaceRole = "owner" | "manager" | "team_lead" | "qa_engineer";

export async function getWorkspace(): Promise<WorkspaceInfo> {
  return api<WorkspaceInfo>("/api/workspace");
}

// Omit `country` / `timezone` to leave them untouched; pass "" to clear country.
export async function updateWorkspace(data: {
  name?: string;
  country?: string;
  timezone?: string;
  settings?: Record<string, unknown>;
}): Promise<WorkspaceInfo> {
  return api<WorkspaceInfo>("/api/workspace", {
    method: "PATCH",
    body: data,
  });
}

// Billing (TestPilot Cloud plans) — pricing is per workspace, not per seat.
export type BillingInterval = "monthly" | "annual";

export interface BillingInfo {
  /** False when server has no STRIPE_SECRET_KEY — billing UI should hide. */
  enabled: boolean;
  plan: "launch" | "pro";
  billingInterval: BillingInterval | null;
  status: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** Set while a subscription invoice is unpaid — Stripe is still retrying. */
  paymentFailedAt: string | null;
  /** When Launch limits start applying after a downgrade. */
  graceEndsAt: string | null;
  /** Downgraded, but still holding Pro-sized limits until graceEndsAt. */
  inGracePeriod: boolean;
  /** Grace window closed — Launch limits are now enforced. */
  limitsEnforced: boolean;
}

export async function getBillingInfo(): Promise<BillingInfo> {
  return api<BillingInfo>("/api/billing");
}

export type BillingCurrency = "usd" | "inr";

export interface BillingPricing {
  currency: BillingCurrency;
  monthlyAmount: number | null;
  annualAmount: number | null;
  /** Whether THIS visitor may choose INR — the server decides from the detected country. */
  inrAvailable: boolean;
  /** A past payment has fixed the currency in Stripe; it can no longer be changed. */
  currencyLocked: boolean;
}

// `currency` states a preference only — the server independently decides whether it's allowed
// (INR requires being detected in India) and rejects it otherwise. Omit for pure auto-detection.
export async function getBillingPricing(currency?: BillingCurrency): Promise<BillingPricing> {
  const query = currency ? `?currency=${currency}` : "";
  return api<BillingPricing>(`/api/billing/pricing${query}`);
}

// Pulls subscription state straight from Stripe. Called after checkout redirects back so the
// upgrade lands even if the webhook is late, dropped, or not configured.
export async function reconcileBilling(): Promise<BillingInfo> {
  return api<BillingInfo>("/api/billing/reconcile", { method: "POST" });
}

export interface BillingHistoryEntry {
  /** Machine-readable event, e.g. billing_upgraded / billing_payment_failed. */
  action: string;
  summary: string;
  detail: Record<string, unknown>;
  at: string;
}

export async function getBillingHistory(): Promise<BillingHistoryEntry[]> {
  return api<BillingHistoryEntry[]>("/api/billing/history");
}

export interface BillingInvoice {
  id: string;
  number: string | null;
  status: string | null;
  /** Minor units (paise / cents). */
  amountPaid: number;
  amountDue: number;
  currency: string;
  createdAt: string;
  hostedInvoiceUrl: string | null;
  invoicePdf: string | null;
}

export async function getBillingInvoices(): Promise<BillingInvoice[]> {
  return api<BillingInvoice[]>("/api/billing/invoices");
}

export async function createCheckoutSession(interval: BillingInterval, currency?: BillingCurrency): Promise<{ url: string }> {
  return api<{ url: string }>("/api/billing/checkout-session", {
    method: "POST",
    body: { interval, currency },
  });
}

export async function createPortalSession(): Promise<{ url: string }> {
  return api<{ url: string }>("/api/billing/portal-session", { method: "POST" });
}

export interface PlanUsageSummary {
  plan: "launch" | "pro";
  projectCount: number;
  /** The limits actually in force — Pro-sized while a downgraded workspace is in its grace window. */
  projectLimit: number | null;
  storageUsedBytes: number;
  storageLimitBytes: number;
  inGracePeriod: boolean;
  graceEndsAt: string | null;
  /** Where to send someone who needs more room than their plan allows. */
  supportContactEmail: string;
}

export async function getBillingUsage(): Promise<PlanUsageSummary> {
  return api<PlanUsageSummary>("/api/billing/usage");
}

export interface WorkspaceListItem extends WorkspaceInfo {
  isActive: boolean;
}

export async function listWorkspaces(): Promise<WorkspaceListItem[]> {
  return api<WorkspaceListItem[]>("/api/workspaces");
}

export async function createAdditionalWorkspace(data: {
  orgName: string;
}): Promise<CreateWorkspaceResponse> {
  return api<CreateWorkspaceResponse>("/api/workspaces", {
    method: "POST",
    body: data,
  });
}

export async function switchWorkspace(id: string): Promise<WorkspaceInfo> {
  return api<WorkspaceInfo>(`/api/workspaces/${id}/switch`, {
    method: "POST",
  });
}

export interface WorkspaceAiKeyBalanceItem {
  currency: string;
  totalBalance: string;
  grantedBalance: string;
  toppedUpBalance: string;
}

export interface WorkspaceAiKeyBalance {
  available: boolean;
  balances: WorkspaceAiKeyBalanceItem[];
  error?: string;
}

export interface WorkspaceAiKey {
  id: string;
  name: string;
  provider: string;
  defaultModel?: string;
  baseUrl?: string | null;
  authHeaderName?: string | null;
  authScheme?: string | null;
  active: boolean;
  maskedKey: string;
  creditBalance?: WorkspaceAiKeyBalance;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceAiProjectAllocation {
  projectId: string;
  projectKey: string;
  projectName: string;
  workspaceAiKeyId: string;
}

export interface WorkspaceAiKeysResponse {
  keys: WorkspaceAiKey[];
  projects: WorkspaceAiProjectAllocation[];
}

export async function listWorkspaceAiKeys(): Promise<WorkspaceAiKeysResponse> {
  return api<WorkspaceAiKeysResponse>("/api/workspace/ai-keys");
}

export async function getWorkspaceAiKeyBalance(
  keyId: string
): Promise<WorkspaceAiKeyBalance & { supported: boolean }> {
  return api<WorkspaceAiKeyBalance & { supported: boolean }>(`/api/workspace/ai-keys/${keyId}/balance`);
}

export async function createWorkspaceAiKey(data: {
  name: string;
  provider: string;
  apiKey: string;
  defaultModel?: string;
  baseUrl?: string;
  authHeaderName?: string;
  authScheme?: string;
}): Promise<WorkspaceAiKey> {
  return api<WorkspaceAiKey>("/api/workspace/ai-keys", {
    method: "POST",
    body: data,
  });
}

export async function deleteWorkspaceAiKey(keyId: string): Promise<void> {
  await api(`/api/workspace/ai-keys/${keyId}`, { method: "DELETE" });
}

export interface AiProviderOption {
  id: string;
  label: string;
  wire: "openai" | "anthropic" | "azure";
  /** Prefills the base-URL field; null means the provider's wire default is used. */
  defaultBaseUrl: string | null;
  requiresBaseUrl: boolean;
  optionalApiKey: boolean;
  defaultModel: string;
}

export async function listAiProviders(): Promise<{ providers: AiProviderOption[] }> {
  return api<{ providers: AiProviderOption[] }>("/api/workspace/ai-providers");
}

export interface ProviderModelOption {
  id: string;
  displayName: string;
}

export interface ProviderModelsResponse {
  models: ProviderModelOption[];
  /** "live" when read from the provider, "fallback" when the curated list was used. */
  source: "live" | "fallback";
  /** Why the fallback was used; empty for "live". */
  reason: string;
}

/** Lists the models a given key can actually reach. Never throws for provider-side
 *  failures — it degrades to a curated list so the settings form stays usable. */
export async function listProviderModels(data: {
  provider: string;
  apiKey?: string;
  keyId?: string;
  baseUrl?: string;
  authHeaderName?: string;
  authScheme?: string;
}): Promise<ProviderModelsResponse> {
  return api<ProviderModelsResponse>("/api/workspace/ai-keys/models", {
    method: "POST",
    body: data,
  });
}

export async function allocateWorkspaceAiKeyToProject(data: {
  projectId: string;
  workspaceAiKeyId?: string;
}): Promise<void> {
  await api("/api/workspace/ai-keys/allocations", {
    method: "POST",
    body: data,
  });
}

export async function listWorkspaceMembers(): Promise<WorkspaceMember[]> {
  return api<WorkspaceMember[]>("/api/workspace/members");
}

export async function addWorkspaceMember(data: { email?: string; userId?: string; role?: string }): Promise<void> {
  await api("/api/workspace/members", { method: "POST", body: data });
}

export async function removeWorkspaceMember(userId: string): Promise<void> {
  await api(`/api/workspace/members/${userId}`, { method: "DELETE" });
}

export async function changeWorkspaceMemberRole(userId: string, role: string): Promise<void> {
  await api("/api/workspace/members/role", { method: "POST", body: { userId, role } });
}

export interface InviteProject {
  id: string;
  name: string;
}

export interface WorkspaceInvitation {
  id: string;
  email: string;
  role: string;
  status: "pending" | "accepted" | "expired" | "cancelled";
  expiresAt: string;
  createdAt: string;
  invitedByName: string | null;
  invitedByEmail: string | null;
  projects: InviteProject[];
}

export async function listWorkspaceInvitations(): Promise<WorkspaceInvitation[]> {
  return api<WorkspaceInvitation[]>("/api/workspace/invitations");
}

export async function createWorkspaceInvitation(data: {
  email: string;
  role?: string;
  projectIds?: string[];
}): Promise<WorkspaceInvitation> {
  return api<WorkspaceInvitation>("/api/workspace/invitations", { method: "POST", body: data });
}

export async function cancelWorkspaceInvitation(invitationId: string): Promise<void> {
  await api(`/api/workspace/invitations/${invitationId}`, { method: "DELETE" });
}

export async function resendWorkspaceInvitation(invitationId: string): Promise<void> {
  await api(`/api/workspace/invitations/${invitationId}/resend`, { method: "POST" });
}

/** @deprecated use cancelWorkspaceInvitation */
export async function revokeWorkspaceInvitation(invitationId: string): Promise<void> {
  return cancelWorkspaceInvitation(invitationId);
}

export interface InviteDetails {
  id: string;
  organizationId: string | null;
  organizationName: string | null;
  email: string;
  role: string;
  status: "pending" | "accepted" | "expired" | "cancelled" | "declined";
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
  projects: InviteProject[];
  hasAccount: boolean;
}

export async function getInvitationByToken(token: string): Promise<InviteDetails> {
  return api<InviteDetails>(`/api/invitations/${token}`);
}

export async function acceptInvitation(token: string): Promise<{ accepted: boolean; organizationId: string | null }> {
  return api<{ accepted: boolean; organizationId: string | null }>(`/api/invitations/${token}/accept`, {
    method: "POST",
  });
}

export async function declineInvitation(token: string): Promise<{ declined: boolean }> {
  return api<{ declined: boolean }>(`/api/invitations/${token}/decline`, {
    method: "POST",
  });
}

export async function registerFromInvitation(
  token: string,
  data: { name: string; password: string }
): Promise<{ userId: string; organizationId: string }> {
  return api<{ userId: string; organizationId: string }>(`/api/invitations/${token}/register`, {
    method: "POST",
    body: data,
  });
}

export interface WorkspaceProjectAccessMember {
  userId: string;
  email: string;
  name: string;
  workspaceRole: string;
  projectRoles: Record<string, string>;
}

export interface WorkspaceProjectInfo {
  id: string;
  key: string;
  name: string;
}

export interface WorkspaceProjectAccessMatrix {
  projects: WorkspaceProjectInfo[];
  members: WorkspaceProjectAccessMember[];
}

export async function getWorkspaceProjectAccess(): Promise<WorkspaceProjectAccessMatrix> {
  return api<WorkspaceProjectAccessMatrix>("/api/workspace/project-access");
}

export async function setWorkspaceProjectAccess(data: { projectId: string; userId: string; role: string }): Promise<void> {
  await api("/api/workspace/project-access", { method: "PUT", body: data });
}

export async function removeWorkspaceProjectAccess(data: { projectId: string; userId: string }): Promise<void> {
  await api("/api/workspace/project-access", { method: "DELETE", body: data });
}

// Projects
