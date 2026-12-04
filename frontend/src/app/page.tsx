"use client";

import { useCallback, useEffect, useState } from "react";
import {
  api,
  type ExamSummary,
  type ItemAnalysisStat,
  type SubmissionDetail,
  type SubmissionSummary,
} from "@/lib/api";

const CHOICE_LETTERS = ["A", "B", "C", "D", "E"];

export default function HomePage() {
  const [exams, setExams] = useState<ExamSummary[]>([]);
  const [selectedExamId, setSelectedExamId] = useState<number | null>(null);
  const [submissions, setSubmissions] = useState<SubmissionSummary[]>([]);
  const [analysis, setAnalysis] = useState<ItemAnalysisStat[]>([]);
  const [activeSubmission, setActiveSubmission] = useState<SubmissionDetail | null>(null);
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [overlayVersion, setOverlayVersion] = useState<number>(1);

  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Form buat ujian
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [choicesCount, setChoicesCount] = useState(5);
  const [answerKeyText, setAnswerKeyText] = useState("A B C D E A B C D E");

  // Form upload LJK
  const [studentName, setStudentName] = useState("");
  const [studentId, setStudentId] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const selectedExam = exams.find((e) => e.id === selectedExamId) ?? null;

  const loadExams = useCallback(async () => {
    try {
      const data = await api.listExams();
      setExams(data);
      if (data.length > 0 && selectedExamId === null) {
        setSelectedExamId(data[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat daftar ujian.");
    }
  }, [selectedExamId]);

  const loadExamDetails = useCallback(async (examId: number) => {
    try {
      const [subs, stats] = await Promise.all([
        api.listSubmissions(examId),
        api.getAnalysis(examId),
      ]);
      setSubmissions(subs);
      setAnalysis(stats);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data ujian.");
    }
  }, []);

  useEffect(() => {
    void loadExams();
  }, [loadExams]);

  useEffect(() => {
    if (selectedExamId !== null) {
      setActiveSubmission(null);
      void loadExamDetails(selectedExamId);
    }
  }, [selectedExamId, loadExamDetails]);

  async function handleCreateExam(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const cleaned = answerKeyText
      .toUpperCase()
      .replace(/[^A-E]/g, "")
      .split("");
    if (cleaned.length === 0) {
      setError("Masukkan minimal 1 huruf kunci jawaban (A-E).");
      return;
    }

    setLoading(true);
    try {
      const created = await api.createExam({
        title: title.trim(),
        subject: subject.trim() || null,
        total_questions: cleaned.length,
        choices_count: choicesCount,
        correct_score: 10,
        wrong_score: 0,
        blank_score: 0,
        questions: cleaned.map((ans, idx) => ({
          number: idx + 1,
          question_type: "multiple_choice",
          answer_key: ans,
          weight: 1,
        })),
      });
      setTitle("");
      setSubject("");
      await loadExams();
      setSelectedExamId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat ujian.");
    } finally {
      setLoading(false);
    }
  }

  async function handleUploadOmr(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedExamId || !selectedFile) {
      setError("Pilih ujian dan file gambar LJK terlebih dahulu.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const formData = new FormData();
      formData.append("student_name", studentName.trim());
      if (studentId.trim()) {
        formData.append("student_identifier", studentId.trim());
      }
      formData.append("file", selectedFile);

      const graded = await api.uploadOmrSubmission(selectedExamId, formData);
      setStudentName("");
      setStudentId("");
      setSelectedFile(null);
      setActiveSubmission(graded);
      setOverlayVersion(Date.now());
      setOverrides({});
      await loadExamDetails(selectedExamId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengoreksi lembar LJK.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSelectSubmission(submissionId: number) {
    setError(null);
    try {
      const detail = await api.getSubmission(submissionId);
      setActiveSubmission(detail);
      setOverlayVersion(Date.now());
      setOverrides({});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat detail jawaban.");
    }
  }

  async function handleSaveReview() {
    if (!activeSubmission || !selectedExamId) return;
    const payload = Object.entries(overrides).map(([qNum, ans]) => ({
      question_number: Number(qNum),
      corrected_answer: ans === "" ? null : ans,
    }));
    if (payload.length === 0) return;

    setLoading(true);
    setError(null);
    try {
      const updated = await api.reviewSubmission(activeSubmission.id, payload);
      setActiveSubmission(updated);
      setOverlayVersion(Date.now());
      setOverrides({});
      await loadExamDetails(selectedExamId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan verifikasi.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <header className="mb-8 flex flex-col gap-2 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Koreksi Otomatos
          </h1>
          <p className="text-sm text-slate-600">
            Dashboard Koreksi Soal Pilihan Ganda (OMR) & Verifikasi Pengajar
          </p>
        </div>
        {selectedExam && (
          <a
            href={api.ljkTemplateUrl(selectedExam.id)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center rounded-lg border border-blue-600 bg-blue-50 px-4 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100"
          >
            Unduh Template LJK ({selectedExam.total_questions} Soal)
          </a>
        )}
      </header>

      {error && (
        <div className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Kolom Kiri: Buat & Pilih Ujian */}
        <section className="space-y-6 lg:col-span-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-semibold">Buat Paket Ujian</h2>
            <form onSubmit={handleCreateExam} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Judul Ujian
                </label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Contoh: UTS Matematika X"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Mata Pelajaran
                  </label>
                  <input
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Matematika"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Jumlah Opsi
                  </label>
                  <select
                    value={choicesCount}
                    onChange={(e) => setChoicesCount(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  >
                    <option value={4}>4 (A-D)</option>
                    <option value={5}>5 (A-E)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Kunci Jawaban (pisahkan spasi atau langsung huruf)
                </label>
                <textarea
                  rows={2}
                  required
                  value={answerKeyText}
                  onChange={(e) => setAnswerKeyText(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm uppercase focus:border-blue-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {loading ? "Memproses..." : "Simpan Ujian"}
              </button>
            </form>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-semibold">Daftar Ujian</h2>
            {exams.length === 0 ? (
              <p className="text-sm text-slate-500">Belum ada ujian tersimpan.</p>
            ) : (
              <ul className="space-y-2">
                {exams.map((exam) => {
                  const active = exam.id === selectedExamId;
                  return (
                    <li key={exam.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedExamId(exam.id)}
                        className={`w-full rounded-lg border px-3 py-2.5 text-left transition ${
                          active
                            ? "border-blue-500 bg-blue-50"
                            : "border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        <div className="text-sm font-semibold text-slate-900">
                          {exam.title}
                        </div>
                        <div className="text-xs text-slate-500">
                          {exam.subject ?? "Umum"} • {exam.total_questions} soal (A-
                          {CHOICE_LETTERS[exam.choices_count - 1]})
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Kolom Kanan: Upload LJK, Hasil Koreksi & Review */}
        <section className="space-y-6 lg:col-span-8">
          {selectedExam ? (
            <>
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="mb-3 text-base font-semibold">
                  Koreksi Scan / Foto LJK — {selectedExam.title}
                </h2>
                <form
                  onSubmit={handleUploadOmr}
                  className="grid grid-cols-1 gap-3 sm:grid-cols-3"
                >
                  <input
                    required
                    value={studentName}
                    onChange={(e) => setStudentName(e.target.value)}
                    placeholder="Nama Siswa"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  />
                  <input
                    value={studentId}
                    onChange={(e) => setStudentId(e.target.value)}
                    placeholder="NIS / ID (opsional)"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  />
                  <input
                    required
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                    className="rounded-lg border border-slate-300 bg-slate-50 px-2 py-1.5 text-xs"
                  />
                  <div className="sm:col-span-3">
                    <button
                      type="submit"
                      disabled={loading}
                      className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      {loading ? "Mengoreksi..." : "Upload & Koreksi Otomatis"}
                    </button>
                  </div>
                </form>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="mb-3 text-base font-semibold">
                  Hasil Koreksi ({submissions.length} siswa)
                </h2>
                {submissions.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    Belum ada lembar jawaban yang dikoreksi pada ujian ini.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                        <tr>
                          <th className="py-2 pr-3">Siswa</th>
                          <th className="py-2 pr-3">Skor</th>
                          <th className="py-2 pr-3">B / S / K</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2 text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {submissions.map((sub) => (
                          <tr key={sub.id} className="hover:bg-slate-50">
                            <td className="py-2.5 pr-3">
                              <div className="font-medium">{sub.student_name}</div>
                              {sub.student_identifier && (
                                <div className="text-xs text-slate-500">
                                  {sub.student_identifier}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 pr-3 font-semibold">
                              {sub.total_score} / {sub.max_score} ({sub.percentage}%)
                            </td>
                            <td className="py-2.5 pr-3 text-xs text-slate-600">
                              {sub.correct_count} / {sub.wrong_count} / {sub.blank_count}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span
                                className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                                  sub.needs_review
                                    ? "bg-amber-100 text-amber-800"
                                    : sub.status === "reviewed"
                                      ? "bg-blue-100 text-blue-800"
                                      : "bg-emerald-100 text-emerald-800"
                                }`}
                              >
                                {sub.needs_review
                                  ? "Perlu Review"
                                  : sub.status === "reviewed"
                                    ? "Terverifikasi"
                                    : "Selesai"}
                              </span>
                            </td>
                            <td className="py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => void handleSelectSubmission(sub.id)}
                                className="text-xs font-semibold text-blue-600 hover:underline"
                              >
                                Detail & Review
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {activeSubmission && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="mb-4 flex items-center justify-between">
                    <div>
                      <h3 className="text-base font-semibold">
                        Detail Lembar Jawaban: {activeSubmission.student_name}
                      </h3>
                      <p className="text-xs text-slate-500">
                        Nilai: {activeSubmission.total_score}/{activeSubmission.max_score} (
                        {activeSubmission.percentage}%)
                      </p>
                    </div>
                    {Object.keys(overrides).length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleSaveReview()}
                        disabled={loading}
                        className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        Simpan Verifikasi ({Object.keys(overrides).length})
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                    <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                      {activeSubmission.overlay_file_path ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={api.overlayImageUrl(activeSubmission.id, overlayVersion)}
                          alt="Overlay hasil koreksi LJK"
                          className="h-auto w-full object-contain"
                        />
                      ) : (
                        <div className="p-6 text-center text-xs text-slate-500">
                          Tidak ada pratinjau gambar untuk input digital.
                        </div>
                      )}
                    </div>

                    <div className="max-h-[480px] overflow-y-auto pr-1">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 text-slate-500">
                          <tr>
                            <th className="py-1.5">No</th>
                            <th className="py-1.5">Terbaca</th>
                            <th className="py-1.5">Kunci</th>
                            <th className="py-1.5">Conf</th>
                            <th className="py-1.5">Koreksi Manual</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {activeSubmission.results.map((item) => {
                            const currentVal =
                              overrides[item.question_number] ??
                              (item.detected_answer ?? "");
                            return (
                              <tr
                                key={item.id}
                                className={item.needs_review ? "bg-amber-50" : ""}
                              >
                                <td className="py-1.5 font-medium">#{item.question_number}</td>
                                <td
                                  className={`py-1.5 font-semibold ${
                                    item.is_correct ? "text-emerald-700" : "text-red-600"
                                  }`}
                                >
                                  {item.detected_answer ?? "-"}
                                </td>
                                <td className="py-1.5 font-mono">{item.expected_answer}</td>
                                <td className="py-1.5 text-slate-500">
                                  {Math.round(item.confidence * 100)}%
                                </td>
                                <td className="py-1.5">
                                  <select
                                    value={currentVal}
                                    onChange={(e) =>
                                      setOverrides((prev) => ({
                                        ...prev,
                                        [item.question_number]: e.target.value,
                                      }))
                                    }
                                    className="rounded border border-slate-300 px-1.5 py-0.5 text-xs"
                                  >
                                    <option value="">Kosong</option>
                                    {CHOICE_LETTERS.slice(
                                      0,
                                      selectedExam.choices_count,
                                    ).map((c) => (
                                      <option key={c} value={c}>
                                        {c}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {analysis.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <h2 className="mb-3 text-base font-semibold">Analisis Butir Soal</h2>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {analysis.map((stat) => (
                      <div
                        key={stat.question_number}
                        className="rounded-lg border border-slate-200 p-2.5 text-xs"
                      >
                        <div className="flex justify-between font-semibold">
                          <span>No. {stat.question_number}</span>
                          <span className="text-slate-500">{stat.answer_key}</span>
                        </div>
                        <div className="mt-1 text-slate-700">
                          Benar: {stat.accuracy_rate}%
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              Buat paket ujian pertama Anda di sebelah kiri untuk mulai mengoreksi.
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
