export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:8000/api/v1";

export interface QuestionItem {
  id?: number;
  number: number;
  question_type: string;
  answer_key: string;
  weight: number;
}

export interface ExamSummary {
  id: number;
  title: string;
  subject: string | null;
  total_questions: number;
  choices_count: number;
  correct_score: number;
  wrong_score: number;
  blank_score: number;
  created_at: string;
}

export interface ExamDetail extends ExamSummary {
  questions: QuestionItem[];
}

export interface GradingResultItem {
  id: number;
  question_number: number;
  detected_answer: string | None;
  expected_answer: string;
  is_correct: boolean;
  score_awarded: number;
  confidence: number;
  needs_review: boolean;
  notes: string | null;
}

export interface SubmissionSummary {
  id: number;
  exam_id: number;
  student_name: string;
  student_identifier: string | null;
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
  created_at: string;
}

export interface SubmissionDetail extends SubmissionSummary {
  results: GradingResultItem[];
}

export interface ItemAnalysisStat {
  question_number: number;
  answer_key: string;
  total_attempts: number;
  correct_count: number;
  accuracy_rate: number;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let message = `Request gagal (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) message = String(body.detail);
    } catch {
      // Abaikan jika respons bukan JSON
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export const api = {
  listExams: () => requestJson<ExamSummary[]>(`${API_BASE_URL}/exams`),
  getExam: (examId: number) => requestJson<ExamDetail>(`${API_BASE_URL}/exams/${examId}`),
  createExam: (payload: {
    title: string;
    subject: string | null;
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
  listSubmissions: (examId: number) =>
    requestJson<SubmissionSummary[]>(`${API_BASE_URL}/exams/${examId}/submissions`),
  getSubmission: (submissionId: number) =>
    requestJson<SubmissionDetail>(`${API_BASE_URL}/submissions/${submissionId}`),
  uploadOmrSubmission: (
    examId: number,
    formData: FormData,
  ) =>
    requestJson<SubmissionDetail>(`${API_BASE_URL}/exams/${examId}/submissions/omr`, {
      method: "POST",
      body: formData,
    }),
  reviewSubmission: (
    submissionId: number,
    overrides: Array<{ question_number: number; corrected_answer: string | null }>,
  ) =>
    requestJson<SubmissionDetail>(`${API_BASE_URL}/submissions/${submissionId}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ overrides }),
    }),
  getAnalysis: (examId: number) =>
    requestJson<ItemAnalysisStat[]>(`${API_BASE_URL}/exams/${examId}/analysis`),
  ljkTemplateUrl: (examId: number) => `${API_BASE_URL}/exams/${examId}/ljk-template`,
  overlayImageUrl: (submissionId: number, cacheBust?: number) =>
    `${API_BASE_URL}/submissions/${submissionId}/overlay${cacheBust ? `?v=${cacheBust}` : ""}`,
};
