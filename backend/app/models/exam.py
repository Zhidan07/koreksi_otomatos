from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Exam(Base):
    """Representasi paket ujian dan konfigurasi penilaian."""

    __tablename__ = "exams"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    subject: Mapped[str | None] = mapped_column(String(120), nullable=True)
    total_questions: Mapped[int] = mapped_column(Integer, nullable=False)
    choices_count: Mapped[int] = mapped_column(Integer, default=5, nullable=False)
    correct_score: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    wrong_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    blank_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False
    )

    questions: Mapped[list["Question"]] = relationship(
        back_populates="exam",
        cascade="all, delete-orphan",
        order_by="Question.number",
    )
    submissions: Mapped[list["Submission"]] = relationship(
        back_populates="exam",
        cascade="all, delete-orphan",
        order_by="Submission.created_at.desc()",
    )


class Question(Base):
    """Definisi butir soal, kunci jawaban, bobot, dan rubrik (untuk fase esai)."""

    __tablename__ = "questions"
    __table_args__ = (UniqueConstraint("exam_id", "number", name="uq_exam_question_number"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    exam_id: Mapped[int] = mapped_column(
        ForeignKey("exams.id", ondelete="CASCADE"), nullable=False, index=True
    )
    number: Mapped[int] = mapped_column(Integer, nullable=False)
    question_type: Mapped[str] = mapped_column(
        String(32), default="multiple_choice", nullable=False
    )
    answer_key: Mapped[str] = mapped_column(String(500), nullable=False)
    rubric_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    weight: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)

    exam: Mapped["Exam"] = relationship(back_populates="questions")


class Submission(Base):
    """Lembar jawaban siswa beserta ringkasan hasil koreksi."""

    __tablename__ = "submissions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    exam_id: Mapped[int] = mapped_column(
        ForeignKey("exams.id", ondelete="CASCADE"), nullable=False, index=True
    )
    student_name: Mapped[str] = mapped_column(String(150), nullable=False)
    student_identifier: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_type: Mapped[str] = mapped_column(String(32), default="omr_image", nullable=False)
    original_file_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    overlay_file_path: Mapped[str | None] = mapped_column(String(500), nullable=True)

    total_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    max_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    percentage: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    correct_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    wrong_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    blank_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    needs_review: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="graded", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False
    )

    exam: Mapped["Exam"] = relationship(back_populates="submissions")
    results: Mapped[list["GradingResult"]] = relationship(
        back_populates="submission",
        cascade="all, delete-orphan",
        order_by="GradingResult.question_number",
    )


class GradingResult(Base):
    """Detail hasil koreksi per nomor soal pada satu lembar jawaban."""

    __tablename__ = "grading_results"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    submission_id: Mapped[int] = mapped_column(
        ForeignKey("submissions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    question_number: Mapped[int] = mapped_column(Integer, nullable=False)
    detected_answer: Mapped[str | None] = mapped_column(String(500), nullable=True)
    expected_answer: Mapped[str] = mapped_column(String(500), nullable=False)
    is_correct: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    score_awarded: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    confidence: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    needs_review: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    notes: Mapped[str | None] = mapped_column(String(300), nullable=True)

    submission: Mapped["Submission"] = relationship(back_populates="results")
