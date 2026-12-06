import re
import unicodedata
from difflib import SequenceMatcher

# Rentang karakter tanda baca/harakat (tashkeel) Unicode Bahasa Arab
ARABIC_HARAKAT_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED]")
ARABIC_CHAR_RE = re.compile(r"[\u0600-\u06FF]")

ARABIC_DIGITS_MAP = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")

# Pemetaan huruf opsi Pilihan Ganda Arab ke A-E kanonik
ARABIC_CHOICE_TO_LATIN: dict[str, str] = {
    "أ": "A",
    "ا": "A",
    "إ": "A",
    "ب": "B",
    "ج": "C",
    "د": "D",
    "ه": "E",
    "هـ": "E",
    "ھ": "E",
}


def contains_arabic(text: str) -> bool:
    """Mendeteksi apakah string mengandung aksara Arab."""
    return bool(ARABIC_CHAR_RE.search(text))


def normalize_arabic_digits(text: str) -> str:
    """Mengubah angka Arab Timur (١٢٣) menjadi angka ASCII (123)."""
    return text.translate(ARABIC_DIGITS_MAP)


def normalize_choice_token(token: str) -> str:
    """Mengubah huruf opsi Arab (أ، ب، ج، د، هـ) atau Latin menjadi A-E."""
    cleaned = token.strip().replace("\u0640", "")
    cleaned = ARABIC_HARAKAT_RE.sub("", cleaned)
    if cleaned in ARABIC_CHOICE_TO_LATIN:
        return ARABIC_CHOICE_TO_LATIN[cleaned]
    return cleaned.upper()


def strip_harakat(text: str) -> str:
    """Menghapus seluruh tanda syakal/harakat dan tatweel pada teks Arab."""
    no_tatweel = text.replace("\u0640", "")
    return ARABIC_HARAKAT_RE.sub("", no_tatweel)


def normalize_arabic_text(text: str, strict_harakat: bool = False) -> str:
    """Menormalisasi teks Arab sesuai mode: ketat harakat (Nahwu/Shorof) vs toleran gundul."""
    # NFC memastikan urutan kombinasi harakat (mis. tasydid + fathah) seragam
    norm = unicodedata.normalize("NFC", text).replace("\u0640", "")
    # Hapus tanda baca umum selain huruf/angka/harakat Arab
    norm = re.sub(r"[.,;:!?\"'()\[\]{}\-_/\\«»؟،؛]", " ", norm)

    if strict_harakat:
        return re.sub(r"\s+", " ", norm).strip()

    # Mode toleran gundul (Fiqih/Tarikh/Muthola'ah): hapus harakat & seragamkan varian huruf
    norm = ARABIC_HARAKAT_RE.sub("", norm)
    norm = re.sub(r"[أإآٱ]", "ا", norm)
    norm = norm.replace("ة", "ه").replace("ى", "ي").replace("ؤ", "و").replace("ئ", "ي")
    return re.sub(r"\s+", " ", norm).strip()


def match_arabic_or_latin_answer(
    student_answer: str,
    expected_key: str,
    arabic_mode: str = "standard",
) -> tuple[bool, str | None]:
    """Mencocokkan jawaban isian/istilah (mendukung ketat harakat vs toleran gundul).

    Mengembalikan (is_correct, catatan_tambahan).
    """
    variants = [part.strip() for part in re.split(r"[/|;]", expected_key) if part.strip()]
    if not variants:
        return False, None

    has_arab = contains_arabic(student_answer) or contains_arabic(expected_key)
    if not has_arab:
        stu_clean = re.sub(r"[^a-z0-9\s]", " ", student_answer.lower()).strip()
        stu_clean = re.sub(r"\s+", " ", stu_clean)
        if not stu_clean:
            return False, None
        for var in variants:
            var_clean = re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", var.lower()).strip())
            if not var_clean:
                continue
            if stu_clean == var_clean or var_clean in stu_clean:
                return True, None
            if SequenceMatcher(None, stu_clean, var_clean).ratio() >= 0.86:
                return True, None
        return False, None

    strict = arabic_mode == "strict_harakat"
    stu_norm = normalize_arabic_text(student_answer, strict_harakat=strict)
    if not stu_norm:
        return False, None

    for var in variants:
        var_norm = normalize_arabic_text(var, strict_harakat=strict)
        if not var_norm:
            continue
        if stu_norm == var_norm or (not strict and var_norm in stu_norm):
            return True, None
        if not strict and SequenceMatcher(None, stu_norm, var_norm).ratio() >= 0.88:
            return True, None

    # Jika gagal pada mode strict_harakat, cek apakah huruf dasar benar tapi harakat keliru
    if strict:
        stu_gundul = normalize_arabic_text(student_answer, strict_harakat=False)
        for var in variants:
            var_gundul = normalize_arabic_text(var, strict_harakat=False)
            if var_gundul and stu_gundul == var_gundul:
                return (
                    False,
                    "Huruf dasar tepat, namun harakat/syakal belum sesuai "
                    "(Mode Ketat Nahwu/Shorof).",
                )

    return False, None
