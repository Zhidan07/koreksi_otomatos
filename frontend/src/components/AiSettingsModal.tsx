"use client";

import { useEffect, useState } from "react";
import { Check, ExternalLink, KeyRound, Sparkles, Trash2, X } from "lucide-react";
import { api, type AIStatusResponse } from "@/lib/api";

interface Props {
  open: boolean;
  status: AIStatusResponse | null;
  onClose: () => void;
  onUpdated: (newStatus: AIStatusResponse) => void;
}

export function AiSettingsModal({ open, status, onClose, onUpdated }: Props) {
  const [apiKey, setApiKey] = useState("");
  const [modelName, setModelName] = useState("gemini-4-hydrogen");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setApiKey("");
    setErr(null);
    if (status?.model) {
      setModelName(status.model);
    }
  }, [open, status]);

  if (!open) return null;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!apiKey.trim() && !status?.has_gemini_key) {
      setErr("Tempel GEMINI_API_KEY Anda terlebih dahulu.");
      return;
    }
    setErr(null);
    setSaving(true);
    try {
      const updated = await api.updateAiConfig({
        gemini_api_key: apiKey.trim() || undefined,
        gemini_model: modelName,
      });
      onUpdated(updated);
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Gagal menyimpan pengaturan AI.");
    } finally {
      setSaving(false);
    }
  }

  async function handleClearKey() {
    setErr(null);
    setSaving(true);
    try {
      const updated = await api.updateAiConfig({
        clear_key: true,
        gemini_model: modelName,
      });
      onUpdated(updated);
      setApiKey("");
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Gagal menghapus API key.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Pengaturan API Key Gemini AI
              </h2>
              <p className="text-xs text-slate-500">
                Aktif otomatis tanpa perlu restart server (tersimpan ke berkas <code>.env</code>)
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

        <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-700">Status Saat Ini:</span>
            {status?.has_gemini_key ? (
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-bold text-emerald-800">
                Aktif ({status.masked_key})
              </span>
            ) : (
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-bold text-amber-800">
                Belum Diisi (Mode Lokal)
              </span>
            )}
          </div>
          <p className="mt-2 text-slate-600">
            Dapatkan kunci gratis di Google AI Studio:{" "}
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline"
            >
              aistudio.google.com/apikey
              <ExternalLink className="h-3 w-3" />
            </a>
          </p>
        </div>

        {err && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
            {err}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <KeyRound className="h-3.5 w-3.5 text-indigo-600" />
              {status?.has_gemini_key
                ? "Ganti GEMINI_API_KEY (kosongkan jika hanya mengubah model)"
                : "Masukkan GEMINI_API_KEY"}
            </label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="AIzaSy..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Model Gemini (Generasi Terbaru)
            </label>
            <select
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
            >
              <option value="gemini-4-hydrogen">
                gemini-4-hydrogen (Direkomendasikan — Cepat & Multimodal Akurat)
              </option>
              <option value="gemini-4-argon">
                gemini-4-argon (Penalaran Mendalam Esai / Nahwu)
              </option>
              <option value="gemini-3.5-flash-lite">
                gemini-3.5-flash-lite (Paling Hemat Kuota)
              </option>
            </select>
          </div>

          <div className="flex items-center justify-between pt-2">
            {status?.has_gemini_key ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleClearKey()}
                className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Hapus Key
              </button>
            ) : (
              <div />
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <Check className="h-4 w-4" />
                {saving ? "Menyimpan..." : "Simpan & Aktifkan AI"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
