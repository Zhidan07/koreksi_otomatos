from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator


class QuestionInput(BaseModel):
    """Input satu butir soal beserta kunci jawabannya."""

    number: int = Field(..., ge=1, le=200)
    question_type: str = Field(default="multiple_choice")
    answer_key: str = Field(..., min_length=1, max_length=500)
    weight: float = Field(default=1.0, gt=0)
    rubric_json: dict | None = None

    @field_validator("answer_key")
    @classmethod
    def normalize_key(cls, value: str) -> str:
        return value.strip().upper()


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
    total_questions: int
    choices_count: int
    correct_score: float
    wrong_score: float
    blank_score: float
    created_at: datetime


class ExamDetail(ExamSummary):
    questions: list[QuestionOut]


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
    student_name: str
    student_identifier: str | None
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
    created_at: datetime


class SubmissionDetail(SubmissionSummary):
    results: list[GradingResultOut]


class ReviewOverrideItem(BaseModel):
    question_number: int = Field(..., ge=1)
    corrected_answer: str | None = Field(default=None, max_length=500)


class SubmissionReviewRequest(BaseModel):
    overrides: list[ReviewOverrideItem]


class ItemAnalysisStat(BaseModel):
    question_number: int
    answer_key: str
    total_attempts: int
    correct_count: int
    accuracy_rate: float
