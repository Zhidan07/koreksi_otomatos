import asyncio
import base64
import json
import mimetypes
import sys
from pathlib import Path
from typing import Any

import cv2
import httpx
import numpy as np
from google import genai
from google.genai import errors as genai_errors
from pydantic import BaseModel, Field

from app.core.config import settings
from app.models.exam import Exam, Submission
from app.services.scoring.arabic import normalize_choice_token
from app.services.scoring.objective import DetectedAnswer

SUPPORTED_IMAGE_MIMES = {"image/png", "image/jpeg", "image/webp"}


class ExtractedHeaderIdentity(BaseModel):
    student_name: str | None = Field(
        default=None, description="Nama siswa yang tertulis pada bagian atas lembar jawaban."
    )
    student_identifier: str | None = Field(
        default=None, description="NIS / NISN / ID siswa jika tertulis pada lembar jawaban."
    )
    class_name: str | None = Field(
        default=None, description="Nama kelas jika tertulis pada lembar jawaban."
    )


class DiagnosticSchema(BaseModel):
    mastery_level: str = Field(
        description="Kategori penguasaan: Sangat Baik, Baik, Cukup, atau Perlu Pendampingan."
    )
    summary: str = Field(description="Ringkasan 2-3 kalimat performa siswa.")
    strengths: list[str] = Field(description="Daftar poin kekuatan penguasaan materi siswa.")
    weaknesses: list[str] = Field(
        description="Daftar nomor/topik yang keliru beserta analisis singkat."
    )
    review_recommendations: list[str] = Field(
        description="Saran verifikasi manual jika ada pembacaan meragukan."
    )
    study_advice: str = Field(description="Saran belajar konkret untuk siswa.")


class AIQuestionGradeItem(BaseModel):
    question_number: int = Field(description="Nomor urut soal global sesuai daftar soal.")
    transcribed_answer: str | None = Field(
        default=None,
        description=(
            "Jawaban siswa yang terbaca (huruf A-E atau أ-هـ untuk PG, "
            "atau teks Arab/Latin untuk isian/esai)."
        ),
    )
    verdict: str = Field(
        description="Hasil evaluasi: BENAR, SEBAGIAN, SALAH, atau KOSONG."
    )
    confidence: float = Field(
        default=0.9,
        description="Keyakinan pembacaan & penilaian dari 0.0 hingga 1.0.",
    )
    notes: str | None = Field(
        default=None,
        description=(
            "Catatan singkat alasan penilaian (termasuk catatan harakat bila mode ketat)."
        ),
    )


class AIFullSheetGradeSchema(BaseModel):
    student_name: str | None = Field(default=None)
    student_identifier: str | None = Field(default=None)
    class_name: str | None = Field(default=None)
    items: list[AIQuestionGradeItem]
    diagnostic: DiagnosticSchema


def _normalize_gemini_model(raw_model: str) -> str:
    """Mengganti model seri 1.5/2.0/2.5 yang deprecated ke gemini-4-hydrogen."""
    cleaned = raw_model.strip()
    if any(cleaned.startswith(prefix) for prefix in ("gemini-1.5", "gemini-2.0", "gemini-2.5")):
        return "gemini-4-hydrogen"
    return cleaned or "gemini-4-hydrogen"


_SHARED_ASYNC_IPV4_CLIENT: httpx.AsyncClient | None = None
_SHARED_SYNC_IPV4_CLIENT: httpx.Client | None = None

# Batas waktu tegas per jenis panggilan: tanpa ini SDK bisa menunggu retry 429 selama belasan jam.
_HEADER_IDENTITY_TIMEOUT_SEC = 45.0
_DIAGNOSTIC_TIMEOUT_SEC = 75.0
_FULL_SHEET_TIMEOUT_SEC = 110.0


def _gemini_failure_reason(exc: BaseException) -> str:
    """Mengklasifikasikan kegagalan Gemini: quota (429), overloaded (503/5xx), not_found, error."""
    code = getattr(exc, "code", None) if isinstance(exc, genai_errors.APIError) else None
    if code == 429:
        return "quota"
    if code in {500, 502, 503, 504}:
        return "overloaded"
    if code == 404:
        return "not_found"

    text = f"{type(exc).__name__} {exc}".lower()
    if "429" in text or "resource_exhausted" in text or "quota" in text:
        return "quota"
    if (
        "503" in text
        or "service_unavailable" in text
        or "high demand" in text
        or "unavailable" in text
        or "overloaded" in text
    ):
        return "overloaded"
    if "404" in text or "not_found" in text or "no longer available" in text:
        return "not_found"
    return "error"


class GeminiUnavailableError(RuntimeError):
    """Gemini tidak dapat dipakai: kuota habis, beban tinggi, timeout, atau gangguan layanan."""

    def __init__(self, message: str, reason: str) -> None:
        super().__init__(message)
        self.reason = reason


_FALLBACK_GEMINI_MODELS = (
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
)

# Cache singkat model yang baru saja terkena 429/404 agar batch tidak berulang kali membuang waktu.
_MODEL_COOLDOWN_UNTIL: dict[str, float] = {}


async def _create_interaction(
    client: genai.Client,
    kwargs: dict[str, Any],
    timeout_sec: float,
) -> Any:
    """Memanggil Interactions API dengan batas waktu, retry 503, & fallback multi-model."""
    loop = asyncio.get_running_loop()
    now = loop.time()
    deadline = now + timeout_sec

    primary_model = str(kwargs.get("model") or "gemini-4-hydrogen")
    ordered = [primary_model] + [m for m in _FALLBACK_GEMINI_MODELS if m != primary_model]
    ready_models = [m for m in ordered if _MODEL_COOLDOWN_UNTIL.get(m, 0.0) <= now]
    candidates = ready_models if ready_models else ordered

    last_exc: Exception | None = None
    saw_quota = False
    saw_overloaded = False
    retryable_overloaded: list[str] = []

    async def _try_model(candidate_model: str, attempt_timeout: float) -> Any:
        attempt_kwargs = dict(kwargs)
        attempt_kwargs["model"] = candidate_model
        gen_cfg = _thinking_config(candidate_model, "low")
        if gen_cfg:
            attempt_kwargs["generation_config"] = gen_cfg
        else:
            attempt_kwargs.pop("generation_config", None)
        result = await asyncio.wait_for(
            client.aio.interactions.create(**attempt_kwargs),
            timeout=attempt_timeout,
        )
        _MODEL_COOLDOWN_UNTIL.pop(candidate_model, None)
        kwargs["model"] = candidate_model
        return result

    for idx, candidate_model in enumerate(candidates):
        remaining = deadline - loop.time()
        if remaining <= 1.0:
            break
        has_more = idx < len(candidates) - 1
        attempt_timeout = min(remaining, 45.0) if has_more else remaining
        try:
            return await _try_model(candidate_model, attempt_timeout)
        except (asyncio.TimeoutError, TimeoutError) as exc:
            last_exc = exc
            saw_overloaded = True
            if has_more:
                retryable_overloaded.append(candidate_model)
                continue
            raise GeminiUnavailableError(
                f"Gemini tidak merespons dalam {timeout_sec:.0f} detik (timeout).",
                reason="timeout",
            ) from exc
        except Exception as exc:
            reason = _gemini_failure_reason(exc)
            if reason == "quota":
                saw_quota = True
                last_exc = exc
                _MODEL_COOLDOWN_UNTIL[candidate_model] = loop.time() + 120.0
                continue
            if reason == "not_found":
                last_exc = exc
                _MODEL_COOLDOWN_UNTIL[candidate_model] = loop.time() + 600.0
                continue
            if reason == "overloaded":
                saw_overloaded = True
                last_exc = exc
                retryable_overloaded.append(candidate_model)
                await asyncio.sleep(1.0)
                continue
            raise

    # Putaran ulang singkat untuk model yang sempat terkena lonjakan beban sementara (503)
    for candidate_model in retryable_overloaded[:2]:
        remaining = deadline - loop.time()
        if remaining <= 3.0:
            break
        await asyncio.sleep(min(2.0, max(0.5, remaining * 0.1)))
        remaining = deadline - loop.time()
        if remaining <= 2.0:
            break
        try:
            return await _try_model(candidate_model, min(remaining, 45.0))
        except (asyncio.TimeoutError, TimeoutError) as exc:
            last_exc = exc
            saw_overloaded = True
        except Exception as exc:
            if _gemini_failure_reason(exc) in {"quota", "overloaded", "not_found"}:
                last_exc = exc
                continue
            raise

    if saw_overloaded:
        raise GeminiUnavailableError(
            "Server Gemini API sedang mengalami lonjakan beban (HTTP 503 High Demand) pada semua "
            "model aktif. Tunggu 10–30 detik lalu klik Koreksi Ulang AI.",
            reason="overloaded",
        ) from last_exc
    if saw_quota:
        raise GeminiUnavailableError(
            "Kuota harian semua model Gemini sementara habis (HTTP 429). "
            "Coba lagi nanti atau ganti API key.",
            reason="quota",
        ) from last_exc
    raise GeminiUnavailableError(
        "Layanan Gemini sementara tidak tersedia untuk semua model.",
        reason="error",
    ) from last_exc


# 429 langsung dilempar tanpa retry panjang, agar fallback lokal / error 502 cepat tercapai.
_GENAI_HTTP_OPTIONS: dict[str, Any] = {"retry_options": {"attempts": 1}}


def _build_genai_client(timeout_sec: float = 110.0) -> genai.Client:
    """Membuat client Gemini (memakai transport IPv4 khusus di Windows agar bebas jeda IPv6)."""
    global _SHARED_ASYNC_IPV4_CLIENT, _SHARED_SYNC_IPV4_CLIENT
    if sys.platform != "win32":
        return genai.Client(api_key=settings.gemini_api_key, http_options=_GENAI_HTTP_OPTIONS)
    try:
        if _SHARED_ASYNC_IPV4_CLIENT is None or _SHARED_ASYNC_IPV4_CLIENT.is_closed:
            _SHARED_ASYNC_IPV4_CLIENT = httpx.AsyncClient(
                transport=httpx.AsyncHTTPTransport(local_address="0.0.0.0"),
                timeout=timeout_sec,
            )
        if _SHARED_SYNC_IPV4_CLIENT is None or _SHARED_SYNC_IPV4_CLIENT.is_closed:
            _SHARED_SYNC_IPV4_CLIENT = httpx.Client(
                transport=httpx.HTTPTransport(local_address="0.0.0.0"),
                timeout=timeout_sec,
            )
        return genai.Client(
            api_key=settings.gemini_api_key,
            http_options={
                **_GENAI_HTTP_OPTIONS,
                "httpx_client": _SHARED_SYNC_IPV4_CLIENT,
                "httpx_async_client": _SHARED_ASYNC_IPV4_CLIENT,
            },
        )
    except Exception:
        return genai.Client(api_key=settings.gemini_api_key)


def _thinking_config(model_name: str, level: str = "low") -> dict[str, Any] | None:
    """Mengatur thinking_level rendah/menengah agar ekstraksi JSON cepat & presisi."""
    lower = model_name.lower()
    if lower.startswith(("gemini-4-", "gemini-3")):
        # API hanya menerima huruf kecil: minimal/low/medium/high/xhigh.
        return {"thinking_level": level.lower()}
    return None


def _encode_bgr_as_jpeg_b64(
    img_bgr: np.ndarray,
    max_dim: int = 1850,
    quality: int = 88,
) -> str | None:
    """Mengecilkan resolusi berlebih secara proporsional lalu mengenkode ke JPEG base64."""
    h, w = img_bgr.shape[:2]
    if max(h, w) > max_dim:
        scale = max_dim / float(max(h, w))
        img_bgr = cv2.resize(
            img_bgr,
            (max(1, int(w * scale)), max(1, int(h * scale))),
            interpolation=cv2.INTER_AREA,
        )
    ok, encoded = cv2.imencode(".jpg", img_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        return None
    return base64.b64encode(encoded.tobytes()).decode("utf-8")


def _split_tall_stitched_pages(img_bgr: np.ndarray) -> list[np.ndarray]:
    """Memecah gambar gabungan multi-halaman vertikal kembali menjadi halaman individual."""
    h, w = img_bgr.shape[:2]
    if w <= 0 or h <= int(w * 2.15):
        return [img_bgr]
    approx_pages = max(2, min(6, round(h / (w * 1.414))))
    slice_h = h // approx_pages
    pages: list[np.ndarray] = []
    for idx in range(approx_pages):
        y0 = idx * slice_h
        y1 = h if idx == approx_pages - 1 else (idx + 1) * slice_h
        crop = img_bgr[y0:y1, :]
        if crop.size > 0:
            pages.append(crop)
    return pages or [img_bgr]


def _mastery_label(percentage: float) -> str:
    if percentage >= 85:
        return "Sangat Baik"
    if percentage >= 70:
        return "Baik"
    if percentage >= 55:
        return "Cukup"
    return "Perlu Pendampingan"


async def extract_identity_from_header_image(
    warped_bgr: np.ndarray,
    roster_names: list[str] | None = None,
    expected_class: str | None = None,
    header_box: tuple[int, int, int, int] | None = None,
) -> ExtractedHeaderIdentity | None:
    """Membaca tulisan Nama Siswa & NIS dari area header LJK memakai Gemini 4."""
    if not settings.gemini_api_key:
        return None

    # Potong hanya area kotak header agar cepat & hemat token. LJK tabel cetak memakai
    # header_box sendiri karena ukuran lembarnya bukan kanvas standar 1000x1400.
    if header_box is not None:
        box_top, box_bottom, box_left, box_right = header_box
        header_crop = warped_bgr[box_top:box_bottom, box_left:box_right]
    else:
        header_crop = warped_bgr[40:245, 110:890]
    if header_crop.size == 0:
        header_crop = warped_bgr

    # Perbesar 2x: tulisan tangan pada baris nama hanya ~20 px pada kanvas 1000x1400,
    # sehingga detail huruf jauh lebih terbaca setelah di-upscale.
    header_crop = cv2.resize(
        header_crop,
        None,
        fx=2.0,
        fy=2.0,
        interpolation=cv2.INTER_CUBIC,
    )

    ok, encoded = cv2.imencode(".jpg", header_crop, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    if not ok:
        return None
    b64_img = base64.b64encode(encoded.tobytes()).decode("utf-8")

    roster_hint = ""
    if roster_names:
        sample_names = ", ".join(roster_names[:120])
        roster_hint = (
            "\nDaftar nama siswa terdaftar sebagai referensi ejaan "
            f"(pilih ejaan yang sesuai jika tulisan tangan cocok): {sample_names}"
        )

    class_hint = ""
    if expected_class:
        class_hint = (
            f"\nSeluruh peserta ujian ini berasal dari kelas '{expected_class}'. "
            "Gunakan kelas tersebut untuk kolom class_name, jangan menulis kelas lain."
        )

    prompt = (
        "Baca kotak identitas pada bagian atas Lembar Jawaban Komputer (LJK) ini. "
        "Ekstrak Nama Siswa, NIS/ID, dan Kelas yang ditulis tangan atau diketik. "
        "Jika kolom Nama kosong (hanya garis bawah kosong), kembalikan null untuk student_name."
        f"{class_hint}"
        f"{roster_hint}"
    )

    try:
        model_name = _normalize_gemini_model(settings.gemini_model)
        client = _build_genai_client(timeout_sec=_HEADER_IDENTITY_TIMEOUT_SEC)
        gen_cfg = _thinking_config(model_name, "low")
        kwargs: dict[str, Any] = {
            "model": model_name,
            "input": [
                {"type": "text", "text": prompt},
                {"type": "image", "data": b64_img, "mime_type": "image/jpeg"},
            ],
            "response_format": {
                "type": "text",
                "mime_type": "application/json",
                "schema": ExtractedHeaderIdentity.model_json_schema(),
            },
        }
        if gen_cfg:
            kwargs["generation_config"] = gen_cfg
        interaction = await _create_interaction(client, kwargs, _HEADER_IDENTITY_TIMEOUT_SEC)
        if not interaction.output_text:
            return None
        return ExtractedHeaderIdentity.model_validate_json(interaction.output_text)
    except Exception:
        return None


def build_local_diagnostic(exam: Exam, submission: Submission) -> dict[str, Any]:
    """Analisis diagnostik deterministik instan berbasis hasil koreksi & referensi soal."""
    wrong_items = [
        r for r in submission.results if not r.is_correct and r.detected_answer is not None
    ]
    blank_items = [r for r in submission.results if r.detected_answer is None]
    review_items = [r for r in submission.results if r.needs_review]
    correct_items = [r for r in submission.results if r.is_correct]

    has_ref = bool(exam.question_sheet_path or exam.question_sheet_notes)
    mastery = _mastery_label(submission.percentage)

    strengths: list[str] = []
    if correct_items:
        sample_ok = ", ".join(f"#{r.question_number}" for r in correct_items[:8])
        suffix = "..." if len(correct_items) > 8 else ""
        strengths.append(
            f"Menjawab benar {len(correct_items)} dari {exam.total_questions} soal "
            f"({sample_ok}{suffix})."
        )
    else:
        strengths.append("Belum ada butir soal yang terjawab benar pada lembar ini.")

    high_conf = [r for r in submission.results if r.confidence >= 0.85]
    if high_conf:
        strengths.append(
            f"Kejelasan pengisian LJK baik pada {len(high_conf)} nomor soal "
            f"(confidence >= 85%)."
        )

    weaknesses: list[str] = []
    if wrong_items:
        wrong_list = ", ".join(
            f"#{r.question_number} ({r.detected_answer} != {r.expected_answer})"
            for r in wrong_items[:8]
        )
        weaknesses.append(f"Kesalahan jawaban terdeteksi pada nomor: {wrong_list}.")
    if blank_items:
        blank_list = ", ".join(f"#{r.question_number}" for r in blank_items[:8])
        weaknesses.append(f"Terdapat {len(blank_items)} soal tidak diisi: {blank_list}.")
    if not weaknesses:
        weaknesses.append("Tidak ditemukan kesalahan atau jawaban kosong.")

    review_recs: list[str] = []
    if submission.name_match_score < 0.80:
        review_recs.append(
            f"Pastikan kecocokan identitas siswa ('{submission.student_name}', "
            f"kemiripan {round(submission.name_match_score * 100)}%)."
        )
    if review_items:
        for r in review_items[:6]:
            reason = r.notes or f"confidence rendah ({round(r.confidence * 100)}%)"
            review_recs.append(f"Cek manual soal #{r.question_number}: {reason}")
    if not review_recs:
        review_recs.append(
            "Seluruh nomor & identitas terbaca yakin, tidak wajib verifikasi ulang."
        )

    ref_note = (
        "Lembar soal referensi sudah terlampir pada ujian ini."
        if has_ref
        else "Tip: unggah PDF/gambar lembar soal referensi untuk memetakan topik materi."
    )

    if submission.percentage >= 80:
        advice = f"Pertahankan pemahaman pada materi ujian ini. {ref_note}"
    elif submission.percentage >= 60:
        advice = (
            "Fokuskan pembahasan ulang pada nomor-nomor yang salah dan periksa apakah "
            f"terdapat kekeliruan membaca opsi. {ref_note}"
        )
    else:
        advice = (
            "Disarankan remedial terarah dan pembahasan langkah demi langkah pada "
            f"butir soal yang belum dikuasai. {ref_note}"
        )

    summary = (
        f"{submission.student_name} meraih Nilai Akhir {submission.percentage:.1f}/100 "
        f"(kategori {mastery}). "
        f"Benar: {submission.correct_count}, Salah: {submission.wrong_count}, "
        f"Kosong: {submission.blank_count}."
    )

    return {
        "provider_used": "local_diagnostic",
        "has_question_sheet_ref": has_ref,
        "mastery_level": mastery,
        "summary": summary,
        "strengths": strengths,
        "weaknesses": weaknesses,
        "review_recommendations": review_recs,
        "study_advice": advice,
    }


def _build_llm_prompt(exam: Exam, submission: Submission) -> str:
    details = [
        {
            "no": r.question_number,
            "terbaca": r.detected_answer,
            "kunci": r.expected_answer,
            "benar": r.is_correct,
            "confidence": r.confidence,
            "perlu_review": r.needs_review,
        }
        for r in submission.results
    ]
    ref_text = (
        exam.question_sheet_notes
        or "(Lihat lampiran dokumen/gambar lembar soal referensi jika tersedia)."
    )
    return (
        "Anda adalah asisten pengajar ahli evaluasi pembelajaran. "
        "Analisislah lembar jawaban siswa berdasarkan lembar soal referensi dan hasil OMR.\n\n"
        f"Judul Ujian: {exam.title}\n"
        f"Mata Pelajaran: {exam.subject or 'Umum'}\n"
        f"Nama Siswa: {submission.student_name}\n"
        f"Nilai Akhir (Skala 0-100): {submission.percentage:.1f}/100\n"
        f"Teks / Catatan Lembar Soal Referensi:\n{ref_text}\n\n"
        f"Rincian Per Nomor:\n{json.dumps(details, ensure_ascii=False)}"
    )


def _encode_interaction_media_block(
    file_path: str | None,
    fallback_bytes: bytes | None = None,
    fallback_mime: str | None = None,
) -> dict[str, Any] | None:
    """Mengubah berkas/blob gambar/PDF menjadi blok input Interactions API (image / document)."""
    raw_bytes: bytes | None = None
    mime: str | None = fallback_mime
    if file_path:
        path = Path(file_path)
        if path.exists() and path.is_file():
            if path.stat().st_size > 12 * 1024 * 1024:
                return None
            raw_bytes = path.read_bytes()
            guessed, _ = mimetypes.guess_type(str(path))
            mime = guessed or mime

    if raw_bytes is None and fallback_bytes:
        if len(fallback_bytes) > 12 * 1024 * 1024:
            return None
        raw_bytes = fallback_bytes

    if not raw_bytes:
        return None
    if not mime:
        if raw_bytes.startswith(b"%PDF"):
            mime = "application/pdf"
        elif raw_bytes.startswith(b"\x89PNG"):
            mime = "image/png"
        else:
            mime = "image/jpeg"

    b64_data = base64.b64encode(raw_bytes).decode("utf-8")
    if mime == "application/pdf":
        return {"type": "document", "data": b64_data, "mime_type": "application/pdf"}
    if mime in SUPPORTED_IMAGE_MIMES:
        return {"type": "image", "data": b64_data, "mime_type": mime}
    return None


async def _analyze_with_gemini(exam: Exam, submission: Submission) -> dict[str, Any]:
    model_name = _normalize_gemini_model(settings.gemini_model)
    blocks: list[dict[str, Any]] = [{"type": "text", "text": _build_llm_prompt(exam, submission)}]

    q_block = _encode_interaction_media_block(
        exam.question_sheet_path,
        fallback_bytes=exam.question_sheet_data,
        fallback_mime=exam.question_sheet_mime,
    )
    if q_block is not None:
        blocks.append({"type": "text", "text": "Lampiran Lembar Soal Referensi:"})
        blocks.append(q_block)

    a_block = _encode_interaction_media_block(
        submission.original_file_path,
        fallback_bytes=submission.original_image_data,
        fallback_mime="image/jpeg",
    )
    if a_block is not None:
        blocks.append({"type": "text", "text": "Lampiran Lembar Jawaban Siswa:"})
        blocks.append(a_block)

    client = _build_genai_client(timeout_sec=_DIAGNOSTIC_TIMEOUT_SEC)
    gen_cfg = _thinking_config(model_name, "low")
    kwargs: dict[str, Any] = {
        "model": model_name,
        "input": blocks,
        "response_format": {
            "type": "text",
            "mime_type": "application/json",
            "schema": DiagnosticSchema.model_json_schema(),
        },
    }
    if gen_cfg:
        kwargs["generation_config"] = gen_cfg
    interaction = await _create_interaction(client, kwargs, _DIAGNOSTIC_TIMEOUT_SEC)
    validated = DiagnosticSchema.model_validate_json(interaction.output_text or "{}")
    parsed = validated.model_dump()
    parsed["provider_used"] = f"gemini:{model_name}"
    parsed["has_question_sheet_ref"] = bool(
        exam.question_sheet_path or exam.question_sheet_notes
    )
    return parsed


async def _analyze_with_openai_compatible(exam: Exam, submission: Submission) -> dict[str, Any]:
    url = f"{settings.openai_base_url.rstrip('/')}/chat/completions"
    headers = {"Authorization": f"Bearer {settings.openai_api_key}"}
    payload = {
        "model": settings.openai_model,
        "temperature": 0.2,
        "response_format": {"type": "json_object"},
        "messages": [
            {
                "role": "system",
                "content": (
                    "Anda adalah asisten evaluator pendidikan. Jawab JSON sesuai key: "
                    "mastery_level, summary, strengths, weaknesses, review_recommendations, "
                    "study_advice."
                ),
            },
            {"role": "user", "content": _build_llm_prompt(exam, submission)},
        ],
    }
    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(url, headers=headers, json=payload)
        resp.raise_for_status()
        data = resp.json()

    text = data["choices"][0]["message"]["content"]
    parsed = json.loads(text)
    parsed["provider_used"] = f"openai_compatible:{settings.openai_model}"
    parsed["has_question_sheet_ref"] = bool(
        exam.question_sheet_path or exam.question_sheet_notes
    )
    return parsed


async def analyze_submission_with_ai(exam: Exam, submission: Submission) -> dict[str, Any]:
    """Menjalankan analisis AI menggunakan provider aktif, dengan fallback diagnostik lokal."""
    provider = settings.ai_provider.lower().strip()
    try:
        if provider in {"auto", "gemini"} and settings.gemini_api_key:
            return await _analyze_with_gemini(exam, submission)
        if provider in {"auto", "openai", "openai_compatible"} and settings.openai_api_key:
            return await _analyze_with_openai_compatible(exam, submission)
    except Exception as exc:
        fallback = build_local_diagnostic(exam, submission)
        if isinstance(exc, GeminiUnavailableError):
            cause = {
                "quota": "kuota Gemini habis",
                "overloaded": "server Gemini sedang sibuk (503)",
                "timeout": "Gemini timeout",
            }.get(exc.reason, "Gemini gagal")
            fallback["fallback_reason"] = f"{cause}, memakai diagnostik lokal."
        else:
            fallback["fallback_reason"] = (
                f"Provider AI eksternal gagal ({type(exc).__name__}), memakai diagnostik lokal."
            )
        return fallback

    return build_local_diagnostic(exam, submission)


def _arabic_mode_instruction(arabic_mode: str) -> str:
    if arabic_mode == "strict_harakat":
        return (
            "ATURAN BAHASA ARAB (MODE KETAT HARAKAT — NAHWU / SHOROF / TAJWID):\n"
            "- Periksa ketepatan harakat/syakal (fathah, kasrah, dhammah, sukun, tasydid), "
            "i'rab akhir kata, dan wazan tashrif secara ketat!\n"
            "- Jika huruf Arab benar tetapi harakat/syakal salah atau kosong padahal kunci "
            "menuntut harakat tertentu, tetapkan verdict 'SEBAGIAN' (untuk esai) atau 'SALAH' "
            "(untuk istilah singkat) dan jelaskan letak ketidaktepatan harakatnya di notes."
        )
    if arabic_mode == "flexible_arabic":
        return (
            "ATURAN BAHASA ARAB (MODE TOLERAN ARAB GUNDUL — FIQIH / TARIKH / HADITS):\n"
            "- Abaikan ada atau tidaknya harakat/syakal selama penulisan huruf Arab, istilah, "
            "dan makna jawabannya sesuai dengan kunci/rubrik.\n"
            "- Toleransi variasi penulisan hamzah (أ/إ/ا), ta marbuthah (ة/ه), dan alif maqshurah."
        )
    return "ATURAN PENILAIAN STANDAR: Sesuaikan penilaian dengan kunci jawaban dan rubrik."


async def grade_full_sheet_with_ai(
    exam: Exam,
    answer_image_bgr: np.ndarray | list[np.ndarray],
    roster_names: list[str] | None = None,
    raise_on_error: bool = False,
    pg_zoom_crops: list[np.ndarray] | None = None,
) -> tuple[ExtractedHeaderIdentity, dict[int, DetectedAnswer], dict[str, Any]] | None:
    """Mengoreksi seluruh lembar jawaban (1/banyak halaman: PG + Istilah + Esai) via Gemini 4."""
    if not settings.gemini_api_key:
        return None

    raw_pages = (
        answer_image_bgr
        if isinstance(answer_image_bgr, list)
        else _split_tall_stitched_pages(answer_image_bgr)
    )
    b64_pages: list[str] = []
    for page_img in raw_pages[:6]:
        encoded_page = _encode_bgr_as_jpeg_b64(page_img, max_dim=1550, quality=84)
        if encoded_page:
            b64_pages.append(encoded_page)
    if not b64_pages:
        return None

    # Siapkan potongan resolusi tinggi khusus area tabel Pilihan Ganda agar tanda silang (X)
    # tipis atau pudar tetap terlihat jelas oleh AI Vision.
    zoom_sources: list[np.ndarray] = []
    if pg_zoom_crops:
        zoom_sources = [crop for crop in pg_zoom_crops if crop is not None and crop.size > 0]
    elif exam.mc_count > 0 and raw_pages:
        p1 = raw_pages[0]
        ph = p1.shape[0]
        if ph > 100:
            zoom_sources = [p1[: max(1, int(ph * 0.70)), :]]

    b64_pg_zooms: list[str] = []
    for crop_img in zoom_sources[:2]:
        enc_zoom = _encode_bgr_as_jpeg_b64(crop_img, max_dim=2100, quality=90)
        if enc_zoom:
            b64_pg_zooms.append(enc_zoom)

    q_specs = []
    for q in sorted(exam.questions, key=lambda item: item.number):
        rubric = q.rubric_json if isinstance(q.rubric_json, dict) else {}
        q_specs.append(
            {
                "no_global": q.question_number if hasattr(q, "question_number") else q.number,
                "no_bagian": rubric.get("section_number"),
                "tipe": q.question_type,
                "pokok_soal": rubric.get("prompt"),
                "kunci_atau_rubrik": q.answer_key,
                "bobot": q.weight,
            }
        )

    roster_hint = ""
    if roster_names:
        roster_hint = (
            "\nDaftar siswa/santri terdaftar (utamakan ejaan resmi dari daftar ini bila cocok "
            "dengan nama atau No Peserta/ID di kertas): "
            + ", ".join(roster_names[:300])
        )
    if exam.target_class:
        roster_hint += (
            f"\nSeluruh peserta ujian ini kelas '{exam.target_class}'. Isi class_name dengan "
            "kelas tersebut dan JANGAN menebak kelas lain."
        )

    target_cls = exam.target_class or "-"
    prompt = (
        "Anda adalah pengoreksi ujian ahli untuk sekolah & pesantren "
        "(mapel umum maupun kitab/Bahasa Arab).\n"
        f"Ujian: {exam.title} | Mapel: {exam.subject or 'Umum'} | Kelas Target: {target_cls}\n"
        f"{_arabic_mode_instruction(exam.arabic_mode)}\n"
        f"{roster_hint}\n\n"
        "Instruksi Penting:\n"
        "1. Baca Nama Siswa/Santri, No Peserta/NIS/ID, dan Kelas pada lembar jawaban. "
        "Jika No Peserta/ID atau kemiripan tulisan tangan cocok dengan daftar siswa di atas, "
        "gunakan ejaan nama resmi dari daftar tersebut pada student_name!\n"
        "2. Periksa SELURUH halaman lembar jawaban yang dilampirkan (misal Hal 1 Pilihan Ganda, "
        "Hal 2 Isian Singkat & Esai).\n"
        "3. Perhatikan penomoran per bagian & jawaban tidak berurutan:\n"
        "   - Siswa sering menulis ulang nomor mulai dari 1 pada Bagian B (Isian) dan Bagian C "
        "(Esai), serta bisa menjawab secara ACAK/tidak urut (misal no 2 dulu baru no 1).\n"
        "   - Cocokkan nomor bagian yang ditulis siswa DAN isi jawaban terhadap 'no_bagian' "
        "serta 'pokok_soal', lalu simpan hasilnya pada 'question_number' sesuai 'no_global'!\n"
        "   - Untuk 'multiple_choice': periksa dengan teliti gambar ZOOM area Pilihan Ganda "
        "(terutama coretan silang X tipis, centang ✓, atau lingkar di atas huruf A–E; "
        "jangan anggap kosong bila ada goresan pulpen tipis pada salah satu huruf). "
        "Konversi opsi (A-E atau أ=A, ب=B, ج=C, د=D, هـ=E) ke huruf A-E pada transcribed_answer.\n"
        "   - Untuk 'short_answer' & 'essay': salin inti tulisan siswa ke transcribed_answer, "
        "dan nilai berdasarkan 'pokok_soal' serta 'kunci_atau_rubrik' dengan verdict: "
        "BENAR, SEBAGIAN, SALAH, atau KOSONG.\n"
        f"Daftar Kunci & Rubrik Soal:\n{json.dumps(q_specs, ensure_ascii=False)}"
    )

    blocks: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
    q_block = _encode_interaction_media_block(
        exam.question_sheet_path,
        fallback_bytes=exam.question_sheet_data,
        fallback_mime=exam.question_sheet_mime,
    )
    if q_block is not None:
        blocks.append({"type": "text", "text": "Lampiran Lembar Soal Referensi:"})
        blocks.append(q_block)
    total_pages = len(b64_pages)
    for idx, b64_sheet in enumerate(b64_pages, start=1):
        blocks.append(
            {
                "type": "text",
                "text": f"Lampiran Lembar Jawaban Siswa/Santri (Halaman {idx}/{total_pages}):",
            }
        )
        blocks.append({"type": "image", "data": b64_sheet, "mime_type": "image/jpeg"})
    for z_idx, b64_zoom in enumerate(b64_pg_zooms, start=1):
        blocks.append(
            {
                "type": "text",
                "text": (
                    f"Lampiran Zoom Resolusi Tinggi Area Tabel Pilihan Ganda #{z_idx} "
                    "(gunakan gambar ini untuk membaca tanda silang/pilihan PG dengan presisi):"
                ),
            }
        )
        blocks.append({"type": "image", "data": b64_zoom, "mime_type": "image/jpeg"})

    try:
        model_name = _normalize_gemini_model(settings.gemini_model)
        client = _build_genai_client(timeout_sec=_FULL_SHEET_TIMEOUT_SEC)
        gen_cfg = _thinking_config(model_name, "low")
        kwargs: dict[str, Any] = {
            "model": model_name,
            "input": blocks,
            "response_format": {
                "type": "text",
                "mime_type": "application/json",
                "schema": AIFullSheetGradeSchema.model_json_schema(),
            },
        }
        if gen_cfg:
            kwargs["generation_config"] = gen_cfg
        interaction = await _create_interaction(client, kwargs, _FULL_SHEET_TIMEOUT_SEC)
        model_name = str(kwargs.get("model") or model_name)
        if not interaction.output_text:
            if raise_on_error:
                raise GeminiUnavailableError(
                    "Gemini mengembalikan respons kosong untuk lembar jawaban ini.",
                    reason="error",
                )
            return None
        parsed = AIFullSheetGradeSchema.model_validate_json(interaction.output_text)
    except GeminiUnavailableError:
        if raise_on_error:
            raise
        return None
    except Exception as exc:
        if raise_on_error:
            raise GeminiUnavailableError(
                f"Gagal memproses respons Gemini API ({type(exc).__name__}): {str(exc)[:180]}",
                reason="error",
            ) from exc
        return None

    identity = ExtractedHeaderIdentity(
        student_name=parsed.student_name,
        student_identifier=parsed.student_identifier,
        class_name=parsed.class_name,
    )

    q_by_num = {q.number: q for q in exam.questions}
    detected_map: dict[int, DetectedAnswer] = {}
    for item in parsed.items:
        q_obj = q_by_num.get(item.question_number)
        if q_obj is None:
            continue
        verdict = item.verdict.strip().upper()
        conf = max(0.0, min(1.0, float(item.confidence)))
        review_flag = conf < 0.75

        if q_obj.question_type == "multiple_choice":
            ans_val = (
                normalize_choice_token(item.transcribed_answer)
                if item.transcribed_answer and verdict != "KOSONG"
                else None
            )
        else:
            # Untuk short_answer & essay, teruskan verdict ke grader objektif/campuran
            # dan simpan transkripsi tulisan santri di notes agar ustadz bisa membaca!
            if verdict == "KOSONG" or not item.transcribed_answer:
                ans_val = None
            elif verdict in {"BENAR", "SEBAGIAN", "SALAH"}:
                ans_val = verdict
            else:
                ans_val = item.transcribed_answer

        note_parts: list[str] = []
        if q_obj.question_type != "multiple_choice" and item.transcribed_answer:
            note_parts.append(f"Terbaca: {item.transcribed_answer}")
        if item.notes:
            note_parts.append(item.notes)

        detected_map[item.question_number] = DetectedAnswer(
            question_number=item.question_number,
            detected_answer=ans_val,
            confidence=conf,
            needs_review=review_flag,
            notes=" | ".join(note_parts) if note_parts else None,
        )

    diag_dict = parsed.diagnostic.model_dump()
    diag_dict["provider_used"] = f"gemini:{model_name}"
    diag_dict["has_question_sheet_ref"] = bool(
        exam.question_sheet_path or exam.question_sheet_notes
    )
    return identity, detected_map, diag_dict
