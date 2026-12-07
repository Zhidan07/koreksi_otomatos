"use client";

import { useState } from "react";
import { Check, CheckCircle2, Copy, KeyRound, Loader2, LockKeyhole, ShieldCheck, X } from "lucide-react";
import { api, type TeacherItem } from "@/lib/api";

export function AccountSecurityModal({
  teacher,
  onClose,
  onUpdated,
}: {
  teacher: TeacherItem;
  onClose: () => void;
  onUpdated: (updated: TeacherItem) => void;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [pwdLoading, setPwdLoading] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdNotice, setPwdNotice] = useState<string | null>(null);

  const [regenPassword, setRegenPassword] = useState("");
  const [regenLoading, setRegenLoading] = useState(false);
  const [regenError, setRegenError] = useState<string | null>(null);
  const [freshCode, setFreshCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdError(null);
    setPwdNotice(null);
    if (newPassword !== confirmNewPassword) {
      setPwdError("Konfirmasi password baru tidak sama.");
      return;
    }
    setPwdLoading(true);
    try {
      const updated = await api.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      onUpdated(updated);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setPwdNotice("Password baru berhasil disimpan.");
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : "Gagal mengganti password.");
    } finally {
      setPwdLoading(false);
    }
  }

  async function handleRegenerateCode(e: React.FormEvent) {
    e.preventDefault();
    setRegenError(null);
    setRegenLoading(true);
    try {
      const res = await api.regenerateRecoveryCode({ password: regenPassword });
      setFreshCode(res.recovery_code);
      setRegenPassword("");
      onUpdated({ ...teacher, has_recovery_code: true });
    } catch (err) {
      setRegenError(err instanceof Error ? err.message : "Gagal membuat kode pemulihan.");
    } finally {
      setRegenLoading(false);
    }
  }

  async function copyCode() {
    if (!freshCode) return;
    try {
      await navigator.clipboard.writeText(freshCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Abaikan jika clipboard ditolak
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-sm sm:items-center">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-indigo-600" />
              Keamanan Akun — {teacher.full_name} (@{teacher.username})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Ubah password atau buat Kode Pemulihan pribadi agar bisa reset jika lupa password.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid gap-6 px-6 py-5 sm:grid-cols-2">
          {/* Ganti Password */}
          <form onSubmit={handleChangePassword} className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
              <LockKeyhole className="h-3.5 w-3.5" />
              Ganti Password
            </h3>
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
              placeholder="Password saat ini"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:bg-white"
            />
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              minLength={8}
              placeholder="Password baru (min. 8 huruf)"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:bg-white"
            />
            <input
              type="password"
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              required
              minLength={8}
              placeholder="Ulangi password baru"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:bg-white"
            />
            {pwdError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {pwdError}
              </div>
            )}
            {pwdNotice && (
              <div className="flex items-start gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{pwdNotice}</span>
              </div>
            )}
            <button
              type="submit"
              disabled={pwdLoading}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:bg-slate-300"
            >
              {pwdLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LockKeyhole className="h-4 w-4" />
              )}
              Simpan Password Baru
            </button>
          </form>

          {/* Kode Pemulihan */}
          <div className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
              <KeyRound className="h-3.5 w-3.5" />
              Kode Pemulihan (Lupa Password)
            </h3>
            <div
              className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                teacher.has_recovery_code
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-amber-200 bg-amber-50 text-amber-800"
              }`}
            >
              {teacher.has_recovery_code
                ? "Status: Kode Pemulihan Aktif"
                : "Status: Belum ada Kode Pemulihan"}
            </div>

            {freshCode && (
              <div className="rounded-xl border-2 border-dashed border-amber-300 bg-amber-50 p-3 text-center">
                <div className="text-[10px] font-bold uppercase text-amber-800">
                  Kode Baru (Catat / Screenshot)
                </div>
                <div className="mt-1 select-all font-mono text-lg font-extrabold tracking-wider text-slate-900">
                  {freshCode}
                </div>
                <button
                  type="button"
                  onClick={() => void copyCode()}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
                >
                  {copied ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" />
                      Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Salin Kode
                    </>
                  )}
                </button>
              </div>
            )}

            <form onSubmit={handleRegenerateCode} className="space-y-2.5">
              <p className="text-[11px] text-slate-500">
                Masukkan password Anda saat ini untuk membuat Kode Pemulihan baru (kode lama akan
                otomatis diganti).
              </p>
              <input
                type="password"
                value={regenPassword}
                onChange={(e) => setRegenPassword(e.target.value)}
                required
                placeholder="Konfirmasi password Anda"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:bg-white"
              />
              {regenError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {regenError}
                </div>
              )}
              <button
                type="submit"
                disabled={regenLoading}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-50"
              >
                {regenLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5 text-amber-600" />
                )}
                Buat Kode Pemulihan Baru
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
