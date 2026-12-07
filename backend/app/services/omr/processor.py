from dataclasses import dataclass

import cv2
import numpy as np

from app.services.omr.layout import (
    CANVAS_HEIGHT,
    CANVAS_WIDTH,
    BubbleTarget,
    SheetLayout,
    compute_sheet_layout,
    get_canonical_marker_centers,
)
from app.services.omr.table_reader import TableCellRegion, read_table_sheet
from app.services.scoring.objective import DetectedAnswer, ScoredItem


@dataclass
class OMRReadOutput:
    """Keluaran pembacaan gambar LJK sebelum/sesudah overlay."""

    detected_answers: dict[int, DetectedAnswer]
    warped_color: np.ndarray
    layout: SheetLayout | None
    aligned_with_markers: bool
    regions: dict[int, list[TableCellRegion]] | None = None
    variant: str = "bubbles"
    header_box: tuple[int, int, int, int] | None = None
    table_crop_bgr: np.ndarray | None = None


def _order_quad_points(points: np.ndarray) -> np.ndarray:
    """Mengurutkan 4 titik sudut menjadi [Top-Left, Top-Right, Bottom-Right, Bottom-Left]."""
    rect = np.zeros((4, 2), dtype=np.float32)
    sums = points.sum(axis=1)
    diffs = np.diff(points, axis=1).reshape(-1)
    rect[0] = points[np.argmin(sums)]
    rect[2] = points[np.argmax(sums)]
    rect[1] = points[np.argmin(diffs)]
    rect[3] = points[np.argmax(diffs)]
    return rect


def _find_corner_markers(gray: np.ndarray) -> np.ndarray | None:
    """Mencari 4 kotak anchor hitam di sudut lembar LJK."""
    img_h, img_w = gray.shape[:2]
    img_area = float(img_h * img_w)

    # Estimasi kecerahan latar lokal (mengatasi bayangan & latar meja abu-abu/gelap)
    ksize = max(55, int(min(img_h, img_w) * 0.07) | 1)
    kernel_bg = cv2.getStructuringElement(cv2.MORPH_RECT, (ksize, ksize))
    local_bg = cv2.dilate(gray, kernel_bg)
    local_bg = np.maximum(local_bg, 1)
    normalized = cv2.divide(gray, local_bg, scale=255)

    blurred = cv2.GaussianBlur(normalized, (5, 5), 0)
    _, thresh = cv2.threshold(blurred, 165, 255, cv2.THRESH_BINARY_INV)

    contours, _ = cv2.findContours(thresh, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    candidates: list[tuple[float, np.ndarray]] = []

    min_area = img_area * 0.00045
    max_area = img_area * 0.025

    for cnt in contours:
        area = cv2.contourArea(cnt)
        if not (min_area <= area <= max_area):
            continue

        (_, _), (rw, rh), _ = cv2.minAreaRect(cnt)
        if rw == 0 or rh == 0:
            continue
        aspect = max(rw, rh) / min(rw, rh)
        extent = area / float(rw * rh)
        if not (aspect <= 1.40 and extent >= 0.82):
            continue

        peri = cv2.arcLength(cnt, True)
        approx = cv2.approxPolyDP(cnt, 0.04 * peri, True)
        if not (4 <= len(approx) <= 6):
            continue

        hull = cv2.convexHull(cnt)
        hull_area = cv2.contourArea(hull)
        solidity = area / hull_area if hull_area > 0 else 0.0
        if solidity < 0.85:
            continue

        moments = cv2.moments(cnt)
        if moments["m00"] == 0:
            continue
        cx = moments["m10"] / moments["m00"]
        cy = moments["m01"] / moments["m00"]
        candidates.append((area, np.array([cx, cy], dtype=np.float32)))

    if len(candidates) < 4:
        return None

    # Pilih kandidat paling dekat ke masing-masing 4 sudut gambar
    image_corners = np.array(
        [[0, 0], [img_w, 0], [img_w, img_h], [0, img_h]],
        dtype=np.float32,
    )
    pts = np.array([c[1] for c in candidates], dtype=np.float32)

    selected: list[np.ndarray] = []
    used_indices: set[int] = set()
    for corner in image_corners:
        dists = np.linalg.norm(pts - corner, axis=1)
        order = np.argsort(dists)
        chosen_idx = next((int(idx) for idx in order if int(idx) not in used_indices), None)
        if chosen_idx is None:
            return None
        used_indices.add(chosen_idx)
        selected.append(pts[chosen_idx])

    ordered = _order_quad_points(np.array(selected, dtype=np.float32))
    quad_area = cv2.contourArea(ordered)
    if quad_area < img_area * 0.25:
        return None
    return ordered


def _warp_to_canonical(image_bgr: np.ndarray) -> tuple[np.ndarray, bool]:
    """Meluruskan lembar jawaban ke kanvas kanonik 1000x1400."""
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    markers = _find_corner_markers(gray)
    if markers is not None:
        dst = get_canonical_marker_centers()
        matrix = cv2.getPerspectiveTransform(markers, dst)
        warped = cv2.warpPerspective(
            image_bgr,
            matrix,
            (CANVAS_WIDTH, CANVAS_HEIGHT),
            flags=cv2.INTER_LINEAR,
            borderValue=(255, 255, 255),
        )
        return warped, True

    resized = cv2.resize(image_bgr, (CANVAS_WIDTH, CANVAS_HEIGHT), interpolation=cv2.INTER_AREA)
    return resized, False


def _measure_bubble_fill(thresh_inv: np.ndarray, target: BubbleTarget) -> float:
    """Mengukur rasio piksel gelap di dalam lingkaran bagian dalam bulatan."""
    inner_r = max(3, int(round(target.radius * 0.72)))
    x1 = max(0, target.cx - inner_r)
    y1 = max(0, target.cy - inner_r)
    x2 = min(thresh_inv.shape[1], target.cx + inner_r + 1)
    y2 = min(thresh_inv.shape[0], target.cy + inner_r + 1)

    roi = thresh_inv[y1:y2, x1:x2]
    if roi.size == 0:
        return 0.0

    yy, xx = np.ogrid[y1:y2, x1:x2]
    mask = ((xx - target.cx) ** 2 + (yy - target.cy) ** 2) <= inner_r**2
    masked_pixels = roi[mask]
    if masked_pixels.size == 0:
        return 0.0
    return float(np.count_nonzero(masked_pixels) / masked_pixels.size)


def read_omr_sheet(
    image_bgr: np.ndarray,
    total_questions: int,
    choices_count: int = 5,
) -> OMRReadOutput:
    """Membaca gambar lembar jawaban pilihan ganda dan menghitung confidence tiap soal."""
    layout = compute_sheet_layout(total_questions=total_questions, choices_count=choices_count)
    warped_bgr, aligned_with_markers = _warp_to_canonical(image_bgr)

    warped_gray = cv2.cvtColor(warped_bgr, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(warped_gray, (5, 5), 0)
    thresh_inv = cv2.adaptiveThreshold(
        blurred,
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY_INV,
        35,
        12,
    )

    detected_answers: dict[int, DetectedAnswer] = {}
    for q_num, targets in layout.bubbles_by_question.items():
        ratios = [(t.choice, _measure_bubble_fill(thresh_inv, t)) for t in targets]
        ratios.sort(key=lambda item: item[1], reverse=True)

        top_choice, top_fill = ratios[0]
        second_fill = ratios[1][1] if len(ratios) > 1 else 0.0
        margin = top_fill - second_fill

        needs_review = not aligned_with_markers
        notes = None if aligned_with_markers else "Marker sudut tidak terdeteksi sempurna."

        if top_fill < 0.28:
            answer = None
            confidence = min(1.0, 0.55 + (0.28 - top_fill) * 1.6)
            if top_fill >= 0.18:
                needs_review = True
                notes = "Arsiran terlalu tipis/samar, mohon cek manual."
        elif second_fill >= 0.36 and margin < 0.22:
            answer = "MULTIPLE"
            confidence = 0.30
            needs_review = True
            notes = "Terdeteksi lebih dari satu bulatan terisi."
        else:
            answer = top_choice
            raw_conf = min(1.0, 0.45 + top_fill * 0.40 + margin * 0.35)
            confidence = raw_conf if aligned_with_markers else min(raw_conf, 0.72)
            if top_fill < 0.42 or margin < 0.15:
                needs_review = True
                notes = notes or "Kontras pilihan tipis, disarankan verifikasi."

        detected_answers[q_num] = DetectedAnswer(
            question_number=q_num,
            detected_answer=answer,
            confidence=round(confidence, 4),
            needs_review=needs_review,
            notes=notes,
        )

    return OMRReadOutput(
        detected_answers=detected_answers,
        warped_color=warped_bgr,
        layout=layout,
        aligned_with_markers=aligned_with_markers,
    )


def read_answer_sheet(
    image_bgr: np.ndarray,
    total_questions: int,
    choices_count: int = 5,
) -> OMRReadOutput:
    """Membaca LJK: utamakan template bulatan OMR, lalu jatuh ke LJK tabel cetak."""
    bubble_read = read_omr_sheet(
        image_bgr=image_bgr,
        total_questions=total_questions,
        choices_count=choices_count,
    )
    if bubble_read.aligned_with_markers:
        return bubble_read

    table_read = read_table_sheet(
        image_bgr=image_bgr,
        total_questions=total_questions,
        choices_count=choices_count,
    )
    if table_read is None:
        bubble_read.variant = "none"
        return bubble_read

    return OMRReadOutput(
        detected_answers=table_read.detected_answers,
        warped_color=table_read.aligned_image,
        layout=None,
        aligned_with_markers=False,
        regions=table_read.regions,
        variant="table",
        header_box=table_read.header_box,
        table_crop_bgr=table_read.table_crop_bgr,
    )


def _draw_answer_region(
    canvas: np.ndarray,
    target: BubbleTarget | TableCellRegion,
    color: tuple[int, int, int],
    thickness: int,
    pad: int = 0,
) -> None:
    """Menggambar penanda jawaban: bulatan OMR atau kotak sel LJK tabel."""
    polygon = getattr(target, "polygon", None)
    if polygon is not None:
        points = np.asarray(polygon, dtype=np.int32).reshape(-1, 1, 2)
        cv2.polylines(canvas, [points], True, color, thickness, cv2.LINE_AA)
        return
    cv2.circle(
        canvas,
        (int(target.cx), int(target.cy)),
        int(target.radius) + pad,
        color,
        thickness,
        cv2.LINE_AA,
    )


def render_grading_overlay(
    warped_bgr: np.ndarray,
    layout: SheetLayout | None,
    scored_items: list[ScoredItem],
    total_score: float,
    max_score: float,
    percentage: float,
    regions: dict[int, list[TableCellRegion]] | None = None,
) -> np.ndarray:
    """Menggambar visualisasi hasil koreksi (hijau=benar, merah=salah, kuning=review)."""
    overlay = warped_bgr.copy()
    item_map = {item.question_number: item for item in scored_items}
    regions_map = (
        regions if regions is not None else (layout.bubbles_by_question if layout else {})
    )

    for q_num, targets in regions_map.items():
        item = item_map.get(q_num)
        if item is None:
            continue

        by_choice = {t.choice: t for t in targets}
        expected_target = by_choice.get(item.expected_answer)
        detected_target = by_choice.get(item.detected_answer) if item.detected_answer else None

        if item.needs_review:
            color = (0, 180, 255)  # Oranye/kuning (BGR)
            if detected_target:
                _draw_answer_region(overlay, detected_target, color, 2, pad=4)
            elif expected_target:
                _draw_answer_region(overlay, expected_target, color, 2, pad=4)
        elif item.is_correct and detected_target:
            _draw_answer_region(overlay, detected_target, (40, 175, 50), 3, pad=3)
        else:
            if detected_target:
                _draw_answer_region(overlay, detected_target, (35, 45, 225), 3, pad=3)
            if expected_target:
                _draw_answer_region(overlay, expected_target, (40, 175, 50), 2, pad=3)

    # Stamp badge nilai skala 0-100 di pojok kanan atas; ukuran mengikuti resolusi lembar
    canvas_width = overlay.shape[1]
    if regions is not None:
        scale = max(1.0, canvas_width / 1000.0)
        badge_w, badge_h = int(215 * scale), int(74 * scale)
        x1, y1 = canvas_width - int(24 * scale) - badge_w, int(24 * scale)
    else:
        scale = 1.0
        badge_w, badge_h = 215, 74
        x1, y1 = 665, 56
    x2, y2 = x1 + badge_w, y1 + badge_h
    cv2.rectangle(overlay, (x1, y1), (x2, y2), (245, 248, 255), -1)
    cv2.rectangle(overlay, (x1, y1), (x2, y2), (30, 90, 200), 2)
    thickness = max(1, int(round(2 * scale)))
    cv2.putText(
        overlay,
        f"NILAI: {percentage:.1f} / 100",
        (x1 + int(13 * scale), y1 + int(32 * scale)),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.58 * scale,
        (20, 40, 140),
        thickness,
        cv2.LINE_AA,
    )
    cv2.putText(
        overlay,
        f"Poin: {total_score:g}/{max_score:g}",
        (x1 + int(13 * scale), y1 + int(62 * scale)),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.52 * scale,
        (30, 130, 50),
        thickness,
        cv2.LINE_AA,
    )
    return overlay
