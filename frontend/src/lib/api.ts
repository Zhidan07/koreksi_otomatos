import {
  compressFilesWithinBudget,
  compressImageFile,
  VERCEL_SAFE_UPLOAD_BYTES,
} from "./imageCompress";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.trim() || "/api/v1";

export interface TeacherItem {
  id: number;
  username: string;
  full_name: string;
  has_recovery_code?: boolean;
  created_at: string;
  last_login_at: string | null;
}

export interface TeacherWithRecovery extends TeacherItem {
  recovery_code: string;
}

export interface AuthStatusResponse {
  has_teacher: boolean;
  teacher: TeacherItem | null;
}

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export interface StudentItem {
  id: number;
  full_name: string;
  student_identifier: string | null;
  class_name: string | null;
  created_at: string;
}

export interface StudentImportSummary {
  inserted: number;
  updated: number;
  skipped: number;
  total_students: number;
}

export interface SubjectItem {
  id: number;
  name: string;
  arabic_name: string | null;
  grade_levels: string | null;
  sks: number | null;
  created_at: string;
}

export interface QuestionItem {
  id?: number;
  number: number;
  question_type: string;
  answer_key: string;
  weight: number;
  rubric_json?: {
    prompt?: string;
    section_number?: number;
    [key: string]: unknown;
  } | null;
}

export interface ExamSummary {
  id: number;
  title: string;
  subject: string | null;
  target_class: string | null;
  grading_mode: string;
  arabic_mode: string;
  total_questions: number;
  mc_count: number;
  short_answer_count: number;
  essay_count: number;
  choices_count: number;
  correct_score: number;
  wrong_score: number;
  blank_score: number;
  question_sheet_path: string | null;
  question_sheet_notes: string | null;
  created_at: string;
}

export interface ExamDetail extends ExamSummary {
  questions: QuestionItem[];
}

export interface GradingResultItem {
  id: number;
  question_number: number;
  detected_answer: string | null;
  expected_answer: string;
  is_correct: boolean;
  score_awarded: number;
  confidence: number;
  needs_review: boolean;
  notes: string | null;
}

export interface AIAnalysisResult {
  provider_used: string;
  has_question_sheet_ref: boolean;
  mastery_level: string;
  summary: string;
  strengths: string[];
  weaknesses: string[];
  review_recommendations: string[];
  study_advice: string;
  fallback_reason?: string;
}

export interface SubmissionSummary {
  id: number;
  exam_id: number;
  student_id: number | null;
  student_name: string;
  student_identifier: string | null;
  class_name: string | null;
  extracted_name: string | null;
  name_match_score: number;
  source_type: string;
  overlay_file_path: string | null;
  total_score: number;
  max_score: number;
  percentage: number;
  correct_count: number;
  wrong_count: number;
  blank_count: number;
  needs_review: boolean;
  status: string;
  ai_analysis_json: AIAnalysisResult | null;
  created_at: string;
}

export interface SubmissionDetail extends SubmissionSummary {
  results: GradingResultItem[];
}

export interface BatchGradingResponse {
  processed_count: number;
  auto_matched_count: number;
  needs_review_count: number;
  submissions: SubmissionSummary[];
}

export interface ItemAnalysisStat {
  question_number: number;
  question_type: string;
  section_number: number | null;
  prompt_snippet: string | null;
  answer_key: string;
  total_attempts: number;
  correct_count: number;
  accuracy_rate: number;
}

export interface AIStatusResponse {
  mode: string;
  model: string;
  has_gemini_key?: boolean;
  masked_key?: string;
}

// Batas waktu request: tanpa ini tombol bisa berputar selamanya saat backend menunggu AI.
const DEFAULT_TIMEOUT_MS = 60_000;
const AI_ANALYSIS_TIMEOUT_MS = 95_000;
const AI_GRADING_TIMEOUT_MS = 150_000;

async function requestJson<T>(
  url: string,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const externalSignal = init?.signal ?? null;
  const abortFromCaller = () => controller.abort();
  externalSignal?.addEventListener("abort", abortFromCaller);
  try {
    const res = await fetch(url, {
      credentials: "include",
      ...init,
      signal: controller.signal,
    });
    if (res.status === 204) {
      return undefined as T;
    }
    if (!res.ok) {
      let message = `Request gagal (${res.status})`;
      if (res.status === 413) {
        message =
          "Ukuran berkas terlalu besar untuk sekali kirim (batas server 4,5 MB). Pisahkan PDF berhalaman banyak atau kurangi jumlah file per unggahan.";
      }
      try {
        const body = await res.json();
        if (typeof body?.detail === "string") {
          message = body.detail;
        } else if (Array.isArray(body?.detail)) {
          message = body.detail
            .map((item: { loc?: Array<string | number>; msg?: string }) =>
              item?.msg
                ? `${String((item.loc ?? []).slice(-1)[0] ?? "input")}: ${item.msg}`
                : JSON.stringify(item),
            )
            .join("; ");
        }
      } catch {
        // Abaikan jika respons bukan JSON
      }
      throw new ApiError(message, res.status);
    }
    return res.json() as Promise<T>;
  } catch (err) {
    if (controller.signal.aborted && !externalSignal?.aborted) {
      throw new ApiError(
        `Permintaan melebihi batas ${Math.round(timeoutMs / 1000)} detik dan dihentikan. ` +
          "Coba lagi atau periksa status layanan AI.",
        408,
      );
    }
    // Fetch melempar TypeError saat koneksi putus (server menutup koneksi,
    // sinyal HP hilang, atau proses server terlalu lama). Tanpa ini pesan
    // yang muncul hanya "Failed to fetch" dari browser.
    if (err instanceof TypeError) {
      throw new ApiError(
        "Koneksi ke server terputus sebelum balasan diterima. Periksa sinyal/Wi-Fi, " +
          "lalu coba lagi. Untuk PDF satu kelas, unggah beberapa halaman per sekali kirim.",
        0,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", abortFromCaller);
  }
}

function assertTotalWithinVercelLimit(files: File[]) {
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  if (totalBytes <= VERCEL_SAFE_UPLOAD_BYTES) return;
  const mb = (totalBytes / (1024 * 1024)).toFixed(1).replace(".", ",");
  const names = files.map((f) => f.name).slice(0, 2).join(", ");
  throw new ApiError(
    `Ukuran berkas (${names}${files.length > 2 ? ", ..." : ""}) masih ${mb} MB dan melewati batas 4,5 MB sekali kirim. Pisahkan PDF berhalaman banyak atau unggah foto/halaman per siswa.`,
    413,
  );
}

/**
 * Menghitung halaman PDF langsung dari isi berkas, tanpa pustaka tambahan.
 * Dipakai untuk memecah unggahan PDF kelas besar menjadi beberapa permintaan pendek.
 * Mengembalikan 0 bila jumlah halaman tidak bisa dibaca (fallback: kirim satu kali).
 */
export async function countPdfPages(file: File): Promise<number> {
  try {
    const buffer = await file.arrayBuffer();
    const text = new TextDecoder("latin1").decode(buffer);
    const matches = text.match(/\/Type\s*\/Page[^s]/g);
    return matches ? matches.length : 0;
  } catch {
    return 0;
  }
}

async function prepareCompressedFormData(formData: FormData): Promise<FormData> {
  const out = new FormData();
  const filesToCheck: File[] = [];
  for (const [key, value] of formData.entries()) {
    if (value instanceof File) {
      const compressed = await compressImageFile(value, { maxDim: 1850, quality: 0.84 });
      filesToCheck.push(compressed);
      out.append(key, compressed);
    } else {
      out.append(key, value);
    }
  }
  if (filesToCheck.length > 0) {
    assertTotalWithinVercelLimit(filesToCheck);
  }
  return out;
}

export const api = {
  // Autentikasi guru (sesi cookie httpOnly)
  authStatus: () => requestJson<AuthStatusResponse>(`${API_BASE_URL}/auth/status`),
  login: (payload: { username: string; password: string }) =>
    requestJson<TeacherItem>(`${API_BASE_URL}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  register: (payload: { username: string; full_name: string; password: string }) =>
    requestJson<TeacherWithRecovery>(`${API_BASE_URL}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  forgotPassword: (payload: {
    username: string;
    recovery_code: string;
    new_password: string;
  }) =>
    requestJson<TeacherWithRecovery>(`${API_BASE_URL}/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  changePassword: (payload: { current_password: string; new_password: string }) =>
    requestJson<TeacherItem>(`${API_BASE_URL}/auth/change-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  regenerateRecoveryCode: (payload: { password: string }) =>
    requestJson<{ recovery_code: string }>(`${API_BASE_URL}/auth/recovery-code/regenerate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  logout: () => requestJson<void>(`${API_BASE_URL}/auth/logout`, { method: "POST" }),
  me: () => requestJson<TeacherItem>(`${API_BASE_URL}/auth/me`),
  listTeachers: () => requestJson<TeacherItem[]>(`${API_BASE_URL}/auth/teachers`),
  createTeacher: (payload: { username: string; full_name: string; password: string }) =>
    requestJson<TeacherItem>(`${API_BASE_URL}/auth/teachers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  getAiStatus: () => requestJson<AIStatusResponse>(`${API_BASE_URL}/ai/status`),
  updateAiConfig: (payload: {
    gemini_api_key?: string | null;
    gemini_model?: string;
    clear_key?: boolean;
  }) =>
    requestJson<AIStatusResponse>(`${API_BASE_URL}/ai/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  // Students DB
  listStudents: (params?: { class_name?: string; q?: string }) => {
    const sp = new URLSearchParams();
    if (params?.class_name) sp.set("class_name", params.class_name);
    if (params?.q) sp.set("q", params.q);
    const qs = sp.toString();
    return requestJson<StudentItem[]>(`${API_BASE_URL}/students${qs ? `?${qs}` : ""}`);
  },
  listStudentClasses: () => requestJson<string[]>(`${API_BASE_URL}/students/classes`),
  createStudent: (payload: {
    full_name: string;
    student_identifier?: string | null;
    class_name?: string | null;
  }) =>
    requestJson<StudentItem>(`${API_BASE_URL}/students`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  importStudentsFile: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return requestJson<StudentImportSummary>(`${API_BASE_URL}/students/import`, {
      method: "POST",
      body: fd,
    });
  },
  deleteStudent: async (studentId: number) => {
    const res = await fetch(`${API_BASE_URL}/students/${studentId}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (!res.ok) throw new Error("Gagal menghapus data siswa.");
  },

  // Subjects DB
  listSubjects: () => requestJson<SubjectItem[]>(`${API_BASE_URL}/subjects`),
  createSubject: (payload: {
    name: string;
    arabic_name?: string | null;
    grade_levels?: string | null;
    sks?: number | null;
  }) =>
    requestJson<SubjectItem>(`${API_BASE_URL}/subjects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  deleteSubject: async (subjectId: number) => {
    const res = await fetch(`${API_BASE_URL}/subjects/${subjectId}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (!res.ok) throw new Error("Gagal menghapus mata pelajaran.");
  },

  // Exams & Grading
  listExams: () => requestJson<ExamSummary[]>(`${API_BASE_URL}/exams`),
  getExam: (examId: number) => requestJson<ExamDetail>(`${API_BASE_URL}/exams/${examId}`),
  updateExamQuestions: (
    examId: number,
    payload: {
      choices_count: number;
      correct_score: number;
      grading_mode?: string;
      arabic_mode?: string;
      questions: QuestionItem[];
    },
  ) =>
    requestJson<ExamDetail>(`${API_BASE_URL}/exams/${examId}/questions`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  deleteExam: async (examId: number) => {
    const res = await fetch(`${API_BASE_URL}/exams/${examId}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (!res.ok) throw new Error("Gagal menghapus paket ujian.");
  },
  createExam: (payload: {
    title: string;
    subject: string | null;
    target_class: string | null;
    grading_mode?: string;
    arabic_mode?: string;
    total_questions: number;
    choices_count: number;
    correct_score: number;
    wrong_score: number;
    blank_score: number;
    questions: QuestionItem[];
  }) =>
    requestJson<ExamDetail>(`${API_BASE_URL}/exams`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  uploadQuestionSheet: async (examId: number, formData: FormData) => {
    const prepared = await prepareCompressedFormData(formData);
    return requestJson<ExamDetail>(`${API_BASE_URL}/exams/${examId}/question-sheet`, {
      method: "POST",
      body: prepared,
    });
  },
  listSubmissions: (examId: number) =>
    requestJson<SubmissionSummary[]>(`${API_BASE_URL}/exams/${examId}/submissions`),
  getMissingStudents: (examId: number) =>
    requestJson<StudentItem[]>(`${API_BASE_URL}/exams/${examId}/missing-students`),
  getSubmission: (submissionId: number) =>
    requestJson<SubmissionDetail>(`${API_BASE_URL}/submissions/${submissionId}`),
  deleteSubmission: (submissionId: number) =>
    requestJson<void>(`${API_BASE_URL}/submissions/${submissionId}`, {
      method: "DELETE",
    }),
  uploadBatchOmr: async (
    examId: number,
    files: File[],
    pdfMode: "auto" | "single_student" | "per_2_pages" | "per_file" | "per_page" = "auto",
    pageRange?: { start: number; limit: number },
  ) => {
    const compressed = await compressFilesWithinBudget(files, 3_600_000);
    assertTotalWithinVercelLimit(compressed);
    const fd = new FormData();
    for (const f of compressed) {
      fd.append("files", f);
    }
    fd.append("pdf_mode", pdfMode);
    if (pageRange) {
      fd.append("page_start", String(pageRange.start));
      fd.append("page_limit", String(pageRange.limit));
    }
    const sentMb = (compressed.reduce((sum, f) => sum + f.size, 0) / 1_000_000)
      .toFixed(2)
      .replace(".", ",");
    try {
      return await requestJson<BatchGradingResponse>(
        `${API_BASE_URL}/exams/${examId}/submissions/batch-omr`,
        {
          method: "POST",
          body: fd,
        },
        AI_GRADING_TIMEOUT_MS,
      );
    } catch (err) {
      // Sertakan ukuran yang benar-benar terkirim agar mudah dibedakan:
      // payload masih besar (kompresi tidak jalan) vs. ditolak karena hal lain.
      if (err instanceof ApiError && err.status === 413) {
        throw new ApiError(
          `${err.message} (Yang dikirim: ${compressed.length} berkas, ${sentMb} MB.)`,
          413,
        );
      }
      throw err;
    }
  },
  uploadOmrSubmission: async (examId: number, formData: FormData) => {
    const prepared = await prepareCompressedFormData(formData);
    return requestJson<SubmissionDetail>(
      `${API_BASE_URL}/exams/${examId}/submissions/omr`,
      {
        method: "POST",
        body: prepared,
      },
      AI_GRADING_TIMEOUT_MS,
    );
  },
  runAiAnalysis: (submissionId: number) =>
    requestJson<SubmissionDetail>(
      `${API_BASE_URL}/submissions/${submissionId}/ai-analyze`,
      {
        method: "POST",
      },
      AI_ANALYSIS_TIMEOUT_MS,
    ),
  regradeWithAi: (submissionId: number) =>
    requestJson<SubmissionDetail>(
      `${API_BASE_URL}/submissions/${submissionId}/ai-regrade`,
      {
        method: "POST",
      },
      AI_GRADING_TIMEOUT_MS,
    ),
  reviewSubmission: (
    submissionId: number,
    payload: {
      student_id?: number | null;
      student_name?: string | null;
      overrides: Array<{ question_number: number; corrected_answer: string | null }>;
    },
  ) =>
    requestJson<SubmissionDetail>(`${API_BASE_URL}/submissions/${submissionId}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  getAnalysis: (examId: number) =>
    requestJson<ItemAnalysisStat[]>(`${API_BASE_URL}/exams/${examId}/analysis`),
  ljkTemplateUrl: (examId: number) => `${API_BASE_URL}/exams/${examId}/ljk-template`,
  questionSheetUrl: (examId: number) => `${API_BASE_URL}/exams/${examId}/question-sheet`,
  exportXlsxUrl: (examId: number) => `${API_BASE_URL}/exams/${examId}/export/xlsx`,
  exportCsvUrl: (examId: number) => `${API_BASE_URL}/exams/${examId}/export/csv`,
  overlayImageUrl: (submissionId: number, cacheBust?: number) =>
    `${API_BASE_URL}/submissions/${submissionId}/overlay${cacheBust ? `?v=${cacheBust}` : ""}`,
};
