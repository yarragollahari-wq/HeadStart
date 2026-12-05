/**
 * One HTML renderer for every resume template (24) and letter template (3 cover + 3 resignation).
 * The builder preview, list thumbnails, the public share view and the PDF (headless Chrome) all use this,
 * so what you see is what you download. Shared by server and web: no Node or DOM imports.
 */
import { cssFont, fontColorFor, PAGE_SIZES, type SelectedColor, type PageSize } from "./constants.ts";
import { formatDate, formatRange } from "./dates.ts";
import { compactFor, LAYOUTS, templateByCode, isTwoColumn, type Layout } from "./templates.ts";
import { entriesOf, fullName, visibleSections, type ResumeData, type SectionRef, isCustom } from "./sections.ts";

export type RenderOpts = {
  template: string; color?: SelectedColor | null; font?: string | null; compact?: string | null;
  dateFormat?: string | null; size?: PageSize | string | null; settings?: { field_display?: string } | null; language?: string | null;
  /** print = paginated output for PDF (repeating page margins); preview = continuous */
  mode?: "print" | "preview";
};

export const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Allow-list sanitiser for rich text (p, br, strong, b, em, i, u, a, ul, ol, li, span). */
export function cleanHtml(html: unknown, opts: { links?: boolean } = {}): string {
  let s = String(html ?? "");
  s = s.replace(/<(script|style|iframe|object|embed|svg|math|template)[\s\S]*?<\/\1>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<\/?([a-zA-Z0-9]+)([^>]*)>/g, (m, tag: string, attrs: string) => {
    const t = tag.toLowerCase(); const close = m.startsWith("</");
    if (!["p", "br", "strong", "b", "em", "i", "u", "a", "ul", "ol", "li", "span", "s"].includes(t)) return "";
    if (close) return t === "a" && opts.links === false ? "" : `</${t}>`;
    if (t === "a") {
      if (opts.links === false) return "";
      const href = attrs.match(/href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const u = (href?.[2] ?? href?.[3] ?? href?.[4] ?? "").trim();
      return /^(https?:|mailto:|tel:)/i.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">` : "<a>";
    }
    if (t === "li") { const ind = attrs.match(/ql-indent-(\d)/); return ind ? `<li class="ql-indent-${ind[1]}">` : "<li>"; }
    return `<${t}>`;
  });
  return s;
}
const textToHtml = (s: string) => (/<[a-z][\s\S]*>/i.test(s) ? s : s.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join(""));
const prettyUrl = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
const href = (u: string) => (/^(https?:|mailto:|tel:)/i.test(u) ? u : `https://${u}`);

const ICON: Record<string, string> = {
  email: '<path d="M4 4h16v16H4z" fill="none"/><path d="M4 6l8 7 8-7" fill="none"/><rect x="3" y="5" width="18" height="14" rx="2" fill="none"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" fill="none"/>',
  location: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z" fill="none"/><circle cx="12" cy="10" r="3" fill="none"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" fill="none"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" fill="none"/>',
  linkedin: '<path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z" fill="none"/><rect x="2" y="9" width="4" height="12" fill="none"/><circle cx="4" cy="4" r="2" fill="none"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2" fill="none"/><path d="M16 2v4M8 2v4M3 10h18" fill="none"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" fill="none"/><path d="M4 22v-7" fill="none"/>',
  info: '<circle cx="12" cy="12" r="10" fill="none"/><path d="M12 16v-4M12 8h.01" fill="none"/>',
};
const icon = (k: string) => `<svg class="ic" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k] ?? ICON.info}</svg>`;

type Ctx = { o: RenderOpts; L: Layout; data: ResumeData; r: Record<string, any>; fmt: string; lang: string | null | undefined };

function contactItems(c: Ctx): { key: string; icon: string; label: string; html: string }[] {
  const r = c.r; const g = (f: string) => r[`personal-information-${f}_0`];
  const lbl = (f: string, d: string) => (g(`${f}-label`) || d);
  const out: { key: string; icon: string; label: string; html: string }[] = [];
  const add = (key: string, ic: string, label: string, html: string) => { if (html) out.push({ key, icon: ic, label, html }); };
  if (g("email")) add("email", "email", lbl("email", "Email"), `<a href="mailto:${esc(g("email"))}">${esc(g("email"))}</a>`);
  if (g("phone-number")) add("phone-number", "phone", lbl("phone-number", "Phone"), esc(g("phone-number")));
  const loc = [g("address"), g("city"), g("country")].filter(Boolean).join(", ");
  if (loc) add("address", "location", lbl("address", "Address"), esc(loc));
  for (const [f, ic, d] of [["linkedin-url", "linkedin", "LinkedIn"], ["website-url", "link", "Website"], ["extra-link", "link", "Link"]] as const) {
    const u = g(f); if (!u) continue;
    const text = c.o.settings?.field_display === "labels" ? (g(`${f}-display`) || prettyUrl(u)) : (g(`${f}-display`) || g(`${f}-label`) || prettyUrl(u));
    add(f, ic, lbl(f, d), `<a href="${esc(href(u))}">${esc(text)}</a>`);
  }
  if (g("dob")) add("dob", "calendar", lbl("dob", "Date of Birth"), esc(fmtFullDate(g("dob"), c.lang)));
  if (g("nationality")) add("nationality", "flag", lbl("nationality", "Nationality"), esc(g("nationality")));
  if (g("custom-field")) add("custom-field", "info", g("custom-field-label") || "", esc(g("custom-field")));
  return out;
}
function fmtFullDate(v: string, lang: string | null | undefined) {
  const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})$/); if (!m) return String(v);
  try { return new Intl.DateTimeFormat(lang && !/english/i.test(lang) ? undefined : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!))); } catch { return v; }
}
function contactsHtml(c: Ctx, stack = false): string {
  const mode = c.o.settings?.field_display ?? "icons";
  const items = contactItems(c);
  if (!items.length) return "";
  const li = items.map((it) => `<span class="ci">${mode === "icons" ? icon(it.icon) : mode === "labels" && it.label ? `<b class="cl">${esc(it.label)}:</b> ` : ""}<span>${it.html}</span></span>`);
  return `<div class="contacts${stack ? " stack" : ""}${mode === "minimal" && !stack ? " sep" : ""}">${li.join(mode === "minimal" && !stack ? '<span class="dot">|</span>' : "")}</div>`;
}
function photoHtml(c: Ctx): string {
  if (!c.L.photo) return "";
  const p = c.r["personal-information-profile-picture_0"];
  const url = p?.profilepicurl || p?.profilepicdata;
  if (!url || typeof url !== "string" || !/^(https?:|\/uploads\/|data:image\/)/.test(url)) return "";
  return `<img class="photo${c.L.photoRound ? " round" : ""}" src="${esc(url)}" alt="">`;
}
function headerHtml(c: Ctx, where: "top" | "sidebar" | "main"): string {
  const r = c.r; const name = fullName(r) || "Your Name";
  const headline = r["personal-information-headline_0"];
  const stack = where === "sidebar" || c.L.header === "split" || c.L.header === "gutter";
  const nm = `<h1 class="name">${esc(name)}</h1>${headline ? `<div class="headline">${esc(headline)}</div>` : ""}`;
  const contacts = contactsHtml(c, stack);
  const photo = photoHtml(c);
  if (c.L.header === "split" && where !== "sidebar") return `<header class="hdr hdr-split" data-section="personal-information"><div class="hdr-id">${photo}<div>${nm}</div></div>${contacts}</header>`;
  if (c.L.header === "gutter" && where !== "sidebar") return `<header class="hdr hdr-gutter" data-section="personal-information"><div>${nm}</div><div>${contacts}</div></header>`;
  const cls = where === "sidebar" ? "hdr-side" : `hdr-${c.L.header}`;
  return `<header class="hdr ${cls}" data-section="personal-information">${photo}<div class="hdr-text">${nm}${contacts}</div></header>`;
}

const val = (e: Record<string, any>, k: string) => (typeof e[k] === "string" ? e[k].trim() : e[k]);
function descHtml(code: string, e: Record<string, any>, i: number, r: Record<string, any>, field = "description"): string {
  const d = val(e, field); if (!d) return "";
  const links = r[`${code}-show-links_${i}`] !== false;
  return `<div class="desc">${cleanHtml(textToHtml(String(d)), { links })}</div>`;
}
function entryHtml(c: Ctx, code: string, i: number, e: Record<string, any>): string {
  const range = formatRange(val(e, "from-date"), val(e, "to-date"), c.fmt, c.lang);
  const loc = [val(e, "city"), val(e, "country")].filter(Boolean).join(", ");
  let title = "", sub = "", meta: string[] = [];
  const link = (u: string, t: string) => (u ? `<a href="${esc(href(u))}">${esc(t)}</a>` : esc(t));
  switch (true) {
    case code === "work-experience":
      title = esc(val(e, "job-title") ?? ""); sub = val(e, "company-name") ? link(val(e, "company-link") ?? "", val(e, "company-name")) : ""; meta = [range, loc]; break;
    case code === "education":
      title = esc([val(e, "degree"), val(e, "field-of-study")].filter(Boolean).join(", ")); sub = esc(val(e, "institution-name") ?? "");
      meta = [range, loc]; if (val(e, "grade")) sub += `${sub ? " · " : ""}${esc(val(e, "grade"))}`; break;
    case code === "project": title = esc(val(e, "title") ?? ""); sub = esc(val(e, "role") ?? ""); meta = [range, loc]; break;
    case code === "volunteering": title = esc(val(e, "role") ?? ""); sub = esc(val(e, "institution-name") ?? ""); meta = [range, loc]; break;
    case code === "certification": {
      title = val(e, "url") ? link(val(e, "url"), val(e, "url-display") || val(e, "title") || "") : esc(val(e, "title") ?? "");
      sub = esc(val(e, "issuer") ?? "");
      const d = formatDate(val(e, "date"), c.fmt, c.lang), x = formatDate(val(e, "expiry-date"), c.fmt, c.lang);
      meta = [d && x ? `${d} - ${x}` : d || x]; break;
    }
    case code === "award" || code === "publication":
      title = val(e, "url") ? link(val(e, "url"), val(e, "url-display") || val(e, "title") || "") : esc(val(e, "title") ?? "");
      sub = esc(val(e, code === "award" ? "issuer" : "publisher") ?? ""); meta = [formatDate(val(e, "date"), c.fmt, c.lang)]; break;
    case code === "reference": {
      title = esc(val(e, "person-name") ?? ""); sub = esc([val(e, "role"), val(e, "company")].filter(Boolean).join(", "));
      const ct = [val(e, "email") ? `<a href="mailto:${esc(val(e, "email"))}">${esc(val(e, "email"))}</a>` : "", esc(val(e, "phone-number") ?? "")].filter(Boolean).join(" · ");
      return `<div class="ent"><div class="ent-head"><div class="ent-title"><div class="t">${title}</div>${sub ? `<div class="s">${sub}</div>` : ""}${ct ? `<div class="m">${ct}</div>` : ""}</div></div>${descHtml(code, e, i, c.r)}</div>`;
    }
    case isCustom(code): title = esc(val(e, "title") ?? ""); sub = esc(val(e, "subtitle") ?? ""); meta = [range]; break;
    default: title = esc(val(e, "title") ?? "");
  }
  meta = meta.filter(Boolean);
  const metaHtml = meta.length ? `<div class="ent-meta">${meta.map((m) => `<span>${esc(m)}</span>`).join("")}</div>` : c.L.dates === "left" ? '<div class="ent-meta"></div>' : "";
  const head = title || sub || meta.length ? `<div class="ent-head dates-${c.L.dates}">${c.L.dates === "left" ? metaHtml : ""}<div class="ent-title">${title ? `<div class="t">${title}</div>` : ""}${sub ? `<div class="s">${sub}</div>` : ""}${c.L.dates === "below" ? metaHtml : ""}</div>${c.L.dates === "right" ? metaHtml : ""}</div>` : "";
  return `<div class="ent${c.L.dates === "left" ? " ent-left" : ""}">${head}${descHtml(code, e, i, c.r)}</div>`;
}
function skillsHtml(c: Ctx, inSidebar: boolean): string {
  const showCat = c.r["skill-show-category"] !== false;
  const style = c.L.skills;
  return entriesOf(c.data, "skill").map(({ index, e }) => {
    const vals: string[] = (Array.isArray(e.values) ? e.values : []).map(String).filter(Boolean);
    const cat = showCat && e.category ? `<div class="skc">${esc(e.category)}</div>` : "";
    const bullets = c.r[`skill-bullet-points_${index}`] === true;
    if (!vals.length) return cat;
    if (bullets || style === "bullets") return `<div class="sk">${cat}<ul class="skl">${vals.map((v) => `<li>${esc(v)}</li>`).join("")}</ul></div>`;
    if (style === "chips") return `<div class="sk">${cat}<div class="chips">${vals.map((v) => `<span class="chip">${esc(v)}</span>`).join("")}</div></div>`;
    if (style === "bars") return `<div class="sk">${cat}<div class="bars">${vals.map((v) => `<div class="bar">${esc(v)}</div>`).join("")}</div></div>`;
    if (showCat && e.category && !inSidebar) return `<div class="sk sk-inline"><b>${esc(e.category)}:</b> ${vals.map(esc).join(", ")}</div>`;
    return `<div class="sk">${cat}<div>${vals.map(esc).join(", ")}</div></div>`;
  }).join("");
}
function sectionHtml(c: Ctx, s: SectionRef, inSidebar: boolean): string {
  if (s.code === "personal-information") return "";
  const es = entriesOf(c.data, s.code);
  if (!es.length) return "";
  let body: string;
  if (s.code === "summary") body = descHtml("summary", es[0]!.e, 0, c.r, "profile");
  else if (s.code === "achievements") body = descHtml("achievements", es[0]!.e, 0, c.r);
  else if (s.code === "skill") body = skillsHtml(c, inSidebar);
  else body = es.map(({ index, e }) => entryHtml(c, s.code, index, e)).join("");
  if (!body) return "";
  return `<section class="sec sec-${esc(s.code)}" data-section="${esc(s.code)}"><h2 class="h"><span>${esc(s.name)}</span></h2><div class="sec-body">${body}</div></section>`;
}

/** CSS variables for template, colour and spacing. */
function vars(o: RenderOpts, L: Layout): string {
  const t = templateByCode(o.template);
  const accent = o.color?.color || t.default_color;
  const on = o.color?.fontColor || t.font_color || fontColorFor(accent);
  const k = compactFor(o.template, o.compact);
  const v = (n: string, d: string) => k[n] ?? d;
  const font = cssFont(o.font, o.template);
  return [
    `--accent:${accent}`, `--on-accent:${on === "white" ? "#ffffff" : "#111111"}`,
    `--font:${font}`, `--hfont:${o.font == null && o.template === "verdant" ? "Inter, 'Helvetica Neue', Arial, sans-serif" : font}`,
    `--name:${v("name_size", "24px")}`, `--hs:${v("heading_size", "16px")}`, `--sub:${v("sub_heading_size", "12px")}`, `--ds:${v("description_size", "11px")}`,
    `--subsp:${v("sub_sections_space", "12px")}`, `--secpad:${v("section_padding", "3px")}`, `--secgap:${v("section_gap", "3px")}`,
    `--namepad:${v("padding_top_of_name", v("padding_block_of_name", "16px"))}`, `--bp:${v("resume_block_padding", "16px")}`, `--ip:${v("resume_inline_padding", "16px")}`,
    `--sip:${v("section_inline_padding", "15px")}`, `--hl:${v("headline_size", "14px")}`, `--dt:${v("detail_size", "11px")}`, `--lm:${v("line_margin_block", "12px")}`,
    `--side:${L.sidebarWidth ?? 33}%`,
  ].join(";");
}

const BASE_CSS = `
*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff}
body{-webkit-print-color-adjust:exact;print-color-adjust:exact}
.rs{font-family:var(--font);color:#1f2328;font-size:var(--ds);line-height:1.45;position:relative;min-height:100%}
.rs a{color:inherit;text-decoration:none}
.rs .desc a{text-decoration:underline}
.rs h1,.rs h2,.rs h3,.rs p{margin:0}
.rs .page{padding:var(--bp) 0}
.rs.print .page{padding-top:0;padding-bottom:0}
.rs .pad{padding-left:calc(var(--ip) + var(--sip));padding-right:calc(var(--ip) + var(--sip))}
.rs .name{font-family:var(--hfont);font-size:var(--name);line-height:1.15;font-weight:700;color:#111;letter-spacing:.2px}
.rs .headline{font-size:var(--hl);margin-top:3px;color:#374151;font-weight:500}
.rs .contacts{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:8px;font-size:var(--dt);color:#374151}
.rs .contacts.stack{flex-direction:column;gap:5px}
.rs .contacts.sep{gap:4px 8px}
.rs .contacts .dot{color:#9ca3af}
.rs .ci{display:inline-flex;align-items:center;gap:5px;word-break:break-word}
.rs .ci .ic{width:1.05em;height:1.05em;flex:none;color:var(--accent)}
.rs .cl{font-weight:600}
.rs .photo{width:84px;height:84px;object-fit:cover;border-radius:8px;flex:none}
.rs .photo.round{border-radius:50%}
.rs .hdr{padding-top:var(--namepad);display:flex;gap:16px;align-items:center}
.rs .hdr-center{flex-direction:column;text-align:center}.rs .hdr-center .contacts{justify-content:center}
.rs .hdr-left,.rs .hdr-top-border{text-align:left}
.rs .hdr-split{justify-content:space-between;align-items:flex-start}.rs .hdr-split .hdr-id{display:flex;gap:14px;align-items:center}
.rs .hdr-split .contacts{margin-top:0;text-align:right;align-items:flex-end}
.rs .hdr-band{background:var(--accent);color:var(--on-accent);margin-top:calc(-1 * var(--bp));padding:calc(var(--namepad) + 6px) calc(var(--ip) + var(--sip)) 18px;position:relative;z-index:1}
.rs .hdr-band .name,.rs .hdr-band .headline,.rs .hdr-band .contacts,.rs .hdr-band .ci .ic{color:var(--on-accent)}
.rs .hdr-band-tint{background:color-mix(in srgb,var(--accent) 9%,#fff);margin-top:calc(-1 * var(--bp));padding:calc(var(--namepad) + 6px) calc(var(--ip) + var(--sip)) 16px;border-bottom:2px solid var(--accent)}
.rs .hdr-top-border{border-top:6px solid var(--accent);margin-top:calc(-1 * var(--bp));padding-top:calc(var(--namepad) + 10px)}
.rs .hdr-gutter{display:grid;grid-template-columns:1fr 1fr;align-items:end;padding-bottom:12px;border-bottom:3px solid var(--accent)}
.rs .hdr-gutter .contacts{align-items:flex-end;text-align:right}
.rs .hdr-side{flex-direction:column;align-items:flex-start;padding-top:var(--namepad)}
.rs .hdr-side .photo{width:104px;height:104px;align-self:center;margin-bottom:6px}
.rs .hdr-side .name{font-size:calc(var(--name) * .9)}
.rs.name-upper .name{text-transform:uppercase;letter-spacing:.04em}
.rs.name-accent .name{color:var(--accent)}
.rs .sec{margin-top:calc(var(--subsp) + var(--secgap) * 2);break-inside:auto}
.rs .h{font-family:var(--hfont);font-size:var(--hs);font-weight:700;color:var(--accent);margin-bottom:calc(var(--secpad) * 2 + 4px);padding-bottom:var(--secpad);break-after:avoid;line-height:1.25}
.rs.h-upper .h{text-transform:uppercase}.rs.h-spaced .h{letter-spacing:.05em;font-size:calc(var(--hs) * .9)}
.rs .ent{margin-bottom:calc(var(--subsp) * .75);break-inside:avoid}
.rs .ent:last-child{margin-bottom:0}
.rs .ent-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
.rs .ent-title{min-width:0;flex:1}
.rs .ent-title .t{font-size:var(--sub);font-weight:700;color:#111}
.rs .ent-title .s{font-size:var(--sub);color:#374151;font-weight:500}
.rs .ent-title .m{font-size:var(--dt);color:#4b5563}
.rs .ent-meta{font-size:var(--dt);color:#4b5563;text-align:right;display:flex;flex-direction:column;flex:none;white-space:nowrap}
.rs .dates-below .ent-meta{text-align:left;flex-direction:row;gap:10px;white-space:normal}
.rs .dates-below .ent-meta span+span:before{content:"·";margin-right:10px;color:#9ca3af}
.rs .ent-left{display:grid;grid-template-columns:22% 1fr;column-gap:14px}
.rs .ent-left .ent-head{display:contents}.rs .ent-left .ent-meta{text-align:left;white-space:normal;grid-row:span 2;color:var(--accent);font-weight:600}
.rs .ent-left .desc{grid-column:2}
.rs .desc{margin-top:3px;color:#1f2328}
.rs .desc p{margin:0 0 2px}
.rs .desc ul,.rs .desc ol,.rs .skl{margin:2px 0 0;padding-left:16px}
.rs .desc li{margin:1px 0}
.rs .desc li.ql-indent-1{margin-left:16px}.rs .desc li.ql-indent-2{margin-left:32px}
.rs .sk{margin-bottom:5px}.rs .sk:last-child{margin-bottom:0}
.rs .skc{font-weight:700;font-size:var(--sub);margin-bottom:2px;color:#111}
.rs .chips{display:flex;flex-wrap:wrap;gap:5px}
.rs .chip{border:1px solid color-mix(in srgb,var(--accent) 45%,#fff);background:color-mix(in srgb,var(--accent) 8%,#fff);border-radius:999px;padding:1px 9px;font-size:var(--dt)}
.rs .bars{display:flex;flex-direction:column;gap:4px}.rs .bar{border-left:3px solid var(--accent);padding-left:7px}
/* heading styles */
.rs.hs-rule .h{border-bottom:1.5px solid var(--accent)}
.rs.hs-rule-thin .h{border-bottom:1px solid #9ca3af;color:#111}
.rs.hs-accent .h{}
.rs.hs-center-lines .h{display:flex;align-items:center;gap:10px;color:#111;justify-content:center}
.rs.hs-center-lines .h:before,.rs.hs-center-lines .h:after{content:"";flex:1;border-top:1px solid var(--accent)}
.rs.hs-bar .h{border-left:4px solid var(--accent);padding-left:8px;padding-bottom:0;color:#111}
.rs.hs-chip .h span{background:var(--accent);color:var(--on-accent);padding:2px 10px;border-radius:3px;display:inline-block}
.rs.hs-line-after .h{display:flex;align-items:center;gap:10px}.rs.hs-line-after .h:after{content:"";flex:1;border-top:1.5px solid color-mix(in srgb,var(--accent) 55%,#fff)}
.rs.hs-underline-short .h:after{content:"";display:block;width:36px;height:3px;background:var(--accent);margin-top:4px;border-radius:2px}
.rs.hs-pill .h span{border:1.5px solid var(--accent);border-radius:999px;padding:1px 12px;display:inline-block}
.rs.hs-boxed .h{border:1.5px solid var(--accent);padding:3px 8px;text-align:center;color:#111}
.rs.hs-dot .h span:before{content:"";display:inline-block;width:.55em;height:.55em;border-radius:50%;background:var(--accent);margin-right:8px;vertical-align:middle}
.rs.hs-gutter .sec{display:grid;grid-template-columns:24% 1fr;column-gap:18px}
.rs.hs-gutter .h{border:0;margin:0;padding-top:1px;color:var(--accent);font-size:calc(var(--hs) * .8)}
/* columns */
.rs .cols{display:grid;grid-template-columns:var(--side) 1fr;position:relative;z-index:1}
.rs.side-right .cols{grid-template-columns:1fr var(--side)}
.rs.side-right .side{order:2}
.rs .side,.rs .main{padding-left:calc(var(--ip) + 6px);padding-right:calc(var(--ip) + 6px);min-width:0}
.rs .side .sec:first-child,.rs .main .sec:first-child{margin-top:calc(var(--subsp) * .5)}
.rs .side .hdr+.sec{margin-top:calc(var(--subsp) + var(--secgap) * 2)}
.rs .sidebg{position:fixed;top:0;bottom:0;width:var(--side);z-index:0}
.rs.side-left .sidebg{left:0}.rs.side-right .sidebg{right:0}
.rs.fill-accent .sidebg{background:var(--accent)}
.rs.fill-tint .sidebg{background:color-mix(in srgb,var(--accent) 10%,#fff)}
.rs.fill-rule .side{border-right:1.5px solid color-mix(in srgb,var(--accent) 50%,#fff);margin-top:calc(var(--subsp) * .5)}
.rs.side-right.fill-rule .side{border-right:0;border-left:1.5px solid color-mix(in srgb,var(--accent) 50%,#fff)}
.rs.fill-accent .side,.rs.fill-accent .side .h,.rs.fill-accent .side .name,.rs.fill-accent .side .headline,.rs.fill-accent .side .contacts,.rs.fill-accent .side .ent-title .t,.rs.fill-accent .side .ent-title .s,.rs.fill-accent .side .ent-meta,.rs.fill-accent .side .desc,.rs.fill-accent .side .skc,.rs.fill-accent .side .ci .ic,.rs.fill-accent .side .ent-title .m{color:var(--on-accent)}
.rs.fill-accent .side .h{border-color:var(--on-accent)}
.rs.fill-accent .side .chip{background:transparent;border-color:var(--on-accent)}
.rs.fill-accent .side .bar{border-color:var(--on-accent)}
.rs.fill-accent .side .ent-left .ent-meta{color:var(--on-accent)}
.rs.fill-accent.hs-chip .side .h span{background:var(--on-accent);color:var(--accent)}
.rs.fill-accent.hs-dot .side .h span:before,.rs.fill-accent.hs-underline-short .side .h:after{background:var(--on-accent)}
.rs .side .ent-head{display:block}.rs .side .ent-meta{text-align:left;white-space:normal;flex-direction:row;flex-wrap:wrap;gap:0 8px}
.rs .side .ent-left{display:block}.rs .side .ent-left .ent-head{display:block}
.rs .top{padding-left:calc(var(--ip) + 6px);padding-right:calc(var(--ip) + 6px)}
.rs .top .hdr-band,.rs .top .hdr-band-tint{margin-left:calc(-1 * (var(--ip) + 6px));margin-right:calc(-1 * (var(--ip) + 6px));padding-left:calc(var(--ip) + 6px);padding-right:calc(var(--ip) + 6px)}
.rs .pad .hdr-band,.rs .pad .hdr-band-tint{margin-left:calc(-1 * (var(--ip) + var(--sip)));margin-right:calc(-1 * (var(--ip) + var(--sip)))}
.rs .main>.hdr-band,.rs .main>.hdr-band-tint{margin-left:calc(-1 * (var(--ip) + 6px));margin-right:calc(-1 * (var(--ip) + 6px))}
.rs .ptable{width:100%;border-collapse:collapse}.rs .ptable td{padding:0;vertical-align:top}
/* template accents */
.rs.tpl-ascend{color:#000}.rs.tpl-ascend .h{font-variant:small-caps;font-size:calc(var(--hs) * 1.05);color:#000;border-color:#000}.rs.tpl-ascend .name{font-variant:small-caps;font-weight:500;font-size:calc(var(--name) * 1.1)}
.rs.tpl-ascend .ci .ic{color:#000}
.rs.tpl-atelier{color:#1a1a1a}.rs.tpl-atelier .name{font-weight:300;letter-spacing:.05em;text-transform:uppercase}.rs.tpl-atelier .sec{margin-top:var(--lm)}.rs.tpl-atelier .h{color:#1a1a1a}
.rs.tpl-zenith .headline{color:#111;font-weight:600;text-transform:uppercase;letter-spacing:.04em;font-size:calc(var(--hl) * .9)}
.rs.tpl-ledger .name{font-weight:800}.rs.tpl-ledger .hdr{padding-top:0}
.rs.tpl-executive .hdr-band .name{letter-spacing:1px}
.rs.tpl-mosaic .main .h{text-align:left}
.rs.tpl-standard .hdr{border-bottom:1px solid #111;padding-bottom:8px}
.rs.tpl-classic .name{font-weight:400;font-size:calc(var(--name) * 1.1)}
.rs.tpl-craft .hdr .name{color:var(--accent)}
.rs.tpl-simple .hdr{border-bottom:2px solid var(--accent);padding-bottom:10px}
.rs.tpl-catalyst .h{background:color-mix(in srgb,var(--accent) 8%,#fff);padding:3px 8px}
.rs.tpl-professional-edge .hdr-split{border-bottom:3px solid var(--accent);padding-bottom:12px;margin-bottom:4px}
.rs.tpl-verdant .name{font-weight:600}
.rs.tpl-sculpt .hdr{border-bottom:2px solid var(--accent);padding-bottom:10px}
`;

/** Resume body HTML (one root element). */
export function renderResumeBody(data: ResumeData, o: RenderOpts): string {
  const L = LAYOUTS[o.template] ?? LAYOUTS.craft!;
  const c: Ctx = { o, L, data, r: data.resume, fmt: o.dateFormat ?? "year-and-month", lang: o.language };
  const vis = visibleSections(data);
  const cls = ["rs", `tpl-${o.template}`, o.mode === "print" ? "print" : "preview", `hs-${L.heading}`, L.nameUpper ? "name-upper" : "", L.nameAccent ? "name-accent" : "", L.headingUpper ? "h-upper" : "", L.headingSpaced ? "h-spaced" : ""];
  let inner: string;
  if (L.cols === 2 && isTwoColumn(o.template)) {
    cls.push(`side-${L.sidebar ?? "left"}`, `fill-${L.sidebarFill ?? "none"}`);
    // position "left" = the sidebar column and "right" = the main column, whichever side the template draws the sidebar on.
    const sideSecs = vis.filter((s) => s.code !== "personal-information" && (s.position ?? "right") === "left");
    const mainSecs = vis.filter((s) => s.code !== "personal-information" && !sideSecs.includes(s));
    const fill = L.sidebarFill ?? "none";
    const headerWhere = L.header === "band" || fill === "none" || fill === "rule" ? (L.header === "sidebar" ? "sidebar" : "top") : L.header === "sidebar" ? "sidebar" : "main";
    const hdr = headerHtml(c, headerWhere === "sidebar" ? "sidebar" : "top");
    const side = sideSecs.map((s) => sectionHtml(c, s, true)).join("");
    const main = mainSecs.map((s) => sectionHtml(c, s, false)).join("");
    inner = `${fill === "accent" || fill === "tint" ? '<div class="sidebg"></div>' : ""}${headerWhere === "top" ? `<div class="top">${hdr}</div>` : ""}<div class="cols"><aside class="side">${headerWhere === "sidebar" ? hdr : ""}${side}</aside><main class="main">${headerWhere === "main" ? hdr : ""}${main}</main></div>`;
  } else {
    inner = `<div class="pad">${headerHtml(c, "top")}${vis.map((s) => sectionHtml(c, s, false)).join("")}</div>`;
  }
  const page = o.mode === "print"
    ? `<table class="ptable"><thead><tr><td><div style="height:var(--bp)"></div></td></tr></thead><tfoot><tr><td><div style="height:var(--bp)"></div></td></tr></tfoot><tbody><tr><td>${inner}</td></tr></tbody></table>`
    : `<div class="page">${inner}</div>`;
  return `<div class="${cls.filter(Boolean).join(" ")}" style="${vars(o, L)}">${page}</div>`;
}
export const FONT_LINKS = `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Merriweather:ital,wght@0,300;0,400;0,700;1,400&family=Open+Sans:wght@300;400;600;700&family=Rubik:wght@400;500;600;700&family=Inter:wght@400;500;600;700&family=Dancing+Script:wght@600&display=swap">`;
/** Full standalone HTML document (iframe srcdoc and PDF). */
export function renderResumeDocument(data: ResumeData, o: RenderOpts, extraHead = ""): string {
  const size = (o.size === "Letter" ? "Letter" : "A4") as PageSize;
  const w = PAGE_SIZES[size].width;
  // Title and language end up in the PDF's own properties, where applicant systems and screen readers look first.
  const who = fullName(data.resume); const lang = /^[a-z]{2}(-[A-Za-z]{2})?$/.test(String(o.language ?? "")) ? String(o.language) : "en";
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${esc(who ? `${who} - Resume` : "Resume")}</title><meta name="viewport" content="width=${w}">${FONT_LINKS}<style>${BASE_CSS}@page{size:${size === "Letter" ? "letter" : "A4"};margin:0}body{width:${w}px}</style>${extraHead}</head><body>${renderResumeBody(data, o)}</body></html>`;
}

/* ------------------------------------------------------------------ letters ------------------------------------------------------------------ */
export type LetterKind = "cover" | "resignation";
export type LetterRenderOpts = { template: string; color?: SelectedColor | null; font?: string | null; compact?: string | null; size?: string | null; mode?: "print" | "preview" };
const LETTER_CSS = `
*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff}body{-webkit-print-color-adjust:exact;print-color-adjust:exact}
.lt{font-family:var(--font);font-size:var(--ds);line-height:1.6;color:#1f2328;padding:var(--bp) calc(var(--ip) + var(--sip))}
.lt a{color:inherit}.lt p{margin:0 0 8px}.lt ul,.lt ol{margin:0 0 8px;padding-left:18px}
.lt .lh{margin-bottom:18px}.lt .lname{font-size:var(--name);font-weight:700;line-height:1.1;color:var(--accent)}
.lt .ljob{font-size:calc(var(--ds) * 1.25);color:#374151;margin-top:4px;font-weight:500}
.lt .lcontact{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:8px;font-size:var(--ds);color:#374151}
.lt .lsec{margin-top:calc(var(--secgap) * 3)}
.lt .ldate{margin:14px 0}.lt .lto{margin-bottom:14px}.lt .lto div{line-height:1.5}
.lt .lsubject{font-weight:700;margin-bottom:12px}
.lt .lsig{margin-top:6px;font-size:var(--sig)}.lt .lsig.styled{font-family:'Dancing Script',cursive;font-size:calc(var(--sig) * 2.2);color:var(--accent)}
.lt.t-standard .lh{border-bottom:2px solid var(--accent);padding-bottom:14px}
.lt.t-classic{font-family:var(--font)}.lt.t-classic .lh{text-align:center;border-top:1px solid #111;border-bottom:1px solid #111;padding:14px 0}.lt.t-classic .lcontact{justify-content:center}.lt.t-classic .lname{color:#111;font-weight:400;letter-spacing:2px;text-transform:uppercase}
.lt.t-elegant{padding-top:0}.lt.t-elegant .lh{background:var(--accent);color:var(--on-accent);margin:0 calc(-1 * (var(--ip) + var(--sip))) 22px;padding:calc(var(--bp) * .9) calc(var(--ip) + var(--sip)) 20px}
.lt.t-elegant .lname,.lt.t-elegant .ljob,.lt.t-elegant .lcontact{color:var(--on-accent)}
`;
const LETTER_SECTIONS: Record<LetterKind, Record<string, string>> = {
  cover: { user: "user-information", date: "date", to: "hiring-manager-details", subject: "subject", greeting: "greeting", sig: "signature" },
  resignation: { user: "user-information-resignation", date: "resignation-date", to: "hiring-manager-details-resignation", subject: "subject-resignation", greeting: "greeting-resignation", sig: "signature-resignation" },
};
export type LetterDoc = { map: Record<string, any>; order: { code: string; name: string }[]; hidden: { code: string; name: string }[] };
/** Letter body HTML. Section order drives the sequence; user information is the letterhead. */
export function renderLetterBody(kind: LetterKind, doc: LetterDoc, o: LetterRenderOpts): string {
  const S = LETTER_SECTIONS[kind]; const m = doc.map;
  const isTpl = (x: string) => o.template.startsWith(x);
  const style = isTpl("classic") ? "classic" : isTpl("elegant") ? "elegant" : "standard";
  const ck = compactFor(kind === "cover" ? o.template : o.template.replace("resignation-letter", "cover-letter"), o.compact);
  const defColor = style === "classic" ? "#2E3D50" : style === "elegant" ? "#2B48A1" : "#235A8B";
  const accent = o.color?.color || defColor; const on = o.color?.fontColor || fontColorFor(accent);
  const v = (n: string, d: string) => ck[n] ?? d;
  const varsS = [`--accent:${accent}`, `--on-accent:${on === "white" ? "#fff" : "#111"}`, `--font:${cssFont(o.font ?? (kind === "cover" ? null : null), "")}`,
    `--name:${v("name_size", "30px")}`, `--ds:${v("description_size", "11px")}`, `--secgap:${v("section_gap", "4px")}`, `--bp:${v("cover_letter_block_padding", "40px")}`,
    `--ip:${v("cover_letter_inline_padding", "28px")}`, `--sip:${v("section_inline_padding", "15px")}`, `--sig:${v("signature_size", "12px")}`].join(";");
  const visible = doc.order.filter((s) => !doc.hidden.some((h) => h.code === s.code));
  const html = (k: string) => { const x = m[k]; return x ? cleanHtml(textToHtml(String(x))) : ""; };
  const parts: string[] = [];
  for (const s of visible) {
    const code = s.code;
    if (code === S.user) {
      const p = kind === "cover" ? "user-information" : "user-information-resignation";
      const name = m[`${p}-name_0`];
      const contacts = ["email", "phone-number", "address", "linkedin-url"].map((f) => m[`${p}-${f}_0`]).filter(Boolean);
      const sub = [m[`${p}-job-title_0`], kind === "resignation" ? m[`${p}-department_0`] : "", kind === "resignation" ? m[`${p}-company_0`] : ""].filter(Boolean).join(" · ");
      parts.push(`<div class="lh" data-section="${code}">${name ? `<div class="lname">${esc(name)}</div>` : ""}${sub ? `<div class="ljob">${esc(sub)}</div>` : ""}${contacts.length ? `<div class="lcontact">${contacts.map((c) => `<span>${esc(c)}</span>`).join("")}</div>` : ""}</div>`);
    } else if (code === S.date) {
      const d = m[`${code}_0`]; if (d) parts.push(`<div class="ldate" data-section="${code}">${esc(d)}</div>`);
    } else if (code === S.to) {
      const p = code;
      const rows = (kind === "cover" ? ["name", "company", "address", "email", "phone-number"] : ["name", "department", "company", "address", "email", "phone-number"]).map((f) => m[`${p}-${f}_0`]).filter(Boolean);
      if (rows.length) parts.push(`<div class="lto" data-section="${code}">${rows.map((r) => `<div>${esc(r)}</div>`).join("")}</div>`);
    } else if (code === S.subject) {
      const t = m[`${code}_0`]; if (t) parts.push(`<div class="lsubject" data-section="${code}">${esc(String(t).replace(/<[^>]+>/g, ""))}</div>`);
    } else if (code === S.sig) {
      const t = m[`${code}_0`]; if (t) parts.push(`<div class="lsig${m[`${code}-style_0`] ? " styled" : ""}" data-section="${code}">${esc(String(t).replace(/<[^>]+>/g, ""))}</div>`);
    } else {
      const h = html(`${code}_0`); if (h) parts.push(`<div class="lsec" data-section="${code}">${h}</div>`);
    }
  }
  return `<div class="lt t-${style}" style="${varsS}">${parts.join("")}</div>`;
}
export function renderLetterDocument(kind: LetterKind, doc: LetterDoc, o: LetterRenderOpts): string {
  const size = o.size === "A4" ? "A4" : "Letter";
  const w = PAGE_SIZES[size].width;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${kind === "cover" ? "Cover Letter" : "Resignation Letter"}</title>${FONT_LINKS}<style>${LETTER_CSS}@page{size:${size === "Letter" ? "letter" : "A4"};margin:${o.mode === "print" ? "0" : "0"}}body{width:${w}px}</style></head><body>${renderLetterBody(kind, doc, o)}</body></html>`;
}
