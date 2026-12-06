const ALL_CHOICES = ["A", "B", "C", "D", "E"];

const ARABIC_DIGIT_MAP: Record<string, string> = {
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
};

const ARABIC_CHOICE_MAP: Record<string, string> = {
  "أ": "A",
  "ا": "A",
  "إ": "A",
  "ب": "B",
  "ج": "C",
  "د": "D",
  "ه": "E",
  "هـ": "E",
  "ھ": "E",
};

function normalizeDigitsAndArabicChoices(input: string): string {
  let out = input.replace(/[٠-٩]/g, (d) => ARABIC_DIGIT_MAP[d] ?? d);
  // Hapus tatweel & harakat pada token huruf opsi tunggal seperti هـ
  out = out.replace(/هـ/g, "E");
  out = out.replace(/(^|[\s.,;:\-\)\(\t=])([أاإبجدهھ])(?=[\s.,;:\-\)\(\t=]|$)/g, (_m, p1, ch) => {
    return `${p1}${ARABIC_CHOICE_MAP[ch] ?? ch}`;
  });
  return out;
}

export interface ParsedAnswerKeyResult {
  answers: string[];
  mode: "numbered" | "spaced" | "compact" | "empty";
  missingNumbers: number[];
  invalidChoices: string[];
}

/**
 * Mem-parsing teks kunci jawaban (mendukung angka/opsi Indonesia maupun Bahasa Arab أ-هـ / ١-٩).
 */
export function parseSmartAnswerKey(
  rawText: string,
  choicesCount: number = 5,
): ParsedAnswerKeyResult {
  const allowed = new Set(ALL_CHOICES.slice(0, choicesCount));
  const normalizedInput = normalizeDigitsAndArabicChoices(rawText).trim();
  if (!normalizedInput) {
    return { answers: [], mode: "empty", missingNumbers: [], invalidChoices: [] };
  }

  const numberedRegex = /(?:^|[\s,;|\t])(\d{1,3})\s*(?:[\.\)\-:=]\s*|\s+)([A-Ea-e])(?![a-zA-Z])/g;
  const numberedMatches = Array.from(normalizedInput.matchAll(numberedRegex));

  if (
    numberedMatches.length >= 2 ||
    (numberedMatches.length === 1 && /^\d/.test(normalizedInput))
  ) {
    const byNumber = new Map<number, string>();
    const invalidChoices: string[] = [];

    for (const m of numberedMatches) {
      const qNum = Number(m[1]);
      const letter = m[2].toUpperCase();
      if (qNum >= 1 && qNum <= 100) {
        if (!allowed.has(letter)) {
          invalidChoices.push(`#${qNum}=${letter}`);
        }
        if (!byNumber.has(qNum)) {
          byNumber.set(qNum, letter);
        }
      }
    }

    if (byNumber.size > 0) {
      const maxNum = Math.max(...Array.from(byNumber.keys()));
      const missingNumbers: number[] = [];
      const answers: string[] = [];

      for (let i = 1; i <= maxNum; i++) {
        const val = byNumber.get(i);
        if (!val) {
          missingNumbers.push(i);
          answers.push("A");
        } else {
          answers.push(val);
        }
      }
      return { answers, mode: "numbered", missingNumbers, invalidChoices };
    }
  }

  const compactCheck = normalizedInput.toUpperCase().replace(/[\s,;|\t\r\n]+/g, "");
  const rawTokens = normalizedInput
    .toUpperCase()
    .split(/[\s,;|\t\r\n]+/)
    .filter(Boolean);

  const singleLetterTokens = rawTokens.filter((tok) => /^[A-E]$/.test(tok));
  if (
    singleLetterTokens.length > 0 &&
    rawTokens.some((tok) => tok.length > 1 && !/^[A-E]+$/.test(tok))
  ) {
    const invalidChoices = singleLetterTokens.filter((c) => !allowed.has(c));
    return {
      answers: singleLetterTokens,
      mode: "spaced",
      missingNumbers: [],
      invalidChoices,
    };
  }

  if (/^[A-E]+$/.test(compactCheck)) {
    const letters = compactCheck.split("");
    const invalidChoices = letters.filter((c) => !allowed.has(c));
    return {
      answers: letters,
      mode: rawTokens.length > 1 ? "spaced" : "compact",
      missingNumbers: [],
      invalidChoices,
    };
  }

  const cleanedTokens = rawTokens
    .map((t) => t.replace(/^[^A-Z]+|[^A-Z]+$/g, ""))
    .filter((t) => /^[A-E]$/.test(t));

  const invalidChoices = cleanedTokens.filter((c) => !allowed.has(c));
  return {
    answers: cleanedTokens,
    mode: "spaced",
    missingNumbers: [],
    invalidChoices,
  };
}
