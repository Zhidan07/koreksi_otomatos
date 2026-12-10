import csv
import io
from decimal import ROUND_HALF_UP, Decimal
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
    page_start: int = 0,
    page_limit: int | None = None,
) -> list[tuple[str, np.ndarray, bytes, str]]:
    """Mengekstrak satu atau banyak lembar gambar BGR dari unggahan gambar atau PDF.

    `page_start` (0-based) dan `page_limit` membatasi halaman PDF yang dirender,
    sehingga PDF satu kelas bisa diproses bertahap tanpa menghabiskan memori.
    """
    suffix = Path(filename).suffix.lower()
    if suffix == ".pdf":
        doc = fitz.open(stream=raw_bytes, filetype="pdf")
        pages: list[tuple[str, np.ndarray, bytes, str]] = []
        stem = Path(filename).stem
        try:
            begin = max(0, page_start)
            end = len(doc) if not page_limit else min(len(doc), begin + page_limit)
            for page_idx in range(begin, end):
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


def _round_half_up_1dec(val: float) -> int | float:
    """Membulatkan maksimal 1 angka di belakang koma (ROUND_HALF_UP); bulat penuh jadi int."""
    quantized = Decimal(str(val)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
    if quantized == quantized.to_integral_value():
        return int(quantized)
    return float(quantized)


def _round_half_up_int(val: float) -> int:
    """Membulatkan ke bilangan bulat terdekat memakai aturan sekolah (0,5 ke atas)."""
    return int(Decimal(str(val)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _format_comma_1dec(num: int | float) -> str:
    """Format teks CSV ramah Indonesia: bulat tanpa koma ('8'), desimal maks 1 ('8,3')."""
    if isinstance(num, int) or float(num).is_integer():
        return str(int(num))
    return f"{num:.1f}".replace(".", ",")


def compute_equated_scores(pct_0_100: float) -> tuple[int | float, int | float, int]:
    """Menghitung (Nilai Murni 0-10, Nilai Pondok 3-9,9, Nilai Rapor Negeri 70-95)."""
    clamped_pct = max(0.0, min(100.0, float(pct_0_100)))

    # 1. Nilai murni puluhan -> satuan (0 - 10), maks 1 angka di belakang koma jika ada
    murni_satuan = _round_half_up_1dec(clamped_pct / 10.0)

    # 2. Penyetaraan Nilai Pondok: rentang 3 s/d 9,9 (maks 1 angka di belakang koma jika ada)
    pondok_raw = 3.0 + (clamped_pct / 100.0) * (9.9 - 3.0)
    nilai_pondok = _round_half_up_1dec(min(9.9, max(3.0, pondok_raw)))

    # 3. Penyetaraan Nilai Rapor Negeri: rentang puluhan 70 s/d 95
    negeri_raw = 70.0 + (clamped_pct / 100.0) * (95.0 - 70.0)
    nilai_negeri = min(95, max(70, _round_half_up_int(negeri_raw)))

    return murni_satuan, nilai_pondok, nilai_negeri


def build_gradebook_csv(
    exam: Exam,
    submissions: list[Submission],
    missing_students: list[Student],
) -> bytes:
    """Menghasilkan rekap nilai kelas (Satuan, Pondok 3-9,9, Negeri 70-95) dalam CSV UTF-8."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "No",
            "NIS / ID",
            "Nama Siswa",
            "Kelas",
            "Nilai Murni (0-10)",
            "Nilai Pondok (3-9,9)",
            "Nilai Rapor Negeri (70-95)",
            "Predikat",
            "Benar",
            "Salah",
            "Kosong",
            "Status",
        ]
    )
    for idx, sub in enumerate(submissions, start=1):
        murni_10, pondok_10, negeri_100 = compute_equated_scores(sub.percentage)
        writer.writerow(
            [
                idx,
                sub.student_identifier or "-",
                sub.student_name,
                sub.class_name or exam.target_class or "-",
                _format_comma_1dec(murni_10),
                _format_comma_1dec(pondok_10),
                negeri_100,
                _score_predicate(sub.percentage),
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
                "-",
                "-",
                "-",
                "-",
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
    """Menghasilkan buku nilai Excel (.xlsx) lengkap dengan Nilai Satuan, Pondok, & Negeri."""
    wb = Workbook()
    ws_summary = wb.active
    assert ws_summary is not None
    ws_summary.title = "Rekap Nilai"

    header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
    pondok_fill = PatternFill(start_color="065F46", end_color="065F46", fill_type="solid")
    negeri_fill = PatternFill(start_color="1E40AF", end_color="1E40AF", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)
    center_align = Alignment(horizontal="center")

    ws_summary.append([f"REKAP NILAI UJIAN: {exam.title}"])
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
        "Nilai Murni (0-10)",
        "Nilai Pondok (3-9,9)",
        "Nilai Rapor Negeri (70-95)",
        "Predikat",
        "Benar",
        "Salah",
        "Kosong",
        "Status",
    ]
    ws_summary.append(cols)
    header_row_idx = ws_summary.max_row
    for col_idx in range(1, len(cols) + 1):
        cell = ws_summary.cell(row=header_row_idx, column=col_idx)
        if col_idx == 6:
            cell.fill = pondok_fill
        elif col_idx == 7:
            cell.fill = negeri_fill
        else:
            cell.fill = header_fill
        cell.font = header_font
        cell.alignment = center_align

    for idx, sub in enumerate(submissions, start=1):
        murni_10, pondok_10, negeri_100 = compute_equated_scores(sub.percentage)
        ws_summary.append(
            [
                idx,
                sub.student_identifier or "-",
                sub.student_name,
                sub.class_name or exam.target_class or "-",
                murni_10,
                pondok_10,
                negeri_100,
                _score_predicate(sub.percentage),
                sub.correct_count,
                sub.wrong_count,
                sub.blank_count,
                "Perlu Review" if sub.needs_review else "Selesai",
            ]
        )
        cur_row = ws_summary.max_row
        # Format 0.# menampilkan bulat tanpa '.0' (misal 8) & maks 1 desimal bila ada (misal 8,3)
        for c_idx in (5, 6):
            score_cell = ws_summary.cell(row=cur_row, column=c_idx)
            score_cell.number_format = (
                "0" if isinstance(score_cell.value, int) else "0.0"
            )
            score_cell.alignment = center_align
        negeri_cell = ws_summary.cell(row=cur_row, column=7)
        negeri_cell.number_format = "0"
        negeri_cell.alignment = center_align
        ws_summary.cell(row=cur_row, column=8).alignment = center_align

    start_missing = len(submissions) + 1
    for offset, stu in enumerate(missing_students):
        ws_summary.append(
            [
                start_missing + offset,
                stu.student_identifier or "-",
                stu.full_name,
                stu.class_name or "-",
                "-",
                "-",
                "-",
                "-",
                0,
                0,
                exam.total_questions,
                "Belum Mengumpulkan",
            ]
        )
        cur_row = ws_summary.max_row
        for c_idx in (5, 6, 7, 8):
            ws_summary.cell(row=cur_row, column=c_idx).alignment = center_align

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
