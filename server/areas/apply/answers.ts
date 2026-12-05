/**
 * Answer resolution (spec 02 §4.7). For every field of the employer's form, in this order:
 *   1. What the user already answered on this application ("You answered this").
 *   2. Questions about AI use → always the user's call (a gap), whatever we hold.
 *   3. Saved answers ("You answered this before" / From memory).
 *   4. The profile, through a structured mapping (profile, derive, history, option, escape).
 *   5. Documents: the tailored resume, a cover letter only where the form asks for one.
 *   6. The model, reasoning strictly from the profile text, with an explicit "cannot answer" option; answers must
 *      quote their evidence from the profile and fit the form's options, or they are discarded.
 *   7. Otherwise: required → a needs-input gap for the user; optional → left blank. Nothing is ever invented.
 */
import { z } from "zod";
import { MODELS, aiConfigured, structured } from "../../lib/ai/openrouter.ts";
import { profileToText, type ProfileDoc } from "../../lib/profile.ts";
import { AI_QUESTION_RE } from "./catalog.ts";
import { classify, groundingText, matchOption, profileAnswer, DECLINE_RE } from "./profile-map.ts";
import type { FieldRow, SavedAnswer } from "./store.ts";

export type FormField = { field_id: string; label: string; type: string; required: boolean; options: { label: string; value: string }[]; name?: string | null; autocomplete?: string | null; section?: string | null; page?: number; maxlength?: number | null };
export type Resolved = Omit<FieldRow, "sort"> & { key: string | null; fill?: { value: unknown; option?: { label: string; value: string } | null; options?: { label: string; value: string }[]; file?: "resume" | "cover_letter" | string } };
export type ResolveCtx = {
  profile: ProfileDoc;
  job: { title: string; company: string; country?: string | null };
  saved: (question: string) => SavedAnswer | null;
  human: Map<string, { value: unknown; document_id: string | null }>;
  resume: { fileId: string | null; source: string | null };
  coverLetter: () => Promise<{ text: string; fileId: string | null } | null>;
  documentName: (fileId: string) => string | null;
  useModel?: boolean;
  userId?: string;
};

const asText = (v: unknown) => (Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "Yes" : "No") : v == null ? "" : String(v));
const isEmpty = (v: unknown) => v == null || v === "" || (Array.isArray(v) && !v.length);
const CHOICE = new Set(["select", "radio", "combobox", "yes_no", "multiselect"]);

/** Shape a raw answer to the field type; returns null when it can't be expressed on this form. */
function shape(f: FormField, raw: unknown): { value: unknown; option?: { label: string; value: string } | null; options?: { label: string; value: string }[]; matched: boolean } | null {
  if (isEmpty(raw)) return null;
  if (f.type === "checkbox") { const t = asText(raw).toLowerCase(); return { value: raw === true || /^(yes|true|1|checked|agree)/.test(t), matched: false }; }
  if (f.type === "multiselect" && f.options.length) {
    // An option may itself contain commas: try the whole answer first.
    const whole = Array.isArray(raw) ? null : f.options.find((o) => o.label.trim().toLowerCase() === asText(raw).trim().toLowerCase());
    const parts = (whole ? [whole.label] : Array.isArray(raw) ? raw.map(String) : asText(raw).split(/\s*[,;]\s*/)).filter(Boolean);
    const opts = parts.map((p) => matchOption(p, f.options)).filter((x): x is NonNullable<typeof x> => !!x).filter((x, i, l) => l.findIndex((y) => y.option.value === x.option.value && y.option.label === x.option.label) === i);
    if (!opts.length) return null;
    return { value: opts.map((o) => o.option.label), options: opts.map((o) => o.option), matched: opts.some((o) => !o.exact) };
  }
  if (CHOICE.has(f.type) && f.options.length) {
    const m = matchOption(asText(raw), f.options);
    if (!m) return null;
    return { value: m.option.label, option: m.option, matched: !m.exact };
  }
  if (f.type === "yes_no") { const t = asText(raw).toLowerCase(); return /^yes/.test(t) ? { value: "Yes", matched: false } : /^no/.test(t) ? { value: "No", matched: false } : null; }
  if (f.type === "combobox") return { value: asText(raw), matched: false };
  if (f.type === "number") { const n = asText(raw).replace(/[^\d.]/g, ""); return n ? { value: n, matched: false } : null; }
  let v = asText(raw);
  if (f.maxlength && v.length > f.maxlength) v = v.slice(0, f.maxlength);
  return { value: v, matched: false };
}

const ModelAnswers = z.object({
  answers: z.array(z.object({
    field_id: z.string(),
    can_answer: z.boolean(),
    value: z.union([z.string(), z.array(z.string())]).nullable(),
    evidence: z.string().nullable(),
    confidence: z.number().min(0).max(1),
  })),
});
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2);
/** Evidence must come from the profile: a long verbatim run, or most of its words. */
export function grounded(evidence: string, profileText: string): boolean {
  const ev = evidence.trim(); if (ev.length < 3) return false;
  const p = profileText.toLowerCase().replace(/\s+/g, " ");
  if (p.includes(ev.toLowerCase().replace(/\s+/g, " "))) return true;
  const tw = tokens(ev); if (!tw.length) return false;
  const ps = new Set(tokens(profileText));
  return tw.filter((w) => ps.has(w)).length / tw.length >= 0.8;
}

async function modelAnswers(fields: FormField[], ctx: ResolveCtx, profileText: string) {
  if (!fields.length || ctx.useModel === false || !aiConfigured()) return new Map<string, { value: unknown; provenance: "history" | "derive"; unconfirmed: boolean; why: string }>();
  const list = fields.map((f) => ({ field_id: f.field_id, question: f.label, type: f.type, required: f.required, options: f.options.map((o) => o.label).slice(0, 60) }));
  const out = new Map<string, { value: unknown; provenance: "history" | "derive"; unconfirmed: boolean; why: string }>();
  try {
    const { data } = await structured({
      model: MODELS.fast, temperature: 0, userId: ctx.userId ?? null, usageKind: "apply_answers", schema: ModelAnswers, schemaName: "form_answers",
      messages: [
        { role: "system", content: "You fill job application forms for a candidate using ONLY the candidate's own profile below. Rules: never guess or invent; if the profile does not state the answer, set can_answer=false and value=null. Do not answer questions asking for opinions, motivation, essays (\"why do you want…\"), references, salary not stated in the profile, legal declarations, or anything about the use of AI. For option questions the value must be exactly one of the listed options (or several for multi-select). evidence must quote the profile text you relied on." },
        { role: "user", content: `Job: ${ctx.job.title} at ${ctx.job.company}\n\nCandidate profile:\n${profileText || "(empty)"}\n\nQuestions:\n${JSON.stringify(list)}` },
      ],
    });
    for (const a of data.answers) {
      const f = fields.find((x) => x.field_id === a.field_id);
      if (!f || !a.can_answer || isEmpty(a.value) || !a.evidence || !grounded(a.evidence, profileText)) continue;
      const history = profileText.split(/\n(?=## )/).filter((s) => /^## (Work experience|Education|Projects|Certifications)/.test(s)).join("\n");
      const fromHistory = !!history && grounded(a.evidence, history);
      out.set(f.field_id, { value: a.value, provenance: fromHistory ? "history" : "derive", unconfirmed: a.confidence < 0.75, why: `Based on: “${a.evidence.slice(0, 160)}”` });
    }
  } catch (e) { console.error("[apply answers model]", (e as Error).message); }
  return out;
}

export async function resolveAnswers(form: FormField[], ctx: ResolveCtx): Promise<Resolved[]> {
  const out: Resolved[] = [];
  const pending: { f: FormField; i: number }[] = [];
  const profileText = groundingText(ctx.profile, profileToText(ctx.profile));
  const base = (f: FormField): Resolved => ({ field_id: f.field_id, label: f.label, display_label: f.label || null, type: f.type, required: f.required, options: f.options, value: null, provenance: null, needs_human: false, unconfirmed: false, why: null, document_id: null, page: f.page ?? 0, key: classify(f) });
  const gap = (r: Resolved, why: string): Resolved => (r.required ? { ...r, needs_human: true, provenance: "refuse", why } : { ...r, why: "Left blank" });
  for (const f of form) {
    const r = base(f);
    const set = (raw: unknown, provenance: string, extra: Partial<Resolved> = {}): boolean => {
      const s = shape(f, raw); if (!s) return false;
      Object.assign(r, { value: s.value, provenance: s.matched && provenance === "profile" ? "option" : provenance, fill: { value: s.value, option: s.option ?? null, options: s.options }, ...extra });
      return true;
    };
    // 1. Already answered by the user on this application.
    const h = ctx.human.get(f.field_id);
    if (h && (h.document_id || !isEmpty(h.value))) {
      if (f.type === "file") { Object.assign(r, { value: h.document_id ? ctx.documentName(h.document_id) ?? "File attached" : asText(h.value), provenance: "human", document_id: h.document_id, fill: { value: null, file: h.document_id ?? undefined } }); out.push(r); continue; }
      if (set(h.value, "human")) { out.push(r); continue; }
    }
    // 2. AI-use questions always go to the user.
    if (AI_QUESTION_RE.test(f.label) && f.type !== "file" && r.key !== "consent") { out.push({ ...r, needs_human: true, provenance: "refuse", why: "Questions about the use of AI are always yours to answer." }); continue; }
    // 3. Saved answers.
    const sv = f.label ? ctx.saved(f.label) : null;
    if (sv) {
      if (f.type === "file") { const id = asText(sv.value); const name = ctx.documentName(id); if (name) { Object.assign(r, { value: name, provenance: "banked", document_id: id, fill: { value: null, file: id } }); out.push(r); continue; } }
      else if (set(sv.value, "banked")) { out.push(r); continue; }
    }
    // 4/5. Documents.
    if (f.type === "file") {
      if (r.key === "resume_file" || (!r.key && f.required && !out.some((x) => x.fill?.file === "resume"))) {
        if (ctx.resume.fileId) { Object.assign(r, { value: ctx.documentName(ctx.resume.fileId) ?? "Resume.pdf", provenance: "resume", document_id: ctx.resume.fileId, why: ctx.resume.source === "tailored" ? "Your resume, tailored for this job." : "The resume on your profile.", fill: { value: null, file: "resume" } }); out.push(r); continue; }
        out.push(gap(r, "This form asks for a resume and we do not hold one for you.")); continue;
      }
      if (r.key === "cover_letter_file" && f.required) {
        const cl = await ctx.coverLetter().catch(() => null);
        if (cl?.fileId) { Object.assign(r, { value: ctx.documentName(cl.fileId) ?? "Cover letter.pdf", provenance: "model", document_id: cl.fileId, why: "A cover letter written from your resume for this job — the form asks for one.", unconfirmed: true, fill: { value: null, file: "cover_letter" } }); out.push(r); continue; }
      }
      out.push(gap(r, "Only you have this document. Upload it once and we use it on later applications too.")); continue;
    }
    if (r.key === "cover_letter_text" && (f.required || /^cover letter/i.test(f.label))) {
      const cl = await ctx.coverLetter().catch(() => null);
      if (cl?.text && set(cl.text, "model", { unconfirmed: true, why: "Written from your resume for this job — the form asks for a cover letter." })) { out.push(r); continue; }
    }
    // 4. Profile mapping.
    if (r.key && r.key !== "password") {
      const m = profileAnswer(r.key, ctx.profile, f, { jobCountry: ctx.job.country ?? null });
      if (m) {
        let raw: unknown = m.value;
        // EEO: the profile's "decline" maps to the form's own decline option.
        if (m.provenance === "escape" && f.options.length) { const d = f.options.find((o) => DECLINE_RE.test(o.label)); raw = d?.label ?? m.value; }
        if (set(raw, m.provenance, { unconfirmed: !!m.unconfirmed, why: m.why ?? null })) { out.push(r); continue; }
      }
    }
    out.push(r); pending.push({ f, i: out.length - 1 });
  }
  // 6. The model, strictly from the profile, for whatever is left (skipping things it must never answer).
  const askable = pending.filter(({ f }) => f.type !== "password" && f.type !== "checkbox" && !/salary|compensation|pay|ctc|why|motivat|reference|cover letter|how did you (hear|find)|referr/i.test(f.label));
  const got = await modelAnswers(askable.map((p) => p.f), ctx, profileText);
  for (const { f, i } of pending) {
    const r = out[i]!; const m = got.get(f.field_id);
    const s = m ? shape(f, m.value) : null;
    if (m && s) { Object.assign(r, { value: s.value, provenance: s.matched ? "option" : m.provenance, unconfirmed: m.unconfirmed, why: m.why, fill: { value: s.value, option: s.option ?? null, options: s.options } }); continue; }
    out[i] = gap(r, f.type === "password" ? "This site asks you to sign in. Save a job-site password and we use it here." : "Nothing in your profile or saved answers covers this.");
  }
  return out;
}

export const summaryOf = (rows: { value: unknown; needs_human: boolean; provenance: string | null; required?: boolean }[]) => ({
  fields: rows.length,
  answered: rows.filter((r) => !isEmpty(r.value)).length,
  from_memory: rows.filter((r) => r.provenance === "banked").length,
  gaps: rows.filter((r) => r.provenance === "human" || (r.needs_human && isEmpty(r.value))).length,
});
