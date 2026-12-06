"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  BarChart3,
  BookMarked,
  BookOpen,
  CheckCircle2,
  Download,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  KeyRound,
  Layers,
  LogOut,
  Plus,
  ScanLine,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { AiSettingsModal } from "@/components/AiSettingsModal";
import { AnswerKeyEditorModal } from "@/components/AnswerKeyEditorModal";
import { StudentDatabaseModal } from "@/components/StudentDatabaseModal";
import { TeacherAccountsModal } from "@/components/TeacherAccountsModal";
import { SubjectDatabaseModal } from "@/components/SubjectDatabaseModal";
import { parseSmartAnswerKey } from "@/lib/answerKeyParser";
import {
  api,
  type AIStatusResponse,
  type ExamSummary,
  type ItemAnalysisStat,
  type StudentItem,
  type SubjectItem,
  type TeacherItem,
  type SubmissionDetail,
  type SubmissionSummary,
} from "@/lib/api";

const CHOICE_LETTERS = ["A", "B", "C", "D", "E"];

function formatScore100(pct: number): string {
  return pct.toFixed(1).replace(".", ",");
}

function getScorePredicate(pct: number): {
  grade: string;
  label: string;
  badgeClass: string;
} {
  if (pct >= 85) {
    return {
      grade: "A",
      label: "Sangat Baik",
      badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200",
    };
  }
  if (pct >= 75) {
    return {
      grade: "B",
      label: "Baik",
      badgeClass: "bg-indigo-100 text-indigo-800 border-indigo-200",
    };
  }
  if (pct >= 65) {
    return {
      grade: "C",
      label: "Cukup",
      badgeClass: "bg-amber-100 text-amber-800 border-amber-200",
    };
  }
  return {
    grade: "D",
    label: "Perlu Bimbingan",
    badgeClass: "bg-red-100 text-red-700 border-red-200",
  };
}
const SCHOOL_SUBJECT_PRESETS = [
  "Qurdits",
  "Bahasa Arab",
  "Shorof / Tashrif",
  "Qowa'id An-Nahwy",
  "Qowaid As-Shorfy",
  "Muthola'ah",
  "Khot Imla",
  "Tajwid",
  "Mahfudzot",
  "Tafsir",
  "Hadits",
  "Ushul Fiqih",
  "Fiqh Mawaris",
  "Tarikh / SKI",
  "Akidah Akhlak",
  "PAI",
  "Tarbiyah",
  "Matematika",
  "Bhs. Indonesia",
  "Bhs. Inggris",
  "IPA",
  "IPS",
  "IPAS Project",
  "PKN / PPKn",
  "Sejarah",
  "ICT / Informatika",
  "Desain Grafis",
  "Fotografi",
  "Proyek Kreatif dan KWU",
  "Tijan",
  "Safinah",
  "Fathul Qorib",
  "Nasoihul Ibad",
  "Sulamut Taufiq",
  "Riyadul Badi'ah",
  "Ta'lim Muta'alim",
  "Su'bul Iman",
  "Akhlak Banin Banat",
];
type WorkspaceTab = "overview" | "detail" | "analysis";

export default function HomePage() {
  const router = useRouter();
  const [exams, setExams] = useState<ExamSummary[]>([]);
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [classes, setClasses] = useState<string[]>([]);
  const [missingStudents, setMissingStudents] = useState<StudentItem[]>([]);

  const [selectedExamId, setSelectedExamId] = useState<number | null>(null);
  const [submissions, setSubmissions] = useState<SubmissionSummary[]>([]);
  const [analysis, setAnalysis] = useState<ItemAnalysisStat[]>([]);
  const [activeSubmission, setActiveSubmission] = useState<SubmissionDetail | null>(null);
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [selectedReviewStudentId, setSelectedReviewStudentId] = useState<string>("");
  const [overlayVersion, setOverlayVersion] = useState<number>(1);
  const [aiStatus, setAiStatus] = useState<AIStatusResponse | null>(null);
  const [teacher, setTeacher] = useState<TeacherItem | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("overview");
  const [searchExam, setSearchExam] = useState("");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showStudentModal, setShowStudentModal] = useState(false);
  const [showSubjectModal, setShowSubjectModal] = useState(false);
  const [showAnswerKeyModal, setShowAnswerKeyModal] = useState(false);
  const [showAiSettingsModal, setShowAiSettingsModal] = useState(false);
  const [showTeacherModal, setShowTeacherModal] = useState(false);
  const [showInlineNewSubject, setShowInlineNewSubject] = useState(false);
  const [inlineNewSubjectName, setInlineNewSubjectName] = useState("");

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);

  // Form buat ujian
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [targetClass, setTargetClass] = useState("");
  const [gradingMode, setGradingMode] = useState("omr_hybrid");
  const [arabicMode, setArabicMode] = useState("standard");
  const [choicesCount, setChoicesCount] = useState(5);
  const [correctScore, setCorrectScore] = useState(1);
  const [answerKeyText, setAnswerKeyText] = useState("A B C D E A B C D E");

  // Form Batch Upload LJK (tanpa wajib ketik nama)
  const [batchFiles, setBatchFiles] = useState<File[]>([]);
  const [pdfMode, setPdfMode] = useState<"auto" | "per_file" | "per_page">("auto");

  // Form lembar soal referensi
  const [questionSheetFile, setQuestionSheetFile] = useState<File | null>(null);
  const [questionSheetNotes, setQuestionSheetNotes] = useState("");

  const selectedExam = exams.find((e) => e.id === selectedExamId) ?? null;

  const filteredExams = useMemo(() => {
    const q = searchExam.trim().toLowerCase();
    if (!q) return exams;
    return exams.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        (e.subject ?? "").toLowerCase().includes(q) ||
        (e.target_class ?? "").toLowerCase().includes(q),
    );
  }, [exams, searchExam]);

  const kpiStats = useMemo(() => {
    const totalSubs = submissions.length;
    const avgPct =
      totalSubs > 0
        ? (submissions.reduce((acc, s) => acc + s.percentage, 0) / totalSubs).toFixed(1)
        : "0.0";
    const needReviewCount = submissions.filter((s) => s.needs_review).length;
    return { totalSubs, avgPct, needReviewCount };
  }, [submissions]);

  const loadMasterData = useCallback(async () => {
    try {
      const [examList, studentList, subjectList, classList, statusData] = await Promise.all([
        api.listExams(),
        api.listStudents(),
        api.listSubjects(),
        api.listStudentClasses(),
        api.getAiStatus().catch(() => null),
      ]);
      setExams(examList);
      setStudents(studentList);
      setSubjects(subjectList);
      setClasses(classList);
      if (statusData) setAiStatus(statusData);
      if (examList.length > 0 && selectedExamId === null) {
        setSelectedExamId(examList[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data awal.");
    }
  }, [selectedExamId]);

  const loadExamDetails = useCallback(async (examId: number) => {
    try {
      const [subs, stats, missing] = await Promise.all([
        api.listSubmissions(examId),
        api.getAnalysis(examId),
        api.getMissingStudents(examId),
      ]);
      setSubmissions(subs);
      setAnalysis(stats);
      setMissingStudents(missing);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat rincian ujian.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .me()
      .then((current) => {
        if (cancelled) return;
        setTeacher(current);
        setAuthChecked(true);
      })
      .catch(() => {
        if (!cancelled) router.replace("/login");
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  useEffect(() => {
    if (authChecked) {
      void loadMasterData();
    }
  }, [authChecked, loadMasterData]);

  useEffect(() => {
    if (selectedExamId !== null) {
      setActiveSubmission(null);
      setActiveTab("overview");
      const current = exams.find((e) => e.id === selectedExamId);
      setQuestionSheetNotes(current?.question_sheet_notes ?? "");
      void loadExamDetails(selectedExamId);
    }
  }, [selectedExamId, exams, loadExamDetails]);

  function applySmartPesantrenPreset(subjectName: string) {
    setSubject(subjectName);
    const low = subjectName.toLowerCase();
    if (
      low.includes("nahw") ||
      low.includes("shorof") ||
      low.includes("shorf") ||
      low.includes("tashrif") ||
      low.includes("tajwid") ||
      low.includes("imla")
    ) {
      setArabicMode("strict_harakat");
      setGradingMode("ai_vision");
    } else if (
      low.includes("arab") ||
      low.includes("muthola") ||
      low.includes("qiroah") ||
      low.includes("tafsir") ||
      low.includes("hadits") ||
      low.includes("qurdits") ||
      low.includes("fiq") ||
      low.includes("tarikh") ||
      low.includes("mahfudzot") ||
      low.includes("tijan") ||
      low.includes("safinah") ||
      low.includes("fathul") ||
      low.includes("nasoihul") ||
      low.includes("sulamut") ||
      low.includes("riyadul") ||
      low.includes("ta'lim") ||
      low.includes("su'bul") ||
      low.includes("banin")
    ) {
      setArabicMode("flexible_arabic");
      setGradingMode("ai_vision");
    } else {
      setArabicMode("standard");
      setGradingMode("omr_hybrid");
    }
  }

  async function handleQuickAddSubject() {
    if (!inlineNewSubjectName.trim()) return;
    setError(null);
    try {
      const created = await api.createSubject({ name: inlineNewSubjectName.trim() });
      await loadMasterData();
      applySmartPesantrenPreset(created.name);
      setInlineNewSubjectName("");
      setShowInlineNewSubject(false);
      setNotice(`Mata pelajaran "${created.name}" berhasil ditambahkan.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menambah mata pelajaran.");
    }
  }

  const parsedCreateKey = useMemo(
    () => parseSmartAnswerKey(answerKeyText, choicesCount),
    [answerKeyText, choicesCount],
  );

  async function handleCreateExam(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (parsedCreateKey.answers.length === 0) {
      setError("Masukkan minimal 1 kunci jawaban yang valid.");
      return;
    }
    if (parsedCreateKey.invalidChoices.length > 0) {
      setError(
        `Terdapat kunci di luar rentang opsi A-${CHOICE_LETTERS[choicesCount - 1]}: ${parsedCreateKey.invalidChoices.join(", ")}`,
      );
      return;
    }

    setLoading(true);
    try {
      const nQuestions = parsedCreateKey.answers.length;
      const autoWeight =
        correctScore === 1 ? Number((100 / nQuestions).toFixed(4)) : 1;
      const created = await api.createExam({
        title: title.trim(),
        subject: subject.trim() || null,
        target_class: targetClass.trim() || null,
        grading_mode: gradingMode,
        arabic_mode: arabicMode,
        total_questions: nQuestions,
        choices_count: choicesCount,
        correct_score: correctScore,
        wrong_score: 0,
        blank_score: 0,
        questions: parsedCreateKey.answers.map((ans, idx) => ({
          number: idx + 1,
          question_type: "multiple_choice",
          answer_key: ans,
          weight: autoWeight,
        })),
      });
      setTitle("");
      setSubject("");
      setTargetClass("");
      setShowCreateModal(false);
      await loadMasterData();
      setSelectedExamId(created.id);
      setNotice(`Paket ujian "${created.title}" berhasil dibuat.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat ujian.");
    } finally {
      setLoading(false);
    }
  }

  async function handleDeleteExam(exam: ExamSummary) {
    const confirmed = window.confirm(
      `Hapus paket ujian "${exam.title}" beserta seluruh hasil koreksinya? Tindakan ini tidak dapat dibatalkan.`,
    );
    if (!confirmed) return;

    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      await api.deleteExam(exam.id);
      const remaining = exams.filter((e) => e.id !== exam.id);
      setExams(remaining);
      if (selectedExamId === exam.id) {
        const nextId = remaining.length > 0 ? remaining[0].id : null;
        setSelectedExamId(nextId);
        if (nextId === null) {
          setSubmissions([]);
          setAnalysis([]);
          setMissingStudents([]);
          setActiveSubmission(null);
        }
      }
      setNotice(`Paket ujian "${exam.title}" berhasil dihapus.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghapus paket ujian.");
    } finally {
      setLoading(false);
    }
  }

  async function handleUploadQuestionSheet(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedExamId) return;
    if (!questionSheetFile && !questionSheetNotes.trim()) {
      setError("Unggah berkas soal (PDF/Gambar) atau isi ringkasan materi soal.");
      return;
    }
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const formData = new FormData();
      if (questionSheetFile) formData.append("file", questionSheetFile);
      const notesEdited =
        questionSheetNotes.trim() !== (selectedExam?.question_sheet_notes ?? "").trim();
      if (!questionSheetFile || notesEdited) {
        formData.append("notes", questionSheetNotes.trim());
      }
      const updatedExam = await api.uploadQuestionSheet(selectedExamId, formData);
      setQuestionSheetFile(null);
      await loadMasterData();
      await loadExamDetails(selectedExamId);
      setNotice(
        `Lembar soal referensi tersimpan: terdeteksi total ${updatedExam.total_questions} soal (${updatedExam.mc_count} PG, ${updatedExam.short_answer_count} Isian, ${updatedExam.essay_count} Esai).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan lembar soal referensi.");
    } finally {
      setLoading(false);
    }
  }

  async function handleBatchUploadOmr(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedExamId || batchFiles.length === 0) {
      setError("Pilih minimal satu file gambar LJK atau PDF hasil scan.");
      return;
    }
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await api.uploadBatchOmr(selectedExamId, batchFiles, pdfMode);
      setBatchFiles([]);
      await loadExamDetails(selectedExamId);
      if (res.submissions.length === 1) {
        const detail = await api.getSubmission(res.submissions[0].id);
        setActiveSubmission(detail);
        setSelectedReviewStudentId(detail.student_id ? String(detail.student_id) : "");
        setOverlayVersion(Date.now());
        setOverrides({});
        setActiveTab("detail");
      }
      setNotice(
        `${res.processed_count} lembar selesai dikoreksi (${res.auto_matched_count} otomatis cocok dengan Database Siswa, ${res.needs_review_count} perlu dicek).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memproses batch LJK.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSelectSubmission(submissionId: number) {
    setError(null);
    try {
      const detail = await api.getSubmission(submissionId);
      setActiveSubmission(detail);
      setSelectedReviewStudentId(detail.student_id ? String(detail.student_id) : "");
      setOverlayVersion(Date.now());
      setOverrides({});
      setActiveTab("detail");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat detail jawaban.");
    }
  }

  async function handleRunAiAnalysis() {
    if (!activeSubmission || !selectedExamId) return;
    setError(null);
    setAiLoading(true);
    try {
      const updated = await api.runAiAnalysis(activeSubmission.id);
      setActiveSubmission(updated);
      await loadExamDetails(selectedExamId);
      setNotice("Analisis AI lembar jawaban berhasil diperbarui.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menjalankan analisis AI.");
    } finally {
      setAiLoading(false);
    }
  }

  async function handleRegradeWithAi() {
    if (!activeSubmission || !selectedExamId) return;
    if (!aiStatus?.has_gemini_key) {
      setShowAiSettingsModal(true);
      setNotice("Masukkan GEMINI_API_KEY terlebih dahulu pada jendela Pengaturan AI ini.");
      return;
    }
    setError(null);
    setAiLoading(true);
    try {
      const updated = await api.regradeWithAi(activeSubmission.id);
      setActiveSubmission(updated);
      setOverrides({});
      await loadExamDetails(selectedExamId);
      setNotice(
        "Seluruh butir soal (PG, Melengkapi Istilah & Esai) selesai dikoreksi ulang via AI.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengoreksi ulang via AI.");
    } finally {
      setAiLoading(false);
    }
  }

  async function handleSaveReview() {
    if (!activeSubmission || !selectedExamId) return;
    const overrideItems = Object.entries(overrides).map(([qNum, ans]) => ({
      question_number: Number(qNum),
      corrected_answer: ans === "" ? null : ans,
    }));
    const newStudentId = selectedReviewStudentId ? Number(selectedReviewStudentId) : null;
    const studentChanged = newStudentId !== (activeSubmission.student_id ?? null);

    if (overrideItems.length === 0 && !studentChanged) return;

    setLoading(true);
    setError(null);
    try {
      const updated = await api.reviewSubmission(activeSubmission.id, {
        student_id: studentChanged && newStudentId ? newStudentId : undefined,
        overrides: overrideItems,
      });
      setActiveSubmission(updated);
      setSelectedReviewStudentId(updated.student_id ? String(updated.student_id) : "");
      setOverlayVersion(Date.now());
      setOverrides({});
      await loadExamDetails(selectedExamId);
      setNotice("Verifikasi nama siswa & jawaban berhasil disimpan.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan verifikasi.");
    } finally {
      setLoading(false);
    }
  }

  const aiData = activeSubmission?.ai_analysis_json ?? null;
  const studentChangedInReview =
    activeSubmission !== null &&
    (selectedReviewStudentId ? Number(selectedReviewStudentId) : null) !==
      (activeSubmission.student_id ?? null);
  const hasPendingReviewEdits =
    Object.keys(overrides).length > 0 || studentChangedInReview;

  const teacherInitials = useMemo(() => {
    if (!teacher) return "G";
    const parts = teacher.full_name.trim().split(/\s+/).slice(0, 2);
    return parts.map((part) => part[0]?.toUpperCase() ?? "").join("") || "G";
  }, [teacher]);

  async function handleLogout() {
    try {
      await api.logout();
    } finally {
      router.replace("/login");
    }
  }

  if (!authChecked) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-50 text-slate-500">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
        <p className="text-sm">Memeriksa sesi login…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-slate-50 to-indigo-100/40">
      {/* Top Navbar */}
      <nav className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/80 backdrop-blur-xl">
        <div className="h-0.5 w-full bg-gradient-to-r from-indigo-600 via-blue-500 to-emerald-400" />
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white shadow-sm shadow-indigo-200">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-bold tracking-tight text-slate-900">
                  Koreksi Otomatos
                </span>
                <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 ring-1 ring-indigo-200">
                  v0.3 Batch + DB Siswa
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Koreksi LJK Cepat, Pencocokan Nama Siswa Otomatis & Analisis Gemini 4
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowAiSettingsModal(true)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold shadow-xs transition ${
                aiStatus?.has_gemini_key
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                  : "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{aiStatus?.has_gemini_key ? "AI: Gemini Aktif" : "Setup API Key AI"}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSubjectModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-indigo-400 hover:text-indigo-700"
            >
              <BookMarked className="h-4 w-4 text-indigo-600" />
              Mata Pelajaran ({subjects.length})
            </button>
            <button
              type="button"
              onClick={() => setShowStudentModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-emerald-400 hover:text-emerald-700"
            >
              <Users className="h-4 w-4 text-emerald-600" />
              Database Siswa ({students.length})
            </button>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-indigo-200 transition hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" />
              Buat Ujian
            </button>

            {teacher && (
              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white py-1.5 pl-1.5 pr-1 shadow-xs">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 to-blue-600 text-[11px] font-bold text-white">
                  {teacherInitials}
                </div>
                <div className="hidden leading-tight sm:block">
                  <div className="max-w-[9rem] truncate text-[11px] font-semibold text-slate-800">
                    {teacher.full_name}
                  </div>
                  <div className="text-[10px] text-slate-500">@{teacher.username}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTeacherModal(true)}
                  title="Kelola akun guru"
                  className="rounded-lg p-1.5 text-slate-400 transition hover:bg-indigo-50 hover:text-indigo-600"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  title="Keluar"
                  className="rounded-lg p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      </nav>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        {error && (
          <div className="mb-5 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button type="button" onClick={() => setError(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {notice && (
          <div className="mb-5 flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
            <button type="button" onClick={() => setNotice(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Sidebar Daftar Ujian */}
          <aside className="space-y-4 lg:col-span-3">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-800">
                  <Layers className="h-4 w-4 text-indigo-600" />
                  Paket Ujian ({exams.length})
                </h2>
              </div>

              <div className="relative mb-3">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  value={searchExam}
                  onChange={(e) => setSearchExam(e.target.value)}
                  placeholder="Cari ujian / kelas..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
                />
              </div>

              {filteredExams.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                  Belum ada ujian. Klik <strong>Buat Ujian</strong> di kanan atas.
                </div>
              ) : (
                <ul className="max-h-[540px] space-y-2 overflow-y-auto pr-1">
                  {filteredExams.map((exam) => {
                    const active = exam.id === selectedExamId;
                    return (
                      <li key={exam.id} className="group relative">
                        <button
                          type="button"
                          onClick={() => setSelectedExamId(exam.id)}
                          className={`w-full rounded-xl border p-3 pr-9 text-left transition ${
                            active
                              ? "border-indigo-500 bg-indigo-50/70 shadow-sm"
                              : "border-slate-200/70 bg-white hover:border-slate-300 hover:bg-slate-50"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="line-clamp-1 text-sm font-semibold text-slate-900">
                              {exam.title}
                            </span>
                            {(exam.question_sheet_path || exam.question_sheet_notes) && (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                                Soal
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-xs text-slate-500">
                            {exam.subject ?? "Umum"}
                            {exam.target_class ? ` • ${exam.target_class}` : ""} •{" "}
                            {exam.total_questions} soal
                            {exam.short_answer_count > 0 || exam.essay_count > 0
                              ? ` (${exam.mc_count} PG, ${exam.short_answer_count} Isian, ${exam.essay_count} Esai)`
                              : ""}
                          </div>
                        </button>
                        <button
                          type="button"
                          title="Hapus paket ujian"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteExam(exam);
                          }}
                          className="absolute right-2.5 top-3 rounded-lg p-1 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </aside>

          {/* Area Kerja Utama */}
          <section className="space-y-6 lg:col-span-9">
            {selectedExam ? (
              <>
                {/* Header Ujian, Export & KPI Cards */}
                <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
                  <div className="flex flex-col gap-4 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {selectedExam.subject ?? "Mata Pelajaran Umum"}
                        </span>
                        {selectedExam.target_class && (
                          <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                            Kelas: {selectedExam.target_class}
                          </span>
                        )}
                        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                          {selectedExam.total_questions} Soal (
                          {selectedExam.mc_count || selectedExam.total_questions} PG
                          {selectedExam.short_answer_count > 0
                            ? ` • ${selectedExam.short_answer_count} Isian`
                            : ""}
                          {selectedExam.essay_count > 0
                            ? ` • ${selectedExam.essay_count} Esai`
                            : ""}
                          )
                        </span>
                        {selectedExam.arabic_mode !== "standard" && (
                          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                            {selectedExam.arabic_mode === "strict_harakat"
                              ? "Arab: Ketat Harakat"
                              : "Arab: Toleran Gundul"}
                          </span>
                        )}
                        {selectedExam.grading_mode === "ai_vision" && (
                          <span className="rounded-full bg-purple-100 px-2.5 py-0.5 text-xs font-semibold text-purple-800">
                            Mode AI Pondok
                          </span>
                        )}
                      </div>
                      <h1 className="mt-1.5 text-xl font-bold text-slate-900">
                        {selectedExam.title}
                      </h1>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAnswerKeyModal(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-3 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        Edit Kunci Jawaban
                      </button>
                      <a
                        href={api.ljkTemplateUrl(selectedExam.id)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Template LJK
                      </a>
                      <a
                        href={api.exportXlsxUrl(selectedExam.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        Export Excel
                      </a>
                      <a
                        href={api.exportCsvUrl(selectedExam.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        CSV
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleDeleteExam(selectedExam)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-600 transition hover:bg-red-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Hapus Ujian
                      </button>
                    </div>
                  </div>

                  {/* KPI Grid */}
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
                      <div className="text-xs font-medium text-slate-500">Dikoreksi</div>
                      <div className="mt-1 text-2xl font-bold text-slate-900">
                        {kpiStats.totalSubs}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
                      <div className="text-xs font-medium text-slate-500">Rata-Rata (0–100)</div>
                      <div className="mt-1 flex items-baseline gap-1 text-2xl font-bold text-indigo-700">
                        <span>{kpiStats.avgPct.replace(".", ",")}</span>
                        <span className="text-xs font-medium text-slate-400">/ 100</span>
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
                      <div className="text-xs font-medium text-slate-500">Perlu Cek</div>
                      <div
                        className={`mt-1 text-2xl font-bold ${
                          kpiStats.needReviewCount > 0 ? "text-amber-600" : "text-emerald-600"
                        }`}
                      >
                        {kpiStats.needReviewCount}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
                      <div className="text-xs font-medium text-slate-500">Belum Kumpul</div>
                      <div className="mt-1 text-2xl font-bold text-slate-700">
                        {missingStudents.length}
                      </div>
                    </div>
                  </div>

                  {/* Navigasi Tab */}
                  <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                    <button
                      type="button"
                      onClick={() => setActiveTab("overview")}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                        activeTab === "overview"
                          ? "bg-slate-900 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      <ScanLine className="h-3.5 w-3.5" />
                      Batch Upload LJK, Soal & Rekap Kelas
                    </button>
                    <button
                      type="button"
                      disabled={!activeSubmission}
                      onClick={() => setActiveTab("detail")}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition disabled:opacity-40 ${
                        activeTab === "detail"
                          ? "bg-slate-900 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Overlay, Pencocokan Siswa & Analisis AI
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("analysis")}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                        activeTab === "analysis"
                          ? "bg-slate-900 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      <BarChart3 className="h-3.5 w-3.5" />
                      Analisis Butir Soal
                    </button>
                  </div>
                </div>

                {/* TAB 1: BATCH UPLOAD LJK, LEMBAR SOAL REFERENSI & DAFTAR HASIL */}
                {activeTab === "overview" && (
                  <div className="space-y-6">
                    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                      {/* Card Batch Upload LJK Otomatis */}
                      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
                        <h2 className="mb-1 flex items-center gap-2 text-sm font-bold text-slate-900">
                          <Upload className="h-4 w-4 text-indigo-600" />
                          Upload Lembar Jawaban (1 atau Banyak Sekaligus)
                        </h2>
                        <p className="mb-4 text-xs text-slate-500">
                          Pilih banyak foto LJK atau 1 PDF hasil scan kelas. Nama siswa pada kertas
                          akan dicocokkan otomatis ke Database Siswa ({students.length} siswa).
                        </p>
                        <form onSubmit={handleBatchUploadOmr} className="space-y-3">
                          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/60 px-4 py-7 text-center transition hover:border-indigo-400 hover:bg-indigo-50/30">
                            <ScanLine className="mb-2 h-7 w-7 text-indigo-500" />
                            <span className="text-xs font-semibold text-slate-800">
                              {batchFiles.length > 0
                                ? `${batchFiles.length} berkas dipilih (${batchFiles
                                    .map((f) => f.name)
                                    .slice(0, 2)
                                    .join(", ")}${batchFiles.length > 2 ? "..." : ""})`
                                : "Klik untuk pilih foto LJK (PNG/JPG) atau PDF Scan Kelas"}
                            </span>
                            <span className="mt-1 text-[11px] text-slate-500">
                              Bisa pilih puluhan file sekaligus tanpa perlu mengetik nama siswa
                            </span>
                            <input
                              required
                              multiple
                              type="file"
                              accept=".pdf,image/png,image/jpeg,image/webp"
                              onChange={(e) =>
                                setBatchFiles(Array.from(e.target.files ?? []))
                              }
                              className="hidden"
                            />
                          </label>
                          <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs">
                            <span className="font-medium text-slate-600">Mode Halaman PDF:</span>
                            <select
                              value={pdfMode}
                              onChange={(e) =>
                                setPdfMode(e.target.value as "auto" | "per_file" | "per_page")
                              }
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 focus:border-indigo-500 focus:outline-none"
                            >
                              <option value="auto">
                                Otomatis (Bolak-Balik untuk Ujian Uraian)
                              </option>
                              <option value="per_file">
                                1 File PDF = 1 Siswa (Bolak-Balik / Multi-Hal)
                              </option>
                              <option value="per_page">
                                1 Halaman PDF = 1 Siswa (Scan Massal)
                              </option>
                            </select>
                          </div>
                          <button
                            type="submit"
                            disabled={loading || batchFiles.length === 0}
                            className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
                          >
                            {loading
                              ? "Sedang Mengoreksi & Mencocokkan Siswa..."
                              : `Koreksi Otomatis ${batchFiles.length > 0 ? `(${batchFiles.length} Berkas)` : ""}`}
                          </button>
                        </form>
                      </div>

                      {/* Card Referensi Lembar Soal untuk AI */}
                      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
                        <div className="mb-1 flex items-center justify-between">
                          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                            <BookOpen className="h-4 w-4 text-emerald-600" />
                            Lembar Soal Referensi (PDF / Gambar)
                          </h2>
                          {selectedExam.question_sheet_path && (
                            <a
                              href={api.questionSheetUrl(selectedExam.id)}
                              target="_blank"
                              rel="noreferrer"
                              className="text-xs font-semibold text-emerald-700 hover:underline"
                            >
                              Buka Soal
                            </a>
                          )}
                        </div>
                        <p className="mb-4 text-xs text-slate-500">
                          Unggah PDF atau foto naskah soal Anda agar AI memetakan materi tiap nomor
                          secara otomatis.
                        </p>
                        <form onSubmit={handleUploadQuestionSheet} className="space-y-3">
                          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 hover:border-emerald-400">
                            <span className="truncate">
                              {questionSheetFile
                                ? questionSheetFile.name
                                : selectedExam.question_sheet_path
                                  ? "Ganti berkas lembar soal tersimpan..."
                                  : "Pilih berkas soal (PDF / PNG / JPG)"}
                            </span>
                            <span className="ml-2 rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 shadow-xs">
                              Browse
                            </span>
                            <input
                              type="file"
                              accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
                              onChange={(e) =>
                                setQuestionSheetFile(e.target.files?.[0] ?? null)
                              }
                              className="hidden"
                            />
                          </label>
                          <textarea
                            rows={3}
                            value={questionSheetNotes}
                            onChange={(e) => setQuestionSheetNotes(e.target.value)}
                            placeholder="Teks soal dari PDF akan terisi otomatis, atau tambahkan catatan topik per nomor di sini..."
                            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={loading}
                            className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                          >
                            {loading ? "Menyimpan..." : "Simpan Referensi Soal"}
                          </button>
                        </form>
                      </div>
                    </div>

                    {/* Daftar Siswa Belum Mengumpulkan */}
                    {missingStudents.length > 0 && (
                      <div className="rounded-2xl border border-amber-200/80 bg-amber-50/50 p-4">
                        <div className="mb-2 text-xs font-bold text-amber-900">
                          Siswa Terdaftar yang Belum Mengumpulkan ({missingStudents.length}):
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {missingStudents.slice(0, 25).map((stu) => (
                            <span
                              key={stu.id}
                              className="rounded-lg border border-amber-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
                            >
                              {stu.full_name}
                              {stu.class_name ? ` (${stu.class_name})` : ""}
                            </span>
                          ))}
                          {missingStudents.length > 25 && (
                            <span className="px-2 py-1 text-xs text-amber-800">
                              +{missingStudents.length - 25} lainnya
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Tabel Hasil Koreksi */}
                    <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
                      <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900">
                        <FileCheck2 className="h-4 w-4 text-indigo-600" />
                        Rekap Nilai Lembar Jawaban ({submissions.length} lembar)
                      </h2>
                      {submissions.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-500">
                          Belum ada lembar jawaban yang diunggah pada ujian ini.
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-sm">
                            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                              <tr>
                                <th className="py-2.5 pr-4">Siswa & Pencocokan DB</th>
                                <th className="py-2.5 pr-4">Nilai Akhir (0–100)</th>
                                <th className="py-2.5 pr-4">B / S / K</th>
                                <th className="py-2.5 pr-4">Status</th>
                                <th className="py-2.5 text-right">Aksi</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {submissions.map((sub) => (
                                <tr key={sub.id} className="transition hover:bg-slate-50/80">
                                  <td className="py-3 pr-4">
                                    <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                                      <span>{sub.student_name}</span>
                                      {sub.student_id ? (
                                        <span className="inline-flex items-center gap-0.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                                          <UserCheck className="h-3 w-3" />
                                          DB
                                        </span>
                                      ) : (
                                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                          Belum Taut DB
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-xs text-slate-500">
                                      {sub.student_identifier ? `NIS: ${sub.student_identifier}` : "Tanpa NIS"}
                                      {sub.class_name ? ` • ${sub.class_name}` : ""}
                                    </div>
                                  </td>
                                  <td className="py-3 pr-4">
                                    {(() => {
                                      const pred = getScorePredicate(sub.percentage);
                                      return (
                                        <div>
                                          <div className="flex items-baseline gap-2">
                                            <span className="text-lg font-extrabold text-slate-900">
                                              {formatScore100(sub.percentage)}
                                            </span>
                                            <span className="text-xs font-medium text-slate-400">
                                              / 100
                                            </span>
                                            <span
                                              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${pred.badgeClass}`}
                                            >
                                              {pred.grade} • {pred.label}
                                            </span>
                                          </div>
                                          <div className="mt-1 h-1.5 w-28 overflow-hidden rounded-full bg-slate-100">
                                            <div
                                              className={`h-full rounded-full ${
                                                sub.percentage >= 75
                                                  ? "bg-emerald-500"
                                                  : sub.percentage >= 65
                                                    ? "bg-amber-500"
                                                    : "bg-red-500"
                                              }`}
                                              style={{ width: `${Math.min(100, sub.percentage)}%` }}
                                            />
                                          </div>
                                        </div>
                                      );
                                    })()}
                                  </td>
                                  <td className="py-3 pr-4 text-xs font-medium text-slate-600">
                                    <span className="text-emerald-700">{sub.correct_count}</span> /{" "}
                                    <span className="text-red-600">{sub.wrong_count}</span> /{" "}
                                    <span className="text-slate-500">{sub.blank_count}</span>
                                  </td>
                                  <td className="py-3 pr-4">
                                    <span
                                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                        sub.needs_review
                                          ? "bg-amber-100 text-amber-800"
                                          : sub.status === "reviewed"
                                            ? "bg-indigo-100 text-indigo-800"
                                            : "bg-emerald-100 text-emerald-800"
                                      }`}
                                    >
                                      {sub.needs_review
                                        ? "Perlu Cek"
                                        : sub.status === "reviewed"
                                          ? "Terverifikasi"
                                          : "Selesai"}
                                    </span>
                                  </td>
                                  <td className="py-3 text-right">
                                    <button
                                      type="button"
                                      onClick={() => void handleSelectSubmission(sub.id)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:text-indigo-700"
                                    >
                                      <Eye className="h-3.5 w-3.5" />
                                      Detail & Cek
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* TAB 2: DETAIL OVERLAY, PENCOCOKAN SISWA & ANALISIS AI */}
                {activeTab === "detail" && activeSubmission && (
                  <div className="space-y-6">
                    {/* Panel Analisis AI */}
                    <div className="rounded-2xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/70 via-white to-blue-50/50 p-5 shadow-sm">
                      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white">
                            <Sparkles className="h-4 w-4" />
                          </div>
                          <div>
                            <h3 className="text-sm font-bold text-slate-900">
                              Analisis AI Lembar Jawaban — {activeSubmission.student_name}
                            </h3>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span>
                                Provider:{" "}
                                <strong className="text-indigo-700">
                                  {aiData?.provider_used ?? "local_diagnostic"}
                                </strong>
                              </span>
                              <span>•</span>
                              <span>
                                Referensi Soal:{" "}
                                <strong>
                                  {aiData?.has_question_sheet_ref ? "Terlampir" : "Belum ada"}
                                </strong>
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => void handleRegradeWithAi()}
                            disabled={aiLoading}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 bg-white px-3.5 py-2 text-xs font-semibold text-indigo-700 shadow-xs transition hover:bg-indigo-50 disabled:opacity-50"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            {aiLoading ? "Memproses..." : "Koreksi Semua Butir via AI"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRunAiAnalysis()}
                            disabled={aiLoading}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            {aiLoading ? "Menganalisis..." : "Analisis Diagnostik AI"}
                          </button>
                        </div>
                      </div>

                      {aiData && (
                        <div className="space-y-3 text-xs">
                          <div className="rounded-xl border border-indigo-100 bg-white p-3.5">
                            <div className="mb-1 flex items-center justify-between">
                              <span className="font-semibold text-slate-700">
                                Ringkasan Evaluasi
                              </span>
                              <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                                {aiData.mastery_level}
                              </span>
                            </div>
                            <p className="leading-relaxed text-slate-700">{aiData.summary}</p>
                            {aiData.fallback_reason && (
                              <p className="mt-1.5 text-[11px] text-amber-700">
                                Catatan: {aiData.fallback_reason}
                              </p>
                            )}
                          </div>

                          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                            <div className="rounded-xl border border-emerald-100 bg-white p-3">
                              <div className="mb-1 font-bold text-emerald-700">Kekuatan</div>
                              <ul className="list-disc space-y-1 pl-4 text-slate-600">
                                {aiData.strengths.map((s, idx) => (
                                  <li key={idx}>{s}</li>
                                ))}
                              </ul>
                            </div>
                            <div className="rounded-xl border border-red-100 bg-white p-3">
                              <div className="mb-1 font-bold text-red-700">
                                Perlu Diperbaiki
                              </div>
                              <ul className="list-disc space-y-1 pl-4 text-slate-600">
                                {aiData.weaknesses.map((w, idx) => (
                                  <li key={idx}>{w}</li>
                                ))}
                              </ul>
                            </div>
                            <div className="rounded-xl border border-amber-100 bg-white p-3">
                              <div className="mb-1 font-bold text-amber-700">
                                Saran Verifikasi & Belajar
                              </div>
                              <ul className="list-disc space-y-1 pl-4 text-slate-600">
                                {aiData.review_recommendations.map((r, idx) => (
                                  <li key={idx}>{r}</li>
                                ))}
                              </ul>
                              <p className="mt-2 border-t border-slate-100 pt-2 text-slate-700">
                                {aiData.study_advice}
                              </p>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Split View: Overlay Visual, Pencocokan Siswa DB & Editor Manual */}
                    <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2.5">
                            <h3 className="text-base font-bold text-slate-900">
                              Verifikasi Identitas Siswa & Jawaban LJK
                            </h3>
                            <span className="inline-flex items-baseline gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1 text-sm font-extrabold text-indigo-800">
                              Nilai: {formatScore100(activeSubmission.percentage)}
                              <span className="text-[11px] font-semibold text-indigo-500">
                                / 100 ({getScorePredicate(activeSubmission.percentage).grade})
                              </span>
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500">
                            Rubrik Paket A: PG @2 poin • Isian @3 poin • Esai @5 poin (Sebagian =
                            50% poin soal) • Kemiripan Nama DB:{" "}
                            <strong>{Math.round(activeSubmission.name_match_score * 100)}%</strong>
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={selectedReviewStudentId}
                            onChange={(e) => setSelectedReviewStudentId(e.target.value)}
                            className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
                          >
                            <option value="">-- Pilih / Tautkan Siswa dari DB --</option>
                            {students.map((stu) => (
                              <option key={stu.id} value={stu.id}>
                                {stu.full_name}
                                {stu.class_name ? ` (${stu.class_name})` : ""}
                                {stu.student_identifier ? ` - ${stu.student_identifier}` : ""}
                              </option>
                            ))}
                          </select>

                          {hasPendingReviewEdits && (
                            <button
                              type="button"
                              onClick={() => void handleSaveReview()}
                              disabled={loading}
                              className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
                            >
                              Simpan Verifikasi
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                        <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                          {activeSubmission.overlay_file_path ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={api.overlayImageUrl(activeSubmission.id, overlayVersion)}
                              alt="Overlay hasil koreksi LJK"
                              className="h-auto w-full object-contain"
                            />
                          ) : (
                            <div className="p-8 text-center text-xs text-slate-500">
                              Tidak ada pratinjau gambar untuk input digital.
                            </div>
                          )}
                        </div>

                        <div className="max-h-[540px] overflow-y-auto pr-1">
                          <table className="w-full text-left text-xs">
                            <thead className="sticky top-0 border-b border-slate-200 bg-white text-slate-500">
                              <tr>
                                <th className="py-2">No</th>
                                <th className="py-2">Terbaca</th>
                                <th className="py-2">Kunci</th>
                                <th className="py-2">Poin</th>
                                <th className="py-2">Koreksi</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {activeSubmission.results.map((item) => {
                                const currentVal =
                                  overrides[item.question_number] ??
                                  (item.detected_answer ?? "");
                                const statInfo = analysis.find(
                                  (a) => a.question_number === item.question_number,
                                );
                                const qType = statInfo?.question_type ?? "multiple_choice";
                                return (
                                  <tr
                                    key={item.id}
                                    className={item.needs_review ? "bg-amber-50/80" : ""}
                                  >
                                    <td className="py-2 font-semibold">
                                      #{item.question_number}
                                      {qType !== "multiple_choice" && (
                                        <span className="ml-1 rounded bg-slate-100 px-1 py-0.5 text-[10px] text-slate-600">
                                          {qType === "short_answer" ? "Isian" : "Esai"}
                                        </span>
                                      )}
                                    </td>
                                    <td
                                      dir="auto"
                                      title={item.notes ?? undefined}
                                      className={`py-2 font-bold ${
                                        item.is_correct ? "text-emerald-700" : "text-red-600"
                                      }`}
                                    >
                                      <div>{item.detected_answer ?? "-"}</div>
                                      {item.notes && (
                                        <div className="max-w-36 truncate text-[10px] font-normal text-slate-500">
                                          {item.notes}
                                        </div>
                                      )}
                                    </td>
                                    <td
                                      dir="auto"
                                      title={item.expected_answer}
                                      className="max-w-28 truncate py-2 font-mono text-slate-700"
                                    >
                                      {item.expected_answer}
                                    </td>
                                    <td className="py-2 font-semibold text-slate-700">
                                      +{Number(item.score_awarded.toFixed(2))
                                        .toString()
                                        .replace(".", ",")}
                                    </td>
                                    <td className="py-2">
                                      {qType === "multiple_choice" ? (
                                        <select
                                          value={currentVal}
                                          onChange={(e) =>
                                            setOverrides((prev) => ({
                                              ...prev,
                                              [item.question_number]: e.target.value,
                                            }))
                                          }
                                          className="rounded-lg border border-slate-200 px-2 py-1 text-xs focus:border-indigo-500 focus:outline-none"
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
                                      ) : (
                                        <select
                                          value={currentVal}
                                          onChange={(e) =>
                                            setOverrides((prev) => ({
                                              ...prev,
                                              [item.question_number]: e.target.value,
                                            }))
                                          }
                                          className="rounded-lg border border-slate-200 px-2 py-1 text-xs focus:border-indigo-500 focus:outline-none"
                                        >
                                          <option value="">Belum Dinilai</option>
                                          <option value="BENAR">Benar (100%)</option>
                                          {qType === "essay" && (
                                            <option value="SEBAGIAN">Sebagian (50%)</option>
                                          )}
                                          <option value="SALAH">Salah (0%)</option>
                                        </select>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 3: ANALISIS BUTIR SOAL */}
                {activeTab === "analysis" && (
                  <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                          <BarChart3 className="h-4 w-4 text-indigo-600" />
                          Statistik Tingkat Akurasi & Kunci per Nomor Soal
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Klik <strong>Edit Kunci Jawaban</strong> bila ada kunci nomor soal yang
                          ingin diperbaiki.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowAnswerKeyModal(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        Edit Kunci Jawaban
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
                      {analysis.map((stat) => {
                        const isMc = stat.question_type === "multiple_choice";
                        const isShort = stat.question_type === "short_answer";
                        return (
                          <div
                            key={stat.question_number}
                            className="rounded-xl border border-slate-200/80 p-3.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs font-bold">
                              <div className="flex items-center gap-1.5">
                                <span className="text-slate-900">
                                  #{stat.question_number}
                                </span>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                    isMc
                                      ? "bg-indigo-50 text-indigo-700"
                                      : isShort
                                        ? "bg-emerald-100 text-emerald-800"
                                        : "bg-amber-100 text-amber-800"
                                  }`}
                                >
                                  {isMc
                                    ? "PG"
                                    : isShort
                                      ? `Isian${stat.section_number ? ` ${stat.section_number}` : ""}`
                                      : `Esai${stat.section_number ? ` ${stat.section_number}` : ""}`}
                                </span>
                              </div>
                              <span
                                dir="auto"
                                title={stat.answer_key}
                                className="max-w-36 truncate rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700"
                              >
                                {stat.answer_key}
                              </span>
                            </div>
                            {stat.prompt_snippet && (
                              <p
                                dir="auto"
                                className="mt-1.5 line-clamp-2 text-[11px] text-slate-500"
                              >
                                {stat.prompt_snippet}
                              </p>
                            )}
                            <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
                              <span>
                                Benar {stat.correct_count}/{stat.total_attempts}
                              </span>
                              <span className="font-semibold text-indigo-700">
                                {stat.accuracy_rate}%
                              </span>
                            </div>
                            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                              <div
                                className={`h-full rounded-full ${
                                  stat.accuracy_rate >= 70
                                    ? "bg-emerald-500"
                                    : stat.accuracy_rate >= 40
                                      ? "bg-amber-500"
                                      : "bg-red-500"
                                }`}
                                style={{ width: `${Math.min(100, stat.accuracy_rate)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center shadow-sm">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
                  <GraduationCap className="h-6 w-6" />
                </div>
                <h2 className="text-base font-bold text-slate-900">
                  Mulai dengan Impor Database Siswa & Buat Ujian
                </h2>
                <p className="mt-1 max-w-md text-xs text-slate-500">
                  Impor file Excel/CSV daftar siswa Anda terlebih dahulu, buat paket ujian, lalu
                  unggah banyak lembar jawaban sekaligus untuk dikoreksi otomatis.
                </p>
                <div className="mt-5 flex gap-3">
                  <button
                    type="button"
                    onClick={() => setShowStudentModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-600 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                  >
                    <Users className="h-4 w-4" />
                    Impor Database Siswa
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    <Plus className="h-4 w-4" />
                    Buat Paket Ujian
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </main>

      {/* Modal Database Siswa & Mata Pelajaran */}
      <StudentDatabaseModal
        open={showStudentModal}
        students={students}
        classes={classes}
        onClose={() => setShowStudentModal(false)}
        onRefresh={loadMasterData}
      />
      <SubjectDatabaseModal
        open={showSubjectModal}
        subjects={subjects}
        onClose={() => setShowSubjectModal(false)}
        onRefresh={loadMasterData}
      />
      <AnswerKeyEditorModal
        open={showAnswerKeyModal}
        examId={selectedExamId}
        onClose={() => setShowAnswerKeyModal(false)}
        onSaved={async () => {
          await loadMasterData();
          if (selectedExamId !== null) {
            await loadExamDetails(selectedExamId);
          }
          setNotice("Kunci jawaban berhasil diperbarui dan seluruh skor telah dihitung ulang.");
        }}
      />
      <AiSettingsModal
        open={showAiSettingsModal}
        status={aiStatus}
        onClose={() => setShowAiSettingsModal(false)}
        onUpdated={(newStatus) => {
          setAiStatus(newStatus);
          setError(null);
          setNotice(
            newStatus.has_gemini_key
              ? `Gemini AI (${newStatus.model}) sudah aktif! Silakan gunakan koreksi AI.`
              : "API Key Gemini dihapus; sistem kembali ke mode diagnostik lokal.",
          );
        }}
      />
      {showTeacherModal && (
        <TeacherAccountsModal onClose={() => setShowTeacherModal(false)} />
      )}

      {/* Modal Buat Paket Ujian */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">Buat Paket Ujian Baru</h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateExam} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Judul Ujian
                </label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Contoh: UAS Fisika Semester Ganjil"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="block text-xs font-semibold text-slate-700">
                      Mata Pelajaran
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowInlineNewSubject((prev) => !prev)}
                      className="text-[11px] font-semibold text-indigo-600 hover:underline"
                    >
                      {showInlineNewSubject ? "Batal" : "+ Mapel Baru"}
                    </button>
                  </div>
                  {showInlineNewSubject ? (
                    <div className="flex gap-1.5">
                      <input
                        value={inlineNewSubjectName}
                        onChange={(e) => setInlineNewSubjectName(e.target.value)}
                        placeholder="Ketik mapel baru..."
                        className="w-full rounded-xl border border-indigo-300 px-2.5 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void handleQuickAddSubject()}
                        className="rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        Simpan
                      </button>
                    </div>
                  ) : (
                    <select
                      value={subject}
                      onChange={(e) => applySmartPesantrenPreset(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="">-- Pilih Mata Pelajaran --</option>
                      {(subjects.length > 0
                        ? subjects.map((s) => s.name)
                        : SCHOOL_SUBJECT_PRESETS
                      ).map((subName) => (
                        <option key={subName} value={subName}>
                          {subName}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Target Kelas (opsional)
                  </label>
                  <input
                    list="student-classes-list"
                    value={targetClass}
                    onChange={(e) => setTargetClass(e.target.value)}
                    placeholder="Contoh: X IPA 1"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                  <datalist id="student-classes-list">
                    {classes.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Opsi Pilihan
                  </label>
                  <select
                    value={choicesCount}
                    onChange={(e) => setChoicesCount(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  >
                    <option value={4}>4 (A-D)</option>
                    <option value={5}>5 (A-E)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Skor Benar / Soal
                  </label>
                  <input
                    type="number"
                    min={1}
                    step="0.5"
                    value={correctScore}
                    onChange={(e) => setCorrectScore(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Mode Penilaian Bahasa Arab
                  </label>
                  <select
                    value={arabicMode}
                    onChange={(e) => setArabicMode(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="standard">Umum (Indonesia / Eksakta)</option>
                    <option value="strict_harakat">
                      Ketat Harakat (Nahwu / Shorof / Tajwid)
                    </option>
                    <option value="flexible_arabic">
                      Toleran Gundul (Fiqih / Tarikh / Hadits)
                    </option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Metode Koreksi Kertas
                  </label>
                  <select
                    value={gradingMode}
                    onChange={(e) => setGradingMode(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="omr_hybrid">OMR Cepat (LJK Bulatan) + Analisis AI</option>
                    <option value="ai_vision">
                      AI Langsung (Pondok: PG + Istilah + Esai)
                    </option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Kunci Jawaban (mendukung <code>1. A  11. B</code> multi-kolom,{" "}
                  <code>1. B. Teks</code>, atau <code>A B C D E</code>)
                </label>
                <textarea
                  rows={3}
                  required
                  value={answerKeyText}
                  onChange={(e) => setAnswerKeyText(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                />
                {parsedCreateKey.answers.length > 0 && (
                  <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                    <div className="mb-1.5 flex items-center justify-between text-[11px]">
                      <span className="font-bold text-slate-700">
                        Pratinjau Kunci Terbaca: {parsedCreateKey.answers.length} Soal
                      </span>
                      {parsedCreateKey.missingNumbers.length > 0 && (
                        <span className="font-semibold text-amber-700">
                          Nomor terlewat: #{parsedCreateKey.missingNumbers.join(", #")}
                        </span>
                      )}
                    </div>
                    <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                      {parsedCreateKey.answers.map((ans, idx) => (
                        <span
                          key={idx}
                          className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-700"
                        >
                          {idx + 1}:{ans}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {loading ? "Menyimpan..." : "Simpan Ujian"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
