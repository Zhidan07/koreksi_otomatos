"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BookOpenCheck,
  GraduationCap,
  Loader2,
  LockKeyhole,
  ScanLine,
  ShieldCheck,
  Sparkles,
  User,
  UserPlus,
} from "lucide-react";
import { api, type AuthStatusResponse } from "@/lib/api";

type Mode = "login" | "register";

export default function LoginPage() {
  const router = useRouter();
  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [mode, setMode] = useState<Mode>("login");
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const checkStatus = useCallback(async () => {
    try {
      const data = await api.authStatus();
      setStatus(data);
      if (data.teacher) {
        router.replace("/");
        return;
      }
      setMode(data.has_teacher ? "login" : "register");
    } catch {
      setError("Gagal menghubungi server. Pastikan backend sedang berjalan.");
    }
  }, [router]);

  useEffect(() => {
    void checkStatus();
  }, [checkStatus]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === "register") {
        await api.register({
          username: username.trim(),
          full_name: fullName.trim(),
          password,
        });
      } else {
        await api.login({ username: username.trim(), password });
      }
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memproses login.");
    } finally {
      setSubmitting(false);
    }
  }

  const isRegister = mode === "register";

  return (
    <div className="grid min-h-screen bg-slate-950 lg:grid-cols-2">
      {/* Panel brand */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-indigo-700 via-blue-700 to-slate-900 p-12 text-white lg:flex">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-white/10 blur-3xl"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-emerald-400/20 blur-3xl"
        />

        <div className="relative flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25 backdrop-blur">
            <GraduationCap className="h-6 w-6" />
          </div>
          <div>
            <div className="text-lg font-bold tracking-tight">Koreksi Otomatos</div>
            <div className="text-xs text-indigo-100/80">Platform koreksi LJK & analisis AI</div>
          </div>
        </div>

        <div className="relative space-y-6">
          <h1 className="max-w-md text-3xl font-bold leading-tight">
            Koreksi lembar jawaban lebih cepat, nilai lebih konsisten.
          </h1>
          <p className="max-w-md text-sm leading-relaxed text-indigo-100/85">
            Scan LJK dengan kamera ponsel, cocokkan nama siswa otomatis, dan biarkan AI menilai
            soal esai serta istilah sesuai rubrik yang Anda susun.
          </p>
          <ul className="space-y-3 text-sm text-indigo-50/90">
            <li className="flex items-start gap-3">
              <ScanLine className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
              OMR presisi untuk pilihan ganda, termasuk lembar miring & pencahayaan tidak rata.
            </li>
            <li className="flex items-start gap-3">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
              Penilaian esai Bahasa Arab dengan mode harakat ketat atau toleran.
            </li>
            <li className="flex items-start gap-3">
              <BookOpenCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
              Analisis butir soal dan rekap nilai siap diekspor ke Excel.
            </li>
          </ul>
        </div>

        <div className="relative flex items-center gap-2 text-xs text-indigo-100/70">
          <ShieldCheck className="h-4 w-4" />
          Setiap guru memakai akunnya sendiri; data nilai hanya untuk yang berhak.
        </div>
      </aside>

      {/* Panel form */}
      <main className="flex items-center justify-center bg-slate-50 px-5 py-12">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div>
              <div className="text-base font-bold text-slate-900">Koreksi Otomatos</div>
              <div className="text-xs text-slate-500">Platform koreksi LJK & analisis AI</div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-7 shadow-xl shadow-slate-200/60">
            {/* Tab Pemisah: Sudah Punya Akun (Masuk) vs Belum Punya Akun (Daftar) */}
            <div className="mb-6 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
                  !isRegister
                    ? "bg-white text-indigo-700 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <LockKeyhole className="h-3.5 w-3.5" />
                Sudah Punya Akun
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setError(null);
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
                  isRegister
                    ? "bg-white text-indigo-700 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <UserPlus className="h-3.5 w-3.5" />
                Daftar Akun Baru
              </button>
            </div>

            <div className="mb-6">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 ring-1 ring-indigo-100">
                {isRegister ? <UserPlus className="h-3 w-3" /> : <LockKeyhole className="h-3 w-3" />}
                {isRegister
                  ? status?.has_teacher
                    ? "Pendaftaran guru tambahan"
                    : "Buat akun guru baru"
                  : "Masuk sebagai guru"}
              </span>
              <h2 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
                {isRegister ? "Daftar akun guru" : "Selamat datang kembali"}
              </h2>
              <p className="mt-1.5 text-sm text-slate-500">
                {isRegister
                  ? status?.has_teacher
                    ? "Akun utama sekolah sudah aktif. Pendaftaran guru baru dibuat oleh admin setelah masuk."
                    : "Belum punya akun? Buat akun guru pertama untuk mulai mengoreksi."
                  : "Masuk dengan username & password akun guru Anda (mis. zhidan07) untuk membuka data ujian dan nilai."}
              </p>
            </div>

            {isRegister && status?.has_teacher ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-xs leading-relaxed text-indigo-900">
                  Demi keamanan data nilai siswa, pendaftaran mandiri ditutup setelah akun admin
                  guru aktif. Silakan masuk terlebih dahulu, lalu tambahkan akun guru lain melalui
                  tombol <strong>+ Guru</strong> di kanan atas.
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setError(null);
                  }}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-200 transition hover:bg-indigo-700"
                >
                  Ke halaman Masuk (Sudah Punya Akun)
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
              {isRegister && (
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Nama lengkap
                  </span>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      required
                      minLength={2}
                      maxLength={150}
                      placeholder="Ustadz Ahmad Fauzi"
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-100"
                    />
                  </div>
                </label>
              )}

              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-700">Username</span>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    minLength={3}
                    maxLength={80}
                    autoComplete="username"
                    placeholder="ustadz.ahmad"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-700">Password</span>
                <div className="relative">
                  <LockKeyhole className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={isRegister ? 8 : 1}
                    maxLength={200}
                    autoComplete={isRegister ? "new-password" : "current-password"}
                    placeholder={isRegister ? "Minimal 8 karakter" : "Password akun Anda"}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
                {isRegister && (
                  <span className="mt-1.5 block text-[11px] text-slate-500">
                    Simpan password ini; pemulihan akun dilakukan oleh admin sekolah.
                  </span>
                )}
              </label>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || status === null}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-200 transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    {isRegister ? "Buat akun & masuk" : "Masuk"}
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
            )}

            {status?.has_teacher && (
              <p className="mt-5 text-center text-xs text-slate-500">
                Guru lain yang butuh akun dapat ditambahkan dari menu akun setelah login.
              </p>
            )}
          </div>

          <p className="mt-6 text-center text-[11px] text-slate-400">
            Koreksi Otomatos v0.3 — sesi berakhir otomatis setelah 7 hari.
          </p>
        </div>
      </main>
    </div>
  );
}
