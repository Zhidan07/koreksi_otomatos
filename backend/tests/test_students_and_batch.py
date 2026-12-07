import io

import cv2
import fitz
import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import settings
from app.core.database import Base, get_db
from app.main import create_app
from app.services.omr.batch_helper import compute_equated_scores
from app.services.omr.layout import render_ljk_template
from app.services.omr.question_sheet_parser import parse_question_sheet_text
from app.services.students.matcher import compute_name_similarity

TEST_TEACHER = {"username": "guru.uji", "full_name": "Guru Uji", "password": "rahasia123"}


def login_test_teacher(client: TestClient) -> None:
    """Mendaftarkan akun guru pertama pada database tes lalu login lewat cookie."""
    res = client.post("/api/v1/auth/register", json=TEST_TEACHER)
    assert res.status_code == 201, res.text


@pytest.fixture()
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_batch.db"
    test_engine = create_engine(
        f"sqlite:///{db_file.as_posix()}",
        connect_args={"check_same_thread": False},
    )
    testing_session_local = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    Base.metadata.create_all(bind=test_engine)

    monkeypatch.setattr(settings, "storage_dir", tmp_path / "storage")
    monkeypatch.setattr(settings, "auto_seed_roster", False)
    monkeypatch.setattr(settings, "env_file_target", tmp_path / ".env")
    monkeypatch.setattr(settings, "gemini_api_key", None)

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


def test_indonesian_name_fuzzy_similarity():
    assert compute_name_similarity("M. Rizky", "Muhammad Rizky Ramadhan") >= 0.80
    assert compute_name_similarity("Budi Santoso", "Budi Santoso Pratama") >= 0.80
    assert compute_name_similarity("Andi Wijaya", "Siti Aminah") < 0.45


def test_parse_multi_section_question_sheet():
    sample_doc = """
    A. Soal Pilihan Ganda
    1. Robotika adalah ...
    A. mesin
    B. ilmu robot
    2. Siklus kerja robot adalah ...
    A. sense-think-act
    B. act-sense

    B. Soal Isian Singkat
    1. Kata robota berarti ........
    2. Robot industri pertama bernama ........

    C. Soal Esai
    1. Sebutkan tiga tahap siklus kerja robot!
    Bagian A. Gambarlah kabel jumper
    a. Pin 13 ke kolom 3
    """
    parsed = parse_question_sheet_text(sample_doc)
    assert len(parsed.questions) == 5
    assert parsed.mc_count == 2
    assert parsed.short_answer_count == 2
    assert parsed.essay_count == 1
    assert parsed.questions[2].question_type == "short_answer"
    assert parsed.questions[4].question_type == "essay"


def test_import_excel_batch_pdf_omr_and_export(client: TestClient):
    # 1. Buat berkas Excel daftar siswa kelas X IPA 1
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.append(["NIS", "Nama Lengkap", "Kelas"])
    ws.append(["1001", "Muhammad Rizky Ramadhan", "X IPA 1"])
    ws.append(["1002", "Siti Aminah", "X IPA 1"])
    ws.append(["1003", "Dewi Lestari", "X IPA 1"])
    excel_buf = io.BytesIO()
    wb.save(excel_buf)

    res_imp = client.post(
        "/api/v1/students/import",
        files={
            "file": (
                "siswa_xipa1.xlsx",
                excel_buf.getvalue(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert res_imp.status_code == 200
    assert res_imp.json()["inserted"] == 3

    # 2. Buat ujian target kelas X IPA 1 (5 soal)
    exam_res = client.post(
        "/api/v1/exams",
        json={
            "title": "UH Fisika Bab 1",
            "subject": "Fisika",
            "target_class": "X IPA 1",
            "total_questions": 5,
            "choices_count": 5,
            "correct_score": 20.0,
            "questions": [
                {"number": i + 1, "answer_key": k}
                for i, k in enumerate(["A", "B", "C", "D", "E"])
            ],
        },
    )
    assert exam_res.status_code == 201
    exam_id = exam_res.json()["id"]

    # 3. Buat 1 gambar bernama 'M_Rizky.png' dan 1 PDF berisi LJK Siti Aminah
    sheet_rizky = render_ljk_template(
        title="UH Fisika Bab 1",
        total_questions=5,
        choices_count=5,
        sample_answers={1: "A", 2: "B", 3: "C", 4: "D", 5: "E"},
        student_name_text="M. Rizky",
    )
    ok1, png_rizky = cv2.imencode(".png", sheet_rizky)
    assert ok1

    sheet_siti = render_ljk_template(
        title="UH Fisika Bab 1",
        total_questions=5,
        choices_count=5,
        sample_answers={1: "A", 2: "B", 3: "C", 4: "A", 5: "E"},
        student_name_text="Siti Aminah",
    )
    ok2, png_siti = cv2.imencode(".png", sheet_siti)
    assert ok2

    # Bungkus LJK Siti ke dalam PDF 1 halaman
    pdf_doc = fitz.open()
    page = pdf_doc.new_page(width=595, height=842)
    page.insert_image(page.rect, stream=png_siti.tobytes())
    pdf_bytes = pdf_doc.tobytes()
    pdf_doc.close()

    # 4. Batch upload gambar + PDF sekaligus!
    batch_res = client.post(
        f"/api/v1/exams/{exam_id}/submissions/batch-omr",
        files=[
            ("files", ("M_Rizky.png", png_rizky.tobytes(), "image/png")),
            ("files", ("Siti_Aminah.pdf", pdf_bytes, "application/pdf")),
        ],
    )
    assert batch_res.status_code == 201
    bdata = batch_res.json()
    assert bdata["processed_count"] == 2
    assert bdata["auto_matched_count"] == 2

    names = {s["student_name"]: s["total_score"] for s in bdata["submissions"]}
    assert names["Muhammad Rizky Ramadhan"] == 100.0
    assert names["Siti Aminah"] == 80.0

    # 5. Cek siswa yang belum mengumpulkan (harus tersisa Dewi Lestari)
    miss_res = client.get(f"/api/v1/exams/{exam_id}/missing-students")
    assert miss_res.status_code == 200
    missing = miss_res.json()
    assert len(missing) == 1
    assert missing[0]["full_name"] == "Dewi Lestari"

    # 6. Cek export Excel & CSV (Nilai Murni 0-10, Pondok 3-9,9, Rapor Negeri 70-95)
    xlsx_res = client.get(f"/api/v1/exams/{exam_id}/export/xlsx")
    assert xlsx_res.status_code == 200
    loaded_wb = load_workbook(io.BytesIO(xlsx_res.content))
    ws_rekap = loaded_wb["Rekap Nilai"]
    header_vals = [ws_rekap.cell(row=4, column=c).value for c in range(1, 9)]
    assert header_vals == [
        "No",
        "NIS / ID",
        "Nama Siswa",
        "Kelas",
        "Nilai Murni (0-10)",
        "Nilai Pondok (3-9,9)",
        "Nilai Rapor Negeri (70-95)",
        "Predikat",
    ]
    # Muhammad Rizky (100% -> murni 10 bulat, pondok 9.9, negeri 95)
    assert ws_rekap.cell(row=5, column=5).value == 10
    assert isinstance(ws_rekap.cell(row=5, column=5).value, int)
    assert ws_rekap.cell(row=5, column=6).value == 9.9
    assert ws_rekap.cell(row=5, column=7).value == 95
    # Siti Aminah (80% -> murni 8 bulat tanpa .0, pondok 8.5, negeri 90)
    assert ws_rekap.cell(row=6, column=5).value == 8
    assert isinstance(ws_rekap.cell(row=6, column=5).value, int)
    assert ws_rekap.cell(row=6, column=6).value == 8.5
    assert ws_rekap.cell(row=6, column=7).value == 90
    # Dewi Lestari (Belum Mengumpulkan -> '-' tidak ikut dikatrol jadi 3 atau 70)
    assert ws_rekap.cell(row=7, column=5).value == "-"
    assert ws_rekap.cell(row=7, column=6).value == "-"
    assert ws_rekap.cell(row=7, column=7).value == "-"

    csv_res = client.get(f"/api/v1/exams/{exam_id}/export/csv")
    assert csv_res.status_code == 200
    assert "Nilai Murni (0-10)" in csv_res.text
    assert "Nilai Pondok (3-9,9)" in csv_res.text
    assert "Nilai Rapor Negeri (70-95)" in csv_res.text
    assert "Muhammad Rizky Ramadhan" in csv_res.text
    assert "Dewi Lestari" in csv_res.text
    assert "Belum Mengumpulkan" in csv_res.text

    # 7. Cek tambah, list, dan hapus mata pelajaran baru oleh guru
    sub_create = client.post(
        "/api/v1/subjects",
        json={"name": "Balaghah", "arabic_name": "البلاغة", "grade_levels": "11, 12", "sks": 2},
    )
    assert sub_create.status_code == 201
    subject_id = sub_create.json()["id"]

    sub_list = client.get("/api/v1/subjects")
    assert sub_list.status_code == 200
    assert any(s["name"] == "Balaghah" for s in sub_list.json())

    sub_del = client.delete(f"/api/v1/subjects/{subject_id}")
    assert sub_del.status_code == 204

    # 8. Cek penyimpanan & penghapusan GEMINI_API_KEY via /api/v1/ai/config
    cfg_res = client.put(
        "/api/v1/ai/config",
        json={"gemini_api_key": "AIzaSyDummyKeyForTest1234", "gemini_model": "gemini-4-hydrogen"},
    )
    assert cfg_res.status_code == 200
    assert cfg_res.json()["has_gemini_key"] is True
    assert cfg_res.json()["masked_key"] == "...1234"

    clr_res = client.put("/api/v1/ai/config", json={"clear_key": True})
    assert clr_res.status_code == 200
    assert clr_res.json()["has_gemini_key"] is False


def test_equated_scores_pondok_and_negeri_rules():
    # Skor 0 -> murni 0 (int), pondok 3 (int), negeri 70
    assert compute_equated_scores(0.0) == (0, 3, 70)
    # Skor di bawah 30 (murni 2 < 3) -> pondok terangkat ke 4.4, negeri 75
    assert compute_equated_scores(20.0) == (2, 4.4, 75)
    # Skor pecahan 82.5 -> murni 8.3 (maks 1 desimal ROUND_HALF_UP), pondok 8.7, negeri 91
    assert compute_equated_scores(82.5) == (8.3, 8.7, 91)
    # Skor bulat 70 -> murni 7 (int tanpa .0), pondok 7.8, negeri 88
    murni, pondok, negeri = compute_equated_scores(70.0)
    assert (murni, pondok, negeri) == (7, 7.8, 88)
    assert isinstance(murni, int)
    # Skor sempurna 100 -> murni 10 (int), pondok 9.9, negeri 95
    assert compute_equated_scores(100.0) == (10, 9.9, 95)
