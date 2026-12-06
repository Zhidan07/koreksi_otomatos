"use client";

import { useState } from "react";
import { BookMarked, Plus, Search, Trash2, X } from "lucide-react";
import { api, type SubjectItem } from "@/lib/api";

interface Props {
  open: boolean;
  subjects: SubjectItem[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

export function SubjectDatabaseModal({ open, subjects, onClose, onRefresh }: Props) {
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [arabicName, setArabicName] = useState("");
  const [gradeLevels, setGradeLevels] = useState("");
  const [sks, setSks] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (!open) return null;

  const filtered = subjects.filter((s) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      s.name.toLowerCase().includes(q) ||
      (s.arabic_name ?? "").toLowerCase().includes(q) ||
      (s.grade_levels ?? "").toLowerCase().includes(q)
    );
  });

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const created = await api.createSubject({
        name: name.trim(),
        arabic_name: arabicName.trim() || null,
        grade_levels: gradeLevels.trim() || null,
        sks: sks.trim() ? Number(sks) : null,
      });
      setName("");
      setArabicName("");
      setGradeLevels("");
      setSks("");
      await onRefresh();
      setMsg(`Mata pelajaran "${created.name}" berhasil ditambahkan.`);
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Gagal menambah mata pelajaran.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(subject: SubjectItem) {
    setErr(null);
    try {
      await api.deleteSubject(subject.id);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Gagal menghapus mata pelajaran.");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <BookMarked className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Daftar Mata Pelajaran ({subjects.length})
              </h2>
              <p className="text-xs text-slate-500">
                Tambahkan atau kelola mata pelajaran yang dapat dipilih guru saat membuat ujian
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

          {/* Form Tambah Mata Pelajaran Baru */}
          <form
            onSubmit={handleAdd}
            className="rounded-xl border border-slate-200 bg-slate-50/70 p-4"
          >
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <Plus className="h-4 w-4 text-indigo-600" />
              Input Mata Pelajaran Baru
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nama Mata Pelajaran (mis. Balaghah / Biologi)"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-5"
              />
              <input
                value={arabicName}
                onChange={(e) => setArabicName(e.target.value)}
                placeholder="Nama Arab (opsional)"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-3"
              />
              <input
                value={gradeLevels}
                onChange={(e) => setGradeLevels(e.target.value)}
                placeholder="Kelas (7-12)"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-2"
              />
              <input
                type="number"
                min={1}
                max={20}
                value={sks}
                onChange={(e) => setSks(e.target.value)}
                placeholder="SKS"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-2"
              />
            </div>
            <div className="mt-2.5 flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Mata Pelajaran
              </button>
            </div>
          </form>

          {/* Pencarian */}
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari mata pelajaran..."
              className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs"
            />
          </div>

          {/* Tabel Mata Pelajaran */}
          <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-3 py-2">Mata Pelajaran</th>
                  <th className="px-3 py-2">Arab</th>
                  <th className="px-3 py-2">Kelas</th>
                  <th className="px-3 py-2">SKS</th>
                  <th className="px-3 py-2 text-right">Hapus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-400">
                      Mata pelajaran tidak ditemukan.
                    </td>
                  </tr>
                ) : (
                  filtered.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-semibold text-slate-900">{s.name}</td>
                      <td className="px-3 py-2 text-slate-600">{s.arabic_name ?? "-"}</td>
                      <td className="px-3 py-2 text-slate-600">{s.grade_levels ?? "-"}</td>
                      <td className="px-3 py-2 text-slate-600">{s.sks ?? "-"}</td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => void handleDelete(s)}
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
