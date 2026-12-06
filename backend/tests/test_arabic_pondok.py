from dataclasses import dataclass

from app.services.omr.question_sheet_parser import parse_question_sheet_text
from app.services.scoring.arabic import (
    match_arabic_or_latin_answer,
    normalize_arabic_text,
    normalize_choice_token,
)
from app.services.scoring.objective import DetectedAnswer, grade_objective_questions


@dataclass
class Q:
    number: int
    answer_key: str
    question_type: str = "multiple_choice"
    weight: float = 1.0


def test_arabic_choice_tokens_map_to_latin():
    assert normalize_choice_token("أ") == "A"
    assert normalize_choice_token("ب") == "B"
    assert normalize_choice_token("ج") == "C"
    assert normalize_choice_token("د") == "D"
    assert normalize_choice_token("هـ") == "E"
    assert normalize_choice_token("c") == "C"


def test_flexible_mode_ignores_harakat_and_hamzah_variants():
    # Jawaban gundul tetap benar untuk Fiqih/Tarikh
    ok, _ = match_arabic_or_latin_answer("الصلاة", "الصَّلَاةُ", arabic_mode="flexible_arabic")
    assert ok
    ok2, _ = match_arabic_or_latin_answer("اسلام", "إِسْلَام", arabic_mode="flexible_arabic")
    assert ok2
    assert normalize_arabic_text("مَدْرَسَةٌ") == "مدرسه"


def test_strict_mode_detects_wrong_harakat_for_nahwu():
    # Kunci i'rab rafa' (dhammah); santri menulis fathah -> salah dengan catatan harakat
    ok, note = match_arabic_or_latin_answer(
        "الطَّالِبَ", "الطَّالِبُ", arabic_mode="strict_harakat"
    )
    assert not ok
    assert note is not None and "harakat" in note.lower()

    ok2, _ = match_arabic_or_latin_answer(
        "الطَّالِبُ", "الطَّالِبُ", arabic_mode="strict_harakat"
    )
    assert ok2


def test_mixed_pondok_grading_pg_istilah_esai():
    questions = [
        Q(1, "ب"),  # kunci PG ditulis huruf Arab
        Q(2, "فَاعِلٌ", "short_answer", 2.0),
        Q(3, "Fa'il marfu' dengan dhammah", "essay", 4.0),
    ]
    detected = {
        1: DetectedAnswer(1, "B"),
        2: DetectedAnswer(2, "فاعل"),  # gundul, mode toleran -> benar
        3: DetectedAnswer(3, "SEBAGIAN"),  # verdict AI/ustadz
    }
    report = grade_objective_questions(
        questions, detected, correct_score=10.0, arabic_mode="flexible_arabic"
    )
    assert report.items[0].is_correct
    assert report.items[1].is_correct
    assert report.items[2].score_awarded == 20.0  # 50% x (10 x 4)
    assert report.max_score == 70.0
    assert report.total_score == 50.0


def test_parse_arabic_section_headers():
    doc = """
    أسئلة اختيار من متعدد
    ١. ما هو الفاعل؟
    أ. مرفوع
    ب. منصوب
    ٢. ما علامة النصب؟
    أكمل الفراغ
    ١. جمع كتاب هو ......
    أجب عن الأسئلة الآتية
    ١. أعرب الجملة التالية!
    """
    parsed = parse_question_sheet_text(doc)
    assert parsed.mc_count == 2
    assert parsed.short_answer_count == 1
    assert parsed.essay_count == 1
