"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  BarChart3,
  BookMarked,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Filter,
  GraduationCap,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Plus,
  ScanLine,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { AccountSecurityModal } from "@/components/AccountSecurityModal";
import { AiSettingsModal } from "@/components/AiSettingsModal";
import { AnswerKeyEditorModal } from "@/components/AnswerKeyEditorModal";
import { StudentDatabaseModal } from "@/components/StudentDatabaseModal";
import { SubjectDatabaseModal } from "@/components/SubjectDatabaseModal";
import { parseSmartAnswerKey } from "@/lib/answerKeyParser";
import {
  api,
  countPdfPages,
  type AIStatusResponse,
  type ExamSummary,
  type ItemAnalysisStat,
  type StudentItem,
  type SubjectItem,
  type SubmissionDetail,
  type SubmissionSummary,
  type TeacherItem,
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

type StudioSection = "dashboard" | "grading";
type WorkspaceTab = "overview" | "detail" | "analysis";
type QuestionFilter = "all" | "attention" | "written";
type InspectorDockTab = "questions" | "ai";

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
  const [overlayLoadFailed, setOverlayLoadFailed] = useState(false);
  const [aiStatus, setAiStatus] = useState<AIStatusResponse | null>(null);
  const [teacher, setTeacher] = useState<TeacherItem | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  // Navigasi Studio
  const [studioSection, setStudioSection] = useState<StudioSection>("grading");
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("overview");
  const [inspectorTab, setInspectorTab] = useState<InspectorDockTab>("questions");
  const [questionFilter, setQuestionFilter] = useState<QuestionFilter>("all");
  const [canvasZoom, setCanvasZoom] = useState<number>(100);
  const [searchExam, setSearchExam] = useState("");
  const [searchSubmission, setSearchSubmission] = useState("");
  const [submissionFilter, setSubmissionFilter] = useState<"all" | "review">("all");
  const [showMissingPanel, setShowMissingPanel] = useState(false);

  // Modal kontrol
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showStudentModal, setShowStudentModal] = useState(false);
  const [showSubjectModal, setShowSubjectModal] = useState(false);
  const [showAnswerKeyModal, setShowAnswerKeyModal] = useState(false);
  const [showAiSettingsModal, setShowAiSettingsModal] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showInlineNewSubject, setShowInlineNewSubject] = useState(false);
  const [inlineNewSubjectName, setInlineNewSubjectName] = useState("");

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [deletingSubmissionId, setDeletingSubmissionId] = useState<number | null>(null);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);

  // Form buat ujian
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [targetClass, setTargetClass] = useState("");
  const [gradingMode, setGradingMode] = useState("omr_hybrid");
  const [arabicMode, setArabicMode] = useState("standard");
  const [choicesCount, setChoicesCount] = useState(5);
  const [correctScore, setCorrectScore] = useState(1);
  const [answerKeyText, setAnswerKeyText] = useState("A B C D E A B C D E");

  // Form Batch Upload LJK
  const [batchFiles, setBatchFiles] = useState<File[]>([]);
  const [pdfMode, setPdfMode] = useState<
    "auto" | "single_student" | "per_2_pages" | "per_file" | "per_page"
  >("auto");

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

  const duplicateStudentCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const s of submissions) {
      if (s.student_id !== null) {
        counts.set(s.student_id, (counts.get(s.student_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [submissions]);

  const filteredSubmissions = useMemo(() => {
    const q = searchSubmission.trim().toLowerCase();
    return submissions.filter((s) => {
      if (submissionFilter === "review" && !s.needs_review) return false;
      if (!q) return true;
      return (
        s.student_name.toLowerCase().includes(q) ||
        (s.student_identifier ?? "").toLowerCase().includes(q) ||
        (s.class_name ?? "").toLowerCase().includes(q)
      );
    });
  }, [submissions, searchSubmission, submissionFilter]);

  // Paket ujian sudah mengikat satu kelas: pilihan siswa hanya dari kelas itu agar tidak
  // tertukar dengan siswa kelas lain yang namanya mirip.
  const examClassStudents = useMemo(() => {
    const targetClass = (selectedExam?.target_class ?? "").trim().toLowerCase();
    if (!targetClass) return students;
    const scoped = students.filter(
      (s) => (s.class_name ?? "").trim().toLowerCase() === targetClass,
    );
    return scoped.length > 0 ? scoped : students;
  }, [students, selectedExam?.target_class]);

  const kpiStats = useMemo(() => {
    const totalSubs = submissions.length;
    const avgPct =
      totalSubs > 0
        ? (submissions.reduce((acc, s) => acc + s.percentage, 0) / totalSubs).toFixed(1)
        : "0.0";
    const needReviewCount = submissions.filter((s) => s.needs_review).length;
    const gradeCounts = { A: 0, B: 0, C: 0, D: 0 };
    for (const s of submissions) {
      const g = getScorePredicate(s.percentage).grade as "A" | "B" | "C" | "D";
      gradeCounts[g] += 1;
    }
    return { totalSubs, avgPct, needReviewCount, gradeCounts };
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
      } else if (examList.length === 0) {
        setStudioSection("dashboard");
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
      const autoWeight = correctScore === 1 ? Number((100 / nQuestions).toFixed(4)) : 1;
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
      setStudioSection("grading");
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

    let totalProcessed = 0;
    let totalMatched = 0;
    let totalReview = 0;
    let lastSingleSubmissionId: number | null = null;

    const examId = selectedExamId;
    // Satu permintaan maksimal 3 halaman PDF. PDF satu kelas (20-40 halaman) yang
    // dikirim sekaligus memakan waktu > batas Vercel, lalu koneksi putus
    // ("Failed to fetch") tanpa pesan yang jelas.
    const PDF_CHUNK_PAGES = 3;

    const uploadOneFile = async (file: File, label: string) => {
      const isPdf = file.name.toLowerCase().endsWith(".pdf");
      const pageCount = isPdf ? await countPdfPages(file) : 0;

      if (isPdf && pageCount > PDF_CHUNK_PAGES) {
        const chunkTotal = Math.ceil(pageCount / PDF_CHUNK_PAGES);
        for (let start = 1; start <= pageCount; start += PDF_CHUNK_PAGES) {
          const limit = Math.min(PDF_CHUNK_PAGES, pageCount - start + 1);
          setUploadProgress(
            `Mengoreksi ${file.name.slice(0, 24)} halaman ${start}-${start + limit - 1} ` +
              `dari ${pageCount} (bagian ${Math.ceil(start / PDF_CHUNK_PAGES)}/${chunkTotal})...`,
          );
          // "per_page" agar halaman tidak digabung jadi satu siswa saat dipecah.
          const res = await api.uploadBatchOmr(examId, [file], "per_page", { start, limit });
          totalProcessed += res.processed_count;
          totalMatched += res.auto_matched_count;
          totalReview += res.needs_review_count;
          if (res.submissions.length > 0) {
            lastSingleSubmissionId = res.submissions[0].id;
          }
          await loadExamDetails(examId);
        }
        return;
      }

      setUploadProgress(`Mengoreksi berkas ${label}: ${file.name.slice(0, 28)}...`);
      const res = await api.uploadBatchOmr(examId, [file], pdfMode);
      totalProcessed += res.processed_count;
      totalMatched += res.auto_matched_count;
      totalReview += res.needs_review_count;
      if (res.submissions.length > 0) {
        lastSingleSubmissionId = res.submissions[0].id;
      }
      await loadExamDetails(examId);
    };

    const hasWrittenExam =
      selectedExam !== null &&
      (selectedExam.short_answer_count > 0 ||
        selectedExam.essay_count > 0 ||
        selectedExam.grading_mode === "ai_vision");
    const allImages = batchFiles.every((f) => !f.name.toLowerCase().endsWith(".pdf"));
    const sendTogetherAsGroup =
      pdfMode === "single_student" ||
      pdfMode === "per_2_pages" ||
      (pdfMode === "auto" && hasWrittenExam && allImages && batchFiles.length >= 2 && batchFiles.length <= 4);

    try {
      if (sendTogetherAsGroup) {
        setUploadProgress(
          `Mengompresi, menggabungkan & mengoreksi ${batchFiles.length} halaman/foto...`,
        );
        const res = await api.uploadBatchOmr(selectedExamId, batchFiles, pdfMode);
        totalProcessed += res.processed_count;
        totalMatched += res.auto_matched_count;
        totalReview += res.needs_review_count;
        if (res.submissions.length > 0) {
          lastSingleSubmissionId = res.submissions[0].id;
        }
        await loadExamDetails(selectedExamId);
      } else {
        for (let idx = 0; idx < batchFiles.length; idx += 1) {
          await uploadOneFile(batchFiles[idx], `${idx + 1}/${batchFiles.length}`);
        }
      }

      setBatchFiles([]);
      if (totalProcessed === 1 && lastSingleSubmissionId !== null) {
        const detail = await api.getSubmission(lastSingleSubmissionId);
        setActiveSubmission(detail);
        setSelectedReviewStudentId(detail.student_id ? String(detail.student_id) : "");
        setOverlayVersion(Date.now());
        setOverlayLoadFailed(false);
        setOverrides({});
        setActiveTab("detail");
      }
      setNotice(
        `${totalProcessed} lembar selesai dikoreksi (${totalMatched} otomatis cocok dengan Database Siswa, ${totalReview} perlu dicek).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memproses batch LJK.");
    } finally {
      setUploadProgress(null);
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
      setOverlayLoadFailed(false);
      setOverrides({});
      setStudioSection("grading");
      setActiveTab("detail");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat detail jawaban.");
    }
  }

  async function handleDeleteSubmission(sub: SubmissionSummary) {
    if (!selectedExamId) return;
    const confirmed = window.confirm(
      `Hapus lembar jawaban "${sub.student_name}" (Nilai ${formatScore100(sub.percentage)})? Data koreksi untuk lembar ini akan dihapus permanen.`,
    );
    if (!confirmed) return;

    setError(null);
    setNotice(null);
    setDeletingSubmissionId(sub.id);
    try {
      await api.deleteSubmission(sub.id);
      if (activeSubmission?.id === sub.id) {
        setActiveSubmission(null);
        setActiveTab("overview");
      }
      await loadExamDetails(selectedExamId);
      setNotice(`Lembar jawaban "${sub.student_name}" berhasil dihapus.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghapus lembar jawaban.");
    } finally {
      setDeletingSubmissionId(null);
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
      setInspectorTab("ai");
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
      setOverlayLoadFailed(false);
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
  const hasPendingReviewEdits = Object.keys(overrides).length > 0 || studentChangedInReview;

  const activeSubIndex = useMemo(() => {
    if (!activeSubmission) return -1;
    return submissions.findIndex((s) => s.id === activeSubmission.id);
  }, [submissions, activeSubmission]);

  const filteredQuestionResults = useMemo(() => {
    if (!activeSubmission) return [];
    return activeSubmission.results.filter((item) => {
      const statInfo = analysis.find((a) => a.question_number === item.question_number);
      const qType = statInfo?.question_type ?? "multiple_choice";
      if (questionFilter === "attention") {
        return !item.is_correct || item.needs_review;
      }
      if (questionFilter === "written") {
        return qType !== "multiple_choice";
      }
      return true;
    });
  }, [activeSubmission, analysis, questionFilter]);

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
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-950 text-slate-300">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-indigo-400 border-t-transparent" />
        <p className="text-sm font-medium">Memuat Studio Koreksi Otomatos…</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-100/90 text-slate-900">
      {/* DARK SLATE ICON RAIL (GRADESCOPE STUDIO SIDEBAR) */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-20 flex-col items-center justify-between border-r border-slate-800/90 bg-slate-950 py-4 text-slate-400 shadow-xl lg:flex">
        <div className="flex w-full flex-col items-center gap-5">
          {/* Brand Logo */}
          <button
            type="button"
            onClick={() => setStudioSection("dashboard")}
            title="Koreksi Otomatos — Ringkasan"
            className="group flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 via-indigo-600 to-emerald-500 text-white shadow-lg shadow-indigo-950/60 ring-1 ring-white/20 transition hover:scale-105"
          >
            <GraduationCap className="h-5 w-5" />
          </button>

          <div className="h-px w-10 bg-slate-800" />

          {/* Navigasi Utama */}
          <nav className="flex w-full flex-col items-center gap-2 px-2">
            <button
              type="button"
              onClick={() => setStudioSection("dashboard")}
              className={`group relative flex w-full flex-col items-center gap-1 rounded-xl py-2.5 text-[10px] font-semibold transition ${
                studioSection === "dashboard"
                  ? "bg-indigo-600/20 text-white ring-1 ring-indigo-500/40"
                  : "text-slate-400 hover:bg-slate-900 hover:text-slate-100"
              }`}
            >
              {studioSection === "dashboard" && (
                <span className="absolute left-0 top-2.5 h-6 w-1 rounded-r-full bg-emerald-400" />
              )}
              <LayoutDashboard className="h-4 w-4" />
              <span>Beranda</span>
            </button>

            <button
              type="button"
              onClick={() => setStudioSection("grading")}
              className={`group relative flex w-full flex-col items-center gap-1 rounded-xl py-2.5 text-[10px] font-semibold transition ${
                studioSection === "grading"
                  ? "bg-indigo-600/20 text-white ring-1 ring-indigo-500/40"
                  : "text-slate-400 hover:bg-slate-900 hover:text-slate-100"
              }`}
            >
              {studioSection === "grading" && (
                <span className="absolute left-0 top-2.5 h-6 w-1 rounded-r-full bg-emerald-400" />
              )}
              <ScanLine className="h-4 w-4" />
              <span>Studio</span>
            </button>

            <button
              type="button"
              onClick={() => setShowStudentModal(true)}
              className="relative flex w-full flex-col items-center gap-1 rounded-xl py-2.5 text-[10px] font-semibold text-slate-400 transition hover:bg-slate-900 hover:text-slate-100"
            >
              <Users className="h-4 w-4 text-emerald-400" />
              <span>Siswa</span>
              <span className="rounded-full bg-slate-800 px-1.5 text-[9px] font-bold text-slate-300">
                {students.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowSubjectModal(true)}
              className="relative flex w-full flex-col items-center gap-1 rounded-xl py-2.5 text-[10px] font-semibold text-slate-400 transition hover:bg-slate-900 hover:text-slate-100"
            >
              <BookMarked className="h-4 w-4 text-indigo-400" />
              <span>Mapel</span>
              <span className="rounded-full bg-slate-800 px-1.5 text-[9px] font-bold text-slate-300">
                {subjects.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              title="Buat Paket Ujian Baru"
              className="mt-1 flex w-full flex-col items-center gap-1 rounded-xl bg-indigo-600 py-2.5 text-[10px] font-bold text-white shadow-md shadow-indigo-950/60 transition hover:bg-indigo-500"
            >
              <Plus className="h-4 w-4" />
              <span>Ujian Baru</span>
            </button>
          </nav>
        </div>

        {/* Kontrol Bawah Rail: AI, Akun Guru, Profil & Logout */}
        <div className="flex w-full flex-col items-center gap-2.5 px-2">
          <button
            type="button"
            onClick={() => setShowAiSettingsModal(true)}
            title={
              aiStatus?.has_gemini_key
                ? `AI Gemini Aktif (${aiStatus.model})`
                : "Konfigurasi API Key Gemini AI"
            }
            className="relative flex w-full flex-col items-center gap-1 rounded-xl py-2 text-[10px] font-semibold text-slate-300 transition hover:bg-slate-900"
          >
            <span
              className={`absolute right-3 top-2 h-2 w-2 rounded-full ${
                aiStatus?.has_gemini_key ? "bg-emerald-400 shadow-xs shadow-emerald-400" : "bg-amber-400"
              }`}
            />
            <Sparkles
              className={`h-4 w-4 ${
                aiStatus?.has_gemini_key ? "text-emerald-400" : "text-amber-400"
              }`}
            />
            <span>AI Key</span>
          </button>

          {teacher && (
            <>
              <div className="h-px w-10 bg-slate-800" />

              <button
                type="button"
                onClick={() => setShowAccountModal(true)}
                title={`Pengaturan Keamanan & Password (${teacher.full_name} • @${teacher.username})`}
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-slate-800 to-slate-900 text-xs font-bold text-emerald-300 ring-1 ring-slate-700 transition hover:ring-indigo-400"
              >
                {teacherInitials}
              </button>

              <button
                type="button"
                onClick={() => void handleLogout()}
                title="Keluar dari sesi login"
                className="flex w-full flex-col items-center gap-0.5 rounded-xl py-2 text-[10px] font-semibold text-red-400/90 transition hover:bg-red-950/60 hover:text-red-300"
              >
                <LogOut className="h-4 w-4" />
                <span>Keluar</span>
              </button>
            </>
          )}
        </div>
      </aside>

      {/* MAIN STUDIO WORKSPACE */}
      <div className="flex min-h-screen flex-1 flex-col lg:pl-20">
        {/* TOP STUDIO COMMAND BAR */}
        <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            {/* Kiri: Brand Mobile + Pemilih Cepat Ujian Aktif */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 lg:hidden">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-950 text-emerald-400">
                  <GraduationCap className="h-4 w-4" />
                </div>
                <span className="text-sm font-bold text-slate-900">Koreksi Otomatos</span>
              </div>

              {/* Penanda build: bukti cepat apakah browser memuat bundle terbaru */}
              <span
                title="Versi build aplikasi yang sedang dimuat browser ini"
                className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500"
              >
                build {(process.env.NEXT_PUBLIC_BUILD_SHA ?? "dev").slice(0, 7)}
              </span>

              {/* Segmented Switcher Beranda vs Studio */}
              <div className="inline-flex rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setStudioSection("dashboard")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    studioSection === "dashboard"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <LayoutDashboard className="h-3.5 w-3.5 text-indigo-600" />
                  Beranda
                </button>
                <button
                  type="button"
                  onClick={() => setStudioSection("grading")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    studioSection === "grading"
                      ? "bg-slate-950 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <ScanLine className="h-3.5 w-3.5 text-emerald-400" />
                  Studio Koreksi
                </button>
              </div>

              {/* Pemilih Cepat Paket Ujian */}
              {exams.length > 0 && (
                <div className="flex items-center gap-2">
                  <span className="hidden text-xs font-medium text-slate-400 sm:inline">/</span>
                  <div className="relative flex items-center">
                    <Layers className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-indigo-600" />
                    <select
                      value={selectedExamId ?? ""}
                      onChange={(e) => {
                        setSelectedExamId(Number(e.target.value));
                        setStudioSection("grading");
                      }}
                      className="rounded-xl border border-slate-200 bg-slate-50/90 py-1.5 pl-8 pr-8 text-xs font-bold text-slate-800 transition hover:border-indigo-300 focus:border-indigo-500 focus:bg-white focus:outline-none"
                    >
                      {exams.map((ex) => (
                        <option key={ex.id} value={ex.id}>
                          {ex.title}
                          {ex.target_class ? ` — Kls ${ex.target_class}` : ""} ({ex.total_questions}{" "}
                          Soal)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>

            {/* Kanan: Status AI + Aksi Cepat Ujian */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAiSettingsModal(true)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  aiStatus?.has_gemini_key
                    ? "border-emerald-200 bg-emerald-50/90 text-emerald-800 hover:bg-emerald-100"
                    : "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    aiStatus?.has_gemini_key ? "bg-emerald-500" : "bg-amber-500"
                  }`}
                />
                <span>{aiStatus?.has_gemini_key ? "Gemini 4 Aktif" : "Setup API Key AI"}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowStudentModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-400 hover:text-emerald-700 lg:hidden"
              >
                <Users className="h-3.5 w-3.5 text-emerald-600" />
                Siswa ({students.length})
              </button>

              {selectedExam && studioSection === "grading" && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowAnswerKeyModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/80 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Kunci & Rubrik</span>
                  </button>

                  <a
                    href={api.ljkTemplateUrl(selectedExam.id)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5 text-slate-500" />
                    <span className="hidden md:inline">Template LJK</span>
                  </a>

                  <a
                    href={api.exportXlsxUrl(selectedExam.id)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    <span>Export Excel</span>
                  </a>

                  <a
                    href={api.exportCsvUrl(selectedExam.id)}
                    className="hidden items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 xl:inline-flex"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    CSV
                  </a>
                </>
              )}

              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-950 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 lg:hidden"
              >
                <Plus className="h-3.5 w-3.5" />
                Ujian Baru
              </button>

              {/* Profil Guru Aktif (klik untuk Ganti Password / Kode Pemulihan) & Logout */}
              {teacher && (
                <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/90 py-1 pl-2 pr-1.5">
                  <button
                    type="button"
                    onClick={() => setShowAccountModal(true)}
                    title="Ganti Password & Kode Pemulihan Akun"
                    className="inline-flex items-center gap-1.5 rounded-lg pr-1 text-left transition hover:text-indigo-700"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-slate-950 text-[10px] font-bold text-emerald-400">
                      {teacherInitials}
                    </span>
                    <span className="hidden max-w-28 truncate text-xs font-semibold text-slate-800 sm:inline">
                      {teacher.full_name}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    title="Keluar (Logout)"
                    className="inline-flex items-center gap-1 rounded-lg bg-red-50 px-2 py-1 text-xs font-semibold text-red-700 ring-1 ring-red-200/80 transition hover:bg-red-100"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Keluar</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* AREA KONTEN UTAMA */}
        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-5 sm:px-6">
          {/* Notifikasi Error & Sukses */}
          {error && (
            <div className="mb-4 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 shadow-xs">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => setError(null)}
                className="rounded-lg p-1 hover:bg-red-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          {notice && (
            <div className="mb-4 flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900 shadow-xs">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>{notice}</span>
              </div>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="rounded-lg p-1 hover:bg-emerald-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* ===================================================================== */}
          {/* MODE 1: BERANDA RINGKASAN & KATALOG PAKET UJIAN                       */}
          {/* ===================================================================== */}
          {studioSection === "dashboard" && (
            <div className="space-y-6">
              {/* Hero Banner Dark Slate */}
              <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-slate-950 via-indigo-950 to-slate-900 p-6 text-white shadow-lg sm:p-7">
                <div
                  aria-hidden
                  className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-indigo-500/20 blur-3xl"
                />
                <div
                  aria-hidden
                  className="pointer-events-none absolute -bottom-24 right-32 h-56 w-56 rounded-full bg-emerald-400/15 blur-3xl"
                />
                <div className="relative flex flex-col justify-between gap-5 md:flex-row md:items-center">
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold text-emerald-300 ring-1 ring-white/15">
                      <Sparkles className="h-3 w-3" />
                      Studio Evaluasi OMR & AI Vision • Skala Nilai 0–100
                    </div>
                    <h1 className="text-xl font-bold tracking-tight sm:text-2xl">
                      Selamat bertugas, {teacher?.full_name ?? "Pengajar"}!
                    </h1>
                    <p className="max-w-2xl text-xs leading-relaxed text-slate-300 sm:text-sm">
                      Kelola paket ujian umum maupun kitab pesantren, pindai LJK atau foto lembar
                      uraian sekaligus, dan periksa hasil koreksi AI di ruang kerja layar lebar.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2.5">
                    {selectedExam && (
                      <button
                        type="button"
                        onClick={() => setStudioSection("grading")}
                        className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 shadow-sm transition hover:bg-emerald-400"
                      >
                        <ScanLine className="h-4 w-4" />
                        Buka Studio Koreksi
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowCreateModal(true)}
                      className="inline-flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2.5 text-xs font-semibold text-white ring-1 ring-white/25 backdrop-blur-xs transition hover:bg-white/20"
                    >
                      <Plus className="h-4 w-4" />
                      Buat Paket Ujian Baru
                    </button>
                  </div>
                </div>
              </div>

              {/* 4 Kartu KPI Utama */}
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                    <span>Paket Ujian</span>
                    <span className="rounded-lg bg-indigo-50 p-2 text-indigo-600">
                      <Layers className="h-4 w-4" />
                    </span>
                  </div>
                  <div className="mt-2 text-2xl font-extrabold text-slate-900">{exams.length}</div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    Siap dikoreksi dengan skala 0–100
                  </div>
                </div>

                <div
                  onClick={() => setShowStudentModal(true)}
                  className="cursor-pointer rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs transition hover:border-emerald-300"
                >
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                    <span>Database Siswa</span>
                    <span className="rounded-lg bg-emerald-50 p-2 text-emerald-600">
                      <Users className="h-4 w-4" />
                    </span>
                  </div>
                  <div className="mt-2 text-2xl font-extrabold text-slate-900">
                    {students.length}
                  </div>
                  <div className="mt-1 text-[11px] text-emerald-700">
                    {classes.length} rombel terdaftar • Klik kelola →
                  </div>
                </div>

                <div
                  onClick={() => setShowSubjectModal(true)}
                  className="cursor-pointer rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs transition hover:border-indigo-300"
                >
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                    <span>Mapel & Kitab</span>
                    <span className="rounded-lg bg-blue-50 p-2 text-blue-600">
                      <BookMarked className="h-4 w-4" />
                    </span>
                  </div>
                  <div className="mt-2 text-2xl font-extrabold text-slate-900">
                    {subjects.length}
                  </div>
                  <div className="mt-1 text-[11px] text-indigo-700">
                    Umum & Bahasa Arab • Klik kelola →
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                    <span>Rata-Rata Ujian Aktif</span>
                    <span className="rounded-lg bg-amber-50 p-2 text-amber-600">
                      <BarChart3 className="h-4 w-4" />
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1">
                    <span className="text-2xl font-extrabold text-indigo-700">
                      {kpiStats.avgPct.replace(".", ",")}
                    </span>
                    <span className="text-xs font-semibold text-slate-400">/ 100</span>
                  </div>
                  <div className="mt-1 truncate text-[11px] text-slate-500">
                    {selectedExam
                      ? `${selectedExam.title} (${kpiStats.totalSubs} lembar)`
                      : "Pilih ujian untuk lihat statistik"}
                  </div>
                </div>
              </div>

              {/* Katalog Paket Ujian & Distribusi Predikat */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-8">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        Daftar Paket Ujian ({filteredExams.length})
                      </h2>
                      <p className="text-xs text-slate-500">
                        Klik salah satu ujian untuk langsung membuka Studio Koreksi Cepat
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-2 h-3.5 w-3.5 text-slate-400" />
                        <input
                          value={searchExam}
                          onChange={(e) => setSearchExam(e.target.value)}
                          placeholder="Cari judul / mapel / kelas..."
                          className="w-52 rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowCreateModal(true)}
                        className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Baru
                      </button>
                    </div>
                  </div>

                  {filteredExams.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 py-12 text-center text-xs text-slate-500">
                      Belum ada paket ujian yang cocok. Klik tombol <strong>+ Baru</strong> untuk
                      membuat paket ujian pertama Anda.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {filteredExams.map((exam) => {
                        const isSelected = exam.id === selectedExamId;
                        return (
                          <div
                            key={exam.id}
                            className={`group relative flex flex-col justify-between rounded-xl border p-4 transition ${
                              isSelected
                                ? "border-indigo-500 bg-indigo-50/40 ring-1 ring-indigo-500/20"
                                : "border-slate-200/80 bg-white hover:border-indigo-300 hover:shadow-xs"
                            }`}
                          >
                            <div>
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {exam.subject && (
                                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                                      {exam.subject}
                                    </span>
                                  )}
                                  {exam.target_class && (
                                    <span className="rounded-md bg-indigo-100/80 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                                      Kls {exam.target_class}
                                    </span>
                                  )}
                                  {exam.arabic_mode !== "standard" && (
                                    <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                                      Arab
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  title="Hapus paket ujian"
                                  onClick={() => void handleDeleteExam(exam)}
                                  className="rounded-lg p-1 text-slate-300 transition hover:bg-red-50 hover:text-red-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>

                              <h3 className="mt-2 text-sm font-bold text-slate-900">
                                {exam.title}
                              </h3>
                              <p className="mt-0.5 text-[11px] text-slate-500">
                                {exam.total_questions} Soal ({exam.mc_count} PG
                                {exam.short_answer_count > 0
                                  ? ` • ${exam.short_answer_count} Isian`
                                  : ""}
                                {exam.essay_count > 0 ? ` • ${exam.essay_count} Esai` : ""}) •{" "}
                                {exam.grading_mode === "ai_vision" ? "AI Vision" : "OMR + AI"}
                              </p>
                            </div>

                            <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                              <span className="text-[11px] font-medium text-slate-500">
                                {exam.question_sheet_path
                                  ? "Soal Referensi Siap"
                                  : "Tanpa Lampiran Soal"}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedExamId(exam.id);
                                  setStudioSection("grading");
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-indigo-600"
                              >
                                Buka Studio →
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Panel Kanan: Sebaran Predikat Ujian Aktif */}
                <div className="space-y-4 lg:col-span-4">
                  <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
                    <h3 className="text-sm font-bold text-slate-900">
                      Sebaran Predikat Nilai (0–100)
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {selectedExam ? selectedExam.title : "Belum ada ujian dipilih"}
                    </p>

                    <div className="mt-4 space-y-3">
                      {[
                        {
                          key: "A" as const,
                          label: "A • Sangat Baik (85–100)",
                          color: "bg-emerald-500",
                        },
                        {
                          key: "B" as const,
                          label: "B • Baik (75–84,9)",
                          color: "bg-indigo-500",
                        },
                        {
                          key: "C" as const,
                          label: "C • Cukup (65–74,9)",
                          color: "bg-amber-500",
                        },
                        {
                          key: "D" as const,
                          label: "D • Perlu Bimbingan (<65)",
                          color: "bg-red-500",
                        },
                      ].map((row) => {
                        const count = kpiStats.gradeCounts[row.key];
                        const pct =
                          kpiStats.totalSubs > 0
                            ? Math.round((count / kpiStats.totalSubs) * 100)
                            : 0;
                        return (
                          <div key={row.key}>
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-slate-700">{row.label}</span>
                              <span className="font-bold text-slate-900">
                                {count} siswa ({pct}%)
                              </span>
                            </div>
                            <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                              <div
                                className={`h-full rounded-full ${row.color}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
                    <h3 className="text-sm font-bold text-slate-900">Standar Rubrik Paket A</h3>
                    <ul className="mt-2.5 space-y-2 text-xs text-slate-600">
                      <li className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                        <span>Pilihan Ganda (30 soal)</span>
                        <strong className="text-slate-900">@ 2 poin = 60</strong>
                      </li>
                      <li className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                        <span>Isian Singkat (5 soal)</span>
                        <strong className="text-slate-900">@ 3 poin = 15</strong>
                      </li>
                      <li className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                        <span>Esai / Uraian (5 soal)</span>
                        <strong className="text-slate-900">@ 5 poin = 25</strong>
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ===================================================================== */}
          {/* MODE 2: STUDIO KOREKSI CEPAT (GRADESCOPE WIDE WORKSPACE)              */}
          {/* ===================================================================== */}
          {studioSection === "grading" && (
            <>
              {selectedExam ? (
                <div className="space-y-4">
                  {/* STUDIO SUB-HEADER: RINGKASAN UJIAN + 3 TAB WORKSPACE */}
                  <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-xs xl:flex-row xl:items-center">
                    <div className="flex flex-wrap items-center gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h1 className="text-base font-extrabold text-slate-900 sm:text-lg">
                            {selectedExam.title}
                          </h1>
                          {selectedExam.subject && (
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                              {selectedExam.subject}
                            </span>
                          )}
                          {selectedExam.target_class && (
                            <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-bold text-indigo-700">
                              Kelas {selectedExam.target_class}
                            </span>
                          )}
                          <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                            {selectedExam.total_questions} Soal ({selectedExam.mc_count} PG
                            {selectedExam.short_answer_count > 0
                              ? ` • ${selectedExam.short_answer_count} Isian`
                              : ""}
                            {selectedExam.essay_count > 0
                              ? ` • ${selectedExam.essay_count} Esai`
                              : ""}
                            )
                          </span>
                        </div>
                      </div>

                      {/* Mini KPI Pills */}
                      <div className="flex flex-wrap items-center gap-2 border-l border-slate-200 pl-3 text-xs">
                        <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                          Dikoreksi: <strong>{kpiStats.totalSubs}</strong>
                        </span>
                        <span className="rounded-lg bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-800">
                          Rata-Rata: <strong>{kpiStats.avgPct.replace(".", ",")}</strong> / 100
                        </span>
                        <span
                          className={`rounded-lg px-2.5 py-1 font-semibold ${
                            kpiStats.needReviewCount > 0
                              ? "bg-amber-100 text-amber-900"
                              : "bg-emerald-50 text-emerald-800"
                          }`}
                        >
                          Perlu Cek: <strong>{kpiStats.needReviewCount}</strong>
                        </span>
                        {missingStudents.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab("overview");
                              setShowMissingPanel((prev) => !prev);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-200"
                          >
                            Belum Kumpul: <strong>{missingStudents.length}</strong>
                            {showMissingPanel ? (
                              <ChevronUp className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Mode Tabs Studio */}
                    <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100 p-1">
                      <button
                        type="button"
                        onClick={() => setActiveTab("overview")}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                          activeTab === "overview"
                            ? "bg-slate-950 text-white shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Upload & Rekap ({submissions.length})
                      </button>

                      <button
                        type="button"
                        disabled={!activeSubmission && submissions.length === 0}
                        onClick={() => {
                          if (!activeSubmission && submissions.length > 0) {
                            void handleSelectSubmission(submissions[0].id);
                          } else {
                            setActiveTab("detail");
                          }
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-40 ${
                          activeTab === "detail"
                            ? "bg-slate-950 text-white shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        <Eye className="h-3.5 w-3.5 text-emerald-400" />
                        Periksa Lembar & Esai
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveTab("analysis")}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                          activeTab === "analysis"
                            ? "bg-slate-950 text-white shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        <BarChart3 className="h-3.5 w-3.5" />
                        Analisis Soal
                      </button>
                    </div>
                  </div>

                  {/* ================================================================= */}
                  {/* TAB 1: UPLOAD SCAN & REKAP NILAI KELAS                            */}
                  {/* ================================================================= */}
                  {activeTab === "overview" && (
                    <div className="space-y-5">
                      {/* Panel Siswa Belum Mengumpulkan (Collapsible) */}
                      {showMissingPanel && missingStudents.length > 0 && (
                        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
                          <div className="mb-2 flex items-center justify-between">
                            <span className="text-xs font-bold text-amber-950">
                              Siswa Terdaftar yang Belum Mengumpulkan ({missingStudents.length}):
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowMissingPanel(false)}
                              className="text-xs font-semibold text-amber-800 hover:underline"
                            >
                              Tutup
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {missingStudents.map((stu) => (
                              <span
                                key={stu.id}
                                className="rounded-lg border border-amber-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
                              >
                                {stu.full_name}
                                {stu.class_name ? ` (${stu.class_name})` : ""}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                        {/* Kolom Kiri (4/12): Dropzone Upload LJK + Referensi Soal */}
                        <div className="space-y-5 lg:col-span-4">
                          {/* Card Upload LJK / CamScanner */}
                          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
                            <h2 className="mb-1 flex items-center gap-2 text-sm font-bold text-slate-900">
                              <Upload className="h-4 w-4 text-indigo-600" />
                              Unggah Lembar Jawaban Siswa
                            </h2>
                            <p className="mb-3.5 text-xs text-slate-500">
                              Unggah foto LJK atau PDF CamScanner. Nama siswa otomatis dicocokkan ke
                              database{selectedExam?.target_class
                                ? ` kelas ${selectedExam.target_class}`
                                : ""}{" "}
                              ({examClassStudents.length} siswa).
                            </p>
                            <form onSubmit={handleBatchUploadOmr} className="space-y-3">
                              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center transition hover:border-indigo-400 hover:bg-indigo-50/30">
                                <ScanLine className="mb-2 h-7 w-7 text-indigo-600" />
                                <span className="text-xs font-semibold text-slate-800">
                                  {batchFiles.length > 0
                                    ? `${batchFiles.length} berkas siap dikoreksi (${batchFiles
                                        .map((f) => f.name)
                                        .slice(0, 2)
                                        .join(", ")}${batchFiles.length > 2 ? "..." : ""})`
                                    : "Klik pilih Foto LJK / PDF Scan Kelas"}
                                </span>
                                <span className="mt-1 text-[11px] text-slate-500">
                                  Mendukung PNG, JPG, WebP, dan PDF multi-halaman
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

                              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-2 text-xs">
                                <span className="font-medium text-slate-600">Pengelompokan:</span>
                                <select
                                  value={pdfMode}
                                  onChange={(e) =>
                                    setPdfMode(
                                      e.target.value as
                                        | "auto"
                                        | "single_student"
                                        | "per_2_pages"
                                        | "per_file"
                                        | "per_page",
                                    )
                                  }
                                  className="max-w-52 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800 focus:border-indigo-500 focus:outline-none"
                                >
                                  <option value="auto">
                                    Otomatis (2–4 Hal/Foto = 1 Siswa)
                                  </option>
                                  <option value="single_student">
                                    Semua Foto/File Dipilih = 1 Siswa
                                  </option>
                                  <option value="per_2_pages">
                                    Setiap 2 Halaman/Foto = 1 Siswa
                                  </option>
                                  <option value="per_file">1 File PDF = 1 Siswa (Multi-Hal)</option>
                                  <option value="per_page">1 Halaman/Foto = 1 Siswa</option>
                                </select>
                              </div>

                              <button
                                type="submit"
                                disabled={loading || batchFiles.length === 0}
                                className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
                              >
                                {loading
                                  ? (uploadProgress ?? "Sedang Mengoreksi & Mencocokkan Siswa...")
                                  : `Mulai Koreksi Otomatis ${
                                      batchFiles.length > 0 ? `(${batchFiles.length} Berkas)` : ""
                                    }`}
                              </button>
                            </form>
                          </div>

                          {/* Card Lembar Soal Referensi */}
                          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
                            <div className="mb-1 flex items-center justify-between">
                              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                                <BookOpen className="h-4 w-4 text-emerald-600" />
                                Naskah Soal Referensi AI
                              </h2>
                              {selectedExam.question_sheet_path && (
                                <a
                                  href={api.questionSheetUrl(selectedExam.id)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-xs font-semibold text-emerald-700 hover:underline"
                                >
                                  Lihat Soal ↗
                                </a>
                              )}
                            </div>
                            <p className="mb-3 text-xs text-slate-500">
                              Lampirkan PDF/foto soal agar AI menilai isian & esai sesuai konteks
                              pertanyaan.
                            </p>
                            <form onSubmit={handleUploadQuestionSheet} className="space-y-2.5">
                              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 hover:border-emerald-400">
                                <span className="truncate">
                                  {questionSheetFile
                                    ? questionSheetFile.name
                                    : selectedExam.question_sheet_path
                                      ? "Ganti berkas soal tersimpan..."
                                      : "Pilih PDF / Foto Soal..."}
                                </span>
                                <span className="ml-2 rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 shadow-2xs">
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
                                placeholder="Teks soal dari PDF otomatis terisi di sini, atau tambahkan pedoman rubrik..."
                                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                              />
                              <button
                                type="submit"
                                disabled={loading}
                                className="w-full rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                              >
                                {loading ? "Menyimpan..." : "Simpan Referensi Soal"}
                              </button>
                            </form>
                          </div>
                        </div>

                        {/* Kolom Kanan (8/12): Tabel Rekap Nilai Kelas Lebar */}
                        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-8">
                          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                                <FileCheck2 className="h-4 w-4 text-indigo-600" />
                                Rekap Nilai Kelas ({filteredSubmissions.length} dari{" "}
                                {submissions.length} lembar)
                              </h2>
                              <p className="text-xs text-slate-500">
                                Klik baris siswa untuk membuka pemeriksaan layar belah (lembar +
                                esai)
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <div className="relative">
                                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                                <input
                                  value={searchSubmission}
                                  onChange={(e) => setSearchSubmission(e.target.value)}
                                  placeholder="Cari nama / NIS..."
                                  className="w-44 rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
                                />
                              </div>

                              <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-xs">
                                <button
                                  type="button"
                                  onClick={() => setSubmissionFilter("all")}
                                  className={`rounded-lg px-2.5 py-1 font-semibold ${
                                    submissionFilter === "all"
                                      ? "bg-white text-slate-900 shadow-2xs"
                                      : "text-slate-600"
                                  }`}
                                >
                                  Semua
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setSubmissionFilter("review")}
                                  className={`rounded-lg px-2.5 py-1 font-semibold ${
                                    submissionFilter === "review"
                                      ? "bg-amber-500 text-white shadow-2xs"
                                      : "text-slate-600"
                                  }`}
                                >
                                  Perlu Cek ({kpiStats.needReviewCount})
                                </button>
                              </div>
                            </div>
                          </div>

                          {filteredSubmissions.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-slate-200 py-16 text-center text-xs text-slate-500">
                              {submissions.length === 0
                                ? "Belum ada lembar jawaban diunggah pada paket ujian ini."
                                : "Tidak ada lembar jawaban yang sesuai dengan filter pencarian."}
                            </div>
                          ) : (
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-sm">
                                <thead className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                                  <tr>
                                    <th className="py-2.5 pr-4">Siswa & Pencocokan DB</th>
                                    <th className="py-2.5 pr-4">Nilai Akhir (0–100)</th>
                                    <th className="py-2.5 pr-4">B / S / K</th>
                                    <th className="py-2.5 pr-4">Status</th>
                                    <th className="py-2.5 text-right">Aksi</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {filteredSubmissions.map((sub) => {
                                    const pred = getScorePredicate(sub.percentage);
                                    const dupCount =
                                      sub.student_id !== null
                                        ? (duplicateStudentCounts.get(sub.student_id) ?? 0)
                                        : 0;
                                    const isDeleting = deletingSubmissionId === sub.id;
                                    return (
                                      <tr
                                        key={sub.id}
                                        onClick={() => void handleSelectSubmission(sub.id)}
                                        className="cursor-pointer transition hover:bg-indigo-50/40"
                                      >
                                        <td className="py-3.5 pr-4">
                                          <div className="flex flex-wrap items-center gap-1.5 font-bold text-slate-900">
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
                                            {dupCount > 1 && (
                                              <span
                                                title={`Siswa ini memiliki ${dupCount} lembar jawaban pada ujian ini`}
                                                className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700"
                                              >
                                                Duplikat x{dupCount}
                                              </span>
                                            )}
                                          </div>
                                          <div className="text-xs text-slate-500">
                                            {sub.student_identifier
                                              ? `NIS/ID: ${sub.student_identifier}`
                                              : "Tanpa NIS"}
                                            {sub.class_name ? ` • Kelas ${sub.class_name}` : ""}
                                          </div>
                                        </td>

                                        <td className="py-3.5 pr-4">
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
                                              style={{
                                                width: `${Math.min(100, sub.percentage)}%`,
                                              }}
                                            />
                                          </div>
                                        </td>

                                        <td className="py-3.5 pr-4 text-xs font-semibold">
                                          <span className="text-emerald-700">
                                            {sub.correct_count}
                                          </span>{" "}
                                          /{" "}
                                          <span className="text-red-600">{sub.wrong_count}</span> /{" "}
                                          <span className="text-slate-400">{sub.blank_count}</span>
                                        </td>

                                        <td className="py-3.5 pr-4">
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

                                        <td className="py-3.5 text-right">
                                          <div className="inline-flex items-center justify-end gap-1.5">
                                            <button
                                              type="button"
                                              onClick={(ev) => {
                                                ev.stopPropagation();
                                                void handleSelectSubmission(sub.id);
                                              }}
                                              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-600"
                                            >
                                              <Eye className="h-3.5 w-3.5" />
                                              Periksa
                                            </button>
                                            <button
                                              type="button"
                                              disabled={isDeleting}
                                              title="Hapus lembar jawaban ini"
                                              aria-label={`Hapus lembar jawaban ${sub.student_name}`}
                                              onClick={(ev) => {
                                                ev.stopPropagation();
                                                void handleDeleteSubmission(sub);
                                              }}
                                              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-1.5 text-slate-400 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                                            >
                                              <Trash2 className="h-3.5 w-3.5" />
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ================================================================= */}
                  {/* TAB 2: GRADESCOPE SPLIT-SCREEN INSPECTOR (LEMBAR + ESAI + AI)     */}
                  {/* ================================================================= */}
                  {activeTab === "detail" && activeSubmission && (
                    <div className="space-y-4">
                      {/* GRADESCOPE STUDENT SWITCHER & ACTION BAR */}
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950 px-4 py-3 text-white shadow-md">
                        {/* Navigasi Cepat Antar Siswa */}
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={activeSubIndex <= 0}
                            onClick={() => {
                              if (activeSubIndex > 0) {
                                void handleSelectSubmission(submissions[activeSubIndex - 1].id);
                              }
                            }}
                            title="Siswa Sebelumnya"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-300 transition hover:bg-slate-800 disabled:opacity-35"
                          >
                            <ChevronLeft className="h-4 w-4" />
                          </button>

                          <select
                            value={activeSubmission.id}
                            onChange={(e) => void handleSelectSubmission(Number(e.target.value))}
                            className="max-w-64 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-bold text-white focus:border-indigo-400 focus:outline-none"
                          >
                            {submissions.map((s, idx) => (
                              <option key={s.id} value={s.id}>
                                {idx + 1}/{submissions.length} — {s.student_name} (
                                {formatScore100(s.percentage)})
                              </option>
                            ))}
                          </select>

                          <button
                            type="button"
                            disabled={
                              activeSubIndex < 0 || activeSubIndex >= submissions.length - 1
                            }
                            onClick={() => {
                              if (activeSubIndex >= 0 && activeSubIndex < submissions.length - 1) {
                                void handleSelectSubmission(submissions[activeSubIndex + 1].id);
                              }
                            }}
                            title="Siswa Berikutnya"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-300 transition hover:bg-slate-800 disabled:opacity-35"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>

                          {/* Lencana Nilai Besar */}
                          <div className="ml-1 flex items-baseline gap-1.5 rounded-xl bg-emerald-500/15 px-3 py-1 ring-1 ring-emerald-400/30">
                            <span className="text-base font-extrabold text-emerald-300">
                              {formatScore100(activeSubmission.percentage)}
                            </span>
                            <span className="text-[11px] font-semibold text-emerald-200/80">
                              / 100 • Predikat {getScorePredicate(activeSubmission.percentage).grade}
                            </span>
                          </div>
                        </div>

                        {/* Tautan Siswa DB + Tombol AI + Simpan Verifikasi */}
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={selectedReviewStudentId}
                            onChange={(e) => setSelectedReviewStudentId(e.target.value)}
                            className="max-w-56 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 focus:border-indigo-400 focus:outline-none"
                          >
                            <option value="">
                              {selectedExam?.target_class
                                ? `-- Tautkan Siswa Kelas ${selectedExam.target_class} --`
                                : "-- Tautkan Siswa dari DB --"}
                            </option>
                            {examClassStudents.map((stu) => (
                              <option key={stu.id} value={stu.id}>
                                {stu.full_name}
                                {stu.class_name ? ` (${stu.class_name})` : ""}
                              </option>
                            ))}
                          </select>

                          <button
                            type="button"
                            onClick={() => void handleRegradeWithAi()}
                            disabled={aiLoading}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/40 bg-indigo-500/20 px-3 py-1.5 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/30 disabled:opacity-50"
                          >
                            <Sparkles className="h-3.5 w-3.5 text-indigo-300" />
                            {aiLoading ? "Memproses AI..." : "Koreksi Ulang AI"}
                          </button>

                          {hasPendingReviewEdits && (
                            <button
                              type="button"
                              onClick={() => void handleSaveReview()}
                              disabled={loading}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 shadow-sm transition hover:bg-emerald-400"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Simpan Verifikasi ({Object.keys(overrides).length})
                            </button>
                          )}
                        </div>
                      </div>

                      {/* WIDE SPLIT-SCREEN: KANVAS KERTAS (7 KOLOM) & DOCK PENILAIAN (5 KOLOM) */}
                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                        {/* KIRI: DARK CANVAS SHEET & ESSAY VIEWER */}
                        <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-md lg:col-span-7">
                          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/80 px-4 py-2.5 text-xs text-slate-300">
                            <div className="flex items-center gap-2">
                              <ScanLine className="h-3.5 w-3.5 text-emerald-400" />
                              <span className="font-semibold">
                                Lembar Jawaban: {activeSubmission.student_name}
                              </span>
                              <span className="text-[11px] text-slate-500">
                                (Kemiripan Nama DB: {Math.round(activeSubmission.name_match_score * 100)}%)
                              </span>
                            </div>

                            {/* Kontrol Zoom Kanvas */}
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setCanvasZoom((z) => Math.max(75, z - 25))}
                                className="rounded-lg bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
                                title="Perkecil"
                              >
                                <ZoomOut className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setCanvasZoom(100)}
                                className="rounded-lg bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                              >
                                {canvasZoom}%
                              </button>
                              <button
                                type="button"
                                onClick={() => setCanvasZoom((z) => Math.min(200, z + 25))}
                                className="rounded-lg bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
                                title="Perbesar tulisan tangan"
                              >
                                <ZoomIn className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="max-h-[75vh] flex-1 overflow-auto p-4">
                            {activeSubmission.overlay_file_path && !overlayLoadFailed ? (
                              <div
                                className="mx-auto transition-all"
                                style={{ width: `${canvasZoom}%` }}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={api.overlayImageUrl(activeSubmission.id, overlayVersion)}
                                  alt="Lembar jawaban siswa"
                                  onError={() => setOverlayLoadFailed(true)}
                                  className="h-auto w-full rounded-lg bg-white shadow-lg"
                                />
                              </div>
                            ) : (
                              <div className="flex h-64 items-center justify-center px-6 text-center text-xs text-slate-400">
                                {activeSubmission.overlay_file_path
                                  ? "Pratinjau gambar LJK tidak tersedia pada penyimpanan sementara sesi ini."
                                  : "Pratinjau gambar LJK tidak tersedia untuk lembar hasil migrasi/digital ini."}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* KANAN: DOCK PENILAIAN BUTIR SOAL & DIAGNOSTIK AI */}
                        <div className="flex max-h-[81vh] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs lg:col-span-5">
                          {/* Sub-tab Dock: Butir Soal vs Diagnostik AI */}
                          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-4 py-2.5">
                            <div className="inline-flex rounded-xl bg-slate-200/70 p-0.5 text-xs">
                              <button
                                type="button"
                                onClick={() => setInspectorTab("questions")}
                                className={`rounded-lg px-3 py-1.5 font-bold transition ${
                                  inspectorTab === "questions"
                                    ? "bg-white text-slate-900 shadow-2xs"
                                    : "text-slate-600 hover:text-slate-900"
                                }`}
                              >
                                Butir Soal ({activeSubmission.results.length})
                              </button>
                              <button
                                type="button"
                                onClick={() => setInspectorTab("ai")}
                                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-bold transition ${
                                  inspectorTab === "ai"
                                    ? "bg-indigo-600 text-white shadow-2xs"
                                    : "text-slate-600 hover:text-slate-900"
                                }`}
                              >
                                <Sparkles className="h-3 w-3" />
                                Diagnostik AI
                              </button>
                            </div>

                            {inspectorTab === "questions" && (
                              <div className="flex items-center gap-1 text-[11px]">
                                <Filter className="h-3 w-3 text-slate-400" />
                                <select
                                  value={questionFilter}
                                  onChange={(e) =>
                                    setQuestionFilter(e.target.value as QuestionFilter)
                                  }
                                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 focus:outline-none"
                                >
                                  <option value="all">Semua Soal</option>
                                  <option value="attention">Salah / Perlu Cek</option>
                                  <option value="written">Isian & Esai Saja</option>
                                </select>
                              </div>
                            )}
                          </div>

                          {/* Isi Dock 1: Kartu/Daftar Butir Soal (Transkripsi Esai Terbaca Utuh) */}
                          {inspectorTab === "questions" && (
                            <div className="flex-1 divide-y divide-slate-100 overflow-y-auto px-4 py-2">
                              {filteredQuestionResults.length === 0 ? (
                                <div className="py-12 text-center text-xs text-slate-500">
                                  Tidak ada butir soal pada filter ini.
                                </div>
                              ) : (
                                filteredQuestionResults.map((item) => {
                                  const currentVal =
                                    overrides[item.question_number] ?? (item.detected_answer ?? "");
                                  const statInfo = analysis.find(
                                    (a) => a.question_number === item.question_number,
                                  );
                                  const qType = statInfo?.question_type ?? "multiple_choice";
                                  const isWritten = qType !== "multiple_choice";

                                  return (
                                    <div
                                      key={item.id}
                                      className={`py-3 ${
                                        item.needs_review ? "-mx-4 bg-amber-50/70 px-4" : ""
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                          <span className="text-xs font-extrabold text-slate-900">
                                            #{item.question_number}
                                          </span>
                                          <span
                                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                              qType === "multiple_choice"
                                                ? "bg-slate-100 text-slate-600"
                                                : qType === "short_answer"
                                                  ? "bg-emerald-100 text-emerald-800"
                                                  : "bg-amber-100 text-amber-800"
                                            }`}
                                          >
                                            {qType === "multiple_choice"
                                              ? "PG"
                                              : qType === "short_answer"
                                                ? `Isian${statInfo?.section_number ? ` ${statInfo.section_number}` : ""}`
                                                : `Esai${statInfo?.section_number ? ` ${statInfo.section_number}` : ""}`}
                                          </span>
                                          <span
                                            className={`text-xs font-bold ${
                                              item.is_correct ? "text-emerald-700" : "text-red-600"
                                            }`}
                                          >
                                            {item.detected_answer ?? "KOSONG"}
                                          </span>
                                          {!isWritten && (
                                            <span className="font-mono text-[11px] text-slate-400">
                                              (Kunci: {item.expected_answer})
                                            </span>
                                          )}
                                        </div>

                                        <div className="flex items-center gap-2">
                                          <span
                                            className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                                              item.score_awarded > 0
                                                ? "bg-emerald-50 text-emerald-700"
                                                : "bg-slate-100 text-slate-500"
                                            }`}
                                          >
                                            +{Number(item.score_awarded.toFixed(2))
                                              .toString()
                                              .replace(".", ",")}
                                          </span>

                                          {qType === "multiple_choice" ? (
                                            <select
                                              value={currentVal}
                                              onChange={(e) =>
                                                setOverrides((prev) => ({
                                                  ...prev,
                                                  [item.question_number]: e.target.value,
                                                }))
                                              }
                                              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800 focus:border-indigo-500 focus:outline-none"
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
                                              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800 focus:border-indigo-500 focus:outline-none"
                                            >
                                              <option value="">Belum Dinilai</option>
                                              <option value="BENAR">Benar (100%)</option>
                                              <option value="SEBAGIAN">Sebagian (50%)</option>
                                              <option value="SALAH">Salah (0%)</option>
                                            </select>
                                          )}
                                        </div>
                                      </div>

                                      {/* Pokok Soal & Transkripsi Tulisan Tangan (Utuh & Mudah Dibaca!) */}
                                      {isWritten && statInfo?.prompt_snippet && (
                                        <div
                                          dir="auto"
                                          className="mt-1.5 text-[11px] text-slate-500"
                                        >
                                          <strong className="text-slate-600">Soal:</strong>{" "}
                                          {statInfo.prompt_snippet}
                                        </div>
                                      )}
                                      {item.notes && (
                                        <div
                                          dir="auto"
                                          className="mt-1.5 rounded-lg border border-slate-200/80 bg-slate-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-700"
                                        >
                                          {item.notes}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          )}

                          {/* Isi Dock 2: Diagnostik AI Mendalam */}
                          {inspectorTab === "ai" && (
                            <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
                              <div className="flex items-center justify-between rounded-xl border border-indigo-100 bg-indigo-50/70 px-3.5 py-2.5">
                                <div>
                                  <div className="font-bold text-indigo-950">
                                    Provider: {aiData?.provider_used ?? "local_diagnostic"}
                                  </div>
                                  <div className="text-[11px] text-indigo-700">
                                    Penguasaan: {aiData?.mastery_level ?? "-"}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void handleRunAiAnalysis()}
                                  disabled={aiLoading}
                                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                                >
                                  {aiLoading ? "Memproses..." : "Perbarui Analisis"}
                                </button>
                              </div>

                              {aiData ? (
                                <>
                                  <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 leading-relaxed text-slate-700">
                                    {aiData.summary}
                                  </p>

                                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
                                    <div className="mb-1.5 font-bold text-emerald-800">
                                      Kekuatan Penguasaan Materi
                                    </div>
                                    <ul className="list-disc space-y-1 pl-4 text-slate-700">
                                      {aiData.strengths.map((s, idx) => (
                                        <li key={idx}>{s}</li>
                                      ))}
                                    </ul>
                                  </div>

                                  <div className="rounded-xl border border-red-200 bg-red-50/40 p-3">
                                    <div className="mb-1.5 font-bold text-red-800">
                                      Kelemahan & Nomor Keliru
                                    </div>
                                    <ul className="list-disc space-y-1 pl-4 text-slate-700">
                                      {aiData.weaknesses.map((w, idx) => (
                                        <li key={idx}>{w}</li>
                                      ))}
                                    </ul>
                                  </div>

                                  <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3">
                                    <div className="mb-1.5 font-bold text-amber-900">
                                      Saran Verifikasi & Belajar
                                    </div>
                                    <ul className="list-disc space-y-1 pl-4 text-slate-700">
                                      {aiData.review_recommendations.map((r, idx) => (
                                        <li key={idx}>{r}</li>
                                      ))}
                                    </ul>
                                    <p className="mt-2 border-t border-amber-200/70 pt-2 font-medium text-slate-800">
                                      {aiData.study_advice}
                                    </p>
                                  </div>
                                </>
                              ) : (
                                <div className="py-10 text-center text-slate-500">
                                  Belum ada data analisis AI pada lembar ini.
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ================================================================= */}
                  {/* TAB 3: ANALISIS BUTIR SOAL                                        */}
                  {/* ================================================================= */}
                  {activeTab === "analysis" && (
                    <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                            <BarChart3 className="h-4 w-4 text-indigo-600" />
                            Analisis Tingkat Kesukaran & Kunci per Nomor Soal
                          </h2>
                          <p className="mt-0.5 text-xs text-slate-500">
                            Klik <strong>Edit Kunci & Rubrik</strong> jika ingin menyesuaikan kunci
                            atau poin per soal.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowAnswerKeyModal(true)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Edit Kunci & Rubrik
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                        {analysis.map((stat) => {
                          const isMc = stat.question_type === "multiple_choice";
                          const isShort = stat.question_type === "short_answer";
                          return (
                            <div
                              key={stat.question_number}
                              className="rounded-xl border border-slate-200/80 p-3.5 transition hover:border-indigo-200"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs font-bold">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-slate-900">#{stat.question_number}</span>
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
                                  className="max-w-32 truncate rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700"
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
                              <div className="mt-2.5 flex items-center justify-between text-xs text-slate-600">
                                <span>
                                  Benar {stat.correct_count}/{stat.total_attempts}
                                </span>
                                <span className="font-bold text-slate-900">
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
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-20 text-center shadow-xs">
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-950 text-emerald-400">
                    <GraduationCap className="h-6 w-6" />
                  </div>
                  <h2 className="text-base font-bold text-slate-900">
                    Belum Ada Paket Ujian yang Aktif
                  </h2>
                  <p className="mt-1 max-w-md text-xs text-slate-500">
                    Buat paket ujian baru terlebih dahulu, lalu unggah foto/PDF lembar jawaban siswa
                    untuk mulai memeriksa di Studio Koreksi Cepat.
                  </p>
                  <div className="mt-5 flex gap-3">
                    <button
                      type="button"
                      onClick={() => setShowStudentModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-600 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                    >
                      <Users className="h-4 w-4" />
                      Cek Database Siswa ({students.length})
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
            </>
          )}
        </main>
      </div>

      {/* MODAL PENDUKUNG */}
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
          setNotice("Kunci & rubrik berhasil diperbarui; seluruh nilai telah dihitung ulang.");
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
      {showAccountModal && teacher && (
        <AccountSecurityModal
          teacher={teacher}
          onClose={() => setShowAccountModal(false)}
          onUpdated={(updated) => setTeacher(updated)}
        />
      )}

      {/* MODAL BUAT PAKET UJIAN BARU */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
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
                  placeholder="Contoh: UAS Fotografi Semester Ganjil"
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
                    placeholder="Contoh: 11"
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
                    Skor Dasar (Skala 100 = 1)
                  </label>
                  <input
                    type="number"
                    min={0.5}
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
                  Kunci Jawaban PG Awal (mendukung <code>1. A  11. B</code> multi-kolom atau{" "}
                  <code>A B C D E</code>)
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
