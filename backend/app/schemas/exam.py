from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.services.scoring.arabic import normalize_choice_token


class StudentCreate(BaseModel):
    full_name: str = Field(..., min_length=1, max_length=150)
    student_identifier: str | None = Field(default=None, max_length=64)
    class_name: str | None = Field(default=None, max_length=80)


class StudentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    full_name: str
    student_identifier: str | None
    class_name: str | None
    created_at: datetime


class StudentImportSummary(BaseModel):
    inserted: int
    updated: int
    skipped: int
    total_students: int


class SubjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    arabic_name: str | None = Field(default=None, max_length=150)
    grade_levels: str | None = Field(default=None, max_length=80)
    sks: int | None = Field(default=None, ge=1, le=20)


class SubjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    arabic_name: str | None = None
    grade_levels: str | None = None
    sks: int | None = None
    created_at: datetime


class QuestionInput(BaseModel):
    """Input satu butir soal beserta kunci jawabannya."""

    number: int = Field(..., ge=1, le=200)
    question_type: str = Field(default="multiple_choice")
    answer_key: str = Field(..., min_length=1, max_length=1000)
    weight: float = Field(default=1.0, gt=0)
    rubric_json: dict | None = None

    @model_validator(mode="after")
    def normalize_key_by_type(self) -> "QuestionInput":
        cleaned = self.answer_key.strip()
        self.answer_key = (
            normalize_choice_token(cleaned)
            if self.question_type == "multiple_choice"
            else cleaned
        )
        return self


class QuestionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    number: int
    question_type: str
    answer_key: str
    weight: float
    rubric_json: dict | None = None


class ExamCreate(BaseModel):
    """Payload pembuatan ujian baru beserta daftar kunci jawaban."""

    title: str = Field(..., min_length=2, max_length=200)
    subject: str | None = Field(default=None, max_length=120)
    target_class: str | None = Field(default=None, max_length=80)
    grading_mode: str = Field(default="omr_hybrid")
    arabic_mode: str = Field(default="standard")
    total_questions: int = Field(..., ge=1, le=100)
    choices_count: int = Field(default=5, ge=2, le=5)
    correct_score: float = Field(default=1.0, gt=0)
    wrong_score: float = Field(default=0.0)
    blank_score: float = Field(default=0.0)
    questions: list[QuestionInput]

    @field_validator("questions")
    @classmethod
    def validate_questions_unique(cls, questions: list[QuestionInput]) -> list[QuestionInput]:
        numbers = [q.number for q in questions]
        if len(numbers) != len(set(numbers)):
            raise ValueError("Nomor soal tidak boleh duplikat.")
        return sorted(questions, key=lambda q: q.number)


class ExamSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    subject: str | None
    target_class: str | None = None
    grading_mode: str = "omr_hybrid"
    arabic_mode: str = "standard"
    total_questions: int
    mc_count: int = 0
    short_answer_count: int = 0
    essay_count: int = 0
    choices_count: int
    correct_score: float
    wrong_score: float
    blank_score: float
    question_sheet_path: str | None = None
    question_sheet_notes: str | None = None
    created_at: datetime


class ExamDetail(ExamSummary):
    questions: list[QuestionOut]


class ExamQuestionsUpdate(BaseModel):
    """Payload pembaruan kunci jawaban ujian beserta opsi & skor benar."""

    choices_count: int = Field(default=5, ge=2, le=5)
    correct_score: float = Field(default=1.0, gt=0)
    grading_mode: str | None = None
    arabic_mode: str | None = None
    questions: list[QuestionInput] = Field(..., min_length=1, max_length=100)

    @field_validator("questions")
    @classmethod
    def validate_unique_sorted(cls, questions: list[QuestionInput]) -> list[QuestionInput]:
        numbers = [q.number for q in questions]
        if len(numbers) != len(set(numbers)):
            raise ValueError("Nomor soal tidak boleh duplikat.")
        return sorted(questions, key=lambda q: q.number)


class DigitalSubmissionCreate(BaseModel):
    """Payload koreksi langsung berbasis jawaban digital (JSON)."""

    student_name: str = Field(..., min_length=1, max_length=150)
    student_identifier: str | None = Field(default=None, max_length=64)
    answers: dict[int, str | None]


class GradingResultOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    question_number: int
    detected_answer: str | None
    expected_answer: str
    is_correct: bool
    score_awarded: float
    confidence: float
    needs_review: bool
    notes: str | None = None


class SubmissionSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    exam_id: int
    student_id: int | None = None
    student_name: str
    student_identifier: str | None
    class_name: str | None = None
    extracted_name: str | None = None
    name_match_score: float = 1.0
    source_type: str
    overlay_file_path: str | None
    total_score: float
    max_score: float
    percentage: float
    correct_count: int
    wrong_count: int
    blank_count: int
    needs_review: bool
    status: str
    ai_analysis_json: dict | None = None
    created_at: datetime


class SubmissionDetail(SubmissionSummary):
    results: list[GradingResultOut]


class BatchGradingResponse(BaseModel):
    processed_count: int
    auto_matched_count: int
    needs_review_count: int
    submissions: list[SubmissionSummary]


class ReviewOverrideItem(BaseModel):
    question_number: int = Field(..., ge=1)
    corrected_answer: str | None = Field(default=None, max_length=500)


class SubmissionReviewRequest(BaseModel):
    student_id: int | None = None
    student_name: str | None = Field(default=None, max_length=150)
    overrides: list[ReviewOverrideItem] = Field(default_factory=list)


class ItemAnalysisStat(BaseModel):
    question_number: int
    question_type: str = "multiple_choice"
    section_number: int | None = None
    prompt_snippet: str | None = None
    answer_key: str
    total_attempts: int
    correct_count: int
    accuracy_rate: float


class AIConfigUpdate(BaseModel):
    gemini_api_key: str | None = Field(default=None, max_length=300)
    gemini_model: str = Field(default="gemini-4-hydrogen", max_length=80)
    clear_key: bool = False
