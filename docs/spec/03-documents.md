# 03 — Documents: Resume builder, Cover letter builder, Resignation letter builder, ATS checker, Templates & Download

Build spec for the "documents" product area of the HiringNow / ResumeUp logged-in app.
Sources: `docs/recon/strings/*.txt`, `docs/recon/dictionary.json`, `docs/recon/chunks/*.js`, `docs/recon/site_tools_ats-resume-checker.txt`.
Data appendix (machine-readable): `docs/spec/03-documents-data.json` (fallback template list, two-column template list, the full compact/spacing table for all 27 templates).

Tags: **[observed]** = read directly in bundle code/strings. **[inferred]** = deduced from usage, naming or server contract not visible to us. Everything server-side (AI prompts, scoring math of `/api/analyze`, PDF rendering) is not in the bundle, so anything about it is [inferred] unless the client shows the shape.

How to read the bundles yourself: UI strings are referenced by `$fileKey`/`$entryKey` pairs (lingo.dev compiler). `dictionary.json[fileKey].entries[entryKey]` gives the English text. The scratch tool used for this spec inlined them (`«Component|text»`); re-create with a 10-line script if you need to re-check.

---

## 0. Overview

### 0.1 What the area does
- **Resumes** [observed]: a list on Dashboard → Resumes; a full-screen builder at `/{locale}/resume-builder/{resumeId}` with a left editor (tabs Editor / Preview / ResumeGPT / Report) and a right live preview. Resumes can be created from scratch, from an uploaded PDF/DOCX, from the user profile, from LinkedIn (via a Chrome extension), tailored to a job description (JD), duplicated, translated, renamed, deleted, shared by public link and downloaded as PDF (all templates) or DOCX (8 templates).
- **Analyzer / ATS report** [observed]: the "Report" tab streams an AI analysis from `/api/analyze` with four report blocks (Must-Have Sections, Job Description Tailoring, Spelling/Grammar & Readability, Recruiter Checks) and an overall Resume Score (0–100). Many items have "Fix with AI" that call `/api/fix-with-ai` and apply a text replacement into the resume JSON.
- **Cover letters** [observed]: list + builder at `/{locale}/cover-letter-builder/{coverLetterId}`; created from a selected resume or uploaded file + JD (AI-generated), or from scratch; analyzed by `/api/cover-letter/analyze` (score 0–10 shown ×10); PDF download only.
- **Resignation letters** [observed]: list + creation flow (Industry, Job Title, Leaving Reason → "Build from scratch" or "Build with AI"); builder at `/{locale}/resignation-letter-builder/{id}`; PDF download. NOTE: the resignation builder page chunk itself is **not** in the recon bundle set (see Open questions).
- **ATS resume checker** [observed]: in-app modal "Upload Your Resume to Check Score" that creates a resume from the file and opens the builder Report tab. The public site page `/tools/ats-resume-checker` is a separate, client-side, deterministic 42-check tool (documented in §5.9).
- **Templates** [observed]: 24 resume templates, 3 cover-letter templates, 3 resignation templates, fetched from the API with a local fallback list; premium flags per template.

### 0.2 Platform conventions (apply to every endpoint below) [observed]
- Auth: Supabase browser client (`createBrowserClient(<supabase-url>, <publishable-key>)`); every request sends header `token: <supabase access_token>`. Our rebuild: replace with our own session; keep a single auth header.
- Two client styles: `fetch('/api/...')` (Next route handlers proxying to `api.resumeup.ai`) and an axios instance with `baseURL = NEXT_PUBLIC_MOBILE_API_URL || "/api"` (so `axios.post("/resume/save")` = `POST /api/resume/save`). Axios response interceptor returns `response.data`.
- Agency/admin impersonation: if URL has `?user=<base64 {id,name}>` or path `/dashboard/user/<base64>`, axios appends `user=` to the URL and overwrites `user_id` in query/body/FormData. Streaming calls send `act_as_user_id`. (Our rebuild may drop impersonation unless the agency spec needs it.)
- Common JSON envelope: `{ success: boolean, statusCode?: number, message?: string, data?: any }`.
- Status handling used everywhere:
  - `401` → sign out + redirect to `/` with message.
  - `403` → error popup "You are not allowed to access this page"; `429` → "We got unusual number of requests from your account."; both with subtitle "Please try again after sometime or reach out to us through chat or at help@{domainName}" and buttons Close / Home.
  - `410` → plan/credit limit: toast message + open a pricing `<dialog>` (ids like `pricing-modal-builder`, `pricing-modal-report`, `pricing-modal-download`…).
  - `515` → toast + `router.refresh()` (edit-session conflict / stale doc) [inferred meaning].
  - `404` on `/api/resume/find` → toast "Resume not found!" and go to `/dashboard/resumes`.
- `source_domain` (white-label host) is sent on almost every create/update call [observed]. Keep as `tenant`/`source_domain` if multi-brand, else drop.
- Upload validation (shared helper) [observed]: allowed extensions `pdf`, `docx`; empty file → "The selected file is empty. Please upload a valid file."; > 2 MB → "Please upload a file smaller than 2MB."; other → "Please upload .pdf or .docx file formats only."
- Pending upload file persistence [observed]: the chosen file is stored in IndexedDB `FileStoreDB` (object store `files`, key `currentFile`, value `{id, file, uploadId, attachedResumeId}`) so the builder page can pick it up after navigation. Cover letter flows use a second store/key (`currentCoverLetterFile`).
- Credits (we will unlock, but the plumbing is visible) [observed]: `GET /api/subscription/credits?user_id=` → `data.credits = {credit_balance, total_credits}`; costs from `GET /api/configs` → `data.credits_cost` (cached 24 h in a cookie `resume-configs`). Default costs used when config missing: `ai-writing` 1, `ai-checker` 3, `ai-checker + extract-keywords` 5, `generate-cover-letter` 2, `generate-resignation-letter` 2, `translate-resume` 3, `linkedin-profile-to-resume` 3.
- Paid status [observed]: `getSubscriptionDetails(userId)` → `{is_paid, plan_caps, subscriptions:[{end_date, plan_description, …}]}` cached in cookie `subscription-details`. Agency config flags `isCreditsEnabled` (false ⇒ AI features free) and `noSupportCredits` (true ⇒ go straight to pricing).

---

## 1. Routes & screens

### 1.1 Route map [observed]
| Route | Purpose |
|---|---|
| `/{locale}/dashboard/resumes` | Resume list (Dashboard tab) |
| `/{locale}/dashboard/cover-letters` | Cover letter list |
| `/{locale}/dashboard/...` resignation tab (`resignation-letters`) | Resignation list (tab key inferred from component name) |
| `/{locale}/resume-builder/{resumeId}` | Resume builder (layout = editor + report; page = preview + top toolbar) |
| `/{locale}/cover-letter-builder/{coverLetterId}` | Cover letter builder |
| `/{locale}/resignation-letter-builder/{resignationLetterId}` | Resignation builder (chunk missing) |
| `/resume-preview/{resumeId}` | Chrome-less template render used inside the builder iframe (receives data by `postMessage`) |
| `/cover-letter-preview/{id}`, `/resignation-letter-preview/{id}` | Same for letters |
| `/resume-download/{id}`, `/cover-letter-download/{id}`, `/resignation-download/{id}` | Print routes (for server-side PDF render) [inferred: used by the PDF service] |
| `/resume/{shareSlug}` | Public shared resume page (not in recon) |

Builder query params consumed on first load and then stripped from the URL [observed]: `source`, `type` (`profile-to-resume`), `language`, `source_resume_id`, `gpt_intent` (`tailor` | `ats_check`), `upload_id`, `job_id` (job-tracker job to link the resume to after generation). Cover letter builder: `source`, `resumeid`, `job_id`.

### 1.2 Resume list (Dashboard → Resumes) [observed]
- Data: `GET /api/dashboard?user_id=&page=&page_size=&source_domain=` → `data.resumes[]`, `data.total_count`. Infinite scroll via IntersectionObserver on a sentinel (`threshold: 1`), page_size from parent (10 in pickers).
- Empty state: button "New Resume" (with + icon), heading "No resumes found", text "Get started by creating a new resume.". Loading: spinner + "Fetching your resumes...".
- First card: "+" tile — "Build a new resume" / "We'll guide you through each section" → opens Create flow (§1.3).
- Resume card: scaled live thumbnail of the template (scale 0.28 responsive) rendered from `data_json`; premium crown badge (`/images/premium_icon_tag.svg`) if the card's template `is_paid`, clicking shows tooltip "Pro ⚡ users can access this template for Free"; hover button "Edit" → builder. Footer: name (default `untitled_resume`) with tooltip; "Updated {dd MMM yy}" (en-GB format); score pill "Resume Score: {n}%" from `new_analysis_json.score.score || score.score`, else link button "Check Resume Score" → builder.
- "..." popover menu: "Download", "Tailor to JD", "Duplicate", "Rename", "Delete".
  - Download: if paid → DownloadPop; if unpaid and template paid → upsell panel ("Get Unlimited ATS Friendly Downloads with Pro" / "Upgrade" or referral "Continue to download"); else DownloadPop. DownloadPop: title "Download Resume", "Resume Title" input (placeholder "SDE - III Resume - Google", default = name or `{First}_{Last}_resume`), "Download Format" select PDF/DOCX, DOCX warning "Your resume styles won't be downloaded as is in DOCX format!", button "Download". Calls §4.6.
  - Tailor to JD: opens GenerateWithAIModal in mode `tailor-to-jd` (§3.4).
  - Duplicate: modal "Duplicate Resume", "Name" (placeholder "Enter name"), button "Duplicate", progress "Duplicating resume...". Calls `POST /api/resume/save` with all fields of the source except `id, name, resume_data, chat_id, is_pdf_uploaded`, plus `name`, `created_from: "duplicated_from_{sourceId}"`.
  - Rename: inline input + "Done" → `POST /api/resume/update?resume_id=` `{name, source_domain}`.
  - Delete: modal `Are you sure want to delete the resume "{name}"`, "Yes", progress "Deleting resume..." → `POST /api/resume/delete?resume_id=`; also deletes the attached ResumeGPT chat if `chat_id`.

### 1.3 Create-resume flow (ResumeModal → CategorySelection → TemplateContainer) [observed]
Progress steps header (ProgressSteps): "START RESUME" → "JOB DETAILS" → "TEMPLATES" (short labels START / JOB / TEMPLATES on mobile).

Step 1 — "👋 Hey, How would you like to start your resume?" four cards (each filtered by tenant menu config `menu_json[dashboard].actions`):
| id | Title | Description | Action |
|---|---|---|---|
| `build-new-resume` (badge "AI Assistance ✨") | Build New Resume | Start with a blank template and guided steps | → Step 2 |
| `import-existing-resume` | Import Existing Resume | Select or Drag and drop your current resume | file picker / drop (pdf, docx) → upload → Step 3 |
| `build-reseume-from-profile` | Build Resume from Profile | Build job-ready resumes from your LinkedIn profile | requires profile completeness ≥ 70% else toast "Complete your profile to start building your smart resume with AI!"; opens GenerateWithAIModal (profile mode) |
| `import-linkedin-profile` | Import Your LinkedIn Profile | Turn your LinkedIn data into a polished resume | LinkedIn import screen (§1.4) |
`created_from` set accordingly: `scratch`, `upload_resume`, `user_profile`, `linkedin_profile` (or `job_tracker` when opened from the job tracker).
Credit gate (unpaid & credits enabled): inline popup "Supercharge your resume using AI ✨" / "😔 Oops! You are out of your free credits.", "{balance}/{total} left", "Your Resumeup credits are about to run out. Upgrade to Pro for unlimited access ⚡", buttons "Upgrade" and "Build with AI ({n} credits)". [Rebuild: skip gate.]
Upload: `POST /api/resume/upload-file` (FormData `file`, `user_id`) → `data.upload_id`; on failure toast and back to step 1.

Step 2 — Job details form (CategorySelection):
- "Job Title*" (placeholder "e.g. Software Engineer, Business Analyst")
- "Company Name" ("e.g. Google, Microsoft")
- "Skills*" ("e.g. Python, React, Project Management") — comma-separated
- "Job Description" textarea ("Paste the targeting job description here to get started")
- "Professional Experience*" — chip choices from `GET /api/configs` key `experiences` (`{id, code, name}`); industries from key `industries` (loaded, shown in older UI) [observed]
- "Additional Details" textarea ("Highlights of your resume like Achievements, Certifications or any other things. Anything that gives you an extra edge over the other candidates.")
- "Resume Language" dropdown (18 languages, §2.9) default from UI locale (en→US English, de→German, es→Spanish, fr→French, it→Italian, ja→Japanese, ko→Korean, pt→Portuguese).
- "Next" — validation "Please fill Job Title, Skills and Professional Experience" unless resume data already exists.
Loading state text "Fetching Industries and Experiences".

Step 3 — Template picker (TemplateContainer): filter tabs from FontAndColorSetting: "All" (`""`), "ATS Friendly" (`ATS-Friendly`), "Modern Layout" (`Modern`), "Visually Rich" (`Visually Rich`) — filter = `template.tags.join("").includes(tabId)`; also Font select and colour swatches (§2.7). Preferred template (user preference) sorted first and marked "Selected". Each card: live preview of the sample resume (§2.10) at scale ~0.28–0.54, premium badge + tooltip, name, tag chips, button "Use Template". Loading "Fetching Templates".
On "Use Template" → `POST /api/resume/save` with `{template_id, user_id, job_description, industry_code, experience_code, selected_color, selected_font_family, additional_info, job_title, company_name, selected_date_format, skills, is_pdf_uploaded, data_json, source_domain, created_from, language}` (empty values stripped). If no data_json but jobTitle/skills given, seeds `data_json.resume = {"personal-information-headline_0": jobTitle, "skill-values_0": skills.split(","), "skill-show-category": true, "skill-category_0": localized "Skills"}`. Then navigate to `/resume-builder/{resume_id}` (waits for `upload_id` if a file is pending). Lottie loader while saving.

### 1.4 LinkedIn import [observed]
- Title "Import Your LinkedIn Profile"; status line "Extension is installed" / "Extension is NOT installed" (detects the tenant's Chrome extension by loading `chrome-extension://{extId}/assets/brand-icon.png`; re-checks on tab visibility change).
- Not installed: "To get started with LinkedIn import, follow these steps:" 1 Click the "Install Extension" button below; 2 Add our extension to Chrome when prompted; 3 After Installing Return to this page to continue. Button "Install Extension" (opens store URL from tenant menu config) + "Once installed, return to this page to continue."
- Installed: "Follow these steps to import your LinkedIn profile:" Enter your LinkedIn profile URL in the field below / Click "Continue" to open your LinkedIn profile / Look for our extension in the right side of your browser on the LinkedIn page / Click "Generate Resume with LinkedIn" in the extension / Your resume will be generated and opened in our Resume Builder / If you cannot find the "Generate Resume with LinkedIn" button, check if your signed in to our extension, then go to Optimize LinkedIn Profile > Generate Resume with LinkedIn.
- Input with fixed prefix `linkedin.com/in/`, placeholder `your-profile-name`; paste of a full URL extracts the slug via `/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/([a-zA-Z0-9-]+)/`. Buttons "Cancel" / "Continue" → `window.open("https://linkedin.com/in/{slug or 'me'}/?redirected_from={source_domain}")`. Busy text "Importing your LinkedIn profile, please wait...". Cost key `linkedin-profile-to-resume` (3).
- The actual scrape → resume creation happens in the extension (out of scope); it opens `/resume-builder/{id}` [inferred]. Builder flag `import_from_linkedin` triggers a profile update after load.
- [Rebuild recommendation, inferred]: without an extension, offer "paste LinkedIn profile text / upload LinkedIn PDF export" and route it through the same extract stream.

### 1.5 Resume builder — layout [observed]
Full-height two-pane page (`body.no-scroll` at ≥1040 px).
- **Header (BuilderHeader)**: back button with responsive label "Back" / "Dashboard" / "Back to Dashboard" (goes to `/dashboard/resumes`, or `/resumeup-gpt` in chat mode, or the impersonated user's dashboard). In Report mode when scrolled: a compact "Resume score" chip (green ≥75 / yellow 50–74 / red <50, value or "-") with a thin progress bar while analyzing, and a "Re-analyse" button ("Analyzing..." while running; disabled unless there are un-analyzed changes, else toast "No changes made in resume to re-analyze").
- **Tabs (BuilderTabs, MUI Tabs)**: "Editor" (builder), "Preview" (only < md), "ResumeGPT" (chat), "Report". Indicator uses brand colour.
- **Job description strip (JobDescription)** under the tabs in Editor/Chat: bag icon; text "Job description: {jd}" or placeholder "Add the job description for accurate suggestions to improve your ATS score..."; edit icon → textarea (3 rows) + "Done" → saves `{job_description, data_json, edit_session_id…}` and marks `not_analyzed_changes.is_job_description_updated = true`.
- **Non-English banner** (Report mode, language not containing "English"): "ATS score features work best in English. Some checks may not work for other languages. Full language support coming soon!" with "Dismiss".
- **Processing screen** while extracting/tailoring/translating: title "Resume Builder", a live checklist of messages (spinner for `processing`, check for `completed`); default "Processing your file..." / "Processing...". Message texts in §4.3.
- **Initial loader**: Lottie animation until `find` + `form` load.
- **Editing conflict modal (EditControlPop)**: "Editing Conflict Detected" / "This resume is either currently being edited or was recently edited on another browser or device. Would you like to take control and continue editing here?" buttons "Continue Editing Here" / "Go Back to Dashboard". Protocol §4.2.

### 1.6 Editor tab [observed]
A vertical, drag-sortable list (dnd-kit) of section cards in `sectionsOrder`, skipping `hiddenSections`. `personal-information` is pinned first and cannot be dragged, removed, or be a drop target.
Section card:
- Drag handle (tooltip "Drag to reorder"), icon (`icon_url` from form schema), title (localized), pencil if `is_title_editable` → inline input + "Done" (renames `sectionsOrder[i].name`), trash icon (not on personal info) → confirm modal, chevron to expand. Expanding one section collapses others (`currentSection`), scrolls into view.
- Remove-section modal: title "Remove Section", text "Are you sure want to delete?", info "Add section again to restore the added data", buttons "Cancel" / "Remove". Removal moves the section into `hiddenSections` (data kept) — custom sections are deleted outright (keys removed). Toast "{name} Section is removed succcessfully" [sic].
- Multi-entry sections (`is_multiple`): each entry is a collapsible sub-card titled from its main field (e.g. job title — company) or "{Section} {n}", with "Remove" (confirm "Remove Subsection" / "Are you sure you want to delete this subsection {name}?" / "This subsection data cannot be restored"; work-experience & education always confirm) and its own drag handle to reorder entries (reindexes all `{code}-*_{i}` keys). Button "+ Add More" (`add_more_text`) increments `sectionsCount[code]`.
- Field rows rendered from the form schema (`groups[].fields` = rows of columns; grid-cols = row length).
- **Skills section** (special): checkbox "Display category names in resume" (`skill-show-category`, default true), checkbox "Show as bullet points" (sets `skill-bullet-points_{i}` for every category), each category entry shows its name ("Uncategorized" if empty) with pencil → input placeholder "Category (Programming, Web etc)" + "Save"; skill chips (drag-sortable, click to edit inline, × to remove), "Add Skill" → input "Skill (Python, Java, etc.)" + Save/Enter. Add button label "Add Category".
- **Personal information** extra fields (ExtraFieldsManager): collapsible "+ Add more fields (Date of Birth, Nationality etc)" listing optional `extra_fields` not yet present; clicking adds the key with "" value. Extra fields are re-grouped into rows: [address, nationality], [extra-link], [dob, custom-field].
- **Work experience**: client injects an extra field `work-experience-company-link` ("Company Link", placeholder "https://company.com") right after company name.
- **Field display mode** affects personal info inputs: in `labels` mode each contact field gets a label input (35%) + value (65%).
- **"Add New Section"** panel at the bottom: tiles for each hidden section (icon + name, "+" on hover) → re-adds it at the end of `sectionsOrder` and marks `sections_added`; plus a "Custom Section" tile (`/icons/strengths.svg`) that appends `custom-section-{max+1}` named "Section Title" (localized).

Field types and widgets [observed]:
| type | widget | stored value |
|---|---|---|
| `text` | input (LinkedIn URLs stripped of `?query`) | string |
| `link` | URL input + checkbox "Display Link as Text" that reveals "Display Name" input | `{code}_i` URL, `{code}-display_i` text |
| `email` | email input | string |
| `phone-number` | tel input | string |
| `date` | MUI month/year picker (placeholder "MM/yyyy"); "to-date" fields get a "Present" checkbox | `YYYY-MM-15` or `"present"` or `""` |
| `full_date` | native date input | `YYYY-MM-DD` |
| `description` | Quill rich text (toolbar hidden; formats bold, italic, underline, link, list, indent; paste allowlist p/br/strong/em/u/a/ul/ol/li/span); footer "{n} Characters"; if HTML contains `<a` a checkbox "Show links" (`{code}-show-links_i`); "AI Writer" button when `show_ai_writer` | HTML string |
| `text-with-editable-options` | skill chip editor | string[] |
| `profile-pic` | upload box "Click to upload / or / Drag and drop / profile picture", crop modal, Edit/remove | `{profilepicname, profilepicurl}` (or legacy `profilepicdata` base64) |

Autosave: every change updates Redux; text inputs save on blur, rich text debounced 300 ms + on blur; structural changes (reorder, add/remove) save immediately via `POST /api/resume/update` (§4.2). Every edited key is appended to `not_analyzed_changes.sections_data_updates`.

### 1.7 AI Writer (per description field) [observed]
- Button "AI Writer" (sparkles) on description fields with `show_ai_writer: true`.
- Modal title: input screen "Supercharge Your {Section} Using AI ✨"; results screen "Choose {Section} Description".
- Input screen: "Instructions" textarea (placeholder "Optional: You can provide any instructions you'd like the AI to follow when generating the summary."), "Language" select (18 languages; default = resume language), checkbox "Add measurable results (numbers, percentages, or achievements) to your bullet points." (default from user preference `includeMeasurableResults`), button "Generate With AI" (credit popup variant "Write with AI ({n} credits)").
- Guards: summary and work-experience require at least one non-empty `skill-values_*`/`skill-category_*` else toast "Fill in Skills to generate summary." / "Fill in Skills to generate description.".
- Results screen: "Back", credits "{balance}/{total} left" (unpaid), loader "Crafting great content for you...", list of generated options; each option is click-to-edit (Quill) with "Use" which writes it into `{code}-profile_{i}` (summary) or `{code}-description_{i}` and saves. Upgrade button for unpaid users.
- API: `POST /api/writedescription/write` (§4.8). Only mode observed is `write`; no separate "rewrite/shorten" presets in this build [observed absence].

### 1.8 Preview pane & top toolbar (resume-builder/[resumeId]/page) [observed]
Top bar:
- Resume name with pencil → inline edit (saves `name`).
- **Edit Template** dropdown (EditOptionsModal) rows, each opening a sub-panel:
  - "Color" (swatch of current colour) → colour grid (6 families × 3 shades) + custom picker.
  - "Font" / "Font: {name}" → list of 7 fonts (§2.7).
  - Compactness (label = current level capitalized, e.g. "Normal") → list of the template's levels: Spacious, Relaxed, Normal, Compact, Crunch.
  - "Preview Mode" → "Split View" (title "Preview the resume with page breaks") / "Continuous View" ("Preview the resume in a continuous view without page breaks. Recommended for long resumes for better performance.").
  - "Date Format" → "Year and Month" (`year-and-month`, "Display the date in the format of year and month"), "Year Only" (`year-only`), "Year and Full Month" (`year-and-full-month`).
  - "Resume Size" → "A4" ("Print the resume in A4 size") / "Letter".
  - "Field Display" → "Icons" (hint 📞 ✉️ 🔗), "Labels" (hint "Phone, Email"), "Minimal" (hint "value only") — title "Display personal info fields as {label}". Switching to labels auto-fills empty `personal-information-*-label_0` with localized default labels (Email, Phone, Website, LinkedIn, Address, Date of Birth, Nationality, Link); switching away clears them.
  - "Change Template" → ChangeTemplatePopModel.
  - "Section Layout" (only for two-column templates) → SectionPositionManager.
  Closing the menu with a changed colour triggers a save of style settings.
- **Download** button: paid → small menu "Download" / "Share"; unpaid + premium template → upsell ("Get Unlimited ATS Friendly Downloads with Pro", "Upgrade", referral option); unpaid + free template → same menu. Also pushes resume data into the user profile on click [observed side effect].
  - Download modal (BasePopUpModal "DownloadModal"): title "Download Resume", "Resume Title" input (placeholder "SDE - III Resume - Google"), "Download Format" PDF/DOCX; when DOCX chosen: "DOCX export is only available in our default template. To keep your selected style, please download as PDF."; button "Download Now"; promo rows: "📩 Generate Matching Cover Letter — Auto-generate using your resume and job details" (opens Build Cover Letter JD modal) and, if never analyzed, "💯 Make Sure Your Resume Stands Out — Get an AI review, ATS check, and job match score to boost your chances." (switches to Report and starts analysis).
  - Older DownloadPopModel variant (same strings: "Download Your Resume", "Try ResumeUp Analyzer", "Get personalized insights and a detailed score to make your resume stand out.", "Resume Name", "Check resume score", "Download Now") shows the DOCX option only for templates `craft, panorama, elegant, classic, standard, simple, sleek-framework, catalyst`.
  - Share flow: "Share Resume" / "Create a shareable link to easily send your resume:" (shows `{host}/resume/....`) / "Create Link" → then "Your resume link is ready! Share it now" with copy-to-clipboard ("Link copied to clipboard") and "Open Link"; plus a Twinny promo (other area).
- **More** menu (MoreOptionsModal): "Build Cover Letter" ("Generating..." while running) → JD modal; "Translate Resume" ▸ language list (18) — selecting a language different from the current one creates a translated copy (§3.6), labels "Loading..." / "Generating..."; "Resume Language" ▸ list — sets the resume's language (re-fetches localized form labels, saves; no translation).
- **Undo / Redo** buttons (disabled when history empty or analyzing): JSON-patch history, max 500 steps, covers `resume, sectionsOrder, hiddenSections, sectionsCount, not_analyzed_changes`.
- Cards above preview: AnalyzerBanner ("💯 Make Sure Your Resume Stands Out" / "Get an AI-powered review, ATS check, and a job-matching score to boost your chances" / "Check Score"; hidden after analysis exists), JobsPreviewCard and TwinnyPreviewCard (other areas — optional).
- **Preview**: iframe `/resume-preview/{id}` sized to page width (A4 794×1123 px, Letter 816×1056 px), scaled to fit; data pushed via `postMessage({resume, sectionsOrder, hiddenSections, template_code, template_id, selected_color, selected_font_family, compact_setting, mode, selected_date_format, selected_size, settings_json, resume_language})`. Iframe replies `RESUME_PREVIEW_HEIGHT {height}` and `SET_CURRENT_SECTION {sectionType}` (click on a section in the preview opens that section: editor expands it on desktop; in preview/report mode it opens the SectionFormModal). Auto-switch: if content height > 5 pages it uses continuous view with toast "Continuous view enabled for better performance as your resume exceeds 5 pages. You can switch back in Edit Template > Preview Mode".

### 1.9 Change template modal [observed]
Tenant logo, "Choose template", filter tabs (All / ATS Friendly / Modern Layout / Visually Rich), grid of template cards rendering the user's own resume in each template (scale ~0.32–1.02), premium badge+tooltip, "Selected" state, "Confirm". Closing with an unconfirmed change asks "Template change is not confirmed, Are you sure to exit?" No / Yes. Confirm → `POST /api/resume/update` `{template_id, selected_font_family, selected_color, data_json, edit_session_id…}` then refetch.

### 1.10 Section Layout Manager (SectionPositionManager) [observed]
Modal "Section Layout Manager"; subtitle "Drag sections between columns or reorder" (two-column templates) or "Drag sections to reorder them". Two-column: columns "Left Column" / "Right Column" each with "{n} sections" and empty placeholder "Drop sections here"; one-column: single "Section Order" list. Button "Done". Personal information is excluded and always kept first. Each section item stores `position: "left" | "right"` in `sectionsOrder`. Default positions: personal-information L, summary R, work-experience R, education L, skill L, project R, award L, publication R, reference R, volunteering R, achievements R, certification L; custom-section-N: odd N+1 → left (N=0,2,4… left), else right.

### 1.11 Report tab (Analyzer) [observed]
Order: AnalyzationCard → JobDescriptionReport → Index → Must-Have Sections → Job Description Tailoring → Grammar & Readability → Recruiter Checks. Details & algorithms in §5.
- AnalyzationCard empty state: "Your resume hasn't been analyzed yet" + "Get detailed insights and suggestions to improve your resume's effectiveness and increase your chances of landing interviews." + "Analyze My Resume". If an old-format report exists: "Analysis update required" / "We have a better new version of analysis available. Please analyze again to get the latest insights and suggestions." / "Re-analyze My Resume".
- Scored state: "Resume Score", the score message from the server, "Re-analyse" button, circular gauge (stroke #16A34A ≥75, #deb328 50–74, #ED2B11 <50; track #e3dcf9; loading #C7D2FE). While analyzing: "Analyzing..." skeleton.
- "We have corrected few elements in your resume and updated. See what's improved" → popper "What has been auto-corrected/improved" with two groups "Style" and "Layout" listing `{title, description}` items from `analysis_data["already-improved"].content.style|layout`.
- Language line: "We have Analyzed your resume in {language} language. Click here to change" → popper "Change Resume Language" / "The selected language will be used by the AI Checker to analyze your resume content." + language dropdown; choosing re-runs analysis.
- JobDescriptionReport: "Job Description" + edit icon; if empty: "Job description required!" + "90% of Qualified Candidates Get Rejected by ATS: Your resume may look perfect but still fail keyword matching. Add the job description now to reveal what the ATS is secretly searching for in your application!" + "Add job description". Modal "Update Job Description" (textarea, "Cancel", "Save") — saving a changed JD triggers (re)analysis of the JD-dependent block.
- Index card: title "Index", 4 rows (Must-Have Sections / Job Description Tailoring / Spelling, Grammar & Readability / Recruiter Checks) each with a progress bar (same colour thresholds), "{p}%" and "{n} issues" / "No issues"; click scrolls to the block. Missing report texts: "No must have sections report", "Job description not provided", "No spelling, grammar & readability report", "No recruiter checks report".
- Info tooltips (ⓘ) per block/check with fixed explanatory copy (full copy in §5.8).

### 1.12 Cover letter list & creation [observed]
- List: `GET /api/cover-letter/dashboard?user_id=&page=&page_size=&source_domain=` → `data.cover_letters`, `data.total_count`. Empty: "New Cover Letter", "No cover letters found", "Get started by creating a new rcover letter." [sic]. Loading "Fetching your Cover Letters...". Tile "Build a new cover letter" / "We'll guide you through each section".
- Card: thumbnail, premium badge, "Edit", name, "Updated {date}", menu "Download" (PDF), "Duplicate" ("Duplicate Cover Letter" / "Name" / "Duplicate" / "Duplicating cover letter..."), "Rename", "Delete" (`Are you sure want to delete the cover letter "{name}"`, "Yes"; `POST /api/cover-letter/delete?cover_letter_id=`).
- Creation (two screens, ProgressStepsCoverLetter "TEMPLATES" → "RESUME SELECTION" → "JOB DESCRIPTION"):
  1. "Choose Template" — cover templates from `GET /api/cover-letter/templates?locale=` (cached 24h in localStorage `coverletter-templates`); card shows sample letter, premium badge, "Use Template".
  2. "How do you want to create?" — horizontal scroller (arrows "Scroll left"/"Scroll right", lazy pages of 10 resumes) whose first tile is an upload drop zone ("Click to upload or drag & drop", ".pdf, .docx (max 2MB)", "Processing...") followed by thumbnails of the user's resumes with "Select"/"Selected". Buttons "Build from scratch" · "Or" · "Proceed" (error "Please select a resume or upload a resume"). Upload → `POST /api/upload` (FormData `file`) → `data.text` stored as `uploadedResumeText`. Selecting a resume copies its JD, language, colour, font and size.
  3. "Add Job Description" / "Review & Edit Job Description": textarea ("Paste the job description here to help AI generate a personalized cover letter..."), Resume Language dropdown, "Generate Cover Letter" (credit key `generate-cover-letter`, 2). Errors "Please enter the job description!"; toast titles "Resume is missing!" / "Job description is missing!".
  - Create call: `POST /api/cover-letter/create` `{template_id, user_id, job_description?, selected_color, selected_font_family (default var(--font-merriweather)), selected_size (default Letter), data_json?:{coverLetter}, source_domain, language}` → `data.cover_letter_id` → `/cover-letter-builder/{id}`. The builder then runs generation (§3.7) using `selectedResumeId` / `uploadedResumeText` from Redux.
- Shortcuts: from the resume builder "Build Cover Letter" (More menu or download promo) → modal "Build Cover Letter" / "Job Description" textarea ("Paste the job description here...") / language / "Build Cover Letter" (validation: required, min 10 chars) → create with `template_id: 21` and resume's colour/font/size, opens `/cover-letter-builder/{id}?resumeid={resumeId}` in a new tab.

### 1.13 Cover letter builder [observed]
Same shell as resume builder: header ("Back"/"Dashboard"/"Back to Dashboard", "Score" chip and "Re-analyse" requiring a JD — toast "Job description is required"), tabs "Editor" / "Preview" / "ResumeGPT" / "Report", JD strip ("Add the job description for accurate suggestions to improve your cover letter..."), processing checklist titled "Cover Letter Builder".
- Editor: sections in `coverLetterSectionsOrder` (drag reorder except `user-information`); field types text / textarea (rich, with AI write) / date ("Present" checkbox exists) / phone / email; signature field has checkbox "Styled Signature" (`signature-style_0`). "Add New Section" lists hidden sections (default hidden: `signature`).
- Toolbar: name edit (max 512), "Edit Template" (CoverLetterEditOptionsModal: "Color", "Font"/"Font: {name}" — list adds "Default" = `var(--font-inter)` before the 7 fonts, compactness levels, "Cover Letter Size" A4/Letter ("Print the cover letter in A4 size"/"…Letter size"), "Change Template"), "Download" (PDF only, modal "Download Your Cover Letter" / "Cover Letter Name" / "Download Now"; unpaid+premium template → "Get Unlimited ATS Friendly Downloads with Pro" / "Upgrade").
- ResumeGPT tab: chat surface `cover-letter` with tool `updateCoverLetter` ("Updating your cover letter...") and `readCoverLetter` ("Reading your cover letter..."), placeholder "How can I make your cover letter shine?" (belongs to the ResumeGPT spec).
- Report tab: CoverLetterAnalyzationCard + JobDescriptionReport + CoverLetterReport (§5.7).

### 1.14 Resignation letters [observed]
- List: `GET /api/resignation-letter/dashboard?user_id=&page=&page_size=&source_domain=` → `data.resignation_letters`, `total_count`. Empty: "New Resignation Letter" / "No resignation letters found" / "Get started by creating a new resignation letter."; tile "Build a new resignation letter" / "We'll guide you through each section"; loading "Fetching your Resignation Letters...".
- Card: thumbnail, premium badge, "Edit" (link to builder), name (default `untitled_resignation_letter`, max 512), "Updated {date}", menu Download (PDF; same paid gate), Duplicate ("Duplicate Resignation Letter" … "Duplicating resignation letter..."), Rename, Delete ("Are you sure want to delete the resignation letter "{name}"", "Yes"; `POST /api/resignation-letter/delete?resignation_letter_id=`).
- Creation modal: screen 1 "Choose Template" (templates from `GET /api/resignation-letter/templates?locale=`, "Use Template"); screen 2 " Back" / "How do you want to start?" with three autocomplete inputs (type-ahead over fixed lists, free text allowed): "Industry", "Job Title" (max 512), "Leaving Reason" (lists in §2.11). Buttons "Build from scratch" · "Or" · "Build with AI" (credit key `generate-resignation-letter`, 2). Validation "All above fields are required".
  - Build with AI: `POST /api/resignation-letter/extract-resignation-letter` `{industry_code, job_title, leaving_reason}` → `data.data` (= resignationLetter field map) then create.
  - Create: `POST /api/resignation-letter/create` `{template_id, user_id, job_title, industry_code, leaving_reason, data_json?:{resignationLetter}, source_domain}` → `data.resignation_letter_id` → `/resignation-letter-builder/{id}`.
- Builder: strings only (page chunk missing): "Dashboard", "Resignation Letter Builder", sections with "Drag to reorder"/"Done", "Styled Signature", "Remove", "Add New Section", date "Present", toolbar "Change template", "Download", premium upsell; download modal "Download Your Resignation Letter" / "Resignation Letter Name" / "Download Now". [inferred] Mirror the cover-letter builder minus the Report/ResumeGPT tabs.

### 1.15 In-app ATS checker & tailored-resume popups [observed]
- **ResumeCheckerPopScreenFirst** (dashboard tool): "Upload Your Resume to Check Score", drop zone "click to upload or drag and drop" (file chip with Remove), "Job Description" textarea (optional; "Paste the targeting job description here to get started"), button "Check ATS Score" (cost `ai-checker` 3, label "Check with AI ({n} credits)"). Error "Please upload your file". Flow: upload-file → `upload_id`; `POST /api/resume/save {template_id: preferredTemplate.id||14, user_id, data_json:null, job_description, is_pdf_uploaded:true, selected_font_family, selected_date_format, source_domain, created_from}` → set mode `report` → `/resume-builder/{id}` (builder extracts the file, §3.1). If the user came from the public anonymous checker (`scan_id`), `PATCH /api/anonymous-scan/{scanId} {resume_id}` links the scan.
- **CoverLetterScoreChecker**: "Upload Your Cover Letter to Check Score", same drop zone/JD, button "Check Cover Letter Score" → `POST /api/cover-letter/create {template_id:21, user_id, job_description}` → mode `report` → builder runs file extraction (`POST /api/cover-letter/upload`) [observed].
- **BuildTailoredResumePopup**: "Build Tailored Resume", "Select or Upload Resume *" (scroller of resumes + upload tile, same as cover letter screen), "Job Description *" ("Paste the job description here to tailor your resume..."), Resume Language, checkbox "Add measurable results (numbers, percentages, or achievements) to your bullet points in the tailored resume.", button "Build Tailored Resume" (validation: JD required, ≥10 chars, resume selected or uploaded; cost ai-checker+extract-keywords 5) → Skills selector (§3.3) → save + builder.
- **GenerateWithAIModal** ("Tailor Your Resume with AI"): "Job Description *" textarea (20 rows, "Paste the job description here to get started"), Resume Language, measurable-results checkbox (text as above), "Build Resume". Errors "* Job description is required", "* Please enter a valid job description (minimum 10 characters)". Modes: `tailor-to-jd` (from a resume), `tailor-to-jd-pdf` (uploaded file), default (from profile). On submit → SkillsSelector → `POST /api/resume/save` with template/style copied from the source resume (or preferences: template id default 14 "Craft"), `job_description`, `chat_id?`, `job_title?`, `company_name?`, `created_from` (`job_tracker` | `tailor_resume` | `resumeup_gpt` | `user_profile`…), `language` → builder with Redux flags (`tailor_current_resume_to_jd = sourceId` | `tailor_resume_to_jd = true` | `tailor_resume_from_profile = true`) which start the stream (§3.2).

---

## 2. Data models

### 2.1 Resume record (server row, as returned by `/api/resume/find` and list endpoints) [observed field names]
```
id, user_id, name ("untitled_resume" default), template_id, template_code,
data_json: { resume, sectionsOrder, hiddenSections, sectionsCount, not_analyzed_changes },
job_description, job_title, company_name, skills (comma string), additional_info,
industry_code, experience_code, language ("US English"…), created_from,
selected_color ({color, fontColor} | null), selected_font_family (CSS family | null),
selected_date_format ("year-and-month"|"year-only"|"year-and-full-month"),
selected_size ("A4"|"Letter"), compact_level ("spacious"|"relaxed"|"normal"|"compact"|"crunch"|null),
settings_json ({field_display: "icons"|"labels"|"minimal"}),
score ({score, message, color_code}), analysis_json (legacy report), new_analysis_json (current report),
is_pdf_uploaded, download_count, last_download_status ("success"|"error"|"started"), last_download_remarks,
chat_id, edit_session_id, last_updated_date,
parser_status, resume_parser_job_id, task_status ("in_progress"|"completed"|"failed"), task_id
```
Legacy selected font "Merriweather, serif" is mapped to `var(--font-merriweather)` on load. Templates `verdant, atelier, ascend, ledger` have their own default fonts (§2.7) and allow font "Default" (null).

### 2.2 Resume content map (`data_json.resume`) [observed]
A **flat key/value map**. Key = `{sectionCode}-{fieldCode}_{index}`; index 0-based per entry. Single-entry sections (`summary`, `personal-information`, `achievements`) only use `_0` (any `_1+` keys are dropped on load).

Section codes and field codes (from sample data, renderer, and form usage; the server's `/api/form` is the authority) [observed unless marked]:
| Section (`code`, default name) | multiple | Field codes (`{code}-{field}_i`) |
|---|---|---|
| `personal-information` "Contact" | no | `first-name`, `last-name`, `headline` (job title line), `job-title` (profile sync), `experience-level` (profile sync), `email`, `phone-number`, `website-url`, `linkedin-url`, `address`, `city`/`country` [inferred from renderer], `profile-picture` (object), extra: `dob`, `nationality`, `custom-field`, `extra-link`; per-field `-label_0` (labels mode), `-display_0` (link text) |
| `summary` "Summary" | no | `profile` (HTML) |
| `work-experience` "Work Experience" | yes | `job-title`, `company-name`, `company-link`, `city`, `country`, `from-date`, `to-date`, `description` |
| `education` "Education" | yes | `institution-name`, `degree`, `field-of-study`, `grade`, `city`, `country`, `from-date`, `to-date`, `description` |
| `skill` "Skills" | yes (= categories) | `category` (string), `values` (string[]), `bullet-points` (bool); global key `skill-show-category` (bool, no index) |
| `project` "Projects" | yes | `title`, `role`, `city`, `country`, `from-date`, `to-date`, `description` |
| `volunteering` "Volunteering" | yes | `role`, `institution-name`, `city`, `country`, `from-date`, `to-date`, `description` |
| `award` "Awards" | yes | `title`, `issuer`, `date`, `url`, `url-display`, `description` |
| `publication` "Publications" | yes | `title`, `publisher`, `date`, `url`, `url-display`, `description` |
| `certification` "Certifications" | yes | `title`, `issuer`, `date`, `expiry-date`, `url`, `url-display`, `description` |
| `reference` "References" | yes | `person-name`, `role`, `company`, `email`, `phone-number`, `description` |
| `achievements` "Achievements" | no | `description` (HTML list) |
| `custom-section-{N}` (user named, default "Section Title") | yes | `title`, `subtitle`, `from-date`, `to-date`, `description` |
Other per-field flags: `{code}-show-links_i` (description shows hyperlinks).

Value conventions [observed]: rich text is HTML (`<p>`, `<ul><li>`, `<strong>`, `<em>`, `<u>`, `<a>`); dates are `YYYY-MM-15` (month precision) or `YYYY-MM-DD`; `"present"` for current; profile picture `{profilepicname, profilepicurl}`. On load, dates are normalized by a parser accepting `YYYY`, `YYYY-M`, `YYYY/M`, `M/YYYY`, `M-YYYY`, `M.YYYY`, `YYYY-M-D`, `YYYY/M/D`, `D/M/YYYY` or `M/D/YYYY` (disambiguated when first part > 12), `D-M-YYYY`, `D.M.YYYY`, `Mon YYYY`, `Mon D, YYYY`, `D Mon YYYY`, and `present|current|now|ongoing` → `"present"`; month-only inputs get day 15. `skill-values_i` given as comma string is split to array. Link display migration: for website/linkedin/extra-link, a non-empty `-display_0` with no `-label_0` moves into `-label_0` and `-display_0` is cleared.

Sample resume used for template thumbnails (keep as fixture): "Jessica Pearson", Senior Software Engineer at Tech Solutions Corp. (Boston), MIT BS Computer Science 2011–2015, 4 skill categories (Programming Languages; Frameworks and Libraries; Development Tools; Cloud & DevOps), award "Best Innovator", project "E-commerce Platform Redesign", publication, certification "AWS Certified Solutions Architect", volunteering "Community Tech Mentor @ Code for Good", reference "Samuel Johnson", achievements list; `sectionsCount {skill:4, education:4, work-experience:2}` [observed, module 41004 in chunk 49660].

### 2.3 Section order / hidden sections / counts [observed]
- `sectionsOrder: [{code, name, position?: "left"|"right", icon_url?, is_active?, is_multiple?, is_title_editable?}]` — rendering order and user-renamed titles; `position` only meaningful for two-column templates.
- `hiddenSections: [{code, name, position?}]` — removed sections (data retained). On load: if no saved order, all form sections are in order and the non-`is_default` ones are hidden.
- `sectionsCount: {[sectionCode]: number}` — number of entries for multi sections (forced to 1 for summary/personal-information/achievements). Recomputed from data on load (`max index + 1`).
- `not_analyzed_changes: {sections_added: string[], sections_removed: string[], sections_data_updates: string[] (field keys), fix_with_ai_changes: string[] (field keys), is_job_description_updated: boolean}` — drives "Re-analyse" enablement and incremental re-analysis.

### 2.4 Form schema (`GET /api/form?template_code=&locale=`) [observed shape]
```
data.sections: [{
  code, name, icon_url, is_active, is_default, is_multiple, is_title_editable,
  sequence_number, add_more_text ("+ Add More"),
  groups: [{ name, auto_hide, hide_text ("Hide fields"), show_text ("Show fields"),
             fields: [ [ [Field, Field], [Field], ... ] ],   // rows → columns
             extra_fields?: [Field & {row}] }]
}]
Field = { code, name?, label, show_label, type, placeholder, value, row, column,
          is_complete_row, show_ai_writer, options }
```
Same endpoint serves cover letters (`template_code` of the cover template) and the profile (`template_code=user-profile`). Labels are localized by `locale` (derived from resume language: US/UK/Canadian English→en, Spanish→es, French→fr, German→de, Italian→it, Portuguese→pt, Japanese→ja, Korean→ko, etc.). Client-side translations exist for injected labels ("Company Link", "Title", "Subtitle", "From Date", "To Date", "Description", "Hide fields", "Show fields", "+ Add More", "Add Category", "Add more fields", "Date of Birth", "Nationality", "Extra Link", "Custom Field", "Custom Field Value", "Present", "Display Link as Text", "Display Name", "Show icon", "Show label") in de/es/fr/it/pt/ja/ko/zh… [observed]. **Rebuild:** we must author these schemas ourselves (one per section; template-independent is fine) [inferred].

### 2.5 Analysis report (`new_analysis_json`, Redux `analysis_data`) [observed shape]
```
{
  score: { score: 0..100, message: string, color_code },
  "must-have-sections": Block<[{ subheading_code: "missing-sections"|"present-sections"|"good-to-have-sections",
                                 subheading_name, sections:[{section_code, section_name, section_message}] }]>,
  "job-description-tailoring": Block<{ hard_skills: Skill[], soft_skills: Skill[],
                                       requirements_analysis: [{category, suggestion, color_code}] }>,
  "grammar-checks": Block<{ spelling_mistakes: [{section_name, section_code, section_index, field_code, value|incorrect_sentence, incorrect_word, correct_word}],
                            number_of_bullet_points: [{section_name, section_code, section_index, field_code, field_name, value, issue_text}],
                            bullet_points_readability?: [...], passive_voice?: [...] }>,
  "recruiter-checks": Block<{ contact_information: [{field_name, field_code, section_code, section_index, has_issue, issue_text}],
                              important_content_checks: { headline:{has_issue, value, suggestion_text}, summary:{has_issue, value, suggestion_text} },
                              missing_fields: [{section_name, section_code, section_index, missing_fields:[{field_code, field_name, issue_text?}]}],
                              measurable_results: [{section_name, section_code, section_index, field_code, field_name, value, issue_text}],
                              reverse_chronological_order: { has_issues, issue_type ("incorrect-order"|other), message },
                              avoid_buzzwords?: [{buzzword, data:[{section_code, sentences:[...]}]}],
                              avoid_personal_pronouns?: [{personal_pronoun, data:[...]}],
                              overused_keywords?: [{overused_keyword, data:[...]}] }>,
  "already-improved"?: { content: { style:[{title, description}], layout:[{title, description}] } },
  skill_category_suggestions?: [{skill, category}]
}
Block<T> = { heading_code, percentage: 0..100, color_code, number_of_issues, content: T }
Skill = { skill, job_description_count, resume_count, color_code ("green"|"red"…), show_add, show_fix_with_ai, add?, fixWithAISuccess? }
```
Legacy `analysis_json` keys (`section_analysis`, `reanalyze_sections`, `job_description_analysis`, `standard_section_presence`) only trigger the "Analysis update required" state.

### 2.6 Templates [observed]
Template object: `{id, name, code, thumbnail_url, tags: string[], description, is_paid}`. Lists: `GET /api/templates?locale=` (resume; cached 24h in localStorage `resume-templates`), `/api/cover-letter/templates`, `/api/resignation-letter/templates`. Fallback resume list bundled (module 96003) — see appendix.

Resume templates (24 renderers in the bundle):
| id | name | code | tags | premium (fallback list) | default accent |
|---|---|---|---|---|---|
| 1 | Standard | standard | ATS-Friendly | yes | #2E3D50 |
| 2 | Simple | simple | ATS-Friendly | **free** | #2B48A1 |
| 3 | Classic | classic | ATS-Friendly | yes | #2E3D50 |
| 4 | Elegant | elegant | ATS-Friendly, Modern | yes | #2B48A1 |
| 5 | Innovative | innovative | Modern, Visually Rich | **free** | #4669AF |
| 6 | Creative | creative | Modern, Visually Rich | yes | #365D9B |
| 7 | Sleek Framework | sleek-framework | ATS-Friendly | yes | #7F75CC |
| 8 | Panorama | panorama | ATS-Friendly, Modern | yes | #5F4C94 |
| 9 | Executive | executive | Modern, Visually Rich | **free** | #B85656 |
| 10 | Visionary | visionary | Modern, Visually Rich | yes | #2C2F72 |
| 11 | Luminary | luminary | Modern, Visually Rich | yes | #8692D0 |
| 12 | Catalyst | catalyst | Modern, Visually Rich | yes | #59659B |
| 13 | Zenith | zenith | Modern, Visually Rich | yes | #E18926 |
| 14 | Craft (default preferred template) | craft | ATS-Friendly, Modern | yes | #235A8B |
| 15 | Mosaic | mosaic | Modern, Visually Rich | yes | #2A68A0 |
| 16 | Orbit | orbit | Modern, Visually Rich | yes | #575EBC |
| 17 | Sculpt | sculpt | Modern, Visually Rich | yes | #59659B |
| 18 | Pioneer | pioneer | Modern, Visually Rich | **free** | #784DAC |
| 19 | Voyage | voyage | Modern, Visually Rich | yes | #143990 |
| 27 | Professional Edge | professional-edge | ATS-Friendly, Modern | yes | #E18926 |
| 28 | Verdant | verdant | Modern, Two Column | **free** | #325946 |
| ? | Ledger | ledger | ? | ? | #E6753E |
| ? | Atelier | atelier | ? | ? | #1a1a1a (font colour black) |
| ? | Ascend | ascend | ? | ? | #000000 (font colour black) |
Two-column templates (enable Section Layout manager): creative, luminary, visionary, executive, orbit, voyage, innovative, sculpt, mosaic, pioneer, professional-edge, verdant, atelier.
DOCX-capable templates: craft, panorama, elegant, classic, standard, simple, sleek-framework, catalyst (others: PDF only; DOCX output is a single default style regardless).
Cover letter templates: `standard-cover-letter`, `classic-cover-letter`, `elegant-cover-letter` (create shortcut uses `template_id 21`; ids of the others unknown). Resignation templates: `standard-resignation-letter`, `classic-resignation-letter`, `elegant-resignation-letter`.
**Rebuild:** we must design our own 24 renderers; the spec gives names/tags/colours/spacing tables; visual layouts must be recreated from the public site thumbnails `/images/new_templates/{code}_resume.jpg` [inferred].

### 2.7 Fonts, colours, spacing [observed]
- Font list (resume): Merriweather `var(--font-merriweather)` (default; descriptions "Elegant serif for traditional appeal"), Arial `Arial, sans-serif` ("Clean and professional appearance"), Georgia `Georgia, serif` ("Classic serif with modern touch"), Courier New `'Courier New', Courier, monospace` ("Monospaced for technical precision"), Times New Roman `'Times New Roman', Times, serif` ("Traditional and widely accepted"), Verdana `Verdana, Geneva, sans-serif` ("Highly readable digital font"), Tahoma `Tahoma, Geneva, sans-serif` ("Clear and professional display"). "Default" option (null) shown for templates with their own fonts: verdant (body Rubik, headings Inter), atelier (Open Sans), ascend ("Computer Modern", Georgia, serif), ledger ("Faro", Helvetica Neue, Arial). Cover letters add "Default" = `var(--font-inter)`.
- Colour swatches (6 families: dark / normal / lighter): grey #333333/#666666/#999999; steel blue #335776/#2a68a0/#799acc; ocean #00637c/#0077c0/#469fbe; teal #1e666f/#009193/#61b1c1; amber #caa04c/#E18926/#e0a83a; purple #7851a9/#aa81d5/#cab2e4. Swatch click picks `dark`; hover reveals the 3 shades ("Choose shade {name}"). "Reset color" (null → template default). Custom colour: native colour input ("Choose custom color", throttled 100 ms) + hex text field ("Enter hex color", placeholder #000000). Stored as `selected_color = {color, fontColor}` where fontColor is "white" for dark/normal swatches and for dark custom colours, "black" for `lighter` swatches/light custom colours (luminance check).
- Compactness (spacing) levels per template: `spacious`, `relaxed`, `normal` (default), `compact`, `crunch`, each a set of CSS sizes: `name_size, heading_size, sub_heading_size, description_size, sub_sections_space, section_padding, section_gap, padding_top_of_name|padding_block_of_name, resume_block_padding, resume_inline_padding, section_inline_padding, headline_size, detail_size` (+ template-specific like `line_margin_block`). Example craft/normal: name 24px, heading 16px, sub-heading 12px, description 11px, sub-section space 12px, section padding/gap 3px, name top padding 19.13px, block/inline padding 16px, section inline padding 15px, headline 14px, detail 11px. Full table for all 27 templates (incl. 3 cover templates) in `03-documents-data.json`.
- Page sizes: A4 794×1123 px, Letter 816×1056 px (96 dpi). Default size A4 for resumes, Letter for cover letters.
- Date display: `year-and-month` → "{short month} {YYYY}" (e.g. "Jan 2023"), `year-and-full-month` → "{full month} {YYYY}", `year-only` → "YYYY"; month names localized per resume language; "present" → localized "Present"; bare `YYYY` printed as is [observed].
- Field display modes for contact line: `icons` (default), `labels`, `minimal` (stored `settings_json.field_display`).

### 2.8 File naming [observed]
`displayName(name, resume, {jobTitle, company, pattern})`: if name set and ≠ `untitled_resume` use it; else by user preference `preferredNameFormat` (per document type): `legacy` → `{First}_{Last}_resume` (or `untitled_resume`; cover letter legacy → `{First}_{JobTitle}`), `name-type` "Jane Doe Resume", `name-jobtitle`, `name-company`, `name-type-jobtitle`, `name-type-company`; case `normal` (spaces), `snake`, `camel`, `kebab`. Translated copies append `_{Language}`.

### 2.9 Languages (resume language & translation targets) [observed]
18: US English, UK English, Canadian English, Spanish (Español), French (Français), German (Deutsch), Italian (Italiano), Portuguese (Português), Dutch (Nederlands), Russian (Русский), Korean (한국어), Japanese (日本語), Polish (Polski), Turkish (Türkçe), Arabic (العربية), Swedish (Svenska), Danish (Dansk), Czech (Čeština). Each `{name: "<flag> <English name>", value, nativeName, id}`; ids `us-english`, `uk-english`, `canadian-english`, `spanish`, … Default "US English".

### 2.10 Cover letter model [observed]
Record: `id, name ("untitled_cover_letter"), template_id, template_code, job_description, language, selected_color, selected_font_family (default var(--font-merriweather)), compact_setting (default "normal"), selected_size (default "Letter"), score, analysis_json, content_analyzer_data, layout_analyzer_data, ignored_suggestions, download_count, chat_id, task_status, task_id, data_json`.
`data_json = {coverLetter, coverLetterSectionsOrder, coverLetterHiddenSections, coverLetterSectionsCount}`; `coverLetter` flat map like the resume:
- `user-information`: `user-information-name_0`, `-email_0`, `-phone-number_0`, `-address_0`, `-job-title_0`, `-linkedin-url_0`
- `date`: `date_0` (free text, e.g. "July 26, 2024")
- `hiring-manager-details`: `-name_0`, `-email_0`, `-phone-number_0`, `-address_0`, `-company_0`
- `subject_0`, `greeting_0`, `opening-text_0`, `letter-main-content_0`, `closing-content_0`, `closing-salutation_0`, `signature_0` (+ `signature-style_0` bool for styled signature)
Default order: user-information, date, hiring-manager-details, subject, greeting, opening-text, letter-main-content, closing-content, closing-salutation; hidden default: signature. Sections are single-entry, non-renamable (`is_title_editable:false`).

### 2.11 Resignation letter model [observed]
Record: `id, name ("untitled_resignation_letter"), template_id, template_code, job_title, industry_code, leaving_reason, job_description, data_json:{resignationLetter, resignationLetterSectionsOrder, resignationLetterHiddenSections}`.
Fields: `user-information-resignation-{name,email,phone-number,address,job-title,company,department}_0`, `resignation-date_0`, `hiring-manager-details-resignation-{name,company,department,email,phone-number,address}_0`, `subject-resignation_0`, `greeting-resignation_0`, `resignation-statement_0`, `thanks-for-opportunities_0`, `help-during-transition_0`, `closing-content-resignation_0`, `closing-salutation-resignation_0`, `signature-resignation_0` (+ `signature-resignation-style_0`).
Section order (sample): User Information, Resignation Date, Hiring Manager Details, Subject, Greeting, Resignation Statement, Thanks for the Opportunities, Offer the Help During Transition, Closing Content, Closing Salutation, Signature.
Fixed pick-lists [observed]:
- Leaving reasons (14): Personal Reasons; Career Growth/Better Opportunity; Health Issues/Medical Reasons; Mental Health/Stress; Retirement; Family Obligations; Relocation/Moving; Pregnancy/Maternity Leave; Returning to Education; Schedule Conflict; Work-Life Balance; Career Change; Volunteer Position; Temporary/Contract Position Ending.
- Industries (30): Education; Healthcare; Dentistry; Pharmacy; Social Services; Engineering; Information Technology (IT); Management; Law Enforcement/Security; Transportation; Hospitality/Food Service; Retail; Sales; Finance; Nonprofit/Volunteer; Religion/Ministry; Sports/Coaching; Childcare/Daycare; Academia/Research; Government/Public Sector; Construction/Real Estate; Human Resources; Aviation; Media/Journalism; Consulting; Manufacturing; Marketing/Advertising; Legal; Environmental Services; Creative Arts/Design.
- Job titles (63): Teacher, Nurse, Nurse Practitioner, Medical Assistant, Physician Assistant, Dentist, Dental Assistant, Dental Hygienist, Pharmacist, Paraprofessional, Physician, Therapist, Social Worker, Caregiver, Chef, Engineer, Software Engineer, Manager, Executive Director, Principal, Professor, Flight Attendant, Police Officer, Security Guard, Correctional Officer, Truck Driver, Server, Cashier, Sales, Retail, CNA, LPN, RN, School Counselor, Counselor, Pastor, Minister, Church Secretary, Church Member, Deacon, Coach, High School Coach, Daycare Teacher, Teacher Assistant, Faculty, Postdoc, President, CEO, CFO, Board Member, Board Director, Director, Elder, Volunteer Fire Department, Volunteer, Elected Position, Trustee, Pilot, Real Estate Agent, Real Estate Broker, HR.

### 2.12 Client-side state (Redux slice `resume`, persisted) [observed]
`resume, formSections, sectionsOrder, hiddenSections, sectionsCount, currentSection, template_id, template_code, name, score, job_description, job_title, company_name, skills, additional_info, industry, professional_experience, selected_color, selected_font_family, compact_setting, selected_date_format, selected_size, settings_json, resume_language, is_paid_template, is_premium_user, is_pdf_uploaded, download_count, analysis_data, not_analyzed_changes, currentUpdate, nextUpdate, analyze, reanalyze, edit_session_id, resumeId, tailor_resume_from_profile, tailor_resume_to_jd, tailor_current_resume_to_jd, translate_resume, import_from_linkedin, keywords_to_add, include_measurable_results_resume, created_from, history{past,future,lastDataSnapshot}, callSaveResume, saveTrigger, pendingChanges, shouldRefetchResume`. Chat slice `mode ∈ builder|preview|chat|report`. User preferences store (`resume-preferences`): preferredLanguage, preferredTemplate (default Craft id 14), preferredFontFamily, preferredDateFormat, preferredNameFormat, includeMeasurableResults (default true) — from `GET /api/user/preferences/get?user_id=`.

---

## 3. Flows (algorithms)

### 3.1 Builder load sequence [observed]
1. Ensure session; generate `edit_session_id = crypto.randomUUID()` if none; read URL intents (see §1.1) into Redux; strip them.
2. `GET /api/resume/find?resume_id=&source_domain=&locale=` → record. `GET /api/form?template_code=&locale=<from record.language>`.
3. Build `sectionsOrder`/`hiddenSections` by reconciling saved order with form sections (drop unknown codes except custom-section; append new form sections; keep saved names/positions).
4. Normalize `data_json.resume` (dates, skills arrays, drop `_1+` on single sections, link label migration); clamp `sectionsCount` of single sections to 1.
5. Load style/meta into state; paid flags (`is_premium_user` from subscription, `is_paid_template` from templates list).
6. Decide what to run:
   - `edit_session_id` exists on server and ≠ mine → EditControlPop.
   - `parser_status` or `task_status` `in_progress` with job id → resume legacy polling (§3.5).
   - `task_status == in_progress` without job id and `last_updated_date` < 10 min ago → recovery polling of `find` (§3.2 fallback).
   - status completed/failed → ready.
   - pending file/intent: `jdToResumeType` (tailor uploaded file), `profileToResumeType`, `fileType` (extract upload), `translateResumeType`, `tailorCurrentResumeToJdType` → streaming endpoint (§3.2), else ready.
7. When ready and no explicit language: `GET /api/resume/get-language?resume_id=` (returns `data.language`) or derive from UI locale, then initial save.
8. `gpt_intent=ats_check` → after data present switch to Report and start analysis.
9. `beforeunload` → `navigator.sendBeacon('/api/resume/update?resume_id=', {edit_session_id, new_edit_session_id: null, source_domain})` to release the lock.

### 3.2 Streaming generation (extract / tailor / build-from-profile / translate) [observed]
Endpoints and bodies (all `POST`, JSON, header `token`):
| Intent | Endpoint | Body |
|---|---|---|
| Extract uploaded file | `/api/resume/extract` | `{upload_id, resume_id, act_as_user_id}` |
| Tailor uploaded file to JD | `/api/resume/tailor-to-jd/pdf/stream` | `{upload_id, target_resume_id, job_description, user_selected_skills[], include_measurable_results, language?, act_as_user_id}` |
| Tailor existing resume to JD | `/api/resume/build/tailor-to-jd/stream` | `{source_resume_id, target_resume_id, job_description, user_selected_skills[], include_measurable_results, language?, act_as_user_id}` |
| Build from profile | `/api/resume/build/from-profile/stream` | `{target_resume_id, job_description, user_selected_skills[], include_measurable_results, language?, act_as_user_id}` |
| Translate | `/api/resume/translate/stream` | `{source_resume_id, target_resume_id, target_language, act_as_user_id}` |
Preflight for file intents: poll `GET /api/resume/upload-status?upload_id=` every 2 s for ≤ 30 s until `content.status == "completed"` (failed → "We couldn't process your file. Please try uploading a different file."; timeout → "File upload is taking longer than expected. Please try again.").

Response: **SSE-style text stream**: events separated by `\n\n`, each containing a line `data: {json}`. Event `type`s and UI effect:
| type | payload | UI |
|---|---|---|
| `status` | `message`, `milestone?` | milestone → completed line; else processing line (adds "..." if no terminal punctuation) |
| `partial` | `data_json` | merge into editor live (normalized) |
| `date-format` | `dateFormat` | set date format |
| `section` | `state:"extracted"`, `action: extracted|tailored|translated`, `name` | "Extracted {name}" / "Tailored {name}" / "Translated {name}" then "Processing next section..." / "Tailoring next section..." / "Translating next section..." |
| `jd-analysis` | `role_title?` | "Analyzing the job description: {role}..." |
| `evidence-map` | — | "Mapping your experience to the job requirements..." |
| `score` | — | "Checked ATS keyword match" |
| `review` | — | "Completed recruiter review" |
| `refine` | `changed`, `section_name` | "Refining {section}..." |
| `verifying` | — | "Double-checking your resume..." |
| `repair_round` | — | "Fixing a few details..." |
| `done` | `data_json {resume, sectionsOrder, hiddenSections, sectionsCount}`, `language?`, `qualityWarnings[]` | apply; show up to 3 warnings as "⚠️" toasts |
| `error` | `message` | fail with message |
First line shown: "Reading your resume...". Success toasts: "Resume extracted successfully" / "Resume Tailored successfully" / "Resume translated successfully"; errors "Something went wrong while extracting resume" / "…tailoring resume" / "…translating resume". Client timeout 360 s ("Request timed out. Please try again."). If the stream opened but closed without `done`/`error`, fall back to **recovery polling**: `GET /api/resume/find` every 3 s up to 6 min until `data.task_status == "completed"` with `data_json.resume` (or `failed`); on timeout `POST /api/resume/extract/abandon {resume_id, act_as_user_id}`.
On done: save the result (`/api/resume/update`), refresh history, on mobile switch to Preview, extraction (not tailoring) also updates the user's profile from the resume; link to job-tracker job if `job_id` was passed (`POST /api/job-tracker/update?job_id= {user_id, source_domain, resume_id}`); tailoring completion triggers a satisfaction survey (drop).
**Rebuild:** implement one streaming endpoint family with the same event vocabulary; this is where the LLM work happens [inferred].

### 3.3 Skills selector (JD keyword extraction) [observed]
Shown before any tailor/build-from-JD. Loader "Extracting keywords from job description...".
- Endpoint: `POST /api/extract-jd-skills` `{user_id, job_description}` (profile build); `POST /api/extract-jd-skills/resume` `{user_id, job_description, resume_id}`; `POST /api/extract-jd-skills/file` FormData `{user_id, job_description, upload_id}` (after upload-status completes). 404 → "Your profile is not complete, please fill your profile" → profile page.
- Response `data = {role_title, most_important:[{skill, matched, matched_evidence}], secondary:[...]}`.
- UI: "Select Skills"; subtitle "Skills this {role_title} role asks for. Every skill you select will appear in your resume." (fallback without role); group "Most Important Skills" ("The core requirements for this role. Skills you already have are pre-selected — select any others you can back up."); group "Good to Have" ("Secondary skills mentioned in the job description. Skills you already have are pre-selected."). Chips are toggle checkboxes (matched first, pre-selected); long names truncated by a viewport-dependent char limit with tooltip. "Back" if nothing found ("No keywords found" toast). "Proceed" → `keywords_to_add = selected[]` → `user_selected_skills`.

### 3.4 Tailor to JD (end-to-end) [observed]
Entry points: list card "Tailor to JD", ResumeGPT intent `tailor`, BuildTailoredResumePopup, job tracker. Steps: JD modal → SkillsSelector → `POST /api/resume/save` (new resume, template/style copied from source via `GET /api/resume/find`, `job_description`, `created_from`) → builder with `tailor_current_resume_to_jd = sourceId` → `/api/resume/build/tailor-to-jd/stream` (§3.2). The original resume is never modified [observed]. A side-by-side "before/after" diff for tailoring exists only in the job-autopilot area ("Your tailored resume") — the builder's diff modal is the reverse-chronological fix (§5.6).

### 3.5 Legacy task polling (still referenced) [observed]
`GET /api/resume/get-data?task_id=&last_data_id=` every 3 s (150 s timeout) → `{parse_status|status: pending|in_progress|completed|failed|error, data:[{id, message, data_type, data_json}]}`; `data_type ∈ sections` (array of codes or `"custom-section-N: Name"`), `translated_sections` (map code→name), `resume_language`, `selected_date_format`, `section_content` / `translated_section` (field map merged into resume). De-duplicated by `${data_type}_${id}_${json}`. Same polling is used for cover letters (`status_update` with `data_json.done`, `cover_letter_sections`, `cover_letter_content` — multi-line text in opening/main/closing is converted to `<p>` paragraphs separated by `<br />`; `added_subsections_count`). Cover letter timeout 300 s.
Legacy start endpoints (axios): `upload/resume/offline-resume-extraction` (FormData upload_id, resume_id, user_id), `resume/build/from-profile`, `resume/tailor-to-jd/pdf`, `resume/build/translate`, `resume/build/tailor-to-jd` → return `task_id | resume_parser_job_id`. **Rebuild:** not needed if streaming is implemented [inferred].

### 3.6 Translate resume [observed]
More ▸ Translate Resume ▸ language L (≠ current). Client creates a copy: `POST /api/resume/save {template_id, user_id, job_description, language: L, industry_code, experience_code, job_title, skills, additional_info, name: "{displayName}_{L}", selected_color, selected_font_family, compact_level, is_pdf_uploaded, data_json, source_domain, created_from}` → opens new tab `/resume-builder/{newId}?language=L&source_resume_id={currentId}` → builder runs `/api/resume/translate/stream`. Section titles are translated too (`translated_sections`). Cost key `translate-resume` (3); popup action label "Translate to {L}".

### 3.7 Cover letter generation & extraction [observed]
In the cover letter builder after `find` + `form`:
- If `selectedResumeId` or `uploadedResumeText` (from creation) → `POST /api/cover-letter/generate` JSON `{resume_id? , resume_text?, user_id, job_description, cover_letter_id, language?}` → `task_id`; poll get-data; success "Cover letter generated successfully" → switch to ResumeGPT/chat mode.
- If a cover-letter file is pending (score checker) → `POST /api/cover-letter/upload` FormData `{file, cover_letter_id, user_id}` → `task_id`; success "Cover letter extracted successfully" → Report mode.
- Errors: "Something went wrong while generating cover letter" / "…extracting cover letter"; timeouts "Request timed out while generating cover letter" / "…extracting cover letter".
- Name fallback when untitled: generated from letter data (`{First}_{JobTitle}` legacy).
- Links to job-tracker job when `job_id` (`cover_letter_id` in update body).

### 3.8 Save protocol [observed]
`POST /api/resume/update?resume_id=` body (any subset):
```
{ data_json:{resume, sectionsOrder, hiddenSections, sectionsCount, not_analyzed_changes},
  edit_session_id, new_edit_session_id, source_domain, language,
  template_id, name, job_description, chat_id,
  selected_color, selected_font_family, compact_level, selected_date_format, selected_size, settings_json,
  download_count, last_download_status, last_download_remarks,
  new_analysis_json }
```
Rules: `new_edit_session_id` = my session; when taking control after a conflict send `edit_session_id = server's id`; `new_edit_session_id: null` releases. Analysis results are persisted separately with `{new_analysis_json, source_domain, language}` (after computing `skill_category_suggestions`, §5.4). Save requests are coalesced through Redux triggers (`requestResumeSave` / `requestAnalysisSave` / `triggerSave(pendingChanges)`).
Cover letter: `POST /api/cover-letter/update?cover_letter_id=` `{template_id, data_json:{coverLetter, coverLetterSectionsOrder, coverLetterHiddenSections, coverLetterSectionsCount}, name, job_description, analysis_json, selected_color, selected_font_family, compact_setting, selected_size, download_count, last_download_status, last_download_remarks, source_domain}`. Resignation: `POST /api/resignation-letter/update?resignation_letter_id=` `{template_id, data_json, name, industry_code, job_description, source_domain}`.

---

## 4. API endpoints

All under `/api` (our backend). Method/path/request/response as observed in the client; response fields not shown are unknown.

### 4.1 Resume CRUD
| Method | Path | Request | Response |
|---|---|---|---|
| POST | `/api/resume/save` | create fields (§1.3, §1.2 duplicate, §3.6 translate) | `data.resume_id` |
| GET | `/api/resume/find?resume_id=&source_domain=&locale=` | — | `data` = record (§2.1) |
| POST | `/api/resume/update?resume_id=` | §3.8 | `{success, message}`; 410/515 semantics |
| POST | `/api/resume/delete?resume_id=` | — | `data.message` |
| GET | `/api/dashboard?user_id=&page=&page_size=&source_domain=` | — | `data.resumes[]`, `data.total_count` (`data.detail` = empty marker) |
| GET | `/api/resume/list-compact?user_id=` | — | compact list for pickers (job tracker) [observed usage] |
| GET | `/api/resume/get-language?resume_id=` | — | `data.language` |
| GET | `/api/form?template_code=&locale=` | — | `data.sections` (§2.4) |
| GET | `/api/templates?locale=` | — | `data` = template[] |
| GET | `/api/configs` | — | `data.{credits_cost, industries, experiences, …}` |

### 4.2 Uploads
| POST | `/api/resume/upload-file` | FormData `file`, `user_id` | `data.upload_id` |
| GET | `/api/resume/upload-status?upload_id=` | — | `content.{status, remarks, file_name}` |
| POST | `/api/resume/extract` | `{upload_id, resume_id, act_as_user_id}` | SSE stream (§3.2) |
| POST | `/api/resume/extract/abandon` | `{resume_id, act_as_user_id}` | — |
| POST | `/api/upload` | FormData `file` | `data.text` (plain text of a resume, used as cover-letter source) |
| POST | `/api/image-upload` | `{resumeId: "{id}-{ts}", fileType, base64Image, fileName}` | `{success, url}` (profile photo; client crops first) |

### 4.3 Generation streams — §3.2 table. Also `/api/extract-jd-skills[/resume|/file]` (§3.3).

### 4.4 Analyzer
| POST | `/api/analyze` | `{resume_id, resume_data_json:{resume, sectionsOrder, hiddenSections, sectionsCount}, experience_level, job_title, skills[], is_new_check, is_pdf_uploaded, new_changes:{fix_with_ai_changes[], form_changes[]}, existing_report, job_description, resume_language}` | **stream of concatenated JSON objects** (not SSE; client brace-matches `{…}`): `{message_type:"report_content", message: Block (with heading_code)}`, `{message_type:"score", message:{score, message, color_code}}`, `{message_type:"status_update", message: "...completed..."}`, `{message_type:"error", message}` or `{error}`. If response `content-type` is JSON it is an error envelope (401/403/429/410). |
| POST | `/api/analyze/skill-category` | `{current_skills: {all "skill-*" keys}, new_skills: string[]}` | `data: [{skill, category}]` |
| POST | `/api/fix-with-ai` | `{subheading, data, resume_data_json, language}` (§5.5) | `data` = `[{section_name, field_name, section_code, field_code, section_index, existing_text, new_text}]` or `{new_text}` or `{resume}` |

### 4.5 AI writer
| POST | `/api/writedescription/write` | summary: `{summary, resume_data (JSON string of resume minus photo, excluding hidden sections), industry, experience_level, job_title, skills, additional_info, job_description, user_given_instructions, include_measurable_results, target_language}`; other sections: `{"<section_code_with_underscores>": {fields:{<field_with_underscores>: value…}, description}, resume_data (JSON string of skill keys), industry, experience_level, job_title, skills, additional_info, job_description, user_given_instructions, include_measurable_results, target_language}` | `data.results.data.data: string[]` (HTML options); `message:"NoSubcription"` → "Please upgrade to Pro to use AI Writer" |

### 4.6 Download & share
| GET | `/api/download?resume_id=&selected_size=&resume_name=` | header token | PDF blob → saved as `{name}.pdf` |
| POST | `/api/download/word?date_format=&resume_language=&resume_id=` | `{json_string:{resume, sectionsCount, sectionsOrder, hiddenSections, settings_json}}` | DOCX blob `{name}.docx` |
| GET | `/api/cover-letter/download?cover_letter_id=&selected_size=&cover_letter_name=` | — | PDF |
| GET | `/api/resignation-letter/download?resignation_letter_id=&resignation_letter_name=` | — | PDF |
| POST | `/api/resume/share` | `{user_id, resume_id, user_name: "First Last"}` | `data.share_url` (slug; public URL = `{origin}/resume/{slug}`) |
| GET | `/api/resume_share/resume_id?resume_id=` | — | existing `data.share_url` |
Before every download the client saves the doc and then records `{download_count: n+1, last_download_status: "success"|"error", last_download_remarks}` via update. Download error 410 → "Template requires premium subscription". **Rebuild:** PDF = headless-browser render of `/resume-download/{id}` (the same React renderer as the preview) [inferred]; DOCX = server-side generator with one ATS layout [inferred].

### 4.7 Cover letters
| POST | `/api/cover-letter/create` | §1.12 | `data.cover_letter_id` |
| GET | `/api/cover-letter/find?cover_letter_id=&source_domain=&locale=` | — | record |
| POST | `/api/cover-letter/update?cover_letter_id=` | §3.8 | envelope |
| POST | `/api/cover-letter/delete?cover_letter_id=` | — | `data.message` |
| GET | `/api/cover-letter/dashboard?user_id=&page=&page_size=&source_domain=` | — | list + total_count |
| GET | `/api/cover-letter/cover-letters-compact?user_id=` | — | compact list |
| GET | `/api/cover-letter/templates?locale=` | — | templates |
| POST | `/api/cover-letter/generate` | §3.7 | `task_id` |
| POST | `/api/cover-letter/upload` | FormData §3.7 | `task_id` |
| POST | `/api/cover-letter/analyze` | `{job_description, cover_letter_text}` (all non-empty string values of the letter map joined by spaces) | `data = {score (0–10), summary_statement, good_points[], improvement_areas[], ats_keywords[]}` |

### 4.8 Resignation letters
`POST /api/resignation-letter/create`, `POST /api/resignation-letter/update?resignation_letter_id=`, `POST /api/resignation-letter/delete?resignation_letter_id=`, `GET /api/resignation-letter/dashboard?…`, `GET /api/resignation-letter/templates?locale=`, `POST /api/resignation-letter/extract-resignation-letter {industry_code, job_title, leaving_reason}` → `data.data` (letter map), `GET /api/resignation-letter/download?…`.

### 4.9 Misc used by this area
`GET /api/user/preferences/get?user_id=`; `GET /api/subscription/credits?user_id=`; `POST /api/job-tracker/update?job_id=`; `PATCH /api/anonymous-scan/{scanId} {resume_id}`; `POST /api/anonymous-tool-run/claim`; `/api/ai/chats*` (ResumeGPT, other spec).

---

## 5. Algorithms, checks & constants

### 5.1 Overall score & colours [observed]
- Score shown = `clamp(score.score, 1, 100)`; null → "-". Colour bands everywhere: **≥75 green #16A34A**, **50–74 yellow #deb328**, **<50 red #ED2B11**. Block percentages use the same bands.
- How `/api/analyze` computes `score.score` and block `percentage` is **server-side and not visible** [gap]. Each block carries `percentage` and `number_of_issues`; the client decrements `number_of_issues` locally when the user fixes items.
- Analysis is streamed per block in order of arrival; skeletons per block until its `report_content` arrives. Flags: `analyze` (full run, `is_new_check = !existing`), `reanalyze` (incremental: sends `currentUpdate` = un-analyzed changes, holds new edits in `nextUpdate` during the run, merges result into the existing report).
- Re-analyse is enabled only if `not_analyzed_changes` has any of `sections_added`, `sections_removed`, `sections_data_updates`, `is_job_description_updated`.
- Guard: empty resume → toast "Please fill the resume details".

### 5.2 Must-Have Sections [observed UI; server logic inferred]
Groups by `subheading_code`: `missing-sections` (red tint, button "Add" → opens SectionFormModal for that section and re-adds it), `present-sections` (green, badge "Good"), `good-to-have-sections` (blue, "Add"). After adding, re-analysis runs automatically. Info copy lists the five must-haves: Contact Details, Professional Summary, Education, Work Experience, Skills [observed]. [inferred] Server logic: missing = must-have codes not in visible sections; good-to-have from other standard sections.

### 5.3 Job Description Tailoring [observed]
- Requires JD; otherwise "Job description required for this section to tailor your resume as per ATS as they act as the blueprint for the hiring process, defining the role, responsibilities".
- Hard skills table ("High Impact" badge; title "Hard Skills & Technical Keywords"; intro "Hard Skills are crucial for Applicant Tracking Systems (ATS)…"), soft skills table ("Soft Skills & Behavioural Keywords"; "Soft skills demonstrate your interpersonal abilities and work style…"). Columns: "{Hard|Soft} Skill", "Job Description Count", "Resume Count", actions. If every row is green: "All good with {title lower} present in resume".
- Row actions: `show_add` → "+" adds the skill to the Skills section (disabled once `add`); `show_fix_with_ai` → "Add with AI" (→ "Added") opens the EditableModal with AI-rewritten sentences containing the keyword.
- "Add All to Skills Section" adds all non-green, not yet added skills of that table.
- Free users saw only the first 4 hard skills (rest behind "Upgrade to Premium"); rebuild shows all.
- **Requirements Analysis** list (ⓘ): items `{category, suggestion, color_code}` with green check / red cross (covers education, job title, work experience, certifications per info copy).
- **Add-to-skills algorithm** [observed]: un-hide `skill` section if hidden; build map category→index from existing `skill-category_i`; for each skill: `category = skill_category_suggestions.find(skill)?.category || type ("Hard Skills"|"Soft Skills")`; if category exists → append to `skill-values_{idx}` (dedupe); else reuse the last category slot if it is empty, otherwise create a new index (`sectionsCount.skill++`) with `skill-category_{n}=category`, `skill-values_{n}=[skill]`. Mark keys in `sections_data_updates`, set `add: true` on the report rows, then incremental re-analysis.
- `skill_category_suggestions` are fetched before persisting each report: red (missing) hard+soft skills not already categorized → `/api/analyze/skill-category`.

### 5.4 Spelling, Grammar & Readability ("Grammar & Readability" block, id `grammar-checks`) [observed]
Rendered checks in this build:
1. **Spelling Mistakes** — per item: "{Section}{entry label}" header, the sentence with the wrong word struck-through red and the correction green, button "Correct" → replaces the word in the field value using a Unicode word-boundary regex `(?<![\p{L}\p{N}_#$%-])word(?![\p{L}\p{N}_#$%-])` (case-insensitive, NFC normalized, arrays handled) and removes the item (issues − 1). Pass text "Your resume has no spelling mistakes."
2. **Number of Bullet Points** — per item: issue_text + "Fix with AI" (`subheading: number_of_bullet_points`, `current_suggestion: issue_text`). Pass "Your sections have an appropriate number of bullet points or sentences."
Strings present but not rendered in this build (define as optional checks for the rebuild): **Passive Voice** ("Your resume avoids passive voice, ensuring clarity and directness.", "Revise Passive Voice:", "Active Voice:"), **Work Experience Bullet Points** ("Your work experience has an appropriate number of bullet points (12-20)." ⇒ threshold 12–20 bullets total), **Content Readability** ("Your content is clear and readable." / "Ensure every section stays concise and easy to read for recruiters and ATS systems."), plus `bullet_points_readability` handling in the fix handler.

### 5.5 Recruiter Checks (id `recruiter-checks`) [observed]
Rendered, in order:
1. **Contact Information** — list of contact fields with ✓/✗ and `issue_text`; if any issue: "Update Contact Information" → SectionFormModal(personal-information) with the missing fields highlighted (red tooltip per field). Pass: "Your contact information is complete and properly formatted."
2. **Important Content Checks** — intro "Your resume's headline and summary are critical for making a strong first impression."; sub-items "Resume Summary" and "Resume Headline" each showing a markdown `suggestion_text` and "Fix with AI" (`subheading: summary|headline`, data `{value, current_suggestion: suggestion_text}`; targets `summary-profile_0` / `personal-information-headline_0`). Pass texts: "Your resume's headline and summary effectively communicate your value proposition." / "Your resume's summary is effective in communicating your value proposition." / "Your resume's headline effectively communicates your value proposition."
3. **Missing Fields** (ⓘ) — per entry: section label + list of missing field names; "Update Missing Fields" → SectionFormModal(section, entry index) with fields flagged ("{field} field is missing, please add it."). On save the client removes now-filled fields from the report and lowers the count. Pass "Your resume has all required fields completed."
4. **Measurable Results and Strong Action Verbs** (ⓘ, "High Impact") — intro "Impress recruiters fast: lead with strong verbs, follow with measurable results, and make it crystal-clear how you moved the needle."; per field: issue_text + "Fix with AI" (`subheading: measurable_results`, data `{section_name, section_code, field_code, field_name, section_index, value, current_suggestion}`). Pass "Your resume includes measurable results that demonstrate your impact."
5. **Reverse Chronological Order** (ⓘ) — if `has_issues`: message (default "Your work experience should be listed in reverse chronological order (most recent first).") and either "Fix with AI" (when `issue_type == "incorrect-order"`; `subheading: reverse_chronological_order`, `data: whole resume`) which opens the **ResumeDiffModal** or "Update Work Experience" (e.g. missing dates). Pass "Your work experience is listed in the correct reverse chronological order."
Defined in the data/fix handlers but not rendered in this build (implement as optional): **Avoid Buzzwords** (`avoid_buzzwords`, fix data `{buzzword, sentence}`; pass "Your resume avoids overused buzzwords that can make your resume sound generic."; issue copy "Generic buzzwords don't show employers your true value…"), **Personal Pronouns** (`avoid_personal_pronouns`, `{personal_pronoun, sentence}`; pass "Your resume avoids personal pronouns like "I," "me," and "my," which is preferred in professional resumes."; issue "Remove personal pronouns to write professionally and save space…"), **Overused Keywords** (`avoid_overused_keywords`, `{overused_keyword, sentence}`; shows "Repeated {n} times"; pass "Your resume has a good balance of keywords without overusing any specific terms."). A "Fix all with AI" button label exists.

### 5.6 Fix-with-AI apply algorithm [observed]
- Request `POST /api/fix-with-ai {subheading, data, resume_data_json, language}`; subheadings seen: `hard_skills`, `soft_skills` (data `{skill}`), `number_of_bullet_points`, `measurable_results`, `summary`, `headline`, `reverse_chronological_order`, `avoid_buzzwords`, `avoid_personal_pronouns`, `avoid_overused_keywords`.
- EditableModal ("Add with AI - {skill/issue}"; description "Below are AI-powered suggestions—pick any (or all) to add missing keywords and give your resume a sharper edge."; max width 860): one card per suggestion with "{Section}{entry} : Before" (existing HTML) and "After Correction" (word-diff highlighting added text green; "Edit" toggles an inline Quill/textarea editor, "View Diff" toggles back), button "Apply". Empty result: "No AI Suggestions Available" / "We couldn't generate AI suggestions for this section. Please edit manually to make improvements." / "Close". Invalid → toast "Something went wrong, please try again!".
- Apply: key = `{section_code}-{field_code}_{section_index}` must exist in resume. `applyTextReplacement(item, newText, currentValue, issueType)`:
  - no `existing_text` → append: into last `</ul>`/`</ol>` as `<li>` (wrap if needed), else as a new `<p>` after the last `</p>`, else concatenate.
  - whole-field replace when issue ∈ {Measurable Results, Headline, Summary, Number of Bullet Points} or existing == current.
  - otherwise substring replace of `existing_text` within the field (after stripping attributes and empty tags, trimming leading/trailing empty paragraphs, unwrapping single `<p>`, removing list wrappers when adding bullets) with fallbacks: direct (case-sensitive, then normalized whitespace/bullets/dashes/zero-width/entities mapped back to original offsets) → HTML-entity variants (`&` ↔ `&amp;`) → whitespace-collapsed → punctuation stripped → punctuation added (`.`/`,`). Failure → "Text replacement failed. Please edit manually using the provided text."; if already applied → no-op.
  - Record key in `fix_with_ai_changes` if the user applied the AI text unchanged, else in `sections_data_updates`; remove the fixed item from the report and decrement `number_of_issues` (for buzzword/pronoun/keyword lists, remove the sentence; decrement when the last suggestion is applied). When the last suggestion of the modal is applied → incremental re-analysis.
- **ResumeDiffModal** ("Fix with AI - Reverse Chronological Order"; "Compare your resume before and after AI suggestions. Click Apply to update your resume."): two columns "Before" / "After Correction" listing work-experience entries (job title, "Mon YYYY - Mon YYYY|Present", company, city, country; "No work experience found."), "Apply" merges the returned resume and records changed keys in `fix_with_ai_changes`, marks `has_issues:false`.

### 5.7 Cover letter analyzer [observed]
- `POST /api/cover-letter/analyze` with JD (required: "Please add a job description to analyze your cover letter") and plain letter text; result saved to the letter as `analysis_json`.
- Displayed score = `score × 10` (server returns 0–10), clamp 1–100; colour bands as §5.1. Messages by score: ≥90 "Excellent! Your cover letter is highly effective and well-crafted."; ≥80 "Great job! Your cover letter shows strong potential and good structure."; ≥75 "Good work! Your cover letter is solid with room for minor improvements."; ≥65 "Your cover letter has potential but needs some key improvements to stand out."; ≥50 "Your cover letter needs significant improvements to be competitive."; else "Your cover letter requires major revisions to meet professional standards."
- Report "Cover Letter Analysis": "Summary" (`summary_statement`), "Strengths" (`good_points`, empty "No strengths identified yet."), "Areas for Improvement" (`improvement_areas`, empty "No improvement areas identified yet."), "ATS Keywords Found" (`ats_keywords` chips; "These keywords were identified in your cover letter and may help with Applicant Tracking System (ATS) compatibility.").
- Empty state "Your cover letter hasn't been analyzed yet" / "Get detailed insights and suggestions to improve your cover letter's effectiveness and increase your chances of landing interviews." / "Analyze My Cover Letter". JD report copy as resume but "Your cover letter may look perfect…".

### 5.8 Analyzer info-tooltip copy [observed, verbatim keys]
`must-have-sections` "Must-have sections": "Every strong resume contains these must-have sections:" Contact Details (so employers can reach you); Professional Summary (a snapshot of your experience); Education (your academic background); Work Experience (showcases your work history); Skills (the expertise you offer). "These sections help both ATS and recruiters quickly find what they need."
`job-description-tailoring`: "Job Description Tailoring analyzes how closely your resume matches the requirements of the job you're applying for." … "Here are the things we check in this report: 1. Hard Skills or Technical Skills 2. Soft Skills 3. Requirement Analysis".
`requirements_analysis`: "This section checks if your resume aligns with the core requirements listed in the job description—such as education, job title, work experience, and certifications." …
`grammar-checks` "Grammar Checks and Readability": spelling mistakes, passive voice, bullet point readability; examples "manger"→"manager"; "Led a project…" vs "A project was led…".
`passive_voice`, `bullet_points_readability` (Poor/Better example "Led a 6-person dev team, hit 100% of deadlines, and ran weekly status updates for clients."), `recruiter-checks` ("Recruiters often spend less than 10 seconds on an initial resume scan…"), `missing_fields`, `measurable_results` (Weak "Responsible for customer support." / Strong "Resolved 100+ customer issues monthly, improving satisfaction by 15%."), `avoid_buzzwords` ("Results-driven professional" → "Achieved 30% sales growth in Q1 through targeted outreach"), `avoid_personal_pronouns` ("I developed new sales strategies." → "Developed new sales strategies."), `reverse_chronological_order` ("2023–Present: Software Engineer, XYZ Corp" then "2020–2023: Junior Developer, ABC Inc"), `overused_keywords` ("Led, led, led…" → "Directed," "coordinated," "facilitated," "orchestrated"). Copy all text from chunk `app_[locale]_resume-builder_layout-*.js` (array `eQ`).

### 5.9 Public ATS checker (`hiringnow.ai/tools/ats-resume-checker`) [observed from page text]
A separate, **deterministic, in-browser** checker (no LLM, "The same resume always gets the same score"), file never uploaded, no sign-up; PDF or DOCX up to 8 MB or pasted text, JD optional ("Recommended"). 42 checks in 7 groups:
1. **Can it be read**: real text not a scan/image; one column; no tables holding jobs/dates; no text boxes; nothing in header/footer; no images/icons/skill bars replacing words; no icon-font junk characters; no letter-spaced words; acceptable file size; made in a design tool such as Canva; distinguishable file name; PDF or Word.
2. **Contact details**: name on first line; readable email; phone number; city and state; LinkedIn URL written in full; contact details in first lines (not sidebar); no date of birth/marital status/other personal details.
3. **Sections**: recognizable Experience heading; Education heading; Skills heading; summary short enough; no "references available upon request".
4. **Dates**: date range on each job; one date format; four-digit years; months as well as years; no backwards range; newest first; gaps > 6 months.
5. **Bullet points**: bullets not paragraphs; open with what you did (weak openers "Responsible for", "Worked on", "Helped with", "Assisted with"); numbers; bullets ≤ 2 lines; same opening verb repeated; "I"/"my"; stock phrases ("team player", "detail-oriented", "results-driven", "passionate", "motivated", "proven track record", "fast learner", "thinks outside the box").
6. **Length**: word count (129 flagged "Only 129 words"/"thin"), page count.
7. **Match to the job description**: skills/tools the JD names (on resume vs missing); the job's title on the resume.
Severity weights: **Critical 10, Important 5, Minor 2**. Score = Σweight(passed) / Σweight(all applicable) × 100; JD checks count only when a JD is given; a file with no readable text scores < 10. Copy: "above 85 means a parser can read the file and the basics are in place"; match below 60% flagged. Report UI: "{score} out of 100", band label (sample 30 → "Needs a rewrite"), "{n} things to fix, {k} critical · {p} passed", "Fix these first" top 3, per-area scores (Can it be read / Contact details / Sections / Dates / Bullet points / Length / Match to the job) with "All good" or "{n} to fix", each issue with severity, explanation, quoted offending lines and an action label (e.g. "Add a readable email", "Make the dates consistent", "Add numbers to these bullets", "Vary the verbs", "Replace the stock phrases", "Tailor my resume to this job"), "What a hiring system reads" (8 fields: Email, Phone, Location, LinkedIn, Sections, Jobs with dates, Bullet points, Words + recognized skills + extracted text). CTA "Sign in to fix it" → anonymous result claimed after login (`/api/anonymous-tool-run/claim`, `/api/anonymous-scan/{id}`). Severity examples: no email = Critical, no Experience heading = Critical, no phone = Important, personal details = Important, no city/state = Minor, no LinkedIn = Minor, no Skills heading = Important, summary 118 words = Minor, references line = Minor, mixed date formats = Important, 2-digit years = Important, missing months = Minor, 0% bullets with numbers = Important, weak openers = Important, bullet > 2 lines = Minor, repeated opener = Minor, stock phrases = Minor, low word count = Important, title missing = Important, skills match = Important.
The exact detection rules/thresholds per check beyond the copy are **not available** (public site JS not in recon) [gap].

### 5.10 Misc constants [observed]
- Upload max 2 MB (in app), 8 MB (public checker). JD min length 10 chars. Name max 512 (letters).
- History: 500 undo steps. Continuous preview auto-on above 5 pages.
- Polling: upload-status 2 s/30 s; get-data 3 s/150 s (resume) or 300 s (cover); find-recovery 3 s/360 s; stream abort 360 s.
- Profile completeness ≥ 70% for "Build Resume from Profile".
- Defaults: template Craft (id 14), font Merriweather, date format year-and-month, size A4 (resume) / Letter (letters), compact "normal", field display "icons", language "US English", include measurable results true.

---

## 6. Plan gating (original) and rebuild policy

Original gates [observed]:
- Premium templates (`is_paid`): free users may edit/preview but downloads are blocked by an upsell ("Get Unlimited ATS Friendly Downloads with Pro", with a referral-unlock path); badge tooltip "Pro ⚡ users can access this template for Free". `410` "Template requires premium subscription" from download.
- AI actions cost credits for unpaid users (costs in §0.2); popups show balance and "Upgrade"/"Build with AI (n credits)"; out of credits → "😔 Oops! You are out of your free credits." / "Insufficient credits for AI writing".
- Report: non-premium sees only 4 hard skills, Requirements Analysis, Important Content Checks and Measurable Results behind "Upgrade to Premium" overlays.
- Server may return 410 on any save/AI call (plan cap reached) → pricing dialog.
**Rebuild [policy]:** every user is on the top plan: all templates free to download (PDF + DOCX where supported), no credit checks, no upsell components, no referral unlock, all report sections fully visible, no 410 flows (keep the generic error handling). Keep the `is_paid` template attribute in data only if we want a "Pro" badge later; hide it by default.

---

## 7. Open questions / gaps

1. **Resignation letter builder page** chunk is missing from recon; only list/create/download code and strings are available. Assume it mirrors the cover-letter builder (sections editor, change template, download PDF) without Report/ResumeGPT. Does it have AI write per section or edit options (colour/font/size)? Unknown.
2. **`/api/analyze` server logic**: how `score.score`, block `percentage`, must-have/good-to-have lists, contact checks, measurable-result detection and grammar are computed is not visible. We must design prompts/rules (suggest: deterministic checks à la §5.9 + LLM for content checks) and keep the output shape of §2.5.
3. **Form schemas** (`/api/form`): exact field order/rows/labels/placeholders and which fields have `show_ai_writer` per section are server data; §2.2 lists field codes only. Personal-info `city`/`country` keys are inferred.
4. Template ids/tags/premium flags for **ledger, atelier, ascend** (and cover/resignation templates other than id 21) are not in the fallback list.
5. Template **visual designs** (24 resume + 3 cover + 3 resignation renderers in chunk 10620, ~1.2 MB) are not specified here beyond names, colours, fonts and spacing tables; a separate pass (or screenshots of `/images/new_templates/*.jpg`) is needed to reproduce layouts.
6. **Public share page** `/resume/{slug}` UI is not in recon.
7. **DOCX** generator layout (single default style) and PDF renderer details are server-side.
8. LinkedIn import depends on the tenant's Chrome extension (not in recon). Decide whether we ship an extension or a paste/PDF-export import.
9. Several checks exist only as strings (Passive Voice, Work Experience Bullet Points 12–20, Content Readability, Buzzwords, Personal Pronouns, Overused Keywords "Repeated {n} times", "Fix all with AI"): confirm whether to implement (recommended: yes, they are in the data model and fix handlers).
10. `/api/download` PDF: is `selected_size`/fonts honored server-side from the saved record (client saves before download)? Assumed yes.
11. Status `515` meaning (assumed edit-session/version conflict).
12. ButtonPopCustomChat / "Generate With AI" chat-style writer strings exist without code in this build — probably retired.
13. Industries/experiences config values (`/api/configs` keys `industries`, `experiences`) are server data — need our own lists (experience levels e.g. entry/mid/senior not visible).
