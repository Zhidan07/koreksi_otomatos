import csv
import io
from pathlib import Path

import cv2
import numpy as np
import pymupdf as fitz
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

from app.models.exam import Exam, Student, Submission


def extract_sheets_from_upload_bytes(
    raw_bytes: bytes,
    filename: str,
) -> list[tuple[str, np.ndarray, bytes, str]]:
    """Mengekstrak satu atau banyak lembar gambar BGR dari unggahan gambar atau PDF."""
    suffix = Path(filename).suffix.lower()
    if suffix == ".pdf":
        doc = fitz.open(stream=raw_bytes, filetype="pdf")
        pages: list[tuple[str, np.ndarray, bytes, str]] = []
        stem = Path(filename).stem
        try:
            for page_idx in range(len(doc)):
                page = doc.load_page(page_idx)
                pix = page.get_pixmap(dpi=180, alpha=False)
                img_rgb = np.frombuffer(pix.samples, dtype=np.uint8).reshape(
                    pix.height, pix.width, 3
                )
                img_bgr = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2BGR)
                ok, encoded = cv2.imencode(".png", img_bgr)
                if ok:
                    label = f"{stem}_hal{page_idx + 1}.png"
                    pages.append((label, img_bgr, encoded.tobytes(), ".png"))
        finally:
            doc.close()
        if not pages:
            raise ValueError(f"Tidak ada halaman valid pada PDF '{filename}'.")
        return pages

    np_buffer = np.frombuffer(raw_bytes, dtype=np.uint8)
    image_bgr = cv2.imdecode(np_buffer, cv2.IMREAD_COLOR)
    if image_bgr is None:
        raise ValueError(
            f"Berkas '{filename}' bukan format gambar/PDF yang didukung (PNG, JPG, WebP, PDF)."
        )
    return [(filename, image_bgr, raw_bytes, suffix or ".png")]


def stitch_pages_vertically(pages_bgr: list[np.ndarray]) -> np.ndarray:
    """Menggabungkan beberapa halaman jawaban siswa secara vertikal untuk simpan & pratinjau."""
    if not pages_bgr:
        raise ValueError("Daftar halaman gambar kosong.")
    if len(pages_bgr) == 1:
        return pages_bgr[0]

    target_w = max(img.shape[1] for img in pages_bgr)
    normalized: list[np.ndarray] = []
    separator = np.full((12, target_w, 3), 220, dtype=np.uint8)
    for idx, img in enumerate(pages_bgr):
        h, w = img.shape[:2]
        if w != target_w:
            new_h = max(1, int(round(h * (target_w / float(w)))))
            resized = cv2.resize(img, (target_w, new_h), interpolation=cv2.INTER_AREA)
        else:
            resized = img
        if idx > 0:
            normalized.append(separator)
        normalized.append(resized)
    return np.vstack(normalized)


def extract_text_from_pdf(raw_bytes: bytes, max_chars: int = 4000) -> str | None:
    """Mengekstrak teks naskah soal dari PDF (jika bukan hasil scan gambar murni)."""
    try:
        doc = fitz.open(stream=raw_bytes, filetype="pdf")
        chunks: list[str] = []
        total_len = 0
        try:
            for page in doc:
                txt = page.get_text("text").strip()
                if txt:
                    chunks.append(txt)
                    total_len += len(txt)
                    if total_len >= max_chars:
                        break
        finally:
            doc.close()
        joined = "\n\n".join(chunks).strip()
        return joined[:max_chars] if joined else None
    except Exception:
        return None


def _score_predicate(pct: float) -> str:
    if pct >= 85.0:
        return "A"
    if pct >= 75.0:
        return "B"
    if pct >= 65.0:
        return "C"
    return "D"


def build_gradebook_csv(
    exam: Exam,
    submissions: list[Submission],
    missing_students: list[Student],
) -> bytes:
    """Menghasilkan rekap nilai kelas skala 0-100 dalam format CSV UTF-8."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    exam_max = round(sum(exam.correct_score * float(q.weight) for q in exam.questions), 2) or 100.0
    writer.writerow(
        [
            "No",
            "NIS / ID",
            "Nama Siswa",
            "Kelas",
            "Nilai Akhir (0-100)",
            "Predikat",
            "Poin Diperoleh",
            "Poin Maks",
            "Benar",
            "Salah",
            "Kosong",
            "Status",
        ]
    )
    for idx, sub in enumerate(submissions, start=1):
        nilai_100 = round(sub.percentage, 1)
        writer.writerow(
            [
                idx,
                sub.student_identifier or "-",
                sub.student_name,
                sub.class_name or exam.target_class or "-",
                f"{nilai_100:.1f}",
                _score_predicate(nilai_100),
                round(sub.total_score, 1),
                round(sub.max_score, 1),
                sub.correct_count,
                sub.wrong_count,
                sub.blank_count,
                "Perlu Review" if sub.needs_review else "Selesai",
            ]
        )
    start_missing = len(submissions) + 1
    for offset, stu in enumerate(missing_students):
        writer.writerow(
            [
                start_missing + offset,
                stu.student_identifier or "-",
                stu.full_name,
                stu.class_name or "-",
                "0.0",
                "-",
                0,
                exam_max,
                0,
                0,
                exam.total_questions,
                "Belum Mengumpulkan",
            ]
        )
    return buf.getvalue().encode("utf-8-sig")


def build_gradebook_xlsx(
    exam: Exam,
    submissions: list[Submission],
    missing_students: list[Student],
) -> bytes:
    """Menghasilkan buku nilai Excel (.xlsx) skala 0-100 lengkap dengan rincian per nomor."""
    wb = Workbook()
    ws_summary = wb.active
    assert ws_summary is not None
    ws_summary.title = "Rekap Nilai"

    header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)
    exam_max = round(sum(exam.correct_score * float(q.weight) for q in exam.questions), 2) or 100.0

    ws_summary.append([f"REKAP NILAI (SKALA 0-100): {exam.title}"])
    ws_summary.append(
        [
            f"Mata Pelajaran: {exam.subject or 'Umum'}",
            f"Kelas Target: {exam.target_class or 'Semua'}",
            f"Jumlah Soal: {exam.total_questions}",
        ]
    )
    ws_summary.append([])

    cols = [
        "No",
        "NIS / ID",
        "Nama Siswa",
        "Kelas",
        "Nilai Akhir (0-100)",
        "Predikat",
        "Poin Diperoleh",
        "Poin Maks",
        "Benar",
        "Salah",
        "Kosong",
        "Status",
    ]
    ws_summary.append(cols)
    header_row_idx = ws_summary.max_row
    for col_idx in range(1, len(cols) + 1):
        cell = ws_summary.cell(row=header_row_idx, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center")

    for idx, sub in enumerate(submissions, start=1):
        nilai_100 = round(sub.percentage, 1)
        ws_summary.append(
            [
                idx,
                sub.student_identifier or "-",
                sub.student_name,
                sub.class_name or exam.target_class or "-",
                nilai_100,
                _score_predicate(nilai_100),
                round(sub.total_score, 1),
                round(sub.max_score, 1),
                sub.correct_count,
                sub.wrong_count,
                sub.blank_count,
                "Perlu Review" if sub.needs_review else "Selesai",
            ]
        )

    start_missing = len(submissions) + 1
    for offset, stu in enumerate(missing_students):
        ws_summary.append(
            [
                start_missing + offset,
                stu.student_identifier or "-",
                stu.full_name,
                stu.class_name or "-",
                0.0,
                "-",
                0,
                exam_max,
                0,
                0,
                exam.total_questions,
                "Belum Mengumpulkan",
            ]
        )

    for col_cells in ws_summary.columns:
        max_len = max(len(str(c.value or "")) for c in col_cells)
        col_letter = col_cells[0].column_letter
        ws_summary.column_dimensions[col_letter].width = min(40, max(10, max_len + 3))

    # Sheet 2: Rincian Jawaban Per Nomor
    ws_detail = wb.create_sheet(title="Rincian Per Soal")
    detail_headers = ["Nama Siswa", "NIS"] + [
        f"#{q.number} ({q.answer_key})" for q in sorted(exam.questions, key=lambda x: x.number)
    ]
    ws_detail.append(detail_headers)
    for col_idx in range(1, len(detail_headers) + 1):
        c = ws_detail.cell(row=1, column=col_idx)
        c.fill = header_fill
        c.font = header_font

    for sub in submissions:
        ans_by_q = {r.question_number: (r.detected_answer or "-") for r in sub.results}
        row_vals = [sub.student_name, sub.student_identifier or "-"] + [
            ans_by_q.get(q.number, "-") for q in sorted(exam.questions, key=lambda x: x.number)
        ]
        ws_detail.append(row_vals)

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
