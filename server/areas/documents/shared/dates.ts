/** Resume dates (spec 03 §2.2, §2.7). Stored as YYYY-MM-15 (month precision), YYYY-MM-DD, "present" or "". */
import { languageOf, type DateFormat } from "./constants.ts";

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const pad = (n: number) => String(n).padStart(2, "0");
const ym = (y: number, m: number) => (m >= 1 && m <= 12 && y >= 1000 && y <= 9999 ? `${y}-${pad(m)}-15` : null);
const ymd = (y: number, m: number, d: number) => {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1000 && y <= 9999)) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
};

/**
 * Normalise any user/AI date into the stored form. Returns null when the value isn't a recognisable date
 * (callers keep the original text then). Bare years stay "YYYY".
 */
export function parseDate(input: unknown): string | null {
  if (input == null) return "";
  let s = String(input).trim();
  if (!s) return "";
  if (/^(present|current|now|ongoing|till date|to date|today)$/i.test(s)) return "present";
  s = s.replace(/\s+/g, " ");
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{4})$/))) return m[1]!;
  // ISO-ish: YYYY-M, YYYY/M, YYYY-M-D, YYYY/M/D (also with a time part)
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})$/))) return ym(+m[1]!, +m[2]!);
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/))) {
    // Month-precision values keep day 15 as written; real days stay.
    return ymd(+m[1]!, +m[2]!, +m[3]!);
  }
  // M/YYYY, M-YYYY, M.YYYY
  if ((m = s.match(/^(\d{1,2})[-/.](\d{4})$/))) return ym(+m[2]!, +m[1]!);
  // D/M/YYYY or M/D/YYYY (first part > 12 → day first; otherwise month first), D-M-YYYY, D.M.YYYY (day first)
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) {
    const a = +m[1]!, b = +m[2]!, y = +m[3]!;
    return a > 12 ? ymd(y, b, a) : ymd(y, a, b);
  }
  if ((m = s.match(/^(\d{1,2})[-.](\d{1,2})[-.](\d{4})$/))) return ymd(+m[3]!, +m[2]!, +m[1]!);
  // Mon YYYY, Month YYYY, Mon. YYYY, Mon, YYYY
  if ((m = s.match(/^([A-Za-z]{3,9})\.?,? (\d{4})$/))) { const mo = MONTHS[m[1]!.toLowerCase()]; return mo ? ym(+m[2]!, mo) : null; }
  // Mon D, YYYY
  if ((m = s.match(/^([A-Za-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/))) { const mo = MONTHS[m[1]!.toLowerCase()]; return mo ? ymd(+m[3]!, mo, +m[2]!) : null; }
  // D Mon YYYY
  if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)? ([A-Za-z]{3,9})\.?,? (\d{4})$/))) { const mo = MONTHS[m[2]!.toLowerCase()]; return mo ? ymd(+m[3]!, mo, +m[1]!) : null; }
  // YYYY Mon
  if ((m = s.match(/^(\d{4}) ([A-Za-z]{3,9})$/))) { const mo = MONTHS[m[2]!.toLowerCase()]; return mo ? ym(+m[1]!, mo) : null; }
  return null;
}
/** parseDate, but keeps the original text when it can't be parsed (never loses what the user wrote). */
export const normalizeDate = (v: unknown): string => { const p = parseDate(v); return p === null ? String(v ?? "").trim() : p; };

const PRESENT: Record<string, string> = { en: "Present", es: "Actualidad", fr: "Présent", de: "Heute", it: "Presente", pt: "Atual", nl: "Heden", ru: "Настоящее время", ko: "현재", ja: "現在", pl: "Obecnie", tr: "Günümüz", ar: "حتى الآن", sv: "Nuvarande", da: "Nu", cs: "Současnost" };
export const presentLabel = (language?: string | null) => PRESENT[languageOf(language).locale] ?? "Present";

/** Display a stored date in the chosen format and resume language. */
export function formatDate(v: unknown, format: DateFormat | string = "year-and-month", language?: string | null): string {
  if (v == null || v === "") return "";
  const s = String(v).trim();
  if (s.toLowerCase() === "present") return presentLabel(language);
  if (/^\d{4}$/.test(s)) return s;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) { const p = parseDate(s); return p && p !== s ? formatDate(p, format, language) : s; }
  const y = +m[1]!, mo = +m[2]!;
  if (format === "year-only") return String(y);
  const locale = languageOf(language).locale;
  const d = new Date(Date.UTC(y, mo - 1, 15));
  try {
    const month = new Intl.DateTimeFormat(locale, { month: format === "year-and-full-month" ? "long" : "short", timeZone: "UTC" }).format(d).replace(/\.$/, "");
    return `${month} ${y}`;
  } catch { return `${mo}/${y}`; }
}
export function formatRange(from: unknown, to: unknown, format: DateFormat | string, language?: string | null): string {
  const a = formatDate(from, format, language), b = formatDate(to, format, language);
  return a && b ? `${a} - ${b}` : a || b;
}
/** Sort key for reverse-chronological checks: present = far future, unknown = null. */
export function dateKey(v: unknown): number | null {
  const s = String(v ?? "").trim().toLowerCase();
  if (!s) return null;
  if (s === "present") return 999912;
  const p = parseDate(s);
  if (!p) return null;
  if (/^\d{4}$/.test(p)) return +p * 100 + 6;
  const m = p.match(/^(\d{4})-(\d{2})/);
  return m ? +m[1]! * 100 + +m[2]! : null;
}
