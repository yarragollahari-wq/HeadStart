/**
 * Functions that run *inside* the employer's page (page.evaluate). They must be self-contained: no imports and no
 * references to anything outside their own body, because Playwright serialises them with Function.toString().
 */

export type ScanOpts = { root?: string | null; entry?: string | null; label?: string | null; start: number; page: number };
export type ScannedField = {
  field_id: string; label: string; type: string; required: boolean; options: { label: string; value: string }[];
  selector: string; name: string | null; autocomplete: string | null; input_type: string | null; accept: string | null; maxlength: number | null; page: number; section: string | null;
};

/** Read every control of the application form: label, type, required, options. Tags each with data-hs-field. */
export function scanForm(o: ScanOpts): ScannedField[] {
  const doc = document;
  const root: Element = (o.root && doc.querySelector(o.root)) || doc.body;
  const squash = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const isShown = (el: Element) => {
    const h = el as HTMLElement; const r = h.getBoundingClientRect(); const cs = getComputedStyle(h);
    if (cs.display === "none" || cs.visibility === "hidden") return false;
    if (r.width === 0 && r.height === 0) return false;
    if (r.right < -500 || r.bottom < -500) return false;
    return !h.closest("[aria-hidden='true'], [hidden]");
  };
  const ownText = (el: Element | null, exclude?: Element | null): string => {
    if (!el) return "";
    const c = el.cloneNode(true) as Element;
    c.querySelectorAll("input, select, textarea, button, option, ul[role=listbox], [role=listbox], .sr-only, script, style").forEach((x) => x.remove());
    if (exclude) { /* control text removed above */ }
    return squash(c.textContent);
  };
  const byIds = (ids: string | null) => squash((ids ?? "").split(/\s+/).map((id) => (id ? doc.getElementById(id)?.textContent ?? "" : "")).join(" "));
  const entryOf = (el: Element) => (o.entry ? el.closest(o.entry) : null);
  const groupLabel = (el: Element, all: Element[] = [el]): string => {
    // The question's container is the nearest entry that holds every option of the group.
    let entry = entryOf(el);
    while (entry && !all.every((x) => entry!.contains(x))) entry = o.entry ? entry.parentElement?.closest(o.entry) ?? null : null;
    if (entry && o.label) { const l = entry.querySelector(o.label); if (l) return ownText(l); }
    const fs = el.closest("fieldset"); const lg = fs?.querySelector("legend"); if (lg) return ownText(lg);
    const rg = el.closest("[role=radiogroup], [role=group]");
    if (rg) { const t = byIds(rg.getAttribute("aria-labelledby")) || squash(rg.getAttribute("aria-label")); if (t) return t; }
    if (entry) { const l = entry.querySelector("label, legend, .label, [class*=label], [class*=title]"); if (l) return ownText(l); }
    return "";
  };
  const controlLabel = (el: Element): string => {
    const entry = entryOf(el);
    if (entry && o.label) { const l = entry.querySelector(o.label); if (l && entry.querySelectorAll("input:not([type=hidden]), select, textarea").length <= 2) return ownText(l); }
    const id = el.getAttribute("id");
    if (id) { const l = doc.querySelector(`label[for="${CSS.escape(id)}"]`); if (l) { const t = ownText(l); if (t) return t; } }
    const wrap = el.closest("label"); if (wrap) { const t = ownText(wrap); if (t) return t; }
    const lb = byIds(el.getAttribute("aria-labelledby")); if (lb) return lb;
    const al = squash(el.getAttribute("aria-label")); if (al) return al;
    if (entry) { const l = entry.querySelector("label, .label, [class*=label], [class*=question]"); if (l) { const t = ownText(l); if (t) return t; } }
    const fs = el.closest("fieldset"); const lg = fs?.querySelector("legend"); if (lg) return ownText(lg);
    return squash(el.getAttribute("placeholder")) || squash(el.getAttribute("name")) || "";
  };
  const requiredOf = (el: Element, label: string, rawLabel: string) => {
    if ((el as HTMLInputElement).required || el.getAttribute("aria-required") === "true") return true;
    const entry = entryOf(el) ?? el.closest("label, fieldset, .field, .form-group");
    if (/[*✱]/.test(rawLabel)) return true;
    if (entry && (entry.className?.toString().match(/\brequired\b/) || entry.querySelector(".required, .asterisk, ._required, [class*=required]"))) return true;
    return /\(required\)/i.test(label);
  };
  const rawLabelOf = (el: Element, group: boolean) => {
    const entry = entryOf(el);
    const l = (entry && o.label && entry.querySelector(o.label)) || (el.id ? doc.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null) || el.closest("label") || (group ? el.closest("fieldset")?.querySelector("legend") : null);
    return l?.textContent ?? "";
  };
  const cleanLabel = (s: string) => squash(s.replace(/[*✱]/g, " ").replace(/\(required\)/i, " "));
  const out: ScannedField[] = [];
  let n = o.start;
  const tag = (el: Element) => { const k = String(n++); el.setAttribute("data-hs-field", k); return `[data-hs-field="${k}"]`; };
  const seenGroups = new Set<string>();
  const controls = Array.from(root.querySelectorAll("input, select, textarea, [role=combobox]")) as HTMLElement[];
  for (const el of controls) {
    if (el.hasAttribute("data-hs-field") || el.hasAttribute("data-hs-opt")) continue;
    const tagName = el.tagName.toLowerCase();
    const t = (el.getAttribute("type") ?? "").toLowerCase();
    if (tagName === "input" && ["hidden", "submit", "button", "reset", "image", "search"].includes(t)) continue;
    if (el.getAttribute("role") === "combobox" && tagName !== "input") continue;
    if (t !== "file" && !isShown(el) && !(t === "radio" || t === "checkbox")) continue;
    if (el.closest("[data-hs-ignore]")) continue;
    const name = el.getAttribute("name");
    if (t === "radio" || t === "checkbox") {
      const groupKey = name ? `${t}:${name}` : "";
      const siblings = name ? (Array.from(root.querySelectorAll(`input[type=${t}][name="${CSS.escape(name)}"]`)) as HTMLInputElement[]) : [el as HTMLInputElement];
      if (!siblings.some((s) => isShown(s) || isShown(s.closest("label") ?? s) || isShown(s.parentElement ?? s))) continue;
      if (groupKey && seenGroups.has(groupKey)) continue;
      if (groupKey) seenGroups.add(groupKey);
      if (t === "checkbox" && siblings.length === 1) {
        const label = cleanLabel(controlLabel(el) || groupLabel(el));
        const raw = rawLabelOf(el, false) || groupLabel(el);
        out.push({ field_id: name || el.id || `hs_${n}`, label, type: "checkbox", required: requiredOf(el, label, raw), options: [], selector: tag(el), name, autocomplete: null, input_type: t, accept: null, maxlength: null, page: o.page, section: null });
        continue;
      }
      const k = String(n++);
      const options = siblings.map((s, i) => { s.setAttribute("data-hs-opt", `${k}:${i}`); const ol = (s.id && doc.querySelector(`label[for="${CSS.escape(s.id)}"]`)) || s.closest("label"); return { label: squash(ol ? ownText(ol) || ol.textContent : s.value), value: s.value }; });
      const first = siblings[0]!;
      const label = cleanLabel(groupLabel(first, siblings) || controlLabel(first));
      const raw = groupLabel(first, siblings) || rawLabelOf(first, true) || label;
      const req = siblings.some((s) => s.required || s.getAttribute("aria-required") === "true") || requiredOf(first, label, raw);
      const container = first.closest("[role=radiogroup], fieldset, ul, .field, li") ?? first;
      container.setAttribute("data-hs-group", k);
      out.push({ field_id: name || `hs_${k}`, label, type: t === "radio" ? "radio" : "multiselect", required: req, options, selector: `[data-hs-group="${k}"]`, name, autocomplete: null, input_type: t, accept: null, maxlength: null, page: o.page, section: null });
      continue;
    }
    let label = cleanLabel(controlLabel(el));
    let raw = rawLabelOf(el, false) || controlLabel(el);
    // Upload widgets label the input "Attach"; the question is on the group around it.
    const group = t === "file" ? el.closest("[role=group]") : null;
    if (group && /^(attach|upload|browse|choose|select|drop|add)\b.{0,20}$|^$/i.test(label)) {
      const g = byIds(group.getAttribute("aria-labelledby")) || squash(group.getAttribute("aria-label"));
      if (g) { label = cleanLabel(g); raw = g; }
    }
    let type = tagName === "textarea" ? "textarea" : tagName === "select" ? ((el as HTMLSelectElement).multiple ? "multiselect" : "select") : el.getAttribute("role") === "combobox" ? "combobox" : (t || "text");
    if (type === "datetime-local") type = "date";
    let options: { label: string; value: string }[] = [];
    if (tagName === "select") options = Array.from((el as HTMLSelectElement).options).filter((op) => op.value !== "" && !/^(--+|select( an?)?( option| one)?\.*|please select\.*|choose\.*)$/i.test(squash(op.text))).map((op) => ({ label: squash(op.text), value: op.value }));
    if (type === "combobox") {
      const lb = el.getAttribute("aria-controls") || el.getAttribute("aria-owns");
      const list = lb ? doc.getElementById(lb) : null;
      if (list) options = Array.from(list.querySelectorAll("[role=option]")).map((x) => ({ label: squash(x.textContent), value: squash(x.getAttribute("data-value") ?? x.textContent) }));
    }
    out.push({
      field_id: el.id || name || `hs_${n}`, label, type, required: requiredOf(el, label, raw) || group?.getAttribute("aria-required") === "true", options, selector: tag(el), name,
      autocomplete: el.getAttribute("autocomplete"), input_type: t || null, accept: el.getAttribute("accept"), maxlength: (el as HTMLInputElement).maxLength > 0 ? (el as HTMLInputElement).maxLength : null, page: o.page, section: null,
    });
  }
  // Yes / No button pairs (Ashby-style boolean questions).
  const entries = o.entry ? Array.from(root.querySelectorAll(o.entry)) : [];
  for (const entry of entries) {
    if (entry.querySelector("[data-hs-field], [data-hs-opt], [data-hs-group]")) continue;
    const btns = Array.from(entry.querySelectorAll("button")).filter((b) => /^(yes|no)$/i.test(squash(b.textContent)));
    if (btns.length !== 2) continue;
    const k = String(n++);
    btns.forEach((b, i) => b.setAttribute("data-hs-opt", `${k}:${i}`));
    const lab = (o.label && entry.querySelector(o.label)) || entry.querySelector("label");
    const raw = lab?.textContent ?? "";
    entry.setAttribute("data-hs-group", k);
    out.push({ field_id: entry.getAttribute("data-field-id") || (lab?.getAttribute("for") ?? "") || `yesno_${cleanLabel(raw).toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 60)}`, label: cleanLabel(raw), type: "yes_no", required: /[*✱]/.test(raw) || !!entry.querySelector("._required, .required"), options: btns.map((b) => ({ label: squash(b.textContent), value: squash(b.textContent) })), selector: `[data-hs-group="${k}"]`, name: null, autocomplete: null, input_type: null, accept: null, maxlength: null, page: o.page, section: null });
  }
  for (const f of out) {
    const l = f.label.toLowerCase();
    if (/\bgender\b|\brace\b|ethnic|hispanic|veteran|disabilit|lgbt|sexual orientation/.test(l)) f.section = "eeo";
  }
  return out;
}

export type ReadBack = Record<string, string | string[] | boolean | null>;
/** Current values of tagged controls, for verifying what we filled. */
export function readBack(): ReadBack {
  const out: ReadBack = {};
  const squash = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  document.querySelectorAll("[data-hs-field]").forEach((el) => {
    const k = el.getAttribute("data-hs-field")!;
    const i = el as HTMLInputElement;
    if (el.tagName === "SELECT") { const s = el as HTMLSelectElement; out[k] = s.multiple ? Array.from(s.selectedOptions).map((o) => squash(o.text)) : squash(s.selectedOptions[0]?.text ?? ""); }
    else if (i.type === "checkbox") out[k] = i.checked;
    else if (i.type === "file") {
      // Upload widgets send the file at once and empty the input; the name shown beside it is then the evidence.
      let shownName = "";
      for (let box = el.parentElement, up = 0; box && up < 4 && !shownName; box = box.parentElement, up++) {
        if (box.querySelectorAll("input[type=file]").length > 1) break;
        shownName = (box as HTMLElement).innerText?.match(/[^\s\\/:*?"<>|][^\\/:*?"<>|\n]{0,80}?\.(?:pdf|docx?|rtf|odt|txt)\b/i)?.[0]?.trim() ?? "";
      }
      out[k] = i.files?.[0]?.name ?? (shownName || null);
    }
    else if (el.getAttribute("role") === "combobox") {
      // Custom dropdowns show the chosen value next to the input, a few levels up.
      let shownValue = "";
      for (let box = el.parentElement, up = 0; box && up < 5 && !shownValue; box = box.parentElement, up++) {
        if (box.querySelectorAll("input:not([type=hidden]), select, textarea").length > 2) break;
        shownValue = Array.from(box.querySelectorAll("[class*=single-value], [class*=singleValue], [class*=multi-value__label], [class*=multiValueLabel], [class*=selected-value]")).map((x) => squash(x.textContent)).filter(Boolean).join(", ");
      }
      out[k] = squash(i.value) || shownValue;
    }
    else out[k] = i.value ?? null;
  });
  document.querySelectorAll("[data-hs-group]").forEach((g) => {
    const k = g.getAttribute("data-hs-group")!;
    // By tag, not by container: each option may sit in its own list item, outside the first one's.
    const inputs = Array.from(document.querySelectorAll(`input[data-hs-opt^="${k}:"]`)) as HTMLInputElement[];
    const label = (x: HTMLInputElement) => { const l = (x.id && document.querySelector(`label[for="${CSS.escape(x.id)}"]`)) || x.closest("label"); return squash(l?.textContent ?? x.value); };
    if (inputs.length) { const checked = inputs.filter((x) => x.checked).map(label); out[k] = inputs[0]!.type === "radio" ? (checked[0] ?? null) : checked; return; }
    const pressed = Array.from(g.querySelectorAll("button[data-hs-opt]")).find((b) => b.getAttribute("aria-pressed") === "true" || /\b(active|selected|_active|is-selected)\b/.test(b.className));
    out[k] = pressed ? squash(pressed.textContent) : null;
  });
  return out;
}

export type FileState = { held: string | null; shown: string | null; busy: boolean; error: string | null; present: boolean };
/** What one upload field shows right now: the file it holds, the name the page displays, whether it is still working, and any complaint. */
export function fileState(o: { selector: string; name: string }): FileState {
  const el = document.querySelector(o.selector) as HTMLInputElement | null;
  const squash = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const stem = o.name.replace(/\.[a-z0-9]+$/i, "").toLowerCase();
  const BUSY = /\b(uploading|processing|scanning|parsing|analy[sz]ing|please wait)\b/i;
  const BAD = /(too large|too big|exceeds?\b[^.]{0,40}\b(size|limit|mb)|maximum (file )?size|not (a )?supported|unsupported|invalid (file|format|type)|wrong (file )?(type|format)|file type[^.]{0,30}not (allowed|accepted)|only [^.]{0,40}\b(pdf|docx?|files?)\b[^.]{0,20}(allowed|accepted|supported)|upload failed|failed to upload|could ?n[o']t (be )?upload|error uploading|unable to (upload|read|parse)|virus|corrupt)/i;
  if (!el) {
    // The widget replaced its input once it had the file: the page as a whole is the evidence.
    const body = squash(document.body?.innerText).toLowerCase();
    return { held: null, shown: stem && body.includes(stem) ? o.name : null, busy: false, error: null, present: false };
  }
  let box: HTMLElement | null = el.parentElement; let scope: HTMLElement | null = box;
  for (let up = 0; box && up < 4; box = box.parentElement, up++) { if (box.querySelectorAll("input[type=file]").length > 1) break; scope = box; }
  const text = squash(scope?.innerText);
  const alert = scope ? Array.from(scope.querySelectorAll("[role=alert], [aria-live=assertive], [class*=error i], [class*=invalid i]")).map((x) => squash((x as HTMLElement).innerText)).filter(Boolean).join(" ") : "";
  const bad = (alert && BAD.test(alert) ? alert : "") || text.match(new RegExp(`[^.!\\n]{0,80}${BAD.source}[^.!\\n]{0,80}`, "i"))?.[0] || "";
  return {
    held: el.files?.[0]?.name ?? null,
    shown: stem && text.toLowerCase().includes(stem) ? o.name : null,
    busy: !!scope?.querySelector("[role=progressbar], progress, [aria-busy=true], [class*=spinner i], [class*=uploading i], [class*=loading i]") || BUSY.test(text),
    error: bad ? squash(bad).slice(0, 200) : null, present: true,
  };
}

export type Signals = {
  captcha: boolean; blocked: boolean; otp: string | null; confirmation: string | null; errors: string[];
  submit: string | null; next: string | null; password: number; fields: number; applyLinks: { text: string; sel: string }[]; url: string; title: string;
};
/** Everything the worker needs to decide what to do next on the current page. */
export function pageSignals(o: { confirmRe: string; submitSel?: string | null; nextSel?: string | null; root?: string | null }): Signals {
  const doc = document;
  const squash = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const shown = (el: Element) => { const h = el as HTMLElement; const r = h.getBoundingClientRect(); const cs = getComputedStyle(h); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none"; };
  const body = squash(doc.body?.innerText ?? "");
  // Captchas: a visible challenge or checkbox widget. The invisible reCAPTCHA v3 badge alone is not a challenge.
  const frames = Array.from(doc.querySelectorAll("iframe")).filter(shown);
  const captcha = frames.some((f) => /recaptcha\/(api2|enterprise)\/(anchor|bframe)|hcaptcha\.com.*(checkbox|challenge)|challenges\.cloudflare\.com|arkoselabs|funcaptcha/i.test(f.getAttribute("src") ?? "") && !(f.closest(".grecaptcha-badge")))
    || Array.from(doc.querySelectorAll(".g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]")).some((e) => shown(e) && (e as HTMLElement).getBoundingClientRect().height > 30 && !e.closest(".grecaptcha-badge") && e.getAttribute("data-size") !== "invisible");
  const blocked = /verify you are (a )?human|are you a robot|access denied|unusual traffic|request blocked|attention required/i.test(body.slice(0, 2000)) && doc.querySelectorAll("input:not([type=hidden])").length < 3;
  // Email verification code prompt.
  let otp: string | null = null;
  const codeInputs = Array.from(doc.querySelectorAll("input")).filter((i) => shown(i) && (i.getAttribute("autocomplete") === "one-time-code" || /code|otp|pin|token|security/i.test(`${i.name} ${i.id} ${i.getAttribute("aria-label") ?? ""} ${i.placeholder}`)) && !/zip|postal|country|promo|referral|area/i.test(`${i.name} ${i.id}`));
  if (codeInputs.length && /verification code|security code|one[- ]time (code|pass)|enter the code|code (we|was) sent|sent (you )?a code|check your email|verify your email/i.test(body)) {
    const i = codeInputs[0]!; i.setAttribute("data-hs-otp", "1"); otp = "[data-hs-otp='1']";
  }
  const re = new RegExp(o.confirmRe, "i");
  let confirmation: string | null = null;
  if (re.test(body) || re.test(location.pathname)) {
    const cands = Array.from(doc.querySelectorAll("h1, h2, h3, p, [class*=success], [class*=confirm], [class*=thank], [role=status], [role=alert]")).filter(shown).map((e) => squash(e.textContent)).filter((t) => t && t.length < 400);
    confirmation = cands.find((t) => re.test(t)) ?? body.match(new RegExp(`[^.!\\n]{0,120}(${o.confirmRe})[^.!\\n]{0,200}[.!]?`, "i"))?.[0]?.trim() ?? "Application received";
  }
  const errs = Array.from(doc.querySelectorAll("[role=alert], .error, .errors, .field-error, .error-message, [class*=error-message], [class*=errorMessage], [aria-invalid=true]"))
    .filter(shown).map((e) => e.getAttribute("aria-invalid") === "true" ? `Invalid: ${(e as HTMLInputElement).name || e.id}` : squash(e.textContent)).filter((t) => t && t.length < 300);
  const buttons = Array.from(doc.querySelectorAll("button, input[type=submit], input[type=button], a[role=button], [role=button]")).filter(shown) as HTMLElement[];
  const btnText = (b: HTMLElement) => squash((b as HTMLInputElement).value && b.tagName === "INPUT" ? (b as HTMLInputElement).value : b.innerText || b.getAttribute("aria-label") || "");
  let k = 0;
  const mark = (b: Element) => { const id = `b${Date.now().toString(36)}${k++}`; b.setAttribute("data-hs-btn", id); return `[data-hs-btn="${id}"]`; };
  const submitEl = (o.submitSel ? (Array.from(doc.querySelectorAll(o.submitSel)).find(shown) as HTMLElement | undefined) : undefined)
    ?? buttons.find((b) => /^(submit( (my |your )?application)?|send( my)? application|submit & apply|apply|finish|complete application)$/i.test(btnText(b)));
  const nextEl = (o.nextSel ? (Array.from(doc.querySelectorAll(o.nextSel)).find(shown) as HTMLElement | undefined) : undefined)
    ?? buttons.find((b) => /^(next|continue|save (and|&) continue|next step|review|continue to next step|proceed)$/i.test(btnText(b)));
  const applyLinks = Array.from(doc.querySelectorAll("a, button, [role=button]")).filter(shown).map((b) => ({ el: b, text: squash((b as HTMLElement).innerText || b.getAttribute("aria-label") || "") }))
    .filter((x) => x.text && x.text.length < 60 && /apply|interested|start application|application/i.test(x.text)).slice(0, 30).map((x) => ({ text: x.text, sel: mark(x.el) }));
  const root = (o.root && doc.querySelector(o.root)) || doc.body;
  const fields = Array.from(root.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea")).filter((e) => shown(e) || (e as HTMLInputElement).type === "file").length;
  return {
    captcha, blocked, otp, confirmation, errors: errs.slice(0, 10), submit: submitEl ? mark(submitEl) : null, next: nextEl && nextEl !== submitEl ? mark(nextEl) : null,
    password: Array.from(doc.querySelectorAll("input[type=password]")).filter(shown).length, fields, applyLinks, url: location.href, title: doc.title,
  };
}
