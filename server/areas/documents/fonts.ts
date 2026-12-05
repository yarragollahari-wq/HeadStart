/**
 * Fonts for PDF output, embedded in the page itself.
 *
 * The preview loads fonts from Google Fonts, which serves variable fonts. Chrome writes those into a PDF as Type 3
 * glyph programs: the page looks right, but resume parsers that rely on font metrics read the words glued together,
 * and bold is faked from the light weight. Static files (one per weight) are written as ordinary embedded TrueType.
 * Embedding them also means a PDF never depends on the network.
 */
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const FAMILIES: { pkg: string; family: string; faces: [weight: number, style: "normal" | "italic"][] }[] = [
  { pkg: "merriweather", family: "Merriweather", faces: [[300, "normal"], [400, "normal"], [700, "normal"], [400, "italic"], [700, "italic"]] },
  { pkg: "open-sans", family: "Open Sans", faces: [[300, "normal"], [400, "normal"], [600, "normal"], [700, "normal"], [400, "italic"]] },
  { pkg: "rubik", family: "Rubik", faces: [[400, "normal"], [500, "normal"], [600, "normal"], [700, "normal"]] },
  { pkg: "inter", family: "Inter", faces: [[400, "normal"], [500, "normal"], [600, "normal"], [700, "normal"]] },
  { pkg: "dancing-script", family: "Dancing Script", faces: [[600, "normal"]] },
];
// Same ranges Google Fonts uses, so accented names pick up the extended file and everything else the basic one.
const SUBSETS: [name: string, range: string][] = [
  ["latin", "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD"],
  ["latin-ext", "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF"],
];

let css: string | null = null;
/** @font-face rules with the font files inline. Families whose package is missing are left to the page's own links. */
export function embeddedFontCss(): string {
  if (css !== null) return css;
  const out: string[] = [];
  for (const f of FAMILIES) {
    let dir: string;
    try { dir = path.join(path.dirname(require.resolve(`@fontsource/${f.pkg}/package.json`)), "files"); } catch { continue; }
    for (const [weight, style] of f.faces) for (const [subset, range] of SUBSETS) {
      const file = path.join(dir, `${f.pkg}-${subset}-${weight}-${style}.woff2`);
      if (!existsSync(file)) continue;
      out.push(`@font-face{font-family:'${f.family}';font-style:${style};font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${readFileSync(file).toString("base64")}) format('woff2');unicode-range:${range}}`);
    }
  }
  return (css = out.join(""));
}
const GOOGLE_LINK = /<link[^>]+fonts\.(?:googleapis|gstatic)\.com[^>]*>/gi;
/** Swap a document's Google Fonts links for the embedded files. */
export function withEmbeddedFonts(html: string): string {
  const fonts = embeddedFontCss();
  if (!fonts) return html;
  const stripped = html.replace(GOOGLE_LINK, "");
  return stripped.includes("<head>") ? stripped.replace("<head>", `<head><style>${fonts}</style>`) : `<style>${fonts}</style>${stripped}`;
}
