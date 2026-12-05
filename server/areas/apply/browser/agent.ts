/**
 * The browser-use engine (https://github.com/browser-use/browser-use): a browser agent finds its way through any
 * employer's site and fills the form. This file is everything it is not allowed to decide for itself: what the
 * answers are, which documents exist, whether the form is complete, and whether it is sent. The Python side is
 * browser-agent/agent.py; see there for the protocol.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { MODELS, aiConfigured, recordUsage } from "../../../lib/ai/openrouter.ts";
import { answerKey } from "../store.ts";
import type { Resolved } from "../answers.ts";
import { pickAdapter, generic, type Adapter } from "./adapters.ts";
import { readBack, scanForm, type ScannedField, type Signals } from "./dom.ts";
import { isFinalRequest } from "./guard.ts";
import { Stop, allowedUrl, attachDocument, norm, settle, signals, wait, type RunInput, type RunResult } from "./worker.ts";
import type { Session } from "./session.ts";

const DIR = path.resolve(import.meta.dirname, "../../../../browser-agent");
export const agentPython = () => process.env.BROWSER_USE_PYTHON || path.join(DIR, ".venv/bin/python");
export const agentModel = () => process.env.MODEL_APPLY_AGENT ?? MODELS.chat;
/** Why browser-use can't run here, or null when it can. */
export function agentUnavailable(): string | null {
  if (!existsSync(agentPython())) return "browser-use isn't installed on this server. Run: pnpm browser-use:setup";
  if (!aiConfigured()) return "browser-use needs an AI key (OPENROUTER_API_KEY).";
  return null;
}
/** "browser_use" (default) or "builtin" (the rule-based filler; the default in tests, which never call a model). */
export const engine = (): "browser_use" | "builtin" => (process.env.APPLY_ENGINE === "builtin" || (process.env.NODE_ENV === "test" && process.env.APPLY_ENGINE !== "browser_use") ? "builtin" : "browser_use");

export type AgentInput = RunInput & { job: { title: string; company: string }; userId: string; ref?: string };
type AgentField = { label: string; type: string; required: boolean; options: string[] };
const STOP_CODES = new Set(["captcha_challenged", "agent_blocked", "job_gone", "already_applied", "account_locked", "signup_refused", "road_blocked", "structure_missing", "form_unfillable"]);
const TYPES = new Set(["text", "textarea", "email", "tel", "url", "number", "date", "select", "combobox", "radio", "yes_no", "checkbox", "multiselect", "file", "password"]);

// ---------- Reading the page ----------
const CAPTCHA_FRAME = /recaptcha|hcaptcha|challenges\.cloudflare|arkoselabs|funcaptcha|google\.com\/maps|youtube|doubleclick|about:blank/i;
type Read = ScannedField & { current: unknown };
/** Every control of every frame, with what it holds now. Tags from an earlier read are cleared first. */
async function readForm(page: any, adapter: Adapter, pageNo: number): Promise<Read[]> {
  const out: Read[] = []; let start = 0;
  for (const frame of page.frames()) {
    const main = frame === page.mainFrame();
    if (!main && CAPTCHA_FRAME.test(frame.url())) continue;
    const a = main ? adapter : pickAdapter({ url: frame.url() });
    try {
      await frame.evaluate(() => document.querySelectorAll("[data-hs-field],[data-hs-opt],[data-hs-group]").forEach((e) => { for (const k of ["data-hs-field", "data-hs-opt", "data-hs-group"]) e.removeAttribute(k); }));
      const f: ScannedField[] = await frame.evaluate(scanForm, { root: a.root, entry: a.entry, label: a.label, start, page: pageNo });
      const back: Record<string, unknown> = await frame.evaluate(readBack);
      for (const x of f) { const k = x.selector.match(/"(\d+)"/)?.[1]; out.push({ ...x, current: k != null && k in back ? back[k] : undefined }); }
      start += f.length * 2 + 500;
    } catch { /* frame navigated or is not readable */ }
  }
  return out;
}
/** The choices of custom dropdowns, which exist only while one is open: open it, read them, close it. */
async function readChoices(page: any, fields: ScannedField[]): Promise<void> {
  for (const f of fields) {
    if (f.type !== "combobox" || f.options.length || !f.selector) continue;
    for (const frame of page.frames()) {
      const el = frame.locator(f.selector).first();
      if (!(await el.count().catch(() => 0))) continue;
      try {
        await el.scrollIntoViewIfNeeded({ timeout: 1_500 }); await el.focus({ timeout: 1_500 }); await el.press("ArrowDown", { timeout: 1_500 }); await wait(250);
        const opts: string[] = await el.evaluate((e: Element) => {
          const list = document.getElementById(e.getAttribute("aria-controls") || e.getAttribute("aria-owns") || "");
          return Array.from(list?.querySelectorAll("[role=option]") ?? []).map((o) => (o.textContent ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
        });
        if (opts.length >= 2 && opts.length <= 60) f.options = opts.map((o) => ({ label: o, value: o }));
        await el.press("Escape", { timeout: 1_500 });
      } catch { /* a typeahead or a widget that doesn't open this way */ }
      break;
    }
  }
}
/** Signals of the frame that holds the form: an embedded board's frame when the page itself has none. */
async function readSignals(page: any, adapter: Adapter): Promise<Signals> {
  const main = await signals(page, adapter);
  for (const frame of page.frames()) {
    if (frame === page.mainFrame() || CAPTCHA_FRAME.test(frame.url())) continue;
    try {
      const s = await signals(frame, pickAdapter({ url: frame.url() }));
      main.confirmation ??= s.confirmation; main.otp ??= s.otp; main.captcha ||= s.captcha; main.submit ??= s.submit;
      if (s.errors.length) main.errors = [...main.errors, ...s.errors].slice(0, 10);
      if (s.fields > main.fields) main.fields = s.fields;
    } catch { /* */ }
  }
  return main;
}
async function gate(page: any, open: boolean) { for (const f of page.frames()) await f.evaluate((o: boolean) => { (window as any).__hsGate = o; }, open).catch(() => {}); }

// ---------- Answers for the agent ----------
const isBlank = (v: unknown) => v == null || v === "" || (Array.isArray(v) && !v.length);
function instruction(r: Resolved) {
  const base = { label: r.label, type: r.type };
  if (isBlank(r.value) && !r.fill?.file) return { ...base, do: "skip" };
  if (r.type === "file") return { ...base, do: "upload", document: r.fill?.file === "resume" || r.fill?.file === "cover_letter" ? r.fill.file : r.document_id ?? r.fill?.file };
  if (r.type === "checkbox") return { ...base, do: r.value ? "tick" : "untick" };
  if (r.type === "multiselect") return { ...base, do: "choose_all", values: Array.isArray(r.value) ? r.value : [r.value] };
  if (["select", "radio", "yes_no"].includes(r.type)) return { ...base, do: "choose", value: r.value };
  if (r.type === "combobox") return { ...base, do: "type_and_pick", value: r.value };
  return { ...base, do: "type", value: String(r.value) };
}
/** Match a label the agent read to one our own scan found. */
function findScanned(f: AgentField, scan: Read[], used: Set<Read>): Read | null {
  const k = answerKey(f.label); if (!k) return null;
  const free = scan.filter((s) => !used.has(s));
  const sameKind = (s: Read) => (f.type === "file") === (s.type === "file");
  return free.find((s) => answerKey(s.label) === k && sameKind(s))
    ?? free.find((s) => { const x = answerKey(s.label); return sameKind(s) && x.length >= 6 && k.length >= 6 && (x.includes(k) || k.includes(x)); }) ?? null;
}
export function mergeFields(asked: AgentField[], scan: Read[], known: Set<string>): ScannedField[] {
  const used = new Set<Read>(); const out: ScannedField[] = [];
  for (const f of asked) {
    const label = f.label.replace(/[*✱]/g, " ").replace(/\((required|optional)\)/gi, " ").replace(/\s+/g, " ").trim();
    if (!label || f.type === "password") continue;
    const s = findScanned(f, scan, used);
    const opts = f.options.map((o) => o.trim()).filter((o) => o && !/^(select|choose|please select)\b.*$/i.test(o)).map((o) => ({ label: o, value: o }));
    if (s) { used.add(s); out.push({ ...s, label: s.label || label, options: s.options.length ? s.options : opts }); continue; }
    const type = TYPES.has(f.type) ? f.type : "text";
    out.push({ field_id: `bu_${answerKey(label).replace(/[^a-z0-9]+/g, "_").slice(0, 80)}`, label, type, required: f.required, options: opts, selector: "", name: null, autocomplete: null, input_type: null, accept: null, maxlength: null, page: 0, section: null });
  }
  // Whatever the agent did not list, so a required question can never be overlooked.
  for (const s of scan) if (!used.has(s) && s.label && s.type !== "password" && !known.has(s.field_id)) out.push(s);
  return out;
}

/** What is still wrong with the form compared with the answers we hold. */
export function formProblems(read: Read[], rows: Resolved[]): { text: string; hard: boolean; row?: Resolved }[] {
  const out: { text: string; hard: boolean; row?: Resolved }[] = [];
  const byId = new Map(rows.map((r) => [r.field_id, r])); const byKey = new Map(rows.map((r) => [answerKey(r.label ?? ""), r]));
  for (const f of read) {
    if (f.type === "password") continue;
    const r = byId.get(f.field_id) ?? byKey.get(answerKey(f.label));
    const cur = f.current;
    const empty = cur === false || isBlank(cur);
    if (!r) { if (f.required && empty && f.type !== "combobox" && f.label) out.push({ text: `“${f.label}” is required and has no answer yet: pass it to get_answers.`, hard: true }); continue; }
    if (isBlank(r.value)) {
      if ((f.type === "radio" || f.type === "checkbox" || f.type === "multiselect" || f.type === "file") && !empty) out.push({ text: `“${f.label}” was filled, but there is no answer for it: clear it.`, hard: false, row: r });
      continue;
    }
    if (f.type === "file") { if (empty && f.required) out.push({ text: `“${f.label}”: the document is not attached.`, hard: true, row: r }); continue; }
    if (f.type === "checkbox") { if (!!cur !== !!r.value) out.push({ text: `“${f.label}” should be ${r.value ? "ticked" : "unticked"}.`, hard: f.required && !!r.value, row: r }); continue; }
    if (f.type === "combobox") {
      const parts = (Array.isArray(r.value) ? r.value : [r.value]).map(norm);
      if (empty) { if (cur !== undefined) out.push({ text: `“${f.label}” is still empty; it should be “${String(r.value).slice(0, 120)}”.`, hard: false, row: r }); }
      else if (f.options.length && !parts.every((x) => norm(cur).includes(x))) out.push({ text: `“${f.label}” shows “${String(cur).slice(0, 80)}” but should be “${String(r.value).slice(0, 120)}”.`, hard: false, row: r });
      continue;
    }
    if (cur === undefined || f.type === "date" || f.type === "tel" || f.type === "yes_no") {
      if (empty && f.required && f.type !== "yes_no") out.push({ text: `“${f.label}” is required and still empty; it should be “${String(r.value).slice(0, 120)}”.`, hard: true, row: r });
      continue;
    }
    if (empty) { out.push({ text: `“${f.label}” is still empty; it should be “${String(r.value).slice(0, 120)}”.`, hard: f.required, row: r }); continue; }
    if (norm(cur) !== norm(r.value)) out.push({ text: `“${f.label}” shows “${String(cur).slice(0, 80)}” but should be “${String(r.value).slice(0, 120)}”.`, hard: false, row: r });
  }
  return out;
}

// ---------- One run ----------
export async function runAgent(session: Session, input: AgentInput): Promise<RunResult> {
  let a = pickAdapter({ vendor: input.vendor, url: input.url });
  const rows = new Map<string, Resolved>();
  const all = () => [...rows.values()];
  let gateOpen = false;
  let child: ChildProcess | null = null;
  let outcome: RunResult | null = null;
  let stopErr: Stop | null = null;
  let paused = 0; // time spent waiting for the user's code doesn't count against the run's limit
  let refused: string | null = null;
  try {
    if (!allowedUrl(input.url)) throw new Stop("road_blocked", "open_posting", "That address is not a public job site.");
    input.stage("navigating", "planning");
    // Second layer of the submit guard, and no visits to private addresses.
    await session.context.route((u: URL) => /greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com|recruitee\.com|breezy\.hr|workday(jobs)?\.com/.test(u.hostname) || !allowedUrl(u.href), async (route: any) => {
      const q = route.request();
      if (/^https?:/.test(q.url()) && !allowedUrl(q.url())) return route.abort("blockedbyclient").catch(() => {});
      if (!gateOpen && isFinalRequest(q.method(), q.url(), q.postData() ?? "")) { refused = "Submit"; return route.abort("blockedbyclient").catch(() => {}); }
      return route.continue().catch(() => {});
    });
    const resp = await session.page.goto(a.formUrl(input.url), { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
    if (!resp) throw new Stop("road_blocked", "open_posting");
    if (resp.status() === 404 || resp.status() === 410) throw new Stop("job_gone", "open_posting");
    if (resp.status() >= 500) throw new Stop("road_blocked", "open_posting", `The job site answered ${resp.status()}.`);
    await settle(session.page);
    if (a === generic) a = pickAdapter({ url: session.page.url(), html: await session.page.content().catch(() => "") });
    const first = await readSignals(session.page, a);
    if (first.captcha && first.fields < 2) throw new Stop("captcha_challenged", "open_posting");
    if (first.blocked) throw new Stop("agent_blocked", "open_posting");

    let pageNo = -1; let pageSig = ""; let checks = 0; let presses = 0; let codeUsed = false; let lastCode: string | null = null; let pressUrl = ""; let phase = "fill_form"; let openProblems: ReturnType<typeof formProblems> = [];
    const docs = new Map<string, string>(); // document name → the reference input.file() understands
    /** Attach over our own connection, in whichever frame holds the input. */
    const attach = async (f: Read, ref: string): Promise<{ name: string } | { error: string }> => {
      for (const frame of session.page.frames()) {
        const el = frame.locator(f.selector).first();
        if (!(await el.count().catch(() => 0))) continue;
        const r = await attachDocument(frame, f.selector, input, ref, f.accept, f.label);
        if (!r) return { error: "That document is not available." };
        return r.ok ? { name: r.name } : { error: r.refused ? `The site refused the document: ${r.reason}` : `The document did not attach: ${r.reason}` };
      }
      return { error: "That upload field is no longer on the page." };
    };
    const finishWith = (r: RunResult, message: string) => { outcome = r; return { stop: true, message }; };
    const fail = (code: string, ph: string, message = "") => { stopErr = new Stop(code, ph, message || undefined); return { stop: true, message: message || code }; };

    const handlers: Record<string, (p: any) => Promise<unknown>> = {
      async answers(p: { fields: AgentField[] }) {
        input.stage("understanding_form", "planning");
        const scan = await readForm(session.page, a, Math.max(0, pageNo));
        const sig = scan.map((s) => s.field_id).slice(0, 6).join("|");
        if (pageNo < 0 || (sig && sig !== pageSig)) { pageNo++; pageSig = sig; }
        const fields = mergeFields(p.fields ?? [], scan, new Set(rows.keys())).map((f) => ({ ...f, page: pageNo }));
        await readChoices(session.page, fields);
        const got = await input.resolve(fields, pageNo);
        for (const r of got) {
          rows.set(r.field_id, r);
          if (r.fill?.file) { if (!(await input.file(r.fill.file))) return fail("resume_missing", "upload"); docs.set(String((instruction(r) as { document?: string }).document), r.fill.file); }
        }
        if (got.some((r) => r.needs_human && r.value == null)) return finishWith({ kind: "gaps", rows: all() }, "Stopped: the candidate has to answer some questions first.");
        input.stage("filling_form", "running");
        return { answers: got.map(instruction) };
      },
      /** Custom dropdowns and typeaheads, in one go. Anything ambiguous goes back to the agent. */
      async choose(p: { label: string; value: string }) {
        const fields = (await readForm(session.page, a, Math.max(0, pageNo))).filter((f) => f.type === "combobox");
        const f = findScanned({ label: p.label, type: "combobox", required: false, options: [] }, fields, new Set());
        if (!f) return { error: "No dropdown with that label was found. Open it by clicking it, then click the option." };
        for (const frame of session.page.frames()) {
          const el = frame.locator(f.selector).first();
          if (!(await el.count().catch(() => 0))) continue;
          const choices = async (): Promise<string[]> => el.evaluate((e: Element) => Array.from(document.getElementById(e.getAttribute("aria-controls") || e.getAttribute("aria-owns") || "")?.querySelectorAll("[role=option]") ?? []).map((o, i) => { o.setAttribute("data-hs-choice", String(i)); return (o.textContent ?? "").replace(/\s+/g, " ").trim(); }));
          const match = (l: string[]) => { const v = norm(p.value); const exact = l.findIndex((x) => norm(x) === v); if (exact >= 0) return exact; const near = l.map((x, i) => [norm(x), i] as const).filter(([x]) => x.startsWith(v) || (v.length > 3 && v.startsWith(x) && x.length > 3)); return near.length === 1 ? near[0]![1] : -1; };
          try {
            await el.scrollIntoViewIfNeeded({ timeout: 2_000 }); await el.focus({ timeout: 2_000 }); await el.press("ArrowDown", { timeout: 2_000 }); await wait(250);
            let list = await choices(); let i = match(list);
            if (i < 0) {
              await el.fill(p.value.split(",")[0]!.trim(), { timeout: 3_000 });
              for (let t = 0; t < 12 && i < 0; t++) { await wait(400); list = await choices(); i = match(list); }
            }
            if (i < 0) return { error: list.length ? `Several or no options match. Showing: ${list.slice(0, 12).join(" | ")}. Click the one that means the same as the answer, or leave it empty if none does.` : "No options appeared. Click the field and pick the option yourself." };
            await frame.locator(`[data-hs-choice="${i}"]`).last().click({ timeout: 3_000 }); await wait(250);
            return { chosen: list[i] };
          } catch (e) { return { error: `That dropdown did not open (${(e as Error).message.split("\n")[0]!.slice(0, 80)}). Click it and pick the option yourself.` }; }
        }
        return { error: "That dropdown is no longer on the page." };
      },
      async upload(p: { document: string; label: string; element: string; name: string }) {
        const ref = docs.get(p.document);
        if (!ref) return { error: `No document called “${p.document}”. ${docs.size ? `Available: ${[...docs.keys()].join(", ")}.` : "Call get_answers first."}` };
        const files = (await readForm(session.page, a, Math.max(0, pageNo))).filter((f) => f.type === "file");
        const planned = (f: Read) => all().some((r) => r.type === "file" && r.value != null && (r.field_id === f.field_id || answerKey(r.label ?? "") === answerKey(f.label)) && r.fill?.file === ref);
        const hit = files.find((f) => p.element && f.field_id === p.element) ?? files.find((f) => p.name && f.name === p.name) ?? findScanned({ label: p.label, type: "file", required: false, options: [] }, files, new Set());
        // Only into a field this document was meant for; an unplanned field gets nothing.
        const target = hit && planned(hit) ? hit : files.find(planned) ?? (files.length === 1 ? files[0]! : null);
        if (!target) return { click: true };
        const got = await attach(target, ref);
        return "name" in got ? { file: got.name, label: target.label } : { error: got.error };
      },
      async upload_chosen(p: { document: string }) {
        const ref = docs.get(p.document); const file = ref ? await input.file(ref) : null;
        for (let i = 0; i < 12 && !session.chooser; i++) await wait(250);
        const chooser = session.chooser; session.chooser = null;
        if (!file || !chooser) return { error: "No file field opened there. Try the upload button itself." };
        await chooser.setFiles(file);
        // No input of ours to read back here: the page itself has to show the file, or say why not.
        const stem = file.name.replace(/\.[a-z0-9]+$/i, "").toLowerCase(); let seen = false;
        for (let i = 0; i < 30 && !seen; i++) { await wait(500); seen = await session.page.evaluate((x: string) => (document.body?.innerText ?? "").toLowerCase().includes(x), stem).catch(() => false); }
        return seen ? { file: file.name, label: "the upload" } : { file: file.name, label: "the upload", warning: "The page does not show the file name yet. Look at the upload area: if it shows an error or is still empty, attach it again." };
      },
      async password() {
        if (!input.boardPassword) return fail("needs_password", "sign_in");
        if (!input.email) return fail("profile_incomplete", "sign_in");
        const u = new URL(session.page.url());
        if (u.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(u.hostname)) return fail("road_blocked", "sign_in", "The sign-in page is not secure.");
        return { password: input.boardPassword, email: input.email };
      },
      async code() {
        if (lastCode) return { code: lastCode };
        const t = Date.now(); const code = await input.otp("pre"); paused += Date.now() - t; lastCode = code;
        return code ? { code } : fail("verify_timeout", "verification");
      },
      async blocked() {
        let hit: string | null = refused; refused = null;
        await wait(150);
        for (const f of session.page.frames()) { const t = await f.evaluate(() => { const e = document.documentElement; const v = e.getAttribute("data-hs-blocked"); e.removeAttribute("data-hs-blocked"); return v; }).catch(() => null); hit ??= t; }
        return hit;
      },
      async open(p: { url: string }) {
        const cur = session.page.url(); let target = "";
        try { target = new URL(p.url, cur).href; } catch { return { error: "That is not a web address." }; }
        if (!allowedUrl(target)) return { error: "That address is not a public site." };
        const strip = (u: string) => u.replace(/#.*$/, "").replace(/\/$/, "");
        const seen: string[] = [cur, ...session.page.frames().map((f: any) => f.url()), ...await session.page.evaluate(() => Array.from(document.querySelectorAll("a[href], iframe[src]")).map((e: any) => e.href || e.src)).catch(() => [])];
        if (!seen.some((u) => strip(u) === strip(target))) return { error: "That address is not on this page. Only links and frames on the page can be opened." };
        await session.page.goto(target, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
        await settle(session.page);
        if (a === generic) a = pickAdapter({ url: session.page.url(), html: await session.page.content().catch(() => "") });
        return { url: session.page.url() };
      },
      async finish() {
        phase = "submit";
        const s = await readSignals(session.page, a);
        if (s.captcha) return fail("captcha_challenged", "submit");
        // A verification-code step after the form was pressed has nothing left to compare.
        openProblems = presses && s.otp ? [] : formProblems(await readForm(session.page, a, Math.max(0, pageNo)), all());
        if (openProblems.length && ++checks <= 2) return { problems: openProblems.map((x) => x.text).slice(0, 15) };
        for (const x of openProblems) if (x.row) { x.row.unconfirmed = true; x.row.why = x.row.why ?? "The form shows something different from what we entered."; }
        if (!rows.size) return fail("structure_missing", "fill_form", "The form was finished without any answers being read.");
        if (input.mode !== "submit") return finishWith({ kind: input.mode === "review" ? "ready" : "test_completed", rows: all(), screenshot: await session.snap() }, "Form completed. Nothing was sent.");
        if (openProblems.some((x) => x.hard)) return fail("validation_refused", "submit", openProblems.filter((x) => x.hard).map((x) => x.text).join(" "));
        if (input.signal?.aborted) return fail("internal", "submit", "cancelled");
        if (presses >= 3) return fail("submit_unconfirmed", "submit");
        presses++; pressUrl = session.page.url();
        input.stage("submitting", "running"); input.onSubmitPressed(true);
        gateOpen = true; await gate(session.page, true);
        return { go: true };
      },
      async not_pressed() { gateOpen = false; await gate(session.page, false); input.onSubmitPressed(false); presses--; return {}; },
      async confirm() {
        const limit = Number(process.env.APPLY_CONFIRM_TIMEOUT_MS ?? 30_000); const began = Date.now();
        try {
          while (Date.now() - began < limit) {
            if (input.signal?.aborted) return fail("internal", "submit");
            await wait(500);
            const x = await readSignals(session.page, a).catch(() => null); if (!x) continue;
            if (x.confirmation) return finishWith({ kind: "submitted", rows: all(), boardMessage: x.confirmation, confirmationUrl: session.page.url(), screenshot: await session.snap() }, "The employer confirmed it.");
            if (x.otp && codeUsed) {
              // The code was typed and confirmed: give the site time to take it before deciding it was refused.
              if (Date.now() - began < 8_000) continue;
              return fail("verify_timeout", "verification", "The site did not accept the verification code.");
            }
            if (x.otp) { codeUsed = true; const t = Date.now(); const code = await input.otp("post"); paused += Date.now() - t; lastCode = code; return code ? { code } : fail("verify_timeout", "verification"); }
            if (x.captcha) { input.onSubmitPressed(false); return fail("captcha_challenged", "submit"); }
            // The board says what is wrong and is still showing the form: nothing was sent, so it is safe to correct it.
            if (x.errors.length && x.submit && session.page.url() === pressUrl && Date.now() - began > 3_000) {
              input.onSubmitPressed(false);
              if (presses >= 2) return fail("validation_refused", "submit", x.errors.join("; "));
              checks = 0; return { errors: x.errors };
            }
          }
          return fail("submit_unconfirmed", "submit");
        } finally { gateOpen = false; await gate(session.page, false); }
      },
      async stop(p: { code: string; reason: string }) {
        // Pressed and then "stopped" means we can't say it wasn't sent.
        if (presses && !outcome) return fail("submit_unconfirmed", "submit", p.reason);
        return fail(STOP_CODES.has(p.code) ? p.code : "structure_missing", phase === "submit" ? "submit" : rows.size ? "fill_form" : "open_posting", String(p.reason ?? "").slice(0, 300));
      },
    };

    const res = await new Promise<{ done: boolean; text: string; errors: string[]; steps: number; usage: any }>((resolve, reject) => {
      // The worker gets a clean environment: no keys, none of the server's settings. Its key arrives over stdin.
      const env: Record<string, string> = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: session.dir!, TMPDIR: session.dir!, LANG: "en_US.UTF-8", PYTHONUNBUFFERED: "1", PYTHONDONTWRITEBYTECODE: "1", BROWSER_USE_CONFIG_DIR: path.join(session.dir!, "bu"), ...(process.env.APPLY_AGENT_DEBUG ? { BROWSER_USE_LOGGING_LEVEL: "info" } : {}) };
      const proc = spawn(agentPython(), ["-I", path.join(DIR, "agent.py")], { env, cwd: session.dir, stdio: ["pipe", "pipe", "pipe"] });
      child = proc;
      let errTail = ""; let usage: any = null; let settled = false;
      const end = (fn: () => void) => { if (settled) return; settled = true; clearInterval(timer); if (usage) recordUsage({ model: agentModel(), userId: input.userId, usageKind: "apply_browser", ref: input.ref }, usage); fn(); };
      const began = Date.now(); const limit = Number(process.env.APPLY_AGENT_TIMEOUT_MS ?? 12 * 60_000);
      let waiting = 0;
      const timer = setInterval(() => {
        if (input.signal?.aborted) end(() => reject(new Stop("internal", "fill_form", "cancelled")));
        else if (!waiting && Date.now() - began - paused > limit) end(() => reject(new Stop(presses ? "submit_unconfirmed" : "structure_missing", phase, "The form took too long to fill in.")));
      }, 500);
      proc.stdin.on("error", () => {});
      proc.stderr.on("data", (d) => { errTail = (errTail + d).slice(-4000); if (process.env.APPLY_AGENT_DEBUG) process.stderr.write(d); });
      proc.on("error", (e) => end(() => reject(new Stop("worker_lost", "setup", e.message))));
      proc.on("exit", (c) => setTimeout(() => end(() => { console.error("[apply browser-use]", errTail.slice(-1500)); reject(new Stop(presses ? "submit_unconfirmed" : "worker_lost", "setup", `browser-use stopped unexpectedly (${c}).`)); }), 300));
      createInterface({ input: proc.stdout }).on("line", async (line) => {
        let m: any; try { m = JSON.parse(line); } catch { return; }
        if (m.event === "step") { usage = m.usage; if (m.goal) input.note?.(lastCode ? m.goal.replaceAll(lastCode, "••••") : m.goal); if (process.env.APPLY_AGENT_DEBUG) console.error("[step]", m.n, m.actions.join(","), "|", m.goal); return; }
        if (m.result) { usage = m.result.usage; end(() => resolve(m.result)); return; }
        if (m.req) {
          const h = handlers[m.method]; let reply: any;
          waiting++;
          try { if (!h) throw new Error("unknown"); reply = { reply: m.req, data: await h(m.params ?? {}) }; }
          catch (e) { if (e instanceof Stop || (e as Error).message === "cancelled") { end(() => reject(e)); return; } reply = { reply: m.req, error: (e as Error).message.split("\n")[0] }; }
          finally { waiting--; }
          if (!proc.killed) proc.stdin.write(JSON.stringify(reply) + "\n");
        }
      });
      proc.stdin.write(JSON.stringify({ start: {
        cdp_url: session.cdpUrl, url: session.page.url(), job_title: input.job.title, company: input.job.company, email: input.email,
        model: agentModel(), api_key: process.env.OPENROUTER_API_KEY, base_url: process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1",
        max_cost: Number(process.env.APPLY_AGENT_MAX_COST ?? 0.75), max_steps: Number(process.env.APPLY_AGENT_MAX_STEPS ?? 60), vision: process.env.APPLY_AGENT_VISION !== "0",
      } }) + "\n");
    });
    if (outcome) return outcome;
    if (stopErr) throw stopErr;
    const why = res.errors.at(-1) ?? res.text;
    if (presses) throw new Stop("submit_unconfirmed", "submit", "");
    if (res.errors.includes("over_budget")) throw new Stop("structure_missing", "fill_form", "This form needed more steps than one application is allowed.");
    if (/\b(400|401|402|403|429)\b.*error|credit|api key|rate limit/i.test(res.errors.join(" "))) throw new Stop("worker_lost", "setup", `The AI service refused the request: ${why.slice(0, 160)}`);
    throw new Stop("structure_missing", rows.size ? "fill_form" : "open_posting", String(why || "The browser agent ended without finishing the form.").slice(0, 300));
  } catch (e) {
    // A decision made before the failure (gaps, ready, sent) stands.
    if (outcome) return outcome;
    const shot = await session.snap().catch(() => null);
    const s = stopErr ?? (e instanceof Stop ? e : null);
    if (s) return { kind: "error", code: (s as Stop).code, message: (s as Stop).message === (s as Stop).code ? "" : (s as Stop).message, phase: (s as Stop).phase, rows: all(), screenshot: shot };
    return { kind: "error", code: "internal", message: (e as Error)?.message?.split("\n")[0] ?? String(e), phase: "fill_form", rows: all(), screenshot: shot };
  } finally { (child as ChildProcess | null)?.kill("SIGKILL"); }
}
