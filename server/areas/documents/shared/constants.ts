/** Fixed lists of the documents area (spec 03 §2.7, §2.9, §2.11). Shared by server and web: no Node or DOM imports. */

export type Language = { id: string; value: string; name: string; nativeName: string; flag: string; locale: string };
const L = (id: string, value: string, flag: string, nativeName: string, locale: string): Language => ({ id, value, name: `${flag} ${value}`, nativeName, flag, locale });
export const LANGUAGES: Language[] = [
  L("us-english", "US English", "🇺🇸", "English (US)", "en"),
  L("uk-english", "UK English", "🇬🇧", "English (UK)", "en"),
  L("canadian-english", "Canadian English", "🇨🇦", "English (Canada)", "en"),
  L("spanish", "Spanish", "🇪🇸", "Español", "es"),
  L("french", "French", "🇫🇷", "Français", "fr"),
  L("german", "German", "🇩🇪", "Deutsch", "de"),
  L("italian", "Italian", "🇮🇹", "Italiano", "it"),
  L("portuguese", "Portuguese", "🇵🇹", "Português", "pt"),
  L("dutch", "Dutch", "🇳🇱", "Nederlands", "nl"),
  L("russian", "Russian", "🇷🇺", "Русский", "ru"),
  L("korean", "Korean", "🇰🇷", "한국어", "ko"),
  L("japanese", "Japanese", "🇯🇵", "日本語", "ja"),
  L("polish", "Polish", "🇵🇱", "Polski", "pl"),
  L("turkish", "Turkish", "🇹🇷", "Türkçe", "tr"),
  L("arabic", "Arabic", "🇸🇦", "العربية", "ar"),
  L("swedish", "Swedish", "🇸🇪", "Svenska", "sv"),
  L("danish", "Danish", "🇩🇰", "Dansk", "da"),
  L("czech", "Czech", "🇨🇿", "Čeština", "cs"),
];
export const DEFAULT_LANGUAGE = "US English";
export const languageOf = (v: string | null | undefined): Language =>
  LANGUAGES.find((l) => l.value === v || l.id === v || l.nativeName === v) ?? LANGUAGES[0]!;
export const isEnglish = (v: string | null | undefined) => /english/i.test(languageOf(v).value);

export type FontOption = { name: string; value: string | null; description: string };
export const MERRIWEATHER = "var(--font-merriweather)";
export const FONTS: FontOption[] = [
  { name: "Merriweather", value: MERRIWEATHER, description: "Elegant serif for traditional appeal" },
  { name: "Arial", value: "Arial, sans-serif", description: "Clean and professional appearance" },
  { name: "Georgia", value: "Georgia, serif", description: "Classic serif with modern touch" },
  { name: "Courier New", value: "'Courier New', Courier, monospace", description: "Monospaced for technical precision" },
  { name: "Times New Roman", value: "'Times New Roman', Times, serif", description: "Traditional and widely accepted" },
  { name: "Verdana", value: "Verdana, Geneva, sans-serif", description: "Highly readable digital font" },
  { name: "Tahoma", value: "Tahoma, Geneva, sans-serif", description: "Clear and professional display" },
];
export const INTER = "var(--font-inter)";
/** Templates with their own typefaces; they offer a "Default" (null) font option. */
export const TEMPLATE_FONTS: Record<string, { body: string; heading?: string }> = {
  verdant: { body: "Rubik, 'Helvetica Neue', Arial, sans-serif", heading: "Inter, 'Helvetica Neue', Arial, sans-serif" },
  atelier: { body: "'Open Sans', 'Helvetica Neue', Arial, sans-serif" },
  ascend: { body: "'Computer Modern', 'Latin Modern Roman', Georgia, serif" },
  ledger: { body: "Faro, 'Helvetica Neue', Arial, sans-serif" },
};
export const fontName = (v: string | null | undefined) =>
  v == null ? "Default" : v === INTER ? "Default" : FONTS.find((f) => f.value === v)?.name ?? v.split(",")[0]!.replace(/'/g, "");
/** CSS font stack for a stored font value (CSS variables are resolved here so the PDF renders the same). */
export function cssFont(v: string | null | undefined, template?: string): string {
  if (v == null || v === "") return TEMPLATE_FONTS[template ?? ""]?.body ?? "Merriweather, Georgia, serif";
  if (v === MERRIWEATHER || /merriweather/i.test(v)) return "Merriweather, Georgia, serif";
  if (v === INTER) return "Inter, 'Inter Variable', 'Helvetica Neue', Arial, sans-serif";
  return v;
}

export type Swatch = { name: string; dark: string; normal: string; lighter: string };
export const SWATCHES: Swatch[] = [
  { name: "grey", dark: "#333333", normal: "#666666", lighter: "#999999" },
  { name: "steel blue", dark: "#335776", normal: "#2a68a0", lighter: "#799acc" },
  { name: "ocean", dark: "#00637c", normal: "#0077c0", lighter: "#469fbe" },
  { name: "teal", dark: "#1e666f", normal: "#009193", lighter: "#61b1c1" },
  { name: "amber", dark: "#caa04c", normal: "#E18926", lighter: "#e0a83a" },
  { name: "purple", dark: "#7851a9", normal: "#aa81d5", lighter: "#cab2e4" },
];
export type SelectedColor = { color: string; fontColor: "white" | "black" } | null;
/** fontColor for text placed on the accent colour: white on dark colours, black on light ones. */
export function fontColorFor(hex: string): "white" | "black" {
  const h = hex.replace("#", "");
  const n = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return lum > 0.45 ? "black" : "white";
}

export const DATE_FORMATS = [
  { value: "year-and-month", label: "Year and Month", description: "Display the date in the format of year and month" },
  { value: "year-only", label: "Year Only", description: "Display the date in the format of year only" },
  { value: "year-and-full-month", label: "Year and Full Month", description: "Display the date in the format of year and full month name" },
] as const;
export type DateFormat = (typeof DATE_FORMATS)[number]["value"];
export const COMPACT_LEVELS = ["spacious", "relaxed", "normal", "compact", "crunch"] as const;
export type CompactLevel = (typeof COMPACT_LEVELS)[number];
export const FIELD_DISPLAY = [
  { value: "icons", label: "Icons", hint: "📞 ✉️ 🔗" },
  { value: "labels", label: "Labels", hint: "Phone, Email" },
  { value: "minimal", label: "Minimal", hint: "value only" },
] as const;
export type FieldDisplay = (typeof FIELD_DISPLAY)[number]["value"];
export const PAGE_SIZES = { A4: { width: 794, height: 1123 }, Letter: { width: 816, height: 1056 } } as const;
export type PageSize = keyof typeof PAGE_SIZES;

/** Experience levels and industries used by the job-details step (our own lists; the original's are server config). */
export const EXPERIENCES = [
  { id: 1, code: "fresher", name: "Fresher" },
  { id: 2, code: "0-2", name: "0-2 Years" },
  { id: 3, code: "2-5", name: "2-5 Years" },
  { id: 4, code: "5-10", name: "5-10 Years" },
  { id: 5, code: "10+", name: "10+ Years" },
];

export const LEAVING_REASONS = ["Personal Reasons", "Career Growth/Better Opportunity", "Health Issues/Medical Reasons", "Mental Health/Stress", "Retirement", "Family Obligations", "Relocation/Moving", "Pregnancy/Maternity Leave", "Returning to Education", "Schedule Conflict", "Work-Life Balance", "Career Change", "Volunteer Position", "Temporary/Contract Position Ending"];
export const INDUSTRIES = ["Education", "Healthcare", "Dentistry", "Pharmacy", "Social Services", "Engineering", "Information Technology (IT)", "Management", "Law Enforcement/Security", "Transportation", "Hospitality/Food Service", "Retail", "Sales", "Finance", "Nonprofit/Volunteer", "Religion/Ministry", "Sports/Coaching", "Childcare/Daycare", "Academia/Research", "Government/Public Sector", "Construction/Real Estate", "Human Resources", "Aviation", "Media/Journalism", "Consulting", "Manufacturing", "Marketing/Advertising", "Legal", "Environmental Services", "Creative Arts/Design"];
export const RESIGNATION_JOB_TITLES = ["Teacher", "Nurse", "Nurse Practitioner", "Medical Assistant", "Physician Assistant", "Dentist", "Dental Assistant", "Dental Hygienist", "Pharmacist", "Paraprofessional", "Physician", "Therapist", "Social Worker", "Caregiver", "Chef", "Engineer", "Software Engineer", "Manager", "Executive Director", "Principal", "Professor", "Flight Attendant", "Police Officer", "Security Guard", "Correctional Officer", "Truck Driver", "Server", "Cashier", "Sales", "Retail", "CNA", "LPN", "RN", "School Counselor", "Counselor", "Pastor", "Minister", "Church Secretary", "Church Member", "Deacon", "Coach", "High School Coach", "Daycare Teacher", "Teacher Assistant", "Faculty", "Postdoc", "President", "CEO", "CFO", "Board Member", "Board Director", "Director", "Elder", "Volunteer Fire Department", "Volunteer", "Elected Position", "Trustee", "Pilot", "Real Estate Agent", "Real Estate Broker", "HR"];

/** Score colour bands (spec 03 §5.1). */
export const scoreColor = (s: number | null | undefined) => (s == null ? "#9CA3AF" : s >= 75 ? "#16A34A" : s >= 50 ? "#deb328" : "#ED2B11");
export const scoreBand = (s: number | null | undefined): "green" | "yellow" | "red" | "none" => (s == null ? "none" : s >= 75 ? "green" : s >= 50 ? "yellow" : "red");
export const clampScore = (s: number | null | undefined) => (s == null || Number.isNaN(Number(s)) ? null : Math.min(100, Math.max(1, Math.round(Number(s)))));
export const JD_MIN = 10;
export const NAME_MAX = 512;
export const UPLOAD_MAX = 2 * 1024 * 1024;
