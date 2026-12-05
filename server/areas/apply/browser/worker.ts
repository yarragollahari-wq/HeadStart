/**
 * One browser run against the employer's real application form: reach the form, sign in when the board needs an
 * account, read every field, resolve answers (via the pipeline's callback), fill page by page, and then either stop
 * before the final submit (review / dry run) or press it and wait for the board's confirmation.
 */
import { z } from "zod";
import { MODELS, aiConfigured, structured } from "../../../lib/ai/openrouter.ts";
import { pickAdapter, generic, type Adapter } from "./adapters.ts";
import { fileState, pageSignals, readBack, scanForm, type FileState, type ScannedField, type Signals } from "./dom.ts";
import type { Session } from "./session.ts";
import type { Resolved } from "../answers.ts";

export type FilePayload = { name: string; mimeType: string; buffer: Buffer };
export type RunMode = "review" | "dry_run" | "submit";
export type RunInput = {
  url: string; vendor: string | null; email: string | null; boardPassword: string | null; mode: RunMode;
  resolve: (fields: ScannedField[], page: number) => Promise<Resolved[]>;
  /** The document for a field. `accept` is the field's own list of allowed types; `format` forces one (retry after a refusal). */
  file: (ref: string, want?: { accept?: string | null; format?: "pdf" | "docx" }) => Promise<FilePayload | null>;
  stage: (stage: string, status?: "planning" | "running") => void;
  otp: (where: "pre" | "post") => Promise<string | null>;
  onSubmitPressed: (pressed: boolean) => void;
  note?: (msg: string) => void;
  signal?: AbortSignal;
};
export type RunResult =
  | { kind: "gaps"; rows: Resolved[] }
  | { kind: "ready" | "test_completed"; rows: Resolved[]; screenshot: Buffer | null }
  | { kind: "submitted"; rows: Resolved[]; boardMessage: string; confirmationUrl: string; screenshot: Buffer | null }
  | { kind: "error"; code: string; message: string; phase: string; rows: Resolved[]; screenshot: Buffer | null };

/** Does an upload field's `accept` list allow this kind of file? An empty or wildcard list allows everything. */
export function accepts(accept: string | null | undefined, kind: "pdf" | "docx"): boolean {
  const list = String(accept ?? "").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);
  if (!list.length || list.some((x) => x === "*/*" || x === "application/*" || x === "*")) return true;
  const ok = kind === "pdf" ? [".pdf", "application/pdf"] : [".docx", ".doc", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/msword"];
  return list.some((x) => ok.includes(x));
}
export type UploadResult = { ok: true; name: string; confirmed: boolean } | { ok: false; reason: string; refused: boolean };
/**
 * Attach a file and wait until the site has really taken it. Setting the input is not the end of it: most
 * application forms send the file to their server straight away and can still refuse it (size, type, a failed
 * scan). So: wait while it is working, fail on the site's own complaint, and count it as attached only when the
 * input still holds the file or the page shows its name.
 */
export async function attachFile(frame: any, selector: string, file: FilePayload, limitMs = Number(process.env.APPLY_UPLOAD_TIMEOUT_MS ?? 25_000)): Promise<UploadResult> {
  // What the field already says before we touch it: a standing hint ("maximum size 5 MB") is not a refusal.
  const before: FileState | null = await frame.evaluate(fileState, { selector, name: file.name }).catch(() => null);
  try { await frame.locator(selector).first().setInputFiles(file, { timeout: 10_000 }); }
  catch (e) { return { ok: false, reason: (e as Error).message.split("\n")[0]!.slice(0, 160), refused: false }; }
  const began = Date.now(); let last: FileState | null = null; let quiet = 0;
  while (Date.now() - began < limitMs) {
    await wait(500);
    const now: FileState | null = await frame.evaluate(fileState, { selector, name: file.name }).catch(() => null);
    if (!now) continue; // the frame is re-rendering
    last = { ...now, error: now.error && now.error !== before?.error ? now.error : null, busy: now.busy && !before?.busy };
    if (last.error && !last.shown) return { ok: false, reason: last.error, refused: true };
    if (last.busy) { quiet = 0; continue; }
    if (last.shown) return { ok: true, name: file.name, confirmed: true };
    // A plain input that keeps the file and shows nothing else: a few quiet reads in a row are enough.
    if (last.held && ++quiet >= 3) return { ok: true, name: file.name, confirmed: true };
    if (!last.held && Date.now() - began > 8_000) break;
  }
  if (last?.held || last?.shown) return { ok: true, name: file.name, confirmed: !last.busy };
  return { ok: false, reason: last?.busy ? "The site was still working on the upload when we stopped waiting." : "The site did not keep the document.", refused: false };
}
/** Attach, and when the site refuses a PDF, try once more with the Word version of the same document. */
export async function attachDocument(frame: any, selector: string, input: Pick<RunInput, "file" | "note">, ref: string, accept: string | null | undefined, label = "the upload"): Promise<UploadResult | null> {
  const first = await input.file(ref, { accept }); if (!first) return null;
  let r = await attachFile(frame, selector, first);
  if (!r.ok && r.refused && /\.pdf$/i.test(first.name) && accepts(accept, "docx")) {
    const word = await input.file(ref, { accept, format: "docx" });
    if (word && word.name !== first.name) { input.note?.(`“${label}” refused the PDF (${r.reason}); trying the Word version.`); r = await attachFile(frame, selector, word); }
  }
  if (!r.ok) input.note?.(`“${label}”: the document was not attached (${r.reason}).`);
  return r;
}

export class Stop extends Error { code: string; phase: string; constructor(code: string, phase: string, msg?: string) { super(msg ?? code); this.code = code; this.phase = phase; } }

export function allowedUrl(u: string): boolean {
  let h = ""; try { const x = new URL(u); if (!/^https?:$/.test(x.protocol)) return false; h = x.hostname; } catch { return false; }
  // Tests never reach a real employer: only local fixture servers are opened.
  if (process.env.NODE_ENV === "test") return h === "127.0.0.1" || h === "localhost";
  if (process.env.ALLOW_PRIVATE_FETCH === "1") return true;
  return !(h === "localhost" || h === "[::1]" || h.endsWith(".local") || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|169\.254\.)/.test(h));
}
export const isLocalUrl = (u: string) => { try { const h = new URL(u).hostname; return h === "localhost" || h === "127.0.0.1" || h === "[::1]"; } catch { return false; } };

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const signals = (page: any, a: Adapter): Promise<Signals> => page.evaluate(pageSignals, { confirmRe: a.confirm, submitSel: a.submit, nextSel: a.next, root: a.root });
export const settle = async (page: any) => { await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {}); await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => {}); await wait(250); };

async function clickAndSettle(page: any, sel: string) {
  const before = page.url();
  await page.locator(sel).first().click({ timeout: 8_000 }).catch(async () => { await page.locator(sel).first().click({ force: true, timeout: 4_000 }); });
  await settle(page);
  return page.url() !== before;
}

/** Ask the model which control opens the application form (generic boards only). */
async function pickOpener(links: { text: string; sel: string }[], title: string): Promise<string | null> {
  if (!links.length || !aiConfigured()) return null;
  try {
    const { data } = await structured({ model: MODELS.fast, temperature: 0, usageKind: "apply_navigate", schema: z.object({ index: z.number().int().nullable() }), messages: [
      { role: "system", content: "You help a browser reach a job application form. Pick the control that opens the application form for this job (not sign-in to an unrelated portal, not a different job). Answer null if none fits." },
      { role: "user", content: `Page: ${title}\nControls:\n${links.map((l, i) => `${i}: ${l.text}`).join("\n")}` },
    ] });
    return data.index != null && links[data.index] ? links[data.index]!.sel : null;
  } catch { return null; }
}

async function reachForm(page: any, a: Adapter, input: RunInput): Promise<Signals> {
  let s = await signals(page, a);
  for (let hop = 0; hop < 4 && s.fields < 2 && !s.password; hop++) {
    if (s.captcha) throw new Stop("captcha_challenged", "open_posting");
    if (s.blocked) throw new Stop("agent_blocked", "open_posting");
    let sel: string | null = null;
    for (const o of a.openers) { if (await page.locator(o).first().isVisible().catch(() => false)) { sel = o; break; } }
    if (!sel) sel = s.applyLinks.find((l) => /^(apply( now| for this (job|position|role))?|i'?m interested|start (your )?application|apply manually|apply on company site)$/i.test(l.text))?.sel ?? null;
    if (!sel) sel = await pickOpener(s.applyLinks, s.title);
    if (!sel) break;
    input.note?.(`Opening the application (${hop + 1})`);
    const popup = page.context().waitForEvent("page", { timeout: 2_500 }).catch(() => null);
    await clickAndSettle(page, sel).catch(() => {});
    const p2 = await popup; if (p2) throw new Stop("road_blocked", "open_posting", "The application opened in a new window.");
    s = await signals(page, a);
  }
  return s;
}

async function signIn(page: any, a: Adapter, s: Signals, input: RunInput) {
  if (!input.boardPassword) throw new Stop("needs_password", "sign_in");
  if (!input.email) throw new Stop("profile_incomplete", "sign_in");
  input.stage("navigating", "planning");
  const email = page.locator("input[type=email], input[autocomplete=email], input[name*=email i], input[id*=email i], input[data-automation-id=email]").first();
  if (await email.isVisible().catch(() => false)) await email.fill(input.email);
  const pws = page.locator("input[type=password]");
  const n = await pws.count();
  for (let i = 0; i < n; i++) if (await pws.nth(i).isVisible().catch(() => false)) await pws.nth(i).fill(input.boardPassword);
  const creating = n > 1;
  const btn = page.locator("button, input[type=submit], [role=button]").filter({ hasText: /^(sign in|log in|login|create account|sign up|register|continue|next|submit)$/i }).first();
  if (await btn.isVisible().catch(() => false)) await btn.click().catch(() => {}); else await pws.first().press("Enter").catch(() => {});
  await settle(page);
  const after = await signals(page, a);
  const body = String(await page.evaluate(() => document.body?.innerText ?? "").catch(() => ""));
  if (after.password && /incorrect|invalid|wrong password|locked|does not match|not recognized|try again/i.test(body)) throw new Stop(creating ? "signup_refused" : "account_locked", "sign_in");
  if (after.password && after.fields < 4 && !after.otp) {
    const create = page.locator("a, button").filter({ hasText: /create (an )?account|sign up|register/i }).first();
    if (!creating && await create.isVisible().catch(() => false)) { await create.click().catch(() => {}); await settle(page); const s2 = await signals(page, a); if (s2.password) return signIn(page, a, s2, input); }
    throw new Stop(creating ? "signup_refused" : "account_locked", "sign_in");
  }
  return after;
}

export async function enterCode(page: any, a: Adapter, sel: string, code: string) {
  const box = page.locator(sel).first();
  const max = await box.getAttribute("maxlength").catch(() => null);
  if (max === "1") { await box.click(); await page.keyboard.type(code, { delay: 30 }); }
  else await box.fill(code);
  const btn = page.locator("button, input[type=submit]").filter({ hasText: /^(verify|submit|continue|confirm|next|submit application)$/i }).first();
  if (await btn.isVisible().catch(() => false)) await btn.click().catch(() => {}); else await box.press("Enter").catch(() => {});
  await settle(page);
  return signals(page, a);
}

function toIsoDate(v: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = Date.parse(v); return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : v;
}
async function fillOne(page: any, f: ScannedField, r: Resolved, input: RunInput): Promise<void> {
  const fill = r.fill; if (!fill) return;
  const loc = page.locator(f.selector).first();
  const group = f.selector.match(/data-hs-group="(\d+)"/)?.[1];
  const v = fill.value;
  switch (f.type) {
    case "file": {
      const got = await attachDocument(page, f.selector, input, fill.file ?? "", f.accept, f.label); if (!got) throw new Stop("resume_missing", "upload");
      if (!got.ok) throw new Error(got.reason);
      return;
    }
    case "select": await page.selectOption(f.selector, fill.option ? { value: fill.option.value } : { label: String(v) }); return;
    case "multiselect": {
      if (!group) { await page.selectOption(f.selector, (fill.options ?? []).map((o) => ({ value: o.value }))); return; }
      for (const o of fill.options ?? []) { const i = f.options.findIndex((x) => x.value === o.value && x.label === o.label); if (i >= 0) await page.locator(`[data-hs-opt="${group}:${i}"]`).check({ force: true }); }
      return;
    }
    case "radio": case "yes_no": {
      const i = f.options.findIndex((x) => x.label === String(v) || x.value === fill.option?.value);
      if (i < 0 || !group) return;
      const opt = page.locator(`[data-hs-opt="${group}:${i}"]`);
      if (f.type === "radio") await opt.check({ force: true }); else await opt.click();
      return;
    }
    case "checkbox": await loc.setChecked(!!v, { force: true }); return;
    case "combobox": {
      await loc.click(); await loc.fill(String(v)); await wait(350);
      const option = page.locator("[role=option]").filter({ hasText: String(v) }).first();
      if (await option.isVisible().catch(() => false)) await option.click(); else await loc.press("Enter");
      return;
    }
    case "date": await loc.fill(f.input_type === "date" ? toIsoDate(String(v)) : String(v)); return;
    default: await loc.fill(String(v ?? ""));
  }
}
export const norm = (x: unknown) => (Array.isArray(x) ? x.map(String).sort().join("|") : String(x ?? "")).toLowerCase().replace(/\s+/g, " ").trim();

async function fillPage(page: any, fields: ScannedField[], rows: Resolved[], input: RunInput) {
  const byId = new Map(rows.map((r) => [r.field_id, r]));
  for (const f of fields) {
    const r = byId.get(f.field_id); if (!r || (r.value == null && !r.fill?.file)) continue;
    try { await fillOne(page, f, r, input); }
    catch (e) { if (e instanceof Stop) throw e; r.unconfirmed = true; r.why = r.why ?? "We could not confirm this was filled on the form."; input.note?.(`Could not fill “${f.label}”: ${(e as Error).message.split("\n")[0]}`); }
  }
  // Read back what the form now holds and flag anything that didn't stick.
  const back = await page.evaluate(readBack).catch(() => ({} as Record<string, unknown>));
  for (const f of fields) {
    const r = byId.get(f.field_id); if (!r || r.value == null) continue;
    const k = f.selector.match(/"(\d+)"/)?.[1]; if (!k || !(k in back)) continue;
    const got = (back as any)[k];
    if (f.type === "file") { if (!got) r.unconfirmed = true; continue; }
    if (f.type === "checkbox") { if (!!got !== !!r.value) r.unconfirmed = true; continue; }
    if (f.type === "combobox" || f.type === "date" || f.type === "yes_no") continue;
    if (norm(got) !== norm(r.value) && !(f.type === "multiselect" && norm(got).length)) { r.unconfirmed = true; r.why = r.why ?? "The form shows something different from what we entered."; }
  }
}

/** Run one application against the employer's form. Never presses the final submit unless mode === "submit". */
export async function runForm(session: Session, input: RunInput): Promise<RunResult> {
  const { page } = session;
  let a = pickAdapter({ vendor: input.vendor, url: input.url });
  const all: Resolved[] = [];
  try {
    if (!allowedUrl(input.url)) throw new Stop("road_blocked", "open_posting", "That address is not a public job site.");
    input.stage("navigating", "planning");
    const resp = await page.goto(a.formUrl(input.url), { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
    if (!resp) throw new Stop("road_blocked", "open_posting");
    if (resp.status() === 404 || resp.status() === 410) throw new Stop("job_gone", "open_posting");
    if (resp.status() >= 400) throw new Stop("road_blocked", "open_posting", `The job site answered ${resp.status()}.`);
    await settle(page);
    if (a === generic) a = pickAdapter({ url: page.url(), html: await page.content().catch(() => "") });
    let s = await reachForm(page, a, input);
    if (s.captcha) throw new Stop("captcha_challenged", "open_posting");
    if (s.blocked) throw new Stop("agent_blocked", "open_posting");
    if (s.password && s.fields < 6) s = await signIn(page, a, s, input);
    if (s.otp && s.fields < 4) {
      input.stage("navigating", "planning");
      const code = await input.otp("pre"); if (!code) throw new Stop("verify_timeout", "verification");
      s = await enterCode(page, a, s.otp, code);
    }
    if (s.captcha) throw new Stop("captcha_challenged", "open_posting");
    if (s.fields < 1) throw new Stop(s.url ? "structure_missing" : "form_not_read", "open_posting");

    let start = 0;
    for (let pageNo = 0; pageNo < 10; pageNo++) {
      input.stage("understanding_form", "planning");
      const fields: ScannedField[] = await page.evaluate(scanForm, { root: a.root, entry: a.entry, label: a.label, start, page: pageNo });
      start += fields.length + 100;
      if (!fields.length && pageNo === 0) throw new Stop("structure_missing", "fill_form");
      const rows = await input.resolve(fields, pageNo);
      all.push(...rows);
      if (rows.some((r) => r.needs_human && r.value == null)) return { kind: "gaps", rows: all };
      input.stage("filling_form", "running");
      await fillPage(page, fields, rows, input);
      s = await signals(page, a);
      if (s.next && (!s.submit || a.next)) {
        input.stage("next_page", "running");
        await clickAndSettle(page, s.next);
        const after = await signals(page, a);
        if (after.captcha) throw new Stop("captcha_challenged", "fill_form");
        if (after.errors.length && after.url === s.url && after.fields >= s.fields) throw new Stop("validation_refused", "fill_form", after.errors.join("; "));
        continue;
      }
      break;
    }
    s = await signals(page, a);
    if (!s.submit) throw new Stop("structure_missing", "submit", "We could not find the form's submit button.");
    if (s.captcha) throw new Stop("captcha_challenged", "submit");
    if (input.mode !== "submit") {
      await page.locator(s.submit).first().scrollIntoViewIfNeeded().catch(() => {});
      return { kind: input.mode === "review" ? "ready" : "test_completed", rows: all, screenshot: await session.snap() };
    }
    // The real submit.
    if (input.signal?.aborted) throw new Stop("internal", "submit", "cancelled");
    input.stage("submitting", "running");
    input.onSubmitPressed(true);
    const startUrl = page.url();
    await page.locator(s.submit).first().click({ timeout: 10_000 });
    const end = Date.now() + Number(process.env.APPLY_CONFIRM_TIMEOUT_MS ?? 30_000);
    let lastErrors: string[] = [];
    while (Date.now() < end) {
      if (input.signal?.aborted) throw new Stop("internal", "submit");
      await wait(500);
      const x = await signals(page, a).catch(() => null);
      if (!x) continue;
      if (x.confirmation) return { kind: "submitted", rows: all, boardMessage: x.confirmation, confirmationUrl: x.url, screenshot: await session.snap() };
      if (x.otp) {
        const code = await input.otp("post"); if (!code) throw new Stop("verify_timeout", "verification");
        const y = await enterCode(page, a, x.otp, code);
        if (y.confirmation) return { kind: "submitted", rows: all, boardMessage: y.confirmation, confirmationUrl: y.url, screenshot: await session.snap() };
        continue;
      }
      if (x.captcha) { input.onSubmitPressed(false); throw new Stop("captcha_challenged", "submit"); }
      if (x.errors.length && x.url === startUrl && x.submit) { lastErrors = x.errors; if (Date.now() > end - Number(process.env.APPLY_CONFIRM_TIMEOUT_MS ?? 30_000) + 3_000) { input.onSubmitPressed(false); throw new Stop("validation_refused", "submit", lastErrors.join("; ")); } }
    }
    throw new Stop("submit_unconfirmed", "submit");
  } catch (e) {
    const shot = await session.snap().catch(() => null);
    if (e instanceof Stop) return { kind: "error", code: e.code, message: e.message === e.code ? "" : e.message, phase: e.phase, rows: all, screenshot: shot };
    return { kind: "error", code: "internal", message: (e as Error)?.message?.split("\n")[0] ?? String(e), phase: "fill_form", rows: all, screenshot: shot };
  }
}
