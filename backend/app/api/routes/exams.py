import uuid
from pathlib import Path
from typing import Annotated

import cv2
import numpy as np
from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.models.exam import Exam, GradingResult, Question, Submission
from app.schemas.exam import (
    DigitalSubmissionCreate,
    ExamCreate,
    ExamDetail,
    ExamSummary,
    ItemAnalysisStat,
    SubmissionDetail,
    SubmissionReviewRequest,
    SubmissionSummary,
)
from app.services.omr.layout import CHOICE_LETTERS, compute_sheet_layout, render_ljk_template
from app.services.omr.processor import read_omr_sheet, render_grading_overlay
from app.services.scoring.objective import (
    DetectedAnswer,
    ScoredItem,
    ScoringReport,
    grade_objective_questions,
)

router = APIRouter(tags=["exams-and-grading"])
DbSession = Annotated[Session, Depends(get_db)]


def _get_exam_or_404(db: Session, exam_id: int) -> Exam:
    exam = db.get(Exam, exam_id)
    if exam is None:
        raise HTTPException(status_code=404, detail="Ujian tidak ditemukan.")
    return exam


def _get_submission_or_404(db: Session, submission_id: int) -> Submission:
    submission = db.get(Submission, submission_id)
    if submission is None:
        raise HTTPException(status_code=404, detail="Lembar jawaban tidak ditemukan.")
    return submission


def _persist_submission(
    db: Session,
    exam_id: int,
    student_name: str,
    student_identifier: str | None,
    source_type: str,
    report: ScoringReport,
    original_file_path: str | None = None,
    overlay_file_path: str | None = None,
) -> Submission:
    submission = Submission(
        exam_id=exam_id,
        student_name=student_name.strip(),
        student_identifier=student_identifier.strip() if student_identifier else None,
        source_type=source_type,
        original_file_path=original_file_path,
        overlay_file_path=overlay_file_path,
        total_score=report.total_score,
        max_score=report.max_score,
        percentage=report.percentage,
        correct_count=report.correct_count,
        wrong_count=report.wrong_count,
        blank_count=report.blank_count,
        needs_review=report.needs_review,
        status="needs_review" if report.needs_review else "graded",
    )
    for item in report.items:
        submission.results.append(
            GradingResult(
                question_number=item.question_number,
                detected_answer=item.detected_answer,
                expected_answer=item.expected_answer,
                is_correct=item.is_correct,
                score_awarded=item.score_awarded,
                confidence=item.confidence,
                needs_review=item.needs_review,
                notes=item.notes,
            )
        )
    db.add(submission)
    db.commit()
    db.refresh(submission)
    return submission


@router.get("/exams", response_model=list[ExamSummary])
def list_exams(db: DbSession) -> list[Exam]:
    return db.query(Exam).order_by(Exam.created_at.desc()).all()


@router.post("/exams", response_model=ExamDetail, status_code=status.HTTP_201_CREATED)
def create_exam(payload: ExamCreate, db: DbSession) -> Exam:
    if len(payload.questions) != payload.total_questions:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Jumlah kunci soal ({len(payload.questions)}) harus sama dengan "
                f"total_questions ({payload.total_questions})."
            ),
        )

    allowed_choices = set(CHOICE_LETTERS[: payload.choices_count])
    for q in payload.questions:
        if q.number > payload.total_questions:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Nomor soal {q.number} melebihi "
                    f"total_questions ({payload.total_questions})."
                ),
            )
        if q.question_type == "multiple_choice" and q.answer_key not in allowed_choices:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Kunci soal #{q.number} ('{q.answer_key}') di luar opsi "
                    f"{sorted(allowed_choices)}."
                ),
            )

    exam = Exam(
        title=payload.title,
        subject=payload.subject,
        total_questions=payload.total_questions,
        choices_count=payload.choices_count,
        correct_score=payload.correct_score,
        wrong_score=payload.wrong_score,
        blank_score=payload.blank_score,
    )
    for q in payload.questions:
        exam.questions.append(
            Question(
                number=q.number,
                question_type=q.question_type,
                answer_key=q.answer_key,
                weight=q.weight,
                rubric_json=q.rubric_json,
            )
        )

    db.add(exam)
    db.commit()
    db.refresh(exam)
    return exam


@router.get("/exams/{exam_id}", response_model=ExamDetail)
def get_exam(exam_id: int, db: DbSession) -> Exam:
    return _get_exam_or_404(db, exam_id)


@router.get("/exams/{exam_id}/ljk-template")
def download_ljk_template(exam_id: int, db: DbSession) -> Response:
    exam = _get_exam_or_404(db, exam_id)
    sheet = render_ljk_template(
        title=exam.title,
        total_questions=exam.total_questions,
        choices_count=exam.choices_count,
        subject=exam.subject,
    )
    ok, encoded = cv2.imencode(".png", sheet)
    if not ok:
        raise HTTPException(status_code=500, detail="Gagal merender template LJK.")
    return Response(
        content=encoded.tobytes(),
        media_type="image/png",
        headers={"Content-Disposition": f'inline; filename="ljk-exam-{exam.id}.png"'},
    )


@router.post(
    "/exams/{exam_id}/submissions/digital",
    response_model=SubmissionDetail,
    status_code=status.HTTP_201_CREATED,
)
def grade_digital_submission(
    exam_id: int,
    payload: DigitalSubmissionCreate,
    db: DbSession,
) -> Submission:
    exam = _get_exam_or_404(db, exam_id)
    detected_map = {
        q_num: DetectedAnswer(question_number=q_num, detected_answer=ans, confidence=1.0)
        for q_num, ans in payload.answers.items()
    }
    report = grade_objective_questions(
        questions=exam.questions,
        detected_answers=detected_map,
        correct_score=exam.correct_score,
        wrong_score=exam.wrong_score,
        blank_score=exam.blank_score,
    )
    return _persist_submission(
        db=db,
        exam_id=exam.id,
        student_name=payload.student_name,
        student_identifier=payload.student_identifier,
        source_type="digital",
        report=report,
    )


@router.post(
    "/exams/{exam_id}/submissions/omr",
    response_model=SubmissionDetail,
    status_code=status.HTTP_201_CREATED,
)
async def grade_omr_submission(
    exam_id: int,
    student_name: Annotated[str, Form(min_length=1, max_length=150)],
    file: Annotated[UploadFile, File()],
    db: DbSession,
    student_identifier: Annotated[str | None, Form(max_length=64)] = None,
) -> Submission:
    exam = _get_exam_or_404(db, exam_id)
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="File gambar kosong.")

    np_buffer = np.frombuffer(raw_bytes, dtype=np.uint8)
    image_bgr = cv2.imdecode(np_buffer, cv2.IMREAD_COLOR)
    if image_bgr is None:
        raise HTTPException(
            status_code=400,
            detail="Format gambar tidak dikenali. Unggah file PNG, JPG, atau WebP.",
        )

    omr_output = read_omr_sheet(
        image_bgr=image_bgr,
        total_questions=exam.total_questions,
        choices_count=exam.choices_count,
    )
    report = grade_objective_questions(
        questions=exam.questions,
        detected_answers=omr_output.detected_answers,
        correct_score=exam.correct_score,
        wrong_score=exam.wrong_score,
        blank_score=exam.blank_score,
    )

    settings.uploads_dir.mkdir(parents=True, exist_ok=True)
    settings.overlays_dir.mkdir(parents=True, exist_ok=True)

    file_token = uuid.uuid4().hex[:12]
    suffix = Path(file.filename or "sheet.png").suffix.lower() or ".png"
    original_path = settings.uploads_dir / f"exam{exam.id}_{file_token}{suffix}"
    original_path.write_bytes(raw_bytes)

    overlay_img = render_grading_overlay(
        warped_bgr=omr_output.warped_color,
        layout=omr_output.layout,
        scored_items=report.items,
        total_score=report.total_score,
        max_score=report.max_score,
        percentage=report.percentage,
    )
    overlay_path = settings.overlays_dir / f"exam{exam.id}_{file_token}_overlay.png"
    cv2.imwrite(str(overlay_path), overlay_img)

    return _persist_submission(
        db=db,
        exam_id=exam.id,
        student_name=student_name,
        student_identifier=student_identifier,
        source_type="omr_image",
        report=report,
        original_file_path=str(original_path),
        overlay_file_path=str(overlay_path),
    )


@router.get("/exams/{exam_id}/submissions", response_model=list[SubmissionSummary])
def list_submissions(exam_id: int, db: DbSession) -> list[Submission]:
    _get_exam_or_404(db, exam_id)
    return (
        db.query(Submission)
        .filter(Submission.exam_id == exam_id)
        .order_by(Submission.created_at.desc())
        .all()
    )


@router.get("/exams/{exam_id}/analysis", response_model=list[ItemAnalysisStat])
def get_item_analysis(exam_id: int, db: DbSession) -> list[ItemAnalysisStat]:
    exam = _get_exam_or_404(db, exam_id)
    submissions = db.query(Submission).filter(Submission.exam_id == exam_id).all()
    total_attempts = len(submissions)

    correct_by_q: dict[int, int] = {q.number: 0 for q in exam.questions}
    for sub in submissions:
        for res in sub.results:
            if res.is_correct:
                correct_by_q[res.question_number] = correct_by_q.get(res.question_number, 0) + 1

    stats: list[ItemAnalysisStat] = []
    for q in sorted(exam.questions, key=lambda item: item.number):
        c_count = correct_by_q.get(q.number, 0)
        rate = round((c_count / total_attempts) * 100, 2) if total_attempts > 0 else 0.0
        stats.append(
            ItemAnalysisStat(
                question_number=q.number,
                answer_key=q.answer_key,
                total_attempts=total_attempts,
                correct_count=c_count,
                accuracy_rate=rate,
            )
        )
    return stats


@router.get("/submissions/{submission_id}", response_model=SubmissionDetail)
def get_submission(submission_id: int, db: DbSession) -> Submission:
    return _get_submission_or_404(db, submission_id)


@router.get("/submissions/{submission_id}/overlay")
def get_submission_overlay(submission_id: int, db: DbSession) -> FileResponse:
    submission = _get_submission_or_404(db, submission_id)
    if not submission.overlay_file_path or not Path(submission.overlay_file_path).exists():
        raise HTTPException(status_code=404, detail="Gambar overlay tidak tersedia.")
    return FileResponse(submission.overlay_file_path, media_type="image/png")


@router.patch("/submissions/{submission_id}/review", response_model=SubmissionDetail)
def review_submission(
    submission_id: int,
    payload: SubmissionReviewRequest,
    db: DbSession,
) -> Submission:
    submission = _get_submission_or_404(db, submission_id)
    exam = submission.exam

    override_map = {item.question_number: item.corrected_answer for item in payload.overrides}
    detected_map: dict[int, DetectedAnswer] = {}
    for res in submission.results:
        if res.question_number in override_map:
            new_ans = override_map[res.question_number]
            detected_map[res.question_number] = DetectedAnswer(
                question_number=res.question_number,
                detected_answer=new_ans,
                confidence=1.0,
                needs_review=False,
                notes="Diverifikasi manual oleh pengajar.",
            )
        else:
            detected_map[res.question_number] = DetectedAnswer(
                question_number=res.question_number,
                detected_answer=res.detected_answer,
                confidence=res.confidence,
                needs_review=False,
                notes=res.notes,
            )

    report = grade_objective_questions(
        questions=exam.questions,
        detected_answers=detected_map,
        correct_score=exam.correct_score,
        wrong_score=exam.wrong_score,
        blank_score=exam.blank_score,
    )

    submission.total_score = report.total_score
    submission.max_score = report.max_score
    submission.percentage = report.percentage
    submission.correct_count = report.correct_count
    submission.wrong_count = report.wrong_count
    submission.blank_count = report.blank_count
    submission.needs_review = report.needs_review
    submission.status = "reviewed"

    result_by_q = {r.question_number: r for r in submission.results}
    for item in report.items:
        target = result_by_q.get(item.question_number)
        if target is not None:
            target.detected_answer = item.detected_answer
            target.is_correct = item.is_correct
            target.score_awarded = item.score_awarded
            target.confidence = item.confidence
            target.needs_review = item.needs_review
            target.notes = item.notes

    if submission.original_file_path and Path(submission.original_file_path).exists():
        orig = cv2.imread(submission.original_file_path)
        if orig is not None:
            omr_read = read_omr_sheet(orig, exam.total_questions, exam.choices_count)
            layout = compute_sheet_layout(exam.total_questions, exam.choices_count)
            scored_items = [
                ScoredItem(
                    question_number=item.question_number,
                    detected_answer=item.detected_answer,
                    expected_answer=item.expected_answer,
                    is_correct=item.is_correct,
                    score_awarded=item.score_awarded,
                    confidence=item.confidence,
                    needs_review=item.needs_review,
                    notes=item.notes,
                )
                for item in report.items
            ]
            overlay = render_grading_overlay(
                warped_bgr=omr_read.warped_color,
                layout=layout,
                scored_items=scored_items,
                total_score=report.total_score,
                max_score=report.max_score,
                percentage=report.percentage,
            )
            if submission.overlay_file_path:
                cv2.imwrite(submission.overlay_file_path, overlay)

    db.commit()
    db.refresh(submission)
    return submission
