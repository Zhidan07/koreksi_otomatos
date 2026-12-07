"""Pembaca LJK bergaya tabel cetak (NO | A | B | C | D | E).

Banyak sekolah memakai lembar jawaban berupa tabel: siswa menandai jawaban dengan
coretan/centang melewati huruf pilihan, bukan mengarsir bulatan OMR. Modul ini
mendeteksi garis tabel, memotong setiap sel jawaban, lalu memilih sel yang tintanya
paling menonjol dibanding sel tanpa tanda pada kolom yang sama.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass

import cv2
import numpy as np

from app.services.scoring.objective import DetectedAnswer

_ROW_PROFILE_THRESHOLDS = (0.35, 0.25, 0.19)
_MAX_SKEW_DEG = 8.0
_LETTER_MID_MIN = 0.25
_LETTER_OUTER_RATIO = 1.28
_LETTER_MIN_SEPARATION = 18

# Bagian dalam sel yang diukur: tepi sel dibuang karena garis tabel, coretan panjang
# tetangga, dan noda scan menumpuk di pinggir. Tiga ukuran dipakai bergantian: coretan
# panjang paling jelas di kotak sempit, sedangkan lingkaran kecil di tepi sel paling
# jelas di kotak lebar. Bila ketiganya tidak sepakat, baris ditandai untuk dicek guru.
_INSET_CONFIGS: tuple[tuple[float, float], ...] = (
    (0.18, 0.15),
    (0.14, 0.12),
    (0.22, 0.18),
)

# Sel dianggap bertanda bila tinta tambahannya (relatif terhadap sel kosong pada kolom
# yang sama) melewati ambang ini.
_MARK_EXCESS_MIN = 0.022
_MARK_EXCESS_SOFT = 0.014
_SECOND_MARK_MIN = 0.040
_MULTIPLE_MARGIN = 0.008
_BASELINE_PERCENTILE = 15


@dataclass(frozen=True)
class TableCellRegion:
    """Satu sel jawaban pada LJK tabel (dipakai untuk menggambar overlay koreksi)."""

    question_number: int
    choice: str
    polygon: np.ndarray
    cx: int
    cy: int
    radius: int


@dataclass
class TableSheetRead:
    """Hasil pembacaan LJK tabel."""

    detected_answers: dict[int, DetectedAnswer]
    regions: dict[int, list[TableCellRegion]]
    aligned_image: np.ndarray
    rows_found: int
    cols_found: int
    header_box: tuple[int, int, int, int] | None = None
    table_crop_bgr: np.ndarray | None = None


def _ink_mask(gray: np.ndarray) -> np.ndarray:
    """Binerisasi tinta dengan normalisasi latar agar garis tabel tipis tetap terbaca."""
    background = cv2.GaussianBlur(gray, (0, 0), 25)
    normalized = cv2.divide(gray, np.maximum(background, 1), scale=255)
    return cv2.adaptiveThreshold(
        normalized,
        255,
        cv2.ADAPTIVE_THRESH_MEAN_C,
        cv2.THRESH_BINARY_INV,
        25,
        6,
    )


def _crop_to_paper(image_bgr: np.ndarray) -> np.ndarray:
    """Memotong area kertas putih bila lembar difoto di atas meja/latar lebih gelap."""
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (9, 9), 0)
    _, mask = cv2.threshold(blurred, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return image_bgr

    height, width = gray.shape[:2]
    frame_area = float(height * width)
    largest = max(contours, key=cv2.contourArea)
    if cv2.contourArea(largest) < frame_area * 0.25:
        return image_bgr

    x, y, crop_w, crop_h = cv2.boundingRect(largest)
    if crop_w * crop_h > frame_area * 0.97:
        return image_bgr

    margin = max(2, int(min(crop_w, crop_h) * 0.01))
    left = max(0, x - margin)
    top = max(0, y - margin)
    right = min(width, x + crop_w + margin)
    bottom = min(height, y + crop_h + margin)
    return image_bgr[top:bottom, left:right]


def _profile_peakiness(ink: np.ndarray, angle: float) -> float:
    """Skor ketajaman profil baris setelah mask diputar sebesar sudut tertentu."""
    height, width = ink.shape[:2]
    matrix = cv2.getRotationMatrix2D((width / 2.0, height / 2.0), angle, 1.0)
    rotated = cv2.warpAffine(
        ink,
        matrix,
        (width, height),
        flags=cv2.INTER_NEAREST,
        borderValue=0,
    )
    profile = rotated.sum(axis=1, dtype=np.float64) / 255.0
    if profile.size < 2:
        return 0.0
    return float(np.sum(np.diff(profile) ** 2))


def _estimate_skew_deg(ink: np.ndarray) -> float:
    """Memperkirakan kemiringan lembar: sudut yang membuat garis tabel paling tajam."""
    height, width = ink.shape[:2]
    if height < 40 or width < 40:
        return 0.0

    scale = min(1.0, 720.0 / max(height, width))
    small = (
        cv2.resize(ink, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        if scale < 1.0
        else ink
    )

    best_angle = 0.0
    best_score = _profile_peakiness(small, 0.0)
    for angle in np.arange(-_MAX_SKEW_DEG, _MAX_SKEW_DEG + 0.01, 1.0):
        score = _profile_peakiness(small, float(angle))
        if score > best_score:
            best_score, best_angle = score, float(angle)
    for step in (0.5, 0.1):
        for _ in range(12):
            improved = False
            for offset in (-step, step):
                angle = best_angle + offset
                if abs(angle) > _MAX_SKEW_DEG + 0.5:
                    continue
                score = _profile_peakiness(small, angle)
                if score > best_score:
                    best_score, best_angle = score, angle
                    improved = True
            if not improved:
                break
    return round(best_angle, 2)


def _deskew(image_bgr: np.ndarray, angle_deg: float) -> np.ndarray:
    """Memutar lembar agar garis tabel tegak lurus terhadap sumbu gambar."""
    if abs(angle_deg) < 0.12:
        return image_bgr
    height, width = image_bgr.shape[:2]
    matrix = cv2.getRotationMatrix2D((width / 2.0, height / 2.0), angle_deg, 1.0)
    return cv2.warpAffine(
        image_bgr,
        matrix,
        (width, height),
        flags=cv2.INTER_CUBIC,
        borderValue=(255, 255, 255),
    )


def _cluster_positions(values: np.ndarray, max_gap: int) -> list[float]:
    """Mengelompokkan posisi piksel berdekatan menjadi satu garis."""
    clusters: list[list[int]] = []
    for value in values:
        position = int(value)
        if clusters and position - clusters[-1][-1] <= max_gap:
            clusters[-1].append(position)
        else:
            clusters.append([position])
    return [float(np.mean(cluster)) for cluster in clusters]


def _longest_regular_run(centers: list[float]) -> list[float]:
    """Mengambil deretan garis dengan jarak (pitch) paling konsisten dan paling panjang."""
    best: list[float] = []
    total = len(centers)
    for start in range(total):
        sequence = [centers[start]]
        index = start + 1
        while index < total:
            gap = centers[index] - sequence[-1]
            pitch = (
                (sequence[-1] - sequence[0]) / (len(sequence) - 1)
                if len(sequence) > 1
                else gap
            )
            if 18.0 <= gap <= 95.0 and abs(gap - pitch) <= 3.5:
                sequence.append(centers[index])
                index += 1
                continue
            if len(sequence) >= 2 and gap < 18.0:
                index += 1
                continue
            break
        if len(sequence) > len(best):
            best = sequence
    return _extend_backwards(centers, best)


def _extend_backwards(centers: list[float], sequence: list[float]) -> list[float]:
    """Menyambung garis di atas deretan terpilih bila jaraknya masih seirama."""
    if len(sequence) < 3:
        return sequence
    pitch = (sequence[-1] - sequence[0]) / (len(sequence) - 1)
    tolerance = max(3.5, pitch * 0.25)
    for _ in range(3):
        above = [value for value in centers if 0 < sequence[0] - value <= pitch * 1.4]
        if not above:
            break
        previous = min(above, key=lambda value: abs((sequence[0] - value) - pitch))
        if abs((sequence[0] - previous) - pitch) > tolerance:
            break
        sequence.insert(0, previous)
    return sequence


def _find_row_rules(ink: np.ndarray) -> list[float]:
    """Mendeteksi posisi vertikal garis-garis pemisah baris tabel jawaban."""
    height, width = ink.shape[:2]
    x0, x1 = int(width * 0.04), int(width * 0.96)
    if x1 - x0 < 50:
        return []

    # Dilasi vertikal kecil membuat garis yang sedikit miring tetap terdeteksi
    # sebagai satu puncak profil. Coba ambang bertingkat agar garis tabel tipis
    # pada hasil scan CamScanner tetap terbaca utuh semua barisnya.
    band = cv2.dilate(ink[:height, x0:x1], np.ones((3, 1), dtype=np.uint8))
    profile = band.sum(axis=1) / 255.0
    span = float(x1 - x0)

    best_run: list[float] = []
    for threshold in _ROW_PROFILE_THRESHOLDS:
        candidates = np.where(profile > span * threshold)[0]
        centers = _cluster_positions(candidates, max_gap=2)
        run = _longest_regular_run(centers)
        if len(run) > len(best_run):
            best_run = run
        if len(best_run) >= 26:
            break
    return best_run


def _column_centers(ink: np.ndarray, row_bounds: list[tuple[float, float]]) -> list[float]:
    """Pusat kolom dari huruf/angka yang tercetak di tengah setiap baris.

    Garis kolom LJK hasil scan sering sangat pudar dan terputus, sedangkan huruf
    A-E tercetak di semua baris. Tinta di pita tengah sel menandai posisi huruf;
    tinta di pita atas/bawah (tempat garis tabel lewat) menandai garis.
    """
    height, width = ink.shape[:2]
    mid_sum = np.zeros(width, dtype=np.float64)
    outer_sum = np.zeros(width, dtype=np.float64)
    mid_rows = 0
    outer_rows = 0

    for y0, y1 in row_bounds:
        top, bottom = int(round(y0)), int(round(y1))
        band = bottom - top
        if band < 14:
            continue
        pad = max(3, int(band * 0.10))
        mid_top = max(0, top + int(band * 0.24))
        mid_bottom = min(height, bottom - int(band * 0.24))
        if mid_bottom - mid_top < 4:
            continue
        mid_sum += ink[mid_top:mid_bottom].sum(axis=0) / 255.0
        mid_rows += mid_bottom - mid_top
        top_strip = ink[min(height, top + pad) : mid_top]
        bottom_strip = ink[mid_bottom : max(0, bottom - pad)]
        outer_sum += top_strip.sum(axis=0) / 255.0
        outer_sum += bottom_strip.sum(axis=0) / 255.0
        outer_rows += top_strip.shape[0] + bottom_strip.shape[0]

    if mid_rows == 0 or outer_rows == 0:
        return []

    mid_cov = mid_sum / float(mid_rows)
    outer_cov = outer_sum / float(outer_rows)
    kernel = np.ones(5, dtype=np.float32) / 5.0
    mid_smooth = np.convolve(mid_cov, kernel, mode="same")
    outer_smooth = np.convolve(outer_cov, kernel, mode="same")

    centers: list[float] = []
    for x in range(2, width - 2):
        value = float(mid_smooth[x])
        if value < _LETTER_MID_MIN:
            continue
        if value < mid_smooth[x - 1] or value < mid_smooth[x + 1]:
            continue
        # Garis vertikal tabel juga bertinta hampir penuh di pita atas/bawah sel;
        # huruf cetak jauh lebih pekat di pita tengah dibanding pita atas/bawah.
        if value <= outer_smooth[x] * _LETTER_OUTER_RATIO:
            continue
        if centers and x - centers[-1] <= _LETTER_MIN_SEPARATION:
            if value > mid_smooth[int(round(centers[-1]))]:
                centers[-1] = float(x)
            continue
        centers.append(float(x))
    return centers


def _fit_uniform_grid(peaks: list[float]) -> tuple[list[float], float]:
    """Merapikan pusat kolom menjadi deret berjarak sama (mengurangi noise huruf)."""
    if len(peaks) < 2:
        return list(peaks), 0.0
    gaps = np.diff(peaks)
    pitch = float(np.median(gaps))
    if pitch <= 1.0:
        return list(peaks), 0.0
    anchor = float(np.median([value - index * pitch for index, value in enumerate(peaks)]))
    return [anchor + index * pitch for index in range(len(peaks))], pitch


def _split_blocks(columns: list[float]) -> list[list[float]]:
    """Memisahkan kolom menjadi blok tabel (umumnya dua blok berdampingan)."""
    if len(columns) < 2:
        return []
    gaps = np.diff(columns)
    normal_gaps = [float(g) for g in gaps if 25.0 <= g <= 140.0]
    pitch = float(np.median(normal_gaps)) if normal_gaps else float(np.median(gaps))
    if pitch <= 0:
        return []
    blocks: list[list[float]] = [[columns[0]]]
    for index, gap in enumerate(gaps):
        if gap > pitch * 2.4:
            blocks.append([columns[index + 1]])
        else:
            blocks[-1].append(columns[index + 1])

    # Pulihkan 1 kolom yang terlewat (jarak ~2x pitch) dalam blok akibat coretan rapat
    repaired_blocks: list[list[float]] = []
    for block in blocks:
        if len(block) < 2:
            continue
        b_gaps = [g for g in np.diff(block) if g < pitch * 1.45]
        b_pitch = float(np.median(b_gaps)) if b_gaps else pitch
        fixed = [block[0]]
        for col_x in block[1:]:
            step = col_x - fixed[-1]
            if b_pitch * 1.65 <= step <= b_pitch * 2.45:
                fixed.append((fixed[-1] + col_x) / 2.0)
            fixed.append(col_x)
        repaired_blocks.append(fixed)
    return [block for block in repaired_blocks if len(block) >= 2]


def _cell_ink_ratio(
    ink: np.ndarray,
    x0: float,
    x1: float,
    y0: float,
    y1: float,
    inset_x_ratio: float,
    inset_y_ratio: float,
) -> float:
    """Rasio piksel bertinta pada bagian tengah satu sel jawaban."""
    width = max(1, int(round(x1 - x0)))
    height = max(1, int(round(y1 - y0)))
    inset_x = max(2, int(round(width * inset_x_ratio)))
    inset_y = max(2, int(round(height * inset_y_ratio)))
    left = int(round(x0)) + inset_x
    right = int(round(x1)) - inset_x
    top = int(round(y0)) + inset_y
    bottom = int(round(y1)) - inset_y
    if right - left < 3 or bottom - top < 3:
        return 0.0
    roi = ink[top:bottom, left:right]
    return float(np.count_nonzero(roi)) / float(roi.size)


def _column_baselines(values: np.ndarray) -> np.ndarray:
    """Tinta dasar (tanpa tanda) tiap kolom, diambil dari baris paling kosong."""
    baselines = np.percentile(values, _BASELINE_PERCENTILE, axis=0)
    if baselines.size > 1:
        reference = float(np.median(baselines))
        # Hanya koreksi jika seluruh baris pada satu kolom bertinta tebal tidak wajar
        # (>1.75x median), bukan karena huruf cetak tertentu (mis. 'D') sedikit lebih lebar.
        for index, baseline in enumerate(baselines):
            if reference > 1e-4 and baseline > reference * 1.75:
                baselines[index] = reference
    return baselines


def _classify_row(
    question_number: int,
    choices: list[str],
    values: np.ndarray,
    baselines: np.ndarray,
) -> DetectedAnswer:
    """Menentukan pilihan yang ditandai dari tinta tambahan pada tiap sel satu baris."""
    if values.size == 0:
        return DetectedAnswer(
            question_number=question_number,
            detected_answer=None,
            confidence=0.5,
            needs_review=True,
            notes="Sel jawaban tidak terbaca pada baris ini.",
        )

    excess = values - baselines
    order = sorted(range(len(excess)), key=lambda idx: float(excess[idx]), reverse=True)
    top_index = order[0]
    top = float(excess[top_index])
    second = float(excess[order[1]]) if len(order) > 1 else 0.0
    margin = top - second

    if top < _MARK_EXCESS_MIN:
        if top >= _MARK_EXCESS_SOFT:
            return DetectedAnswer(
                question_number=question_number,
                detected_answer=None,
                confidence=0.55,
                needs_review=True,
                notes="Tanda jawaban terlalu tipis/samar; mohon cek manual.",
            )
        return DetectedAnswer(
            question_number=question_number,
            detected_answer=None,
            confidence=0.92,
        )

    if second >= _MARK_EXCESS_MIN and margin < _MULTIPLE_MARGIN:
        return DetectedAnswer(
            question_number=question_number,
            detected_answer="MULTIPLE",
            confidence=0.30,
            needs_review=True,
            notes="Lebih dari satu pilihan tampak ditandai pada baris ini.",
        )

    confidence = min(
        0.99,
        0.60 + 0.5 * min(1.0, max(0.0, top) / 0.09) + 0.3 * min(1.0, margin / 0.05),
    )
    needs_review = second >= _SECOND_MARK_MIN or top < 0.035
    return DetectedAnswer(
        question_number=question_number,
        detected_answer=choices[top_index],
        confidence=round(confidence, 4),
        needs_review=needs_review,
        notes=(
            "Ada tanda lain yang cukup kuat pada baris ini; mohon verifikasi."
            if needs_review
            else None
        ),
    )


def _combine_answers(answers: list[DetectedAnswer]) -> DetectedAnswer:
    """Menggabungkan hasil baca dari beberapa ukuran kotak sel.

    Jawaban hanya dianggap pasti bila semua ukuran memberi pilihan yang sama; selisih
    pendapat berarti tanda pada baris itu meragukan sehingga guru perlu mengeceknya.
    """
    first = answers[0]
    labels = [answer.detected_answer for answer in answers]
    if len(set(labels)) == 1:
        return first

    label = Counter(labels).most_common(1)[0][0]
    return DetectedAnswer(
        question_number=first.question_number,
        detected_answer=label,
        confidence=round(first.confidence * 0.7, 4),
        needs_review=True,
        notes="Tanda jawaban tidak konsisten saat dibaca ulang; mohon cek manual.",
    )


def read_table_sheet(
    image_bgr: np.ndarray,
    total_questions: int,
    choices_count: int = 5,
) -> TableSheetRead | None:
    """Membaca LJK tabel cetak; mengembalikan None bila grid tabel tidak ditemukan."""
    if image_bgr is None or image_bgr.size == 0:
        return None
    if total_questions <= 0 or not 2 <= choices_count <= 5:
        return None

    paper = _crop_to_paper(image_bgr)
    gray = cv2.cvtColor(paper, cv2.COLOR_BGR2GRAY)
    deskewed = _deskew(paper, _estimate_skew_deg(_ink_mask(gray)))
    ink = _ink_mask(cv2.cvtColor(deskewed, cv2.COLOR_BGR2GRAY))

    row_rules = _find_row_rules(ink)
    if len(row_rules) < 6:
        return None

    table_top = int(round(row_rules[0]))
    table_bottom = int(round(row_rules[-1]))
    crop_top = max(0, table_top - 48)
    crop_bottom = min(deskewed.shape[0], table_bottom + 24)
    table_crop = deskewed[crop_top:crop_bottom, :].copy()

    # Baris pertama di dalam tabel adalah judul kolom ("NO | JAWABAN").
    row_bounds = list(zip(row_rules[:-1], row_rules[1:], strict=False))[1:]
    if len(row_bounds) < 3:
        return None

    blocks = _split_blocks(_column_centers(ink, row_bounds))
    if not blocks:
        return None

    rows_per_block = len(row_bounds)
    letters = ["A", "B", "C", "D", "E"][:choices_count]

    detected: dict[int, DetectedAnswer] = {}
    regions: dict[int, list[TableCellRegion]] = {}
    usable_blocks = 0

    for block_index, block in enumerate(blocks):
        if len(block) < choices_count:
            continue
        centers, pitch = _fit_uniform_grid(block)
        if pitch < 20.0:
            continue

        # Jika hanya blok sebelah kanan terdeteksi (mis. x_mid > 52% lebar kertas pada LJK 2 blok),
        # hindari memetakan blok kanan ke nomor 1..25!
        block_mid_x = (centers[0] + centers[-1]) / 2.0
        effective_block_index = block_index
        if (
            len(blocks) == 1
            and total_questions > rows_per_block
            and block_mid_x > deskewed.shape[1] * 0.52
        ):
            effective_block_index = 1

        bounds: list[tuple[float, float]] = []
        for index, center in enumerate(centers):
            left = (centers[index - 1] + center) / 2.0 if index > 0 else center - pitch / 2.0
            right = (
                (center + centers[index + 1]) / 2.0
                if index + 1 < len(centers)
                else center + pitch / 2.0
            )
            bounds.append((left, right))
        answer_pairs = bounds[-choices_count:]

        measurements: list[tuple[np.ndarray, np.ndarray]] = []
        for inset_x_ratio, inset_y_ratio in _INSET_CONFIGS:
            values = np.zeros((rows_per_block, len(answer_pairs)), dtype=np.float32)
            for row_index, (y0, y1) in enumerate(row_bounds):
                for column_index, (x0, x1) in enumerate(answer_pairs):
                    values[row_index, column_index] = _cell_ink_ratio(
                        ink,
                        x0,
                        x1,
                        y0,
                        y1,
                        inset_x_ratio,
                        inset_y_ratio,
                    )
            measurements.append((values, _column_baselines(values)))

        block_has_answer = False
        for row_index, (y0, y1) in enumerate(row_bounds):
            question_number = effective_block_index * rows_per_block + row_index + 1
            if question_number > total_questions:
                break

            detected[question_number] = _combine_answers(
                [
                    _classify_row(
                        question_number,
                        letters,
                        row_values[row_index],
                        baselines,
                    )
                    for row_values, baselines in measurements
                ]
            )

            cells: list[TableCellRegion] = []
            for choice, (x0, x1) in zip(letters, answer_pairs, strict=False):
                left, right = int(round(x0)), int(round(x1))
                top, bottom = int(round(y0)), int(round(y1))
                cells.append(
                    TableCellRegion(
                        question_number=question_number,
                        choice=choice,
                        polygon=np.array(
                            [
                                [left, top],
                                [right, top],
                                [right, bottom],
                                [left, bottom],
                            ],
                            dtype=np.int32,
                        ),
                        cx=(left + right) // 2,
                        cy=(top + bottom) // 2,
                        radius=max(6, min(right - left, bottom - top) // 2),
                    )
                )
            regions[question_number] = cells
            block_has_answer = True

        if block_has_answer:
            usable_blocks += 1

    if usable_blocks == 0 or not detected:
        return None

    return TableSheetRead(
        detected_answers=detected,
        regions=regions,
        aligned_image=deskewed,
        rows_found=rows_per_block,
        cols_found=len(blocks[0]) - 1,
        header_box=(0, table_top, 0, deskewed.shape[1]),
        table_crop_bgr=table_crop,
    )


def render_table_ljk_sheet(
    total_questions: int,
    choices_count: int = 5,
    sample_marks: dict[int, str] | None = None,
    rows_per_block: int = 25,
) -> np.ndarray:
    """Membuat gambar LJK tabel (mirip lembar cetak sekolah) untuk pengujian pembaca."""
    letters = ["A", "B", "C", "D", "E"][:choices_count]
    blocks = max(1, int(np.ceil(total_questions / rows_per_block)))
    no_width = 70
    cell_width = 78
    cell_height = 34
    header_height = 38
    block_gap = 46
    margin_left = 80
    top = 120

    block_width = no_width + cell_width * choices_count
    width = margin_left * 2 + block_width * blocks + block_gap * (blocks - 1)
    height = top + header_height + cell_height * rows_per_block + 60
    canvas = np.full((height, width, 3), 255, dtype=np.uint8)

    marks = sample_marks or {}

    for block in range(blocks):
        x_start = margin_left + block * (block_width + block_gap)
        table_top = top
        table_bottom = top + header_height + cell_height * rows_per_block

        cv2.rectangle(
            canvas,
            (x_start, table_top),
            (x_start + block_width, table_bottom),
            (0, 0, 0),
            2,
        )
        cv2.line(
            canvas,
            (x_start, table_top + header_height),
            (x_start + block_width, table_top + header_height),
            (0, 0, 0),
            2,
        )
        for row in range(1, rows_per_block + 1):
            y = table_top + header_height + row * cell_height
            cv2.line(canvas, (x_start, y), (x_start + block_width, y), (0, 0, 0), 1)

        cv2.putText(
            canvas,
            "NO",
            (x_start + 16, table_top + 26),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (0, 0, 0),
            1,
            cv2.LINE_AA,
        )
        cv2.putText(
            canvas,
            "JAWABAN",
            (x_start + no_width + 16, table_top + 26),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (0, 0, 0),
            1,
            cv2.LINE_AA,
        )

        for column in range(choices_count + 1):
            x = x_start + no_width + column * cell_width
            cv2.line(canvas, (x, table_top), (x, table_bottom), (0, 0, 0), 1)

        for row in range(rows_per_block):
            question_number = block * rows_per_block + row + 1
            y = table_top + header_height + row * cell_height
            cv2.putText(
                canvas,
                str(question_number),
                (x_start + 14, y + 24),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.5,
                (0, 0, 0),
                1,
                cv2.LINE_AA,
            )
            for column, letter in enumerate(letters):
                x = x_start + no_width + column * cell_width
                cv2.putText(
                    canvas,
                    letter,
                    (x + cell_width // 2 - 6, y + 25),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.5,
                    (90, 90, 90),
                    1,
                    cv2.LINE_AA,
                )

            marked = marks.get(question_number)
            if marked in letters:
                column = letters.index(marked)
                x = x_start + no_width + column * cell_width
                cv2.line(
                    canvas,
                    (x + 10, y + cell_height - 6),
                    (x + cell_width - 6, y + 7),
                    (20, 20, 20),
                    3,
                    cv2.LINE_AA,
                )

    return canvas
