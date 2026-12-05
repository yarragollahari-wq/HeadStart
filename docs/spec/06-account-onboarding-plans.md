# 06 — Account, Sign-in, Onboarding, Profile, Plans & Agency (white-label)

Build spec for the rebuild of the logged-in HiringNow web app (white-label "agency" site on the ResumeUp.ai platform).
Scope: sign-in, onboarding wizard, profile page + account settings + referrals, plans/quotas/gating, enterprise/agency dashboard.

Legend: **[observed]** = read directly from bundle code, the lingo dictionary, RSC payload or CSS. **[inferred]** = deduced from strings/structure, not seen as code.

Sources: `docs/recon/chunks/*.js` (notably `22396-*.js` SignInPage, `app_layout-*.js` Google One Tap + referral claim, `13647-*.js` onboarding shared UI, `app_[locale]_dashboard_[tab]_page-*.js` profile/settings/enterprise, `81973-*.js` pricing, `45748-*.js` referrals, `49660-*.js` profile load/save, `5177-*.js` file validation + completeness), `dictionary.json`, `rsc.txt`, `css/7dadc22235ddd851.css`, `site_pricing.txt`.

---

## 0. Overview

| Area | What it is | Notes |
|---|---|---|
| Sign-in | `/[locale]/signin` — tabbed Login/Register card, email+password (Supabase), email OTP verification, password-reset OTP, Google OAuth button, Google One Tap (global), agency SSO via `?token=` | **Not passwordless OTP login**: OTP is only for email verification and reset. [observed] |
| Onboarding wizard | `components/onboarding/*` — résumé-first setup (upload → read → review personal/experience/education/skills/extras → employment/EEO → apply details → preferences → inbox → done) | The route chunk was **not captured**; spec is reconstructed from the dictionary (copy + JSX key paths) plus shared modules that *are* in the bundle (`13647`). |
| Profile | `/dashboard/profile` — schema-driven profile (form template `user-profile`), section view + edit drawer, resume import (SSE), completeness score | Data stored as a flat key map `"<field-code>_<index>"`. [observed] |
| Settings | `/dashboard/settings?tab=general|subscription|others|preferences|mcp-server|twinny-emails|referrals` | Tabs gated by `menu_json`. [observed] |
| Plans/gating | `is_paid`, `plan_caps`, AI credits (`credit_balance`), auto-apply quota (`remaining/limit/purchased_remaining`), feature packs, pricing dialogs | Rebuild: no payment; force top plan, keep counters. |
| Agency dashboard | `/dashboard/enterprise` (brand/domain/SSO/emails/payments/integrations) and `/dashboard/agency` (user management) | Driven by `menu_json` → `enterprise_dashboard` submenus/actions. [observed] |

Global platform facts [observed]:
- Auth provider is **Supabase Auth** (`createClient()`, `auth.getSession/setSession/verifyOtp/signInWithOAuth/signInWithIdToken/updateUser`).
- Next.js app proxies most backend calls through `/api/*` (axios instance `baseURL = NEXT_PUBLIC_MOBILE_API_URL || "/api"`, adds header `token: <supabase access_token>`). Some calls go direct to `https://api.resumeup.ai/...` with `Authorization: Bearer <jwt>` + `X-Agency-ID: <cookie agency_id>`.
- `brand_domain` / `X-Domain` = `window.location.hostname` (mapped `test.resumeup.ai|localhost → app.resumeup.ai`).
- Locales supported in URL prefix: `de,en,es,fr,it,ja,ko,pt,zh` (`/` + locale; `en` has no prefix). Cookie `lingo-locale`, default from cookie `brand-default-locale`. HiringNow config has `isLocalizationSupported:false`, `defaultLocale:"en"`.
- Brand config (from RSC `configData`) is available client-side via `useConfig()`; full list in §5.4.
- A global fetch wrapper reloads the page (at most every 15 s) when any non-exempt request returns **403 with body `{code:"AgencyUnavailable"}`** (exempt: `/brand-settings`, `/user/details`, `/health`). [observed]

---

## 1. Sign-in (`SignInPage.tsx`, route `/[locale]/signin`)

### 1.1 Layout [observed]
- Full-screen background `#f9f7ff`, centered column `max-w-lg`, min-height 75vh.
- Brand logo centered on top (`config.appLogo` or default logo), `w-[150px] sm:w-[200px]`, alt `"{appName} logo"`. Hidden when component rendered embedded (`appsumoText` prop set — partner pages `/partners/appsumo`, `/partners/dealfuel`).
- White card (`max-w-[400px]`, `shadow-[0_5px_12px_#0000001f]`, rounded 6px). MUI Tabs header (aria-label `auth tabs`): **Login** | **Register**; indicator and selected text colour `rgb(var(--brand-primary))`. Tabs hidden in `reset` and `verify` views.
- Loading skeleton (pulse blocks: logo bar, 2 tab blocks, button, divider, 2 label+input pairs, button) shown while: checking existing session, processing SSO token, or redirecting to checkout.
- `<Toaster/>` (react-hot-toast) mounted.

### 1.2 Views / state machine [observed]
`view ∈ {login, register, reset, verify}`; initial = `register` if prop `showSignup` **or** query `?referral` present, else `login`.

**Login tab**
1. Google button (hidden if `config.hideGoogleOAuth` or native Capacitor platform): `"{G icon} Login With Google"`; spinner while busy. → `supabase.auth.signInWithOAuth({provider:"google", options:{redirectTo}})`.
2. Divider `OR`.
3. Form: label `*Email` (red asterisk), input type email, id `email-signin`, placeholder `example@email.com`; inline error `Please enter your email`.
4. Label `*Password`, input (toggle eye icon show/hide), placeholder `password`; error `Please enter your password`.
5. Link button `Forgot Password?` → view `reset`.
6. Global error (red, text-sm) / success (green) line, then primary full-width submit `Login` (bg `brand-primary`, spinner while loading).

**Register tab** — same as login but `Register With Google`, ids `email-signup/password-signup`, plus checkbox `terms_accepted`: `I agree to the {Terms} and {Privacy policy}` (links to `config.termsOfServiceUrl` / `config.privacyPolicyUrl`, plain text if absent). Submit `Register` disabled until checkbox ticked.

**Reset view** — heading `Reset Password`; text `Enter your email, we will send you a verification code to reset your password`; email input (`email-reset`); link `Back to Login`; submit `Send Reset Code`.

**Verify view** — heading `Verify your Email`; text `We've sent a verification code to your email.` + the email in bold-ish line; input placeholder `code`; link button `Resend {in Ns}` (disabled during 60 s countdown); submit `Verify`; code error line.

### 1.3 Logic [observed]
- Email always normalised `trim().toLowerCase()`.
- Validation: both empty → both field errors; missing one → that error. Register: password `< 6` chars → field error + global `Password should be at least 6 characters.`
- **Login (password)**: `POST /api/enterprise/signin {email,password}` → `{status, message, session:{access_token,refresh_token}}`.
  - `status=false` and message contains `Email not confirmed` → `POST /api/auth/send-otp {email, brand_domain, template_code:"verify_email"}` → view `verify` (flag "isVerifyEmail"=true, "isSignup"=false). Failure → `Failed to send verification code`.
  - other failure → show `message` or `Sign-in failed`; no session → `Sign-in failed`.
  - success → `supabase.auth.setSession(tokens)` (error → `Session could not be established`) → `auth.updateUser({data:{source_domain: brand_domain}})` → post-login steps (§1.5).
- **Register (password)**: `POST /api/enterprise/signup {email,password,brand_domain,agency_id: config.agencyId|null}` → `{status,message,email_verification_required}`.
  - `email_verification_required === false` → `supabase.auth.signInWithPassword` → toast `Signup successful!` → post-login.
  - else → view `verify` (isSignup=true).
- **Reset**: `POST /api/auth/send-otp {email,brand_domain,template_code:"reset_password"}` → view `verify` (isVerifyEmail=false). Error → `Failed to send reset code`.
- **Verify**: empty → `Please enter the code`. `supabase.auth.verifyOtp({email, token:code, type:"email"})`. Success → toast `Email verified successfully!`; if verify-email flow → analytics `signup_success` or `signin_success` and post-login; if reset flow → `router.push(<locale>/reset-password)`.
- **Resend**: verify-email flow → `POST /api/enterprise/resend-otp {email,brand_domain}`; reset flow → `send-otp` with `reset_password`. Toast `We've resent the verification code to your inbox. Please check your email`. Restarts 60 s countdown (`eu` from 60 → 0, button text `Resend in {n}s`).
- **Google OAuth redirect target** = `${origin}/api/auth/callback?redirect_to=<encoded target>` where target is computed (partner pages → `/partners/appsumo?code=…` or `/partners/dealfuel`; else the post-login destination of §1.5). Query `?signinerror` on return → error `Registration with Google failed. Try again or use email password registration.` and the param is stripped.
- **Already signed-in** visitor on `/signin` → immediately runs the post-login redirect (except partner pages).

### 1.4 Google One Tap (global, `app_layout`) [observed]
- Loads `https://accounts.google.com/gsi/client`; skipped on `resumeup.ai` apex and when a session exists.
- Nonce: 32 random bytes base64 (`raw`), SHA-256 hex (`hashed`) passed to Google.
- `google.accounts.id.initialize({client_id:<agency Google client>, nonce:hashed, use_fedcm_for_prompt:true, cancel_on_tap_outside:false, itp_support:true})`, then `prompt()`.
- Callback: full-screen "Signing you in" skeleton; `POST /api/enterprise/google-onetap-signin {id_token, nonce:raw}` → `{status, session}` → `setSession`; on failure falls back to `supabase.auth.signInWithIdToken({provider:"google", token, nonce:raw})`. Error toast: `Couldn't sign you in with Google One Tap. Please use the regular sign-in options.` Analytics `auth_method:"google_one_tap"`.

### 1.5 Post-login (all methods) [observed]
1. `window.postMessage({type:"AUTH_SESSION", session, action:"LOGIN"})` (consumed by the Chrome extension).
2. Redux login; PostHog `signin_success` / `signup_success` with `{auth_method: password|sso|google_one_tap, domain}`.
3. Fetch subscription details (§4.1) and cache cookie `subscription-details` = `{details, expiryTime: now+24h}` (secure, strict, 1 day). `getUserDetails` caches cookie `user-details` (7 days) with `{user_type, agency_id, agency_name, agency_is_our_platform, is_subscribed, plan_name, plan_id}`.
4. Checkout shortcut: if `task=upgrade` (and not mock-interview) **and** (`price_id` present **or** `plan ∈ {monthly, yearly, lifetime}`) → `POST /api/stripe/create-checkout {priceId|plan, agencyId, customer_data:{metadata:{price_id|plan}}}` → redirect to `url`. Otherwise / on failure → redirect (5).
5. Destination (`16752.A`): `returnTo` if safe relative path (`/x`, not `//` or `/\`) → `tools` (`/dashboard/tools?tools=&input=&ref=&run=&step=&anon=`) → `create_chat` (`/dashboard/resumeup-gpt?create_chat=`) → `build_resume_with_template` (`/dashboard?build_resume_with_template=`) → `task=open_jobtracker` (`/dashboard/jobs?tab=tracker`) → `task=jobs_matching` (`/dashboard/jobs`) → `task=open_resumegpt` (`/resumeup-gpt`) → `task=upgrade&type=mock-interview` (`/dashboard/mock-interview?task=upgrade&type=mock-interview`) → any other `task` (`/dashboard?task=…` carrying `plan, price_id, upload_id, file_name, scan_id, run, anon, type`) → `/dashboard`. All prefixed with locale.

### 1.6 Plan query param [observed + inferred]
- Code only understands `plan=monthly|yearly|lifetime` and `price_id=<stripe price>` together with `task=upgrade` (both on `/signin` and on `/dashboard`). [observed]
- Public site CTAs (Free / Pro / Autopilot / Autopilot Max) — no handling for `plan=free|pro|autopilot|autopilot-max` exists in the captured bundle. On `/dashboard?task=upgrade` with an unknown/missing plan the pricing popup is opened instead. [observed] The public site most likely links to `/signin?showSignup`-style register or `/signin?task=upgrade&price_id=…`. [inferred]
- **Rebuild**: accept `?plan=free|pro|autopilot|autopilot-max` on `/signin`, default the tab to Register, persist the choice in user metadata (`requested_plan`) for analytics only; since there is no payment, every account is provisioned at Autopilot Max (§4.6).

### 1.7 Agency SSO (`?token=`) [observed]
- `/signin?token=<JWT signed by agency SSO secret>` → `POST /api/auth/sso` with headers `Authorization: Bearer <token>`, `X-Domain: <hostname>` → `{success, message, magic_link}`.
- Parse `magic_link` URL: `token` (hash), `type` (default `magiclink`), `redirect_to`. `supabase.auth.verifyOtp({token_hash, type})` → session. Cookie `sso-login=true` (365 d) — suppresses the dashboard `task=reset_password` prompt. Toast `Successfully signed in!`. Redirect to `redirect_to` or post-login.
- Errors (token param always removed from URL): `SSO authentication failed`, `Invalid SSO response`, `Invalid magic link format`, Supabase message.

### 1.8 Referral capture [observed]
- Cookies `referral_code` (`/^[0-9A-Za-z]{1,22}$/`) and `referral_opened_at` (ms) are set by the `/refer/<code>` landing (not captured). After login the app calls `POST /api/referrals/claim {referral_code, link_opened_at}`; cookies cleared unless response `data.retry`.

### 1.9 Related pages (not captured, referenced) 
`/reset-password` (set new password after OTP), `/api/auth/callback` (Supabase OAuth code exchange), `/partners/appsumo`, `/partners/dealfuel` (lifetime-deal code redemption). [observed refs]

---

## 2. Onboarding wizard (`components/onboarding/*`)

> The `/onboarding` route chunk was not in the capture. Everything below is from the dictionary (copy, and JSX key paths that reveal which strings are labels/placeholders/errors/conditional branches) plus the shared module chunk `13647` (country list, inbox connect, country picker, EEO validation, role catalogue, location combobox, preferences validation). Treat ordering as **[inferred]** unless marked.

### 2.1 Shell — `WizardFrame.tsx`
- Header: brand logo, title `Set up <appName>` [observed copy], progress text `Step {step} of {total}` / `Step {current} of {total}`, a step rail (aria-label `Setup steps`), `Log out` button.
- Footer: `Back` (hidden on first step) + primary action (label varies per step, below).
- Stepper group labels (array in `OnboardingWizard.tsx`): **Preferences · Résumé · Profile · Employment** [observed]. Steps are grouped under these four stage labels.
- `primitives.tsx`: `RequiredMark` = `*`; textarea helper `One line per bullet point.`; idle-nudge chip `I'm still here` [observed copy] (shown during long reads [inferred]).

### 2.2 Variants [inferred from 4 wizard functions 23/26/29/32]
The wizard file contains four flow renderers. Footer copy per variant:
- **A (full, classic)**: Intro `Get started` → Upload `Continue` / `I don't have a résumé` → Reading `Start reviewing` (or on error `Try another file` / `Fill it in myself`) → review steps `Continue` … last `Finish setup` (alt `Looks right`); while extraction is still running a note `Finishing reading your résumé before we save…` disables save.
- **B (jobs-first)**: `Continue` ×2 → upload error `Try another file` / `Skip for now` → finishing overlay `Setting up your jobs…` with `Try again` on error.
- **C (review-heavy)**: as A but every review step says `Continue`.
- **D (auto-apply, with inbox)**: … → Inbox step primary `Finish setup` (when inbox connected) or `Skip and finish` → `Setting up your jobs…` / `Try again`.
Rebuild recommendation: implement **one** configurable step list (D is the superset) with feature flags for Preferences/Employment/ApplyDetails/Inbox.

### 2.3 Recommended step order (superset) [inferred]
1. Welcome (IntroSteps 4) 2. Résumé upload (IntroSteps 4/5) 3. Reading (IntroSteps 6/7) 4. Personal (PersonalStep) 5. Work experience (ExperienceSteps 8) 6. Education (ExperienceSteps 9) 7. Skills (SkillsStep) 8. Extras: certifications/projects/awards (ExtrasStep or ExtraSections, one screen each) 9. Employment & self-ID (EmploymentStep) 10. Apply details (ApplyDetailsStep — summarised, see other spec) 11. Job preferences (PreferencesStep) 12. Inbox (InboxStep) 13. Matches/Done (MatchesStep / DoneStep).

### 2.4 Step specs (copy is verbatim) [observed copy]

**Welcome** — eyebrow `Welcome`; title `Hi {firstName}. Let's set you up.` (fallback `Let's set you up.`); body `Hand us your résumé once. We read it, show you exactly what we found, and you confirm it — you never type it in again. About two minutes.`; numbered list: `1 Upload your résumé. PDF or Word.` / `2 Check what we read. Your details, roles, education and skills — one screen each, already filled in.` / `3 That's it. Your profile powers every résumé, cover letter and job match from here on.` (bold lead-ins). CTA `Get started`.

**Résumé upload** — eyebrow `Résumé`; title `Start with your résumé.`; sub `We'll fill in your profile from it.` (alt: `We read it once, then show you exactly what we found. You'll never type it in again.`; alt variant title `Start with your resume` + `We'll fill in your profile from it, so you don't have to type it out.`).
Dropzone: `Drop your résumé here, or browse` / `PDF or Word · up to 2 MB`; alt variant button `Upload your resume` (aria `Choose a resume file`) + `PDF or Word, up to 2 MB. You can also drop the file here.` Selected file chip shows name + `{size.toFixed(1)} MB` + remove (aria `Remove file`). Privacy line `Your résumé is only used to build your profile and match you with jobs. It is never shared.` (+ `Privacy policy` link in alt variant). Secondary CTA `I don't have a résumé` → skips to manual entry (all review steps start empty).
Validation [observed, shared `46750`]: extension in `{pdf, docx}` else `Please upload .pdf or .docx file formats only.`; size 0 → `The selected file is empty. Please upload a valid file.`; > 2 MB → `Please upload a file smaller than 2MB.` (UI says "Word"; code only accepts `.docx`.)

**Reading** — eyebrow `Reading`; title `Reading your résumé…` / error `We couldn't read that file.`; sub `This usually takes under a minute.`; after a threshold `You can continue — we'll keep reading in the background.` (alt `You can start reviewing now — we'll keep double-checking in the background.`); live counter `Found {found}` (sections/fields found so far). Error actions `Try another file` / `Fill it in myself`.
Mechanism [observed for profile page, inferred for wizard]: `POST /api/resume/upload-file` (multipart `file`, `user_id`) → `{success, data:{upload_id}}`; then `POST /api/profile/import/stream {upload_id}` (SSE, header `token`), 6-minute abort. Events: `{type:"status", message}`, `{type:"section", state:"extracted", name}` (increment *found*), `{type:"done", profile|data_json}`, `{type:"error", message}`. Post-processing of returned `data`: any `*address*` string split on comma → `*city*` = part[0], `*country*` = part[1]; `*skill-values*` string → comma-split array. Existing `employment-information` keys are preserved; `sectionsCount` recomputed (§3.6). The wizard allows moving on while the stream continues and blocks the final save with `Finishing reading your résumé before we save…`.

**Personal** (PersonalStep) — eyebrow `Personal information`; title `Is this you?` (when read from résumé) / `Tell us about yourself.` / `Your details.`; sub `Read from your résumé. Change anything that isn't right.` / `These go on every application. Answer once here and we fill the forms.` / `These go on every application. Change anything that isn't right.`; badge `{read} of {total} fields read`.
Fields (placeholder → label → empty-hint): First name (`Sreedhar`, hint `Add your first name`); Last name (`Thappeta`, `Add your last name`); Headline (`Full Stack Developer`, `e.g. Full Stack Developer`); Email (`you@example.com`, `Add your email`); Phone (`+91 …`, `Add your phone number`); City (`Hyderabad`, `Where do you live?`); Country (`India`, `Your country`); LinkedIn (`https://linkedin.com/in/…`, `Optional`); Website (`https://`, `Optional`).
Nudges: `LinkedIn is asked on nearly every application — worth adding now.` (when LinkedIn empty); `Your city seeds where we look for jobs. Fix it here and your whole job feed follows.`
`ReadRow` shows each value read-only with `Edit`, or `Not on your résumé` + `Add`.
Maps to profile keys `user-profile-personal-information-{first-name,last-name,job-title,email,phone-number,city,country,linkedin-url,website-url}_0` [inferred mapping; codes observed].

**Work experience** (ExperienceSteps 8) — eyebrow `Read from your résumé`; title `Your work experience.` / empty `Where have you worked?`; sub `We found {n} roles.` / `We found 1 role.` / `We didn't find any roles.`; helper `Newest first. Open one to see the details.` or `Add a role — or continue if you're just starting out.`; empty list `No roles yet.`
EntryCard (collapsed): title or `Untitled role`, meta `{bullets.length} bullet(s) · tap to review`, `Remove`. Expanded fields: Job title, Company, City, Country, From, To, checkbox `I currently work here` (sets To = `Present`), textarea `What you did` (placeholder `Led the migration to…`, helper `One line per bullet point.`). Buttons `Add a role` / `Add a role we missed`.
Keys: `user-profile-work-experience-{job-title,company-name,city,country,from-date,to-date,description}_{i}`; description stored as HTML list (profile view splits `<li>/<p>` into lines). [observed codes]

**Education** (ExperienceSteps 9) — title `Your education.` / `And your education.` / empty `Where did you study?`, `We didn't find any education.`, `Nothing here yet.`; helper `Degree level decides which roles you qualify for on most job boards.` Fields: Degree (placeholder `B.Tech, Computer Science`), Institution, City, Country, From, To, `Still studying`, Notes (`Grade, honours, relevant coursework…`). Card fallback `Untitled degree`; `Add another`.
Keys: `user-profile-education-{degree,institution-name,field-of-study,city,country,from-date,to-date,grade,description}_{i}`.

**Skills** (SkillsStep) — title `Your skills.` / `What are you good at?`; sub `Tap any you'd rather not be matched on. These set your match scores.` / `Add a few — they decide how well jobs match you.` / `We didn't find a skills section.` / `No skills yet.` Groups: category input (aria `Skill category`, placeholder `Category (e.g. Languages)`), chips (tap toggles "don't match on" state [inferred]), input `Type a skill, Enter to add` + `Add` (aria `Add a skill`), `+ Add a group`.
Keys: `user-profile-skill-category_{i}`, `user-profile-skill-values_{i}` (string[]), `user-profile-skill-show-category` (bool).

**Extras** (ExtrasStep single screen, or ExtraSections one per type) — `Everything else` / `A few more things we read.` / `Anything else worth mentioning?`, `Certifications, projects and awards all land on your applications.`; sections with counts ` · {n}`:
- Certifications (`Your certifications.` / `Licences and certificates land on your applications.`): Title, Issuer, Date, Link (`https://`), Notes; `Add a certification`; `Untitled certification`; `No certifications yet.`
- Projects (`Your projects.` / `Side projects, open source, client work.`): Title, What you built, Role or context (placeholder `Personal · Hackathon · Client`), From, To, `Ongoing`, Link; `Add a project`; `Untitled project`; `No projects yet.`
- Awards (`Your awards.` / `Honours and recognitions.`): Title, Issuer, Date, Link, Notes; `Add an award`; `Untitled award`; `No awards yet.`
Keys: `user-profile-certification-*`, `user-profile-project-*` (`title, role, city, country, from-date, to-date, description, *-url`), `user-profile-award-*` (`title, issuer, …`).

**Employment & self-identification** (EmploymentStep) — title `A few questions applications ask.`; sub `Answer once here and we fill them in for you. You can change these anytime from your profile.`; `Required` tag.
- Section `Work authorization`: `Which countries are you authorized to work in?` (CountryPicker multi-select) ; `Will you now or in the future require sponsorship for an employment visa?` (choice).
- Section `Self-identification` + note `Employers ask these for reporting only. “Decline to state” is always an answer.`: Gender (includes `Prefer not to say`), Ethnicity (multi-select + "declined" flag), `Are you a veteran?`, `Do you have a disability?`, `Do you identify as LGBTQ+?`.
- Validation [observed `55528.I2/c9`]: all required — `countries` non-empty, `needsVisa`, `gender`, `ethnicity` (non-empty or declined), `veteran`, `disability`, `lgbtq` non-empty strings. Step complete only when all pass.
- Country → legacy profile fields [observed]: `authorized_us = has(US)?"Yes":"No"`, `authorized_canada = has(CA)`, `authorized_uk = has(GB)`; reverse mapping reads `"yes"` (case-insensitive). Codes deduped/upper-cased.
- Option values are served by the profile form schema (`employment-information` section, `options` as `;`-separated string) — **not in the bundle** (open question).

**CountryPicker** [observed]: selected chips (button aria `Remove {Country}`), search input (placeholder/aria `Search countries`), list (aria `Countries`, max-h 220px) filtering by accent-folded word-prefix or exact ISO code; Enter picks first match; Esc clears; empty states `Everything is selected.` / `No country matches that.` Uses full ISO-3166 list (249 entries, code+name).

**Apply details** (ApplyDetailsStep — details in the auto-apply spec) — `A few things every application asks.` + explainer. Sections: *Moving for work* (`Would you relocate for the right role?`* + `Anywhere in particular?` optional); *About you* (First*, Last*, Date of birth opt., Email* `Employers reply to this address.`/`Check this address`, Phone* `With the country code.`/`Check this number`, LinkedIn opt.); *Where you live* (Street opt., City*, State or province* `If your country has none, write your city or region again.`, Postal code*, Country*); *What you are paid* (Expected salary* amount+currency+Per year/Per month; Current salary optional — "we never answer one with the other"); *When you could start* (Notice period* chips `Immediately/15/30/45/60/90 days` or free text `Write it in days, weeks or months`; Earliest start date optional). Second variant marks State optional and accepts either notice or date (`Either one is enough — whichever you know.`).

**Job preferences** (PreferencesStep) — eyebrow `Job preferences`; `What are you looking for?`; `This shapes the jobs we show you. You can change it anytime from the job filters.` (alt `We use this to find jobs for you. You can change it anytime.`).
- Roles* — RoleCombobox: search `Search roles, like nurse, driver or UI designer`; groups with `All roles` / `All {n} roles` group-select; `Select all`, `Clear`; empty `No roles match “{term}”.`; helper `Pick a group for everything in it, or individual roles.` Catalogue from `GET /job-autopilot/roles` → `categories[{category_id,category_name,groups[{group_id,group_name,roles[{role_id,role_name}]}]}]` (cached in memory). Validation `Pick at least one role — your matches are built around it` when `role + role_family_group + role_group + family` all empty. [observed]
- Job type chips: `Full-time`, `Contract`, `Part-time`, `Internship`.
- `Open to remote` switch + `Fully remote roles are included alongside these locations.` / `· fully remote jobs are included too`.
- Location — LocationCombobox [observed]: input placeholder `City, state or country` (aria `Search locations`), maxLength 80, 250 ms debounce, `GET /job-autopilot/locations?limit=12&q=` → `{countries[], localities[{value,label,region,country}]}` (cached per query); groups `Countries` + `Popular cities` (empty query) or `Cities & regions` + `Countries`; 4-row skeleton; empty `No places with live jobs match “{term}”.` / `No matching places with live jobs.`; chips title-cased (2-letter codes upper-cased). Helper `Cities, states or countries. Add more than one to cast a wider net.`
- Saved to job-autopilot settings (see 01-autopilot spec). Finishing builds a diff vs current settings, **excluding** `digest_available, digest_wave, needs_sponsorship, hide_no_sponsorship, work_auth_countries, last_filters, min_score, alert_threshold`, and forces `enabled:true, onboarding_step:"done"`; `PUT /job-autopilot/settings`. A user "needs onboarding" when settings exist and `onboarding_step !== "done"`. [observed `90728`]
- Default settings object [observed]: `{enabled:true, onboarding_step:"preferences", role_groups:[], title_families:[], roles:[], role_family_groups:[], profile_skills:[], seniority_levels:[], locations:[], remote_ok:true, hybrid_ok:true, onsite_ok:true, salary_floor_minor:null, salary_currency:"USD", work_auth_countries:[], needs_sponsorship:false, hide_no_sponsorship:false, industries:[], company_blocklist:[], max_job_age_days:14, min_score:0, alert_threshold:80, base_resume_id:null, use_profile_skills:true, digest_enabled:true, digest_available:false}`.

**Inbox** (InboxStep + shared `4056`) [observed copy]: header eyebrow `Auto-Apply`, `Let us catch the codes for you`, `Some employers send a verification code before they’ll show you their form. Connect your inbox and that little errand disappears — the code arrives, we use it, the application carries on.` Privacy box `A mailbox is a private place, so we treat it like one.` with 4 ticks (Only the emails your applications set off…; Read-only…; Nothing is kept…; Yours to end, any time…). Consent checkbox `I’m happy for ResumeUp to read the verification emails my own applications trigger — and nothing else. I can disconnect whenever I like.`; buttons `Connect Gmail` (filled) / `Connect Outlook` (outline), disabled until consent (`Tick the box above to continue.`), `Opening…`; note `You can skip this. Auto-Apply still runs — …`; step line `This is the last step — connect it or skip it, and your jobs are ready.`
States: connected (`Gmail is connected — {address}`, disconnect `Disconnecting…`/`Disconnect`, `Disconnecting revokes our access at Gmail as well — not just here.`), `unverified` warning (`Your inbox is linked, but we can’t read it` …), unavailable (`Inbox linking isn’t switched on for this workspace yet…`).
APIs: `GET /autoapply-mail` → `{connection_status: active|unverified|absent, providers[], available, provider, address}`; `POST /autoapply-mail/connect {provider, redirect_url (current URL + inbox_return=1), consented}` → `{status,url}` redirect; on return `POST /autoapply-mail/settle {}`; `DELETE /autoapply-mail`. Errors `Could not start the connection.`

**Finishing / Matches / Done**
- Overlay `Setting up your jobs…` with `Try again` on failure.
- MatchesStep: `Finding your matches…` → `Your matches are ready.` / `{n} jobs match your profile.` → `See my jobs`.
- DoneStep: eyebrow `Profile ready`; title `Welcome, {firstName}.` / `You're all set.`; body `Your profile now powers every résumé, cover letter and application you build here.`; jobs line `{n} jobs already match your profile — no setup needed.` or `Your job matches are ready — no setup needed.` + `We worked these out from your résumé. Change them anytime from the job filters.` (preferences auto-derived when the Preferences step is skipped); CTAs `See my jobs` + `Build a résumé` (or `Go to dashboard` + `Build a résumé`).

**ProfilePage (onboarding)** — a sectioned summary (tabs aria `Profile sections`, title `Your profile`): Personal, Work experience, Education, Skills, Certifications, Projects, Awards; empty marker `empty`.

### 2.5 Onboarding data writes [inferred]
- Profile → `PUT https://api.resumeup.ai/users/{id}/profile {data_json}` (§3.6) once at "Finish setup".
- Employment/self-ID → profile `user-profile-employment-information-*` keys (and/or auto-apply saved answers).
- Apply details → `/autoapply-saved-answers` (other spec).
- Preferences → `PUT /job-autopilot/settings`.
- Then `POST /api/twin/profile-saved {user_id}` (fire-and-forget, triggered by every profile save) [observed].

---

## 3. Profile page & settings

### 3.1 Route `/dashboard/profile` (`nI`) [observed]
- If `?from=twin` → banner `Twinny learns from this profile. Add your roles, studies and skills, then build it.` + `Back to Twinny` (twin feature → other spec). `?view=twinny` redirects to `/dashboard/twinny`.
- On load: auto-open the **Upload resume modal** if `?import=resume`, or if completeness ≤ 0 and `localStorage.hideProfilePageModal !== "true"` (skipped when `from=twin`).
- Loading skeleton (aria `Loading your profile`).
- Header card (Personal section, `ProfileSectionView` hero): avatar (photo or initials, `?`), name (ALL-CAPS names title-cased) or `Add your name`; subtitle `job-title · experience-level` (option label lookup; slug → sentence case); contact row: location (`city, country` or address), email (mailto), phone (tel), `LinkedIn`, `Website`, extra URL fields as links; other non-URL personal fields as a `<dl>`. Right: actions panel + `Edit profile` / `Add your details`.
- Actions panel (`ProfileActionsPanel`): button `Update from resume` (opens upload modal in refill mode); `More` popover (aria `More profile actions`): `Build your resume` (requires completeness ≥ 70 else toast `Complete your profile to start building your smart resume with AI!`; opens build-resume modal), `New section` (only if addable sections exist), `Clear profile`. Confirm dialog `Clear Profile` / `Are you sure you want to clear your profile? This action cannot be undone and will remove all your profile data.` / `Clear Profile`/`Cancel`/`Clearing profile...`. Clearing keeps only `employment-information` keys and resets `sectionsCount:{}`.
- Add sections dialog: `Add New Sections`, toggle list (icon_url + name, `+`/`−`), `Cancel`, `Add Sections`.
- Optional referral card (compact) in sidebar for eligible accounts.
- Sticky section tab bar (`ProfileTabsHeader`, role tablist, aria `Profile sections`, arrow-key navigation, animated pill `layoutId profile-section-pill`); scroll-spy (rootMargin `-35% 0px -60% 0px`) and custom eased scroll (450–900 ms, cubic in-out, cancel on wheel/touch/key; respects reduced motion).
- One `<section id="profile-section-<code>">` per section (scroll-margin 53px): header `{name}` + `Edit` (aria `Edit {name}`); body:
  - Skills → groups: category label + chips.
  - Multi-entry sections → timeline list with title/subtitle mapping: work-experience `job-title` / `company-name, city, country`; education `institution-name` / `degree in field-of-study`; project `title` / `role, city, country`; certification & award `title` / `issuer`. Dates formatted `MMM YYYY`, joined ` – `, `Present` literal; extras `Label: value · …`; description lines as bullets.
  - Single sections → `<dl>` + paragraphs.
  - Empty → `Nothing added yet.` + `Add details`.
- When Twinny is enabled for the user (`menu_json` has `twin`), Twinny sections are inserted after Employment information and a Twinny rail is shown (other spec).
- **Edit drawer** (`ProfileEditDrawer`): portal dialog (aria `Edit {name}`), Esc/backdrop close, header `Close` (X), title, `Update` button (`Saving...`). Body = `SimpleSelection` in bare/continuous/deferSave mode. On close/update: diff vs saved (JSON compare per key) → save → toast `Profile updated successfully` / `Failed to save profile`.
- Success/failure toasts top-right, 3 s (`Successfully saved!` defaults).

### 3.2 Section editor (`SimpleSelection` / `ProfileSubSection`) [observed]
Form is rendered from the schema `section.groups[].fields[][][]` (rows of columns). Field types and controls:

| type | control | empty value |
|---|---|---|
| `text`, `link` | text input, saves on blur | `""` |
| `description` | rich text (Quill: bold/italic/underline/link/list/indent), char counter `{n} Characters`, optional AI writer when `show_ai_writer` | `""` |
| `text-with-editable-options` | skill chips + `Add Skill` input `Skill (Python, Java, etc.)`, `✕` remove, drag reorder; saves immediately | `[]` |
| `date` | MUI month/year picker (placeholder `MM/yyyy`), stored `YYYY-MM-DD`; on `*to-date*` a `Present` checkbox stores `"Present"` | `""` |
| `full_date` | native date input | `""` |
| `phone-number` | tel input | `""` |
| `email` | email input | `""` |
| `profile-pic` | file input image/* → crop modal → `POST /api/image-upload {resumeId:<uuid-ts>, fileType, base64Image, fileName}` → `{success,url}`; stored `{profilepicname, profilepicurl}` (`profilepicdata` used for preview); `Click to upload photo`, `Uploading...`, `Edit`, remove | `{}` |
| `choice_selector` | pill buttons from `options.split(";")`, aria-pressed | `[]` |
| `multi_select_dropdown` | react-select multi | `[]` |
| `country_multi_select` | CountryPicker (synthesised for Employment, replaces authorized_us/canada/uk rows; label `Which countries are you authorized to work in?`) | `[]` |

- Required marks (` *`) for: personal `first-name, last-name, phone-number, email, job-title, experience-level, linkedin-url, city, country, profile-picture`; work `company-name, job-title, city, country, from-date, to-date`; education `institution-name, field-of-study, degree, city, country`; skill `category, values`. Error count per section computed with the empty rules of the table.
- Multi-entry: `add_more_text` button (skills: `Add Category`) adds index `n` with empty values; each entry card shows `{name} #{i+1}` (collapsed: first two field values), `Remove`, drag handle (aria `Drag to reorder`, dnd-kit, 150 ms). Remove deletes `<code>-*_i` and shifts higher indices down. Reorder rotates values across indices.
- Skill category inline edit: `Category (Programming, Web etc)` + `Save`, shows `Uncategorized` when empty; setting it sets `user-profile-skill-show-category=true`.
- Personal "extra fields" (`ProfileExtraFieldsManager`): collapsible `Add more fields(DOB, Nationality etc)` listing `group.extra_fields` not yet present; clicking adds `<code>_0 = ""`. Extra personal fields are re-ordered into rows: `[address, nationality]`, `[extra-link]`, `[dob, custom-field]`. Work experience gets a synthesised `work-experience-company-link` (`Company Link`, placeholder `https://company.com`) after company name.
- Legacy (non-drawer) wizard footer: `Previous`, `Save & Next` (toast `Profile updated successfully for {section}`), last: `Build Resume` (≥70%) or `Save`.

### 3.3 Upload/Refill modal (`ProfilePageModal`) [observed]
- Title `Upload Your Resume to Auto-fill Your Profile` / refill `Upload Your Resume to Refill Your Profile`; body `Save time and let our AI automatically extract details from your resume and fill your profile. No more manual typing.` / refill `… refill your profile. Your employment information will be preserved.`
- Dropzone `click to upload or drag and drop`, file chip + `Remove`; validation as §2.4. Upload starts immediately on select (`POST /api/resume/upload-file`).
- Checkbox (non-refill only) `Don't show this again on this device` → `localStorage.hideProfilePageModal`.
- Buttons `I'll Do It Manually`, `Upload & Auto-fill My Profile`.
- Credit hover box for unpaid users when credits enabled (`ai-checker` cost, default 3): `Supercharge your resume using AI ✨` / `😔 Oops! You are out of your free credits.`, `{balance}/{total} left`, `Your Resumeup credits are about to run out. Upgrade to Pro for unlimited access ⚡`, `Upgrade`, `Check with AI ({cost} credits)`.
- Progress list (status processing/completed): `Reading your resume...`, server status messages, `Extracted {section}`, `Processing next section...`, `Profile extracted successfully`, `Updating your profile...`; placeholder `Processing your file...`. Final toast `Profile updated successfully` / errors (`Request timed out. Please try again.`, `Something went wrong while extracting profile`).
- Error screen for 403/429: `You are not allowed to access this page` / `We got unusual number of requests from your account.` / `Oops! Something Went Wrong`, `Please try again after sometime or reach out to us through chat or at help@resumeup.com` → `Close`.
- Pricing dialog id `pricing-modal-profile-page`.

### 3.4 Profile completeness (`zr`) [observed]
4 groups × 25 points: personal (9 fields: first, last, phone, email, job-title, experience-level, linkedin, city, country), work-experience (6), education (5), skill (category, values). For each group: if no indexed keys → fraction of filled `_0` fields × 25; else 25 split equally across entry indices, each entry scored by filled fraction. Non-empty rules: profile-picture = non-empty object; skill-values = non-empty array or comma string with a token; arrays non-empty; strings trimmed. Result `min(round(sum),100)`. Threshold **70** to build a résumé from profile.

### 3.5 Account settings (`AccountSettingsPage`, `/dashboard/settings`) [observed]
- Left aside (role tablist, aria `Settings sections`): base tabs `General`, `Subscription`, `Others`; super-admin-only `Delete Account`, `DealFuel Admin` (hard-coded single-email allowlist — rebuild: role `platform_admin`); separator; conditional `Preferences` (menu `preferences`), `MCP Server` (menu `mcp_server`), `Twinny emails` (menu `twin`), `Referrals` (only when no agency or agency id = ResumeUp's own `c09a50f8-…` — i.e. **hidden on HiringNow**; rebuild may enable). `Logout` button (desktop in aside, mobile at bottom). Selected tab mirrored in `?tab=` (general removes it); invalid tab falls back to general.
- **General**: `My Account`; avatar (`user_metadata.avatar_url` or initial); `Profile Picture`; `Display name` (`user_metadata.name` or email local-part); `Email address`; `Update Password` → `/reset-password`.
- **Subscription** (`SubscriptionDetails`): heading `Subscription`. Paid: per subscription `Plan:` name, `Billing:` (`<Billing Model> · Every {n} {interval}s`, none for lifetime), `Amount:` `{plan_price_in_usd} {currency}`, dates `DD MMM YYYY - DD MMM YYYY` (or `Lifetime`), `Cancel` (if active and not lifetime) → external `config.cancellationUrl` when `billingMode==="external"` else modal `Cancel Subscription` / `To cancel your subscription, please reach out to us at` {support}; inactive → disabled `Not Active`. Free: `Plan: Free`, `Amount: 0.00 USD`. Then `plan_caps` list: each non-null key humanised (`auto_apply_limit` → `Auto Apply Limit:`) with value.
- **Others**: `Delete Account` / `We're sorry to see you leave. Please confirm your registered email below to delete your account.`; input `Email `; must equal user email (`Please enter your email` / `Please enter the correct email`) → confirm modal `Confirm Account Deletion` / `You are about to delete the account '{email}'. Please confirm.` / `Cancel` / `Delete` / `Deleting account...` → `POST /api/delete-account {email}` (header token). 401 → `Session expired, Please login again!`; 403/429 → message; success `Account deleted successfully`.
- **Admin Delete Account**: any email (regex) → same endpoint. **DealFuel Admin**: UUID code → `POST /api/dealfuel/deactivate {code}`. (Skip in rebuild.)
- **Preferences** (`UserPreferences`, résumé defaults): font family, date format (`Year Only` 2020 - Present / `Year and Full Month` / `Year and Month`), resume/cover-letter name format with preview + letter case, measurable results Yes/No, AI language, default template. Save `POST /api/user/preferences/update?user_id= {primary_language, primary_template, primary_font_family, primary_date_format, primary_naming_pattern, include_measurable_results, job_tracker_statuses}`. (Details belong to documents spec.)
- **Twinny emails**: one switch `New questions for you` — `When someone asks your Twinny something it can't answer. At most one email a day.`; toasts `Emails on`/`Emails off`; API `GET /api/twin/me/notifications` → `{data:{notifications:{inbox:bool}}}`, `PATCH /api/twin/me/notifications {inbox:bool}` [observed]; load error `Couldn't load your email settings.`, save error `That didn't save. Try again.`
- **Referrals**: §3.7.
- Legacy `/dashboard/subscription` page strings (Plan Type, Plan Began on, Plan Ends on, Current Subscription Status, Cancel Subscription) — superseded. [observed strings]

### 3.6 Profile data model [observed]
`ProfileDocument` (stored as `data_json` per user):
```jsonc
{
  "sections": [ /* subset of form sections the user has (codes + schema) */ ],
  "sectionsCount": { "user-profile-work-experience": 2, ... },   // entries per section
  "data": {                                                       // flat map
    "user-profile-personal-information-first-name_0": "Asha",
    "user-profile-work-experience-job-title_1": "Engineer",
    "user-profile-skill-values_0": ["Python","SQL"],
    "user-profile-personal-information-profile-picture_0": {"profilepicname":"a.png","profilepicurl":"https://…"},
    "user-profile-skill-show-category": true
  }
}
```
Form schema `GET /api/form?template_code=user-profile&locale=<l>` → `{data:{sections:[Section]}}`; `Section = {code, name, is_default, is_multiple, add_more_text, icon_url, groups:[{fields:[[[Field]]], extra_fields:[Field]}]}`, `Field = {code, type, label, show_label, placeholder, value, options ("a;b;c"), row, column, is_complete_row, show_ai_writer}`. Default sections = `is_default`; others are addable. Import keeps only `personal-information, work-experience, education, skill, employment-information` + certification/award/project if present.

Field codes seen in code:
- Personal (`user-profile-personal-information-`): `first-name, last-name, job-title (headline), experience-level, email, phone-number, city, country, address, linkedin-url, website-url, profile-picture, nationality, dob, extra-link, custom-field`.
- Employment (`user-profile-employment-information-`): `authorized-countries` (synth., ISO codes), `authorized_us, authorized_canada, authorized_uk` ("Yes"/"No"); others (visa/sponsorship, gender, ethnicity, veteran, disability, lgbtq) come from schema — names not in bundle.
- Work (`user-profile-work-experience-`): `job-title, company-name, company-link, city, country, from-date, to-date, description`.
- Education (`user-profile-education-`): `institution-name, degree, field-of-study, city, country, from-date, to-date, grade, description`.
- Skill (`user-profile-skill-`): `category, values, show-category`.
- Project / Certification / Award: `title, role|issuer, city, country, from-date, to-date, date, description, *-url`.
- Apply-time extras (salary expected/current + currency + period, notice period, earliest start date, relocation + targets, street/state/postal, DOB) — stored by the apply-details flow (other spec).

`sectionsCount` recompute (`66332.W`): for each section code, max index found among keys `code-*_N` + 1, min 1, max with existing.
Load: `GET /api/form…` and `GET https://api.resumeup.ai/users/{id}/profile` in parallel; both cached in `localStorage` (`formData`, `profileData`) for 2 h. If profile has no sections → initialise with default sections and save.
Save: `PUT https://api.resumeup.ai/users/{id}/profile {data_json}` (invalid UUID → abort with toast `We couldn't save your changes. Please reload the page and try again.`); then refresh localStorage, `POST /api/twin/profile-saved {user_id}`; `window.postMessage({type:"PROFILE_UPDATE", data, action:"UPDATE"})` on every change (Chrome extension sync).
Chat tool: `POST /api/profile/update {updates:[{key,value}]}` → `{ok, applied}` (assistant "updateUserProfile" tool).

### 3.7 Referrals [observed]
- `GET /api/referrals/me` → `{success, data: ReferralDetails}`; `ReferralDetails = {enabled, referral_code, referrals_per_reward (default 3), reward_days (default 7), referrals_available, friends_joined, has_active_subscription, active_reward_expires_at, referrals?: [{id, email, status: verified|pending|rejected, signed_up_at}]}`.
- Derived: `rewardsReady = floor(available / perReward)`, `progress = available % perReward`.
- Link: `https://resumeup.ai/refer/{code}` on app.resumeup.ai, else `{origin}/refer/{code}`. Share text: `Hey! Looking to update your resume? Check out ResumeUp: {link}\n\nSigning up through my link helps me earn Premium.` Share to WhatsApp (`wa.me/?text=`), Facebook sharer, LinkedIn share-offsite; copy button (`Copy referral link` → `Link copied` 2.5 s; error `Couldn't copy the link. Please try again.`).
- Activate: `POST /api/referrals/premium/activate` → requires `data.status`; then clear `subscription-details` cookie and refetch user details. Error `Couldn't activate Premium. Please try again.`
- **ReferralRewardCard** titles: `Your Premium week is active` (with `Premium until {date}. Keep inviting friends for your next week.`), `Your Premium week is ready` (+ `Activate {days} days of Premium` / `Activating...`), `Invite friends, enjoy Premium` (+ `Refer {needed} friends and unlock {days} days of Premium.`); saved weeks note `{weeks} week(s) saved. Activate your next week after your current membership ends.`; circular progress (aria `Progress toward your next Premium week`, `{progress}/{needed}`), `Your next Premium week`, `{n} more friend(s) to unlock {days} days of Premium`. Compact variant: `Refer {needed} friends` / `Get {days} days of Premium`, `View referrals` → `/dashboard/settings?tab=referrals`.
- **Rules dialog** (`How referrals work`): eyebrow `Refer & Earn`, title `How referrals work`, `Invite friends who are new to ResumeUp. Every {needed} who join get you {days} days of Premium.` Steps: `Share your link` (Send it to friends who are new…), `They join` (They sign up through your link, verify their email and sign in.), `Activate Premium` (Every {needed} friends unlock {days} days. Activate it in Account settings, Referrals.). Rewards: `You get {days} days of Premium for every {needed} friends who join.`, `Premium starts when you activate it. Extra referrals are saved for later.`, `Your friend gets a free ResumeUp account.` Doesn’t count: own other emails incl. Gmail dots/+tags; disposable addresses; same friend twice.
- **Settings › Referrals** list: `Friends who joined`, `{n} verified`; rows avatar initial, email, signed-up date (`d MMM yyyy`) or `Signed up`, status pill `Verified` / `Awaiting verification` / `Not eligible`; empty `No friends have joined yet. Share your referral link to get started.`; `Signup details aren't available yet. Your reward total is up to date.` (no list); disabled `Referrals aren't available for this account.`; error `Couldn't load your referrals. Try again`.
- **Download gate** (`ReferralDownloadOption`): paid → `Continue to download`; else `Get Unlimited ATS Friendly Downloads with Pro` + `Upgrade`, `or`, compact referral card.
- Rebuild: keep referrals as a growth feature but the reward ("Premium days") is moot when everyone is on the top plan — keep counters only, or hide.

### 3.8 Notifications/email settings
Only Twinny email toggle exists in settings (above) [observed]. Agency transactional email templates (§5.3). Auto-apply digest flags live in job-autopilot settings (`digest_enabled`) [observed default].

---

## 4. Plans, quotas & gating

### 4.1 Entitlement data [observed]
`GET /api/user/details?user_id=&brand_domain=` → `{success, data: UserDetails}`:
`{user_type, agency_id, agency_name, agency_is_our_platform, is_subscribed, plan_name, plan_id, plan_price, plan_currency, plan_billing_model (recurring|one_time|lifetime), plan_billing_interval (day|week|month|year), plan_billing_interval_count, subscription_start_date, subscription_end_date, subscription_status, plan_caps:{…}, menu_json:[MenuItem]}`.
Cached in Redux + cookie; refetched when the subscription end date has passed.
Derived `SubscriptionDetails = {is_paid: is_subscribed, plan_caps, subscriptions:[{end_date, start_date, plan_name, plan_description, plan_billing_model, plan_billing_interval, plan_billing_interval_count, plan_currency, plan_id, plan_price_in_usd, status: active|inactive}]}`.
`user_type` values: `regular_user, user, expert_admin/user/team_member, organization_admin/user/team_member, partner_admin/user/team_member, friends_and_family_admin`. Admin set = `expert_admin, organization_admin, partner_admin, friends_and_family_admin`.
`menu_json` ids referenced: `dashboard, my_documents{submenus}, jobs{submenus incl. job_tracker}, job_autopilot, apply_agent, profile, account_settings, preferences, mcp_server, twin, contacts, chrome_extension{config.extension_url}, checklist, enterprise_dashboard{submenus: brand_settings{actions, config.custom_domain_allowed}, user_management{actions:[add_user], config:{allowed_invite_roles, show_reports}}}`. Dashboard tabs allowed = mapped from menu_json + always `subscription, account, resumeup-gpt, tools, mock-interview`; fallback list when no menu_json: dashboard, resumes, cover-letters, resignation-letters, jobs, contacts, subscription, account, resumeup-gpt, profile, settings, tools, mock-interview.

### 4.2 Public plans (HiringNow site) [observed `site_pricing.txt`]
| Plan | Price | Auto-applies | Other quotas/features |
|---|---|---|---|
| Free | $0, no card | **10, one-time** | job matches + match score; résumé & CL tailored per application; job tracker + Chrome autofill; **1 résumé, 1 cover letter, basic templates**; ATS score |
| Pro | $29/mo (or $59/quarter ≈ $20/mo; "Save 33%") | **100 / month** | unlimited résumés & CLs; all premium templates; job matching, tracker, extension; **1 search profile**; top-up packs |
| Autopilot (featured) | $49/mo (quarterly ≈ $0.11/app → ~$99/qtr [inferred]) | **300 / month** (~10/day) | everything in Pro; approve each or approve in advance by rules; **up to 3 search profiles**; priority queue + instant alerts |
| Autopilot Max | $99/mo (quarterly ≈ $0.07/app → ~$210/qtr [inferred]) | **1,000 / month** (~33/day) | everything in Autopilot; **up to 10 search profiles**; highest queue priority; priority support |
FAQ: quota resets monthly ("renew every 30 days from the day your plan started" [observed in upgrade copy]); top-up packs on paid plans.

### 4.3 Quota counters in code [observed]
- **Auto-apply quota**: returned by `GET /autopilot-apply/applications?limit&offset[&bucket][&q]` as `data.quota = {remaining, limit, purchased_remaining, free (bool), plan_name}`. Label: free → `{remaining} of {limit} free auto-applies left[, plus {n} top-up(s)]`; paid → `{remaining} of {limit} auto-applies left this month[ on {plan}][, plus {n} top-up(s)]`. When `remaining<=0 && purchased_remaining<=0` show an upgrade pill → opens global pricing dialog.
- Apply errors: `error_code:"quota_exhausted"` → `You've used your auto-applies. Upgrade to keep applying.` (title `You've used your auto-applies`, detail `Your plan's auto-apply allowance is used up. Upgrade to keep applying.`, action upgrade); `daily_cap` → `That's today's applications used` / `You have reached the daily limit you set. This one can go tomorrow.`; `already_applied`.
- **Upgrade options**: `GET /api/autoapply-upgrade-options` → `{success, data:{status, upgrade:{agency_id, current_plan, plans[], blocked: "highest_plan"|"not_replaceable", carries_over}}}`; Plan = `{id, name, description, price, currency, billing_interval, billing_interval_count, auto_apply (null = unlimited), price_id}`.
- **AI credits** (résumé-builder era features): `GET /subscription/credits?user_id=` → `data.credits = {credit_balance, total_credits}`; costs from `GET /configs` key `credits_cost` (cookie `resume-configs`, 24 h). Default costs: `ai-writing` 1, `ai-checker` 3, `extract-keywords` 5, `generate-cover-letter` 2, `generate-resignation-letter` 2, `translate-resume` 3; "Build with AI" = `ai-checker + extract-keywords`.
- **plan_caps**: free-form map displayed on Subscription tab (keys unknown; non-null only).
- **Feature packs / top-ups**: `GET /api/feature-packs` → `data.feature_packs[] = {id, feature_code, payment_provider_config:{pricing_table_script, test_pricing_table_script}}` (localStorage `feature-packs_<agencyId>`, 1 h). Rendered as Stripe pricing tables filtered by `featureCodes`. Seen feature code: `mock_interviews` (dialog `mock-interview-upgrade-modal`, title `Upgrade your plan`, fallback `You've run out of credits for this feature.`).
- Server status codes used for gating: **410** = out of credits/quota → open the relevant pricing dialog; **403/429** = blocked/rate-limited popup; **515** = stale → refresh; **404** on build-from-profile = `Your profile is not complete, please fill your profile`.

### 4.4 Gating rules [observed]
- Credit-gated action: allowed if `is_paid` **or** `config.isCreditsEnabled === false`; else if `config.noSupportCredits` → open pricing dialog immediately; else show `PaidInfoPopup` (balance vs cost). PaidInfoPopup copy: `Supercharge your content using AI ✨` / `😔 Oops! You are out of your free credits.`; `{balance}/{total} left`; `Your credits are about to run out. Upgrade to Pro for unlimited access ⚡`; buttons `Upgrade` and `{actionLabel} ({cost} credits)` (only when balance ≥ cost).
- Premium template: `UpgradeButton` info bubble — paid: `You're a Pro ⚡ user! You already have access to this template - start building your resume now!`; else description + `Upgrade`.
- Downloads: referral/Upgrade gate (§3.7).
- Pricing dialog ids (each a `<dialog>` with `PricingCardsPopScreen`): `global-pricing-modal` (opened by `openUpgrade(reason)`, `data-reason`), `pricing-modal`, `-ai-checker`, `-ai-writer`, `-ai-writer-1`, `-analyze-cover-letter`, `-analyze-resume`, `-builder`, `-builder-2`, `-builderpage`, `-cover-letter`, `-cover-letter-report`, `-coverletter-builder-ai`, `-download`, `-profile-page`, `-report`, `-resignation-letter`, `-resignationletter-builder-ai`, `-save-resume`, plus `mock-interview-upgrade-modal`.

### 4.5 Upgrade popups [observed]
- **PricingCardsPopScreen**: header brand logo + close; title `Pricing` / `Upgrade to Premium`. If `billingMode==="external"` and `checkoutRedirectUrl` → opening the dialog redirects there. Content:
  1. If logged in and `/api/autoapply-upgrade-options` returns data → **UpgradePlanCards**: `Your plan now: {name} · {price} {per month|every n months} · {N auto-applies a month|Unlimited auto-applies}`; cards (name, price, interval, auto-applies, description, `Upgrade to {plan}` / `Opening the payment page…`) → `POST /api/stripe/create-checkout {priceId, mode:"subscription", agencyId, customer_data:{metadata:{price_id, plan_id}}}`; footer `You pay the full price of the new plan today. Your current plan ends at once, with no refund for the days left on it, and the new plan starts with a fresh month.` + carry-over `The {n} auto-applies you have left on {plan} are added to your first month on the new plan.` Blocked states: `You're on our highest plan` — `{plan} is the top plan here, so there is no higher one to move to. Your auto-applies renew every 30 days from the day your plan started.`; `This plan can't be changed here` — contact support. Error `We couldn't open the payment page. Please try again.`
  2. Else **StripePricingCards**: embeds `config.stripePricingTableScript` (HiringNow has 3 tables) with `client-reference-id = {userId}___{host_with_underscores}___{agencyId}` and `customer-email`; guests see overlay `Sign in to purchase`; footer `you'll get access to all the features—no need to worry, we've got everything covered 😉`. Admin user types → `You're an Admin` / `You are logged in as an admin and already have full access to all features.` / `If you need to manage your subscription, please contact support.`; team-member/org-user types (when payments not allowed) → `Contact your Admin` / `As a member of your organization, you need admin approval to upgrade to Pro.` / `Please contact your administrator…`.
- Legacy `/api/create-checkout-session {priceId, mode, customer_data:{metadata:{user_id,user_email,user_name,plan_name}}}` used by ResumeUp's own enterprise pricing table (Expert/Organization plans) — not needed.

### 4.6 Rebuild policy: unlock everything at "Autopilot Max", keep counters [inferred design]
Implement a single server-side `entitlements` service; never return 410 for quota/credits.
```ts
const PLAN = { code: "autopilot_max", name: "Autopilot Max", is_paid: true,
  billing_model: "recurring", billing_interval: "month", price: 0, currency: "USD" };
const CAPS = {                       // shown on Settings › Subscription (plan_caps)
  auto_apply_monthly: 1000, search_profiles: 10, resumes: null /*unlimited*/,
  cover_letters: null, premium_templates: true, top_ups: false,
  queue_priority: "highest", priority_support: true };
```
- `/api/user/details`: `is_subscribed:true, plan_name:"Autopilot Max", plan_caps: CAPS, subscription_end_date: null (or far future)`; `menu_json` includes every feature.
- Brand config: `isCreditsEnabled:false`, `isPaymentAllowed:false`, `noSupportCredits:true` (never reached), `billingMode:"managed"`.
- Auto-apply quota: keep a per-user monthly counter (`period_start` = account creation anniversary, 30-day window) and return `{remaining: max(0,1000-used), limit:1000, purchased_remaining:0, free:false, plan_name:"Autopilot Max"}`; **soft** limit only (log, do not block) unless ops decide otherwise. Keep `daily_cap` (user-set) enforcement.
- Credits: keep usage counters per action key (`ai-writing`, `ai-checker`, …) for analytics; `credit_balance` irrelevant.
- `/api/autoapply-upgrade-options` → `{status:true, upgrade:{plans:[], blocked:"highest_plan", current_plan:{…1000 auto_apply…}}}` so any stray upgrade dialog shows "You're on our highest plan".
- Hide all `Upgrade` buttons, PaidInfoPopup, referral download gate, pricing dialogs, feature-pack tables; Subscription tab shows plan + caps, no Cancel.
- Search profiles ("lanes") cap 10 — enforce in lane creation (other spec).

---

## 5. Enterprise / agency (white-label) dashboard

### 5.1 Routes & access [observed]
- `/dashboard/enterprise` (`EnterpriseDashboard`, shown when `menu_json` has `enterprise_dashboard`); `/dashboard/agency` (`UserManagementContent`, when it has submenu `user_management`). Active view/section persisted in `sessionStorage` (`enterprise-dashboard-active-view` = `settings|users`, section default `brand`); `?tab=users|settings`.
- Section nav (group → item), each visible only if `brand_settings.actions` contains the action: **Brand Settings**: `Brand` (`brand`), `Custom Domain` (`custom_domain` and `config.custom_domain_allowed`), `SSO & Auth` (`sso_and_auth`), `Emails` (`emails`); **Payments**: `Payments` (`payments`); **Integrations**: `Integrations` (`integrations`). Page header `Settings` / `User Management`.

### 5.2 Brand settings [observed]
- Load `GET /api/agency/brand-settings/get?agency_id=` + `GET /api/agency/email-templates?agency_id=` (header token). Response fields: `name, logo_url, favicon_url, primary_color, secondary_color, custom_domain_url, custom_domain_verification_status, custom_domain_verification_token, custom_domain_acme_txt_name/_value, smtp_enabled, email_sender, email_address, smtp_host, smtp_port, smtp_username, smtp_password, smtp_security, smtp_status, terms_of_service_url, privacy_policy_url, support_email_address, google_tag_manager_id, intercom_app_id, pricing_plans[], jwt_key (masked "••••"), is_chat_support_enabled, agency_brand_payment_settings.payment_provider_settings{stripe_secret_key, pricing_table_script, webhook_secret_key}`.
- Save (auto on blur per field + `Save` button) `PUT /api/agency/brand-settings/update?agency_id= {name, logo_url, favicon_url, primary_color, secondary_color, smtp_enabled, email_sender, email_address, smtp_host, smtp_port, smtp_username, smtp_security, [smtp_password], terms_of_service_url, privacy_policy_url, support_email_address, google_tag_manager_id, intercom_app_id}`; toasts `Settings saved successfully!` / `Error saving settings: …`.
- **Brand** page: `Brand Identity` / `Define how your platform appears to every user`; card `Agency Information` (Agency Name placeholder `Your Agency Name`; Support Email `support@youragency.com`, hint `Contact email used for customer support`); card `Logo & Visual Assets` (`Favicon` `.ico or .png, 32x32px recommended`; `Company Logo (Horizontal)` `.png, .svg, max 5MB, transparent background`; dropzone `Upload a file` `or drag and drop`, `Preview`; upload `POST /api/upload-images {folderPath:"enterprise", agencyId:<uuid-ts>, fileType, base64Image, fileName}`); card `Brand Colors` (`Primary Color` – Buttons, CTAs, links; `Secondary Color` – Hover states, highlights; hex input `#000000`); card `Legal & Policy URLs` (Terms `https://youragency.com/terms`, Privacy `https://youragency.com/privacy`). Defaults: primary `#4A00FF`, secondary `#C9B3FF`.
- **Custom Domain**: `Use your own domain to keep users fully within your brand experience`; input `resume.youragency.com`, `Setup Guide`; `POST /api/agency/brand-settings/add-domain?agency_id=&domain_url=` → verification status/token/acme fields; `Verification Status:` + `Refresh` (`GET …/verification-status`); `DNS Records` table (Type/Name/Value/Copy): `CNAME {domain} → enterprise.resumeup.ai` (rebuild: our own target).
- **SSO & Auth**: `SSO Secret Key` — `Signs JWT tokens for Single Sign-On`. Empty: `No Secret Key Generated` / `Generate a secret key to enable SSO authentication for your agency.` / `Generate Secret Key` (`Generating...`) → `POST /api/agency/jwt-secret-key?agency_id=` → `{jwt_key}` (shown once: `Copy this key now and store it safely. It will not be shown again.`; afterwards masked with `For security the key is shown only once…`). `Copy`, `Regenerate` → confirm `Regenerate SSO Secret Key` / `Keep this key secure. Regenerating will invalidate all existing SSO tokens and users will need to re-authenticate.` Consumed by `/signin?token=` (§1.7).
- **Emails**: `Email Configuration` / `Configure your sending infrastructure and email templates`. `Custom SMTP Server` toggle (`Connect your own email provider for complete control`): Email Sender Name, Email Address `noreply@youragency.com`, app-password note, SMTP Host `smtp.gmail.com`, Port `587`, Username, SMTP Password, Encryption `None|TLS (Recommended)|SSL` (values `none|tls|ssl`); `SMTP Connection:` status + `Test Connection` (`Testing...`) → `GET /api/agency/brand-settings/smtp-status?agency_id=` → `{status, message|detail}`. `Email Templates` list (§5.3).
- **Payments**: `Stripe Payment Configuration` — `Webhook Endpoint URL` (read-only `https://api.resumeup.ai/enterprise/webhook/stripe?agency_id={id}` + copy), `Stripe Webhook Secret` `whsec_...`, `Stripe Secret Key` `sk_live_...`, `Stripe Pricing Table Script` (textarea), security note; all three required (`Please fill in all required Stripe payment settings fields.`) → `POST /api/agency/brand-payment-settings {agency_id, payment_provider:"stripe", payment_provider_settings:{pricing_table_script, stripe_secret_key, webhook_secret_key}}`. Empty state `No Payment Configuration` + `Add Payment Configuration`. `Custom Pricing Plans` (`Manage subscription plans for your agency`, `Add Plan`, `Edit`, empty `No custom pricing plans configured.` / `Add plans to track your Stripe pricing.`). Plan modal (`Add Pricing Plan`/`Edit Pricing Plan`): Plan Name* (`Enterprise pro plan`), Payment Provider Price ID (`price_1ABC...`), Billing Model `Recurring|One time|Lifetime`, Duration `Bill Every` n + Interval `Day|Week|Month|Year` (recurring only), Currency `USD/CAD/EUR/GBP/INR/AUD`, Price (`99.99`), Description. `POST /api/agency/brand-plans {name, description, agency_id, billing_model, billing_interval, billing_interval_count, price, currency, plan_type:"organization_user", payment_provider:"stripe", payment_provider_price_id, icon:null}`; `PUT` same with `plan_id`. **Rebuild: omit Payments entirely (no payment).**
- **Integrations**: `Google Tag Manager` (`GTM Container ID`, `GTM-XXXXXXX`, `Format: GTM- followed by alphanumeric characters`); `Intercom Chat` (switch → `PUT brand-settings/update {is_chat_support_enabled}`, toasts `Chat support enabled/disabled`; `Intercom App ID` `e.g. z7nkvmwy`, `Lowercase alphanumeric characters only`; disabled hint `Enable chat support to configure the Intercom App ID.`).

### 5.3 Email templates (`EmailTemplatesContent`) [observed]
Templates (code / slug / default subject): `invite_user` / `invite-user` / `You are invited to {{AgencyName}}` (Invite users who don't yet have an account to sign up); `welcome_email` / `welcome-email` / `Welcome to {{AgencyName}}!` (Sent when a new user successfully registers…); `reset_password` / `reset-password` / `Reset your {{AgencyName}} password`; `verify_email` / `verify-email` / `Verify your {{AgencyName}} email` (OTP valid 10 minutes per default body). List rows: name, description, `Edit >`. Editor: breadcrumb, `Save Template` (`Saving...`), `Subject Line` (`Enter email subject...`), `Email Body (HTML)` Monaco editor with `Edit`/`Preview` toggle, `Insert Placeholder` chips (`{{OTP}}` code, `{{AgencyDomain}}` custom domain URL, `{{AgencyName}}`, `{{UserName}}`, `{{Email}}`, `{{ConfirmationURL}}`) inserted at last-focused field (toast `Click on Subject or Body field first…`). Preview substitutes `123456`, domain, name, `John Doe`, `john@example.com`, `{domain}/confirm?token=abc123`. Save `POST /api/agency/email-template {name, description, agency_id, subject_line, body_html, code}`. `Template not found` / `Go back to templates`. The same template codes are what `/api/auth/send-otp` uses (`verify_email`, `reset_password`).

### 5.4 Brand runtime config (client `configData`) [observed, HiringNow values]
`appName:"HiringNow.AI"`, `appLogo`, `faviconUrl`, `primaryColor:"#0b4a45"`, `secondaryColor:"#e3f4f1"`, `stripePricingTableScript`, `termsOfServiceUrl:"https://hiringnow.ai/legal/terms"`, `privacyPolicyUrl:"https://hiringnow.ai/legal/privacy"`, `contentCopySettings:null`, `noSupportCredits:false`, `hideSupportChat:false`, `hideGoogleOAuth:false`, `supportEmail:"help@hiringnow.ai"`, `agencyId:"006305d6-0d75-4ad8-a665-3b8c6114e0eb"`, `isOurPlatform:true`, `isPaymentAllowed:true`, `billingMode:"managed"` (`external` uses `checkoutRedirectUrl`/`cancellationUrl`), `googleTagManagerId:""`, `isCreditsEnabled:true`, `intercomAppId:""`, `isLocalizationSupported:false`, `defaultLocale:"en"`, `logoutRedirectUrl:null`, `isEnterpriseMode:true`, plus legacy ResumeUp keys (`stripe.plans`, `enterprisePlans`, `mailgun`, `colors.main:"#4A00FF"`, `auth.loginUrl:"/signin"`, `callbackUrl:"/dashboard"`).
`AgencyUnavailable` screen: title `This website is currently unavailable`; body `We are not able to load this site right now. Please contact {name} support for help.` (or `… Please check back a little later.`); `Need help in the meantime? Write to {supportEmail}`.

### 5.5 Theme variables [observed]
All colours are space-less RGB triplets used as `rgb(var(--x))` / `rgba(var(--x),a)` by Tailwind tokens (`bg-brand-primary`, `text-dashboard-secondary-text`, …).
HiringNow overrides (RSC `:root`): `--p-hover:0.7234 0.1884 150.33; --p:0.3705 0.0603 186.74` (DaisyUI oklch), `--upgrade-cta-background:11,74,69; --upgrade-cta-text:255,255,255; --header-primary-text:0,0,0; --header-secondary-text:76,84,95; --header-active-text:255,255,255; --header-active-background:11,74,69; --dashboard-primary-text:0,0,0; --dashboard-secondary-text:76,84,95; --dashboard-active-text:255,255,255; --dashboard-active-background:11,74,69; --loading-spinner(-light|-gray|-white|-black):227,244,241; --brand-primary:11,74,69; --documents-primary-text:0,0,0; --documents-secondary-text:76,84,95; --documents-active-text:255,255,255; --documents-active-background:11,74,69; --builder-active-text:255,255,255; --builder-active-background:11,74,69; --resume-active-background:11,74,69; --resume-active-text:255,255,255; --coverletter-active-background:11,74,69; --coverletter-active-text:255,255,255; --resignation-active-background:11,74,69; --resignation-active-text:255,255,255; --jobtracker-primary-text:0,0,0; --jobtracker-secondary-text:76,84,95; --jobtracker-active-text:255,255,255; --jobtracker-active-background:11,74,69; --jobtracker-star:11,74,69; --autopilot-active-background:11,74,69; --autopilot-active-text:255,255,255; --autopilot-tint:231,237,236; --autopilot-tint-soft:243,246,246`.
Full default variable set (CSS `7dadc22235ddd851.css`, defaults = ResumeUp purple 73,0,255): `--container-width-{lg,xl,2xl,3xl}`, `--main-bg-color`, `--upgrade-cta-{background,text}`, `--header-{primary,secondary,primary-text,secondary-text,active-text,active-background}`, `--dashboard-{primary,secondary,border,primary-text,secondary-text,active-text,active-background}`, `--loading-spinner{,-light,-gray,-white,-black}`, `--brand-{primary,secondary}`, `--{success,warning,error,info}-global`, `--documents-{primary,secondary,card-bg,border,primary-text,secondary-text,muted-text,active-text,active-background,success,warning,error,skeleton}`, `--resume-*`, `--coverletter-*`, `--resignation-*` (`primary,secondary,border,primary-text,secondary-text,active-text,active-background`), `--builder-{background,primary,secondary,input,border,primary-text,secondary-text,muted-text,active-text,active-background,error,success,warning}`, `--profile-{background,primary,secondary,border,primary-text,secondary-text,active-text,active-background}`, `--jobtracker-{primary,secondary,border,primary-text,secondary-text,muted-text,active-text,active-background,star}`, `--autopilot-{primary,secondary,tertiary,bg,border,border-strong,primary-text,body-text,secondary-text,muted-text,faint-text,active-text,active-background,tint,tint-soft}`; shadcn HSL tokens `--background, --foreground, --card, --popover, --primary, --secondary, --muted, --accent, --destructive, --border, --input, --ring, --radius:0.5rem`.
Derivation [inferred]: server renders `:root` overrides from the agency's `primary_color` (→ all `*-active-background`, `--brand-primary`, `--upgrade-cta-background`, `--jobtracker-star`, DaisyUI `--p`) and `secondary_color` (→ `--loading-spinner*`), tints computed as light mixes. A helper `isDark(hex)` (relative luminance < 0.5) exists for choosing contrast text. [observed helper]

### 5.6 User management (`UserManagementContent`, `/dashboard/agency`) [observed]
- Stats cards (`GET /api/agency/users/overview/v2?agency_id=` → `{total_users, free_users, subscribed_users, maximum_allowed_users, total_resumes_count, subscription_end_date}`): `Registered Users`, `Subscribed Users`, `Free Users`, `Max Subscribed Users`, `Total Resumes Count`, `Subscription Expires On` (reports gated by `config.show_reports`).
- Header `User Management` / `Manage your team members and their roles`; `Add New User` (if action `add_user`).
- Filters: status `All Status|Active|Not Subscribed`, role `All Roles|…` (`allowed_invite_roles`), search `Search by name or email...`, subscription start/end date filters (`subscription_start_date` + ` 00:00:00`, end + ` 23:59:59`).
- List: `GET /api/agency/users/v2?agency_id=&search_query=&page=&page_size=10[&user_type&status&subscription_start_date&subscription_end_date]`, infinite scroll (IntersectionObserver). Row: coloured initials avatar (8-colour palette by first letter), name (click → impersonate, admins only), email, Role pill (`Admin`/`User`/`Team Member`/`Regular User`), Status (`Active` when status set, start set and end ≥ today; else `Not Subscribed`), `Start Date`, `End Date`, `Created` (`dd MMM yyyy`, `-`), `Actions` menu `Edit User` / `Delete User` (not for admins). Loading `Fetching Users...`.
- Add/Edit modal: `Add New User` (`Fill in the details to invite a new user.`) / `Edit User` (`Update the user details below.`); `Name *` (`Jessica`), `Email *` (`jessica@email.com`, add only), `Role *` (`Select Role`), `Start Date`, `End Date`; validation `Name, Email, Role required`, `End date cannot be before start date` (`End date must be on or after the start date.`); `Add User` / `Update User`. Add → `POST /api/agency/users/add?agency_id= {name,email,user_type,subscription_start_date?,subscription_end_date?}` (`data.status false` → error); Edit → `PUT /api/agency/users/update {agency_id, agency_user_id, name, user_type, …dates}`. Toasts `User Added Successfully.` / `User Updated Successfully.` / `User Deleted Successfully.`
- Delete confirm: `Delete user` / `Are you sure you want to delete {name}? This action cannot be undone.` → `DELETE /api/agency/users/delete?agency_id=&agency_user_id=`.
- **Impersonation**: admin clicks a user → `/dashboard/user/<base64(JSON{id,name})>`; the API client then appends `user=<base64({id,name})>` to every request and rewrites `user_id` in query/body/FormData to the target id; `act_as_user_id` used by résumé streams. Clicking an admin row goes to own `/dashboard`.
- Agency user subscription = manual date range (start/end) set by admin — effectively "comp" access.

---

## 6. API endpoint summary

| Method | Path | Request | Response | Src |
|---|---|---|---|---|
| POST | /api/enterprise/signin | {email,password} | {status,message,session{access_token,refresh_token}} | obs |
| POST | /api/enterprise/signup | {email,password,brand_domain,agency_id} | {status,message,email_verification_required} | obs |
| POST | /api/enterprise/resend-otp | {email,brand_domain} | {status,message} | obs |
| POST | /api/auth/send-otp | {email,brand_domain,template_code:verify_email\|reset_password} | {status,message} | obs |
| POST | /api/enterprise/google-onetap-signin | {id_token,nonce} | {status,session,message} | obs |
| POST | /api/auth/sso | hdr Authorization Bearer, X-Domain | {success,message,magic_link} | obs |
| GET | /api/auth/callback?redirect_to= | OAuth code | redirect | obs ref |
| POST | /api/stripe/create-checkout | {priceId\|plan,mode?,agencyId,customer_data.metadata} | {url} | obs (drop) |
| GET | /api/user/details?user_id&brand_domain | – | {success,data:UserDetails} | obs |
| POST | /api/referrals/claim | {referral_code,link_opened_at} | {data{retry}} | obs |
| GET | /api/referrals/me | – | {success,data:ReferralDetails} | obs |
| POST | /api/referrals/premium/activate | – | {success,data{status,message}} | obs |
| GET | /api/form?template_code=user-profile&locale | – | {data{sections}} | obs |
| GET/PUT | api.resumeup.ai/users/{id}/profile | PUT {data_json} | {data} | obs |
| POST | /api/resume/upload-file (axios) | multipart file,user_id | {success,data{upload_id}} | obs |
| POST | /api/profile/import/stream | {upload_id}, hdr token | SSE status/section/done/error | obs |
| POST | /api/profile/update | {updates[{key,value}]} | {ok,applied,error} | obs |
| POST | /api/image-upload | {resumeId,fileType,base64Image,fileName} | {success,url,message} | obs |
| POST | /api/twin/profile-saved | {user_id} | – | obs |
| POST | /api/delete-account | {email}, hdr token | {success,message,statusCode} | obs |
| POST | /api/user/preferences/update?user_id | prefs | – | obs |
| GET | /subscription/credits?user_id | – | {data{credits{credit_balance,total_credits}}} | obs |
| GET | /configs | – | {data{credits_cost,…}} | obs |
| GET | /api/feature-packs | – | {data{feature_packs[]}} | obs |
| GET | /api/autoapply-upgrade-options | – | {success,data{status,upgrade}} | obs |
| GET | /autopilot-apply/applications | limit,offset,bucket,q | {data{applications,counts,quota}} | obs |
| GET/PUT | /job-autopilot/settings | settings diff | {data{settings,status}} | obs |
| GET | /job-autopilot/roles | – | {data{categories}} | obs |
| GET | /job-autopilot/locations?limit&q | – | {data{countries,localities}} | obs |
| GET/DELETE | /autoapply-mail; POST /connect, /settle | {provider,redirect_url,consented} | {connection_status,…}/{status,url} | obs |
| GET | /api/agency/users/overview/v2?agency_id | – | stats | obs |
| GET | /api/agency/users/v2?… | filters | {data:[AgencyUser]} | obs |
| POST | /api/agency/users/add?agency_id | {name,email,user_type,dates} | {success,data{status,message}} | obs |
| PUT | /api/agency/users/update | {agency_id,agency_user_id,name,user_type,dates} | {success} | obs |
| DELETE | /api/agency/users/delete?agency_id&agency_user_id | – | {success} | obs |
| GET | /api/agency/brand-settings/get?agency_id | – | brand | obs |
| PUT | /api/agency/brand-settings/update?agency_id | brand fields | {success} | obs |
| POST | /api/agency/brand-settings/add-domain?agency_id&domain_url | – | {data{custom_domain_*}} | obs |
| GET | /api/agency/brand-settings/verification-status?agency_id | – | {data{…}} | obs |
| GET | /api/agency/brand-settings/smtp-status?agency_id | – | {data{status,message}} | obs |
| POST | /api/agency/jwt-secret-key?agency_id | – | {data{jwt_key}} | obs |
| GET | /api/agency/email-templates?agency_id | – | {templates[{code,subject_line,body_html}]} | obs |
| POST | /api/agency/email-template | {name,description,agency_id,subject_line,body_html,code} | {status\|success,message} | obs |
| POST/PUT | /api/agency/brand-plans | plan fields | {success,data{plan_id}} | obs (drop) |
| POST | /api/agency/brand-payment-settings | stripe settings | {success} | obs (drop) |
| POST | /api/upload-images | {folderPath:"enterprise",agencyId,fileType,base64Image,fileName} | {success,url} | obs |

AgencyUser (list item): `{id, user_id, name, email, user_type, created_date, subscription_status, subscription_start_date, subscription_end_date}`.

---

## 7. Constants & algorithms (quick reference)
- OTP resend cooldown 60 s; password min 6; résumé file ≤ 2 MB, `.pdf|.docx`; profile/form cache 2 h; subscription cookie 24 h; user-details cookie 7 d; configs cookie 24 h; feature packs 1 h; import stream timeout 360 s; location search debounce 250 ms, max 80 chars, limit 12; AgencyUnavailable reload throttle 15 s; referral code regex `^[0-9A-Za-z]{1,22}$`; referral defaults 3 friends → 7 days; profile completeness threshold 70; default credits cost table §4.3; default autopilot settings §2.4.
- Safe redirect: `returnTo` must start with `/` and second char not `/` or `\`.
- Subscription "expired" check: `end_date` falsy → not expired; invalid date or ≤ now → expired.

---

## 8. Open questions / gaps
1. **Onboarding route code is missing** from the capture (only dictionary + shared modules). Unknown: exact step order per variant, which variant HiringNow uses, how the wizard is triggered (server redirect to `/onboarding` when profile empty / `onboarding_step !== "done"`?), where Employment/EEO answers are persisted, and how "Found {found}" is counted.
2. EEO option lists (gender, ethnicity, veteran, disability, LGBTQ+, sponsorship) and their field codes live in the server form schema `user-profile` → need a schema dump or define our own (recommend US EEO-1 standard options + "Decline to state").
3. `plan_caps` key names and values per plan; how lanes/search-profile limits are enforced (not in captured code).
4. `?plan=free|pro|autopilot|autopilot-max` from the marketing site: no handling found; confirm the actual CTA URLs.
5. SSO JWT claim format (email, name, exp, …) signed with the agency `jwt_key` — not visible client-side.
6. `/reset-password`, `/refer/{code}`, `/api/auth/callback`, partner (AppSumo/DealFuel) pages not captured.
7. Theme derivation from `primary_color`/`secondary_color` happens server-side; exact tint formula unknown (HiringNow tints `231,237,236` / `243,246,246` from `#0b4a45`).
8. Whether quota reset is calendar-month or 30 days from plan start (copy says the latter for upgrades).
9. Referral programme value in a no-payment rebuild (keep counters, hide reward?).
