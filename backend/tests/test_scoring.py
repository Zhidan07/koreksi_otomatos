from dataclasses import dataclass

from app.services.scoring.objective import DetectedAnswer, grade_objective_questions


@dataclass
class DummyQuestion:
    number: int
    answer_key: str
    weight: float = 1.0


def test_objective_scoring_with_weights_and_negative_marking():
    questions = [
        DummyQuestion(1, "A", weight=1.0),
        DummyQuestion(2, "B", weight=2.0),
        DummyQuestion(3, "C", weight=1.0),
        DummyQuestion(4, "D", weight=1.0),
    ]
    detected = {
        1: DetectedAnswer(1, "A", confidence=0.95),
        2: DetectedAnswer(2, "A", confidence=0.90),  # salah, bobot 2
        3: DetectedAnswer(3, None, confidence=0.88),  # kosong
        4: DetectedAnswer(4, "MULTIPLE", confidence=0.30, needs_review=True),
    }

    report = grade_objective_questions(
        questions=questions,
        detected_answers=detected,
        correct_score=4.0,
        wrong_score=-1.0,
        blank_score=0.0,
    )

    # Soal 1: +4, Soal 2: -2, Soal 3: 0, Soal 4: -1 -> total = 1.0 dari max 20.0
    assert report.total_score == 1.0
    assert report.max_score == 20.0
    assert report.percentage == 5.0
    assert report.correct_count == 1
    assert report.wrong_count == 2
    assert report.blank_count == 1
    assert report.needs_review is True
    assert report.items[3].needs_review is True

