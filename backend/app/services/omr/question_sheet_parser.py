import re
from dataclasses import dataclass

from app.services.scoring.arabic import normalize_arabic_digits


@dataclass
class ParsedSheetQuestion:
    global_number: int
    section_number: int
    question_type: str  # "multiple_choice" | "short_answer" | "essay"
    prompt_snippet: str


@dataclass
class ParsedQuestionSheet:
    questions: list[ParsedSheetQuestion]
    mc_count: int
    short_answer_count: int
    essay_count: int


SECTION_HEADER_RE = re.compile(
    r"^\s*(?:[A-Eأبجده]|[I]{1,3}V?|Bagian\s+[A-E]|القسم\s+\S+)?[\.\)\-:\s]*(?:Soal\s+|أسئلة\s+)?"
    r"(Pilihan\s+Ganda|Multiple\s+Choice|اختيار\s+من\s+متعدد|"
    r"Isian\s+Singkat|Melengkapi\s+Istilah|Isian|أكمل\s+الفراغ|تكميل|"
    r"Esai|Essay|Uraian|أجب\s+عن|مقالي|الإعراب|التصريف)\b",
    re.IGNORECASE,
)

QUESTION_LINE_RE = re.compile(r"^\s*(\d{1,3})[\.\)\-]\s+(.+)")
OPTION_LINE_RE = re.compile(r"^\s*(?:[A-Ea-e]|[أابجده]|هـ)[\.\)\-]\s+")


def _classify_section(header_keyword: str) -> str:
    kw = header_keyword.strip().lower()
    if "pilihan" in kw or "multiple" in kw or "اختيار" in kw:
        return "multiple_choice"
    if "isian" in kw or "istilah" in kw or "أكمل" in kw or "تكميل" in kw:
        return "short_answer"
    return "essay"


def parse_question_sheet_text(raw_text: str) -> ParsedQuestionSheet:
    """Mendeteksi butir soal PG, Isian/Istilah, dan Esai (Indonesia & Arab)."""
    if not raw_text or not raw_text.strip():
        return ParsedQuestionSheet([], 0, 0, 0)

    current_type = "multiple_choice"
    raw_items: list[tuple[str, int, list[str]]] = []
    active_item: tuple[str, int, list[str]] | None = None

    for raw_line in raw_text.splitlines():
        line = normalize_arabic_digits(raw_line.strip())
        if not line:
            continue

        sec_match = SECTION_HEADER_RE.match(line)
        if sec_match and len(line) <= 75:
            if active_item is not None:
                raw_items.append(active_item)
                active_item = None
            current_type = _classify_section(sec_match.group(1))
            continue

        q_match = QUESTION_LINE_RE.match(line)
        if q_match:
            sec_num = int(q_match.group(1))
            stem_first_line = q_match.group(2).strip()
            if active_item is not None:
                raw_items.append(active_item)
            active_item = (current_type, sec_num, [stem_first_line])
            continue

        if active_item is not None and not OPTION_LINE_RE.match(line):
            if len(active_item[2]) < 3:
                active_item[2].append(line)

    if active_item is not None:
        raw_items.append(active_item)

    parsed_questions: list[ParsedSheetQuestion] = []
    mc_count = 0
    sa_count = 0
    es_count = 0

    for idx, (q_type, sec_num, stem_lines) in enumerate(raw_items, start=1):
        snippet = " ".join(stem_lines).strip()[:280]
        if q_type == "multiple_choice":
            mc_count += 1
        elif q_type == "short_answer":
            sa_count += 1
        else:
            es_count += 1

        parsed_questions.append(
            ParsedSheetQuestion(
                global_number=idx,
                section_number=sec_num,
                question_type=q_type,
                prompt_snippet=snippet,
            )
        )

    return ParsedQuestionSheet(
        questions=parsed_questions,
        mc_count=mc_count,
        short_answer_count=sa_count,
        essay_count=es_count,
    )
