"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { IconPencil, IconShieldCheck, IconTrash, IconUpload } from "@tabler/icons-react";
import { changePassword, getUserErrorMessage, updateProfile } from "@/lib/api";
import { Button, ConfirmModal, ErrorBanner, Field, FieldError, FieldHint, FieldLabel, Input, Modal, PasswordInput, PhoneInput } from "@/components/ui";
import { AccountPageSkeleton } from "@/components/skeletons";
import { avatarColor } from "@/lib/avatarColors";
import {
  MOBILE_NUMBER_MAX_LENGTH,
  normalizeMobileNumber,
  PASSWORD_MAX_LENGTH,
  PASSWORD_RULES_HINT,
  SIGNUP_NAME_MAX_LENGTH,
  validateMobileNumber,
  validateName,
  validatePasswordValue,
} from "@/lib/validation";
import { useAppData } from "@/components/app/AppDataProvider";

export default function AccountPage() {
  const router = useRouter();
  const { currentUser, refetchCurrentUser } = useAppData();
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [hasPassword, setHasPassword] = useState(false);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null);
  const [signatureDraft, setSignatureDraft] = useState<string | null>(null);
  const [signatureSaving, setSignatureSaving] = useState(false);
  const [signatureError, setSignatureError] = useState("");
  const [signatureSuccess, setSignatureSuccess] = useState("");
  const [sigTab, setSigTab] = useState<"upload" | "draw">("upload");
  const [confirmClearSigOpen, setConfirmClearSigOpen] = useState(false);
  const sigCanvasRef = useRef<HTMLCanvasElement>(null);
  const sigDrawingRef = useRef(false);
  const sigHasStrokesRef = useRef(false);

  const [firstNameDraft, setFirstNameDraft] = useState("");
  const [lastNameDraft, setLastNameDraft] = useState("");
  const [mobileNumberDraft, setMobileNumberDraft] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [profileSuccess, setProfileSuccess] = useState(false);
  // First name, last name, and mobile number each read as a plain, locked field until their own
  // pencil button is clicked — matching the read-only treatment Email already has, instead of
  // always-open inputs. Each field has its own independent edit flag: clicking one field's pencil
  // must not unlock the others (Basecamp report — a single shared flag used to do exactly that).
  // They still save together through one "Save profile" submission regardless of which are unlocked.
  const [isEditingFirstName, setIsEditingFirstName] = useState(false);
  const [isEditingLastName, setIsEditingLastName] = useState(false);
  const [isEditingMobile, setIsEditingMobile] = useState(false);
  const firstNameInputRef = useRef<HTMLInputElement>(null);
  const lastNameInputRef = useRef<HTMLInputElement>(null);

  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [currentPasswordError, setCurrentPasswordError] = useState("");
  const [newPasswordError, setNewPasswordError] = useState("");
  const [confirmPasswordError, setConfirmPasswordError] = useState("");
  const [formError, setFormError] = useState("");

  const load = useCallback(() => {
    if (!currentUser) {
      router.replace("/login");
      return;
    }
    setEmail(currentUser.email ?? "");
    const trimmedFirstName = (currentUser.firstName ?? "").trim();
    const trimmedLastName = (currentUser.lastName ?? "").trim();
    setFirstName(trimmedFirstName);
    setFirstNameDraft(trimmedFirstName);
    setLastName(trimmedLastName);
    setLastNameDraft(trimmedLastName);
    setMobileNumber((currentUser.mobileNumber ?? "").trim());
    setMobileNumberDraft((currentUser.mobileNumber ?? "").trim());
    setHasPassword(Boolean(currentUser.hasPassword));
    const currentSig = currentUser.signatureDataUrl ?? null;
    setSignatureDataUrl(currentSig);
    setSignatureDraft(currentSig);
    setLoading(false);
  }, [router, currentUser]);

  useEffect(() => {
    queueMicrotask(() => { load(); });
  }, [load]);

  // Save is enabled the moment any field is unlocked for editing — not gated on an actual value
  // change — so clicking a pencil and immediately hitting Save (a no-op resubmit of the same,
  // already-valid value) is a normal, safe path rather than a dead button.
  const anyFieldEditing = isEditingFirstName || isEditingLastName || isEditingMobile;

  function startEditingFirstName() {
    setIsEditingFirstName(true);
    // readOnly doesn't block focusing (only `disabled` would), so this can run immediately.
    firstNameInputRef.current?.focus();
  }

  function startEditingLastName() {
    setIsEditingLastName(true);
    lastNameInputRef.current?.focus();
  }

  function startEditingMobile() {
    setIsEditingMobile(true);
  }

  function cancelProfileEditing() {
    setFirstNameDraft(firstName);
    setLastNameDraft(lastName);
    setMobileNumberDraft(mobileNumber);
    setIsEditingFirstName(false);
    setIsEditingLastName(false);
    setIsEditingMobile(false);
    setProfileError("");
    setProfileSuccess(false);
  }

  async function handleProfileSubmit(e: React.FormEvent) {
    e.preventDefault();
    setProfileError("");
    setProfileSuccess(false);

    const trimmedFirstName = firstNameDraft.trim();
    const firstNameError = validateName(trimmedFirstName, "First name", SIGNUP_NAME_MAX_LENGTH);
    if (firstNameError) {
      setProfileError(firstNameError);
      return;
    }
    const trimmedLastName = lastNameDraft.trim();
    const lastNameError = validateName(trimmedLastName, "Last name", SIGNUP_NAME_MAX_LENGTH);
    if (lastNameError) {
      setProfileError(lastNameError);
      return;
    }
    const mobileError = validateMobileNumber(mobileNumberDraft);
    if (mobileError) {
      setProfileError(mobileError);
      return;
    }
    const normalizedMobileNumber = normalizeMobileNumber(mobileNumberDraft);

    setProfileSaving(true);
    try {
      const updated = await updateProfile({
        firstName: trimmedFirstName,
        lastName: trimmedLastName,
        mobileNumber: normalizedMobileNumber,
      });
      setFirstName((updated.firstName ?? "").trim());
      setFirstNameDraft((updated.firstName ?? "").trim());
      setLastName((updated.lastName ?? "").trim());
      setLastNameDraft((updated.lastName ?? "").trim());
      setMobileNumber(updated.mobileNumber ?? "");
      setMobileNumberDraft(updated.mobileNumber ?? "");
      setProfileSuccess(true);
      setIsEditingFirstName(false);
      setIsEditingLastName(false);
      setIsEditingMobile(false);
      // AppDataProvider's currentUser is fetched once on mount and otherwise never updated — without
      // this, the TopBar/Sidebar avatar initials would keep showing the pre-edit name, and returning
      // to this page after navigating away would read the stale value straight back out of context.
      refetchCurrentUser();
    } catch (err) {
      setProfileError(getUserErrorMessage(err, "Failed to save profile"));
    } finally {
      setProfileSaving(false);
    }
  }

  function handleSignatureFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setSignatureError("");
    setSignatureSuccess("");
    if (!["image/png", "image/jpeg", "image/jpg"].includes(file.type)) {
      setSignatureError("Format file harus PNG atau JPG.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setSignatureError("Ukuran file maksimal 2 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setSignatureDraft(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  function clearSigCanvas() {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    sigHasStrokesRef.current = false;
  }

  function getCanvasCoords(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = sigCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  }

  function handleSigPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.setPointerCapture(e.pointerId);
    const { x, y } = getCanvasCoords(e);
    ctx.strokeStyle = "#111827";
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(x, y);
    sigDrawingRef.current = true;
    sigHasStrokesRef.current = true;
  }

  function handleSigPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!sigDrawingRef.current) return;
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { x, y } = getCanvasCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  }

  function handleSigPointerUp() {
    if (!sigDrawingRef.current) return;
    sigDrawingRef.current = false;
    const canvas = sigCanvasRef.current;
    if (canvas && sigHasStrokesRef.current) {
      setSignatureDraft(canvas.toDataURL("image/png"));
    }
  }

  async function handleSaveSignature() {
    setSignatureError("");
    setSignatureSuccess("");
    setSignatureSaving(true);
    try {
      const updated = await updateProfile({ signatureDataUrl: signatureDraft });
      const nextSig = updated.signatureDataUrl ?? null;
      setSignatureDataUrl(nextSig);
      setSignatureDraft(nextSig);
      setSignatureSuccess(nextSig ? "Tanda tangan berhasil disimpan." : "Tanda tangan dihapus.");
      refetchCurrentUser();
    } catch (err) {
      setSignatureError(getUserErrorMessage(err, "Gagal menyimpan tanda tangan."));
    } finally {
      setSignatureSaving(false);
    }
  }

  async function handleClearSavedSignature() {
    setSignatureError("");
    setSignatureSuccess("");
    setSignatureSaving(true);
    try {
      await updateProfile({ signatureDataUrl: null });
      setSignatureDataUrl(null);
      setSignatureDraft(null);
      clearSigCanvas();
      setConfirmClearSigOpen(false);
      setSignatureSuccess("Tanda tangan berhasil dihapus.");
      refetchCurrentUser();
    } catch (err) {
      setSignatureError(getUserErrorMessage(err, "Gagal menghapus tanda tangan."));
    } finally {
      setSignatureSaving(false);
    }
  }

  function clearErrors() {
    setCurrentPasswordError("");
    setNewPasswordError("");
    setConfirmPasswordError("");
    setFormError("");
  }

  function openChangePassword() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    clearErrors();
    setIsChangePasswordOpen(true);
  }

  function closeChangePassword() {
    setIsChangePasswordOpen(false);
  }

  // Maps server-side rejections (auth.service.ts changePassword) back to the field they concern,
  // so the message lands next to the input it's about instead of as a generic form error.
  function applyServerError(message: string) {
    if (message === "invalid_current_password") {
      setCurrentPasswordError("Current password is incorrect");
      return;
    }
    if (message === "current password required") {
      setCurrentPasswordError("Current password is required");
      return;
    }
    if (message === "new password required" || /^Password must/.test(message)) {
      setNewPasswordError(message === "new password required" ? "New password is required" : message);
      return;
    }
    if (message === "New password must be different from your current password") {
      setNewPasswordError(message);
      return;
    }
    setFormError(message);
  }

  function validate(): boolean {
    let valid = true;
    const trimmedCurrent = currentPassword.trim();

    if (hasPassword && !trimmedCurrent) {
      setCurrentPasswordError("Current password is required");
      valid = false;
    }

    const passwordError = validatePasswordValue(newPassword);
    if (passwordError) {
      setNewPasswordError(passwordError);
      valid = false;
    } else if (hasPassword && trimmedCurrent && newPassword === currentPassword) {
      setNewPasswordError("New password must be different from your current password");
      valid = false;
    }

    if (!confirmPassword) {
      setConfirmPasswordError("Confirm your new password");
      valid = false;
    } else if (newPassword !== confirmPassword) {
      setConfirmPasswordError("New passwords do not match");
      valid = false;
    }

    return valid;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    clearErrors();
    if (!validate()) return;

    setSaving(true);
    try {
      await changePassword(hasPassword ? currentPassword : null, newPassword);
      // The backend invalidates every session on a successful change, including this one, so the
      // current tab is signed out along with everywhere else — send it to /login to reflect that
      // rather than leaving the form sitting on a session that no longer exists server-side.
      router.push("/login?passwordChanged=1");
    } catch (err) {
      applyServerError(getUserErrorMessage(err, "Failed to change password"));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <AccountPageSkeleton />;
  }

  const fullName = [firstName, lastName].filter(Boolean).join(" ").trim();
  const displayName = fullName || email || "Pengguna";
  const initials = fullName
    ? [firstName[0], lastName[0]].filter(Boolean).join("").toUpperCase() || fullName.slice(0, 2).toUpperCase()
    : (email || "U").slice(0, 2).toUpperCase();
  const avatarSeed = currentUser?.userId || email || fullName || "?";

  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-8">
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-6 py-6 sm:px-8 sm:py-7">
      {/* Identity header — flat, quiet, puts the person first */}
      <div className="flex items-center gap-4 border-b border-[var(--border)] pb-6">
        <div
          aria-hidden="true"
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-sm font-semibold text-white"
          style={{ backgroundColor: avatarColor(avatarSeed) }}
        >
          {initials}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[20px] font-semibold leading-tight tracking-[-0.02em] text-[var(--foreground)]">
            {displayName}
          </h1>
          <p className="mt-0.5 truncate text-[13px] text-[var(--muted)]">{email}</p>
        </div>
      </div>

      {/* Section 1: Profil */}
      <section className="grid grid-cols-1 gap-6 border-b border-[var(--border)] py-6 md:grid-cols-[200px_1fr]">
        <div>
          <h2 className="text-[14px] font-semibold text-[var(--foreground)]">Profil</h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--muted)]">
            Nama dan nomor kontak yang tampil di komentar, test run, dan laporan.
          </p>
        </div>

        <form onSubmit={handleProfileSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="account-first-name">Nama Depan</FieldLabel>
              <div className="flex items-center gap-1.5">
                <Input
                  id="account-first-name"
                  ref={firstNameInputRef}
                  type="text"
                  value={firstNameDraft}
                  onChange={(e) => {
                    setFirstNameDraft(e.target.value);
                    if (profileError) setProfileError("");
                    setProfileSuccess(false);
                  }}
                  placeholder="Nama depan"
                  readOnly={!isEditingFirstName}
                  disabled={profileSaving}
                  maxLength={SIGNUP_NAME_MAX_LENGTH}
                  className={!isEditingFirstName ? "cursor-default bg-[var(--surface-secondary)]" : undefined}
                />
                {!isEditingFirstName && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    onClick={startEditingFirstName}
                    disabled={profileSaving}
                    title="Edit nama depan"
                    aria-label="Edit nama depan"
                    className="shrink-0"
                  >
                    <IconPencil size={14} stroke={1.5} />
                  </Button>
                )}
              </div>
            </Field>

            <Field>
              <FieldLabel htmlFor="account-last-name">Nama Belakang</FieldLabel>
              <div className="flex items-center gap-1.5">
                <Input
                  id="account-last-name"
                  ref={lastNameInputRef}
                  type="text"
                  value={lastNameDraft}
                  onChange={(e) => {
                    setLastNameDraft(e.target.value);
                    if (profileError) setProfileError("");
                    setProfileSuccess(false);
                  }}
                  placeholder="Nama belakang"
                  readOnly={!isEditingLastName}
                  disabled={profileSaving}
                  maxLength={SIGNUP_NAME_MAX_LENGTH}
                  className={!isEditingLastName ? "cursor-default bg-[var(--surface-secondary)]" : undefined}
                />
                {!isEditingLastName && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    onClick={startEditingLastName}
                    disabled={profileSaving}
                    title="Edit nama belakang"
                    aria-label="Edit nama belakang"
                    className="shrink-0"
                  >
                    <IconPencil size={14} stroke={1.5} />
                  </Button>
                )}
              </div>
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor="account-mobile-number">
              Nomor Telepon <span className="font-normal text-[var(--muted-soft)]">(opsional)</span>
            </FieldLabel>
            <div className="flex items-center gap-1.5">
              <PhoneInput
                id="account-mobile-number"
                value={mobileNumberDraft}
                onChange={(value) => {
                  setMobileNumberDraft(value);
                  if (profileError) setProfileError("");
                  setProfileSuccess(false);
                }}
                disabled={profileSaving || !isEditingMobile}
                locked={!isEditingMobile}
                maxLength={MOBILE_NUMBER_MAX_LENGTH}
                className="flex-1"
              />
              {!isEditingMobile && (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  onClick={startEditingMobile}
                  disabled={profileSaving}
                  title="Edit nomor telepon"
                  aria-label="Edit nomor telepon"
                  className="shrink-0"
                >
                  <IconPencil size={14} stroke={1.5} />
                </Button>
              )}
            </div>
          </Field>

          <Field>
            <FieldLabel htmlFor="account-email">Email</FieldLabel>
            <Input
              id="account-email"
              type="email"
              value={email}
              readOnly
              disabled={profileSaving}
              className="cursor-default bg-[var(--surface-secondary)]"
            />
          </Field>

          {profileError && <FieldError>{profileError}</FieldError>}
          {profileSuccess && !profileError && (
            <p className="text-[13px] text-[var(--success-foreground)]">Profil berhasil diperbarui.</p>
          )}

          {anyFieldEditing && (
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                disabled={profileSaving}
                onClick={cancelProfileEditing}
              >
                Batal
              </Button>
              <Button type="submit" disabled={profileSaving}>
                {profileSaving ? "Menyimpan…" : "Simpan Profil"}
              </Button>
            </div>
          )}
        </form>
      </section>

      {/* Section 2: Keamanan */}
      <section className="grid grid-cols-1 gap-6 border-b border-[var(--border)] py-6 md:grid-cols-[200px_1fr]">
        <div>
          <h2 className="text-[14px] font-semibold text-[var(--foreground)]">Keamanan</h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--muted)]">
            Kelola kata sandi untuk masuk ke akun Ruang QA Anda.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <IconShieldCheck size={18} stroke={1.5} className="shrink-0 text-[var(--muted)]" />
            <div className="min-w-0">
              <p className="text-[13.5px] font-medium text-[var(--foreground)]">Password</p>
              <p className="text-[12px] text-[var(--muted)]">
                {hasPassword
                  ? "Password aktif. Mengubah password akan mengeluarkan semua sesi Anda."
                  : "Anda belum mengatur password (masuk menggunakan kode OTP)."}
              </p>
            </div>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={openChangePassword}>
            {hasPassword ? "Ubah Password" : "Atur Password"}
          </Button>
        </div>
      </section>

      {/* Section 3: Tanda Tangan Digital */}
      <section className="grid grid-cols-1 gap-6 pt-6 md:grid-cols-[200px_1fr]">
        <div>
          <h2 className="text-[14px] font-semibold text-[var(--foreground)]">Tanda Tangan Digital</h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--muted)]">
            Dipakai untuk auto-sign dokumen seperti Release Readiness dan QA Test Plan atas nama{" "}
            <strong className="font-medium text-[var(--foreground)]">{displayName}</strong>.
          </p>
        </div>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)]">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setSigTab("upload")}
                className={`cursor-pointer border-b-2 pb-2 text-[13px] font-medium transition-colors ${
                  sigTab === "upload"
                    ? "border-[var(--foreground)] text-[var(--foreground)]"
                    : "border-transparent text-[var(--muted)] hover:text-[var(--foreground)]"
                }`}
              >
                Upload Gambar
              </button>
              <button
                type="button"
                onClick={() => setSigTab("draw")}
                className={`cursor-pointer border-b-2 pb-2 text-[13px] font-medium transition-colors ${
                  sigTab === "draw"
                    ? "border-[var(--foreground)] text-[var(--foreground)]"
                    : "border-transparent text-[var(--muted)] hover:text-[var(--foreground)]"
                }`}
              >
                Gambar di Canvas
              </button>
            </div>
            {signatureDataUrl && (
              <button
                type="button"
                onClick={() => setConfirmClearSigOpen(true)}
                disabled={signatureSaving}
                className="mb-1.5 inline-flex cursor-pointer items-center gap-1.5 text-[12.5px] font-medium text-[var(--error-foreground)] transition-colors hover:underline disabled:opacity-50"
              >
                <IconTrash size={14} stroke={1.5} />
                Hapus TTD
              </button>
            )}
          </div>

          {sigTab === "upload" ? (
            <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-secondary)]/30 px-4 py-6 text-center transition-colors hover:border-[var(--foreground)]">
              <IconUpload size={18} stroke={1.5} className="text-[var(--muted)]" />
              <span className="text-[13px] font-medium text-[var(--foreground)]">
                Pilih file PNG atau JPG
              </span>
              <span className="text-[12px] text-[var(--muted)]">
                Maksimal 2 MB · mendukung background transparan
              </span>
              <input
                type="file"
                accept="image/png,image/jpeg"
                onChange={handleSignatureFileChange}
                className="hidden"
              />
            </label>
          ) : (
            <div className="space-y-2">
              <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-white">
                <canvas
                  ref={sigCanvasRef}
                  width={520}
                  height={160}
                  onPointerDown={handleSigPointerDown}
                  onPointerMove={handleSigPointerMove}
                  onPointerUp={handleSigPointerUp}
                  onPointerLeave={handleSigPointerUp}
                  className="h-36 w-full touch-none cursor-crosshair"
                />
              </div>
              <div className="flex justify-end">
                <Button type="button" variant="secondary" size="sm" onClick={clearSigCanvas}>
                  Bersihkan Canvas
                </Button>
              </div>
            </div>
          )}

          {signatureDraft && (
            <div className="space-y-1.5">
              <p className="text-[12px] font-medium text-[var(--muted)]">Preview</p>
              <div className="flex h-24 items-center justify-center rounded-lg border border-[var(--border)] bg-white p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={signatureDraft} alt="Preview tanda tangan" className="max-h-18 max-w-full object-contain" />
              </div>
            </div>
          )}

          {signatureError && <FieldError>{signatureError}</FieldError>}
          {signatureSuccess && !signatureError && (
            <p className="text-[13px] text-[var(--success-foreground)]">{signatureSuccess}</p>
          )}

          <div className="flex justify-end pt-1">
            <Button
              type="button"
              onClick={() => void handleSaveSignature()}
              disabled={signatureSaving || !signatureDraft || signatureDraft === signatureDataUrl}
            >
              {signatureSaving ? "Menyimpan…" : "Simpan TTD"}
            </Button>
          </div>
        </div>
      </section>
      </div>

      <ConfirmModal
        open={confirmClearSigOpen}
        title="Hapus tanda tangan tersimpan?"
        message="Tanda tangan digital yang tersimpan akan dihapus dari akun Anda. Anda bisa mengunggah atau menggambarnya lagi kapan saja."
        confirmLabel="Ya, Hapus"
        cancelLabel="Batal"
        confirmVariant="destructive"
        loading={signatureSaving}
        loadingLabel="Menghapus…"
        onConfirm={() => void handleClearSavedSignature()}
        onCancel={() => {
          if (!signatureSaving) setConfirmClearSigOpen(false);
        }}
      />

      <Modal
        open={isChangePasswordOpen}
        onClose={closeChangePassword}
        title={hasPassword ? "Change Password" : "Set a password"}
      >
        <p className="mb-4 text-sm text-[var(--muted)]">
          {hasPassword
            ? "You'll be signed out everywhere, including here, after changing your password."
            : "You signed in with a one-time code so far. Set a password to also sign in that way — you'll be signed out everywhere afterward, so you can sign back in with it."}
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          {hasPassword && (
            <Field>
              <FieldLabel htmlFor="current-password">Current password</FieldLabel>
              <PasswordInput
                id="current-password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value);
                  if (currentPasswordError) setCurrentPasswordError("");
                }}
                placeholder="Your current password"
                disabled={saving}
                maxLength={PASSWORD_MAX_LENGTH}
                aria-invalid={Boolean(currentPasswordError)}
                aria-describedby={currentPasswordError ? "current-password-error" : undefined}
              />
              {currentPasswordError && <FieldError id="current-password-error">{currentPasswordError}</FieldError>}
            </Field>
          )}

          <Field>
            <FieldLabel htmlFor="new-password">New password</FieldLabel>
            <PasswordInput
              id="new-password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                if (newPasswordError) setNewPasswordError("");
              }}
              placeholder="At least 8 characters"
              disabled={saving}
              maxLength={PASSWORD_MAX_LENGTH}
              aria-invalid={Boolean(newPasswordError)}
              aria-describedby={newPasswordError ? "new-password-error" : "new-password-hint"}
            />
            {newPasswordError && <FieldError id="new-password-error">{newPasswordError}</FieldError>}
            <FieldHint id="new-password-hint">{PASSWORD_RULES_HINT}</FieldHint>
          </Field>

          <Field>
            <FieldLabel htmlFor="confirm-new-password">Confirm new password</FieldLabel>
            <PasswordInput
              id="confirm-new-password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (confirmPasswordError) setConfirmPasswordError("");
              }}
              placeholder="Re-enter your new password"
              disabled={saving}
              maxLength={PASSWORD_MAX_LENGTH}
              aria-invalid={Boolean(confirmPasswordError)}
              aria-describedby={confirmPasswordError ? "confirm-password-error" : undefined}
            />
            {confirmPasswordError && <FieldError id="confirm-password-error">{confirmPasswordError}</FieldError>}
          </Field>

          <ErrorBanner message={formError} onDismiss={() => setFormError("")} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={closeChangePassword} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : hasPassword ? "Change password" : "Set password"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
