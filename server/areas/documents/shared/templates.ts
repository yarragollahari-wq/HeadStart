/** Template catalog (spec 03 §2.6) and the per-template layout config used by render.ts. Premium flags are kept as data only. */
import { COMPACT_SETTINGS, type Compact } from "./compact.ts";
import type { CompactLevel } from "./constants.ts";

export type Template = { id: number; name: string; code: string; thumbnail_url: string; tags: string[]; description: string; is_paid: boolean; default_color: string; font_color?: "white" | "black"; two_column: boolean; docx: boolean };

export type Layout = {
  cols: 1 | 2;
  sidebar?: "left" | "right";
  sidebarWidth?: number;
  sidebarFill?: "accent" | "tint" | "none" | "rule";
  header: "center" | "left" | "split" | "band" | "band-tint" | "sidebar" | "top-border" | "gutter";
  heading: "rule" | "accent" | "center-lines" | "bar" | "chip" | "line-after" | "underline-short" | "pill" | "boxed" | "dot" | "gutter" | "rule-thin";
  nameUpper?: boolean; nameAccent?: boolean; headingUpper?: boolean; headingSpaced?: boolean;
  photo?: boolean; photoRound?: boolean;
  skills: "inline" | "chips" | "bullets" | "bars";
  dates: "right" | "below" | "left";
  serif?: boolean;
};

const T = (id: number, name: string, code: string, tags: string[], is_paid: boolean, default_color: string, description = "", font_color?: "white" | "black"): Template => ({
  id, name, code, thumbnail_url: `/images/new_templates/${code}_resume.jpg`, tags, description, is_paid, default_color, font_color,
  two_column: TWO_COLUMN.includes(code), docx: DOCX_TEMPLATES.includes(code),
});
export const TWO_COLUMN = ["creative", "luminary", "visionary", "executive", "orbit", "voyage", "innovative", "sculpt", "mosaic", "pioneer", "professional-edge", "verdant", "atelier"];
export const DOCX_TEMPLATES = ["craft", "panorama", "elegant", "classic", "standard", "simple", "sleek-framework", "catalyst"];
const ATS = "ATS-Friendly", MOD = "Modern", VR = "Visually Rich";

export const RESUME_TEMPLATES: Template[] = [
  T(14, "Craft", "craft", [ATS, MOD], true, "#235A8B"),
  T(1, "Standard", "standard", [ATS], true, "#2E3D50", "This is an ATS-friendly resume template designed to meet the requirements of automated tracking systems used by many large companies. It ensures better visibility and higher chances of landing interviews."),
  T(2, "Simple", "simple", [ATS], false, "#2B48A1"),
  T(3, "Classic", "classic", [ATS], true, "#2E3D50", "An ATS-friendly resume template with a clean and professional design, perfect for most industries. It's simple, elegant, and enhances your chances of securing interviews."),
  T(4, "Elegant", "elegant", [ATS, MOD], true, "#2B48A1", "A vibrant and stylish ATS-friendly resume template that enhances visibility, combining clean design with rich colors and elements for a strong impression."),
  T(5, "Innovative", "innovative", [MOD, VR], false, "#4669AF"),
  T(6, "Creative", "creative", [MOD, VR], true, "#365D9B"),
  T(7, "Sleek Framework", "sleek-framework", [ATS], true, "#7F75CC"),
  T(8, "Panorama", "panorama", [ATS, MOD], true, "#5F4C94"),
  T(9, "Executive", "executive", [MOD, VR], false, "#B85656"),
  T(10, "Visionary", "visionary", [MOD, VR], true, "#2C2F72"),
  T(11, "Luminary", "luminary", [MOD, VR], true, "#8692D0"),
  T(12, "Catalyst", "catalyst", [MOD, VR], true, "#59659B"),
  T(13, "Zenith", "zenith", [MOD, VR], true, "#E18926"),
  T(15, "Mosaic", "mosaic", [MOD, VR], true, "#2A68A0"),
  T(16, "Orbit", "orbit", [MOD, VR], true, "#575EBC"),
  T(17, "Sculpt", "sculpt", [MOD, VR], true, "#59659B"),
  T(18, "Pioneer", "pioneer", [MOD, VR], false, "#784DAC"),
  T(19, "Voyage", "voyage", [MOD, VR], true, "#143990"),
  T(27, "Professional Edge", "professional-edge", [ATS, MOD], true, "#E18926"),
  T(28, "Verdant", "verdant", [MOD, "Two Column"], false, "#325946"),
  T(29, "Ledger", "ledger", [ATS, MOD], true, "#E6753E"),
  T(30, "Atelier", "atelier", [MOD, "Two Column"], true, "#1a1a1a", "", "black"),
  T(31, "Ascend", "ascend", [ATS], true, "#000000", "", "black"),
];
export const DEFAULT_TEMPLATE_ID = 14;

export const LAYOUTS: Record<string, Layout> = {
  craft: { cols: 1, header: "center", heading: "rule", headingUpper: true, skills: "inline", dates: "right", serif: true },
  standard: { cols: 1, header: "center", heading: "rule-thin", nameUpper: true, headingUpper: true, headingSpaced: true, skills: "inline", dates: "right", serif: true },
  simple: { cols: 1, header: "left", heading: "accent", skills: "inline", dates: "right" },
  classic: { cols: 1, header: "center", heading: "center-lines", headingUpper: true, headingSpaced: true, skills: "inline", dates: "right", serif: true },
  elegant: { cols: 1, header: "band", heading: "bar", skills: "chips", dates: "right" },
  "sleek-framework": { cols: 1, header: "split", heading: "chip", headingUpper: true, skills: "inline", dates: "right" },
  panorama: { cols: 1, header: "band-tint", heading: "line-after", nameAccent: true, headingUpper: true, skills: "bullets", dates: "right" },
  catalyst: { cols: 1, header: "top-border", heading: "bar", nameUpper: true, skills: "chips", dates: "below" },
  zenith: { cols: 1, header: "left", heading: "underline-short", nameAccent: true, nameUpper: true, headingUpper: true, skills: "chips", dates: "left", photo: true, photoRound: true },
  ledger: { cols: 1, header: "gutter", heading: "gutter", headingUpper: true, headingSpaced: true, skills: "inline", dates: "right" },
  ascend: { cols: 1, header: "center", heading: "rule", skills: "inline", dates: "right", serif: true },
  innovative: { cols: 2, sidebar: "left", sidebarWidth: 34, sidebarFill: "tint", header: "left", heading: "rule", headingUpper: true, nameAccent: true, skills: "bullets", dates: "below", photo: true, photoRound: true },
  creative: { cols: 2, sidebar: "left", sidebarWidth: 33, sidebarFill: "accent", header: "sidebar", heading: "rule", headingUpper: true, skills: "bars", dates: "below", photo: true, photoRound: true },
  executive: { cols: 2, sidebar: "right", sidebarWidth: 33, sidebarFill: "tint", header: "band", heading: "accent", headingUpper: true, headingSpaced: true, skills: "bullets", dates: "right" },
  visionary: { cols: 2, sidebar: "left", sidebarWidth: 34, sidebarFill: "accent", header: "sidebar", heading: "dot", headingUpper: true, skills: "bullets", dates: "below", photo: true },
  luminary: { cols: 2, sidebar: "right", sidebarWidth: 34, sidebarFill: "accent", header: "center", heading: "underline-short", headingUpper: true, skills: "chips", dates: "below" },
  mosaic: { cols: 2, sidebar: "left", sidebarWidth: 40, sidebarFill: "none", header: "top-border", heading: "boxed", headingUpper: true, skills: "chips", dates: "below" },
  orbit: { cols: 2, sidebar: "left", sidebarWidth: 35, sidebarFill: "tint", header: "sidebar", heading: "pill", skills: "chips", dates: "below", photo: true, photoRound: true },
  sculpt: { cols: 2, sidebar: "right", sidebarWidth: 34, sidebarFill: "accent", header: "left", heading: "bar", nameUpper: true, skills: "bars", dates: "right" },
  pioneer: { cols: 2, sidebar: "left", sidebarWidth: 32, sidebarFill: "accent", header: "left", heading: "line-after", headingUpper: true, skills: "bullets", dates: "below", photo: true, photoRound: true },
  voyage: { cols: 2, sidebar: "left", sidebarWidth: 34, sidebarFill: "tint", header: "band", heading: "accent", headingUpper: true, skills: "chips", dates: "below" },
  "professional-edge": { cols: 2, sidebar: "left", sidebarWidth: 32, sidebarFill: "rule", header: "split", heading: "rule", headingUpper: true, skills: "bullets", dates: "below" },
  verdant: { cols: 2, sidebar: "left", sidebarWidth: 33, sidebarFill: "accent", header: "sidebar", heading: "rule-thin", headingUpper: true, headingSpaced: true, skills: "bullets", dates: "below", photo: true, photoRound: true },
  atelier: { cols: 2, sidebar: "right", sidebarWidth: 32, sidebarFill: "none", header: "left", heading: "rule-thin", headingUpper: true, headingSpaced: true, skills: "bullets", dates: "below" },
};

export const COVER_TEMPLATES = [
  { id: 21, name: "Standard", code: "standard-cover-letter", tags: [ATS], description: "", is_paid: false, default_color: "#235A8B" },
  { id: 22, name: "Classic", code: "classic-cover-letter", tags: [ATS], description: "", is_paid: true, default_color: "#2E3D50" },
  { id: 23, name: "Elegant", code: "elegant-cover-letter", tags: [MOD], description: "", is_paid: true, default_color: "#2B48A1" },
];
export const RESIGNATION_TEMPLATES = [
  { id: 41, name: "Standard", code: "standard-resignation-letter", tags: [ATS], description: "", is_paid: false, default_color: "#235A8B" },
  { id: 42, name: "Classic", code: "classic-resignation-letter", tags: [ATS], description: "", is_paid: true, default_color: "#2E3D50" },
  { id: 43, name: "Elegant", code: "elegant-resignation-letter", tags: [MOD], description: "", is_paid: true, default_color: "#2B48A1" },
];
export type LetterTemplate = (typeof COVER_TEMPLATES)[number];

export const templateById = (id: number | string | null | undefined) => RESUME_TEMPLATES.find((t) => t.id === Number(id) || t.code === id);
export const templateByCode = (code: string | null | undefined) => RESUME_TEMPLATES.find((t) => t.code === code) ?? RESUME_TEMPLATES[0]!;
export const coverTemplate = (id: number | string | null | undefined) => COVER_TEMPLATES.find((t) => t.id === Number(id) || t.code === id) ?? COVER_TEMPLATES[0]!;
export const resignationTemplate = (id: number | string | null | undefined) => RESIGNATION_TEMPLATES.find((t) => t.id === Number(id) || t.code === id) ?? RESIGNATION_TEMPLATES[0]!;
export const isTwoColumn = (code: string) => TWO_COLUMN.includes(code);

/** Spacing for a template + level (falls back to craft/normal). */
export function compactFor(code: string, level: CompactLevel | string | null | undefined): Compact {
  const t = COMPACT_SETTINGS[code] ?? COMPACT_SETTINGS.craft!;
  return t[level ?? "normal"] ?? t.normal ?? COMPACT_SETTINGS.craft!.normal!;
}
export const compactLevelsFor = (code: string) => Object.keys(COMPACT_SETTINGS[code] ?? COMPACT_SETTINGS.craft!);
/** Filter tabs of the template pickers. */
export const TEMPLATE_FILTERS = [
  { id: "", label: "All" }, { id: "ATS-Friendly", label: "ATS Friendly" }, { id: "Modern", label: "Modern Layout" }, { id: "Visually Rich", label: "Visually Rich" },
];
export const matchesFilter = (t: { tags: string[] }, f: string) => t.tags.join("").includes(f);
