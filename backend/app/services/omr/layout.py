import math
from dataclasses import dataclass

import cv2
import numpy as np

CANVAS_WIDTH = 1000
CANVAS_HEIGHT = 1400
MARKER_OFFSET = 70
MARKER_SIZE = 44
ROWS_PER_COL = 25
CHOICE_LETTERS = ("A", "B", "C", "D", "E")


@dataclass(frozen=True)
class BubbleTarget:
    """Koordinat satu bulatan opsi jawaban pada kanvas kanonik."""

    question_number: int
    choice: str
    cx: int
    cy: int
    radius: int


@dataclass(frozen=True)
class SheetLayout:
    """Peta koordinat seluruh bulatan pada satu template LJK."""

    total_questions: int
    choices_count: int
    num_cols: int
    bubbles_by_question: dict[int, list[BubbleTarget]]


def get_canonical_marker_centers() -> np.ndarray:
    """Mengembalikan koordinat 4 pusat kotak marker sudut (TL, TR, BR, BL)."""
    return np.array(
        [
            [MARKER_OFFSET, MARKER_OFFSET],
            [CANVAS_WIDTH - MARKER_OFFSET, MARKER_OFFSET],
            [CANVAS_WIDTH - MARKER_OFFSET, CANVAS_HEIGHT - MARKER_OFFSET],
            [MARKER_OFFSET, CANVAS_HEIGHT - MARKER_OFFSET],
        ],
        dtype=np.float32,
    )


def compute_sheet_layout(total_questions: int, choices_count: int = 5) -> SheetLayout:
    """Menghitung koordinat deterministik setiap bulatan berdasarkan jumlah soal & opsi."""
    if not 1 <= total_questions <= 100:
        raise ValueError("Template standar mendukung 1 hingga 100 soal per lembar.")
    if not 2 <= choices_count <= 5:
        raise ValueError("Jumlah opsi pilihan ganda harus antara 2 sampai 5.")

    num_cols = max(1, math.ceil(total_questions / ROWS_PER_COL))
    grid_left = 120
    grid_right = 900
    grid_top = 280
    grid_bottom = 1280

    col_width = (grid_right - grid_left) / num_cols
    row_height = (grid_bottom - grid_top) / ROWS_PER_COL

    avail_w = col_width - 74
    bubble_step = min(56, max(22, int(avail_w / choices_count)))
    radius = min(14, max(8, int(bubble_step * 0.36)))

    bubbles_by_question: dict[int, list[BubbleTarget]] = {}
    for q_idx in range(total_questions):
        q_num = q_idx + 1
        col = q_idx // ROWS_PER_COL
        row = q_idx % ROWS_PER_COL

        col_x0 = grid_left + col * col_width
        bubbles_x0 = col_x0 + 60
        cy = int(grid_top + (row + 0.5) * row_height)

        row_bubbles: list[BubbleTarget] = []
        for c_idx in range(choices_count):
            cx = int(bubbles_x0 + bubble_step * (c_idx + 0.5))
            row_bubbles.append(
                BubbleTarget(
                    question_number=q_num,
                    choice=CHOICE_LETTERS[c_idx],
                    cx=cx,
                    cy=cy,
                    radius=radius,
                )
            )
        bubbles_by_question[q_num] = row_bubbles

    return SheetLayout(
        total_questions=total_questions,
        choices_count=choices_count,
        num_cols=num_cols,
        bubbles_by_question=bubbles_by_question,
    )


def render_ljk_template(
    title: str,
    total_questions: int,
    choices_count: int = 5,
    subject: str | None = None,
    sample_answers: dict[int, str | list[str]] | None = None,
    student_name_text: str | None = None,
) -> np.ndarray:
    """Menghasilkan gambar LJK standar (1000x1400) siap cetak atau untuk uji simulasi."""
    canvas = np.full((CANVAS_HEIGHT, CANVAS_WIDTH, 3), 255, dtype=np.uint8)
    layout = compute_sheet_layout(total_questions=total_questions, choices_count=choices_count)

    # 1. Gambar 4 anchor marker kotak hitam di sudut
    half = MARKER_SIZE // 2
    for mx, my in get_canonical_marker_centers():
        ix, iy = int(mx), int(my)
        cv2.rectangle(canvas, (ix - half, iy - half), (ix + half, iy + half), (0, 0, 0), -1)

    # 2. Header informasi ujian
    cv2.rectangle(canvas, (120, 48), (880, 235), (40, 40, 40), 2)
    cv2.putText(
        canvas,
        "LEMBAR JAWABAN KOMPUTER (LJK)",
        (140, 88),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.78,
        (20, 20, 20),
        2,
        cv2.LINE_AA,
    )
    header_subtitle = f"Ujian: {title[:48]}" + (f" | {subject[:28]}" if subject else "")
    cv2.putText(
        canvas,
        header_subtitle,
        (140, 125),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.58,
        (45, 45, 45),
        1,
        cv2.LINE_AA,
    )
    name_line = (
        f"Nama Siswa : {student_name_text[:38]}"
        if student_name_text
        else "Nama Siswa : ________________________________________"
    )
    cv2.putText(
        canvas,
        name_line,
        (140, 170),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.58,
        (45, 45, 45),
        1,
        cv2.LINE_AA,
    )
    cv2.putText(
        canvas,
        "NIS / ID   : _______________________   Kelas : ________",
        (140, 210),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.58,
        (45, 45, 45),
        1,
        cv2.LINE_AA,
    )

    # 3. Gambar label kolom & bulatan soal
    for q_num, targets in layout.bubbles_by_question.items():
        first = targets[0]
        label_x = first.cx - 64
        cv2.putText(
            canvas,
            f"{q_num:02d}.",
            (max(120, label_x), first.cy + 5),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.52,
            (30, 30, 30),
            1,
            cv2.LINE_AA,
        )

        selected = sample_answers.get(q_num) if sample_answers else None
        selected_set = (
            set(selected)
            if isinstance(selected, (list, tuple, set))
            else ({selected} if selected else set())
        )

        for target in targets:
            cv2.circle(
                canvas,
                (target.cx, target.cy),
                target.radius,
                (35, 35, 35),
                2,
                cv2.LINE_AA,
            )
            if target.choice in selected_set:
                cv2.circle(
                    canvas,
                    (target.cx, target.cy),
                    max(4, target.radius - 2),
                    (25, 25, 25),
                    -1,
                    cv2.LINE_AA,
                )
            else:
                font_scale = 0.38 if target.radius >= 11 else 0.30
                cv2.putText(
                    canvas,
                    target.choice,
                    (target.cx - 4, target.cy + 4),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    font_scale,
                    (110, 110, 110),
                    1,
                    cv2.LINE_AA,
                )

    return canvas

