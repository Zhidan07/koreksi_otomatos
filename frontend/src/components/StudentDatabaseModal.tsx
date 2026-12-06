"use client";

import { useState } from "react";
import { FileSpreadsheet, Plus, Search, Trash2, Users, X } from "lucide-react";
import { api, type StudentItem } from "@/lib/api";

interface Props {
  open: boolean;
  students: StudentItem[];
  classes: string[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

export function StudentDatabaseModal({
  open,
  students,
  classes,
  onClose,
  onRefresh,
}: Props) {
  const [filterClass, setFilterClass] = useState("");
  const [query, setQuery] = useState("");
  const [fullName, setFullName] = useState("");
  const [nis, setNis] = useState("");
  const [className, setClassName] = useState("");
  const [importFile, setImportFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (!open) return null;

  const filtered = students.filter((s) => {
    if (filterClass && s.class_name !== filterClass) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      const matchName = s.full_name.toLowerCase().includes(q);
      const matchId = (s.student_identifier ?? "").toLowerCase().includes(q);
      if (!matchName && !matchId) return false;
    }
    return true;
  });

  async function handleImport(e: React.FormEvent) {
    e.preventDefault();
    if (!importFile) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await api.importStudentsFile(importFile);
      setImportFile(null);
      await onRefresh();
      setMsg(
        `Impor selesai: ${res.inserted} siswa baru, ${res.updated} diperbarui (Total: ${res.total_students}).`,
      );
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Gagal mengimpor file siswa.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddManual(e: React.FormEvent) {
    e.preventDefault();
    if (!fullName.trim()) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api.createStudent({
        full_name: fullName.trim(),
        student_identifier: nis.trim() || null,
        class_name: className.trim() || null,
      });
      setFullName("");
      setNis("");
      await onRefresh();
      setMsg("Siswa berhasil ditambahkan.");
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Gagal menambah siswa.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: number) {
    setErr(null);
    try {
      await api.deleteStudent(id);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Gagal menghapus siswa.");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Database Siswa ({students.length} terdaftar)
              </h2>
              <p className="text-xs text-slate-500">
                Impor dari Excel/CSV agar lembar jawaban otomatis dicocokkan berdasarkan nama siswa
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-6">
          {err && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
              {err}
            </div>
          )}
          {msg && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
              {msg}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* Impor Excel / CSV */}
            <form
              onSubmit={handleImport}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-4"
            >
              <div className="mb-1 flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                Impor Excel (.xlsx) atau CSV
              </div>
              <p className="mb-3 text-[11px] text-slate-500">
                Gunakan kolom header: <code>NIS</code>, <code>Nama</code>, <code>Kelas</code>.
              </p>
              <div className="flex items-center gap-2">
                <label className="flex-1 cursor-pointer truncate rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700 hover:border-emerald-500">
                  {importFile ? importFile.name : "Pilih file .xlsx / .csv..."}
                  <input
                    type="file"
                    accept=".xlsx,.csv"
                    onChange={(e) => setImportFile(e.target.files?.[0] ?? null)}
                    className="hidden"
                  />
                </label>
                <button
                  type="submit"
                  disabled={!importFile || busy}
                  className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  Impor
                </button>
              </div>
            </form>

            {/* Tambah Siswa Manual */}
            <form
              onSubmit={handleAddManual}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-4"
            >
              <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <Plus className="h-4 w-4 text-indigo-600" />
                Tambah Siswa Cepat
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Nama Lengkap"
                  className="col-span-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  value={nis}
                  onChange={(e) => setNis(e.target.value)}
                  placeholder="NIS / NISN"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <div className="flex gap-1.5">
                  <input
                    value={className}
                    onChange={(e) => setClassName(e.target.value)}
                    placeholder="Kelas (X IPA 1)"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    Simpan
                  </button>
                </div>
              </div>
            </form>
          </div>

          {/* Filter & Tabel Siswa */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari nama atau NIS..."
                className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs"
              />
            </div>
            <select
              value={filterClass}
              onChange={(e) => setFilterClass(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
            >
              <option value="">Semua Kelas</option>
              {classes.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-3 py-2">NIS / ID</th>
                  <th className="px-3 py-2">Nama Siswa</th>
                  <th className="px-3 py-2">Kelas</th>
                  <th className="px-3 py-2 text-right">Hapus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-400">
                      Belum ada data siswa yang cocok.
                    </td>
                  </tr>
                ) : (
                  filtered.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-mono text-slate-600">
                        {s.student_identifier ?? "-"}
                      </td>
                      <td className="px-3 py-2 font-semibold text-slate-900">{s.full_name}</td>
                      <td className="px-3 py-2 text-slate-600">{s.class_name ?? "-"}</td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => void handleDelete(s.id)}
                          className="text-red-500 hover:text-red-700"
                        >
                          <Trash2 className="inline h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
