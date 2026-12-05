# 02 — Auto-Apply pipeline (matched job → submitted application → receipt)

Status: recon spec, v2 (2026-11-25; v2 adds the captured application-page bundle). Source of truth for engineers rebuilding the Auto-Apply area.

Evidence tags:
- **[observed]** — read directly in the shipped JS bundles (`docs/recon/chunks/*.js`), the i18n dictionary (`docs/recon/dictionary.json` / `strings/*.txt`), or the public marketing pages (`site_*.txt`).
- **[inferred]** — deduced from copy, naming or surrounding code; not seen as code. Treat as a design proposal that fits the evidence.

Where things were found (for anyone re-checking):
| What | File / offset |
|---|---|
| Apply runner hook (`startApply`, polling, card animation) | `chunks/36269-*.js`, module `52013` |
| Failure / error-code catalogue | `chunks/36269-*.js`, module `59235` |
| Status labels, stage labels, status sets, receipt "board message" parser, relative time | `chunks/36269-*.js`, module `91026` |
| Job card (Apply button states) | `chunks/36269-*.js`, module `26792` (JobGridCard) |
| Session-cached job for the application page | `chunks/36269-*.js`, module `11458` |
| AutoApplyBoard (list, buckets, search, quota line, polling) | `chunks/app_%5Blocale%5D_dashboard_%5Btab%5D_page-*.js` ≈ offset 193 900–211 700 |
| Job detail panel apply button | same file ≈ 76 300–95 300 |
| Status pill / resume-source pill | same file, module `20396` |
| Board password + Saved answers settings | same file, module `82797` (functions `L` and `E`), ≈ 21 000–27 000 |
| Inbox connect (Gmail/Outlook) | `chunks/13647-*.js`, module `4056` |
| Upgrade-options (plan cards, carry-over) | `chunks/81973-*.js` ≈ 55 000–62 000 |
| Feature flag id `apply_agent` | `chunks/78935-*.js`, module `72685` |
| Jobs hub tabs (Recommended / Tracker / Auto Apply) and counts | dashboard page ≈ 739 900–748 000 |

| Application page (ApplicationFlow, JobPanel, ApplySidebar tabs, TailoredResume, OriginalResume, PdfSheets, ResumeDownloadButton) | `chunks/app_%5Blocale%5D_dashboard_%5Btab%5D_%5Bid%5D_page-*.js`, module `30512` (≈ 44 500–102 200) |
| AnswerForm, FileAnswer, SubmissionRecord, ApplicationPipe, ProgressStage, TailorStage, EndedCard, FailureStage, ConnectInboxForCode, inbox helpers | `chunks/57464-*.js` (modules `52179`, `57817`, `90546`, `41024`, `91885`, `38311`, `66023`) |

**Update (v2, same day):** the application detail route `/dashboard/auto-apply/[applicationId]` and its shared chunk `57464` were captured afterwards and read. Everything about that page, its write calls and the receipt is now **[observed]** unless still marked otherwise. The other new chunks (`9977`, `67506`, `d50e61c5`) are the mock-interview voice/WebRTC stack and the resume builder, not Auto-Apply.

Still **copy-only** (no code captured): SubmissionDetailsSheet (legacy), ApplyStatusCard, ApplyDemo, ApplyTopNav, the `control/*` components, AutopilotNavLabel, and the onboarding steps ApplyDetailsStep and InboxStep. **Not present in any captured code:** an approve/send call for `ready`, a cancel/withdraw call, a working skip-tailoring call, and any approve-in-advance, pause or daily-cap settings. See §5.2 and "Open questions".

`/runs` and `/runs/stream` in `paths.txt` are **not** part of Auto-Apply. They belong to the bundled assistant-ui "Assistant Cloud" SDK (`chunks/86317-*.js`: `api: ${baseUrl}/v1/runs/stream`, `response_format: "vercel-ai-data-stream/v1"`), which drives the agent chat. [observed] Leave them out of this area.

---

## 1. Overview

### 1.1 What the feature does
1. The user (or autopilot) picks a matched job and presses **Apply**. [observed]
2. The server creates an **application** record (`POST /autopilot-apply/trigger`) and starts **resume tailoring** for that job (`POST /autopilot-apply/tailor`), unless tailoring is already done or switched off. [observed]
3. A server-side **browser worker** opens the employer's own application form on its ATS, **reads the form** (counts fields and questions), **maps** the user's profile, saved answers and tailored resume onto each field, **fills** it (across pages), then either:
   - **holds** it as `ready` for the user to review and send ("Review before submit"), or
   - **submits** it right away (the user approved in advance by rules), [observed copy + inferred engine]
   - or **pauses** for the user: `needs_input` (questions only the user can answer) or `waiting_otp` (the employer emailed a verification code). [observed]
4. After submit, the worker waits for the board's confirmation and reads the submitted values back. The application becomes `submitted` only when the job site confirms it ("Counted as sent only when the job site confirms it."). [observed]
5. A **receipt** (SubmissionRecord) shows: when it started and finished, the resume used, every form field and what was sent, which answers came "From memory" (saved answers) and which "Needed you", and the board's own confirmation text. Marketing adds: when the job was posted, when it was first seen, when you approved, when it was submitted. [observed]
6. When something stops the run, a typed **failure** (error code → title, detail, tone, action) explains what happened. "Nothing was sent to this employer." Some failures can be retried. [observed]

### 1.2 Where it runs
| Part | Where | Evidence |
|---|---|---|
| Form reading, field mapping, filling, submitting, OTP fetching from inbox, ATS sign-in/sign-up with the "job-site password" | **Server** (browser automation workers). | Error copy: "Something on our side stopped before a browser was even opened" (`worker_lost`), "The board refused a new account" (`signup_refused`), "The job board refused the sign-in" (`account_locked`), "We pressed submit and the employer's site did not answer" (`submit_unconfirmed`); copy: "You can close this page. We'll keep applying for you in the background." [observed] |
| Resume tailoring for the application | **Server** task (`tailor_task_id`), started by `POST /autopilot-apply/tailor`. The application page follows it by polling `GET /api/resume/get-data?task_id=…&last_data_id=…` (see 4.12). When tailoring finishes, the backend starts the apply run by itself. The page only waits ("Starting your application…"). | [observed] |
| Live view of the worker browser | `application.live_url` (https only) is shown as "Watch it live" and opens in a new tab. | [observed] |
| Status display, answering questions, entering codes, approving/sending, saved-answer management, inbox connect, board password | **Web app** | [observed] |
| Chrome extension | **Not** part of the submission engine. The ResumeUp extension (`chromewebstore…/resumeupai-ai-resume-buil/lbllhjepggobipdmalfamjplndhfcclh`, overridable via a `chrome_extension` menu item's `config.extension_url`) does user-driven **autofill**. The web app syncs auth to it with `window.postMessage({type:"AUTH_SESSION", session, action:"LOGIN"})`, `{type:"AUTH_LOGOUT"}` and `{type:"PROFILE_UPDATE"}`. Pricing lists "Job tracker and Chrome autofill" (Free) and "Job matching, tracker and extension" (Pro). | [observed] |
| A human "assistant" fallback | Status `team_applying` → "Taking a bit longer". The done-for-you product page says "A person gets through the long portals and odd questions that trip up software". | [observed] status; [inferred] that it hands the run to a human operator |

### 1.3 Supported ATSs (submission engine hints)
- The job record carries `ats_vendor`, shown in the job panel as "Indexed from the employer's own careers site (Greenhouse) · original posting". [observed]
- Marketing names Greenhouse, Workday, Lever, Ashby, SmartRecruiters, Oracle Taleo, "65+ applicant tracking systems… from long-established ones… to the AI-first ones", plus "company career sites" outside any ATS. [observed]
- The board-password copy names **Workday** as the example of boards that need an account: "Sites like Workday ask you to sign in before you can apply. We sign in with your email and this password, and create an account with it where you don't have one yet." [observed]
- `form_not_read` copy: "Nobody has mapped this employer's form, so there was nothing to fill." → the engine keeps a **per-employer form map** (form structure), presumably built by a scan step (`structure_missing`: "The application form could not be scanned."). [observed copy; inferred design]
- Blockers the engine cannot pass: CAPTCHA (`captcha_challenged`), other human-only checks (`agent_blocked`), refused sign-in / sign-up, form validation it cannot correct (`validation_refused`). [observed]
- Rebuild guidance [inferred]: implement per-ATS adapters (Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Taleo first; generic DOM filler as fallback) behind one interface: `scan(url) → FormStructure`, `fill(structure, answers, files)`, `submit() → BoardConfirmation`, `readBack() → FieldValues`. Use Playwright on a worker queue.

### 1.4 Routes
| Route | Shows | Evidence |
|---|---|---|
| `/dashboard/jobs` (tab `recommended`) | Matches grid with Apply buttons | [observed] |
| `/dashboard/jobs?tab=auto-apply` (`&bucket=…&q=…`) | **AutoApplyBoard** (list of applications) inside the Jobs hub | [observed] |
| `/dashboard/auto-apply/{applicationId}` | **ApplicationFlow** (one application: live pipe, questions, code, receipt) | [observed route; page code not captured] |
| `/dashboard/auto-apply` | Pushed when no application id is known (falls back to the board) | [observed] |
| Tab aliases | `?tab=auto_apply` and `?tab=autoapply` are normalised to `auto-apply` | [observed] |

### 1.5 Feature flag
- Auto-Apply is on for a user when `userDetails.menu_json` contains an item with `id === "apply_agent"`. [observed]
- Off: the Apply buttons become external links to `apply_url || canonical_url` ("Apply on company site"); clicking calls `POST /job-autopilot/job-applied {job_id}` and toasts "Marked as applied in your tracker". [observed]
- Rebuild: always on (everything unlocked).

---

## 2. Data models

Field names are as seen in code unless marked [inferred].

### 2.1 Application (list row and detail `application`)
```ts
type ApplicationStatus =
  | "queued"        // Initiating — "Job application initiating."
  | "planning"      // Matching — "Matching your profile details to this job."
  | "running"       // Applying — "Job application started — filling the employer's form now."
  | "ready"         // Ready to send — "Everything is answered. Review it and send when you are ready."
  | "needs_input"   // Needs you — "A few questions can only be answered by you."
  | "waiting_otp"   // Waiting for a code — "The board sent a verification code and the application is holding for it."
  | "team_applying" // Taking a bit longer — (no detail)
  | "submitted"     // Submitted — "Sent to the employer."
  | "test_completed"// Test run — "Filled end to end in test mode. The final submit was withheld, so nothing was sent."
  | "failed"        // Couldn't submit — "Something went wrong before this could be sent."
  | "blocked"       // Blocked — "This application cannot go any further on its own."
  | "cancelled";    // Cancelled — "You withdrew this application."
// unknown / null status → "In progress" (tone pause) — "This application is being worked on."

interface Application {
  id: string;                      // [observed]
  job_id: string;                  // [observed]
  job_title?: string | null;       // [observed] fallback copy "Untitled role" / "Application"
  company_name?: string | null;    // [observed] fallback "Unknown company" / "this company"
  company_domain?: string | null;  // [observed] used for the logo
  status: ApplicationStatus | null;// [observed]
  stage?: string | null;           // [observed] fine-grained progress, see 4.3
  display?: { label?: string; tone?: Tone; message?: string } | null; // [observed] server-provided override of label/tone/detail
  error_code?: string | null;      // [observed] see 4.5
  outcome?: { code?: "not_for_you" | "job_expired" | "already_applied" | string } | null; // [observed] ended/skipped reason
  retryable?: boolean;             // [observed] false disables retry
  resume_source?: "tailored" | "original" | "none" | null; // [observed] pill "Tailored" / "Original"; "none" → "No resume attached"
  resume_id?: string | null;       // [observed] tailored resume id (used when resume_source = "tailored")
  queued_at?: string; started_at?: string; finished_at?: string; created_at?: string; // [observed] ISO timestamps
  start_requested?: boolean;       // [observed] the run has been asked to start (treated like "started")
  paused?: boolean;                // [observed] global auto-apply is switched off → "Auto-apply is paused" notice
  live_url?: string | null;        // [observed] https URL of a live view of the worker browser ("Watch it live"); also on /status
  apply_url?: string | null;       // [observed] employer form URL; hostname used for "Already applied on {site}"
  error_message?: string | null;   // [observed] free-text failure detail (used when the catalogue has no preferDetail)
  failed_step?: { code?: string } | null;          // [observed] the stage at which it failed (maps to a pipe step)
  outcome?: { code?: "not_for_you" | "job_expired" | "already_applied" | string;
              reason?: EndedReason;                // [observed] why it isn't a match (EndedCard)
              failure_phase?: "setup"|"open_posting"|"sign_in"|"verification"|"fill_form"|"upload"|"questions"|"submit" } | null; // [observed]
  plan_summary?: { fields?: number; answered?: number } | null; // [observed] fallback for the pipe counters
  tailor_task_id?: string | null;  // [observed] server tailoring task to follow
  match_id?: string | null;        // [inferred] echoed from trigger
}
type EndedReason = "location_mismatch" | "phone_country_not_accepted" | "work_authorization_required"
  | "visa_sponsorship_required" | "experience_required" | "education_required" | "knockout_question"; // [observed]; anything else → "Requirements"
type Tone = "ok" | "warn" | "err" | "info" | "pause" | "you"; // [observed]
```
Display rule [observed] (`91026.rS`): if `display.label` and a valid `display.tone` exist, use them; when status is one of `needs_input | ready | waiting_otp` and tone is `warn`, show tone `you`; detail = `display.message` or the default detail for the status. Otherwise use the default table above.

`display.message` for terminal statuses (`submitted, test_completed, failed, blocked, cancelled`) is used as the stage body when non-empty (`91026.T5`). [observed]

### 2.2 Application detail payload (`GET /autopilot-apply/applications/:id`) [observed]
`data.status === false` is treated as "not found / error".
```ts
interface ApplicationDetail {
  application: Application;      // §2.1
  answers: Answer[];             // the form as decided / filled (SubmissionRecord rows); [] = form not read yet
  needs_you: Gap[];              // open questions; rendered by AnswerForm when application.status === "needs_input"
  summary?: {
    fields?: number;             // "{n} fields", pipe "{fields} questions"
    answered?: number;           // pipe "{answered} of {fields} answered"
    from_memory?: number;        // receipt "From memory"
    gaps?: number;               // receipt "Needed you" (default 0)
  };
  filled?: { board_message?: string }; // raw text of the board's confirmation page (receipt quote)
}
```
There is no separate `confirmed_fields` key in the captured code. The "Confirmed by the board · Read back from the employer's form after it was submitted." copy exists only in the dictionary (older version). [observed absence]

### 2.3 Answer (form field) and Gap (open question) [observed, chunk 57464]
```ts
interface Answer {
  field_id: string;
  label?: string;               // employer's label; leading/trailing "*" stripped for display
  display_label?: string;       // preferred display text
  type?: string;                // "file" | "upload" → document row; "email" helps find the "Applied using" address
  value?: string | number | boolean | string[] | object | null;
                                 // shown as: boolean → Yes/No, array → ", "-joined, object → JSON, file → path basename
  provenance?: Provenance;      // where the answer came from (label shown under the value)
  needs_human?: boolean;        // no value yet → "Waiting on you"; label "Only you can answer this"
  unconfirmed?: boolean;        // extra line "Worth checking before this goes out."
  why?: string;                 // fallback provenance text / explanation
}
type Provenance = keyof typeof PROVENANCE_LABEL;
const PROVENANCE_LABEL = {
  refuse:      "Only you can answer this",
  instruction: "Your standing instruction",
  form_rule:   "Required by the form",
  profile:     "From your profile",
  derive:      "Worked out from your profile",
  history:     "From your work history",
  banked:      "You answered this before",      // = saved answer ("From memory")
  option:      "Matched to this form's options",
  escape:      "The form's own decline option",
  model:       "Drafted for you",
  human:       "You answered this",
};
interface Gap {                 // an open question in needs_you
  field_id: string;
  label?: string; display_label?: string;
  type?: string;                // see widget rules below
  options?: { label?: string; value?: string }[]; // empty values dropped
  required?: boolean;
  why?: string;                 // shown under the field; hidden per-field if every gap has the same `why`
}
```
**Answer row rendering (SubmissionRecord)** [observed]:
- File rows: "Attached" + check icon, or "Not attached".
- Value present → the value; no value and `needs_human` → "Waiting on you" (with dot); otherwise "—".
- The provenance label goes under the value. It is skipped for file rows and for pending human rows.
- `unconfirmed` → "Worth checking before this goes out."
- Rows are **grouped** into sections, in this order:
  1. **Documents:** type `file` / `upload`.
  2. **Self-identification:** label matches `/\bgender\b|\bsex\b|\brace\b|ethnic|hispanic|latino|veteran|disabilit|lgbtq|\bself[- ]?identif/i`.
  3. **Personal Information:** label matches `/\b(first|last|full|preferred)?\s*name\b|\bemail\b|\bphone\b|\bmobile\b|\btelephone\b|linkedin|website|portfolio|github|\blocation\b|\bcity\b|\bcountry\b|\baddress\b|\bpronoun/i`.
  4. **Questions:** everything else.
  Empty groups are hidden. Groups are listed as Personal Information, Documents, Questions, Self-identification.

**Gap widget rules (AnswerForm)** [observed]:
| Condition (checked in order) | Widget |
|---|---|
| type ∈ `file, upload, attachment` | FileAnswer (3.4.6) |
| 2–3 options, every label ≤ 24 chars | radio-style button group (2 or 3 columns; click again to clear) |
| > 10 options | searchable combobox (placeholder "Search or select an answer", empty "No matching answer", substring filter) |
| 1–10 options | listbox select, placeholder "Select an answer" |
| type ∈ `boolean, bool, checkbox, yes_no` | Yes / No button group (values "Yes"/"No") |
| type ∈ `textarea, long_text, paragraph, essay` | 4-row textarea, "Type your answer" |
| type `number` | number input (`inputmode=decimal`) |
| type `date` | date input |
| else | text input, "Type your answer" |
Required label suffix " *" (visible) + " (required)" (screen reader).

### 2.4 Saved answer (`/autoapply-saved-answers`) [observed]
```ts
interface SavedAnswer {
  answer_key: string;           // id; used for PUT and DELETE
  question: string;             // shown with first letter upper-cased
  value: string | string[];     // arrays edited as comma-separated text
  topic?: string | null;        // shown as a small chip
  only_for_one_job?: boolean;   // chip "One job only"
}
```

### 2.5 Inbox connection (`/autoapply-mail`) [observed]
```ts
interface InboxState {
  connection_status: "absent" | "active" | "unverified";
  provider?: "gmail" | "outlook";
  address?: string;
  providers: ("gmail" | "outlook")[];  // which buttons to show; default ["gmail","outlook"]
  available: boolean;                  // workspace-level switch; false + absent → "not switched on" notice
}
```
Provider labels: `gmail → "Gmail"`, `outlook → "Outlook"`. [observed]

### 2.6 Board password (`/autoapply-board-password`) [observed]
```ts
GET  → { saved: boolean }
PUT  ← { password: string }   // 8–128 chars
POST /reveal ← {} → { password: string }
DELETE
```
Stored encrypted server-side ("Password saved · stored encrypted"). [observed]

### 2.7 Quota (returned with the application list) [observed]
```ts
interface AutoApplyQuota {
  remaining: number;            // left in this period
  limit: number;                // plan allowance
  purchased_remaining: number;  // top-up credits left
  free: boolean;                // free plan (one-time allowance)
  plan_name?: string | null;
}
```
Line text (`AutoApplyBoard`): 
- free: `"{remaining} of {limit} free auto-applies left{, plus N top-up(s)}"`
- paid: `"{remaining} of {limit} auto-applies left this month{ on {plan_name}}{, plus N top-up(s)}"`
- `", plus 1 top-up"` / `", plus {n} top-ups"`; omitted when `purchased_remaining` is 0.
- An **Upgrade** button appears when `remaining <= 0 && purchased_remaining <= 0`; it opens the upgrade dialog.

### 2.8 Counts / buckets [observed]
```ts
counts: { total: number; buckets: { all, submitted, in_flight, needs_you, failed, skipped: number } }
```
Bucket mapping to statuses [inferred]: `submitted` = submitted (+test_completed?); `in_flight` = queued, planning, running, team_applying; `needs_you` = ready, needs_input, waiting_otp; `failed` = failed, blocked (retryable or not); `skipped` = ended with `outcome.code` in `not_for_you | job_expired | already_applied` (and `cancelled`?).

### 2.9 Client-side apply state (per job, in the matches grid) [observed]
```ts
interface ApplyState {
  phase: "steps" | "flowing" | "dissolving" | "pending" | "started" | "submitted" | "failed";
  step: number;                 // 0..2 during "steps"
  stage: string | null;         // human label from stage map
  error: string | null;         // failure title (with trailing ".")
  errorCode?: string | null;
  applicationId: string | null;
  status: ApplicationStatus | null;
}
```
Seeding from a job row that already has `application_id` / `application_status` (`52013.Z4`): phase = map(status) (see 4.2), step = 2.

### 2.10 Job fields used by this area [observed]
`job_id, match_id, match_status ("saved"|"seen"|"dismissed"|"tailored"|"applied"|null), match_score, title, company_name, company_domain, apply_url, canonical_url, ats_vendor, jd_text, jd_html, locations[{raw,city,…}], remote_mode ("remote"|"hybrid"|"onsite"), salary_min_minor, salary_max_minor, salary_currency, salary_interval, tailored_at, tailored_resume_id, tracker_job_id, application_id, application_status, skills, skills_required, skills_preferred, years_min, years_max, seniority, employment_type, education_level, industry, offers_sponsorship, requires_work_auth, requires_clearance, extras`.

Session cache before opening an application [observed, module 11458]: on Apply, the job is written to `sessionStorage["ru:autoapply:job:{job_id}"] = {job_id,title,company_name,company_domain,jd_text,jd_html,apply_url,canonical_url,locations,remote_mode,at}`; if the JD is shorter than 10 chars it first fetches `GET /job-autopilot/job-detail?job_id={id}&why=false`. The application page reads it for 2 minutes (`at` older than 120 000 ms is discarded), so the job description shows instantly.

---

## 3. Screens

Design tokens used across this area [observed, `css/*`]:
| Tone | Pill background / text | Dot |
|---|---|---|
| ok | `rgb(226 246 238)` / `rgb(14 138 95)` | ok-600 |
| warn | `rgb(255 251 235)` / `rgb(151 60 0)` | `rgb(225 113 0)` |
| err | `rgb(252 232 236)` / `rgb(199 48 74)` | err-600 |
| info | `rgb(228 237 255)` / `rgb(0 86 255)` | info-600 |
| pause | `rgb(237 238 241)` / `rgb(91 95 107)` | pause-600 |
| you | `rgb(24 24 27)` bg / white text | white |

Brand violet `rgb(73 0 255)`; autopilot tint `rgb(237 232 255)`, tint-soft `rgb(246 243 255)`, page bg `rgb(247 247 250)`, primary text `rgb(16 16 17)`, secondary text `rgb(96 98 102)`, muted `rgb(138 141 147)`, border `rgb(231 231 236)`, strong border `rgb(216 216 224)`. [observed]

Design rules from the in-app design gallery (`ui/DesignGallery.tsx`, dev only) [observed copy]:
- "Status colour is semantic and exclusive — green only ever means submitted."
- "Violet is for autopilot and primary action only. Never for status."
- "Never a bare centred spinner — skeletons match final layout."
- "Every destructive or irreversible control gets a stated consequence next to it."
- "No bare percentages in the UI — always band + number."
- "Motion under 200ms; no autopilot 'thinking' animations that imply more work than happened."
- Sheet: "Focus is trapped, Escape closes, the page behind cannot scroll." "220ms entrance; reduced motion drops the slide and keeps the fade."
- Type scale: Display 26/700/−2.5%; Section 18/600/−1.5%; Card title 15/600; Body 14/400/1.45; Secondary 12.5/400; Micro 11.5/400; Eyebrow 10.5/600/+10%/uppercase.

**Status pill** (`ApplyStatusPill`) [observed]: rounded-full, `px 10 py 4`, 11.5px semibold, 5px dot; label swap animates (`animate-ap-swap`) when label changes after first render. Resume-source pill: tone ok, "Tailored" or "Original".

### 3.1 Apply entry points

#### 3.1.1 Job card in the matches grid (JobGridCard) [observed]
Footer row: company logo, company name, **Save/Saved**, **Pass**, and the apply control:
| Condition | Control | Label |
|---|---|---|
| Auto-Apply off, has URL | external link | "Apply" (opens `apply_url || canonical_url`, calls job-applied) |
| No URL | button opens detail | "View" |
| phase `steps` | dark button, disabled, `aria-label="Starting"` | "…" / "Starting" |
| in flight (`flowing`, `dissolving`, `pending`, `started`, `submitted`, or failed without local state) and an application id exists | info-tinted button → opens application | "View" + arrow |
| in flight, no id, phase started/submitted | disabled info button | "Applied" |
| in flight, no id, other | disabled info button | "Pending" |
| idle | dark button | "Apply" |

Overlay on the card while the apply starts [observed]:
- `flowing`: full-card violet overlay; progress bar animates from 0% to 100%; check icon; title "Application started"; subtitle "Agent is applying on your behalf". Lasts 1 400 ms.
- `dissolving`: overlay fades out over 450 ms (`opacity-0`), no pointer events.
- `failed`: white overlay with the error title in err colour; buttons "View →" (only if an application id exists) and "Dismiss" (removes local state only).

#### 3.1.2 Job detail panel (sheet from the grid, `JobDetailPanel`) [observed]
Aside actions: **Tailor my resume** / **Tailor again** (if `tailored_at`), then:
- Auto-Apply off: outline link "Apply on company site" + external icon.
- Auto-Apply on: outline button — "Applying…" while phase is steps/flowing/dissolving (disabled); "View application" when an application id is known (from props, from `GET /autopilot-apply/applications/by-jobs?job_ids={id}`, or `job.application_id`); otherwise "Apply". Next to it an icon link (`aria-label="Open the original posting on the company site"`, `title="Open the original posting"`).
- Then **Save/Saved** and **Not for me**.
- Status line under the button (older dictionary version) [observed copy]: "Auto-Apply needs you to answer something first." / "Auto-Apply is filling this application now." / "Auto-Apply already submitted this application."
- If tailored: "Resume tailored {date} · Open resume (→ /resume-builder/{tailored_resume_id}) · In your tracker".
- Footer: "Indexed from the employer's own careers site ({ATS vendor}) · original posting".

#### 3.1.3 Apply errors at start (toasts) [observed]
- Already applied → toast "You've already applied to this job"; state becomes `pending` with the existing application id.
- Quota exhausted → no card state; opens the upgrade dialog with reason text `message || "You've used your auto-applies. Upgrade to keep applying."`.
- Other `status:false` → card shows failed overlay with `message || "This application could not be started."`.
- Network error → "Couldn't start this application."
- Tailor failure → "Couldn't start tailoring your resume."

### 3.2 Jobs hub tab "Auto Apply" [observed]
- Tabs header "Jobs" with tablist (`aria-label="Jobs sections"`): **Recommended**, **Tracker**, **Auto Apply**. Arrow keys move between tabs.
- Count badge on Auto Apply = `counts.total` from the board; screen-reader text "{count} applications".
- Optimistic counter: +1 when an Apply starts, −1 if the start fails; re-synced from the server 8 s after the last bump; cached per user for 60 s.
- Changing tab clears `job, prefs, id, bucket, q` query params.

### 3.3 AutoApplyBoard (list of applications) [observed]
Layout, top to bottom:
1. **Quota line** (secondary text) + **Upgrade** button when fully used (see 2.7).
2. Loading: 6 skeleton rows ("activity-row" variant).
3. First-time empty (no rows, no filter, no search, no error): empty state — title "No applications yet." body "Hit Apply on any job and it will run here — you will see it being matched, filled and sent without leaving the page."
4. **Filter bar**:
   - Segmented chips (`role="group" aria-label="Filter applications"`): **All, Submitted, In flight, Needs you, Failed, Skipped**, each with its count from `counts.buckets`. Active chip: dark fill, white text.
   - Search box: label "Search company", `type=search`, placeholder "Search company…", max 100 chars, 300 ms debounce, clear button `aria-label="Clear search"`.
   - Both are mirrored to the URL (`bucket` omitted when `all`; `q`).
5. **Column header** (eyebrow, hidden on mobile): Company · Resume · Status · Applied.
6. **Rows** (`aria-live="polite"`): whole row is a link to `/dashboard/auto-apply/{id}` (screen-reader text "{job_title|Application} at {company_name|this company}"). Cells: company logo (md); company name (card title) over job title (secondary); resume pill (Tailored/Original); status pill; relative time of `finished_at || started_at || queued_at || created_at`; chevron.
   - Relative time: <1 min "just now"; <60 min "{n} min ago"; <24 h "{n}h ago"; else locale date. [observed]
7. Empty after filtering: title "No applications match." body "Nothing here matches "{search}". Try another company or role." (with search) or "Nothing in this tab right now." (without).
8. Load error: "Couldn't load these applications." / "Check your connection and try again." / button "Try again".
9. Infinite scroll sentinel; "Loading more…" while fetching pages of 25.
- Older version (strings only) opened a right-hand **SubmissionDetailsSheet** ("Submission details") from the row instead of navigating, with "Previous application · {i} of {n} · Next application" and "View job posting". Our rebuild should navigate to the detail page (current behaviour) but the sheet copy is listed in 3.5.

Data loading and refresh rules [observed]:
- First page: `GET /autopilot-apply/applications?limit=25&offset=0` (shared module-level cache; also feeds the tab badge).
- Filtered pages: `GET /autopilot-apply/applications?limit=25&offset={n}&bucket={b}&q={q}`.
- Back-navigation cache: when a row is clicked (plain left click), the current rows, totals, buckets, offset and `scrollY` are kept for 30 min and restored with scroll position.
- Soft refresh on window focus and on becoming visible: re-fetch `limit=min(100,max(25,rows))` from offset 0 and merge (dedupe by `id`).
- **Live polling** of in-flight rows: interval = min over rows of
  - not active (terminal or waiting) → no polling;
  - `queued`: age (from `queued_at||created_at`) > 30 min → stop; > 5 min → 30 s; else 10 s;
  - any other active status → 10 s.
  Each tick: `GET /autopilot-apply/applications/by-jobs?job_ids={≤200 ids}`; for rows whose `application_status` differs, fetch `GET /autopilot-apply/applications/{id}` and merge (keep old `resume_source` if missing); then refresh counts with a `limit=1` call. Polling pauses while the tab is hidden.

### 3.4 Application page — `/dashboard/auto-apply/{id}` (ApplicationFlow) [observed, v2]
Route: the page is `app/[locale]/dashboard/[tab]/[id]`. `tab` must be `auto-apply` (or `mock-interview` / `resumeup-gpt`, both unrelated); anything else gives a 404. If the user's `menu_json` has no `apply_agent` item, the page redirects to `/dashboard/jobs`. If the account fails to load: "We couldn't load your account just now." + **Try again**. The shell is the dashboard sidebar (collapsed, active card "jobs"), and the main area holds the flow. [observed]

**Layout** [observed]:
- **Header row:**
  - Company logo (sm).
  - `h1` = `application.job_title || job.title || "Application"`.
  - Company line = `company_name || "Unknown company"`.
  - Link "Job posting" (`aria-label="View job posting"`, opens `apply_url`). When the shell provides an actions slot, a pill "View job posting" goes in the top bar instead.
  - A skeleton is shown while loading.
- **Left column — the details panel (`eh`)** with a tab strip (`role=tablist`, `aria-label="Application details"`, sliding indicator). The tabs are:
  - **Job:** always. JobPanel in column variant, heading "Job description", JD HTML or paragraphs, empty text "The employer did not publish a description here. Open the posting for details.".
  - **Resume:** always. Tab id `progress` while tailoring, `resume` once the run reaches the record stage. It holds the TailorStage summary (3.4.2) with a **View resume** / **Back** toggle; hover or focus on that toggle pre-fetches the resume.
  - **Form:** from the applying stage on. Shows ApplicationPipe (3.4.1).
  - **Cover:** record stage only, and only if a file answer's label or field_id contains "cover" or "motivation". Shows the file name, "Attached to this application" and `why`. With no such answer: "No cover letter" / "This form did not ask for one."
  - Default tab: `progress` during tailoring, otherwise `form`.
- **Right column — the main stage**, by page stage:

| Page stage | When | Shows |
|---|---|---|
| `loading` | initial / after retry | skeleton card |
| `error` | detail fetch returned null or threw | EmptyState "We couldn't open this." + body = message ("We couldn't reach the server to open this application. Check your connection and try again." / "Something went wrong opening this application.") or "Go back to Auto-Apply and try again." + **Try again** (reloads) |
| `tailoring` + `paused` | `application.paused` and not started | "Auto-apply is paused" / "Your application is saved and will start automatically as soon as auto-apply is switched back on." / "Nothing has been sent." (re-checks every 15 s; reloads when unpaused) |
| `tailoring` + error | tailoring follow failed | "We couldn't tailor your resume" / {error} / "Your application is unaffected — nothing has been sent." |
| `tailoring` | following `tailor_task_id` | TailorStage hero: "Optimizing your resume", live note = last step label (trailing dots stripped) + "…", 4-segment progress = min(floor(steps/3),3), background copy "This takes about a minute. You can leave this page — your resume keeps tailoring in the background." |
| `tailored` | tailoring done, run not started yet | TailoredResume preview with caption "Your resume for {company} is ready and saved in your resumes" and status "Starting your application…" (no button; the backend starts the run) |
| `applying` | status active (queued/planning/running) | ProgressStage (3.4.4) |
| `record` | terminal or waiting (ready, needs_input, waiting_otp, team_applying, submitted…) | failed-like → FailureStage (+ SubmissionRecord below if any answers); else → SubmissionRecord (with the AnswerForm / code card inside) |
| View resume toggled (applying/record, not on Form tab) | — | TailoredResume (if a tailored `resume_id` is known) else OriginalResume |

Header resume line in the Resume tab title: "Optimizing your resume for {company|this role}" (tailoring) / "Resume tailored for {company|this role}" / "Using your original resume". [observed]

**Page data flow** [observed]:
1. `GET /autopilot-apply/applications/{id}` (memoised per id + reload counter).
2. Job: `sessionStorage` cache (`ru:autoapply:job:{job_id}`, 2 min) or `GET /job-autopilot/job-detail?job_id=…&why=false`.
3. If terminal → stage `record`. If already started (`start_requested || started_at || status !== "queued"`) → `applying` when active, else `record`. If `paused` → paused notice loop. Otherwise → stage `tailoring`: follow `tailor_task_id` (4.12); on success set the resume id and stage `tailored`. Then poll the detail every 4 s for the first 4 min, then every 10 s, until `paused` or started → `applying` / `record`.
4. While `applying`: `GET …/{id}/status` every 3 s (30 s when the tab is hidden). The page merges `status, stage, live_url`. When status leaves the active set, it reloads the full detail and switches to `record`. While `record`: full detail every 30 s; if it becomes active again → `applying`. Focus or visibility change triggers an immediate poll.
5. Tailored resume id = `application.resume_id` when `resume_source === "tailored"`, else `job.tailored_resume_id` when `resume_source` is empty.
6. Inbox OAuth return (`?inbox_return=1`): `POST /autoapply-mail/settle {}`. On success, toast "Gmail connected. We'll read the code for you." (or the server message). On failure, toast "We couldn't confirm the connection. Try connecting again.". Then reload the detail immediately and again after 6 s.

#### 3.4.1 ApplicationPipe (the step list, Form tab) [observed, module 57817]
- Header (`h3` "Application flow") + subtitle + status pill (2.1 display rules).
- **FLOW_STEPS = 6** (indexes 0–5):
| # | Title while current & live | Title otherwise | Detail |
|---|---|---|---|
| 0 | Application started | Application started | — |
| 1 | Tailoring your resume | Resume tailored for {company} / Resume tailored for this role (`resume_source=tailored`) · No resume attached (`none`) · Using your original resume (`original` or page used original) · Resume ready | — |
| 2 | Opening the application | Opened the application | — |
| 3 | Reading the form | Read the form | "{fields} questions" (if fields) |
| 4 | Filling your details | Filled your details | "{answered} of {fields} answered" |
| 5 | Submitting | Submit and confirm / Submitted to {company} / Submitted | "Counted as sent only when the job site confirms it." / when done: "The job site confirmed it:" + blockquote "“{board_message}”" or "Sent to the employer." |
`fields/answered` come from `detail.summary` or `application.plan_summary`.
- **Current step `at` and kind:**
  - Fixed statuses: `submitted` → (5, done); `test_completed` → (5, info); `ready` → (5, you); `team_applying` → (4, live).
  - Otherwise `at` comes from, in priority order:
    1. `failed_step.code`: `tailoring_started` → 1, else 2 + stageIndex(status, code).
    2. `outcome.failure_phase`, via the map {setup:2, open_posting:2, sign_in:2, verification:2, fill_form:4, upload:4, questions:4, submit:5}.
    3. `stage === "tailoring_started"` → 1.
    4. Otherwise 2 + stageIndex(status, stage).
  - Kind for failed/blocked follows the display tone: ok→ok, pause→stop, warn→warn, else err. Cancelled → stop; needs_input / waiting_otp → you; anything else → live.
- **stageIndex(status, stage)** returns 0–3, for the labels ["Opening the application", "Reading the form", "Filling your details", "Submitting"]:
  - Exact stage keys:
    - 0: apply_clicked, tailoring_*, resume_saved, queued, browser_started
    - 1: understanding_form, navigating
    - 2: filling_form, next_page, needs_user
    - 3: submitting
  - Otherwise, substring match on free-text stages:
    - 0: "waiting for a worker", "opening the application"
    - 1: "reading this employer's form", "reading the form", "deciding your answers"
    - 2: "filling the form", "attaching", "uploading", "waiting for your answers"
    - 3: "waiting for a verification code", "waiting for your review", "submitting"
  - Otherwise by status: waiting_otp 3, running 2, planning 1, else 0.
- **Overrides at the current step:**
  - failed/blocked: title = `display.label || catalogue title`; detail = `display.message || (preferDetail ? catalogue detail : error_message || catalogue detail)`.
  - cancelled: "Cancelled" / "You withdrew this application.".
  - needs_input: "Waiting on you" / "1 question only you can answer — it's on the right." / "{n} questions only you can answer — they're on the right." / "A few questions only you can answer — they're on the right.".
  - waiting_otp: "Waiting for a verification code" / "Enter the code this employer emailed you to carry on.".
  - test_completed: "Filled end to end in test mode" / "The final submit was withheld, so nothing was sent.".
  - team_applying: title "You'll be informed once the application is submitted.".
- **Subtitle:**
  - done: "All 6 steps done"
  - ok: "Already applied on the job site"
  - info: "Filled end to end · nothing was sent"
  - live: "Step {at+1} of 6"
  - you: "Your turn · step {n} of 6"
  - warn and not failed-like: "Paused at step {n} of 6"
  - else: "Stopped at step {n} of 6"
- **Step dots:** done/ok/info = green check; err = ✕; stop = pause icon; you = dark dot with icon; warn = "!"; live = pulsing blue ring; pending = number.
- **Connector:** to a live step it is an animated dashed blue line (`repeating-linear-gradient(180deg,#0056FF 0 8px,#9DBBFF 8px 16px)`). The current step's body is a tinted rounded card.
- **Footer:** while live (and not team_applying), "You can close this page. We'll keep applying for you in the background."

#### 3.4.2 TailorStage [observed, module 41024]
- **Summary card (Resume tab):**
  - Icon state: grey = original, violet = tailoring, green = tailored.
  - Eyebrow "Resume" + chip "Original resume" / "Tailoring" (pulsing) / "Tailored".
  - Title = the resume line above.
  - Footer: "Saved in your resumes" or "The resume on your profile", plus the View resume toggle.
- **After tailoring** (no steps):
  - Footer "Tailored for this role · saved in your resumes" or "Tailoring skipped · your profile's resume goes out".
  - A list titled "What we did" or "What goes out":
    - Tailored: "Read the job posting — Picked out the skills and keywords this role asks for." / "Matched your experience to the role — Reworded your sections around what the job needs." / "Sharpened your bullet points — Clearer impact and stronger action verbs." / "Checked keywords and recruiter fit — Reads well for recruiters and applicant tracking systems."
    - Original: "Your resume, as it is — The resume on your profile is attached unchanged." / "Answers from your profile — Form questions are filled from your profile and saved answers." / "Kept with this application — Open it any time with View resume."
- **Live, grouped view:** steps are grouped into 4 phases by `kind`: status→read, section→match, refine→sharpen, check→check.
  - Phase labels: "Reading the job posting" / "Matching your experience to the role" / "Sharpening your bullet points" / "Checking keywords and recruiter fit".
  - Phase details:
    - match: "Working on {x}" or "{n} section(s) tailored: {a, b, c +k more}"
    - sharpen: "Improving {x}" or "{n} bullet(s) strengthened"
    - check: "Running {…}" or "Passed {…}"
    - read: the latest status message while running
  - The verbs Extracted/Tailored/Translated/Strengthened/Checked/Completed are stripped from step labels.
  - Empty → "Starting…". `<details>` "See every step ({n})" / "Hide steps" lists the raw steps.
- **On the page** (`tailorFlat`) the raw steps are listed directly.
- **Hero (main stage):** "Optimizing your resume"; "Analyzing the role at {company}…" / "Analyzing job requirements…" or live note + "…"; progressbar 1–4 (`aria-label="Tailoring progress"`); the two "This takes about a minute…" lines (`background` chooses the "you can leave" variant).
- "Skip & use original resume" / "You can review it the moment it's done." exists in the sidebar, but the page passes no handler, so the button never renders in this build. [observed]

#### 3.4.3 TailoredResume / OriginalResume / PdfSheets / ResumeDownloadButton [observed]
- **TailoredResume** renders the builder resume in an iframe: `/resume-download/{resume_id}?isPrintMode=print`.
  - Scaled to the column width (base width 794 px; height ≥ 1123).
  - Injected CSS makes each `.resume` page a rounded, shadowed sheet with a 20 px gap.
  - Falls back after 20 s.
  - Caption "Your resume for {company} is ready and saved in your resumes"; `starting` variant shows "Starting your application…".
  - Download = ResumeDownloadButton.
- **ResumeDownloadButton** calls `GET /api/download?resume_id={id}&selected_size=A4` (header `token: <supabase access token>`).
  - Requires a PDF content-type.
  - File name `"{Company stripped of punctuation} - Resume.pdf"` (company fallback "Resume").
  - States: Download → "Preparing…" → "Downloaded" (10 s) / "Couldn't download, try again" (5 s).
- **OriginalResume** fetches `GET /autopilot-apply/documents/resume?application_id={id}` → `{ resume_id?, url?, download_url?, document_name?, content_type?, pinned?: boolean, profile?: boolean, has_document? }`.
  - `pinned` = the file is fixed to this application ("Resume used for this application: {name}"); otherwise "Resume this application will use: {name}"; "Your resume on file".
  - Cache 10 min; only 15 s when `pinned === false` or `profile === true`.
  - With `resume_id` and no `url` → rendered like TailoredResume.
  - PDF (`content_type` pdf or `.pdf` name/url) → bytes from Next route `GET /api/autopilot-apply/documents/resume/file?application_id={id}` (same-origin cookie), drawn with pdf.js (PdfSheets, width ≤ 794).
  - Download link = `download_url || url`.
  - Error and empty copy as listed in v1 (e.g. "No resume is on your profile yet.").
- **Pre-fetch:** hovering "View resume" warms the document, the file and pdf.js.

#### 3.4.4 ProgressStage [observed, module 90546]
- Title: "Waiting for a verification code" (waiting_otp) or "Submitting web application".
- Line: stage label + "…". Falls back to "Sent to the employer" / "Filled end to end in test mode" / "Cancelled" / "Queued" / "Matching your profile to this form" (planning) / "Filling the form" (running) / "Working on your application".
- 4-segment progressbar (`aria-label` = current step name).
- **Watch it live:** an `<a target=_blank>` to `application.live_url`, rendered only when it starts with `https://`. It is a live view of the worker's browser session. There is no screenshot feature.

#### 3.4.5 AnswerForm [observed, module 52179 `P`]
- Rendered inside SubmissionRecord when `status === "needs_input"` and `needs_you.length > 0`.
- Title "Waiting on you"; intro "Only you can answer these — nothing we hold covers them. Answer them and this application carries on by itself."
- Header shows "{answered} of {total} answered" and a progressbar (dark; green at 100 %, minimum width 4 %).
- Numbered list, one gap per row; a row's number turns into a green check once answered. Widgets follow 2.3.
- Footer:
  - Text: "Waiting for your file to finish uploading…" / "1 required question left. Answer it and this application goes out." / "{n} required questions left. Answer them and this application goes out." / "This sends the application. We remember these answers, so the next form asking the same thing never stops for you."
  - Button: "Submitting…" / "Answer to continue" (required left) / **Submit application →**.
  - The button is disabled while saving, while an upload is running, or when nothing is answered.
- **Submit:** only the answered gaps are sent. A file gap sends `{field_id, document_id}`; anything else sends `{field_id, value: trimmed string}`. Optional questions can be left out.
- Call `POST /autopilot-apply/applications/{id}/answers {answers:[…]}`.
  - Error message "We couldn't save those answers."
  - On success show `data.message` (if any), then reload the detail.

#### 3.4.6 FileAnswer [observed, module 52179 `A`]
- Hidden `<input type=file accept=".pdf,.doc,.docx">`.
- Allowed MIME types: `application/pdf`, `application/msword`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`. Otherwise "Boards accept a PDF or a Word document.".
- Max **10 MB** (`0xA00000`). Otherwise "That file is over 10 MB — boards reject it at that size.".
- **Upload** goes through the app's generic external-document API:
  1. `POST /upload-external-document {uniqueId, fileName, fileType, base64Document (data URL)}` → `{success, url}`.
  2. `POST /external_document/create {user_id, document_name, document_url}` → id from `data.id | document.id | id`.
  - Errors: "The upload did not complete." / "We could not save that document." / "We could not read that file." / "We could not upload that file.".
- The resulting `document_id` is sent with the answer.
- UI: "Upload a file" / "PDF or Word document" / "Uploading…" → "{file name}" or "File attached" · "Uploaded" · **Replace**; note "We will attach this, and use it on your next application too."

#### 3.4.7 Verification code (waiting_otp) [observed, module 52179]
- Card: "Enter the code this employer emailed you" / "They sent a verification code to finish this application. Paste it here and we will carry on."
- Input: `inputmode=numeric`, `autocomplete=one-time-code`, `maxlength=12`, placeholder `123456`. Enter submits.
- Button **Submit code →** / "Sending…"; disabled when the code is under 3 chars.
- Call `POST /autopilot-apply/applications/{id}/verification {code}`.
  - Error "We couldn't send that code."
  - On success clear the input, show `data.message`, reload.
- **ConnectInboxForCode** below the card (`offerInbox`). Its offer state comes from `GET /autoapply-mail`:
  - `active` → "connected": "Your Gmail ({address}) is connected, but we couldn't find this code in it. Paste it above and we will carry on."
  - `available` and providers include gmail → "offer": "Or let us read it for you." **Connect Gmail** / "Opening Google…" + the two explanation lines. Clicking calls `POST /autoapply-mail/connect {provider:"gmail", redirect_url, consented:true}`.
    - `redirect_url` = the current URL forced to `…/dashboard/auto-apply/{id}`, with the hash removed and `inbox_return=1` added.
    - The click itself counts as consent (the explanation line is the consent text).
  - Otherwise → hidden.

#### 3.4.8 Ready to send [observed — but no send action in this build]
- `status === "ready"` puts the pipe at step 6 with kind "you" ("Your turn · step 6 of 6") and the status pill "Ready to send".
- The captured SubmissionRecord renders **no** send button and calls no approve endpoint. The "Ready to send / Send application / Submit" copy exists only in older dictionary entries (ApplyStatusCard, SubmissionDetailsSheet).
- Conclusion: in the shipped build, `ready` is display-only, and approval happens elsewhere or is not exposed yet. The rebuild must add the action (see 5.2).

#### 3.4.9 ApplyStatusCard [copy only — older version; not used by the captured page]
(table unchanged from v1)
| State | Title | Body |
|---|---|---|
| submitted | Submitted successfully | This application was sent to the employer. |
| test_completed | Filled end to end in test mode | The final submit was withheld, so nothing was sent. (+ Submit) |
| needs_input | Needs you for a few answers | Answer the questions on the right and this application carries on by itself. |
| waiting_otp | Waiting for a verification code | Enter the code this employer emailed you to carry on. |
| ready | Ready to send | Every question is answered. Review it and send it. (+ Submit / Submitting…) |
| failed / blocked | This application didn't go out | (failure detail) |
| cancelled | Cancelled | You withdrew this application. |

#### 3.4.10 FailureStage [observed, module 91885]
Shown in `record` when status ∈ {failed, blocked, cancelled}.
- **Props from the application:** `error_code`, `error_message`, `display`, `outcome`, `site` (hostname of `apply_url`), company, domain, role.
- **Content:**
  - Title = `display.label || catalogue title`.
  - Body = `display.message || (preferDetail ? detail : error_message || detail)`.
- **Card illustration:** company logo, role (fallback "Application form") and company (fallback "This employer") over three mock form lines.
  - The first line "shakes" in err or warn colour (warn palette when tone is warn).
  - A "soft" failure (display tone pause, or code ∈ {already_applied, daily_cap, quota_exhausted, job_gone}) shows a neutral icon instead.
- If `outcome.code` ∈ {job_expired, not_for_you, already_applied}, the card is EndedCard (3.4.11) and **no actions** are shown.
- **Actions:**
  - **Try again** / "Starting…", only if retryable (`status==="failed"`, outcome not ended, `retryable !== false`). Calls `POST /autopilot-apply/applications/{id}/retry {}`.
    - Failure (`!success` or `data.status===false`) → notice with `data.message || message || "We could not retry this application."`. If `data.error_code === "quota_exhausted"`, the upgrade dialog opens and the notice gets a **See plans** button.
    - Success → reset and reload the whole flow (it starts again from tailoring).
  - `profile` → link **Complete your profile** (`/dashboard/profile`).
  - `resume` → link **Add a resume** (`/dashboard/resumes`).
  - `upgrade` → **See plans** (opens the upgrade dialog).
  - The `open-posting` action has **no button** in this build. The "View job posting" link sits in the header. The "I've applied / Marked as applied" copy is dictionary-only.

#### 3.4.11 EndedCard [observed, module 91885 `z`]
- Kind from `outcome.code`:
  - `job_expired`: dimmed logo, three grey lines, "No longer accepting applications".
  - `already_applied`: green icon, three filled lines, "Already applied on {site}" / "Already applied on the job site".
  - `not_for_you`: "This job requires" → one requirement row (icon, label, need, ✕) chosen by `outcome.reason`, then "Based on your Auto-Apply profile." and the verdict "Not a match for your profile".
- Reason table:
  | `outcome.reason` | Label | Need |
  |---|---|---|
  | location_mismatch | Location | Only open to candidates in another location |
  | phone_country_not_accepted | Phone number | A phone number from another country |
  | work_authorization_required | Work authorization | Authorization your profile doesn't show |
  | visa_sponsorship_required | Visa sponsorship | Doesn't sponsor visas |
  | experience_required | Experience | More experience than your profile shows |
  | education_required | Education | A degree your profile doesn't show |
  | knockout_question | Screening questions | Minimum answers on the application |
  | (other) | Requirements | Something this job asks for that your profile doesn't show |
- Header lines: role (fallback "Application form") and company (fallback "This employer").

#### 3.4.12 SubmissionRecord (the receipt) [observed, module 52179 `U`]
Order:
1. **Status line** (hidden on the page via `hideStatusLine`): `display.message` for terminal statuses, else `error_message`, else the stage label, else the status detail. Red when failed-like with `error_message`.
2. **Applied using** = the **email address** sent on the form: the first answer whose type is `email` or whose field_id or label contains "email", and only if the value contains "@". It is **not** the resume.
3. Optional server message (from answers/verification responses).
4. AnswerForm (needs_input) or the verification card (waiting_otp) + ConnectInboxForCode.
5. **Application form** · "{summary.fields ?? answers.length} fields", with grouped rows (2.3). Empty: "Nothing decided yet." / "The form has not been read for this application."
6. Facts `dl`:
   - **Started** = relative time of `queued_at` ("—" if none).
   - **Finished** = relative time of `finished_at`.
   - **From memory** = `summary.from_memory ?? "—"`.
   - **Needed you** = `summary.gaps ?? 0`.
- The board confirmation quote shows in the pipe (3.4.1), not in the record.
- No posted / first-seen / approved timestamps and no screenshots in the captured receipt. Marketing promises posted, first seen, approved and submitted times, so the rebuild should add those rows (see 7).
- Also shown below FailureStage when a failed run has answers.

#### 3.4.13 SubmissionDetailsSheet (legacy side sheet) [copy only]
Title "Submission details"; company (fallback "Unknown company"); pager "Previous application · {i} of {n} · Next application"; "View job posting"; error "We couldn't load this." / "Close this panel and open it again."; then the same SubmissionRecord blocks, the ready-to-send block ("Ready to send." / "Every question is answered. Review the form below, then send it." / **Send application** / "Sending…") and the code card.

### 3.5 Autopilot control room bits that touch Auto-Apply [observed copy]
- **AutopilotNavLabel** (sidebar): "Autopilot" + "New" badge; count suffix "waiting for you" (= applications in needs_you bucket [inferred]).
- **StatusHeader**: "Autopilot is running" / "Autopilot is on — 0 today" / "Paused by you" / "Nothing is running yet"; pills Live / Off / Paused; "Matching runs continuously · last matched {lastMatched}"; "{n} lanes active"; "No new posting cleared your bar in the last 24 hours. That is normal on a high bar."; "New jobs aren't being matched while paused. Resume to keep your matches fresh."; "Today · {n} matches"; buttons **Pause autopilot** / **Resume matching** / **Set up my first lane**.
- **AutopilotStrip**: "Job Autopilot" — "We watch company career pages around the clock and score every new posting against your profile. The best matches land here." / "Paused — we are not scoring new postings until you resume." / "Matched today" / Pause / Resume / "All matches" / "Add a lane" / "This lane" / "& better" / "filters" / "paused" / "Edit lane".
- **LaneRail**: "Lanes · {a} of {n} active" — "A lane is one kind of role you want. Lanes change what gets matched, not how much." — "≈ {range} matches/day at this bar" / "No recent matches at this bar" / "See the jobs" / "Add a lane for another kind of role". Lanes = the "search profiles" of the pricing table (1 / 3 / 10).
- **ActivityFeed** event types (copy): new matches ("Including", "New match · {company}", "Cleared your bar"), near misses ("Scored close to your bar, but below it.", "Scored {band} · {score} — below your bar."), lane created/updated/resumed/paused/deleted, "You paused autopilot — matching stopped.", "You resumed autopilot — matching is back on.", **"Resume tailored for "{job}""**, **"You opened the application for "{job}""**. Header "Activity" + "Live"; filter All / Matched / Skipped; empty "Nothing here yet." — "Every match and every change you make will be listed here, with its reason."; "Show older activity"; "See all activity" → `/dashboard/autopilot/activity` ("Everything autopilot has done, newest first, each row with its reason.").
- Design gallery meter: **"Shared daily budget — All lanes draw from this one budget, best matches first."** with state "Nearly spent". Toggle **"Review before submit — Fill each application, then hold it for you to check and send. Nothing goes out until you do, so they'll pile up if you don't come back."** [observed] These are the two Auto-Apply rules controls (daily cap; approval mode). Their final location (lane editor vs. global settings) is not captured [inferred: global auto-apply settings].

### 3.6 Settings — "Connect your inbox" step (Job preferences modal, step 4 of 4) [observed]
The Job preferences modal (AutopilotOnboardingV2) has steps **01 Roles & level · 02 Work style & location · 03 Skills · 04 Connect your inbox** (nav label of the 4th is "Connect your inbox"; strings also list the section name "Auto-apply settings"). The 4th step's counter badge = (inbox active ? 1 : 0) + (board password saved ? 1 : 0). The step body is three stacked blocks:

#### 3.6.1 Inbox block (`InboxConnect`, module 4056)
- Eyebrow "Auto-Apply"; title **"Let us catch the codes for you"**; body "Some employers send a verification code before they'll show you their form. Connect your inbox and that little errand disappears — the code arrives, we use it, the application carries on."
- Not available (`!available && connection_status==="absent"`): "Inbox linking isn't switched on for this workspace yet. Auto-Apply still works — we'll just ask you for a code on the few employers that send one."
- **Connected** (`active`): "{Gmail|Outlook} is connected — {address}" / "We'll fetch verification codes and links the moment an employer sends one, and you'll never be asked to go looking." / **Disconnect** ("Disconnecting…") / "Disconnecting revokes our access at {provider} as well — not just here."
- **Unverified** banner (`role=status`): "Your inbox is linked, but we can't read it" — "Google has the connection on record and it isn't letting us look for your verification emails. Connect it again below — until then we'll ask you for codes instead of fetching them."
- Privacy panel "A mailbox is a private place, so we treat it like one." with 4 checked bullets: "**Only the emails your applications set off** — matched to that employer, and only from the moment you applied." / "**Read-only.** We can look for a code. We can't send, delete, or reply as you." / "**Nothing is kept.** We take the code, use it, and let the message go. Your mail never lands in our database." / "**Yours to end, any time.** One click here, and the door closes behind us."
- Consent checkbox (`id=inbox-consent`): "I'm happy for ResumeUp to read the verification emails my own applications trigger — and nothing else. I can disconnect whenever I like." (rebrand the product name).
- Buttons per provider: "Connect Gmail" (primary) / "Connect Outlook" (outline); disabled until consent ticked; "Opening…" while starting. Hint "Tick the box above to continue." Error line `role=alert`.
- Skip note: "You can skip this. Auto-Apply still runs — it will simply pause on the handful of employers that ask you to confirm your address, and wait for you."
- OAuth return: page URL gets `inbox_return=1`; on load, if present, call `POST /autoapply-mail/settle {}`, show `message` when `status === false`, remove the param with `history.replaceState`, then reload the state.

#### 3.6.2 Job-site password block (function `L`)
- Title "Job-site password"; body "Sites like Workday ask you to sign in before you can apply. We sign in with your email and this password, and create an account with it where you don't have one yet. If a site already has an account for you with a different password, we'll ask you to reset it there."
- Not saved / changing: password input (`autocomplete=new-password`, placeholder "At least 8 characters", `aria-label="Job-site password"`, maxlength 128, eye toggle "Show password"/"Hide password", Enter saves) + **Save password** ("Saving…") + **Cancel** (only when changing).
- Validation: `< 8` chars → "Use at least 8 characters: most job sites refuse shorter passwords."
- Saved: "Password saved · stored encrypted" + masked `••••••••••` (`aria-live=polite`) + **Reveal** ("Revealing…") / **Hide**, **Change**, **Remove** ("Removing…"). A revealed password auto-hides after **30 s**.
- Messages: "Saved." (ok); errors "Could not save the password." / "Could not show the password."

#### 3.6.3 Saved answers block (function `E`)
- Title "Saved answers"; body "When an application asks something only you can answer, we keep your answer so the next form asking the same thing doesn't stop for you. Correct one if it has changed, or forget it and we'll ask you again."
- Empty: "No saved answers yet."
- List (first **8**; toggle "Show all {n}" / "Show fewer"): question (first letter upper-cased), optional chips `{topic}` and "One job only"; value (arrays joined with ", ").
- Row actions: **Change** → inline input (`aria-label="Answer to: {question}"`, maxlength 2000, autofocus, Enter saves, Escape cancels) + **Save** ("Saving…", disabled when blank) + **Cancel**; **Forget** → inline confirm "Forget this answer?" **Forget** ("Forgetting…") / **Keep**.
- Messages: server `message` or "Answer updated." / "Forgotten."; errors "Could not save the answer." / "Could not forget the answer."

### 3.7 Onboarding steps

#### 3.7.1 ApplyDetailsStep [observed copy]
Title "A few things every application asks." Intro "We filled in what your resume told us. Check it, add the rest once, and we answer these for you on every application. Leave them out and we have to stop mid-application and come back to you." (alt: "Answer these once and we fill them in for you. Leave them out and we have to stop mid-application and come back to you for them.")
Groups and fields (`*` = required):
| Group | Field | Notes / placeholder |
|---|---|---|
| About you — "Every application starts with these, written exactly as they appear here." | First name*, Last name* | |
| | Email* | `you@example.com`; hint "Employers reply to this address."; error "Check this address" |
| | Phone* | `+91 98765 43210`; hint "With the country code."; error "Check this number" |
| | LinkedIn profile | `https://www.linkedin.com/in/your-name`; "Optional, but most forms ask for it." |
| | Date of birth | "Optional. Used only when a form asks for it." |
| Where you live — "Forms ask for these as separate boxes, postal code included." | Street address | `12 MG Road`; "Optional — only some forms ask." |
| | City* | `Hyderabad` |
| | State or province* | `Telangana`; "If your country has none, write your city or region again." (alt version: optional, "Optional where it does not apply.") |
| | Postal code* | `500081` |
| | Country* | `India` |
| What you are paid — "A number here means we never guess and never leave it blank. It is only ever used to answer a form that asks." | Expected salary* = Amount + Currency + period (Per year / Per month) | `1800000` |
| | Current salary ("What you earn now") | `1200000`; "Optional. Some forms ask for it as well as what you expect, and we never answer one with the other. Leave it empty if you are not working." |
| When you could start — "How much notice your current job needs. Pick one, or type your own." | Notice period* | chips Immediately / 15 days / 30 days / 45 days / 60 days / 90 days; free text "Write it in days, weeks or months"; hint "Not working, or free to leave? Choose "Immediately"." (alt: "Either one is enough — whichever you know.", "In days, or in words — "30 days", "2 months", "none".") |
| | Earliest start date | "Optional. Only if you already know the day." / "If you would rather give a date." |
| Moving for work | Would you relocate for the right role?* | yes/no |
| | Anywhere in particular? | "Optional. Leave empty for anywhere." |
Related EmploymentStep (profile): "Which countries are you authorized to work in?" (country multi-select, code `user-profile-employment-information-authorized-countries`, derived to legacy fields `authorized_us`, `authorized_canada`, `authorized_uk` as "Yes"/"No"), "Will you now or in the future require sponsorship for an employment visa?", self-identification: Gender, Ethnicity (multi, with decline), veteran, disability, LGBTQ+ — "Employers ask these for reporting only. "Decline to state" is always an answer." [observed]
These fields are the **profile answer source** for the form filler (profile → field mapping).

#### 3.7.2 InboxStep [observed copy]
Final onboarding step; reuses the Inbox block (3.6.1) with the extra line "This is the last step — connect it or skip it, and your jobs are ready." and wizard buttons "Skip and finish" / "Finish setup" / "Setting up your jobs…".

### 3.8 Upgrade dialog (quota exhausted) [observed]
Opened by setting `dialog.dataset.reason = message` and `showModal()` on the upgrade dialog. Content `UpgradePlanCards` from `GET /api/autoapply-upgrade-options`:
- Current plan line: "{name} · {price} {per month|every N months} · {N auto-applies a month|Unlimited auto-applies}".
- One card per higher plan: name, price, interval, "{n} auto-applies a month", description, button "Upgrade to {plan.name}" (busy state). Error "We couldn't open the payment page. Please try again."
- Carry-over note: "The {n} auto-applies you have left{ on {plan}} are added to your first month on the new plan." (singular variant "The 1 auto-apply you have left…").
- No plans: `blocked:"highest_plan"` → "You're on our highest plan" — "{plan} is the top plan here, so there is no higher one to move to. Your auto-applies renew every 30 days from the day your plan started." Otherwise "This plan can't be changed here" — "… can't be upgraded from this screen. Please contact support and we'll move you to the plan you want."
- Rebuild: always returns `blocked:"highest_plan"` (see 6).

---

## 4. State machines, algorithms, constants

### 4.1 Server application state machine [statuses observed; transitions inferred]
```
            trigger
               │
            queued ──(auto-apply switched off)──► stays queued ("Auto-apply is paused")
               │ worker picks up (priority queue)
            planning  (map profile + saved answers to the scanned form; tailoring runs in parallel)
               │
            running  (browser: open → read form → fill pages)
   ┌───────────┼──────────────┬──────────────┬──────────────────┐
   ▼           ▼              ▼              ▼                  ▼
needs_input  waiting_otp     ready        team_applying       failed / blocked
 (user        (code by      (review mode:  (handed to a        (error_code)
  answers)     user or       user sends)    human, slow)
   │            inbox)          │               │
   └──► running ◄───────────────┘               │
               │                                │
          submitting ──► submitted (board confirmed) ◄┘
               │      └► failed: submit_unconfirmed
               └► test_completed (test mode: final submit withheld) ──(Submit)──► submitting
any non-terminal ──(user withdraws)──► cancelled
failed (retryable) ──(Try again)──► queued
```
Sets [observed, `91026`]:
- Terminal `CM` = {submitted, test_completed, failed, blocked, cancelled}.
- Waiting-on-user `rv` = {ready, needs_input, waiting_otp, team_applying}.
- Active `DG(s)` = s non-empty and not terminal and not waiting.
- "Failed-like" `n3(s)` = s ∈ {failed, blocked, cancelled}.
- "User turn" for tone override = {needs_input, ready, waiting_otp}.
- Ended-not-retryable outcome codes `x` = {not_for_you, job_expired, already_applied}.
- Soft failures that are not errors `59235.vu` = {already_applied, daily_cap, quota_exhausted, job_gone}.

### 4.2 Client apply phase mapping [observed, `52013.d`]
```
phase(status) =
  failed|blocked|cancelled           → "failed"
  submitted|test_completed           → "submitted"
  running|waiting_otp|team_applying  → "started"
  anything else (queued, planning, ready, needs_input, null) → "pending"
```

### 4.3 Stage → label map [observed, `91026.vm`]
`stage` (trimmed; ignored when empty, "submitted" or "failed"; unknown stages shown raw):
| stage | label |
|---|---|
| apply_clicked | Application started |
| tailoring_started | Tailoring your resume |
| tailoring_done | Tailored resume |
| tailoring_skipped | Using your original resume |
| resume_saved | Resume saved |
| queued | Queued |
| browser_started | Applying |
| understanding_form | Applying · Understanding the form |
| navigating | Applying · Understanding the form |
| filling_form | Applying · Filling the form |
| next_page | Applying · Filling the form |
| submitting | Applying · Filling the form |
| needs_user | Needs your answers |
| submitted | Submitted |
| failed | Failed |
Pipe step derivation [observed]: see 3.4.1 (`stageIndex`, `failure_phase` map, `failed_step.code`).

### 4.4 `startApply(job)` algorithm (matches grid / detail panel) [observed, `52013`]
```
gen = ++generation[job_id]; clear timers(job_id)
state[job_id] = {phase:"steps", step:0, ...nulls}
after 250ms: step 1, after another 250ms: step 2 (STEP_MAX = 2)   // pre-animation
r = POST /autopilot-apply/trigger { job_id, match_id? }
  network error → fail(message || "Couldn't start this application.")
  !r.success   → fail(r.message || same)
d = r.data
if d.status === false && d.error_code==="already_applied" && d.application_id:
     state = {phase:"pending", step:2, applicationId}; toast "You've already applied to this job"; onStarted(job,false); stop
if d.status === false && d.error_code==="quota_exhausted":
     remove state; onStarted(job,false); openUpgrade(d.message || "You've used your auto-applies. Upgrade to keep applying."); stop
if d.status === false: fail(d.message || "This application could not be started.", d.application_id, d.error_code)
appId = d.application_id
if appId && !d.tailor_task_id && d.tailoring !== false:
     t = POST /autopilot-apply/tailor { application_id: appId, job_id }
     !t.success || t.data.success === false → fail(t.data.error || t.message || "Couldn't start tailoring your resume.", appId)
onStarted(job,true)
state.applicationId = appId; state.status = d.application_status || "queued"
when step reached 2 and appId: phase "flowing" for 1400 ms → "dissolving" 450 ms → phase(status)
poll(appId)
```
Every async step checks `generation` so a re-click or unmount drops stale results.

Status polling [observed, `52013.w`]:
```
GET /autopilot-apply/applications/{id}/status → data.application {status, stage, error_code}
401/403 (in body.statusCode or HTTP) → stop silently
first time status === "submitted" → onSubmitted(job_id)  (marks job applied in tracker: POST /job-autopilot/job-applied)
failed-like → phase "failed", error = failureTitle(error_code) (with trailing "."), errorCode
else update status + stage label; phase recomputed only while phase ∈ {pending, started, submitted}
stop when status ∈ terminal set or elapsed ≥ 15 min (900 000 ms)
next delay = status ∈ waiting set ? 15 s : elapsed < 2 min ? 2 s : 5 s
```
`dismissApply(job_id)` bumps the generation, clears timers, deletes local state.

### 4.5 Failure catalogue [observed, `59235`] — `error_code → {title, detail, tone, action, preferDetail}`
| error_code | Title | Detail | Tone | Action |
|---|---|---|---|---|
| job_gone | This posting closed | The employer took it down before we could apply. Nothing was sent. | pause | — (preferDetail) |
| no_apply_url | No application link | This posting does not carry a link we can open. | warn | open-posting |
| profile_incomplete | Your profile needs a few details | Essentially every form asks for your name, email and phone, and we could not fill them. | warn | profile |
| resume_missing | No resume to attach | This form asks for a resume and we do not hold one for you. | warn | resume |
| form_not_read | We haven't read this form yet | Nobody has mapped this employer's form, so there was nothing to fill. | err | retry |
| structure_missing | We couldn't read this form | The application form could not be scanned. | err | retry |
| form_unfillable | This form asks for more than we can answer | It requires something no candidate profile can supply, so it cannot be completed automatically. | warn | open-posting |
| road_blocked | We couldn't reach the form | Something stood between the posting and the application form, so we never got to it. | err | retry |
| account_locked | The job board refused the sign-in | This employer's board would not let us in to apply. | err | open-posting |
| signup_refused | The board refused a new account | This employer requires an account and would not let one be created. | err | open-posting |
| verify_timeout | The verification code never arrived | This board wanted to verify your email and the code did not reach us in time. Nothing was sent. | err | retry |
| captcha_challenged | This one needs you to finish it | The employer's site asked for a security check that only a person can complete. Your tailored resume is ready and saved — open the posting and the rest is a couple of clicks. | warn | open-posting (preferDetail) |
| agent_blocked | This one needs you to finish it | The employer's site asked for a check that only a person can complete. Your tailored resume is ready and saved — open the posting and the rest is a couple of clicks. | warn | open-posting (preferDetail) |
| validation_refused | The employer's form rejected our answers | The board refused values we could not correct, so nothing was filed. | err | open-posting |
| worker_lost | The run stopped before it began | Something on our side stopped before a browser was even opened. | err | retry |
| already_applied | You have already applied to this job | There is an application to this role under your name, so we did not send a second one. | pause | — |
| daily_cap | That's today's applications used | You have reached the daily limit you set. This one can go tomorrow. | pause | — |
| quota_exhausted | You've used your auto-applies | Your plan's auto-apply allowance is used up. Upgrade to keep applying. | pause | upgrade |
| submit_unconfirmed | We sent it, and the board never confirmed | We pressed submit and the employer's site did not answer, so we cannot tell you for certain whether it arrived. | warn | open-posting |
| internal | Something went wrong on our side | The run stopped unexpectedly and we cannot tell how far it got, so we have not tried again on our own. | err | open-posting |
| (unknown) | This application didn't go out | It stopped before it could be submitted. | err | — |
`preferDetail` [inferred]: show the detail as the headline body in compact places (card overlay). `failureTitle(code)` appends "." when the title has no trailing period.

Status vs error semantics [inferred]: `blocked` for form_unfillable, account_locked, signup_refused, captcha_challenged, agent_blocked, validation_refused (cannot continue on its own); `failed` for transient ones (form_not_read, structure_missing, road_blocked, verify_timeout, worker_lost, internal, submit_unconfirmed). `daily_cap` keeps the application `queued` until the next day [inferred from "This one can go tomorrow"].

### 4.6 Approval modes [observed copy; mechanics inferred — still not in any captured code]
- **Approve each (default)** — "Review before submit": the worker fills everything and stops in `ready`. The user reviews the SubmissionRecord and presses **Send application** / **Submit**. Marketing: "By default, every application waits for your approval: you see the tailored resume and every answer, and you can edit it, approve it, or skip it." Homepage card actions: **Approve · Edit · Skip**.
- **Approve in advance by rules** — "You can turn on an automatic mode, which approves in advance any application that meets the rules you set. It is off until you turn it on, and you can turn it off anytime." Rules = lanes (roles, locations, salary floor, exclusions, **minimum match quality** band) + the **shared daily budget** ("All lanes draw from this one budget, best matches first"). Gated to Autopilot and above on pricing.
- Implementation [inferred]:
  - Setting `auto_apply.review_before_submit: boolean` (default true) and `auto_apply.enabled: boolean` (global switch; off ⇒ queued runs wait: "Auto-apply is paused").
  - Setting `auto_apply.daily_cap: number` (user-set; `daily_cap` error). Default for Max = 33 (≈1 000/30) if unset.
  - An autopilot scheduler: for each new match whose lane is enabled and whose score clears the lane's bar, in score order, while today's budget remains, call the same trigger path server-side (`source:"autopilot"`). With review on, these land in `ready` ("they'll pile up if you don't come back").
  - A manual Apply click from the grid counts as the user's intent but **still** respects review mode (copy "Ready to send" exists for manual flows). [inferred]
- v2 finding [observed]: the shipped application page has **no** approve/send call, no cancel call, and no settings for review mode, pause or daily cap. The only rule-related signal on an application is `application.paused` (global auto-apply off, which shows the paused notice and polls every 15 s) and the `daily_cap` error code. `ready` is display-only (pipe step 6 "Your turn"). Build the approve action yourself (5.2).

### 4.7 Answer sources and "asking the user" [provenance observed; ordering inferred]
Order of sources when filling a field:
1. **Profile** (personal info, address, salary, notice, relocation, work authorization, EEO answers, experience, education, LinkedIn).
2. **Saved answers** (keyed by `answer_key`, a normalised question key; `only_for_one_job` answers are reused only for that job) → counted as "From memory".
3. **Resume / generated** content (tailored resume file; cover letter only "where the employer asks for one").
4. Otherwise → the question is added to the open questions and the run pauses in `needs_input` ("The agent does not guess"). Salary questions with no profile figure and "Why do you want this role?" are explicit examples of user questions. Questions about AI use always go to the user.
On submit of answers: store each as a saved answer (unless one-job), resume the run ("carries on by itself"). Optional fields left empty show "Left blank". Low-confidence mappings are flagged "Worth checking before this goes out."
Observed provenance values per answer (2.3): `profile`, `derive` (worked out from profile), `history` (work history), `banked` (saved answer = "From memory"), `option` (matched to the form's options), `escape` (form's own decline option, e.g. EEO "Decline to self-identify"), `form_rule` (required by the form), `instruction` (user's standing instruction), `model` (drafted by the LLM, e.g. cover-letter style text), `human` (answered by the user), `refuse` (only the user can answer → becomes a gap). The engine's resolution order is not visible; suggested order: instruction → profile → derive/history → banked → option/escape → model (only for free-text where allowed) → refuse (gap).

### 4.8 Verification codes [client observed; server mechanics inferred]
- When the board sends an email code/link: if inbox `active`, the server searches the user's mailbox (read-only scope) for mail from that employer since `started_at`, extracts the code or link, uses it, and does not store the message. If not found (or no inbox) → status `waiting_otp`; the user pastes the code. Timeout → `verify_timeout`.
- Inbox status `unverified` = token exists but read fails → behave as not connected.
- Client [observed]: `POST /autopilot-apply/applications/{id}/verification {code}` (3–12 chars); connect-Gmail-from-the-application redirects back to `/dashboard/auto-apply/{id}?inbox_return=1`, settles, then re-reads the detail at 0 s and 6 s so the server can pick the code up from the mailbox.

### 4.12 Following the tailoring task [observed, page module 30512]
```
poll GET /api/resume/get-data?task_id={tailor_task_id}[&last_data_id={maxSeenId}]
  → { success, status: "pending"|"running"|"completed"|"failed", error_message?, data: Item[] }
  Item = { id, data_type: "tailor_step"|"tailored_resume"|"error", message?, data_json?: {
           label?, state?: "completed"|…, kind?: "status"|"section"|"refine"|"check", resume_id?, error? } }
for each item (ids advance last_data_id):
  tailor_step  → append/complete a step (label = data_json.label || message; state completed → done)
                 after the first batch, replay new steps 350 ms apart
  tailored_resume → resume_id = data_json.resume_id
  error        → remember message
status failed → error (error_message || item error || "We could not tailor your resume for this job.")
status completed && !resume_id → "Tailoring finished without a resume."
status completed → append "Resume Tailored successfully", phase done
delay 5 s while status pending, else 3 s; give up after 6 min (360 000 ms) without new data:
  "Tailoring stopped responding. Please try applying again."
```
A second client path, `POST /api/resume/build/from-profile/stream` (SSE `data:` JSON events `status | section{state:"extracted",action:"extracted|tailored|translated",name} | refine{changed,section_name} | score | review | done{resume_id} | error{message}`; body `{target_resume_id, job_description, user_selected_skills, language?}`, header `token`), is bundled with the page but is not called by the current flow (kept for client-side tailoring).

### 4.9 ATS accounts (board password) [observed copy; mechanics inferred]
For boards that require an account (e.g. Workday): sign in with the profile email + the saved job-site password; if no account exists, create one with that password (sign-up may require email verification → 4.8). Existing account with a different password → `account_locked` and the copy asks the user to reset the password on that site. No password saved → [inferred] `needs_input` asking for it, or `signup_refused`.

### 4.10 Quotas and top-ups [observed marketing + code]
| Plan | Auto-applies | Period | Search profiles (lanes) | Queue |
|---|---|---|---|---|
| Free | 10 | one-time | — | normal |
| Pro ($29/mo) | 100 | per month ("renew every 30 days from the day your plan started") | 1 | normal; "Top-up packs available" |
| Autopilot ($49/mo) | 300 (~10/day) | per month | 3 | "Priority queue and instant alerts"; approve in advance |
| Autopilot Max ($99/mo) | 1 000 (~33/day) | per month | 10 | "Highest queue priority" |
- "What counts as an auto-apply? One application that the agent submits to an employer for you." [observed] → charge on `submitted` [inferred]; check availability at trigger (`quota_exhausted`). Skipped poor fits "don't use an application".
- On upgrade, unused allowance carries into the first month of the new plan (`carries_over`). [observed]
- Top-ups: `purchased_remaining` is spent after the plan allowance [inferred order]. Packs are sold through `/api/feature-packs` (Stripe pricing-table scripts per `feature_code`) [observed mechanism; auto-apply pack `feature_code` not seen].

### 4.11 Constants [observed]
| Constant | Value |
|---|---|
| Card pre-animation steps | 2 steps × 250 ms |
| Card "flowing" overlay | 1 400 ms |
| Card dissolve | 450 ms |
| Status poll | 2 s for first 2 min, then 5 s; 15 s while waiting on user; stop after 15 min or terminal |
| Board page size | 25 (soft refresh up to 100) |
| Board by-jobs batch | ≤ 200 job ids |
| Board row poll | 10 s (queued > 5 min: 30 s; queued > 30 min: stop) |
| Board back-nav cache | 30 min |
| Search debounce / max | 300 ms / 100 chars |
| Session job cache TTL | 120 s; JD must be ≥ 10 chars |
| Saved answers visible before "Show all" | 8 |
| Saved answer max length | 2 000 |
| Board password length | 8–128 |
| Revealed password auto-hide | 30 s |
| Tab count re-sync after bump | 8 s; per-user cache 60 s |
| Upgrade options fetch timeout | 6 s |
| Application page: status poll while applying | 3 s (30 s when tab hidden) |
| Application page: detail poll in record stage | 30 s |
| Application page: wait-for-start poll | 4 s for first 4 min, then 10 s |
| Application page: paused re-check | 15 s |
| Tailoring follow poll | 3 s (5 s while pending); stall timeout 6 min; step replay 350 ms |
| Inbox-return detail re-reads | 0 s and 6 s |
| Answer file upload | PDF/DOC/DOCX, ≤ 10 MB |
| Verification code length | 3–12 chars |
| Resume document cache | 10 min (15 s when not pinned or profile-built) |
| Tailored resume iframe fallback | 20 s; sheet width 794 px, min height 1123 px |
| Download button reset | 10 s after success, 5 s after failure |
| FLOW_STEPS | 6 |

---

## 5. API endpoints

Envelope [observed]: the axios client (`module 16045`) returns `{ success: boolean, data?: any, message?: string, statusCode?: number }`. Logical refusals come back as `success: true` with `data.status === false` and `data.message` / `data.error_code`. Several settings handlers read `res.data ?? res`. Auth: Supabase session token on the API host. In the rebuild keep the same envelope.

### 5.1 Observed endpoints
| Method | Path | Request | Response `data` |
|---|---|---|---|
| POST | `/autopilot-apply/trigger` | `{ job_id: string, match_id?: string }` | success: `{ application_id, application_status?: Status, tailor_task_id?: string, tailoring?: boolean }`; refusal: `{ status:false, error_code: "already_applied"|"quota_exhausted"|…, message, application_id? }` |
| POST | `/autopilot-apply/tailor` | `{ application_id, job_id }` | `{ success?: boolean, error?: string, tailor_task_id? }` (`data.success === false` = failure) |
| GET | `/autopilot-apply/applications` | query `limit` (25), `offset`, `bucket?` (`submitted|in_flight|needs_you|failed|skipped`), `q?` (company/role search) | `{ applications: Application[], counts: { total, buckets: {all,submitted,in_flight,needs_you,failed,skipped} }, quota: AutoApplyQuota | null, status? }` |
| GET | `/autopilot-apply/applications/by-jobs` | query `job_ids=id1,id2,…` (≤200) | `{ applications: { [job_id]: { application_id, application_status } } }` |
| GET | `/autopilot-apply/applications/:id` | — | `{ application, answers, needs_you, summary, filled }` (see 2.2) |
| GET | `/autopilot-apply/applications/:id/status` | — | `{ application: { status, stage, error_code, live_url } }` |
| POST | `/autopilot-apply/applications/:id/answers` | `{ answers: ({ field_id, value: string } \| { field_id, document_id })[] }` (answered gaps only) | `{ message? }`; failure → `success:false, message` ("We couldn't save those answers.") |
| POST | `/autopilot-apply/applications/:id/verification` | `{ code }` | `{ message? }`; failure → "We couldn't send that code." |
| POST | `/autopilot-apply/applications/:id/retry` | `{}` | ok, or `{ status:false, message, error_code? ("quota_exhausted" opens upgrade) }`; client then reloads the whole flow |
| GET | `/autopilot-apply/documents/resume?application_id={id}` | — | `{ resume_id?, url?, download_url?, document_name?, content_type?, pinned?, profile?, has_document? }` |
| GET (Next route) | `/api/autopilot-apply/documents/resume/file?application_id={id}` | — (same-origin cookies) | resume file bytes (PDF rendered with pdf.js) |
| GET (Next route) | `/api/resume/get-data?task_id={id}&last_data_id={n}` | — | tailoring task progress (4.12) |
| GET (Next route) | `/api/download?resume_id={id}&selected_size=A4` | header `token` | PDF of a builder resume |
| GET (page) | `/resume-download/{resume_id}?isPrintMode=print` | — | printable resume page used in an iframe preview |
| POST | `/upload-external-document` | `{ uniqueId, fileName, fileType, base64Document }` | `{ success, url }` (file answer step 1) |
| POST | `/external_document/create` | `{ user_id, document_name, document_url }` | `{ data: { id } }` → `document_id` for the answer |
| GET | `/autoapply-saved-answers` | — | `{ answers: SavedAnswer[] }` |
| PUT | `/autoapply-saved-answers` | `{ answer_key, value: string | string[] }` | `{ status?, message? }` ("Answer updated.") |
| DELETE | `/autoapply-saved-answers?answer_key={key}` | — | `{ status?, message? }` ("Forgotten.") |
| GET | `/autoapply-mail` | — | `InboxState` |
| POST | `/autoapply-mail/connect` | `{ provider: "gmail"|"outlook", redirect_url: string (current URL + inbox_return=1), consented: boolean }` | `{ status: true, url }` (OAuth URL) or `{ status:false, message }` |
| POST | `/autoapply-mail/settle` | `{}` | `{ status, message? }` (finish OAuth, verify read access) |
| DELETE | `/autoapply-mail` | — | — (revokes provider token too) |
| GET | `/autoapply-board-password` | — | `{ saved: boolean }` |
| PUT | `/autoapply-board-password` | `{ password }` | `{ status?, message? }` |
| POST | `/autoapply-board-password/reveal` | `{}` | `{ password }` or `{ status:false, message }` |
| DELETE | `/autoapply-board-password` | — | — |
| POST | `/job-autopilot/job-applied` | `{ job_id }` | — (sets match_status `applied`, adds to tracker) |
| POST | `/job-autopilot/job-tailored` | `{ job_id, tracker_job_id }` | — (sets match_status `tailored`) |
| GET | `/job-autopilot/job-detail?job_id={id}[&why=false]` | — | `{ job, why }` (job includes `application_id`, `tailored_at`, `tailored_resume_id`, `tracker_job_id`, `ats_vendor`) |
| POST | `/job-autopilot/match-status` / `/job-autopilot/job-status` | `{ match_id, status }` / `{ job_id, status }` | `{ status?, match_id?, match_score? }` |
| GET (Next route) | `/api/autoapply-upgrade-options` | — | `{ success:true, data:{ status:true, upgrade:{ agency_id, current_plan: Plan, plans: Plan[], blocked?: "highest_plan"|…, carries_over: number } } }`; `Plan = { id, name, description, price, currency ("USD"), billing_interval ("month"…), billing_interval_count, auto_apply (number|null = unlimited), price_id }` |
| POST (Next route) | `/api/stripe/create-checkout` | `{ priceId, mode:"subscription", agencyId, customer_data:{ metadata:{ price_id, plan_id } } }` | `{ url }` — **not needed in rebuild** |
| GET (Next route) | `/api/feature-packs` | — | `{ data: { feature_packs: [{ id, feature_code, payment_provider_config:{ pricing_table_script, test_pricing_table_script } }] } }` — **not needed** |

### 5.2 Endpoints still not present in any captured code [inferred — propose these]
v2: answers, verification, retry and file upload moved to 5.1 [observed]. The rows below have **no** client call in the shipped build:
| Method | Path | Request | Purpose |
|---|---|---|---|
| POST | `/autopilot-apply/applications/:id/approve` | `{}` | Send a `ready` application, or do the real submit after `test_completed`. The UI copy exists ("Send application", "Submit"), but the action is not wired. |
| POST | `/autopilot-apply/applications/:id/cancel` | `{}` | Withdraw (→ `cancelled`, "You withdrew this application."); no button exists in the build |
| POST | `/autopilot-apply/applications/:id/skip-tailoring` | `{}` | "Skip & use original resume" (the sidebar supports an `onSkipTailoring` handler, but the page passes none) |
| POST | `/job-autopilot/job-applied` from FailureStage | `{ job_id }` | "I've applied / Marked as applied" (dictionary copy only; the endpoint itself exists, 5.1) |
| GET/PUT | `/autopilot-apply/settings` (or fields on `/job-autopilot/settings`) | `{ enabled, review_before_submit, daily_cap, test_mode? }` | Global pause (drives `application.paused`), approval mode, daily budget |
Answers to optional/saved questions also persist to `/autoapply-saved-answers` server-side [inferred from "We remember these answers"]; the client does not call it from the form.

---

## 6. Plan gating — rebuild policy

The rebuild has **no payments**. Every user behaves as **Autopilot Max**:
- `menu_json` always contains `apply_agent` (Auto-Apply on).
- Quota object: `{ free:false, plan_name:"Autopilot Max", limit:1000, remaining:1000 − submitted_this_period, purchased_remaining:0 }`; period = 30 days from account creation. Keep `quota_exhausted` logic but it should be practically unreachable; optional env flag `AUTO_APPLY_UNLIMITED=true` returns `limit:null` ("Unlimited auto-applies").
- Approve-in-advance (automatic mode) available; default **off** (review before submit on).
- Up to 10 lanes (search profiles); highest queue priority for all (single priority level).
- Inbox linking `available: true` (Gmail + Outlook).
- `/api/autoapply-upgrade-options` → `{ upgrade:{ current_plan:{ name:"Autopilot Max", auto_apply:1000, … }, plans:[], blocked:"highest_plan", carries_over:0 } }`; Upgrade buttons and "See plans" can be hidden.
- Top-up packs, Stripe checkout and feature packs: not built.
- Test mode (`test_completed`): keep as an admin/dev flag per user so the pipeline can be exercised without sending real applications. Strongly recommended for development.

---

## 7. Open questions / gaps

Closed in v2: the application page bundle (layout, detail shape, answers / verification / retry / file-upload calls, receipt contents, EndedCard reason keys, "Watch it live" = `live_url`, tailoring progress source = `/api/resume/get-data`).

1. **Approve / send, cancel and skip tailoring have no client code.** `ready` is display-only in the shipped build, there is no withdraw button, and "Skip & use original resume" is not wired. Endpoints in 5.2 are proposals.
2. **Where approval mode, global pause and daily cap are set.** Only `application.paused` and the `daily_cap` error are observed. Copy exists ("Review before submit", "Shared daily budget", "daily limit you set"), but no control or setting name.
3. **Autopilot-initiated applications.** No client code triggers applications automatically, so the scheduler must be server-side. Its ordering ("best matches first") and how it interacts with lanes' `min_score` are inferred.
4. **Bucket → status mapping** for `in_flight / needs_you / failed / skipped` is inferred. It is also unknown whether `cancelled` and `test_completed` count as Skipped or Submitted.
5. **`team_applying`** is a confirmed status: pipe step 5 is live, with "You'll be informed once the application is submitted." That it means a human operator takes over is inferred from the done-for-you service page.
6. **Quota debit moment** (trigger vs submit) and top-up consumption order are inferred.
7. **"Confirmed by the board" readback** (post-submit field values) appears only in older dictionary copy. The current receipt shows the board's confirmation quote in the pipe and no readback list.
8. **Receipt timestamps.** The captured receipt has Started (`queued_at`) and Finished (`finished_at`) only. Marketing promises posted, first-seen, approved and submitted times, so add them in the rebuild. No screenshots exist.
9. **Engine answer-resolution order** and **saved-answer `answer_key` normalisation** are not visible. Only the provenance values are known (4.7).
10. **Per-ATS coverage.** Marketing names 6 ATSs and claims 65+ for reading jobs, but never says which ones the *submission* engine supports. Plan for Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Taleo + generic.
11. **"Applied using"** shows the email address sent on the form, not the resume. If the rebuild wants a resume line there, add it explicitly.
12. `settings/TwinnyEmails.tsx` is unrelated to the Auto-Apply inbox (it controls Twinny "New questions for you" emails, at most one a day). Excluded.
