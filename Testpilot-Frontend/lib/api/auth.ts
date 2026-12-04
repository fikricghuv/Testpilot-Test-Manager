import { api } from "./client";

export async function authMe(): Promise<{
  userId: string;
  email: string | null;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  mobileNumber: string | null;
  signatureDataUrl?: string | null;
  profileComplete: boolean;
  isPlatformAdmin?: boolean;
  hasPassword?: boolean;
} | null> {
  try {
    return await api<{
      userId: string;
      email: string | null;
      name: string | null;
      firstName: string | null;
      lastName: string | null;
      mobileNumber: string | null;
      signatureDataUrl?: string | null;
      profileComplete: boolean;
      isPlatformAdmin?: boolean;
      hasPassword?: boolean;
    }>("/api/auth/me");
  } catch {
    return null;
  }
}

export async function updateProfile(data: {
  firstName?: string;
  lastName?: string;
  mobileNumber?: string;
  signatureDataUrl?: string | null;
}): Promise<{
  userId: string;
  email: string | null;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  mobileNumber: string | null;
  signatureDataUrl?: string | null;
  profileComplete: boolean;
  isPlatformAdmin?: boolean;
  hasPassword?: boolean;
}> {
  return api("/api/auth/me", { method: "PATCH", body: data });
}

export async function completeProfile(data: { firstName: string; lastName: string; mobileNumber?: string }): Promise<void> {
  await api("/api/auth/complete-profile", { method: "POST", body: data });
}

// --- Platform Admin APIs ---

export type BrandingSettings = {
  productName: string;
  logoUrl: string;
};

export async function getBranding(): Promise<BrandingSettings> {
  return api<BrandingSettings>("/api/branding");
}

export async function getAdminList() {
  return api<
    Array<{
      id: string;
      userId: string;
      role: string;
      email: string;
      name: string | null;
      avatarUrl: string | null;
      createdAt: string;
      grantedBy?: { email: string; name: string };
    }>
  >("/api/admin/admins");
}

export async function addPlatformAdmin(
  email: string
): Promise<{ id: string; userId: string; email: string; role: string }> {
  return api("/api/admin/admins", { method: "POST", body: { email } });
}

export async function removePlatformAdmin(adminId: string): Promise<void> {
  await api(`/api/admin/admins/${adminId}`, { method: "DELETE" });
}

export async function requestOtp(email: string): Promise<void> {
  await api("/api/auth/otp/request", { method: "POST", body: { email } });
}

export async function getSetupStatus(): Promise<{ required: boolean }> {
  return api<{ required: boolean }>("/api/setup/status");
}

export async function createFirstAdmin(data: {
  email: string;
  password: string;
  orgName: string;
  demoData: boolean;
}): Promise<{ userId: string; organizationId: string; projectId: string }> {
  return api("/api/setup/first-admin", { method: "POST", body: data });
}

export async function loginWithPassword(email: string, password: string): Promise<{ ok: boolean; userId: string }> {
  return api("/api/auth/password/login", { method: "POST", body: { email, password } });
}

export async function verifyOtp(email: string, code: string): Promise<{ ok: boolean; userId: string }> {
  return api("/api/auth/otp/verify", { method: "POST", body: { email, code } });
}

export async function requestPasswordReset(email: string): Promise<void> {
  await api("/api/auth/password/forgot", { method: "POST", body: { email } });
}

export async function checkPasswordResetToken(token: string): Promise<{ valid: boolean }> {
  return api(`/api/auth/password/reset/${encodeURIComponent(token)}`);
}

export async function resetPassword(token: string, password: string): Promise<{ ok: boolean }> {
  return api("/api/auth/password/reset", { method: "POST", body: { token, password } });
}

export async function changePassword(currentPassword: string | null, newPassword: string): Promise<void> {
  await api("/api/auth/password/change", {
    method: "POST",
    body: { currentPassword: currentPassword ?? undefined, newPassword }
  });
}

export async function startSignup(data: {
  firstName: string;
  lastName: string;
  mobileNumber?: string;
  email: string;
  password: string;
}): Promise<void> {
  await api("/api/auth/signup/start", { method: "POST", body: data });
}

export async function verifySignup(email: string, code: string): Promise<{ ok: boolean; userId: string }> {
  return api("/api/auth/signup/verify", { method: "POST", body: { email, code } });
}

export async function startInviteRegistration(
  token: string,
  data: { firstName: string; lastName: string; mobileNumber?: string; password: string }
): Promise<void> {
  await api(`/api/invitations/${token}/register/start`, { method: "POST", body: data });
}

export async function verifyInviteRegistration(
  token: string,
  code: string
): Promise<{ ok: boolean; userId: string; organizationId: string }> {
  return api(`/api/invitations/${token}/register/verify`, { method: "POST", body: { code } });
}

export async function startInviteOtpRegistration(
  token: string,
  data: { firstName: string; lastName: string; mobileNumber?: string }
): Promise<void> {
  await api(`/api/invitations/${token}/register/otp/start`, { method: "POST", body: data });
}

export async function verifyInviteOtpRegistration(
  token: string,
  code: string
): Promise<{ ok: boolean; userId: string; organizationId: string }> {
  return api(`/api/invitations/${token}/register/otp/verify`, { method: "POST", body: { code } });
}

export async function logout(): Promise<void> {
  await api("/api/auth/logout", { method: "POST" });
}

