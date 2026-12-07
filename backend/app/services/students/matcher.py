import csv
import io
import re
from dataclasses import dataclass
from difflib import SequenceMatcher
from pathlib import Path

from openpyxl import load_workbook
from sqlalchemy.orm import Session

from app.models.exam import Student

ABBREVIATION_MAP = {
    "m": "muhammad",
    "muh": "muhammad",
    "moh": "muhammad",
    "moch": "mochammad",
    "ach": "achmad",
    "ahd": "ahmad",
    "st": "siti",
    "rr": "roro",
    "rd": "raden",
}

GENERIC_FILENAME_TOKENS = {
    "scan",
    "scanned",
    "img",
    "image",
    "foto",
    "photo",
    "whatsapp",
    "ljk",
    "lembar",
    "jawaban",
    "camscanner",
    "page",
    "hal",
    "halaman",
    "doc",
    "document",
    "copy",
}

NAME_HEADERS = {
    "nama",
    "nama lengkap",
    "nama_lengkap",
    "nama siswa",
    "nama_siswa",
    "name",
    "full_name",
    "siswa",
}
ID_HEADERS = {
    "nis",
    "nisn",
    "nomor induk",
    "no induk",
    "no_induk",
    "id",
    "student_id",
    "student_identifier",
    "nim",
}
CLASS_HEADERS = {"kelas", "class", "class_name", "rombel", "jurusan"}


@dataclass
class NameMatchResult:
    student: Student | None
    score: float
    is_confident: bool
    extracted_raw: str | None


def normalize_person_name(raw: str) -> list[str]:
    """Menormalisasi nama orang Indonesia menjadi daftar token bersih."""
    cleaned = re.sub(r"[^a-zA-Z\s]", " ", raw.lower())
    tokens: list[str] = []
    for part in cleaned.split():
        expanded = ABBREVIATION_MAP.get(part, part)
        if len(expanded) >= 2:
            tokens.append(expanded)
    return tokens


def extract_candidate_name_from_filename(filename: str | None) -> str | None:
    """Mencoba mengekstrak nama siswa dari nama file jika bukan nama generik."""
    if not filename:
        return None
    stem = Path(filename).stem
    cleaned = re.sub(r"[_\-\.\d]+", " ", stem).strip()
    tokens = [
        tok
        for tok in cleaned.split()
        if tok.lower() not in GENERIC_FILENAME_TOKENS and len(tok) >= 2
    ]
    if not tokens:
        return None
    return " ".join(tokens).title()


def compute_name_similarity(query_name: str, target_name: str) -> float:
    """Menghitung kemiripan gabungan karakter dan token antara nama terbaca & DB."""
    q_tokens = normalize_person_name(query_name)
    t_tokens = normalize_person_name(target_name)
    if not q_tokens or not t_tokens:
        return 0.0

    q_norm = " ".join(q_tokens)
    t_norm = " ".join(t_tokens)
    if q_norm == t_norm:
        return 1.0

    seq_score = SequenceMatcher(None, q_norm, t_norm).ratio()

    # Skor subset token (mis. siswa hanya menulis 2 kata pertama dari 3 kata nama lengkap)
    # Token yang mirip sebagian tetap diberi kredit agar salah baca 1 huruf (mis. "Abdilah"
    # vs "Abdillah") tidak langsung dianggap nama berbeda.
    matched_tokens = 0.0
    for qt in q_tokens:
        best_tok = max(SequenceMatcher(None, qt, tt).ratio() for tt in t_tokens)
        matched_tokens += max(0.0, (best_tok - 0.55) / 0.45)

    subset_ratio = matched_tokens / max(1, min(len(q_tokens), len(t_tokens)))
    jaccard_den = max(1, len(set(q_tokens) | set(t_tokens)))
    coverage_ratio = matched_tokens / jaccard_den

    combined = (seq_score * 0.45) + (subset_ratio * 0.35) + (coverage_ratio * 0.20)
    return round(min(1.0, combined), 4)


def _normalize_class_code(raw_cls: str | None) -> str:
    """Menyamakan format kelas (mis. 'XI DKV' -> '11', 'X RPL' -> '10', '7A' -> '7a')."""
    if not raw_cls:
        return ""
    text = raw_cls.strip().lower()
    roman_map = [
        ("xii", "12"),
        ("xi", "11"),
        ("ix", "9"),
        ("viii", "8"),
        ("vii", "7"),
        ("x", "10"),
    ]
    tokens = re.split(r"[^a-z0-9]+", text)
    for idx, tok in enumerate(tokens):
        for rom, num in roman_map:
            if tok == rom:
                tokens[idx] = num
                break
    joined = "".join(tokens)
    for grade in ("12", "11", "10"):
        if joined.startswith(grade):
            return grade
    return joined


def class_codes_match(student_class: str | None, target_class: str | None) -> bool:
    """Cek apakah kelas siswa termasuk kelas paket ujian (toleran 'XI DKV' vs '11')."""
    if not target_class or not target_class.strip():
        return True
    student_code = (student_class or "").strip().lower()
    target_code = target_class.strip().lower()
    if not student_code:
        return False
    if student_code == target_code:
        return True
    normalized_student = _normalize_class_code(student_code)
    normalized_target = _normalize_class_code(target_code)
    return bool(normalized_student) and normalized_student == normalized_target


def format_roster_for_ai(
    candidates: list[Student],
    preferred_class: str | None = None,
) -> list[str]:
    """Menyusun daftar siswa dengan memprioritaskan kelas ujian beserta ID/No Peserta."""
    pref = _normalize_class_code(preferred_class)

    def _sort_key(stu: Student) -> tuple[int, int]:
        cls_norm = _normalize_class_code(stu.class_name)
        is_pref = 0 if (pref and (cls_norm == pref or cls_norm.startswith(pref))) else 1
        return (is_pref, stu.id)

    ordered = sorted(candidates, key=_sort_key)
    entries: list[str] = []
    for stu in ordered:
        id_tag = stu.student_identifier or str(stu.id)
        cls_tag = f" (Kls {stu.class_name})" if stu.class_name else ""
        entries.append(f"[{id_tag}] {stu.full_name}{cls_tag}")
    return entries


def match_student_in_db(
    candidates: list[Student],
    raw_name: str | None,
    raw_identifier: str | None = None,
    preferred_class: str | None = None,
) -> NameMatchResult:
    """Mencocokkan nama atau NIS/No Peserta yang terbaca dari LJK ke daftar siswa di database."""
    if not candidates:
        return NameMatchResult(
            student=None,
            score=0.0,
            is_confident=False,
            extracted_raw=raw_name,
        )

    pref_cls = _normalize_class_code(preferred_class)

    # 1. Jika ada NIS/ID eksak yang cocok, prioritaskan langsung 100%
    if raw_identifier:
        clean_id = raw_identifier.strip().lower()
        digits_only = re.sub(r"\D+", "", clean_id)
        for stu in candidates:
            if stu.student_identifier and stu.student_identifier.strip().lower() == clean_id:
                return NameMatchResult(
                    student=stu,
                    score=1.0,
                    is_confident=True,
                    extracted_raw=raw_name or stu.full_name,
                )
        # Fallback No Peserta yang merujuk ke nomor urut database (stu.id)
        if digits_only:
            for stu in candidates:
                if str(stu.id) == digits_only:
                    name_sim = (
                        compute_name_similarity(raw_name, stu.full_name) if raw_name else 0.0
                    )
                    cls_match = bool(
                        pref_cls and _normalize_class_code(stu.class_name) == pref_cls
                    )
                    if name_sim >= 0.42 or (cls_match and not raw_name):
                        return NameMatchResult(
                            student=stu,
                            score=max(0.95, name_sim),
                            is_confident=True,
                            extracted_raw=raw_name or stu.full_name,
                        )

    if not raw_name or not raw_name.strip():
        return NameMatchResult(
            student=None,
            score=0.0,
            is_confident=False,
            extracted_raw=None,
        )

    # Bersihkan prefix "[207]" atau "(Kls 11)" bila AI menyalin format daftar referensi
    cleaned_query = re.sub(r"^\[[^\]]+\]\s*", "", raw_name.strip())
    cleaned_query = re.sub(r"\s*\((?:kls|kelas)[^)]*\)\s*$", "", cleaned_query, flags=re.I)

    scored: list[tuple[float, Student]] = []
    for stu in candidates:
        sim = compute_name_similarity(cleaned_query, stu.full_name)
        if pref_cls and _normalize_class_code(stu.class_name) == pref_cls:
            sim = min(1.0, round(sim + 0.05, 4))
        scored.append((sim, stu))

    scored.sort(key=lambda item: item[0], reverse=True)
    best_score, best_student = scored[0]
    second_score = scored[1][0] if len(scored) > 1 else 0.0

    if best_score < 0.52:
        return NameMatchResult(
            student=None,
            score=best_score,
            is_confident=False,
            extracted_raw=raw_name,
        )

    is_confident = best_score >= 0.80 and (best_score - second_score) >= 0.06
    return NameMatchResult(
        student=best_student,
        score=best_score,
        is_confident=is_confident,
        extracted_raw=raw_name,
    )


def _detect_column_mapping(headers: list[str]) -> tuple[int | None, int | None, int | None]:
    name_idx: int | None = None
    id_idx: int | None = None
    class_idx: int | None = None

    for idx, raw_h in enumerate(headers):
        h = str(raw_h or "").strip().lower()
        if name_idx is None and h in NAME_HEADERS:
            name_idx = idx
        elif id_idx is None and h in ID_HEADERS:
            id_idx = idx
        elif class_idx is None and h in CLASS_HEADERS:
            class_idx = idx

    # Jika tidak memakai nama kolom standar tapi ada minimal 1 kolom, anggap kolom pertama = Nama
    if name_idx is None and headers:
        name_idx = 0
    return name_idx, id_idx, class_idx


def _parse_rows_from_bytes(file_bytes: bytes, filename: str) -> list[list[str]]:
    suffix = Path(filename).suffix.lower()
    if suffix == ".xlsx":
        wb = load_workbook(io.BytesIO(file_bytes), read_only=True, data_only=True)
        ws = wb.active
        rows: list[list[str]] = []
        if ws is not None:
            for row in ws.iter_rows(values_only=True):
                rows.append([str(cell).strip() if cell is not None else "" for cell in row])
        wb.close()
        return rows

    if suffix == ".csv":
        text = file_bytes.decode("utf-8-sig", errors="ignore")
        # Deteksi pemisah koma atau titik-koma (umum di Excel Indonesia)
        sample = text[:2048]
        delimiter = ";" if sample.count(";") > sample.count(",") else ","
        reader = csv.reader(io.StringIO(text), delimiter=delimiter)
        return [[cell.strip() for cell in row] for row in reader]

    raise ValueError("Format file siswa harus .xlsx (Excel) atau .csv.")


def import_students_from_file(
    db: Session,
    file_bytes: bytes,
    filename: str,
) -> tuple[int, int, int]:
    """Mengimpor daftar siswa dari berkas Excel (.xlsx) atau CSV dengan mekanisme upsert."""
    rows = _parse_rows_from_bytes(file_bytes, filename)
    non_empty = [r for r in rows if any(cell for cell in r)]
    if not non_empty:
        raise ValueError("Berkas data siswa kosong.")

    headers = non_empty[0]
    name_idx, id_idx, class_idx = _detect_column_mapping(headers)
    if name_idx is None:
        raise ValueError("Kolom nama siswa tidak ditemukan pada berkas.")

    # Periksa apakah baris pertama benar-benar header atau langsung data
    first_lower = headers[name_idx].strip().lower()
    data_rows = non_empty[1:] if first_lower in NAME_HEADERS else non_empty

    existing_students = db.query(Student).all()
    by_nis = {
        s.student_identifier.strip().lower(): s
        for s in existing_students
        if s.student_identifier
    }
    by_name_cls = {
        (s.full_name.strip().lower(), (s.class_name or "").strip().lower()): s
        for s in existing_students
    }

    inserted = 0
    updated = 0
    skipped = 0

    for row in data_rows:
        full_name = row[name_idx].strip() if name_idx < len(row) else ""
        if not full_name:
            skipped += 1
            continue

        nis = (
            row[id_idx].strip()
            if id_idx is not None and id_idx < len(row) and row[id_idx].strip()
            else None
        )
        cls_name = (
            row[class_idx].strip()
            if class_idx is not None and class_idx < len(row) and row[class_idx].strip()
            else None
        )

        target = by_nis.get(nis.lower()) if nis else None
        if target is None:
            target = by_name_cls.get((full_name.lower(), (cls_name or "").lower()))

        if target is not None:
            target.full_name = full_name
            if nis:
                target.student_identifier = nis
            if cls_name:
                target.class_name = cls_name
            updated += 1
        else:
            new_stu = Student(
                full_name=full_name,
                student_identifier=nis,
                class_name=cls_name,
            )
            db.add(new_stu)
            if nis:
                by_nis[nis.lower()] = new_stu
            by_name_cls[(full_name.lower(), (cls_name or "").lower())] = new_stu
            inserted += 1

    db.commit()
    return inserted, updated, skipped
