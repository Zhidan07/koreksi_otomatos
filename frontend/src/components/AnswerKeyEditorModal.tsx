"use client";

import { useEffect, useState } from "react";
import { Check, KeyRound, Plus, Sparkles, Trash2, X } from "lucide-react";
import { parseSmartAnswerKey } from "@/lib/answerKeyParser";
import { api, type ExamDetail, type QuestionItem } from "@/lib/api";

const CHOICE_LETTERS = ["A", "B", "C", "D", "E"];

interface Props {
  open: boolean;
  examId: number | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function AnswerKeyEditorModal({ open, examId, onClose, onSaved }: Props) {
  const [exam, setExam] = useState<ExamDetail | null>(null);
  const [choicesCount, setChoicesCount] = useState(5);
  const [correctScore, setCorrectScore] = useState(10);
  const [gradingMode, setGradingMode] = useState("omr_hybrid");
  const [arabicMode, setArabicMode] = useState("standard");
  const [items, setItems] = useState<QuestionItem[]>([]);
  const [pasteText, setPasteText] = useState("");
  const [showPasteBox, setShowPasteBox] = useState(false);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open || examId === null) return;
    setErr(null);
    setShowPasteBox(false);
    setPasteText("");
    setLoading(true);
    api
      .getExam(examId)
      .then((detail) => {
        setExam(detail);
        setChoicesCount(detail.choices_count);
        setCorrectScore(detail.correct_score);
        setGradingMode(detail.grading_mode || "omr_hybrid");
        setArabicMode(detail.arabic_mode || "standard");
        const sorted = [...detail.questions].sort((a, b) => a.number - b.number);
        setItems(sorted);
      })
      .catch((e) => {
        setErr(e instanceof Error ? e.message : "Gagal memuat kunci jawaban.");
      })
      .finally(() => setLoading(false));
  }, [open, examId]);

  if (!open || examId === null) return null;

  const activeChoices = CHOICE_LETTERS.slice(0, choicesCount);
  const mcItems = items.filter((q) => q.question_type === "multiple_choice");
  const shortItems = items.filter((q) => q.question_type === "short_answer");
  const essayItems = items.filter((q) => q.question_type === "essay");
  const nonMcItems = items.filter((q) => q.question_type !== "multiple_choice");

  const totalMaxPoints = Number(
    items.reduce((acc, q) => acc + correctScore * (q.weight || 0), 0).toFixed(2),
  );
  const mcTotalPoints = Number(
    mcItems.reduce((acc, q) => acc + correctScore * (q.weight || 0), 0).toFixed(2),
  );
  const shortTotalPoints = Number(
    shortItems.reduce((acc, q) => acc + correctScore * (q.weight || 0), 0).toFixed(2),
  );
  const essayTotalPoints = Number(
    essayItems.reduce((acc, q) => acc + correctScore * (q.weight || 0), 0).toFixed(2),
  );

  function handleApplyPaketA() {
    setErr(null);
    const nMc = mcItems.length;
    const nShort = shortItems.length;
    const nEssay = essayItems.length;
    setCorrectScore(1);

    if (nMc === 30 && nShort === 5 && nEssay === 5) {
      setItems((prev) =>
        prev.map((q) => ({
          ...q,
          weight:
            q.question_type === "multiple_choice"
              ? 2
              : q.question_type === "short_answer"
                ? 3
                : 5,
        })),
      );
      return;
    }

    const rawMc = nMc > 0 ? 60 : 0;
    const rawShort = nShort > 0 ? 15 : 0;
    const rawEssay = nEssay > 0 ? 25 : 0;
    const sumRaw = rawMc + rawShort + rawEssay || 100;

    setItems((prev) =>
      prev.map((q) => {
        if (q.question_type === "multiple_choice") {
          return { ...q, weight: Number((((rawMc / sumRaw) * 100) / nMc).toFixed(2)) };
        }
        if (q.question_type === "short_answer") {
          return { ...q, weight: Number((((rawShort / sumRaw) * 100) / nShort).toFixed(2)) };
        }
        return { ...q, weight: Number((((rawEssay / sumRaw) * 100) / nEssay).toFixed(2)) };
      }),
    );
  }

  function handleApplySmartPaste() {
    setErr(null);
    const parsed = parseSmartAnswerKey(pasteText, choicesCount);
    if (parsed.answers.length === 0) {
      setErr("Tidak ditemukan huruf kunci jawaban PG yang valid dari teks yang ditempel.");
      return;
    }
    if (parsed.missingNumbers.length > 0) {
      setErr(
        `Perhatian: Nomor PG berikut belum terbaca di teks (sementara diisi 'A'): #${parsed.missingNumbers.join(", #")}`,
      );
    }

    // Pertahankan soal Isian Singkat & Esai yang sudah ada setelah soal PG
    const updatedMc: QuestionItem[] = parsed.answers.map((ans, idx) => {
      const existing = mcItems[idx];
      return {
        number: idx + 1,
        question_type: "multiple_choice",
        answer_key: ans,
        weight: existing?.weight ?? 1,
        rubric_json: existing?.rubric_json ?? null,
      };
    });
    const renumberedNonMc: QuestionItem[] = nonMcItems.map((q, idx) => ({
      ...q,
      number: updatedMc.length + idx + 1,
    }));
    setItems([...updatedMc, ...renumberedNonMc]);
    setShowPasteBox(false);
  }

  function handleAddQuestion(qType: "multiple_choice" | "short_answer" | "essay") {
    if (items.length >= 100) return;
    setItems((prev) => [
      ...prev,
      {
        number: prev.length + 1,
        question_type: qType,
        answer_key: qType === "multiple_choice" ? "A" : "",
        weight: qType === "multiple_choice" ? 2 : qType === "short_answer" ? 3 : 5,
        rubric_json: null,
      },
    ]);
  }

  function handleRemoveQuestion(idxToRemove: number) {
    if (items.length <= 1) return;
    setItems((prev) =>
      prev
        .filter((_, i) => i !== idxToRemove)
        .map((q, newIdx) => ({ ...q, number: newIdx + 1 })),
    );
  }

  async function handleSave() {
    if (!exam || items.length === 0) return;
    setErr(null);
    setSaving(true);
    try {
      await api.updateExamQuestions(exam.id, {
        choices_count: choicesCount,
        correct_score: correctScore,
        grading_mode: gradingMode,
        arabic_mode: arabicMode,
        questions: items.map((q, idx) => ({
          number: idx + 1,
          question_type: q.question_type,
          answer_key:
            q.question_type === "multiple_choice"
              ? activeChoices.includes(q.answer_key)
                ? q.answer_key
                : "A"
              : q.answer_key.trim() || "(Sesuai Rubrik)",
          weight: q.weight > 0 ? q.weight : 1,
          rubric_json: q.rubric_json ?? null,
        })),
      });
      await onSaved();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Gagal menyimpan perubahan kunci jawaban.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Edit Kunci & Rubrik ({items.length} Soal: {mcItems.length} PG,{" "}
                {items.filter((q) => q.question_type === "short_answer").length} Isian,{" "}
                {items.filter((q) => q.question_type === "essay").length} Esai)
              </h2>
              <p className="text-xs text-slate-500">
                Kelola kunci Pilihan Ganda, Isian Singkat, maupun pedoman jawaban Esai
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
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              {err}
            </div>
          )}

          {loading ? (
            <div className="py-10 text-center text-sm text-slate-500">
              Memuat struktur soal...
            </div>
          ) : (
            <>
              {/* Ringkasan Rubrik Skala 0-100 */}
              <div
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
                  Math.abs(totalMaxPoints - 100) < 0.2
                    ? "border-emerald-200 bg-emerald-50/70 text-emerald-950"
                    : "border-amber-200 bg-amber-50/80 text-amber-950"
                }`}
              >
                <div className="space-y-0.5">
                  <div className="font-bold">
                    Total Skor Maksimal Ujian:{" "}
                    <span className="text-sm">{totalMaxPoints.toString().replace(".", ",")}</span>{" "}
                    / 100 poin{" "}
                    {Math.abs(totalMaxPoints - 100) < 0.2 ? "(Pas Skala 0–100)" : "(Belum 100)"}
                  </div>
                  <div className="text-[11px] opacity-85">
                    Rincian: PG = <strong>{mcTotalPoints}</strong> poin
                    {shortItems.length > 0 && (
                      <>
                        {" "}
                        • Isian = <strong>{shortTotalPoints}</strong> poin
                      </>
                    )}
                    {essayItems.length > 0 && (
                      <>
                        {" "}
                        • Esai = <strong>{essayTotalPoints}</strong> poin
                      </>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleApplyPaketA}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Setel Otomatis Paket A (Total 100)
                </button>
              </div>

              {/* Bar Konfigurasi & Tambah Butir */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-700">Opsi PG:</span>
                    <select
                      value={choicesCount}
                      onChange={(e) => setChoicesCount(Number(e.target.value))}
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value={4}>4 (A-D)</option>
                      <option value={5}>5 (A-E)</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-700">Skor Dasar:</span>
                    <input
                      type="number"
                      min={0.5}
                      step="0.5"
                      value={correctScore}
                      onChange={(e) => setCorrectScore(Number(e.target.value))}
                      className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-700">Mode Arab:</span>
                    <select
                      value={arabicMode}
                      onChange={(e) => setArabicMode(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value="standard">Umum (Indonesia)</option>
                      <option value="strict_harakat">Ketat Harakat (Nahwu/Shorof)</option>
                      <option value="flexible_arabic">Toleran Gundul (Fiqih/Tarikh)</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-700">Koreksi:</span>
                    <select
                      value={gradingMode}
                      onChange={(e) => setGradingMode(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value="omr_hybrid">OMR LJK + AI</option>
                      <option value="ai_vision">AI Langsung (Pondok/Campuran)</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleAddQuestion("multiple_choice")}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <Plus className="h-3.5 w-3.5" /> PG
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddQuestion("short_answer")}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                  >
                    <Plus className="h-3.5 w-3.5" /> Isian
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddQuestion("essay")}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                  >
                    <Plus className="h-3.5 w-3.5" /> Esai
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPasteBox((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {showPasteBox ? "Tutup Tempel PG" : "Tempel Kunci PG"}
                  </button>
                </div>
              </div>

              {showPasteBox && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Tempel Kunci Pilihan Ganda (soal Isian & Esai yang ada tetap dipertahankan):
                  </label>
                  <textarea
                    rows={4}
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder={"Contoh:\n1. C   11. A   21. A\n2. A   12. E   22. D"}
                    className="w-full rounded-xl border border-slate-300 bg-white p-2.5 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                  />
                  <div className="mt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={handleApplySmartPaste}
                      className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      Terapkan ke Soal PG
                    </button>
                  </div>
                </div>
              )}

              {/* Bagian A: Soal Pilihan Ganda */}
              {mcItems.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                      A. Pilihan Ganda ({mcItems.length} Soal • @{" "}
                      {Number(((mcItems[0]?.weight ?? 1) * correctScore).toFixed(2))
                        .toString()
                        .replace(".", ",")}{" "}
                      poin = {mcTotalPoints} poin)
                    </h3>
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-slate-500">Poin / PG:</span>
                      <input
                        type="number"
                        min={0.25}
                        step="0.5"
                        value={mcItems[0]?.weight ?? 2}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setItems((prev) =>
                            prev.map((q) =>
                              q.question_type === "multiple_choice" ? { ...q, weight: val } : q,
                            ),
                          );
                        }}
                        className="w-16 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-semibold"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
                    {items.map((q, idx) => {
                      if (q.question_type !== "multiple_choice") return null;
                      return (
                        <div
                          key={idx}
                          className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2"
                        >
                          <span className="w-9 text-xs font-bold text-slate-700">
                            #{q.number}
                          </span>
                          <div className="flex gap-1">
                            {activeChoices.map((letter) => {
                              const selected = q.answer_key === letter;
                              return (
                                <button
                                  key={letter}
                                  type="button"
                                  onClick={() =>
                                    setItems((prev) =>
                                      prev.map((old, i) =>
                                        i === idx ? { ...old, answer_key: letter } : old,
                                      ),
                                    )
                                  }
                                  className={`h-7 w-7 rounded-lg text-xs font-bold transition ${
                                    selected
                                      ? "bg-indigo-600 text-white shadow-xs"
                                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                                  }`}
                                >
                                  {letter}
                                </button>
                              );
                            })}
                          </div>
                          <button
                            type="button"
                            title="Hapus butir"
                            onClick={() => handleRemoveQuestion(idx)}
                            className="ml-1 text-slate-300 hover:text-red-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Bagian B & C: Isian Singkat & Esai */}
              {nonMcItems.length > 0 && (
                <div className="space-y-2.5 pt-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    B & C. Soal Isian Singkat dan Esai ({nonMcItems.length} Soal)
                  </h3>
                  {items.map((q, idx) => {
                    if (q.question_type === "multiple_choice") return null;
                    const isShort = q.question_type === "short_answer";
                    const secNum = q.rubric_json?.section_number;
                    const prompt = q.rubric_json?.prompt;
                    return (
                      <div
                        key={idx}
                        className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs"
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">#{q.number}</span>
                            <span
                              className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                                isShort
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {isShort ? "Isian Singkat" : "Esai"}
                              {secNum ? ` No. ${secNum}` : ""}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-slate-500">Poin Maks:</span>
                            <input
                              type="number"
                              min={0.5}
                              step="0.5"
                              value={q.weight}
                              onChange={(e) =>
                                setItems((prev) =>
                                  prev.map((old, i) =>
                                    i === idx
                                      ? { ...old, weight: Number(e.target.value) }
                                      : old,
                                  ),
                                )
                              }
                              className="w-14 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => handleRemoveQuestion(idx)}
                              className="text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        {prompt && (
                          <p dir="auto" className="mb-2 text-[11px] text-slate-600">
                            Soal: {prompt}
                          </p>
                        )}
                        <input
                          dir="auto"
                          value={q.answer_key}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((old, i) =>
                                i === idx ? { ...old, answer_key: e.target.value } : old,
                              ),
                            )
                          }
                          placeholder={
                            isShort
                              ? "Kunci jawaban (pisahkan alternatif dengan / mis. Kerja paksa / Buruh)"
                              : "Kata kunci rubrik jawaban esai..."
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={saving || loading || items.length === 0}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Check className="h-4 w-4" />
            {saving ? "Menyimpan..." : "Simpan Kunci & Rubrik"}
          </button>
        </div>
      </div>
    </div>
  );
}
