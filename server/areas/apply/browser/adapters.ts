/**
 * ATS adapters. Each one knows how to reach the employer's own application form, where its fields and labels live,
 * which button is the final submit, and what its confirmation page says. Greenhouse, Lever and Ashby are first-class;
 * everything else (SmartRecruiters, Workable, Recruitee, Workday, plain HTML forms) goes through the generic adapter,
 * which uses heuristics and, where those run out, the model to find the way to the form.
 */
export type Adapter = {
  vendor: string;
  /** URL of the page that holds the form, given the posting's apply/canonical URL. */
  formUrl: (url: string) => string;
  root: string | null;
  entry: string | null;
  label: string | null;
  submit: string | null;
  next: string | null;
  confirm: string;
  /** Buttons that reveal the form on the posting page (tried in order before falling back to heuristics). */
  openers: string[];
  /** Workday-style boards that need an account. */
  needsAccount?: boolean;
};

const CONFIRM = "thank you for (applying|your application|your interest)|thanks for applying|application (has been |was )?(successfully )?(submitted|received|sent)|we('ve| have) received your application|your application (is|was) (complete|in)|successfully applied";

export const greenhouse: Adapter = {
  vendor: "greenhouse",
  formUrl: (u) => u.replace(/#.*$/, ""),
  root: "#application-form, #application_form, form#application, form[action*='applications']",
  entry: ".field, .input-wrapper, .select__container, .application-question, fieldset, .checkbox, .text-input-wrapper, .question",
  label: "label, legend, .label, .select__label",
  submit: "#submit_app, button[type=submit].btn--pill, #application-form button[type=submit], button[type=submit]",
  next: null,
  confirm: CONFIRM,
  openers: ["a[href='#app'], a[href*='#application'], button.btn--apply, a.btn--apply, button:has-text('Apply')"],
};
export const lever: Adapter = {
  vendor: "lever",
  formUrl: (u) => { const m = u.match(/^(https?:\/\/jobs\.(eu\.)?lever\.co\/[^/?#]+\/[0-9a-f-]{36})/i); return m ? `${m[1]}/apply` : u; },
  root: "#application-form, form.application-form, form[action*='apply']",
  entry: "li.application-question, .application-question, .custom-question",
  label: ".application-label .text, .application-label, .text",
  submit: "#btn-submit, button.template-btn-submit, button[type=submit]",
  next: null,
  confirm: `${CONFIRM}|application submitted`,
  openers: ["a.postings-btn[href*='/apply'], a[href$='/apply']"],
};
export const ashby: Adapter = {
  vendor: "ashby",
  formUrl: (u) => { const m = u.match(/^(https?:\/\/jobs\.ashbyhq\.com\/[^/?#]+\/[0-9a-f-]{36})/i); return m ? `${m[1]}/application` : u; },
  root: ".ashby-application-form-container, form.ashby-application-form, form",
  entry: ".ashby-application-form-field-entry, [class*=fieldEntry]",
  label: ".ashby-application-form-question-title, label",
  submit: ".ashby-application-form-submit-button, button[type=submit]",
  next: null,
  confirm: `${CONFIRM}|application was successfully submitted|ashby-application-form-success`,
  openers: ["a[href$='/application'], button:has-text('Apply for this Job')"],
};
export const generic: Adapter = {
  vendor: "generic",
  formUrl: (u) => u,
  root: null,
  entry: ".field, .form-group, .form-field, .question, li, fieldset, [class*=field], [class*=question]",
  label: "label, legend, .label",
  submit: null,
  next: null,
  confirm: CONFIRM,
  openers: [],
};
export const workday: Adapter = { ...generic, vendor: "workday", needsAccount: true, entry: "[data-automation-id*=formField], [data-automation-id*=FormField], fieldset, .field", next: "[data-automation-id=bottom-navigation-next-button], [data-automation-id=pageFooterNextButton]", submit: "[data-automation-id=bottom-navigation-submit-button]", openers: ["[data-automation-id=adventureButton]", "[data-automation-id=applyManually]", "a:has-text('Apply')"] };
export const smartrecruiters: Adapter = { ...generic, vendor: "smartrecruiters", openers: ["a:has-text(\"I'm interested\")", "button:has-text(\"I'm interested\")", "a:has-text('Apply now')"] };
export const workable: Adapter = { ...generic, vendor: "workable", formUrl: (u) => (/apply\.workable\.com\/[^/]+\/j\/[A-Z0-9]+\/?$/i.test(u) ? `${u.replace(/\/$/, "")}/apply/` : u), openers: ["[data-ui=overview-apply-now]", "a:has-text('Apply for this job')"] };
export const recruitee: Adapter = { ...generic, vendor: "recruitee", formUrl: (u) => (/recruitee\.com\/o\/[^/]+\/?$/i.test(u) ? `${u.replace(/\/$/, "")}/c/new` : u), openers: ["a:has-text('Apply')"] };

const BY_VENDOR: Record<string, Adapter> = { greenhouse, lever, ashby, workday, smartrecruiters, workable, recruitee };
/** Pick the adapter from the job's vendor, then the URL host, then markers in the page HTML. */
export function pickAdapter(o: { vendor?: string | null; url: string; html?: string }): Adapter {
  if (o.vendor && BY_VENDOR[o.vendor]) return BY_VENDOR[o.vendor]!;
  const h = (() => { try { return new URL(o.url).hostname; } catch { return ""; } })();
  if (/greenhouse\.io$/.test(h) || /[?&]gh_jid=/.test(o.url)) return greenhouse;
  if (/lever\.co$/.test(h)) return lever;
  if (/ashbyhq\.com$/.test(h)) return ashby;
  if (/myworkdayjobs\.com$|workday\.com$/.test(h)) return workday;
  if (/smartrecruiters\.com$/.test(h)) return smartrecruiters;
  if (/workable\.com$/.test(h)) return workable;
  if (/recruitee\.com$/.test(h)) return recruitee;
  const html = o.html ?? "";
  if (/job_application\[|greenhouse/i.test(html)) return greenhouse;
  if (/application-question|lever-/i.test(html)) return lever;
  if (/ashby-application-form/i.test(html)) return ashby;
  return generic;
}
