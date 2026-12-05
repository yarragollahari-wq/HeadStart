/**
 * The submit guard: runs inside every frame of the employer's site, from before its own scripts. While the gate is
 * shut (always, except for the one click the server grants in a live, approved run) it stops the form's final submit
 * however it is triggered: a click, Enter in a field, form.submit() or requestSubmit(). Next/Continue, opening the
 * form, signing in and verification steps pass. Anything unclear on a page that looks like the application form is
 * treated as final (fails closed). A second, independent layer refuses the boards' submission requests themselves
 * (see isFinalRequest).
 */
export function submitGuard() {
  const w = window as any;
  if (w.__hsGuard) return;
  w.__hsGuard = true; w.__hsGate = false;
  const squash = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const FINAL = /\b(submit|send|apply|complete|finish|done|confirm)\b/i;
  const STEP = /^(next\b|continue|save( (and|&) (continue|next))?$|save draft|proceed|review( (and|&) continue| application| your application)?$|go to |search|upload|attach|browse|add |remove|edit|back|previous|cancel|close|accept|reject|decline|allow|sign in|log ?in|create (an )?account|sign up|register|verify|send (a |the )?(new )?code|resend|apply (manually|with|using)|start|autofill|done$)/i;
  const shown = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  const fields = () => Array.from(document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=search]), select, textarea")).filter((e) => shown(e) || (e as HTMLInputElement).type === "file");
  /** Does this page hold the application form (rather than a posting, a sign-in or a code prompt)? */
  const formish = () => {
    const f = fields();
    if (f.some((e) => (e as HTMLInputElement).type === "file")) return true;
    if (f.some((e) => (e as HTMLInputElement).type === "password")) return false;
    return f.length >= 3 || (f.length >= 1 && /application|review|apply/i.test(location.pathname + " " + squash(document.querySelector("h1,h2")?.textContent)));
  };
  const textOf = (b: Element) => squash((b.tagName === "INPUT" ? (b as HTMLInputElement).value : (b as HTMLElement).innerText) || b.getAttribute("aria-label") || b.getAttribute("title") || "");
  const stop = (e: Event | null, what: string) => {
    e?.preventDefault(); e?.stopImmediatePropagation();
    document.documentElement.setAttribute("data-hs-blocked", what || "Submit");
  };
  const isFinal = (b: Element): boolean => {
    const t = textOf(b);
    if (t && STEP.test(t) && !/submit|send application/i.test(t)) return false;
    const type = (b.getAttribute("type") ?? (b.tagName === "BUTTON" ? "submit" : "")).toLowerCase();
    const inForm = !!(b as HTMLButtonElement).form || !!b.closest("form");
    const submits = inForm && (type === "submit" || type === "image");
    // A review page may have no fields left: an explicit "Submit application" is always final.
    if (/\b(submit|send|complete|finish)( (my|your|this|the))? application\b/i.test(t)) return true;
    if (!formish()) return false;
    if (submits) return true;
    if (!t || t.length > 60 || !FINAL.test(t)) return false;
    if (/^apply\b/i.test(t)) {
      // "Apply" above the fields opens or scrolls to the form; below the last field it sends it.
      const last = fields().at(-1);
      return !!last && !!(last.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    }
    return true;
  };
  const onClick = (e: Event) => {
    if (w.__hsGate) return;
    const path = e.composedPath ? e.composedPath() : [];
    const b = (path.find((x) => x instanceof Element && x.matches("button, input[type=submit], input[type=image], input[type=button], a, [role=button]")) as Element | undefined) ?? null;
    if (b && isFinal(b)) stop(e, textOf(b));
  };
  const onSubmit = (e: Event) => {
    if (w.__hsGate) return;
    const s = (e as SubmitEvent).submitter as Element | null;
    if (s ? isFinal(s) : formish() && (e.target as HTMLFormElement).querySelector?.("input[type=file], textarea, select")) stop(e, s ? textOf(s) : "Submit");
  };
  const listen = () => { window.addEventListener("click", onClick, true); window.addEventListener("submit", onSubmit, true); };
  listen();
  // document.open() drops every listener on the window.
  const open = Document.prototype.open as any;
  (Document.prototype as any).open = function (this: Document, ...args: any[]) { const r = open.apply(this, args); listen(); return r; };
  const submit = HTMLFormElement.prototype.submit;
  HTMLFormElement.prototype.submit = function (this: HTMLFormElement) {
    if (!w.__hsGate && this.querySelector("input[type=file], textarea") && formish()) { stop(null, "Submit"); return; }
    return submit.call(this);
  };
}
export const guardScript = `(${submitGuard.toString()})();`;

/** The boards' own "file this application" requests, refused at the network while the gate is shut. */
export function isFinalRequest(method: string, url: string, body = ""): boolean {
  if (method !== "POST" && method !== "PUT") return false;
  let u: URL; try { u = new URL(url); } catch { return false; }
  const h = u.hostname; const p = u.pathname;
  if (/(^|\.)greenhouse\.io$/.test(h)) return /\/(applications?|submit)\b/i.test(p) || /^\/v1\/boards\/[^/]+\/jobs\/\d+\/?$/.test(p) || /^\/(embed\/)?[^/]+\/jobs\/\d+\/?$/.test(p);
  if (/(^|\.)lever\.co$/.test(h)) return /\/apply\/?$/.test(p);
  if (/(^|\.)ashbyhq\.com$/.test(h)) return /ApiSubmit\w*Application/i.test(u.search) || /ApiSubmit\w*Application/i.test(body.slice(0, 4000));
  if (/(^|\.)smartrecruiters\.com$/.test(h)) return /\/(candidates|applications?)\/?$/.test(p) || /\/postings\/[^/]+\/candidates/.test(p);
  if (/(^|\.)workable\.com$/.test(h)) return /\/apply\/?$/.test(p) || /\/applications?\/?$/.test(p);
  if (/(^|\.)recruitee\.com$/.test(h)) return /\/candidates\/?$/.test(p);
  if (/(^|\.)breezy\.hr$/.test(h)) return /\/apply\/?$/.test(p);
  if (/(^|\.)(myworkdayjobs|workday)\.com$/.test(h)) return /\/submit\/?$/i.test(p);
  return false;
}
