import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import settings
from app.core.database import Base, get_db
from app.main import create_app
from app.services.omr.layout import render_ljk_template
from app.services.omr.processor import read_answer_sheet, read_omr_sheet
from app.services.omr.table_reader import read_table_sheet, render_table_ljk_sheet

TEST_TEACHER = {"username": "guru.uji", "full_name": "Guru Uji", "password": "rahasia123"}


def login_test_teacher(client: TestClient) -> None:
    """Mendaftarkan akun guru pertama pada database tes lalu login lewat cookie."""
    res = client.post("/api/v1/auth/register", json=TEST_TEACHER)
    assert res.status_code == 201, res.text


@pytest.fixture()
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test.db"
    test_engine = create_engine(
        f"sqlite:///{db_file.as_posix()}",
        connect_args={"check_same_thread": False},
    )
    testing_session_local = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    Base.metadata.create_all(bind=test_engine)

    monkeypatch.setattr(settings, "storage_dir", tmp_path / "storage")
    monkeypatch.setattr(settings, "gemini_api_key", None)
    monkeypatch.setattr(settings, "openai_api_key", None)

    def override_get_db():
        db = testing_session_local()
        try:
            yield db
        finally:
            db.close()

    app = create_app()
    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        login_test_teacher(test_client)
        yield test_client


def _make_skewed_photo(sheet: np.ndarray) -> np.ndarray:
    """Mensimulasikan foto LJK miring di atas meja dengan pencahayaan tidak merata."""
    h, w = sheet.shape[:2]
    pad = 140
    bg = np.full((h + pad * 2, w + pad * 2, 3), 185, dtype=np.uint8)
    bg[pad : pad + h, pad : pad + w] = sheet

    center = (bg.shape[1] / 2.0, bg.shape[0] / 2.0)
    rot_mat = cv2.getRotationMatrix2D(center, angle=6.5, scale=0.92)
    rotated = cv2.warpAffine(
        bg,
        rot_mat,
        (bg.shape[1], bg.shape[0]),
        borderValue=(170, 170, 170),
    )

    # Tambahkan gradien pencahayaan halus
    yy = np.linspace(0.82, 1.05, rotated.shape[0], dtype=np.float32)[:, None, None]
    lit = np.clip(rotated.astype(np.float32) * yy, 0, 255).astype(np.uint8)
    return lit


def test_omr_reads_skewed_sheet_accurately():
    sample_answers = {
        1: "A",
        2: "B",
        3: "C",
        4: "D",
        5: "E",
        6: "A",
        7: "C",
        8: ["B", "D"],  # Jawaban ganda
        # 9 dikosongkan
        10: "E",
    }
    sheet = render_ljk_template(
        title="Ujian Matematika",
        total_questions=10,
        choices_count=5,
        sample_answers=sample_answers,
    )
    skewed = _make_skewed_photo(sheet)

    omr_out = read_omr_sheet(skewed, total_questions=10, choices_count=5)
    assert omr_out.aligned_with_markers is True
    assert omr_out.detected_answers[1].detected_answer == "A"
    assert omr_out.detected_answers[2].detected_answer == "B"
    assert omr_out.detected_answers[5].detected_answer == "E"
    assert omr_out.detected_answers[8].detected_answer == "MULTIPLE"
    assert omr_out.detected_answers[8].needs_review is True
    assert omr_out.detected_answers[9].detected_answer is None
    assert omr_out.detected_answers[10].detected_answer == "E"


def test_table_style_sheet_reads_crossed_marks():
    """LJK cetak bertabel (NO | A-E) dengan jawaban dicoret harus terbaca, bukan 0."""
    marks = {1: "A", 2: "C", 3: "E", 5: "B", 7: "D", 10: "A"}
    sheet = render_table_ljk_sheet(
        total_questions=10,
        choices_count=5,
        sample_marks=marks,
    )
    skewed = _make_skewed_photo(sheet)

    table_read = read_table_sheet(skewed, total_questions=10, choices_count=5)
    assert table_read is not None
    assert table_read.rows_found == 25
    for question, expected in marks.items():
        assert table_read.detected_answers[question].detected_answer == expected
    for question in (4, 6, 8, 9):
        assert table_read.detected_answers[question].detected_answer is None

    # Pembaca utama harus memakai grid tabel ini, bukan bulatan OMR yang tidak ada.
    fallback = read_answer_sheet(skewed, total_questions=10, choices_count=5)
    assert fallback.variant == "table"
    assert fallback.detected_answers[2].detected_answer == "C"


def test_end_to_end_exam_omr_and_review_flow(client: TestClient):
    answer_key = ["A", "B", "C", "D", "E", "A", "B", "C", "D", "E"]
    exam_payload = {
        "title": "UTS Informatika",
        "subject": "Pemrograman Dasar",
        "total_questions": 10,
        "choices_count": 5,
        "correct_score": 10.0,
        "wrong_score": 0.0,
        "blank_score": 0.0,
        "questions": [
            {"number": i + 1, "answer_key": ans, "weight": 1.0}
            for i, ans in enumerate(answer_key)
        ],
    }
    res_exam = client.post("/api/v1/exams", json=exam_payload)
    assert res_exam.status_code == 201
    exam_id = res_exam.json()["id"]

    # Cek template LJK dapat diunduh
    res_tpl = client.get(f"/api/v1/exams/{exam_id}/ljk-template")
    assert res_tpl.status_code == 200
    assert res_tpl.headers["content-type"] == "image/png"

    # Buat lembar jawaban siswa: 8 benar, 1 salah (#2=A), 1 ganda (#8=B,D)
    student_answers = {
        1: "A",
        2: "A",  # salah (kunci B)
        3: "C",
        4: "D",
        5: "E",
        6: "A",
        7: "B",
        8: ["B", "D"],  # ganda (kunci C)
        9: "D",
        10: "E",
    }
    sheet = render_ljk_template(
        title="UTS Informatika",
        total_questions=10,
        choices_count=5,
        sample_answers=student_answers,
    )
    skewed = _make_skewed_photo(sheet)
    ok, encoded = cv2.imencode(".png", skewed)
    assert ok

    res_sub = client.post(
        f"/api/v1/exams/{exam_id}/submissions/omr",
        data={"student_name": "Budi Santoso", "student_identifier": "2026001"},
        files={"file": ("budi.png", encoded.tobytes(), "image/png")},
    )
    assert res_sub.status_code == 201
    sub_data = res_sub.json()
    submission_id = sub_data["id"]
    assert sub_data["correct_count"] == 8
    assert sub_data["wrong_count"] == 2
    assert sub_data["total_score"] == 80.0
    assert sub_data["needs_review"] is True
    assert sub_data["status"] == "needs_review"

    # Cek overlay tersedia
    res_overlay = client.get(f"/api/v1/submissions/{submission_id}/overlay")
    assert res_overlay.status_code == 200
    assert res_overlay.headers["content-type"] == "image/png"

    # Pengajar mereview soal #8 menjadi C
    res_rev = client.patch(
        f"/api/v1/submissions/{submission_id}/review",
        json={"overrides": [{"question_number": 8, "corrected_answer": "C"}]},
    )
    assert res_rev.status_code == 200
    rev_data = res_rev.json()
    assert rev_data["correct_count"] == 9
    assert rev_data["total_score"] == 90.0
    assert rev_data["needs_review"] is False
    assert rev_data["status"] == "reviewed"

    # Cek analisis butir soal
    res_stats = client.get(f"/api/v1/exams/{exam_id}/analysis")
    assert res_stats.status_code == 200
    stats = res_stats.json()
    assert len(stats) == 10
    assert stats[1]["accuracy_rate"] == 0.0  # soal #2 salah
    assert stats[7]["accuracy_rate"] == 100.0  # soal #8 setelah review benar

    # Cek update kunci jawaban ujian (ubah kunci soal #2 dari B ke A -> siswa jadi benar semua!)
    updated_key = ["A", "A", "C", "D", "E", "A", "B", "C", "D", "E"]
    res_upd_key = client.put(
        f"/api/v1/exams/{exam_id}/questions",
        json={
            "choices_count": 5,
            "correct_score": 10.0,
            "questions": [
                {"number": i + 1, "answer_key": ans, "weight": 1.0}
                for i, ans in enumerate(updated_key)
            ],
        },
    )
    assert res_upd_key.status_code == 200
    res_stats_after = client.get(f"/api/v1/exams/{exam_id}/analysis")
    assert res_stats_after.json()[1]["answer_key"] == "A"
    assert res_stats_after.json()[1]["accuracy_rate"] == 100.0

    # Cek status AI, upload lembar soal referensi, dan jalankan analisis AI lembar jawaban
    res_ai_status = client.get("/api/v1/ai/status")
    assert res_ai_status.status_code == 200
    assert res_ai_status.json()["mode"] == "local_diagnostic"

    res_qsheet = client.post(
        f"/api/v1/exams/{exam_id}/question-sheet",
        data={"notes": "1-5 Logika Dasar, 6-10 Struktur Data"},
        files={"file": ("soal.txt", b"1. Apa output program berikut?", "text/plain")},
    )
    assert res_qsheet.status_code == 200
    assert res_qsheet.json()["question_sheet_path"] is not None

    res_ai = client.post(f"/api/v1/submissions/{submission_id}/ai-analyze")
    assert res_ai.status_code == 200
    ai_json = res_ai.json()["ai_analysis_json"]
    assert ai_json["has_question_sheet_ref"] is True
    assert ai_json["provider_used"] == "local_diagnostic"
    assert "mastery_level" in ai_json

    # Hapus paket ujian
    res_del = client.delete(f"/api/v1/exams/{exam_id}")
    assert res_del.status_code == 204
    assert client.get(f"/api/v1/exams/{exam_id}").status_code == 404


def test_ai_vision_failure_returns_502_instead_of_zero_score(client: TestClient):
    """Mode ai_vision tanpa jalur cadangan: kegagalan AI harus 502, bukan nilai 0."""
    exam_payload = {
        "title": "UAS Fiqih Esai",
        "subject": "Fiqih",
        "grading_mode": "ai_vision",
        "total_questions": 2,
        "choices_count": 5,
        "correct_score": 50.0,
        "wrong_score": 0.0,
        "blank_score": 0.0,
        "questions": [
            {"number": 1, "answer_key": "A", "weight": 1.0},
            {"number": 2, "answer_key": "B", "weight": 1.0},
        ],
    }
    res_exam = client.post("/api/v1/exams", json=exam_payload)
    assert res_exam.status_code == 201
    exam_id = res_exam.json()["id"]

    sheet = render_ljk_template(
        title="UAS Fiqih Esai",
        total_questions=2,
        choices_count=5,
        sample_answers={1: "A", 2: "B"},
    )
    ok, encoded = cv2.imencode(".png", sheet)
    assert ok

    # Fixture menonaktifkan gemini_api_key -> koreksi AI pasti gagal.
    res_sub = client.post(
        f"/api/v1/exams/{exam_id}/submissions/omr",
        data={"student_name": "Siti Aminah"},
        files={"file": ("siti.png", encoded.tobytes(), "image/png")},
    )
    assert res_sub.status_code == 502
    assert "GEMINI_API_KEY" in res_sub.json()["detail"]

    # Tidak ada submission bernilai 0 yang tersimpan.
    res_list = client.get(f"/api/v1/exams/{exam_id}/submissions")
    assert res_list.status_code == 200
    assert res_list.json() == []


def test_delete_single_submission_keeps_siblings(client: TestClient):
    """Menghapus satu lembar duplikat menghapus baris & overlay-nya tanpa siswa lain."""
    res_exam = client.post(
        "/api/v1/exams",
        json={
            "title": "Ujian Hapus Duplikat",
            "subject": "Informatika",
            "grading_mode": "omr_hybrid",
            "total_questions": 2,
            "choices_count": 5,
            "correct_score": 1.0,
            "wrong_score": 0.0,
            "blank_score": 0.0,
            "questions": [
                {"number": 1, "answer_key": "A", "weight": 1.0},
                {"number": 2, "answer_key": "B", "weight": 1.0},
            ],
        },
    )
    assert res_exam.status_code == 201
    exam_id = res_exam.json()["id"]

    sheet = render_ljk_template(
        title="Ujian Hapus Duplikat",
        total_questions=2,
        choices_count=5,
        sample_answers={1: "A", 2: "B"},
    )
    ok, encoded = cv2.imencode(".png", sheet)
    assert ok

    first = client.post(
        f"/api/v1/exams/{exam_id}/submissions/omr",
        data={"student_name": "Siswa Pertama"},
        files={"file": ("ljk_1.png", encoded.tobytes(), "image/png")},
    )
    duplicate = client.post(
        f"/api/v1/exams/{exam_id}/submissions/omr",
        data={"student_name": "Siswa Duplikat"},
        files={"file": ("ljk_2.png", encoded.tobytes(), "image/png")},
    )
    assert first.status_code == 201
    assert duplicate.status_code == 201
    first_id = first.json()["id"]
    dup_id = duplicate.json()["id"]

    assert client.get(f"/api/v1/submissions/{dup_id}/overlay").status_code == 200

    res_del = client.delete(f"/api/v1/submissions/{dup_id}")
    assert res_del.status_code == 204

    assert client.get(f"/api/v1/submissions/{dup_id}").status_code == 404
    assert client.delete(f"/api/v1/submissions/{dup_id}").status_code == 404
    assert client.get(f"/api/v1/submissions/{dup_id}/overlay").status_code == 404

    remaining = client.get(f"/api/v1/exams/{exam_id}/submissions").json()
    assert [item["id"] for item in remaining] == [first_id]


def test_merge_pg_with_table_omr_cross_checks_disagreements():
    """Pembacaan LJK tabel + AI Vision harus saling melengkapi dan menandai bila berbeda."""
    from app.api.routes.exams import _merge_pg_with_omr
    from app.services.omr.processor import OMRReadOutput
    from app.services.scoring.objective import DetectedAnswer

    ai_map = {
        1: DetectedAnswer(1, "A", 0.90, False, None),
        2: DetectedAnswer(2, None, 0.85, False, None),  # AI terlewat silang tipis
        3: DetectedAnswer(3, "E", 0.88, False, None),  # Beda pendapat dgn OMR tabel
        4: DetectedAnswer(4, "D", 0.82, False, None),  # OMR yakin kosong -> perlu cek
    }
    omr_out = OMRReadOutput(
        detected_answers={
            1: DetectedAnswer(1, "A", 0.99, False, None),
            2: DetectedAnswer(2, "B", 0.99, False, None),
            3: DetectedAnswer(3, "D", 0.99, False, None),
            4: DetectedAnswer(4, None, 0.92, False, None),
        },
        warped_color=np.zeros((10, 10, 3), dtype=np.uint8),
        layout=None,
        aligned_with_markers=False,
        variant="table",
    )

    merged = _merge_pg_with_omr(ai_map, omr_out)
    assert merged[1].detected_answer == "A"
    assert merged[1].needs_review is False
    assert merged[2].detected_answer == "B"
    assert merged[3].detected_answer == "D"
    assert merged[3].needs_review is True
    assert merged[4].needs_review is True


def test_overlay_and_question_sheet_fallback_to_db_when_disk_cleared(client: TestClient):
    """Gambar overlay dan lembar soal tetap tampil dari DB walau berkas lokal (/tmp) terhapus."""
    from pathlib import Path

    res_exam = client.post(
        "/api/v1/exams",
        json={
            "title": "Ujian Cloud Fallback",
            "subject": "Informatika",
            "grading_mode": "omr_hybrid",
            "total_questions": 2,
            "choices_count": 5,
            "correct_score": 50.0,
            "wrong_score": 0.0,
            "blank_score": 0.0,
            "questions": [
                {"number": 1, "answer_key": "A", "weight": 1.0},
                {"number": 2, "answer_key": "B", "weight": 1.0},
            ],
        },
    )
    assert res_exam.status_code == 201
    exam_id = res_exam.json()["id"]

    res_qsheet = client.post(
        f"/api/v1/exams/{exam_id}/question-sheet",
        files={"file": ("soal.txt", b"1. Soal contoh", "text/plain")},
    )
    assert res_qsheet.status_code == 200
    qpath = res_qsheet.json()["question_sheet_path"]
    assert qpath

    sheet = render_ljk_template(
        title="Ujian Cloud Fallback",
        total_questions=2,
        choices_count=5,
        sample_answers={1: "A", 2: "B"},
    )
    ok, encoded = cv2.imencode(".png", sheet)
    assert ok

    res_sub = client.post(
        f"/api/v1/exams/{exam_id}/submissions/omr",
        data={"student_name": "Siswa Cloud"},
        files={"file": ("siswa.png", encoded.tobytes(), "image/png")},
    )
    assert res_sub.status_code == 201
    sub_id = res_sub.json()["id"]
    ov_path = res_sub.json()["overlay_file_path"]
    assert ov_path

    # Simulasikan cold start Vercel (/tmp terhapus)
    Path(ov_path).unlink(missing_ok=True)
    Path(qpath).unlink(missing_ok=True)

    res_ov = client.get(f"/api/v1/submissions/{sub_id}/overlay")
    assert res_ov.status_code == 200
    assert res_ov.headers["content-type"].startswith("image/")
    assert len(res_ov.content) > 1000

    res_qs = client.get(f"/api/v1/exams/{exam_id}/question-sheet")
    assert res_qs.status_code == 200
    assert b"1. Soal contoh" in res_qs.content

