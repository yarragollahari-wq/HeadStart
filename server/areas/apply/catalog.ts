/**
 * Auto-Apply vocabulary (spec 02 §2.1, §4.1, §4.3, §4.5). Pure module: no Node or DOM imports, so the web UI imports
 * it too (status labels, tones, stage labels, the failure catalogue and the bucket mapping stay identical on both sides).
 */
export const STATUSES = ["queued", "planning", "running", "ready", "needs_input", "waiting_otp", "team_applying", "submitted", "test_completed", "failed", "blocked", "cancelled", "paused"] as const;
export type Status = (typeof STATUSES)[number];
export type Tone = "ok" | "warn" | "err" | "info" | "pause" | "you";

/** Terminal (`CM`), waiting on the user (`rv`), failed-like (`n3`), user turn (tone override). */
export const TERMINAL: readonly string[] = ["submitted", "test_completed", "failed", "blocked", "cancelled"];
export const WAITING: readonly string[] = ["ready", "needs_input", "waiting_otp", "team_applying", "paused"];
export const FAILED_LIKE: readonly string[] = ["failed", "blocked", "cancelled"];
export const USER_TURN: readonly string[] = ["needs_input", "ready", "waiting_otp"];
export const isActive = (s: string | null | undefined) => !!s && !TERMINAL.includes(s) && !WAITING.includes(s);
export const ENDED_OUTCOMES: readonly string[] = ["not_for_you", "job_expired", "already_applied"];
export const SOFT_FAILURES: readonly string[] = ["already_applied", "daily_cap", "quota_exhausted", "job_gone"];

export const STATUS_INFO: Record<string, { label: string; tone: Tone; detail: string }> = {
  queued: { label: "Initiating", tone: "pause", detail: "Job application initiating." },
  planning: { label: "Matching", tone: "info", detail: "Matching your profile details to this job." },
  running: { label: "Applying", tone: "info", detail: "Job application started — filling the employer's form now." },
  ready: { label: "Ready to send", tone: "you", detail: "Everything is answered. Review it and send when you are ready." },
  needs_input: { label: "Needs you", tone: "you", detail: "A few questions can only be answered by you." },
  waiting_otp: { label: "Waiting for a code", tone: "you", detail: "The board sent a verification code and the application is holding for it." },
  team_applying: { label: "Taking a bit longer", tone: "info", detail: "" },
  submitted: { label: "Submitted", tone: "ok", detail: "Sent to the employer." },
  test_completed: { label: "Test run", tone: "info", detail: "Filled end to end in test mode. The final submit was withheld, so nothing was sent." },
  failed: { label: "Couldn't submit", tone: "err", detail: "Something went wrong before this could be sent." },
  blocked: { label: "Blocked", tone: "warn", detail: "This application cannot go any further on its own." },
  cancelled: { label: "Cancelled", tone: "pause", detail: "You withdrew this application." },
  paused: { label: "Paused", tone: "pause", detail: "Auto-apply is paused. This application starts as soon as it is switched back on." },
};
const UNKNOWN_STATUS = { label: "In progress", tone: "pause" as Tone, detail: "This application is being worked on." };
const TONES: readonly string[] = ["ok", "warn", "err", "info", "pause", "you"];

export type Display = { label?: string; tone?: Tone; message?: string } | null | undefined;
/** Display rule (`91026.rS`): server display override first, tone `warn` on a user-turn status shows as `you`. */
export function statusDisplay(status: string | null | undefined, display?: Display): { label: string; tone: Tone; detail: string } {
  const base = (status && STATUS_INFO[status]) || UNKNOWN_STATUS;
  if (display?.label && display.tone && TONES.includes(display.tone)) {
    const tone = status && USER_TURN.includes(status) && display.tone === "warn" ? "you" : display.tone;
    return { label: display.label, tone, detail: display.message || base.detail };
  }
  return base;
}

/** Fine-grained stages (§4.3). The 15 stage keys and their labels; unknown stages are shown raw. */
export const STAGE_LABELS: Record<string, string> = {
  apply_clicked: "Application started",
  tailoring_started: "Tailoring your resume",
  tailoring_done: "Tailored resume",
  tailoring_skipped: "Using your original resume",
  resume_saved: "Resume saved",
  queued: "Queued",
  browser_started: "Applying",
  understanding_form: "Applying · Understanding the form",
  navigating: "Applying · Understanding the form",
  filling_form: "Applying · Filling the form",
  next_page: "Applying · Filling the form",
  submitting: "Applying · Filling the form",
  needs_user: "Needs your answers",
  submitted: "Submitted",
  failed: "Failed",
};
export const STAGES = Object.keys(STAGE_LABELS);
export function stageLabel(stage: string | null | undefined): string | null {
  const s = (stage ?? "").trim();
  if (!s || s === "submitted" || s === "failed") return null;
  return STAGE_LABELS[s] ?? s;
}

export type FailureAction = "open-posting" | "profile" | "resume" | "retry" | "upgrade" | null;
export type Failure = { title: string; detail: string; tone: Tone; action: FailureAction; preferDetail?: boolean; status: "failed" | "blocked" | "queued" };
/** The 20 error codes (§4.5). `status` = what the application becomes when the run stops with this code. */
export const FAILURES: Record<string, Failure> = {
  job_gone: { title: "This posting closed", detail: "The employer took it down before we could apply. Nothing was sent.", tone: "pause", action: null, preferDetail: true, status: "blocked" },
  no_apply_url: { title: "No application link", detail: "This posting does not carry a link we can open.", tone: "warn", action: "open-posting", status: "blocked" },
  profile_incomplete: { title: "Your profile needs a few details", detail: "Essentially every form asks for your name, email and phone, and we could not fill them.", tone: "warn", action: "profile", status: "blocked" },
  resume_missing: { title: "No resume to attach", detail: "This form asks for a resume and we do not hold one for you.", tone: "warn", action: "resume", status: "blocked" },
  form_not_read: { title: "We haven't read this form yet", detail: "Nobody has mapped this employer's form, so there was nothing to fill.", tone: "err", action: "retry", status: "failed" },
  structure_missing: { title: "We couldn't read this form", detail: "The application form could not be scanned.", tone: "err", action: "retry", status: "failed" },
  form_unfillable: { title: "This form asks for more than we can answer", detail: "It requires something no candidate profile can supply, so it cannot be completed automatically.", tone: "warn", action: "open-posting", status: "blocked" },
  road_blocked: { title: "We couldn't reach the form", detail: "Something stood between the posting and the application form, so we never got to it.", tone: "err", action: "retry", status: "failed" },
  account_locked: { title: "The job board refused the sign-in", detail: "This employer's board would not let us in to apply.", tone: "err", action: "open-posting", status: "blocked" },
  signup_refused: { title: "The board refused a new account", detail: "This employer requires an account and would not let one be created.", tone: "err", action: "open-posting", status: "blocked" },
  verify_timeout: { title: "The verification code never arrived", detail: "This board wanted to verify your email and the code did not reach us in time. Nothing was sent.", tone: "err", action: "retry", status: "failed" },
  captcha_challenged: { title: "This one needs you to finish it", detail: "The employer's site asked for a security check that only a person can complete. Your tailored resume is ready and saved — open the posting and the rest is a couple of clicks.", tone: "warn", action: "open-posting", preferDetail: true, status: "blocked" },
  agent_blocked: { title: "This one needs you to finish it", detail: "The employer's site asked for a check that only a person can complete. Your tailored resume is ready and saved — open the posting and the rest is a couple of clicks.", tone: "warn", action: "open-posting", preferDetail: true, status: "blocked" },
  validation_refused: { title: "The employer's form rejected our answers", detail: "The board refused values we could not correct, so nothing was filed.", tone: "err", action: "open-posting", status: "blocked" },
  worker_lost: { title: "The run stopped before it began", detail: "Something on our side stopped before a browser was even opened.", tone: "err", action: "retry", status: "failed" },
  already_applied: { title: "You have already applied to this job", detail: "There is an application to this role under your name, so we did not send a second one.", tone: "pause", action: null, status: "blocked" },
  daily_cap: { title: "That's today's applications used", detail: "You have reached the daily limit you set. This one can go tomorrow.", tone: "pause", action: null, status: "queued" },
  quota_exhausted: { title: "You've used your auto-applies", detail: "Your monthly auto-apply allowance is used up. It renews at the start of next month.", tone: "pause", action: null, status: "blocked" },
  submit_unconfirmed: { title: "We sent it, and the board never confirmed", detail: "We pressed submit and the employer's site did not answer, so we cannot tell you for certain whether it arrived.", tone: "warn", action: "open-posting", status: "failed" },
  internal: { title: "Something went wrong on our side", detail: "The run stopped unexpectedly and we cannot tell how far it got, so we have not tried again on our own.", tone: "err", action: "open-posting", status: "failed" },
};
export const FALLBACK_FAILURE: Failure = { title: "This application didn't go out", detail: "It stopped before it could be submitted.", tone: "err", action: null, status: "failed" };
export const failureOf = (code: string | null | undefined): Failure => (code && FAILURES[code]) || FALLBACK_FAILURE;
export const failureTitle = (code: string | null | undefined) => { const t = failureOf(code).title; return /[.!?]$/.test(t) ? t : `${t}.`; };
/**
 * Retry rules: only `failed` runs whose code is transient (action "retry" or unknown) may be retried by the user.
 * submit_unconfirmed and internal are never retried (a second submit could double-apply); blocked ones need the user.
 */
export const RETRYABLE_CODES: readonly string[] = ["form_not_read", "structure_missing", "road_blocked", "verify_timeout", "worker_lost"];
export const isRetryable = (status: string, code: string | null | undefined) => status === "failed" && (!code || RETRYABLE_CODES.includes(code) || !(code in FAILURES));

/** Buckets (§2.8). */
export const BUCKETS = ["all", "submitted", "in_flight", "needs_you", "failed", "skipped"] as const;
export type Bucket = (typeof BUCKETS)[number];
export const BUCKET_LABEL: Record<Bucket, string> = { all: "All", submitted: "Submitted", in_flight: "In flight", needs_you: "Needs you", failed: "Failed", skipped: "Skipped" };
export function bucketOf(status: string, outcomeCode?: string | null): Exclude<Bucket, "all"> {
  if (outcomeCode && ENDED_OUTCOMES.includes(outcomeCode)) return "skipped";
  if (status === "submitted" || status === "test_completed") return "submitted";
  if (status === "ready" || status === "needs_input" || status === "waiting_otp") return "needs_you";
  if (status === "failed" || status === "blocked") return "failed";
  if (status === "cancelled") return "skipped";
  return "in_flight";
}

/** Answer provenance labels (§2.3). */
export const PROVENANCE_LABEL: Record<string, string> = {
  refuse: "Only you can answer this",
  instruction: "Your standing instruction",
  form_rule: "Required by the form",
  profile: "From your profile",
  derive: "Worked out from your profile",
  history: "From your work history",
  banked: "You answered this before",
  option: "Matched to this form's options",
  escape: "The form's own decline option",
  model: "Drafted for you",
  human: "You answered this",
  resume: "Your resume for this job",
};
export type Provenance = keyof typeof PROVENANCE_LABEL;

/** Pipe step index for a stage (§3.4.1 stageIndex). */
export function stageIndex(status: string | null | undefined, stage: string | null | undefined): number {
  const s = (stage ?? "").trim();
  if (["apply_clicked", "resume_saved", "queued", "browser_started"].includes(s) || s.startsWith("tailoring_")) return 0;
  if (["understanding_form", "navigating"].includes(s)) return 1;
  if (["filling_form", "next_page", "needs_user"].includes(s)) return 2;
  if (s === "submitting") return 3;
  const l = s.toLowerCase();
  if (l.includes("waiting for a worker") || l.includes("opening the application")) return 0;
  if (l.includes("reading this employer's form") || l.includes("reading the form") || l.includes("deciding your answers")) return 1;
  if (l.includes("filling the form") || l.includes("attaching") || l.includes("uploading") || l.includes("waiting for your answers")) return 2;
  if (l.includes("waiting for a verification code") || l.includes("waiting for your review") || l.includes("submitting")) return 3;
  return status === "waiting_otp" ? 3 : status === "running" ? 2 : status === "planning" ? 1 : 0;
}
export const FAILURE_PHASE_STEP: Record<string, number> = { setup: 2, open_posting: 2, sign_in: 2, verification: 2, fill_form: 4, upload: 4, questions: 4, submit: 5 };

/** Receipt grouping (§2.3). */
export const SELF_ID_RE = /\bgender\b|\bsex\b|\brace\b|ethnic|hispanic|latino|veteran|disabilit|lgbtq|\bself[- ]?identif/i;
export const PERSONAL_RE = /\b(first|last|full|preferred)?\s*name\b|\bemail\b|\bphone\b|\bmobile\b|\btelephone\b|linkedin|website|portfolio|github|\blocation\b|\bcity\b|\bcountry\b|\baddress\b|\bpronoun/i;
export function groupOf(a: { type?: string | null; label?: string | null; display_label?: string | null }): "Personal Information" | "Documents" | "Questions" | "Self-identification" {
  const label = a.display_label || a.label || "";
  if (a.type === "file" || a.type === "upload") return "Documents";
  if (SELF_ID_RE.test(label)) return "Self-identification";
  if (PERSONAL_RE.test(label)) return "Personal Information";
  return "Questions";
}
export const GROUP_ORDER = ["Personal Information", "Documents", "Questions", "Self-identification"] as const;

export const ENDED_REASONS: Record<string, { label: string; need: string }> = {
  location_mismatch: { label: "Location", need: "Only open to candidates in another location" },
  phone_country_not_accepted: { label: "Phone number", need: "A phone number from another country" },
  work_authorization_required: { label: "Work authorization", need: "Authorization your profile doesn’t show" },
  visa_sponsorship_required: { label: "Visa sponsorship", need: "Doesn’t sponsor visas" },
  experience_required: { label: "Experience", need: "More experience than your profile shows" },
  education_required: { label: "Education", need: "A degree your profile doesn’t show" },
  knockout_question: { label: "Screening questions", need: "Minimum answers on the application" },
};
export const ENDED_FALLBACK = { label: "Requirements", need: "Something this job asks for that your profile doesn’t show" };

/** Questions about AI use always go to the user, whatever we hold. */
export const AI_QUESTION_RE = /\b(a\.?i\.?|artificial intelligence|chat ?gpt|gpt|llms?|large language model|generative|gen ?ai|copilot|claude|gemini|automat(ed|ion) tools?|bots?)\b/i;
