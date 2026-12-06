"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Loader2, UserPlus, Users, X } from "lucide-react";
import { api, type TeacherItem } from "@/lib/api";

export function TeacherAccountsModal({ onClose }: { onClose: () => void }) {
  const [teachers, setTeachers] = useState<TeacherItem[]>([]);
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadTeachers = useCallback(async () => {
    try {
      setTeachers(await api.listTeachers());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat daftar guru.");
    }
  }, []);

  useEffect(() => {
    void loadTeachers();
  }, [loadTeachers]);

  async function handleCreateTeacher(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const created = await api.createTeacher({
        username: username.trim(),
        full_name: fullName.trim(),
        password,
      });
      setNotice(`Akun "${created.full_name}" (${created.username}) berhasil dibuat.`);
      setUsername("");
      setFullName("");
      setPassword("");
      await loadTeachers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat akun guru.");
    } finally {
      setLoading(false);
    }
  }

  function formatLastLogin(value: string | null): string {
    if (!value) return "Belum pernah login";
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return "Pernah login";
    return parsed.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-sm sm:items-center">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Users className="h-4 w-4 text-indigo-600" />
              Akun Guru
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Setiap guru punya username & password sendiri untuk masuk ke sistem.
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
          <form onSubmit={handleCreateTeacher} className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
              <UserPlus className="h-3.5 w-3.5" />
              Tambah guru baru
            </h3>
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              minLength={2}
              maxLength={150}
              placeholder="Nama lengkap guru"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:bg-white"
            />
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              minLength={3}
              maxLength={80}
              placeholder="Username (tanpa spasi)"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:bg-white"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              maxLength={200}
              placeholder="Password minimal 8 karakter"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:bg-white"
            />
            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}
            {notice && (
              <div className="flex items-start gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{notice}</span>
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:bg-slate-300"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
              Buat akun
            </button>
          </form>

          <div>
            <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">
              Guru terdaftar ({teachers.length})
            </h3>
            <ul className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {teachers.map((item) => (
                <li
                  key={item.id}
                  className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-3 py-2"
                >
                  <div className="text-sm font-semibold text-slate-800">{item.full_name}</div>
                  <div className="text-xs text-slate-500">@{item.username}</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    Login terakhir: {formatLastLogin(item.last_login_at)}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
