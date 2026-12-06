from dataclasses import dataclass

from app.services.scoring.arabic import (
    match_arabic_or_latin_answer,
    normalize_choice_token,
)


@dataclass
class DetectedAnswer:
    """Hasil deteksi jawaban untuk satu nomor soal sebelum penilaian."""

    question_number: int
    detected_answer: str | None
    confidence: float = 1.0
    needs_review: bool = False
    notes: str | None = None


@dataclass
class ScoredItem:
    """Hasil penilaian satu nomor soal."""

    question_number: int
    detected_answer: str | None
    expected_answer: str
    is_correct: bool
    score_awarded: float
    confidence: float
    needs_review: bool
    notes: str | None = None


@dataclass
class ScoringReport:
    """Ringkasan hasil penilaian satu lembar jawaban."""

    total_score: float
    max_score: float
    percentage: float
    correct_count: int
    wrong_count: int
    blank_count: int
    needs_review: bool
    items: list[ScoredItem]


def grade_objective_questions(
    questions: list,
    detected_answers: dict[int, DetectedAnswer],
    correct_score: float = 1.0,
    wrong_score: float = 0.0,
    blank_score: float = 0.0,
    arabic_mode: str = "standard",
) -> ScoringReport:
    """Menilai soal PG, Isian/Melengkapi Istilah, dan Esai (mendukung mode Bahasa Arab)."""
    items: list[ScoredItem] = []
    total_score = 0.0
    max_score = 0.0
    correct_count = 0
    wrong_count = 0
    blank_count = 0
    any_review = False

    for question in sorted(questions, key=lambda q: q.number):
        q_type = getattr(question, "question_type", "multiple_choice") or "multiple_choice"
        weight = float(question.weight)
        expected_raw = question.answer_key.strip()
        expected_mc = normalize_choice_token(expected_raw)
        max_score += correct_score * weight

        detected_obj = detected_answers.get(question.number)
        if detected_obj is None:
            raw_answer = None
            confidence = 1.0
            item_review = False
            notes = None
        else:
            raw_answer = detected_obj.detected_answer
            confidence = float(detected_obj.confidence)
            item_review = bool(detected_obj.needs_review)
            notes = detected_obj.notes

        if q_type == "multiple_choice":
            normalized = (
                normalize_choice_token(raw_answer)
                if raw_answer and raw_answer.strip()
                else None
            )
            expected_display = expected_mc

            if not normalized:
                is_correct = False
                score = blank_score * weight
                blank_count += 1
            elif normalized == "MULTIPLE":
                is_correct = False
                score = wrong_score * weight
                wrong_count += 1
                item_review = True
                notes = notes or "Terdeteksi lebih dari satu pilihan terisi."
            elif normalized == expected_mc:
                is_correct = True
                score = correct_score * weight
                correct_count += 1
            else:
                is_correct = False
                score = wrong_score * weight
                wrong_count += 1

        elif q_type == "short_answer":
            normalized = raw_answer.strip() if raw_answer and raw_answer.strip() else None
            expected_display = expected_raw

            if not normalized:
                is_correct = False
                score = blank_score * weight
                blank_count += 1
                item_review = True
                notes = notes or "Isian / istilah perlu dicek atau dinilai AI."
            elif normalized.upper() in {"BENAR", "100%"}:
                is_correct = True
                score = correct_score * weight
                correct_count += 1
            elif normalized.upper() in {"SEBAGIAN", "50%"}:
                is_correct = True
                score = (correct_score * weight) * 0.5
                correct_count += 1
            else:
                matched, harakat_note = match_arabic_or_latin_answer(
                    normalized, expected_raw, arabic_mode=arabic_mode
                )
                is_correct = matched
                score = (correct_score * weight) if matched else (wrong_score * weight)
                if matched:
                    correct_count += 1
                else:
                    wrong_count += 1
                    if harakat_note:
                        notes = harakat_note
                        item_review = True

        else:  # essay
            normalized = raw_answer.strip() if raw_answer and raw_answer.strip() else None
            expected_display = expected_raw

            if not normalized:
                is_correct = False
                score = blank_score * weight
                blank_count += 1
                item_review = True
                notes = notes or "Soal esai perlu penilaian AI / ustadz."
            elif normalized.upper() in {"BENAR", "100%"}:
                is_correct = True
                score = correct_score * weight
                correct_count += 1
            elif normalized.upper() in {"SEBAGIAN", "50%"}:
                is_correct = True
                score = (correct_score * weight) * 0.5
                correct_count += 1
            elif normalized.upper() in {"SALAH", "0%"}:
                is_correct = False
                score = wrong_score * weight
                wrong_count += 1
            else:
                matched, harakat_note = match_arabic_or_latin_answer(
                    normalized, expected_raw, arabic_mode=arabic_mode
                )
                is_correct = matched
                score = (correct_score * weight) if matched else (wrong_score * weight)
                if matched:
                    correct_count += 1
                else:
                    wrong_count += 1
                    item_review = True
                    notes = (
                        notes
                        or harakat_note
                        or "Periksa kesesuaian jawaban esai dengan rubrik."
                    )

        if item_review:
            any_review = True

        total_score += score
        items.append(
            ScoredItem(
                question_number=question.number,
                detected_answer=normalized,
                expected_answer=expected_display,
                is_correct=is_correct,
                score_awarded=round(score, 4),
                confidence=round(confidence, 4),
                needs_review=item_review,
                notes=notes,
            )
        )

    percentage = round((total_score / max_score) * 100, 2) if max_score > 0 else 0.0
    return ScoringReport(
        total_score=round(total_score, 4),
        max_score=round(max_score, 4),
        percentage=max(0.0, percentage),
        correct_count=correct_count,
        wrong_count=wrong_count,
        blank_count=blank_count,
        needs_review=any_review,
        items=items,
    )
