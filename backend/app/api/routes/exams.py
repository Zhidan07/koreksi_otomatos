import uuid
from pathlib import Path
from typing import Annotated

import cv2
import numpy as np
from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session, joinedload

from app.core.config import settings, update_runtime_gemini_config
from app.core.database import get_db
from app.models.exam import Exam, GradingResult, Question, Student, Submission
from app.schemas.exam import (
    AIConfigUpdate,
    BatchGradingResponse,
    DigitalSubmissionCreate,
    ExamCreate,
    ExamDetail,
    ExamQuestionsUpdate,
    ExamSummary,
    ItemAnalysisStat,
    StudentOut,
    SubmissionDetail,
    SubmissionReviewRequest,
    SubmissionSummary,
)
from app.services.ai_grader.analyzer import (
    _split_tall_stitched_pages,
    analyze_submission_with_ai,
    build_local_diagnostic,
    extract_identity_from_header_image,
    grade_full_sheet_with_ai,
)
from app.services.omr.batch_helper import (
    build_gradebook_csv,
    build_gradebook_xlsx,
    extract_sheets_from_upload_bytes,
    extract_text_from_pdf,
    stitch_pages_vertically,
)
from app.services.omr.layout import CHOICE_LETTERS, render_ljk_template
from app.services.omr.processor import OMRReadOutput, read_answer_sheet, render_grading_overlay
from app.services.omr.question_sheet_parser import parse_question_sheet_text
from app.services.scoring.objective import (
    DetectedAnswer,
    ScoredItem,
    ScoringReport,
    grade_objective_questions,
)
from app.services.students.matcher import (
    class_codes_match,
    extract_candidate_name_from_filename,
    format_roster_for_ai,
    match_student_in_db,
)
from app.services.teacher_auth import CurrentTeacher

router = APIRouter(tags=["exams-and-grading"])
DbSession = Annotated[Session, Depends(get_db)]


def _get_exam_or_404(db: Session, exam_id: int, teacher_id: int) -> Exam:
    exam = db.get(Exam, exam_id)
    if exam is None or exam.teacher_id != teacher_id:
        raise HTTPException(status_code=404, detail="Ujian tidak ditemukan.")
    return exam


def compute_paket_a_weights(question_types: list[str]) -> dict[str, float]:
    """Menghitung bobot tipe soal agar skor maksimal tepat 100 (Paket A 60:15:25)."""
    n_mc = sum(1 for t in question_types if t == "multiple_choice")
    n_short = sum(1 for t in question_types if t == "short_answer")
    n_essay = sum(1 for t in question_types if t == "essay")

    # Standar 30 PG + 5 Isian + 5 Esai -> tepat bulat PG=2, Isian=3, Esai=5 (Total 100)
    if n_mc == 30 and n_short == 5 and n_essay == 5:
        return {"multiple_choice": 2.0, "short_answer": 3.0, "essay": 5.0}

    raw_shares = {
        "multiple_choice": 60.0 if n_mc > 0 else 0.0,
        "short_answer": 15.0 if n_short > 0 else 0.0,
        "essay": 25.0 if n_essay > 0 else 0.0,
    }
    active_total = sum(raw_shares.values()) or 100.0
    counts = {"multiple_choice": n_mc, "short_answer": n_short, "essay": n_essay}
    weights: dict[str, float] = {}
    for q_type, cnt in counts.items():
        if cnt > 0:
            section_points = (raw_shares[q_type] / active_total) * 100.0
            weights[q_type] = round(section_points / cnt, 4)
        else:
            weights[q_type] = 1.0
    return weights


def _omr_mc_count(exam: Exam) -> int:
    mc = sum(1 for q in exam.questions if q.question_type == "multiple_choice")
    return mc if mc > 0 else exam.total_questions


def _get_submission_or_404(db: Session, submission_id: int, teacher_id: int) -> Submission:
    submission = db.get(Submission, submission_id)
    if submission is None or submission.exam is None or submission.exam.teacher_id != teacher_id:
        raise HTTPException(status_code=404, detail="Lembar jawaban tidak ditemukan.")
    return submission


def _check_upload_size(raw_bytes: bytes) -> None:
    max_bytes = settings.max_upload_mb * 1024 * 1024
    if len(raw_bytes) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"Ukuran berkas melebihi batas maksimum {settings.max_upload_mb} MB.",
        )


def _roster_for_exam(db: Session, exam: Exam) -> list[Student]:
    """Daftar siswa yang boleh dicocokkan: hanya kelas paket ujian bila sudah ditetapkan."""
    all_students = db.query(Student).order_by(Student.full_name.asc()).all()
    if not exam.target_class:
        return all_students
    scoped = [s for s in all_students if class_codes_match(s.class_name, exam.target_class)]
    # Jangan kunci pencocokan bila kelas ujian belum punya siswa terdaftar sama sekali.
    return scoped or all_students


def _compute_missing_students(db: Session, exam: Exam) -> list[Student]:
    roster = _roster_for_exam(db, exam)
    if not roster:
        return []

    submitted_ids = {
        row[0]
        for row in db.query(Submission.student_id)
        .filter(Submission.exam_id == exam.id, Submission.student_id.isnot(None))
        .all()
    }
    submitted_names = {
        row[0].strip().lower()
        for row in db.query(Submission.student_name).filter(Submission.exam_id == exam.id).all()
        if row[0]
    }
    return [
        s
        for s in roster
        if s.id not in submitted_ids and s.full_name.strip().lower() not in submitted_names
    ]


def _encode_bgr_jpeg_bytes(
    img_bgr: np.ndarray,
    max_width: int = 1350,
    quality: int = 82,
) -> bytes | None:
    """Mengompresi gambar lembar ke JPEG ringkas agar muat & cepat dimuat dari DB."""
    if img_bgr is None or img_bgr.size == 0:
        return None
    h, w = img_bgr.shape[:2]
    resized = img_bgr
    if w > max_width:
        scale = max_width / float(w)
        resized = cv2.resize(
            img_bgr,
            (max_width, max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    ok, encoded = cv2.imencode(".jpg", resized, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    return encoded.tobytes() if ok else None


def _sniff_image_mime(raw: bytes) -> str:
    if raw.startswith(b"\x89PNG"):
        return "image/png"
    if raw.startswith(b"RIFF") and b"WEBP" in raw[:16]:
        return "image/webp"
    return "image/jpeg"


def _persist_submission(
    db: Session,
    exam: Exam,
    student_name: str,
    student_identifier: str | None,
    source_type: str,
    report: ScoringReport,
    student_id: int | None = None,
    class_name: str | None = None,
    extracted_name: str | None = None,
    name_match_score: float = 1.0,
    force_review: bool = False,
    original_file_path: str | None = None,
    overlay_file_path: str | None = None,
    original_image_data: bytes | None = None,
    overlay_image_data: bytes | None = None,
    prebuilt_ai_analysis: dict | None = None,
) -> Submission:
    needs_review = report.needs_review or force_review
    submission = Submission(
        exam_id=exam.id,
        student_id=student_id,
        student_name=student_name.strip(),
        student_identifier=student_identifier.strip() if student_identifier else None,
        class_name=class_name.strip() if class_name else exam.target_class,
        extracted_name=extracted_name,
        name_match_score=name_match_score,
        source_type=source_type,
        original_file_path=original_file_path,
        overlay_file_path=overlay_file_path,
        original_image_data=original_image_data,
        overlay_image_data=overlay_image_data,
        total_score=report.total_score,
        max_score=report.max_score,
        percentage=report.percentage,
        correct_count=report.correct_count,
        wrong_count=report.wrong_count,
        blank_count=report.blank_count,
        needs_review=needs_review,
        status="needs_review" if needs_review else "graded",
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
    submission.ai_analysis_json = prebuilt_ai_analysis or build_local_diagnostic(
        exam, submission
    )
    db.add(submission)
    db.commit()
    db.refresh(submission)
    return submission


def _merge_pg_with_omr(
    ai_map: dict[int, DetectedAnswer],
    omr_output: OMRReadOutput | None,
) -> dict[int, DetectedAnswer]:
    """Menggabungkan hasil AI Vision dan pembacaan OMR/Tabel PG secara aman & saling cek."""
    if omr_output is None:
        return ai_map

    merged = dict(ai_map)
    if omr_output.aligned_with_markers:
        for q_num, omr_det in omr_output.detected_answers.items():
            if omr_det.detected_answer is not None and not omr_det.needs_review:
                merged[q_num] = omr_det
        return merged

    if omr_output.variant != "table":
        return merged

    for q_num, omr_det in omr_output.detected_answers.items():
        ai_det = merged.get(q_num)
        if ai_det is None:
            merged[q_num] = omr_det
            continue

        ai_ans = ai_det.detected_answer
        omr_ans = omr_det.detected_answer
        omr_confident = (
            omr_ans not in (None, "MULTIPLE") and not omr_det.needs_review
        )

        # Sepakat antara AI dan OMR Tabel -> tingkatkan keyakinan & pastikan tidak ragu
        if ai_ans == omr_ans:
            if ai_ans is not None:
                merged[q_num] = DetectedAnswer(
                    question_number=q_num,
                    detected_answer=ai_ans,
                    confidence=round(max(ai_det.confidence, omr_det.confidence), 4),
                    needs_review=False,
                    notes=ai_det.notes,
                )
            continue

        # AI gagal melihat silang tipis (None), tetapi OMR Tabel yakin melihat tanda
        if ai_ans is None and omr_ans not in (None, "MULTIPLE"):
            if omr_confident:
                merged[q_num] = DetectedAnswer(
                    question_number=q_num,
                    detected_answer=omr_ans,
                    confidence=omr_det.confidence,
                    needs_review=omr_det.confidence < 0.90,
                    notes="Terbaca OMR Tabel (tanda silang tipis pada scan).",
                )
            elif omr_det.confidence >= 0.70:
                merged[q_num] = DetectedAnswer(
                    question_number=q_num,
                    detected_answer=omr_ans,
                    confidence=omr_det.confidence,
                    needs_review=True,
                    notes="Kemungkinan pilihan terbaca OMR Tabel; mohon cek manual.",
                )
            continue

        # OMR Tabel yakin sel ini kosong, sementara AI membaca suatu huruf -> tandai perlu cek
        if omr_ans is None and not omr_det.needs_review and ai_ans is not None:
            merged[q_num] = DetectedAnswer(
                question_number=q_num,
                detected_answer=ai_ans,
                confidence=min(ai_det.confidence, 0.70),
                needs_review=True,
                notes=f"AI membaca {ai_ans}, namun kotak pada OMR Tabel tampak kosong — mohon cek.",
            )
            continue

        # Keduanya membaca huruf berbeda -> utamakan OMR jika sangat yakin, tetap tandai Perlu Cek
        if omr_confident and ai_ans is not None:
            merged[q_num] = DetectedAnswer(
                question_number=q_num,
                detected_answer=omr_ans,
                confidence=round(min(omr_det.confidence, 0.72), 4),
                needs_review=True,
                notes=(
                    f"Perbedaan baca: OMR Tabel ({omr_ans}) vs AI ({ai_ans}) — mohon verifikasi."
                ),
            )
        elif ai_ans is not None and omr_ans not in (None, "MULTIPLE"):
            merged[q_num] = DetectedAnswer(
                question_number=q_num,
                detected_answer=ai_ans,
                confidence=round(min(ai_det.confidence, 0.74), 4),
                needs_review=True,
                notes=f"AI membaca {ai_ans}, OMR Tabel ragu ({omr_ans}) — mohon verifikasi.",
            )

    return merged


async def _process_single_omr_image(
    db: Session,
    exam: Exam,
    roster: list[Student],
    image_bgr: np.ndarray,
    raw_bytes: bytes,
    filename_label: str,
    suffix: str,
    manual_name: str | None = None,
    manual_identifier: str | None = None,
    extra_pages_bgr: list[np.ndarray] | None = None,
) -> Submission:
    roster_names = format_roster_for_ai(roster, preferred_class=exam.target_class)
    has_non_mc = any(q.question_type != "multiple_choice" for q in exam.questions)
    omr_output = (
        read_answer_sheet(
            image_bgr=image_bgr,
            total_questions=_omr_mc_count(exam),
            choices_count=exam.choices_count,
        )
        if _omr_mc_count(exam) > 0 and exam.grading_mode != "ai_vision"
        else None
    )
    # Template bulatan OMR maupun LJK tabel cetak (tanda coretan pada huruf)
    # sama-sama sudah terbaca andal, jadi tidak perlu menebak lewat AI.
    has_reliable_answers = bool(
        omr_output is not None
        and (omr_output.aligned_with_markers or omr_output.variant == "table")
    )

    use_ai_vision = exam.grading_mode == "ai_vision" or (
        (has_non_mc or not has_reliable_answers) and bool(settings.gemini_api_key)
    )
    all_pages_bgr = [image_bgr, *(extra_pages_bgr or [])]
    pg_zoom_crops = (
        [omr_output.table_crop_bgr]
        if omr_output is not None and omr_output.table_crop_bgr is not None
        else None
    )

    try:
        ai_sheet_result = (
            await grade_full_sheet_with_ai(
                exam,
                all_pages_bgr,
                roster_names=roster_names,
                raise_on_error=(exam.grading_mode == "ai_vision"),
                pg_zoom_crops=pg_zoom_crops,
            )
            if use_ai_vision
            else None
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Koreksi AI (mode ai_vision) gagal: {exc}",
        ) from exc

    # Mode ai_vision tidak punya jalur cadangan OMR: bila koreksi AI gagal, jangan pernah
    # menyimpan lembar sebagai jawaban kosong bernilai 0 — hentikan dengan error 502 yang jelas.
    if exam.grading_mode == "ai_vision" and ai_sheet_result is None:
        if not settings.gemini_api_key:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=(
                    "Koreksi AI (mode ai_vision) membutuhkan Gemini, tetapi GEMINI_API_KEY "
                    "belum dikonfigurasi. Lembar tidak dinilai (bukan 0): atur API key Gemini "
                    "di menu Pengaturan AI lalu unggah ulang lembar ini."
                ),
            )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=(
                "Koreksi AI (mode ai_vision) gagal: layanan Gemini tidak merespons atau "
                "mengembalikan hasil yang tidak valid (kuota, timeout, atau gangguan "
                "jaringan). Lembar tidak dinilai (bukan 0): cek Status AI lalu unggah ulang."
            ),
        )

    if ai_sheet_result is not None:
        ai_identity, raw_ai_map, ai_diag = ai_sheet_result
        detected_answers_map = _merge_pg_with_omr(raw_ai_map, omr_output)
    elif omr_output is not None:
        ai_identity = None
        detected_answers_map = omr_output.detected_answers
        ai_diag = None
    else:
        ai_identity = None
        detected_answers_map = {}
        ai_diag = None

    report = grade_objective_questions(
        questions=exam.questions,
        detected_answers=detected_answers_map,
        correct_score=exam.correct_score,
        wrong_score=exam.wrong_score,
        blank_score=exam.blank_score,
        arabic_mode=exam.arabic_mode,
    )

    # Resolusi identitas siswa: input manual -> AI Vision/Header -> nama berkas -> DB fuzzy match
    raw_name = manual_name.strip() if manual_name and manual_name.strip() else None
    raw_nis = (
        manual_identifier.strip()
        if manual_identifier and manual_identifier.strip()
        else None
    )
    # Kelas paket ujian bersifat mengikat: kelas yang terbaca dari lembar tidak boleh
    # menggantinya, karena seluruh siswa ujian ini memang dari kelas tersebut.
    raw_class: str | None = exam.target_class

    if not raw_name and ai_identity is not None:
        raw_name = ai_identity.student_name
        raw_nis = raw_nis or ai_identity.student_identifier
        if not exam.target_class:
            raw_class = ai_identity.class_name or raw_class

    if not raw_name and omr_output is not None:
        extracted_id = await extract_identity_from_header_image(
            warped_bgr=omr_output.warped_color,
            roster_names=roster_names,
            expected_class=exam.target_class,
            header_box=omr_output.header_box,
        )
        if extracted_id is not None:
            raw_name = extracted_id.student_name
            raw_nis = raw_nis or extracted_id.student_identifier
            if not exam.target_class:
                raw_class = extracted_id.class_name or raw_class

    if not raw_name:
        raw_name = extract_candidate_name_from_filename(filename_label)

    match = match_student_in_db(
        candidates=roster,
        raw_name=raw_name,
        raw_identifier=raw_nis,
        preferred_class=exam.target_class,
    )

    matched_student = match.student
    if matched_student is not None:
        final_name = matched_student.full_name
        final_nis = matched_student.student_identifier or raw_nis
        final_class = exam.target_class or matched_student.class_name or raw_class
        match_score = match.score
        force_review = not match.is_confident and not bool(manual_name)
    elif manual_name and manual_name.strip():
        final_name = manual_name.strip()
        final_nis = raw_nis
        final_class = exam.target_class or raw_class
        match_score = 1.0
        force_review = False
    else:
        final_name = raw_name or f"Belum Dikenali ({Path(filename_label).stem[:24]})"
        final_nis = raw_nis
        final_class = exam.target_class or raw_class
        match_score = match.score
        force_review = True

    settings.uploads_dir.mkdir(parents=True, exist_ok=True)
    settings.overlays_dir.mkdir(parents=True, exist_ok=True)

    file_token = uuid.uuid4().hex[:12]
    if len(all_pages_bgr) > 1:
        stitched_bgr = stitch_pages_vertically(all_pages_bgr)
        original_path = settings.uploads_dir / f"exam{exam.id}_{file_token}.jpg"
        cv2.imwrite(str(original_path), stitched_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
    else:
        stitched_bgr = image_bgr
        original_path = settings.uploads_dir / f"exam{exam.id}_{file_token}{suffix}"
        original_path.write_bytes(raw_bytes)

    overlay_path = settings.overlays_dir / f"exam{exam.id}_{file_token}_overlay.png"
    if omr_output is not None and (has_reliable_answers or ai_sheet_result is None):
        overlay_img = render_grading_overlay(
            warped_bgr=omr_output.warped_color,
            layout=omr_output.layout,
            scored_items=report.items,
            total_score=report.total_score,
            max_score=report.max_score,
            percentage=report.percentage,
            regions=omr_output.regions,
        )
        if extra_pages_bgr:
            overlay_img = stitch_pages_vertically([overlay_img, *extra_pages_bgr])
        cv2.imwrite(str(overlay_path), overlay_img)
    else:
        # Untuk mode lembar bebas AI Vision (pondok/esai), simpan pratinjau seluruh halaman
        overlay_img = stitched_bgr
        cv2.imwrite(str(overlay_path), overlay_img)

    original_blob = _encode_bgr_jpeg_bytes(stitched_bgr, max_width=1450, quality=84)
    overlay_blob = _encode_bgr_jpeg_bytes(overlay_img, max_width=1350, quality=82)

    return _persist_submission(
        db=db,
        exam=exam,
        student_id=matched_student.id if matched_student else None,
        student_name=final_name,
        student_identifier=final_nis,
        class_name=final_class,
        extracted_name=raw_name,
        name_match_score=match_score,
        force_review=force_review,
        source_type="ai_vision" if exam.grading_mode == "ai_vision" else "omr_image",
        report=report,
        original_file_path=str(original_path),
        overlay_file_path=str(overlay_path),
        original_image_data=original_blob,
        overlay_image_data=overlay_blob,
        prebuilt_ai_analysis=ai_diag,
    )


@router.get("/exams", response_model=list[ExamSummary])
def list_exams(db: DbSession, teacher: CurrentTeacher) -> list[Exam]:
    return (
        db.query(Exam)
        .options(joinedload(Exam.questions))
        .filter(Exam.teacher_id == teacher.id)
        .order_by(Exam.created_at.desc())
        .all()
    )


@router.post("/exams", response_model=ExamDetail, status_code=status.HTTP_201_CREATED)
def create_exam(payload: ExamCreate, db: DbSession, teacher: CurrentTeacher) -> Exam:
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
        teacher_id=teacher.id,
        title=payload.title.strip(),
        subject=payload.subject.strip() if payload.subject else None,
        target_class=payload.target_class.strip() if payload.target_class else None,
        grading_mode=payload.grading_mode,
        arabic_mode=payload.arabic_mode,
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
def get_exam(exam_id: int, db: DbSession, teacher: CurrentTeacher) -> Exam:
    return _get_exam_or_404(db, exam_id, teacher.id)


@router.put("/exams/{exam_id}/questions", response_model=ExamDetail)
def update_exam_questions(
    exam_id: int,
    payload: ExamQuestionsUpdate,
    db: DbSession,
    teacher: CurrentTeacher,
) -> Exam:
    """Memperbarui kunci jawaban ujian dan menghitung ulang lembar jawaban yang ada."""
    exam = _get_exam_or_404(db, exam_id, teacher.id)
    total_q = len(payload.questions)
    allowed_choices = set(CHOICE_LETTERS[: payload.choices_count])

    for idx, q in enumerate(payload.questions, start=1):
        if q.number != idx:
            raise HTTPException(
                status_code=400,
                detail=f"Nomor soal harus berurutan 1 s.d. {total_q} (ditemukan #{q.number}).",
            )
        if q.question_type == "multiple_choice" and q.answer_key not in allowed_choices:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Kunci soal #{q.number} ('{q.answer_key}') di luar opsi "
                    f"{sorted(allowed_choices)}."
                ),
            )

    new_mc_count = sum(1 for q in payload.questions if q.question_type == "multiple_choice")
    layout_changed = (
        _omr_mc_count(exam) != (new_mc_count or total_q)
        or exam.choices_count != payload.choices_count
    )
    exam.total_questions = total_q
    exam.choices_count = payload.choices_count
    exam.correct_score = payload.correct_score
    if payload.grading_mode:
        exam.grading_mode = payload.grading_mode
    if payload.arabic_mode:
        exam.arabic_mode = payload.arabic_mode

    exam.questions.clear()
    db.flush()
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
    db.flush()

    # Hitung ulang semua submission yang sudah ada agar nilai & analisis butir soal akurat
    for sub in exam.submissions:
        warped_bgr: np.ndarray | None = None
        sheet_read = None
        if (
            layout_changed
            and sub.source_type == "omr_image"
            and sub.original_file_path
            and Path(sub.original_file_path).exists()
        ):
            orig = cv2.imread(sub.original_file_path)
            if orig is not None:
                sheet_read = read_answer_sheet(
                    orig, _omr_mc_count(exam), exam.choices_count
                )
                detected_map = sheet_read.detected_answers
                warped_bgr = sheet_read.warped_color
            else:
                detected_map = {
                    r.question_number: DetectedAnswer(
                        r.question_number, r.detected_answer, r.confidence, r.needs_review, r.notes
                    )
                    for r in sub.results
                }
        else:
            detected_map = {
                r.question_number: DetectedAnswer(
                    r.question_number, r.detected_answer, r.confidence, r.needs_review, r.notes
                )
                for r in sub.results
            }

        report = grade_objective_questions(
            questions=exam.questions,
            detected_answers=detected_map,
            correct_score=exam.correct_score,
            wrong_score=exam.wrong_score,
            blank_score=exam.blank_score,
            arabic_mode=exam.arabic_mode,
        )
        sub.total_score = report.total_score
        sub.max_score = report.max_score
        sub.percentage = report.percentage
        sub.correct_count = report.correct_count
        sub.wrong_count = report.wrong_count
        sub.blank_count = report.blank_count
        low_name_match = sub.name_match_score < 0.80 and sub.student_id is None
        sub.needs_review = report.needs_review or low_name_match

        sub.results.clear()
        db.flush()
        for item in report.items:
            sub.results.append(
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

        if (
            sub.source_type == "omr_image"
            and sub.original_file_path
            and Path(sub.original_file_path).exists()
            and sub.overlay_file_path
        ):
            if warped_bgr is None:
                orig = cv2.imread(sub.original_file_path)
                if orig is not None:
                    sheet_read = read_answer_sheet(
                        orig, _omr_mc_count(exam), exam.choices_count
                    )
                    warped_bgr = sheet_read.warped_color
            if warped_bgr is not None:
                overlay = render_grading_overlay(
                    warped_bgr=warped_bgr,
                    layout=sheet_read.layout if sheet_read is not None else None,
                    scored_items=[
                        ScoredItem(
                            question_number=it.question_number,
                            detected_answer=it.detected_answer,
                            expected_answer=it.expected_answer,
                            is_correct=it.is_correct,
                            score_awarded=it.score_awarded,
                            confidence=it.confidence,
                            needs_review=it.needs_review,
                            notes=it.notes,
                        )
                        for it in report.items
                    ],
                    total_score=report.total_score,
                    max_score=report.max_score,
                    percentage=report.percentage,
                    regions=sheet_read.regions if sheet_read is not None else None,
                )
                cv2.imwrite(sub.overlay_file_path, overlay)

        existing_ai = sub.ai_analysis_json if isinstance(sub.ai_analysis_json, dict) else {}
        if str(existing_ai.get("provider_used", "")).startswith("gemini:"):
            updated_ai = dict(existing_ai)
            updated_ai["mastery_level"] = build_local_diagnostic(exam, sub)["mastery_level"]
            sub.ai_analysis_json = updated_ai
        else:
            sub.ai_analysis_json = build_local_diagnostic(exam, sub)

    db.commit()
    db.refresh(exam)
    return exam


def _unlink_paths(file_paths: list[str]) -> None:
    for raw_path in file_paths:
        try:
            Path(raw_path).unlink(missing_ok=True)
        except OSError:
            pass


@router.delete("/exams/{exam_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_exam(exam_id: int, db: DbSession, teacher: CurrentTeacher) -> Response:
    """Menghapus paket ujian beserta seluruh soal, hasil koreksi, dan berkas terkait."""
    exam = _get_exam_or_404(db, exam_id, teacher.id)

    file_paths: list[str] = []
    if exam.question_sheet_path:
        file_paths.append(exam.question_sheet_path)
    for sub in exam.submissions:
        if sub.original_file_path:
            file_paths.append(sub.original_file_path)
        if sub.overlay_file_path:
            file_paths.append(sub.overlay_file_path)

    db.delete(exam)
    db.commit()
    _unlink_paths(file_paths)

    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/exams/{exam_id}/ljk-template")
def download_ljk_template(exam_id: int, db: DbSession, teacher: CurrentTeacher) -> Response:
    exam = _get_exam_or_404(db, exam_id, teacher.id)
    sheet = render_ljk_template(
        title=exam.title,
        total_questions=_omr_mc_count(exam),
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
    teacher: CurrentTeacher,
) -> Submission:
    exam = _get_exam_or_404(db, exam_id, teacher.id)
    roster = _roster_for_exam(db, exam)
    match = match_student_in_db(
        candidates=roster,
        raw_name=payload.student_name,
        raw_identifier=payload.student_identifier,
        preferred_class=exam.target_class,
    )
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
        arabic_mode=exam.arabic_mode,
    )
    stu = match.student
    return _persist_submission(
        db=db,
        exam=exam,
        student_id=stu.id if stu and match.is_confident else None,
        student_name=stu.full_name if stu and match.is_confident else payload.student_name,
        student_identifier=(
            stu.student_identifier if stu and match.is_confident else payload.student_identifier
        ),
        class_name=stu.class_name if stu and match.is_confident else exam.target_class,
        extracted_name=payload.student_name,
        name_match_score=match.score if stu else 1.0,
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
    file: Annotated[UploadFile, File()],
    db: DbSession,
    teacher: CurrentTeacher,
    student_name: Annotated[str | None, Form(max_length=150)] = None,
    student_identifier: Annotated[str | None, Form(max_length=64)] = None,
) -> Submission:
    exam = _get_exam_or_404(db, exam_id, teacher.id)
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="File gambar kosong.")
    _check_upload_size(raw_bytes)

    try:
        sheets = extract_sheets_from_upload_bytes(raw_bytes, file.filename or "sheet.png")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    roster = _roster_for_exam(db, exam)
    label, img_bgr, sheet_bytes, suffix = sheets[0]
    extra_pages = [p_bgr for _, p_bgr, _, _ in sheets[1:]]
    return await _process_single_omr_image(
        db=db,
        exam=exam,
        roster=roster,
        image_bgr=img_bgr,
        raw_bytes=sheet_bytes,
        filename_label=file.filename or label,
        suffix=suffix,
        manual_name=student_name,
        manual_identifier=student_identifier,
        extra_pages_bgr=extra_pages,
    )


@router.post(
    "/exams/{exam_id}/submissions/batch-omr",
    response_model=BatchGradingResponse,
    status_code=status.HTTP_201_CREATED,
)
async def grade_batch_omr_submissions(
    exam_id: int,
    files: Annotated[list[UploadFile], File()],
    db: DbSession,
    teacher: CurrentTeacher,
    pdf_mode: Annotated[str, Form()] = "auto",
    page_start: Annotated[int, Form()] = 0,
    page_limit: Annotated[int, Form()] = 0,
) -> BatchGradingResponse:
    """Mengoreksi puluhan gambar LJK atau PDF multi-halaman sekaligus & mencocokkan nama siswa.

    `page_start` (1-based) & `page_limit` opsional: dipakai klien untuk mengirim PDF
    kelas besar beberapa halaman per permintaan agar tidak kehabisan waktu/memori.
    """
    exam = _get_exam_or_404(db, exam_id, teacher.id)
    if not files:
        raise HTTPException(status_code=400, detail="Pilih minimal satu berkas gambar atau PDF.")

    roster = _roster_for_exam(db, exam)
    graded_list: list[Submission] = []
    has_non_mc = any(q.question_type != "multiple_choice" for q in exam.questions)
    normalized_pdf_mode = pdf_mode.strip().lower()

    sliced_pdf_pages = page_limit > 0
    extracted_per_file: list[tuple[str, list[tuple[str, np.ndarray, bytes, str]]]] = []
    for upload in files:
        raw_bytes = await upload.read()
        if not raw_bytes:
            continue
        _check_upload_size(raw_bytes)

        orig_filename = upload.filename or "batch_sheet.png"
        try:
            sheets = extract_sheets_from_upload_bytes(
                raw_bytes=raw_bytes,
                filename=orig_filename,
                page_start=max(0, page_start - 1),
                page_limit=page_limit or None,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if sheets:
            extracted_per_file.append((orig_filename, sheets))

    if not extracted_per_file:
        raise HTTPException(status_code=400, detail="Tidak ada halaman LJK yang dapat diproses.")

    # Ratakan semua halaman bila mode menggabungkan seluruh file (1 folder siswa) atau tiap 2 hal
    all_flat_sheets = [item for _, file_sheets in extracted_per_file for item in file_sheets]
    all_single_image_files = (
        len(extracted_per_file) > 1
        and all(len(s_list) == 1 for _, s_list in extracted_per_file)
    )
    auto_combine_folder_images = (
        normalized_pdf_mode == "auto"
        and (has_non_mc or exam.grading_mode == "ai_vision")
        and all_single_image_files
        and 2 <= len(all_flat_sheets) <= 4
    )

    if normalized_pdf_mode == "single_student" or auto_combine_folder_images:
        _, first_bgr, first_bytes, first_suffix = all_flat_sheets[0]
        extra_pages = [p_bgr for _, p_bgr, _, _ in all_flat_sheets[1:]]
        sub = await _process_single_omr_image(
            db=db,
            exam=exam,
            roster=roster,
            image_bgr=first_bgr,
            raw_bytes=first_bytes,
            filename_label=extracted_per_file[0][0],
            suffix=first_suffix,
            extra_pages_bgr=extra_pages,
        )
        graded_list.append(sub)
    elif normalized_pdf_mode == "per_2_pages":
        for idx in range(0, len(all_flat_sheets), 2):
            pair = all_flat_sheets[idx : idx + 2]
            label, first_bgr, first_bytes, first_suffix = pair[0]
            extra_pages = [p_bgr for _, p_bgr, _, _ in pair[1:]]
            sub = await _process_single_omr_image(
                db=db,
                exam=exam,
                roster=roster,
                image_bgr=first_bgr,
                raw_bytes=first_bytes,
                filename_label=label,
                suffix=first_suffix,
                extra_pages_bgr=extra_pages,
            )
            graded_list.append(sub)
    else:
        for orig_filename, sheets in extracted_per_file:
            combine_pdf_as_one_student = (
                not sliced_pdf_pages
                and len(sheets) > 1
                and (
                    normalized_pdf_mode == "per_file"
                    or (
                        normalized_pdf_mode == "auto"
                        and (has_non_mc or exam.grading_mode == "ai_vision")
                        and len(sheets) <= 4
                    )
                )
            )

            if combine_pdf_as_one_student:
                _, first_bgr, first_bytes, first_suffix = sheets[0]
                extra_pages = [p_bgr for _, p_bgr, _, _ in sheets[1:]]
                sub = await _process_single_omr_image(
                    db=db,
                    exam=exam,
                    roster=roster,
                    image_bgr=first_bgr,
                    raw_bytes=first_bytes,
                    filename_label=orig_filename,
                    suffix=first_suffix,
                    extra_pages_bgr=extra_pages,
                )
                graded_list.append(sub)
            else:
                for label, img_bgr, sheet_bytes, suffix in sheets:
                    sub = await _process_single_omr_image(
                        db=db,
                        exam=exam,
                        roster=roster,
                        image_bgr=img_bgr,
                        raw_bytes=sheet_bytes,
                        filename_label=label,
                        suffix=suffix,
                    )
                    graded_list.append(sub)

    if not graded_list:
        raise HTTPException(status_code=400, detail="Tidak ada halaman LJK yang dapat diproses.")

    auto_matched = sum(1 for s in graded_list if s.student_id is not None)
    review_cnt = sum(1 for s in graded_list if s.needs_review)
    return BatchGradingResponse(
        processed_count=len(graded_list),
        auto_matched_count=auto_matched,
        needs_review_count=review_cnt,
        submissions=graded_list,
    )


@router.get("/exams/{exam_id}/submissions", response_model=list[SubmissionSummary])
def list_submissions(
    exam_id: int, db: DbSession, teacher: CurrentTeacher
) -> list[Submission]:
    _get_exam_or_404(db, exam_id, teacher.id)
    return (
        db.query(Submission)
        .filter(Submission.exam_id == exam_id)
        .order_by(Submission.created_at.desc())
        .all()
    )


@router.get("/exams/{exam_id}/missing-students", response_model=list[StudentOut])
def get_missing_students(
    exam_id: int, db: DbSession, teacher: CurrentTeacher
) -> list[Student]:
    exam = _get_exam_or_404(db, exam_id, teacher.id)
    return _compute_missing_students(db, exam)


@router.get("/exams/{exam_id}/export/csv")
def export_exam_csv(exam_id: int, db: DbSession, teacher: CurrentTeacher) -> Response:
    exam = _get_exam_or_404(db, exam_id, teacher.id)
    subs = (
        db.query(Submission)
        .options(joinedload(Submission.results))
        .filter(Submission.exam_id == exam_id)
        .order_by(Submission.student_name.asc())
        .all()
    )
    missing = _compute_missing_students(db, exam)
    csv_bytes = build_gradebook_csv(exam, subs, missing)
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="nilai-exam-{exam.id}.csv"'},
    )


@router.get("/exams/{exam_id}/export/xlsx")
def export_exam_xlsx(exam_id: int, db: DbSession, teacher: CurrentTeacher) -> Response:
    exam = _get_exam_or_404(db, exam_id, teacher.id)
    subs = (
        db.query(Submission)
        .options(joinedload(Submission.results))
        .filter(Submission.exam_id == exam_id)
        .order_by(Submission.student_name.asc())
        .all()
    )
    missing = _compute_missing_students(db, exam)
    xlsx_bytes = build_gradebook_xlsx(exam, subs, missing)
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="nilai-exam-{exam.id}.xlsx"'},
    )


@router.get("/exams/{exam_id}/analysis", response_model=list[ItemAnalysisStat])
def get_item_analysis(
    exam_id: int, db: DbSession, teacher: CurrentTeacher
) -> list[ItemAnalysisStat]:
    exam = _get_exam_or_404(db, exam_id, teacher.id)
    submissions = (
        db.query(Submission)
        .options(joinedload(Submission.results))
        .filter(Submission.exam_id == exam_id)
        .all()
    )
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
        rubric = q.rubric_json if isinstance(q.rubric_json, dict) else {}
        stats.append(
            ItemAnalysisStat(
                question_number=q.number,
                question_type=q.question_type,
                section_number=rubric.get("section_number"),
                prompt_snippet=rubric.get("prompt"),
                answer_key=q.answer_key,
                total_attempts=total_attempts,
                correct_count=c_count,
                accuracy_rate=rate,
            )
        )
    return stats


@router.get("/submissions/{submission_id}", response_model=SubmissionDetail)
def get_submission(submission_id: int, db: DbSession, teacher: CurrentTeacher) -> Submission:
    return _get_submission_or_404(db, submission_id, teacher.id)


@router.get("/submissions/{submission_id}/overlay")
def get_submission_overlay(
    submission_id: int, db: DbSession, teacher: CurrentTeacher
) -> Response:
    submission = _get_submission_or_404(db, submission_id, teacher.id)
    if submission.overlay_file_path and Path(submission.overlay_file_path).exists():
        return FileResponse(submission.overlay_file_path, media_type="image/png")
    blob = submission.overlay_image_data
    if blob:
        return Response(
            content=blob,
            media_type=_sniff_image_mime(blob),
            headers={"Cache-Control": "private, max-age=300"},
        )
    raise HTTPException(status_code=404, detail="Gambar overlay tidak tersedia.")


@router.delete("/submissions/{submission_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_submission(submission_id: int, db: DbSession, teacher: CurrentTeacher) -> Response:
    """Menghapus satu lembar jawaban siswa beserta rincian hasil dan berkas gambarnya."""
    submission = _get_submission_or_404(db, submission_id, teacher.id)
    file_paths: list[str] = []
    if submission.original_file_path:
        file_paths.append(submission.original_file_path)
    if submission.overlay_file_path:
        file_paths.append(submission.overlay_file_path)

    db.delete(submission)
    db.commit()
    _unlink_paths(file_paths)

    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch("/submissions/{submission_id}/review", response_model=SubmissionDetail)
def review_submission(
    submission_id: int,
    payload: SubmissionReviewRequest,
    db: DbSession,
    teacher: CurrentTeacher,
) -> Submission:
    submission = _get_submission_or_404(db, submission_id, teacher.id)
    exam = submission.exam

    if payload.student_id is not None:
        linked_stu = db.get(Student, payload.student_id)
        if linked_stu is None:
            raise HTTPException(status_code=404, detail="Siswa pada database tidak ditemukan.")
        submission.student_id = linked_stu.id
        submission.student_name = linked_stu.full_name
        submission.student_identifier = linked_stu.student_identifier
        submission.class_name = exam.target_class or linked_stu.class_name
        submission.name_match_score = 1.0
    elif payload.student_name and payload.student_name.strip():
        submission.student_name = payload.student_name.strip()
        submission.name_match_score = 1.0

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
        arabic_mode=exam.arabic_mode,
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
            sheet_read = read_answer_sheet(orig, _omr_mc_count(exam), exam.choices_count)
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
                warped_bgr=sheet_read.warped_color,
                layout=sheet_read.layout,
                scored_items=scored_items,
                total_score=report.total_score,
                max_score=report.max_score,
                percentage=report.percentage,
                regions=sheet_read.regions,
            )
            if submission.overlay_file_path:
                cv2.imwrite(submission.overlay_file_path, overlay)

    existing_ai = (
        submission.ai_analysis_json if isinstance(submission.ai_analysis_json, dict) else {}
    )
    if str(existing_ai.get("provider_used", "")).startswith("gemini:"):
        updated_ai = dict(existing_ai)
        updated_ai["mastery_level"] = build_local_diagnostic(exam, submission)["mastery_level"]
        submission.ai_analysis_json = updated_ai
    else:
        submission.ai_analysis_json = build_local_diagnostic(exam, submission)
    db.commit()
    db.refresh(submission)
    return submission


@router.get("/ai/status")
def get_ai_status() -> dict[str, str | bool]:
    """Menampilkan mode provider AI aktif tanpa membocorkan kredensial penuh."""
    key = settings.gemini_api_key or ""
    has_key = bool(key.strip())
    masked = f"...{key[-4:]}" if len(key) >= 6 else ("***" if has_key else "")
    if has_key:
        return {
            "mode": "gemini",
            "model": settings.gemini_model,
            "has_gemini_key": True,
            "masked_key": masked,
        }
    if settings.openai_api_key:
        return {
            "mode": "openai_compatible",
            "model": settings.openai_model,
            "has_gemini_key": False,
            "masked_key": "",
        }
    return {
        "mode": "local_diagnostic",
        "model": settings.gemini_model,
        "has_gemini_key": False,
        "masked_key": "",
    }


@router.put("/ai/config")
def update_ai_config(payload: AIConfigUpdate) -> dict[str, str | bool]:
    """Menyimpan GEMINI_API_KEY & model pilihan dari UI ke memori server dan berkas .env."""
    if not payload.clear_key and payload.gemini_api_key is not None:
        cleaned = payload.gemini_api_key.strip()
        if cleaned and len(cleaned) < 12:
            raise HTTPException(
                status_code=400,
                detail="Format GEMINI_API_KEY terlalu pendek / tidak valid.",
            )
    update_runtime_gemini_config(
        api_key=payload.gemini_api_key,
        model_name=payload.gemini_model,
        clear_key=payload.clear_key,
    )
    return get_ai_status()


@router.post("/exams/{exam_id}/question-sheet", response_model=ExamDetail)
async def upload_question_sheet(
    exam_id: int,
    db: DbSession,
    teacher: CurrentTeacher,
    file: Annotated[UploadFile | None, File()] = None,
    notes: Annotated[str | None, Form()] = None,
) -> Exam:
    """Mengunggah lembar soal referensi & menyinkronkan struktur soal (PG, Isian, Esai)."""
    exam = _get_exam_or_404(db, exam_id, teacher.id)
    cleaned_notes = notes.replace("\r\n", "\n").strip()[:28000] if notes is not None else None

    if file is None and notes is None:
        raise HTTPException(
            status_code=400,
            detail="Unggah file lembar soal atau isi catatan teks soal referensi.",
        )

    extracted_doc_text: str | None = None
    if file is not None:
        raw = await file.read()
        if not raw:
            raise HTTPException(status_code=400, detail="File lembar soal kosong.")
        _check_upload_size(raw)

        suffix = Path(file.filename or "soal.png").suffix.lower() or ".png"
        if suffix not in {".png", ".jpg", ".jpeg", ".webp", ".pdf", ".txt"}:
            raise HTTPException(
                status_code=400,
                detail="Format lembar soal harus PNG, JPG, WebP, PDF, atau TXT.",
            )
        settings.question_sheets_dir.mkdir(parents=True, exist_ok=True)
        token = uuid.uuid4().hex[:10]
        dest = settings.question_sheets_dir / f"exam{exam.id}_soal_{token}{suffix}"
        dest.write_bytes(raw)
        exam.question_sheet_path = str(dest)
        mime_map = {
            ".pdf": "application/pdf",
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".webp": "image/webp",
            ".txt": "text/plain; charset=utf-8",
        }
        if len(raw) <= 6 * 1024 * 1024:
            exam.question_sheet_data = raw
            exam.question_sheet_mime = mime_map.get(suffix, "application/octet-stream")

        if suffix == ".txt":
            extracted_doc_text = raw.decode("utf-8", errors="ignore")[:28000]
        elif suffix == ".pdf":
            extracted_doc_text = extract_text_from_pdf(raw, max_chars=28000)

        if not cleaned_notes and extracted_doc_text:
            exam.question_sheet_notes = extracted_doc_text

    if cleaned_notes is not None and (file is None or cleaned_notes):
        exam.question_sheet_notes = cleaned_notes or None

    # Sinkronkan otomatis struktur butir soal (PG + Isian Singkat + Esai) dari teks soal
    source_text = extracted_doc_text or exam.question_sheet_notes
    if source_text:
        parsed = parse_question_sheet_text(source_text)
        if len(parsed.questions) > 0:
            existing_by_num = {q.number: q for q in exam.questions}
            for pq in parsed.questions:
                meta = {
                    "prompt": pq.prompt_snippet,
                    "section_number": pq.section_number,
                }
                existing_q = existing_by_num.get(pq.global_number)
                if existing_q is not None:
                    existing_q.question_type = pq.question_type
                    merged_rubric = (
                        dict(existing_q.rubric_json)
                        if isinstance(existing_q.rubric_json, dict)
                        else {}
                    )
                    merged_rubric.update(meta)
                    existing_q.rubric_json = merged_rubric
                else:
                    default_key = "A" if pq.question_type == "multiple_choice" else "(Lihat Rubrik)"
                    default_weight = (
                        2.0
                        if pq.question_type == "multiple_choice"
                        else (3.0 if pq.question_type == "short_answer" else 5.0)
                    )
                    exam.questions.append(
                        Question(
                            number=pq.global_number,
                            question_type=pq.question_type,
                            answer_key=default_key,
                            weight=default_weight,
                            rubric_json=meta,
                        )
                    )
            exam.total_questions = max(len(exam.questions), len(parsed.questions))

            # Sesuaikan otomatis ke Rubrik Skala 100 Paket A bila skor maks belum 100
            current_max = sum(exam.correct_score * float(q.weight) for q in exam.questions)
            if abs(current_max - 100.0) > 0.5:
                preset_w = compute_paket_a_weights([q.question_type for q in exam.questions])
                exam.correct_score = 1.0
                for q_item in exam.questions:
                    q_item.weight = preset_w.get(q_item.question_type, 1.0)

    db.commit()
    db.refresh(exam)
    return exam


@router.get("/exams/{exam_id}/question-sheet")
def download_question_sheet(
    exam_id: int, db: DbSession, teacher: CurrentTeacher
) -> Response:
    exam = _get_exam_or_404(db, exam_id, teacher.id)
    if exam.question_sheet_path and Path(exam.question_sheet_path).exists():
        return FileResponse(exam.question_sheet_path)
    if exam.question_sheet_data:
        return Response(
            content=exam.question_sheet_data,
            media_type=exam.question_sheet_mime or "application/pdf",
        )
    raise HTTPException(status_code=404, detail="Lembar soal referensi belum diunggah.")


@router.post("/submissions/{submission_id}/ai-analyze", response_model=SubmissionDetail)
async def run_submission_ai_analysis(
    submission_id: int,
    db: DbSession,
    teacher: CurrentTeacher,
) -> Submission:
    """Menjalankan analisis AI mendalam pada lembar jawaban beserta referensi lembar soal."""
    submission = _get_submission_or_404(db, submission_id, teacher.id)
    analysis = await analyze_submission_with_ai(submission.exam, submission)
    submission.ai_analysis_json = analysis
    db.commit()
    db.refresh(submission)
    return submission


@router.post("/submissions/{submission_id}/ai-regrade", response_model=SubmissionDetail)
async def regrade_submission_with_ai(
    submission_id: int,
    db: DbSession,
    teacher: CurrentTeacher,
) -> Submission:
    """Mengoreksi ulang seluruh butir (PG + Istilah + Esai Arab/Latin) via Gemini 4."""
    submission = _get_submission_or_404(db, submission_id, teacher.id)
    exam = submission.exam
    if not settings.gemini_api_key:
        raise HTTPException(
            status_code=400,
            detail=(
                "GEMINI_API_KEY belum diisi pada konfigurasi server (.env). "
                "Isi GEMINI_API_KEY terlebih dahulu untuk koreksi tulisan tangan/esai via AI."
            ),
        )
    image_bgr: np.ndarray | None = None
    if submission.original_file_path and Path(submission.original_file_path).exists():
        image_bgr = cv2.imread(submission.original_file_path)
    elif submission.original_image_data:
        buf = np.frombuffer(submission.original_image_data, np.uint8)
        image_bgr = cv2.imdecode(buf, cv2.IMREAD_COLOR)
    else:
        raise HTTPException(
            status_code=400,
            detail="Berkas gambar lembar jawaban asli tidak ditemukan untuk dibaca AI.",
        )

    if image_bgr is None:
        raise HTTPException(status_code=400, detail="Gagal membaca gambar lembar jawaban.")

    pages_for_regrade = _split_tall_stitched_pages(image_bgr)
    omr_output = (
        read_answer_sheet(
            image_bgr=pages_for_regrade[0],
            total_questions=_omr_mc_count(exam),
            choices_count=exam.choices_count,
        )
        if _omr_mc_count(exam) > 0 and exam.grading_mode != "ai_vision" and pages_for_regrade
        else None
    )
    pg_zoom_crops = (
        [omr_output.table_crop_bgr]
        if omr_output is not None and omr_output.table_crop_bgr is not None
        else None
    )

    roster = _roster_for_exam(db, exam)
    roster_names = format_roster_for_ai(roster, preferred_class=exam.target_class)
    try:
        ai_res = await grade_full_sheet_with_ai(
            exam=exam,
            answer_image_bgr=pages_for_regrade,
            roster_names=roster_names,
            raise_on_error=True,
            pg_zoom_crops=pg_zoom_crops,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=str(exc) or "Gagal memperoleh respons koreksi dari Gemini API.",
        ) from exc
    if ai_res is None:
        raise HTTPException(
            status_code=502,
            detail="Gagal memperoleh respons koreksi dari Gemini API. Coba beberapa saat lagi.",
        )

    ai_identity, raw_ai_map, ai_diag = ai_res
    detected_map = _merge_pg_with_omr(raw_ai_map, omr_output)
    if submission.student_id is None and (
        ai_identity.student_name or ai_identity.student_identifier
    ):
        match = match_student_in_db(
            candidates=roster,
            raw_name=ai_identity.student_name,
            raw_identifier=ai_identity.student_identifier,
            preferred_class=exam.target_class,
        )
        if match.student is not None:
            submission.student_id = match.student.id
            submission.student_name = match.student.full_name
            submission.student_identifier = (
                match.student.student_identifier or ai_identity.student_identifier
            )
            submission.class_name = match.student.class_name or exam.target_class
            submission.extracted_name = ai_identity.student_name
            submission.name_match_score = match.score
        elif ai_identity.student_name:
            submission.student_name = ai_identity.student_name
            submission.student_identifier = (
                submission.student_identifier or ai_identity.student_identifier
            )
            submission.class_name = ai_identity.class_name or submission.class_name
            submission.extracted_name = ai_identity.student_name
    report = grade_objective_questions(
        questions=exam.questions,
        detected_answers=detected_map,
        correct_score=exam.correct_score,
        wrong_score=exam.wrong_score,
        blank_score=exam.blank_score,
        arabic_mode=exam.arabic_mode,
    )

    submission.total_score = report.total_score
    submission.max_score = report.max_score
    submission.percentage = report.percentage
    submission.correct_count = report.correct_count
    submission.wrong_count = report.wrong_count
    submission.blank_count = report.blank_count
    submission.needs_review = report.needs_review
    submission.ai_analysis_json = ai_diag

    submission.results.clear()
    db.flush()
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

    if omr_output is not None and (
        omr_output.aligned_with_markers or omr_output.variant == "table"
    ):
        overlay_img = render_grading_overlay(
            warped_bgr=omr_output.warped_color,
            layout=omr_output.layout,
            scored_items=report.items,
            total_score=report.total_score,
            max_score=report.max_score,
            percentage=report.percentage,
            regions=omr_output.regions,
        )
        if len(pages_for_regrade) > 1:
            overlay_img = stitch_pages_vertically([overlay_img, *pages_for_regrade[1:]])
        overlay_blob = _encode_bgr_jpeg_bytes(overlay_img, max_width=1350, quality=82)
        if overlay_blob:
            submission.overlay_image_data = overlay_blob
            if not submission.overlay_file_path:
                submission.overlay_file_path = f"db://submissions/{submission.id}/overlay.jpg"
        if submission.overlay_file_path and not submission.overlay_file_path.startswith("db://"):
            try:
                Path(submission.overlay_file_path).parent.mkdir(parents=True, exist_ok=True)
                cv2.imwrite(submission.overlay_file_path, overlay_img)
            except OSError:
                pass

    db.commit()
    db.refresh(submission)
    return submission
