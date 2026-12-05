# 01 — Job Autopilot: discovery and matching (build spec)

Scope: the logged-in "Jobs → Recommended" board, job preferences, the job detail sheet, filters, match scores and bands, the "why matched" explanation, search profiles ("lanes"), the job-search agent chat and its tool calls, the dashboard and post-download job widgets, and the ingestion the board depends on.
Out of scope (covered in other specs): the Auto-Apply pipeline (`components/dashboard/job-autopilot/apply/*`, `control/*` apply parts, `/autopilot-apply/*`), the job tracker kanban (`components/dashboard/jobs/*`), and resume tailoring internals.

Legend: **[O]** = observed in the bundle code or the i18n strings. **[I]** = inferred (our design decision or a reasoned guess). Code identifiers in `monospace` are the real field and parameter names seen in the bundle. Strings in "quotes" are exact UI copy and should be reused verbatim, swapping only the brand name.

Sources: `docs/recon/strings/job-autopilot.txt`, `app-routes.txt`, `jobs-hub.txt`; chunks `app_[locale]_dashboard_[tab]_page-*.js` (offsets 0–212 k = autopilot area), `49660-*.js` (query and format helpers, modules 42403/77994/86520/25808/67773), `13647-*.js` (role catalog, location picker, settings diff), `36269-*.js` (grid card, settings cache, dashboard widget), `45748-*.js` (band math, score ring, post-download modal), `90210-*.js` (general chat `findMatchingJobs` card), `78820-*.js` (chat transport, chats API); `site_methodology.txt`, `site_pricing.txt`, the public page hiringnow.ai/jobs (fetched 2026-11-25).

> Important caveat [O]: the dictionary holds strings for **LaneEditor, WhyMatchedPanel, MatchFilterList, control/\*, JobSearchBar, BridgeBanner, JobFilterChips, DesignGallery, the `/dashboard/autopilot/{setup,lanes/[laneId],activity}` routes and the v1 `AutopilotOnboarding`**, but their code is **not in the captured bundles**. They are either an unreleased "control room" redesign or an older version. For those, this spec rebuilds the structure from the string order and dictionary AST keys, and marks most behaviour [I]. The shipped, code-verified surface is: JobsHub → DashboardJobAutopilot (board) + FilterBar + JobFiltersModal + JobDetailPanel + JobGridCard + AddLinkCard + AutopilotOnboardingV2 + RolePickerV2 + LocationPickerV2 + agent/\* + chat/JobMatchesToolUI + MatchingJobsContainer + PostDownloadJobsModal.

---

## 1. Overview

**What it is [O]**: a feed of live postings read directly from employers' career sites and ATS boards. Each posting is filtered by the user's rules, then scored 0–100 against their profile and preferences. The score is shown as a **band** (Excellent / Strong / Good / Stretch) plus a number, never as a bare percentage. The user browses a card grid, opens a job in a right-side sheet, and can Save, Pass ("Not for me"), Tailor a resume, or Apply. A conversational **job search agent** sets every board filter from a natural-language ask. **Lanes** (search profiles; plans allow 1/3/10) are named saved searches, each with its own minimum match bar, and they feed an activity log. The lane UI is not shipped in the captured bundle.

Copy positioning [O]: "We check company career pages directly, so the roles you see are live postings, not aggregator copies." / "We watch company career pages around the clock and score every new posting against your profile. The best matches land here."

**Rebuild rule**: everything gated below unlocks at the top tier ("Autopilot Max": 10 lanes, all features).

---

## 2. Routes and entitlement

| Route | Purpose | Status |
|---|---|---|
| `/dashboard/jobs` | Jobs hub, tab **Recommended** (the board) | [O] |
| `/dashboard/jobs?tab=tracker` | Tracker tab (other spec) | [O] |
| `/dashboard/jobs?tab=auto-apply` | Auto Apply tab (other spec) | [O] |
| `/dashboard/job-tracker`, `/dashboard/auto-apply` | Legacy aliases that rewrite to `jobs?tab=tracker` / `jobs?tab=auto-apply` | [O] |
| `?job=<job_id>` | Opens the Job detail sheet over the board. Uses pushState; closing removes the param with replaceState | [O] |
| `?prefs=1` | Opens the Job preferences wizard on load | [O] |
| `/dashboard/autopilot/setup` | "Set up a lane". Subtitle "Three choices, then a real preview — the exact jobs this lane would include." Has a "Back to matches" link | [O] strings / [I] code |
| `/dashboard/autopilot/lanes/[laneId]` | Lane editor. Header "Lane", "Back to matches" | [O] strings / [I] |
| `/dashboard/autopilot/activity` | "Activity". "Everything autopilot has done, newest first, each row with its reason." "Back to matches" | [O] strings / [I] |
| `/dashboard` (home) | Shows the `MatchingJobsContainer` strip when `menu_json` has `job_autopilot` | [O] |

Locale prefix: routes are prefixed `/{locale}` when the locale is not `en` [O].

**Hub tabs [O]** (`JobsTabsHeader`): sticky header with "Jobs" title, chevron, `role=tablist` "Jobs sections". Tabs: "Recommended", "Tracker", "Auto Apply". Count pills (number > 0) show only on Tracker (sr-only "{count} tracked jobs") and Auto Apply ("{count} applications"). Arrow-key navigation between tabs. The Tracker tab shows an "Add new job" button on the right. A right-side slot (portal target) holds the "Job search agent" button. Switching tabs deletes the `job, prefs, id, bucket, q` params. The tab set comes from the menu:
- `menu_json` item `id:"job_autopilot"` → Recommended
- `id:"jobs"` with submenu `job_tracker` → Tracker
- `id:"apply_agent"` → Auto Apply

The order is fixed: recommended, tracker, auto-apply.

**Entitlement [O]**: `agency_is_our_platform === true` AND `menu_json` contains `job_autopilot` (used by the post-download modal). The board shows "Job Autopilot is not available on your account yet." when `/job-autopilot/jobs` returns `statusCode 404`. The agent dock is shown only when the user's `agency_id` is empty or in a hard-coded allow-list of two agency UUIDs. Rebuild: always on [I].

---

## 3. Screens

### 3.1 Recommended board (`DashboardJobAutopilot`) [O]

**Layout**: a two-column flex. The left column (flex-1) holds:
1. An optional `ProfileSetupBanner`, shown when settings exist but have no targeting (see §6.9).
2. The `FilterBar`.
3. A results grid, `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4`. The **first cell is always `AddLinkCard`**, followed by `JobGridCard`s.
4. An infinite-scroll sentinel.

The right column is the agent dock (desktop ≥1024 px, sticky full height, width `clamp(340px, 32% of container, 520px)`, slides in at 300 ms). On mobile, the agent is a draggable floating 56 px button (FAB) that opens a full-screen dialog.

**States**
- Loading on the first page: `Skeleton variant="card-grid" count=6`. While refetching, the existing grid dims (`opacity-60`, `pointer-events-none`).
- Empty: an EmptyState card inside a rounded border. Title "No jobs match these filters." Body "Be specific about skills and technologies — “ML engineer working with PyTorch and LLMs” finds sharper matches than “engineer”." Action: if active filter count > 0, show "Clear all filters" (runs `clearAll`). Otherwise show "Only your roles are applied · Edit them", which opens preferences. A variant string exists: "Your job preferences are still applied · Edit them".
- Paging: shows "Loading more…" while the next page loads. Once `rows >= counts.total > 0`, shows "You have seen all jobs". A variant reads "You have seen all {n} jobs".
- Not entitled: "Job Autopilot is not available on your account yet."
- Older variants (strings only): a header with "{n} jobs" / "{n} saved jobs", "Searching…", a "Saved ({counts.saved})" toggle, "History", "Activity", "Job preferences", "Showing jobs matched by [lane] · Show all jobs". There is also a "Match using profile skills" toggle with "Off: jobs are matched on your job preferences only; your profile skills are ignored." and the transient label "Rescoring your matches…". Rebuild: include the Saved toggle (the API supports `status`) and a lane filter chip [I].

**Data flow**
1. On mount, read cached settings (`GET /job-autopilot/settings`, memoised per page load). Convert settings → BoardQuery (§6.3) and fetch page 0 of `/job-autopilot/jobs` (limit 30) plus facets.
2. If `settings.onboarding_step !== "done"`, auto-open the preferences wizard. The wizard is **mandatory** (cannot be closed with the backdrop) when `settings != null && onboarding_step !== "done"`.
3. Changing filters updates the BoardQuery and refetches page 0. Results from stale queries are dropped, using the key `":" + "|" + JSON.stringify(query)`. After 800 ms of no further changes, the board **auto-persists the filter diff** to `PUT /job-autopilot/settings {filters: diff}`. This is skipped while the agent "owns" the board (`touched`). On error it retries up to 3 times with a 5 s × attempt backoff. Saves are serialised through a promise chain. If the response carries `data.status === false` with `settings`, adopt the server settings and reset the board to them.
4. Role floor: any update that would leave zero roles (`role + role_family_group + role_group + family`) keeps the previous role selection [O].
5. Infinite scroll: an IntersectionObserver (threshold 0.1) loads `offset = rows.length` while `rows.length < counts.total`. Paged requests send `include_counts=false`.
6. Facets: `GET /job-autopilot/job-facets?…&limit=1&offset=0&include_counts=false`. The bar asks only for `dims=remote,seniority,employment_type`. When the All-filters modal opens, all dims are refetched. If facets fail, use the empty default `{country:[],remote:[],seniority:[],family:[],employment_type:[],industry:[],education:[],company:[]}`.
7. Application state overlay (when the Auto-Apply menu item `apply_agent` exists): for listed job ids, call `GET /autopilot-apply/applications/by-jobs?job_ids=a,b,…` in batches of 200. Merge `application_id` and `application_status` into each job.

**Card actions**
- **Save / Saved** toggles `match_status` between `saved` and `seen`, optimistically. Toast on save: "Job saved successfully." with a "View in Tracker" link to `/dashboard/jobs?tab=tracker`. On failure, roll back and show the toast "Could not update that job". Saving bumps the Tracker tab badge by 1 immediately and reconciles with the server 8 s later.
- **Pass**: remove the card at once, decrement the total, and show the toast "Passed" with "Undo" for 10 s. When 10 s pass without undo, send status `dismissed`. On failure, restore the card and show "Could not pass that job".
- Status write: if the job has a `match_id`, `POST /job-autopilot/match-status {match_id, status}`. Otherwise `POST /job-autopilot/job-status {job_id, status}`. The latter returns `{match_id, match_score}`, which are merged into the row.
- **Apply**: without Auto-Apply, this is a link to `apply_url || canonical_url` in a new tab. Clicking it calls `POST /job-autopilot/job-applied {job_id}`, sets `match_status=applied`, bumps the tracker count, and toasts "Marked as applied in your tracker". With Auto-Apply, it starts an application (other spec).
- **Tailor** (from the detail sheet):
  1. `POST /job-tracker/create {job_title, company_name, job_location, status:"saved", job_description, original_job_post_url, user_id, source_domain}`.
  2. `POST /job-autopilot/job-tailored {job_id, tracker_job_id}`.
  3. Set the row's `match_status=tailored`.
  4. Open the tailor-resume modal (`createdFrom:"job_autopilot"`), skipping its JD step when the JD has ≥10 characters.

**Survey hook [O, optional]**: after the board shows jobs and onboarding is done, a 60 s timer fires a "jobs_displayed" survey event. Skip in the rebuild [I].

### 3.2 FilterBar (`search/FilterBar.tsx`) [O]

A wrapping row of pill dropdowns. Each dropdown closes on outside click or Escape, and its panel lists checkboxes or radios. The "Clear" link appears in the panel footer when the dropdown is active.

| Control | Label | Panel contents |
|---|---|---|
| Sort | "Sort: {label}" (never shown as active) | Radios: **Best match** — "Jobs that fit your filters exactly come first"; **Best score** — "Highest match score first"; **Newest** — "Most recently posted first". Values `match`/`score`/`newest` |
| Date | the selected label, else "Past {n} days" (always shown active) | Radios: 1 "Past 24 hours", 3 "Past 3 days", 7 "Past week", 14 "Past 2 weeks", 30 "Past month", 90 "Past 3 months". Plus the checkbox "Include jobs with no posting date" (dimension `date`) |
| Workplace | "Workplace" + count badge | Facet values or the fallback `remote, hybrid, onsite`. When any is selected, adds "Include jobs that don’t say" (dim `workplace`) |
| Job type | "Job type" | Facet `employment_type` values. Skeleton rows while loading. Empty: "No options for this search." Adds "Include jobs that don’t say" (dim `job_type`) |
| Experience level | "Experience level" | Facet `seniority`. Adds "Include jobs with no level stated" (dim `level`) |
| All filters | "All filters" + count of active filters | Opens JobFiltersModal |
| Clear all | text button, only when count > 0 | Runs `clearAll` (§6.5) |
| (spacer) | | |
| Job preferences | pill button | Flushes the pending filter save, then opens the wizard |

Value labels are humanised: `full_time` → "Full Time" (split on `-`/`_`, capitalise each word).

The "Include jobs that don't say" checkboxes control **`require_stated`**. Checked (the default) means the dimension is *not* in `require_stated`, so jobs that don't state it are shown. Unchecking adds the dimension.

Strings for a **salary dropdown** exist but are not wired in the shipped bar: "Salary", "Any salary", "$Xk+", "Per hour"/"Per year", "$X+ /hr", "$Xk+ /yr", "Include jobs that don’t state pay", "Only jobs with pay information", "Jobs that publish no salary are still shown.", "Compared at {HOURS_PER_YEAR} hours a year. Jobs are shown at the rate the employer posted.". Rebuild: include it, with HOURS_PER_YEAR = 2080 [I]. Also "Saved to your job preferences · Edit" (a toast-like hint) [O string].

### 3.3 JobFiltersModal ("All filters") [O]

A modal, max width 760, height `min(62vh,520px)`. On the left is a section nav (sm: 176 px column). Each item shows a count badge when its section is active. On the right is the section title and body. The modal edits a local copy; it is applied only by "Show results".

| key | Nav label | Active count rule | Body |
|---|---|---|---|
| date | Date posted | 1 if `max_age_days < 90` | Radios (same 6 options; the default selection is 90) + "Include jobs with no posting date" |
| workplace | Workplace | `remote.length` | facet checklist + "Include jobs that don’t say" |
| job_type | Job type | `employment_type.length` | facet checklist + include-unstated |
| level | Experience level | `seniority.length` | facet checklist + "Include jobs with no level stated" |
| experience | Years of experience | 1 if `max_years != null` | Label "Maximum years of experience asked for". Number input 0–50, placeholder "e.g. 5". Help "Hides jobs asking for more experience than this." When set, adds "Include jobs that don’t state a requirement" (dim `experience`). Variant help: "…Jobs that don’t state a requirement are still shown." |
| role | Role | role + role_family_group (or role_group + family) | RolePickerV2 (min 1 unless legacy groups are set) |
| location | Location | `location.length` | Location search (below) + "Include jobs with no location stated" (dim `location`) |
| company | Company | company + exclude_company | "Companies": a searchable facet checklist ("Search companies") → `company` (only these). "Hide companies": comma input, placeholder "Acme, Globex" → `exclude_company`. Help: "Separate with commas. This is your company blocklist — it hides these companies everywhere, including matching." Variant: "Separate with commas. Applies on top of your blocklist." |
| industry | Industry | `industry.length` | searchable facet checklist ("Search industries") + "Include jobs with no industry" |
| education | Education | 1 if `education_max` | "Highest degree you hold". Radios: Any education (null), High school `high_school`, Associate’s `associate`, Bachelor’s `bachelor`, Master’s `master`, Doctorate `doctorate`. Help "Hides jobs that require a higher degree. Most postings accept equivalent experience, so this is a soft cut." + "Include jobs with no education requirement" |
| requirements | Requirements | sponsorship + hide_clearance | Checkbox "Show only jobs that say they sponsor visas" with sub-text "A small set — most postings don’t say either way." Checkbox "Hide jobs requiring a security clearance" |
| exclude | Exclude keywords | 1 if `exclude_q` | Text input (max 200), placeholder "clearance, crypto, on-call". Help "Hides jobs whose title or description mentions any of these. Separate with commas." |

Searchable checklist: selected values are pinned at the top. If the search term leaves nothing beyond the selected values, it shows "Nothing matches “{term}”.". An empty facet shows "Nothing to filter by here yet.". Selected values missing from the facet list are still shown, with count 0.

Footer:
- Left: "Clear filters" (title tooltip "Resets every filter except your roles"). Variant tooltip "Clears the session filters; your job preferences stay".
- Right: an inline validation message, "Cancel", and "Show results". "Show results" is disabled when there is a role-validation error ("Pick at least one role — your matches are built around it"). Variant button: "Show {n} jobs".

Strings for unused sections, included for parity [O strings]:
- "Minimum salary" (placeholder "e.g. 80000"), "Only show jobs with pay information", "With a minimum set, jobs that publish no salary are still shown unless you also tick the box above.", "Pay is compared on a yearly basis, so an hourly or monthly rate is measured against the same minimum. Jobs are always shown at the rate the employer posted."
- "Hide jobs that don’t sponsor visas" — "Only jobs that explicitly rule out sponsorship are hidden."
- "Country", "Include jobs with no country", "Role type", "Include jobs with no role type", "Source", "Posted" (Last 24 hours / Last week / Last month), "Apply filters", "Filter jobs".

Rebuild: add the Salary and Source (ATS vendor) sections [I].

**Location search [O]** (shared by the board and the wizard):
- Debounced 250 ms `GET /job-autopilot/locations?limit=12&q=<lowercased, max 80 chars>`, cached per query in memory.
- Response `{countries:[{value,label,…}], localities:[{value,label,region,country}]}`.
- With an empty query: Countries first, then "Popular cities". With a query: "Cities & regions" first, then "Countries".
- Locality rows show `label` + `REGION, country`. Country rows show the tag "country". Already-selected values are hidden from the list.
- Enter picks the first row. Placeholder "City, state or country".
- States: "Searching…" and "No matching places with live jobs.".
- Selected values render as removable chips: 2-letter values are upper-cased, others title-cased.
- Adding the first location removes `location` from the "include unstated" set (i.e. adds it to `require_stated`). Removing the last location reverts that (`w4`). [O]

### 3.4 Job detail sheet (`JobDetailPanel`, inside `ui/Sheet`) [O]

**Sheet**: a right-side drawer, width `min(1040px, 94vw)`, rounded left corners, 220 ms slide/fade entrance (reduced motion keeps only the fade), `bg-black/40` backdrop, focus trapped, Escape closes. In "bare" mode there is a floating round close button top-right and the title "Job details" is sr-only.

**Load**: `GET /job-autopilot/job-detail?job_id=…`, response `{job, why}`. If `why.passed` is a boolean, the board row is updated with `match_score` (only if passed) and `match_passed`.
- Loading: skeleton header, 8 text lines, two button blocks and a 224 px card.
- Error: dashed box with "This job could not be loaded — it may have just expired." and the toast "Could not load this job".

**Layout**:
- Header: company logo (lg) + `title` (21 px semibold). Below it a meta line, `company_name · location · posted-ago`, separated by "·".
- Body: two columns on lg (`1fr | 296px`, gap 56). The right column is a sticky aside.

**Aside, top to bottom**
1. Primary button "Tailor my resume". It reads "Tailor again" if `tailored_at` is set.
2. Apply:
   - Without Auto-Apply: outline button "Apply on company site" with an external-link icon (opens `apply_url||canonical_url`, records applied).
   - With Auto-Apply: "Apply" / "Applying…" / "View application", plus an icon-only link "Open the original posting on the company site" (title "Open the original posting").
3. A two-column ghost button row:
   - "Save" / "Saved" (filled bookmark when saved). Toggles `saved` ↔ `seen`.
   - "Not for me". Sets `dismissed`, closes the sheet and runs the Pass flow.
4. If `tailored_at` is set, a tinted box: "Resume tailored {date}". Below it, "Open resume" (→ `/resume-builder/{tailored_resume_id}`) and/or "In your tracker" (when `tracker_job_id` is set).
5. A facts card, `divide-y` rounded:
   - **Score row** (shown only when scoreable, §6.8): ScoreRing md + "{Band} match" + "Scored against your preferences".
   - **Facts `dl`** — only non-empty rows, in this order:
     - Posted / First seen — from the posting date formatter, §6.11
     - Salary — formatted range
     - Workplace — `remote_mode` humanised; `unknown` is hidden
     - Level — `seniority`
     - Experience — "{min}–{max} yrs" or "{n}+ yrs"
     - Type — `employment_type || employment_type_enriched`
     - Education — `education_level`, hidden when `none`
     - Industry
     - Sponsorship — "Offered" / "Not offered" from `offers_sponsorship` true/false
     - Work authorisation — "Required" if `requires_work_auth`
     - Clearance — "Required" if `requires_clearance`
   - **Skills**: eyebrow "Skills". Solid chips for `skills_required` (fallback `skills`). Dashed chips for `skills_preferred`, with title "Nice to have". Show 12 total, then "+{n} more" / "Show fewer". Footnote "Dashed = nice to have".

**Main column**: eyebrow "Job description".
- Body: sanitised `jd_html` if present. Otherwise `jd_text` in `pre-wrap` with HTML entities decoded. Fallback: "The employer did not publish a description. Open the posting for details."
- Then `extras` (an object): each key becomes an eyebrow (humanised). An array value renders as a bullet list; any other value as a paragraph.
- Footer (when `canonical_url`): "Indexed from the employer's own careers site ({Ats Vendor}) · original posting" (link).

**Strings for not-yet-scored states [O]** (wire to the `why`/enrich state [I]):
- "This posting hasn’t been scored against your profile yet — check back shortly."
- "We have not scored this posting yet — it arrived recently and is still being read. It will be scored against your profile shortly." (use when `enrich_status ∈ {pending,in_progress}`)
- "We read this posting and it does not match your preferences, so it is not scored." (use when `why.passed === false`)
- "Based on your profile and preferences, this role isn’t a close match — but you can still apply if it interests you." (use for the Stretch band or failed filters)

Auto-Apply strings in the panel (other spec): Pending, Started, Submitted, "Auto-Apply needs you to answer something first.", "Auto-Apply is filling this application now.", "Auto-Apply already submitted this application.", Starting, Applied.

**WhyMatchedPanel** belongs in the aside under the score row. Its code is not shipped; see §3.10.

### 3.5 JobGridCard [O]

A rounded-2xl card with three parts:

**Top (button, opens the sheet)**
- Background is a **company-hashed gradient** (§6.12). Fallback is the neutral `autopilot-secondary`.
- Content:
  - Micro line: location · posted-ago, with a tooltip listing all `locations[].raw` joined by " | ".
  - Title, clamped to 2 lines.
  - The ScoreRing md on a white circle, top-right, when scoreable.
  - Chips: salary (green), "Remote" (green) or "Hybrid" (amber) per `remote_mode`, and the first 3 `skills`.

**Footer**: small company logo + `company_name` (or "Unknown company"), then actions:
- "Save"/"Saved" (`aria-pressed`) and "Pass".
- "Apply": a dark pill. It is a link when Auto-Apply is absent. With Auto-Apply its states are Pending / Applied / "View" + arrow, or an animated "…" (aria "Starting").
- A read-only variant (dashboard strip) shows only "View".

**Auto-Apply overlay**: a green wipe with "Agent is applying on your behalf" and "Application started". The failed state shows the error, "View application" and "Dismiss".

Strings "new" / `ui/NewBadge` "New" and `ui/NoMatchBadge` "Not a match" are not used in the shipped card. Use "New" for jobs first seen within 24 h and unseen (`counts.unseen`), and "Not a match" when `match_passed === false` [I]. "Not scored yet" is a string for unscored cards [O string]; show it in place of the ring when `enrich_status` is pending [I].

### 3.6 AddLinkCard [O]

A dashed tinted card, always the first grid cell:
- Plus icon in a white circle.
- Title "Missing a job?"
- Body "Send us the posting URL — Workday, Greenhouse, Lever or Ashby — and we’ll index and score it like the rest."
- Button "Submit a job link" + external icon. It opens an external Google Form.

A second string set describes an inline form: "Add your own link" / "Paste any Workday, Greenhouse, Lever or Ashby URL — we’ll index and score it like the rest." / placeholder "https://boards.greenhouse.io/…" / "Add" / "Adding…". Rebuild the inline form: `POST /job-autopilot/job-links {url}` → validate the ATS host, enqueue a fetch of that single posting, and return the `job_id` [I]. Also offer "add a careers page" as described in the methodology (manual verification queue) [I].

### 3.7 Job preferences wizard (`AutopilotOnboardingV2`) [O]

A modal, max width 980, no header line, body padding 0. Inner layout: `h-[min(82vh,700px)]`, a left aside (sm 256 px) and the content on the right. When not mandatory, a close "×" sits top-right.

**Aside**
- "Job preferences" / "What your matches are built from."
- Ordered nav, `aria-label` "Preference sections". Items numbered "01".."04" with a count on the right:
  1. **Roles & level** (`focus`). Count = roles + groups + seniority.
  2. **Work style & location** (`where`). Count = locations.
  3. **Skills** (`skills`). Count = `profile_skills`.
  4. **Auto-apply settings** (`inbox`). Count = inbox connected + job-site password saved. This step is the apply spec's (connect inbox, job-site password, saved answers).
- Footer note, shown when `derived_fields` is non-empty: "Pre-filled from your profile. Anything you change here is yours — profile updates never overwrite it."

**Step: Roles & level**
- Section header: eyebrow "Roles & level", title "Which roles are you looking for?", consequence "Jobs in these roles score highest. Related roles still appear, ranked lower.". A "From your profile" mark appears when the field is in `derived_fields` and not in `user_overrides`.
- Then RolePickerV2.
- Sub-section "What level are you at?" with consequence "Only jobs at these levels are shown. Jobs that state no level still appear unless you turn that off on the board.". Older copy: "Roles one level either side still match — one company's "senior" is another's "mid"."
- Level chips (toggle, capitalised): `intern, entry, mid, senior, staff, principal, director, executive`.

**Step: Work style & location**
- Title "How do you want to work?", consequence "Turning one off removes those jobs from matching entirely.".
- Three switch rows:
  - "Remote" — "Fully remote roles are considered."
  - "Hybrid" — "Part-office roles are considered."
  - "On-site" — "On-site roles are considered."
- "Where can you work?" — "Only places with live jobs are offered. Remote roles qualify wherever they are based; jobs stating no location still appear, ranked lower." → LocationPickerV2.
- "Freshness" — "A careers page lists a company's whole open inventory, much of it months old. This keeps matching to what is actually new." → a segmented control (aria "Maximum job age") with options `1,3,7,14,30,90` shown as "{days}d". A custom stored value is inserted in sorted order. Older copy offers a number input "Only match jobs posted in the last [n] days" ("Maximum job age in days", "Common values", "or").

**Step: Skills**
- Title "What are you good at?", consequence "Skills carry the most weight of anything here. Press Enter to add one.".
- Tag input: Enter/comma/blur adds a tag, values are deduplicated case-insensitively, Backspace on empty removes the last tag. Placeholder "Type a skill and press Enter — python, sql, figma…".
- Switch "Also use skills from my resume" — "Off: jobs are matched on the skills listed above alone, and your resume is ignored when scoring." (`use_profile_skills`).
- If `digest_available`: switch "Email me my top matches every morning" — "Your 10 best matches, once a day, in your local morning. Unsubscribe from any email or here." (`digest_enabled`).

**Footer**
- Left: "Back" (invisible on step 1) and "{n} of {STEPS.length}".
- Right: on non-final steps "Save & close" (ghost) and "Continue"; on the last step "Save preferences" (spinner + "Saving…").
- Save:
  1. Validate roles. On error, show the toast "Pick at least one role — your matches are built around it" and jump to step 1.
  2. Run `beforeSave` (flush the board filter save).
  3. Body = settings diff vs initial (excluding read-only keys, §4.1) + `enabled:true` + `onboarding_step:"done"` + `filters` diff (board filter state vs the wizard's initial state).
  4. `PUT /job-autopilot/settings`. Success toast "Preferences saved — finding your matches". Error "Could not save your preferences".
  5. After save, the board resets to the saved settings and refetches.
- Roles, seniority, locations, work style and age are stored in **`filters`** (board query); skills and toggles in top-level settings fields [O].

**v1 / older copy (strings only) to reuse in our setup flow [O]**:
- "Set up Job Autopilot", "Tell us what you are looking for. We check company career pages directly, so the roles you see are live postings, not aggregator copies."
- Role types: "Pick the roles you want. Related roles still show, scored lower.", "Search roles…", "Role list unavailable right now — you can still set everything else."
- "Your skills" — "Comma separated. We also read your resume, so this is a top-up." (placeholder "python, kubernetes, postgresql")
- Locations: "Cities or countries. Remote roles always qualify." (placeholder "Berlin, Germany, USA")
- **Work authorisation**: "Never inferred from your profile — only what you set here is used." Checkboxes "I need visa sponsorship" and "Hide roles that say sponsorship is unavailable". "Countries I can already work in" (placeholder "US, DE, GB"). These map to `needs_sponsorship`, `hide_no_sponsorship`, `work_auth_countries`.
- Job age: "Last [n] days".
- "Save and find matches" / "Saving…"
- AutopilotPreferences header: "Job preferences" + "We pre-filled these from your profile. Anything you change here is yours — profile updates will never overwrite it."

Rebuild: add the work-authorisation section to step 2 [I].

### 3.8 Role pickers [O]

**Catalog**: `GET /job-autopilot/roles` → `data.categories[] {category_id, category_name, groups[] {group_id, group_name, roles[] {role_id, role_name}}}`. Empty groups and categories are dropped. The result is cached for the session. ID formats: category `CC`, group `CC-GG`, role `CC-GG-RR` (two-digit segments, from the agent schema regexes).

**RolePickerV2 (shipped)**
- Search input "Search roles — ui ux, nurse, python, driver…" with clear "×". Escape clears.
- Status line (aria-live):
  - "Keep at least one role — your matches are built around it" when a removal is blocked
  - otherwise "{matchCount} matching" while searching
  - otherwise "{selectedCount} selected"
  - otherwise "Pick at least one role — jobs are matched against it"
- Tree in a bordered list (max-h 20 rem):
  - **Category** row: chevron + name + selected-count pill. It expands; categories with selections start expanded. When not searching, a "Select all"/"Clear" button selects all groups in the category or clears them.
  - **Group** row: tri-state checkbox (checked / mixed / empty). Selecting a group replaces its individual role picks.
  - **Roles** in a 2-column grid of checkboxes. Unchecking a role inside a selected group converts the group into its other roles ("deselect from group").
- Search: lower-case, strip non-alphanumerics, split into words. A name matches when **every query word is a prefix of some word in the name**. Matching categories show everything; otherwise groups and roles are filtered.
- Min-selection guard: `minSelected` (1, or 0 if legacy `role_group`/`family` are set).
- Empty search: "No roles match — try a shorter word.". Catalog unavailable: "Roles are unavailable right now — try again soon.".

**RoleGroupPickerV2 (strings only)**: the same pattern at group level. "Search roles — design, data, sales…", "{visible.length} matching", "Clear all", "Role groups are still being prepared — try again soon."

### 3.9 Job search agent (`agent/*`) [O]

**Entry points**
- Desktop: a pill "Job search agent" with the agent avatar in the hub header (title "Search with the agent"). It toggles the right dock.
- Mobile: a draggable FAB, 56 px (aria "Open the search agent", title "Job search agent · drag to move"). It snaps to the nearest corner and the corner is saved in localStorage `kjobs-agent-corner` (tl/tr/bl/br, default br). It opens a full-screen sheet (sm: 420×720 floating panel).

**Panel**
- Header (58 px): avatar + "Job search agent". Buttons: "History" (toggle), "New" (shown when a chat exists or history is open), and collapse ("Collapse the search agent"; mobile "Close the search agent").
- Welcome when there are no messages:
  - Eyebrow "For you" (personalised) or "Try one".
  - 3 suggestion buttons (§6.14).
  - Optionally "Pick up": the last job-search chat ("Your last search · today/yesterday/{date}").
  - Gradient card: "**Tell me what you’re after.** Say it the way you’d tell a friend. I set every filter on the board: role, place, level, pay, work style, how recent."
- Composer: placeholder "Refine this search…". The first-message placeholder is derived, e.g. "e.g. {role} roles in {city}" or "e.g. junior developer roles in Pune". No attachments.

**History view** (slides over the panel)
- "Past searches" + "Back".
- Fetches `/api/ai/chats?surface=job-search&page=0&page_size=40`. Groups: Today / Yesterday / Previous 7 days / Previous 30 days / Older.
- Each row: title (or "Untitled search") + timestamp (time if today, else "d MMM"); the open chat shows "Open now · {stamp}". A hover delete button (aria "Delete this search").
- Empty: "No searches yet. Every search you describe is kept here."

**State store** (sessionStorage `resumeup-job-search-agent`): `{chatId, query, touched}`.
- While `touched` is true, the board follows the agent's query and auto-save of filters is paused.
- "New" or leaving restores the board to the saved settings.
- Opening an old chat re-applies the last successful `applyFilters` output found in its messages.

**Chat titles**: the first user message, truncated to 72 characters with "…". Fallback: a summary of the applied filter chips (first 4 joined by " · ", then "+n"). Sent via `PATCH /api/ai/chats/{id} {title, auto:true}`.

**Transport [O]**: AI-SDK style streaming `POST {API}/api/ai/chat` with header `token` and body `{surface:"job-search", chatId, context:{jobsEntitled:true, jobSearchQuery:<current BoardQuery>}}`. The chat is created lazily with `POST /api/ai/chats {surface:"job-search", seedFirstMessage:false}`. Messages are loaded with `GET /api/ai/chats/{id}/messages?limit=100`. The job-search surface is **free** (no credit check) [O].

**Tool calls and their cards (JobSearchToolUIs)** [O]:

1. **`resolveFilters`** (server tool). It turns free text into catalog ids and tokens.
   - Result `{ok, roles:[{text, groups:[{id,name}], roles:[{id,name}]}], locations:[{text, locations:[{label, region, token}]}], companies:[{text, companies:[name]}], industries:[{text, industries:[slug]}], salary:{amount, currency, interval, supported, annual_usd_minor}}`.
   - Card "Reading your ask", one row per resolved item: a check or empty circle, a label (Role / Place / Company / Industry / Pay), the value (e.g. "Frontend, React +2"), and " · from “{text}”" when it differs. Misses show "not in the catalog", "no live jobs there", "no such company", "no such industry", or "currency not supported". Rows animate in 70 ms apart.
   - While running: "Working out the role, the place, the level…".
2. **`applyFilters`** (server tool; params = the zod schema below). Its result drives the board.
   - Result `{ok, query:<BoardQuery>, changes:[{dim, from, to}], bucket:"none"|"few"|"some"|"many", kept_roles?:boolean}`.
   - Card title: "Board updated", "Board unchanged", or "Nothing matches yet". Bucket label: "Nothing yet" / "A few match" / "Some match" / "Many match".
   - One row per change: the dimension label + new value + " · was {old}". If `kept_roles`: "Your roles were kept — a search always has at least one.".
   - For `bucket:"none"`: a compact row "Nothing yet with {summary} — widening one filter" and the note "Widening one filter at a time until something shows — every step is named, and one tap undoes it.".
   - Footer quick-prompt chips (max 4): "Add related roles"; a date widen step ("Past week" if <7, "Past month" if <30, "Any time" if <90); "Any level"; "Any work style" or "Include remote"; "Any job type"; "Include jobs that don't say"; and always "Undo that" when there were changes.
   - While running: "Updating the board…".
   - On success, the client applies `query` to the board (`applyFromAgent`).
3. **`showJobs`** (server). Result `{ok, jobs:[Job + match_exact:{dim:boolean}]}`. Card "Leading this search": rows with logo, title, "company · location · age", a salary chip, and up to 3 exact-hit chips (Location, Work style, Level, Role, Job type, Industry, Experience, Education, Sponsorship, Clearance, Pay). Footer "Best match first · tap a job to open it" + chip "Next 3". Tapping a row sets `?job=` (and closes the agent on mobile). Loading: "Picking the leading jobs…".
4. **`explainJob`** (server). While running: "Reading the posting…". The answer arrives as text.
5. **`roleAvailability`** (server): "Checking which related roles have jobs…" → "Checked which related roles have jobs".
6. **`savePreferences`** (**client-executed** tool, status `requires-action`). The client computes the diff between the saved settings filters and the current agent query, then `PUT /job-autopilot/settings {filters}`. It replies `{ok}` or `{ok:false, message}`; "No search to save yet" when there is no query. UI: "Saving as your preferences…" → "Saved as your Job preferences" or "Could not save these preferences.".

**`applyFilters` parameter schema [O]** (zod descriptions are the model's instructions; reuse them):

```
clear: enum[role, role_family_group, q, seniority, location, country, remote, employment_type, max_age_days, industry, company, exclude_company, exclude_q, education_max, max_years, sponsorship, hide_clearance, salary_min_minor, require_stated][] max 20
       — 'Dimensions to remove entirely ("any level" → ["seniority"], "drop the location" → ["location"], "sponsorship not needed" → ["sponsorship"]). The ONLY way to clear; empty values are ignored.'
role: string /^\d{2}-\d{2}-\d{2}$/ [] max 80 — 'Single role ids ("CC-GG-RR") from the catalog in your context. Together with role_family_group this REPLACES the role set. The floor: never leave the user with no role.'
role_family_group: /^\d{2}-\d{2}$/ [] max 80 — 'Whole role-group ids ("CC-GG") … ORed with `role`. Prefer whole groups … A category is all of its groups.'
exclude_role: /^\d{2}-\d{2}-\d{2}$/ [] max 80 — 'Roles to LEAVE OUT of the groups you pass … A group with an excluded role is expanded to its other roles.'
q: string ≤200 — 'Keywords the title or description must mention, e.g. "react node". Use for tools, domains and titles the catalog does not know. "" clears.'
location: string(1..80)[] max 20 — 'Location tokens from resolveFilters (a city, state or country token). Not "remote" — that is `remote`.'
country: ISO-2[] max 20 — 'rarely needed, prefer `location`.'
remote: enum[remote,hybrid,onsite][] max 3 — 'Work style. [] = any.'
seniority: enum[intern,entry,mid,senior,staff,principal,director,executive][] max 8 — '"freshers" = ["entry","intern"].'
employment_type: enum[full_time,part_time,contract,internship,temporary][] max 5
industry: slug(1..60)[] max 30 — 'Industry slugs from resolveFilters.'
company: string(1..120)[] max 50 — 'ONLY these companies, exact names from resolveFilters.'
exclude_company: string(1..120)[] max 50 — 'Hide these companies…'
exclude_q: string ≤200 — 'Words that must NOT appear (space-separated, any of them hides the job). "" clears.'
education_max: enum[none,high_school,associate,bachelor,master,doctorate] | null — 'The HIGHEST degree the user holds: hides jobs requiring more. null clears.'
max_years: int 0..50 | null — 'Hide jobs asking for MORE than this many years. "freshers" / "no experience" → 0.'
sponsorship: bool — 'true = only jobs that say they sponsor visas.'
hide_clearance: bool
salary_min_minor: int ≥0 | null — 'Annual USD floor in MINOR units (cents) — take `annual_usd_minor` from resolveFilters.'
max_age_days: int 1..90 — 'Posted within N days (1-90). 90 = any time.'
require_stated: enum[workplace,job_type,level,location,industry,salary,education,experience,date][] — 'Dimensions where jobs that do NOT state a value are HIDDEN. Default hides nothing. "only jobs that list pay" → ["salary"].'
sort: enum[match,score,newest] — '"match" (default) = exact filter hits first; "newest" when asked for the latest.'
```

**Change-row label map [O]**: role "Roles", role_family_group "Role groups", q "Keywords", seniority "Level", location "Location", country "Country", remote "Work style", employment_type "Job type", max_age_days "Posted within", industry "Industry", company "Only companies", exclude_company "Hidden companies", exclude_q "Excluded words", education_max "Highest degree", max_years "Max years asked", sponsorship "Visa sponsorship", hide_clearance "No clearance", salary_min_minor "Pay floor", require_stated "Must state", sort "Sort".

**Value phrasing [O]**:
- Empty values: "Roles cleared", "Only the roles above", "Keywords: x" / "Keywords cleared", "Any level", "Anywhere", "Any country", "Any work style", "Any job type", "Any time", "Any industry", "Only A, B" / "Any company", "Hiding A" / "No companies hidden", "Without “x”" / "No excluded words".
- Education: "Up to Bachelor's" / "Any education".
- Experience: "Any experience" / "No experience needed" / "Up to N years".
- Sponsorship: "Only jobs that sponsor visas" / "Sponsorship not required". Clearance: "Hiding jobs that need clearance" / "Clearance jobs shown".
- Pay: "No pay floor" / "$120k+ a year".
- Must state: "only if it states workplace / lists pay / has a posting date …" / "Unstated jobs included".
- Sort: "Newest first" / "Best score first" / "Best match first".
- Age: 1 "Past 24 hours", 7 "Past week", 14 "Past 2 weeks", 30 "Past month", else "Past N days"; ≥90 → none.

The degree names for the agent: none "No degree", high_school "High school", associate "Associate", bachelor "Bachelor's", master "Master's", doctorate "Doctorate".

**Server agent system prompt [I]**: give the model the role catalog (ids + names), the current BoardQuery and the user's settings summary. Instruct it to call `resolveFilters` → `applyFilters` → `showJobs` (top 3), to widen one filter at a time when `bucket==="none"` and name each step, never to leave zero roles, and to call `savePreferences` only on explicit request.

### 3.10 "Why this matched" (`WhyMatchedPanel`, `MatchFilterList`) — strings only

Display it in the job sheet aside under the score row [I]. Structure from the strings and AST keys [O strings]:
- Heading "Why this matched".
- If no detail: "No scoring detail was recorded for this match."
- If the job failed a hard filter: the banner "This job is outside what you asked for".
- **Factor list**: each factor shows `label`, `points/max` and a bar [I]. Factors the user asked about but the posting is silent on go in a group "The employer did not state these", each scored "0/{factor.max}", with the note "You asked about these, so a posting that stays silent scores nothing for them. A job that publishes the detail and matches will always rank above one that says nothing."
- Alternate copy for unpublished factors when the user set no preference: "Not scored — the employer did not publish this" + "These are left out of the score rather than counted against this job, so a role stays comparable to one whose employer shares more."
- "Not counted, because you set no preference:" + a list of factor names.
- "Your filters — {passed}/{filters.length} passed" → MatchFilterList.

**MatchFilterList [O strings]**
- Header "Your filters" + "{matchedCount}/{setCount} matched".
- Rows, in order (label / value when unset):
  1. Role type / "Not set — any role"
  2. Level / "Not set — any level"
  3. Workplace / "Not set — any workplace"
  4. Minimum salary / "Not set — any salary"
  5. Posting age / "Not set — any age"
  6. Blocked companies / "Not set — no companies blocked"
- Second group "Data quality checks" — "How much we could read from this posting. Not your settings.":
  - Enough detail in posting / "Not checked"
  - Skill overlap / "Not checked"
- Generic "Not set".

`why` shape [O partial, I rest]: observed fields are `{passed:boolean, score:number, breakdown:{points_available:number, …}}`; the score is shown only when `points_available > 0`. Proposed full shape:

```
why = {
  passed: bool, score: 0..100,
  breakdown: { points_available, points_earned,
    factors: [{key:"skills"|"role"|"experience"|"location"|"workplace"|"salary"|"freshness"|"industry", label, points, max, status:"match"|"partial"|"miss"|"unstated"|"no_pref", detail}] },
  filters: [{key:"role"|"level"|"workplace"|"salary"|"age"|"blocklist", label, set:bool, passed:bool, value}],
  quality: [{key:"detail"|"skill_overlap", label, passed:bool|null}]
}
```

### 3.11 Lanes (search profiles) — strings only, build from these

Concept [O]: "A lane is one kind of role you want. Lanes change **what gets matched**, not how much." Lanes share a daily auto-apply budget: "Shared daily budget — All lanes draw from this one budget, best matches first." (DesignGallery). Plans: Pro 1, Autopilot 3, Max 10 "search profiles" (pricing). Rebuild: 10 lanes [I].

**Control strip / StatusHeader / LaneRail (board header) [O strings]**:
- Title "Job Autopilot" + "We watch company career pages around the clock and score every new posting against your profile. The best matches land here."
- Status variants:
  - "Autopilot is running" · "Matching runs continuously · last matched {lastMatched}" · "{n} lanes active"
  - "Autopilot is on — 0 today" + "No new posting cleared your [band] bar in the last 24 hours. That is normal on a high bar."
  - "Paused by you" / "Paused — we are not scoring new postings until you resume." / "New jobs aren’t being matched while paused. Resume to keep your matches fresh."
  - "Nothing is running yet" / "Off" + "Set one lane and we’ll show you the exact jobs it matches — before you spend a minute searching." + "Set up my first lane".
- Stat "Today · {n} matches" / "Matched today". Buttons "Pause autopilot"/"Pause", "Resume matching"/"Resume".
- Lane chips: "All matches", one per lane ("{name} · {Band} & better · {n} filters · paused"), "Add a lane", "This lane", "Edit lane".
- Lane rail: "Lanes {active} of {total} active", per-lane "≈ {range} matches/day at this bar" or "No recent matches at this bar", "See the jobs", "Add a lane for another kind of role".
- BridgeBanner on the board: "{n} recent matches clear your “{lane.name}” {Band} bar. See which".
- Nav label: "Autopilot **New**" + "{n} waiting for you".

**LaneEditor (`/dashboard/autopilot/lanes/[laneId]`, also the body of `/setup`) [O strings, I layout]**: a two-pane layout, form on the left and "Live preview" on the right.

Left, in order:
1. "Lane name" — input, placeholder "e.g. Senior Frontend — Remote US".
2. "Minimum match quality" — "A higher bar means fewer, sharper matches. The preview on the right updates as you change this." A segmented control of 4 bands [I: floors 90/78/65/0]:
   - Excellent — "Only your very best matches. Fewest, highest quality."
   - Strong — "Strong fits as well as perfect ones."
   - Good — "Broader. You will see more roles you would not have searched for."
   - Stretch — "Everything plausibly relevant. Expect to pass on a lot."
   - Under it: "≈ {perDay} a day at this bar."
3. "Filters":
   - "Role types" — search "Search roles…", note "Leave empty to accept any role that clears the bar. A job we could not classify is excluded once you pick one.", error "Role list unavailable right now — the other filters still work."
   - "Location" — "Add location" / "Add a country…"
   - "Salary floor" — aria "Salary floor in dollars", placeholder "e.g. 180000"
   - "Workplace", "Seniority", "Employment type" — chip groups
   - "Exclude companies" — tag input, "Exclude a company", "Company name, press Enter"
   - "Exclude keywords" — "Exclude a keyword", "Keyword, press Enter"
4. Switch "Lane enabled" — "Matching runs for this lane and its matches appear in your feed and activity."
5. Actions:
   - "Save lane", or for a new lane "Turn this lane on" + "You can pause it any time. Matching starts within minutes."
   - If no preview job clears the bar: a confirm "No current matches clear this bar. Turn it on anyway?" → "Enable anyway" / "Keep editing".
   - "Delete this lane" → confirm dialog with "Cancel".
6. Summary chips (from the AST keys): location…, salary, workplace, seniority, employment type, "Sponsors visa", "Not {company}", "Skip {keyword}" [I].

Right pane "Live preview" — "Recent matches this lane would include.":
- Counts "{n} would match · {m} below your bar · ≈{perDay} per day".
- Rows of recent scored jobs. Rows under the bar are greyed with the tag "Below your bar — won’t be included".
- Empty: "Nothing scored matches these filters yet." / "Loosen a filter or lower the bar to see more."
- Error: "This lane could not be loaded." / "It may have been deleted. Head back to the control room and pick another."

Auto-approve rules (approve in advance by your rules) belong to the lane but are the apply spec's. DesignGallery shows the toggle "Review before submit — Fill each application, then hold it for you to check and send. Nothing goes out until you do, so they’ll pile up if you don’t come back." [O].

**ActivityFeed (`/dashboard/autopilot/activity`) [O strings]**
- Header "Activity" + "Live" dot. Filter chips (aria "Filter activity"): All / Matched / Skipped / Open.
- Row types:
  - "{n} new matches · Including …"
  - "New match · {company}" — "Cleared your bar"
  - "{n} near misses" — "Scored close to your bar, but below it."
  - "A posting — Scored {Band} · {score} — below your bar." / "Scored below your bar."
  - Lane "{name}" created / resumed / paused / deleted / updated
  - "You paused autopilot — matching stopped." / "You resumed autopilot — matching is back on."
  - "Resume tailored for “{job}”" / "You opened the application for “{job}”"
- Row actions: "View posting", "Job details".
- Empty: "Nothing here yet." / "Every match and every change you make will be listed here, with its reason."
- Paging: "Loading more…", "See all activity", "Show older activity", "Loading…".
- Near-miss definition [I]: score within 8 points below the lane bar.

### 3.12 Dashboard widgets [O]

**MatchingJobsContainer** (dashboard home, when `job_autopilot` is in the menu)
- Loads settings (refreshes if untargeted), then `/job-autopilot/jobs?…limit=5&include_counts=false`.
- Hidden if there are 0 jobs.
- Title: "Jobs matching your profile" (targeted) or "Jobs" (untargeted). Subtitle: "Matched and scored against your profile." or "The latest postings.".
- "View All" → `/dashboard/jobs`.
- When untargeted, shows the ProfileSetupBanner. A horizontal scroll row of read-only JobGridCards, 300–320 px wide. A click opens `/dashboard/jobs?job=…`.

**ProfileSetupBanner**: "Find the roles made for you." / "Add your profile and this list narrows to your fit." + "Upload resume" (→ `/dashboard/profile?import=resume`) + "Fill in manually" (→ `/dashboard/profile`).

**PostDownloadJobsModal** (after a resume download; shown once per resume per session via the sessionStorage key `resumeup:post-download-jobs:{resumeId}`)
- Checks entitlement → settings. If not onboarded → "setup" variant; else jobs (limit 3) → "matches" variant; no jobs → don't show (5 min cache).
- Header: "✓ Resume downloaded".
- Setup variant: title "Now, let’s find where to send it", body "Tell us what you’re looking for and every new posting gets scored against your profile.", numbered steps "Pick the roles, locations and pay you want." / "New postings are matched and scored for you daily." / "Tailor this resume to any match in one click.", CTA "Find matching jobs" → `/dashboard/jobs?prefs=1`.
- Matches variant: title "Jobs that match your profile", body "Scored against your profile. Open one to tailor this resume and apply.", 3 rows (logo, title, meta, small ScoreRing or chevron), CTA "See all matching jobs".
- Secondary: "Not now". Analytics events `post_download_jobs_shown`/`_clicked`.

**chat/JobMatchesToolUI** (tool `findMatchingJobs` in the general assistant and resume-builder chats)
- Result `{ok, jobs[], reason?:"no_roles"|…, basis:{source:"resume"|"preferences", roles[], keywords, seniority[], locations[], work_style[], employment_type[], posted_within_days}}`.
- Title "Jobs matching this resume" or "Jobs matching your preferences". Subtitle: basis parts (first 2 roles +n, "keywords", levels, locations, work style, job type) · "Last {n} days".
- Rows link to `/dashboard/jobs?job=…` (new tab) with salary, "Hybrid" and skill badges. Footer "Best match first" + "See all on Jobs".
- `no_roles`: "Tell us the roles you want" / "Jobs are matched to your target roles, and none are set yet." / "Set job preferences" (→ `?prefs=1`).
- Loading: "Finding jobs that match…".

### 3.13 ui/* primitives [O]

- **BandLabel**: `excellent` "Excellent", `strong` "Strong", `good` "Good", `stretch` "Stretch".
- **ScoreRing**: an SVG ring. sm 36 px (stroke 3.5), md 52 px (stroke 4). Track `#E7E7EC`, arc colour per band, centred number in tabular numerals and band text colour. aria "Match: {Band}, {n} out of 100".
- **StatusPill tones**: ok/warn/err/info/pause/you, with a dot + label and a 300 ms swap animation. Labels: "Needs you", "Couldn’t submit", "Skipped", "In conversation", "Autopilot", "Gone quiet" (application states, apply spec).
- **EmptyState**: centred icon circle, title, body (max 360 px), actions.
- **Skeleton** variants: `paragraph, card-grid(6), status-header, chip-list(8), filter-rows(5), text, activity-row, lane-card, preview-row`. sr-only "Loading". Rule: "every block’s loading state matches its final layout".
- **Sheet**: see §3.4.
- **ChipFilter**: no strings.
- **DesignGallery** (dev-only design system page) rules [O], to adopt as design principles:
  - "Violet is for autopilot and primary action only. Never for status."
  - "Never a bare centred spinner — skeletons match final layout."
  - "Status colour is semantic and exclusive — green only ever means submitted."
  - "Every destructive or irreversible control gets a stated consequence next to it."
  - "No bare percentages in the UI — always band + number."
  - "Motion under 200ms; no autopilot “thinking” animations that imply more work than happened."
  - "The sheet is the browse-compare surface: job detail from the matches grid, lane config from the control room. Focus is trapped, Escape closes, the page behind cannot scroll."
  - "Bands are the primary label; the number is secondary. Bands prevent score inflation from reading as precision."
  - Boundary cases: "90/89 · 78/77 · 65/64 · 120 clamps to 100".
  - Type scale: Display 26/700/−2.5%, Section 18/600/−1.5%, Card title 15/600, Body 14/400/1.45, Secondary 12.5/400, Micro 11.5/400, Eyebrow 10.5/600/+10%/uppercase ("eyebrows only, never body copy").
  - Sample card meta "Figma · San Francisco · Workday", i.e. company · location · **ATS vendor**.

**UserPreferences** (`/dashboard/settings` → Preferences; resume defaults, not matching) [O]: "Resume Preferences" with font family, date format (Year Only / Year and Month / Year and Full Month, with examples), name format + letter case + preview, measurable results Yes/No, AI writer language, default template. Covered in the resume spec; listed here only because it is in the requested file list.

---

## 4. Data models

### 4.1 AutopilotSettings (`GET/PUT /job-autopilot/settings`) [O]

GET `data = {onboarded:boolean, settings:{…}|null}`. The settings are usable only if `onboarded && settings.id`.

| field | type | default | notes |
|---|---|---|---|
| `id` | uuid | | |
| `enabled` | bool | true | autopilot on/off (pause) [I for pause] |
| `onboarding_step` | string | "preferences" | `"done"` after the wizard; anything else forces the wizard open |
| `roles` | role_id[] | [] | `CC-GG-RR` |
| `role_family_groups` | group_id[] | [] | `CC-GG` |
| `role_groups`, `title_families` | string[] | [] | legacy targeting |
| `profile_skills` | string[] | [] | user-entered skills |
| `use_profile_skills` | bool | true | also use resume/profile skills |
| `seniority_levels` | enum[] | [] | §4.4 |
| `locations` | `{raw?,value?,name?,label?,city?,token?}`[] | [] | comma-separated `raw` values are split and lower-cased into tokens |
| `remote_ok`,`hybrid_ok`,`onsite_ok` | bool | true | all-true or all-false = any |
| `salary_floor_minor` | int (cents) \| null | null | |
| `salary_currency` | ISO | "USD" | |
| `work_auth_countries` | ISO2[] | [] | read-only in the diff |
| `needs_sponsorship` | bool | false | read-only in the diff |
| `hide_no_sponsorship` | bool | false | read-only in the diff |
| `industries` | slug[] | [] | deduplicated case-insensitively |
| `company_blocklist` | (string \| {name\|raw})[] | [] | the "Never" list |
| `max_job_age_days` | int | 14 | clamped 1..90 |
| `min_score` | int | 0 | read-only in the diff |
| `alert_threshold` | int | 80 | read-only; "instant alerts" bar [I] |
| `base_resume_id` | uuid \| null | null | |
| `digest_enabled` | bool | true | |
| `digest_available` | bool | false | read-only |
| `digest_wave` | | | read-only |
| `last_filters` | | | read-only |
| `filters` | Partial<BoardQuery> | {} | persisted board state; overrides the fields above when present |
| `derived_fields` | string[] | | fields auto-filled from the profile |
| `user_overrides` | string[] | | fields the user has edited (profile sync never overwrites these) |

PUT body: any subset of the fields + `filters` (the diff only). The wizard always sends `enabled:true, onboarding_step:"done"`. Read-only keys are excluded by the client: `digest_available, digest_wave, needs_sponsorship, hide_no_sponsorship, work_auth_countries, last_filters, min_score, alert_threshold`. The v1 UI did set the sponsorship fields; the rebuild should allow writing them [I].
Response `data = {status?:false, message?, settings}`.

Server rule [I]: when a field in `derived_fields` is written by the user, add it to `user_overrides`. A profile change recomputes derived fields only for keys not in `user_overrides`.

### 4.2 BoardQuery (the canonical filter state; module 42403) [O]

```
{ q:"", exclude_q:"", country:[], location:[], remote:[], seniority:[],
  family:[], role_group:[], role:[], role_family_group:[],
  employment_type:[], industry:[], education_max:null, max_years:null,
  sponsorship:false, hide_clearance:false, require_stated:[],
  company:[], exclude_company:[], salary_min_minor:null,
  max_age_days:null (→90), status:null, sort:"match" }
```

Persisted keys (`kN`): location, exclude_q, country, remote, seniority, family, role_group, role, role_family_group, employment_type, industry, education_max, max_years, sponsorship, hide_clearance, require_stated, company, exclude_company, salary_min_minor, max_age_days. `q`, `status` and `sort` are session-only.
`require_stated` dims: `workplace, job_type, level, location, industry, salary, education, experience, date`. Constants: `MAX_AGE = 90`, `AGE_OPTIONS = [1,3,7,14,30,90]`, `PAGE_SIZE = 30`.

### 4.3 Job (list item from `/job-autopilot/jobs`, and detail `job`) [O]

| field | notes |
|---|---|
| `job_id` | id |
| `match_id` | null until the user interacts or it is scored |
| `match_status` | `null \| seen \| saved \| dismissed \| tailored \| applied` |
| `match_score` | 0..100; shown only if >0 and `match_passed !== false` |
| `match_passed` | bool (passed hard filters) |
| `match_exact` | `{location,workplace,level,role,job_type,industry,experience,education,sponsorship,clearance,salary: bool}` (agent `showJobs`) |
| `title` | |
| `company_name`, `company_domain` | the domain gives the favicon (`google.com/s2/favicons?sz=64/96/128&domain=`) and the gradient hash |
| `locations` | `[{raw, city, region?, country?, is_count?}]`; the first non-count entry is displayed, "+N" for more |
| `remote_mode` | `remote \| hybrid \| onsite \| unknown` |
| `salary_min_minor`, `salary_max_minor` | minor units (cents) |
| `salary_currency` | ISO 4217 |
| `salary_interval` | `year \| month \| week \| day \| hour` |
| `posted_at` | employer-published date (ISO or `YYYY-MM-DD`) |
| `posted_at_is_relative` | true if derived from "3 days ago" text, shown as "about …" |
| `first_seen_at` | when our crawler first saw it |
| `age_days` | fallback age |
| `seniority` | §4.4 |
| `years_min`, `years_max` | experience asked |
| `employment_type`, `employment_type_enriched` | `full_time, part_time, contract, internship, temporary` |
| `education_level` | `none, high_school, associate, bachelor, master, doctorate` |
| `industry` | slug |
| `offers_sponsorship` | true / false / null |
| `requires_work_auth`, `requires_clearance` | bool |
| `skills` | short list (cards) |
| `skills_required`, `skills_preferred` | detail |
| `jd_html`, `jd_text` | description |
| `extras` | `{section_name: string \| string[]}`, e.g. benefits |
| `apply_url` | the employer's form |
| `canonical_url` | the posting page |
| `ats_vendor` | e.g. `workday`, `greenhouse`, `sap_successfactors` |
| `enrich_status` | `pending \| in_progress \| done \| failed`; pending/in_progress = "not scored yet" |
| `tailored_at`, `tailored_resume_id`, `tracker_job_id` | |
| `application_id`, `application_status` | merged from Auto-Apply |

Public site adds [O, hiringnow.ai/jobs]: card label "Posted {age}" vs "Found {age}" (when the ATS publishes no time), "From {ATS name}", and the closed status ("a job leaves the list once the employer takes it down"). Methodology record: `title, employer, location, source, posted, first_seen, apply_url, status(open|closed)`, one record per posting, deduplicated across pages.

List response [O]: `data = {jobs: Job[], counts:{total, scored, saved, unseen, saved_total}}`.

### 4.4 Enums [O]

- seniority: `intern, entry, mid, senior, staff, principal, director, executive` (public site labels: Intern, Entry level, Mid level, Senior, Staff, Principal, Director, Executive)
- remote: `remote, hybrid, onsite`
- employment_type: `full_time, part_time, contract, internship, temporary`
- education: `none, high_school, associate, bachelor, master, doctorate`
- sort: `match, score, newest` (the JobSearchBar string set also has a "Salary" sort → add `salary` [I])
- match_status: `seen, saved, dismissed, tailored, applied`
- band: `excellent, strong, good, stretch`
- agent bucket: `none, few, some, many`

### 4.5 Facets [O]

`GET /job-autopilot/job-facets` → `data.facets = {remote:[{value,count}], seniority:[…], employment_type:[…], industry:[…], company:[…], country:[…], family:[…], education:[…]}` (counts optional). The `dims` param limits which facets are computed.

### 4.6 Role catalog, locations, chats

- Roles: see §3.8.
- Locations: see §3.3.
- Chat `{id, title, surface, created_at, last_message_at}`; messages are AI-SDK `UIMessage` with `parts` (tool parts are typed `tool-applyFilters` etc., with `output`).

### 4.7 Lane (not observed; proposed) [I]

```
Lane { id, user_id, name, enabled, min_band:"excellent"|"strong"|"good"|"stretch", min_score:int(90|78|65|0),
       roles:[], role_family_groups:[], locations:[], countries:[], salary_floor_minor, workplace:[], seniority:[],
       employment_type:[], exclude_companies:[], exclude_keywords:[], require_sponsorship:bool,
       auto_approve:{enabled, review_before_submit:bool}, created_at, updated_at, paused_at }
LaneMatch { lane_id, job_id, score, band, cleared:bool, matched_at }
ActivityEvent { id, user_id, lane_id?, job_id?, kind:"new_matches"|"new_match"|"near_misses"|"below_bar"|"lane_created"|"lane_updated"|"lane_paused"|"lane_resumed"|"lane_deleted"|"autopilot_paused"|"autopilot_resumed"|"resume_tailored"|"application_opened", payload, created_at }
```

---

## 5. API endpoints

Envelope [O]: the axios client returns the response body `{success:boolean, data, message?, statusCode?}`. The client treats `data.status === false` as a soft error. Auth header `token: <supabase access token>`. Base URL `NEXT_PUBLIC_MOBILE_API_URL` (api.resumeup.ai) or `/api`.

| Method | Path | Request | Response `data` | Status |
|---|---|---|---|---|
| GET | `/job-autopilot/settings` | — | `{onboarded, settings}` | [O] |
| PUT | `/job-autopilot/settings` | partial settings + `filters` diff | `{status?, message?, settings}` | [O] |
| GET | `/job-autopilot/roles` | — | `{categories:[…]}` | [O] |
| GET | `/job-autopilot/locations` | `limit=12`, `q` | `{countries[], localities[]}` (only places with live jobs) | [O] |
| GET | `/job-autopilot/jobs` | BoardQuery params (§6.1) | `{jobs, counts}`; 404 = not entitled | [O] |
| GET | `/job-autopilot/job-facets` | same params + `dims` | `{facets}` | [O] |
| GET | `/job-autopilot/job-detail` | `job_id`, `why=false` optional | `{job, why}` | [O] |
| POST | `/job-autopilot/match-status` | `{match_id, status}` | `{status?}` | [O] |
| POST | `/job-autopilot/job-status` | `{job_id, status}` | `{match_id, match_score}` | [O] |
| POST | `/job-autopilot/job-tailored` | `{job_id, tracker_job_id}` | — | [O] |
| POST | `/job-autopilot/job-applied` | `{job_id}` | — (also creates/updates the tracker entry [I]) | [O] |
| POST | `/job-tracker/create` | `{job_title, company_name, job_location, status:"saved", job_description, original_job_post_url, user_id, source_domain}` | `{job_id}` | [O] |
| GET | `/job-tracker/dashboard[/search]` | `user_id, page, page_size, status, search_text, location, min/max_saved_date` | tracker (other spec) | [O] |
| GET | `/autopilot-apply/applications/by-jobs` | `job_ids=csv (≤200)` | `{applications:{[job_id]:{application_id, application_status}}}` | [O] |
| POST | `/api/ai/chat` | stream; `{surface:"job-search", chatId, context:{jobsEntitled, jobSearchQuery}, messages}` | SSE UI-message stream with tool calls | [O] |
| GET/POST | `/api/ai/chats` | `surface=job-search&page&page_size` / `{surface, seedFirstMessage}` | `{chats}` / `{chat}` | [O] |
| GET | `/api/ai/chats/{id}/messages` | `limit=100, before_seq` | `{messages}` | [O] |
| PATCH/DELETE | `/api/ai/chats/{id}` | `{title, auto?}` | `{title}` | [O] |
| POST | `/job-autopilot/job-links` | `{url}` | `{job_id, status:"queued"\|"indexed"\|"unsupported"}` | [I] |
| POST | `/job-autopilot/career-pages` | `{url}` | `{id, status:"pending_review"}` | [I] |
| GET/POST/PATCH/DELETE | `/job-autopilot/lanes[/{id}]` | Lane | Lane / Lane[] | [I] |
| GET | `/job-autopilot/lanes/{id}/preview` | lane draft (POST body) | `{jobs:[{job, score, band, cleared}], would_match, below_bar, per_day:{low,high}}` | [I] |
| POST | `/job-autopilot/pause`, `/resume` | — | `{enabled}` | [I] |
| GET | `/job-autopilot/activity` | `filter=all\|matched\|skipped\|open, cursor` | `{events, next_cursor}` | [I] |
| GET | `/job-autopilot/status` | — | `{state:"running"\|"paused"\|"off", matched_today, last_matched_at, lanes_active, lanes_total}` | [I] |

---

## 6. Algorithms and constants

### 6.1 Query serialisation (`SV`) [O]

Build URLSearchParams in this order:
1. `include_counts=false` if offset > 0 or explicitly requested; `dims` if given.
2. `exclude_q` and `q` (trimmed, only if non-empty).
3. Repeated params for `country, location, remote, seniority, family, role_group, role, role_family_group, employment_type, industry, company, exclude_company`. `family` and `role_group` are sent empty when any `role`/`role_family_group` is set.
4. `education_max`, `max_years`, `sponsorship=true`, `hide_clearance=true`, repeated `require_stated`, `salary_min_minor`.
5. `max_age_days` (default 90), **`no_prefs=all`** (always), `status` (optional), `sort`, `limit`, `offset`.

`no_prefs=all` means the server must apply only the query, not re-apply saved preferences [I]. The blocklist still applies, because the copy says the blocklist "hides these companies everywhere, including matching".

### 6.2 Server filtering semantics [I, consistent with copy]

- Array dims are OR within a dim and AND across dims.
- A job with no value for a dim passes, unless the dim is in `require_stated`.
- `location`: matches locality/region/country tokens. Remote jobs pass location wherever they are based ("Remote roles qualify wherever they are based").
- `exclude_q`: drop if any word appears in the title or description. `q`: all words must appear (title/description/company).
- `education_max`: drop jobs whose `education_level` rank is greater than the user's.
- `max_years`: drop if `years_min > max_years`.
- `sponsorship=true`: keep only `offers_sponsorship === true`. `hide_clearance`: drop `requires_clearance`.
- `salary_min_minor`: annualise the job's max (or min) salary (hour×2080, day×260, week×52, month×12), convert to USD, compare with the floor. Unstated salary passes unless `salary` is in `require_stated`.
- `max_age_days`: compare against `posted_at ?? first_seen_at`. Undated jobs pass unless `date` is required.
- Settings-level hard rules always apply: `company_blocklist`, disabled work styles (`remote_ok` etc.: "Turning one off removes those jobs from matching entirely"), `hide_no_sponsorship` (drop `offers_sponsorship === false`), closed postings.
- Sort `match`: jobs matching every set filter with a stated value first (count of `match_exact` hits descending), then score descending, then newest. `score`: score descending. `newest`: `posted_at ?? first_seen_at` descending.

### 6.3 Settings → BoardQuery (`vb`) [O]

Start from defaults:
- role ← `roles`, role_family_group ← `role_family_groups`
- seniority ← `seniority_levels`
- location ← unique lower-cased tokens of `locations[].raw ?? value`, each split on ","
- remote ← work styles with `X_ok !== false` (all 3 or none → `[]`)
- max_age_days ← clamp(`max_job_age_days ?? 14`, 1, 90)
- industry ← dedupe(`industries`); exclude_company ← dedupe(`company_blocklist` names)

Then each persisted key present (with a valid type) in `settings.filters` overrides. Finally: role_group = family = [], status = null, sort = "match". If `filters.require_stated` is not an array, re-derive it from location presence: having a location adds `"location"` to `require_stated`.

BoardQuery diff (`P8`): compare the persisted keys. Arrays are compared sorted (location/role_group/family lower-cased), strings trimmed, `max_age_days` clamped. Return only the changed keys, or null.

Settings diff (`tJ`): every settings key whose JSON differs from the initial value, excluding read-only keys, plus `enabled:true, onboarding_step:"done"`.

### 6.4 Active filter count (`EJ`) [O]

Sum over persisted keys except the role keys. Arrays count their length; `max_age_days` counts 1 if <90; strings count 1 if non-empty; booleans count 1 if true; other non-null values count 1.

### 6.5 Clear all (`gC`) [O]

Reset every persisted key except the role keys to its default, set `max_age_days=90` and `q=""`. Roles are always kept.

### 6.6 Role floor [O]

The board never accepts a state with zero roles (it keeps the previous roles). Pickers block deselecting the last one. The agent is instructed the same way and reports `kept_roles`.

### 6.7 Match bands [O]

```
clamp(x) = min(100, max(0, round(x)))          // 120 → 100
band(s) = s>=90 ? "excellent" : s>=78 ? "strong" : s>=65 ? "good" : "stretch"
colors: excellent #0E8A5F, strong #4900FF, good #B26A00, stretch #8A8D93 (text stretch #5B5F6B)
soft bg: excellent #E2F6EE, strong #EDE8FF, good #FDF0DC, stretch #EDEEF1
card gradients: excellent #C9F0DF→#E2F6EE→#fff, strong #DCD2FF→#EDE8FF→#fff, good #FBE3BC→#FDF0DC→#fff, stretch #DFE2E8→#EDEEF1→#fff
```

### 6.8 When a score is shown [O]

- List/card: show only when `typeof match_score === "number"` AND finite AND `match_passed !== false` AND `match_score > 0`.
- Detail: if `why` exists, use `why.score` only when `why.passed` AND the job is not enriching (`enrich_status ∉ {pending,in_progress}`; a missing value counts as pending) AND `breakdown.points_available > 0`. Otherwise fall back to the list rule.

### 6.9 "Targeted" settings (`v`) [O]

True if any of role, role_family_group, family, role_group, location, country or seniority is non-empty. When untargeted, show ProfileSetupBanner and the dashboard strip title "Jobs".

### 6.10 Salary formatting (`oj`) [O]

```
- Returns null if both min and max are missing.
- Hourly: divide minor units by 100 and keep cents.
- Other intervals: round to whole currency units.
- Format with Intl currency (fallback: "1,234 USD").
- Range: "A – B"; otherwise whichever bound exists.
- Suffix by interval: /yr /mo /wk /day /hr.
```

The public site uses a compact "A$129K – A$153K/yr" form; use compact notation on cards [I].

### 6.11 Freshness / "posted X ago" (`nV`, `$r`) [O]

```
t = posted_at || first_seen_at
if t:
  days = floor((now - t)/86400000)
  if days == 0:
     if t is date-only "YYYY-MM-DD" → "Today"
     hours = floor((now - t)/3600000): <1 "Just now", 1 "1 hour ago", else "{h} hours ago"
  elif days == 1 → "Yesterday"
  else "{days} days ago", prefixed "about " if posted_at_is_relative
elif age_days != null: 0 → "Today", 1 → "Yesterday", n → "{n} days ago" (about … if relative)
else "recently"
Detail fact row: label "Posted" (value "d MMM yyyy", "about …" if relative) or "First seen" when only first_seen_at exists.
```

Public site variant: "Posted 3 h ago" vs "Found 24 min ago" [O]. Quick filter "Last 6 hours" exists publicly. Add `max_age_hours` [I].

Location line (`j$`): "Remote" if `remote_mode==="remote"`; else the first non-count location's `raw||city` + " +{n-1}"; else null. Meta join: non-empty parts joined with " · ".

### 6.12 Company visuals [O]

- Logo: Google favicon service by domain; on error, a two-letter initials tile.
- Card gradient: FNV-1a 32-bit hash of the lower-cased `company_domain || company_name`. Hue = `[38,66,175,196,215,240,264,288,312,332][h % 10]`. Saturation/lightness pair = `[{from:[66,93],via:[58,96]},{from:[48,90],via:[42,95]},{from:[34,95],via:[30,97]},{from:[80,96],via:[70,98]}][(h>>>8) % 4]`.
  - Gradient: `linear-gradient(to bottom right, hsl(H from.s% from.l%), hsl(H via.s% via.l%) 45%, #fff)`.
  - Border: `hsl(H 45% 84%)`.

### 6.13 Match score algorithm (server) — [I], grounded in the methodology and UI copy

Observed constraints:
1. Hard rules run before scoring. A job failing them is "not scored at all; it never reaches your list" (methodology). The UI also shows unscored or failed jobs ("This job is outside what you asked for", `match_passed=false`). So keep failed jobs out of the default feed; show them only via search or the agent, without a score.
2. There are four components: **Skills** ("the posting's must-haves against yours", synonym-aware), **Experience** ("level and years against what the role asks"), **Location** ("where the job is against where you will work", plus the remote preference), **Preferences** ("role type, salary floor, company size where known").
3. "Skills carry the most weight of anything here."
4. "Jobs in these roles score highest. Related roles still appear, ranked lower."
5. "Roles one level either side still match."
6. "Jobs stating no location still appear, ranked lower."
7. A factor the employer did not state, *when the user set a preference for it*, scores 0/max ("A job that publishes the detail and matches will always rank above one that says nothing"). A factor with no user preference is "Not counted" and is removed from both earned and available points. `score = round(100 × earned / available)`; if `available == 0` there is no score.
8. The output is a points breakdown (`points_available`) and a band.

Proposed scoring (points; the max is counted only when it applies):

| Factor | Max | Earned |
|---|---|---|
| Skills | 40 | `40 × coverage`, where coverage = (Σ matched required skills × 1.0 + matched preferred × 0.5) / (required × 1.0 + preferred × 0.5). Match after normalisation (lower-case, alias table such as js↔javascript, k8s↔kubernetes, plus embedding similarity ≥0.85). User skill set = `profile_skills` ∪ (resume skills if `use_profile_skills`). If the posting lists no skills → treat as unstated |
| Role | 20 | exact role id 20; same group 14; same category 8; unclassified job 0 (unstated) |
| Experience / level | 15 | seniority equal 15; ±1 level 9; otherwise 0. Years: if `years_min` ≤ the user's years +1 → full, ≤ +3 → half |
| Location / work style | 15 | remote job + remote_ok, or locality in the user's locations = 15; same country only 8; no location stated = 0 (unstated, "ranked lower") |
| Salary | 5 | applies only if a floor is set: max ≥ floor → 5; within 10% → 2; unstated → 0 |
| Freshness | 5 | ≤1 d 5, ≤3 d 4, ≤7 d 3, ≤14 d 2, else 1 |

Bands as in §6.7. Optional LLM rerank of the top 50 per user (adjust ±10) with a written rationale for `why` [I]. Store `breakdown.factors[]` for the WhyMatchedPanel.

Data-quality checks (MatchFilterList): "Enough detail in posting" = JD ≥ 400 chars and ≥3 extracted skills. "Skill overlap" = at least one skill matched.

### 6.14 Agent suggestion generator (`aa`) [O]

Take the first 6 names from (roles + groups) via the catalog, keep the 2 shortest; place = first settings location label (2 letters → country name); level = first seniority ("entry" → "Entry-level"); skills = first 2 `profile_skills` (title-cased, or upper-cased if ≤3 chars).

If a role exists:
1. "{role} roles in {place} posted this week", or "Remote {role} roles posted this week" without a place
2. "{Level} {role2 ?? role} jobs that list the pay"

Else:
1. "Jobs in {place} posted this week" / "Remote jobs posted this week"
2. "Entry-level jobs that list the pay"

Third suggestion: "Remote roles using {s1} and {s2}" / "Remote roles using {s1}" / "Hybrid {role} roles near {place}" / "Full-time only, hybrid or on-site, no contract roles".

Placeholder: "e.g. {role} roles in {place ?? Hyderabad}" or "e.g. junior developer roles in {place ?? Pune}". Use neutral defaults in the rebuild [I].

### 6.15 Misc constants [O]

- Toast undo window: 10 s.
- Filter auto-save debounce: 800 ms; retries ×3 at 5/10/15 s.
- Location debounce: 250 ms; max query 80 chars.
- Tab counts cache: 60 s.
- Post-download entitlement cache: 5 min.
- Agent dock width: clamp 340–520 px (32% of container).
- Skills shown: 12. Card skills: 3. Agent leading jobs: 3. Digest: top 10 daily, local morning.

---

## 7. Ingestion (to build the index) — methodology [O] + implementation [I]

Observed claims:
- 247,000+ career sites on 65+ ATSs, "checked every 5 minutes, around the clock". The public jobs page refines this: "busy career sites every 5 to 15 minutes and quieter ones every few hours".
- About 50,000 new postings a day.
- Sources: ATS-hosted boards (most of the index), employer sites outside any ATS ("added by our team", read page by page), and pages job seekers add ("once it is verified, it is monitored for everyone"; verified by a person, which rejects job boards, recruiters and duplicates, and tells the user either way).
- Nothing comes from job boards or aggregators.
- One record per posting, deduplicated across pages, holding `first_seen` time. Changed postings are updated; vanished ones are marked **closed** and never matched or applied to.
- A new posting is "matched and ready to apply within minutes".
- ATS named: Greenhouse, Workday, Lever, Ashby, SmartRecruiters, Taleo, SAP SuccessFactors, Teamtailor, Phenom, Jobvite, Personio, Pinpoint. The add-link card supports Workday, Greenhouse, Lever and Ashby URLs.

Ingester design [I]:
- **Company registry**: `career_site {id, company_name, domain, ats_vendor, board_token/url, tier:busy|normal|quiet, last_fetch_at, etag, status}`.
- **Fetch scheduler**: busy sites every 5 min, normal every 15 min, quiet every 3 h (adaptive: promote a site when its postings change). Per-vendor rate limits; conditional GETs.
- **Public JSON endpoints** per vendor (no auth):
  - Greenhouse: `https://boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true`
  - Lever: `https://api.lever.co/v0/postings/{company}?mode=json`
  - Ashby: `https://api.ashbyhq.com/posting-api/job-board/{name}?includeCompensation=true`
  - SmartRecruiters: `https://api.smartrecruiters.com/v1/companies/{id}/postings` (+ `/{postingId}`)
  - Workday: `POST https://{tenant}.wd{N}.myworkdayjobs.com/wday/cxs/{tenant}/{site}/jobs {limit:20, offset, searchText:""}` + `GET …/job/{path}`
  - Workable: `https://apply.workable.com/api/v3/accounts/{name}/jobs`
  - Recruitee: `https://{company}.recruitee.com/api/offers/`
  - Teamtailor: `https://{company}.teamtailor.com/jobs.json` or RSS
  - Personio: `https://{company}.jobs.personio.de/xml`
  - Pinpoint: `https://{company}.pinpointhq.com/postings.json`
  - BambooHR: `https://{company}.bamboohr.com/careers/list`
  - Jobvite / SuccessFactors / Taleo / iCIMS / Phenom: HTML or sitemap readers
  - Rippling, Breezy, JazzHR: public JSON or HTML
- **Normalise** into the Job record (§4.3): `ats_vendor`, `external_id`, `canonical_url`, `apply_url`, `posted_at` (`posted_at_is_relative` when parsed from "x days ago"), `first_seen_at`, `last_seen_at`, `status`. Dedupe key = hash(company domain + normalised title + normalised location) plus the external id.
- **Enrichment queue** (`enrich_status` pending → in_progress → done): an LLM or rules extract seniority, years_min/max, employment_type, education_level, industry, remote_mode, locations (geocoded to locality/region/country tokens), salary (min/max/currency/interval), sponsorship (true/false/null from phrases), work-auth and clearance flags, skills_required/preferred, role classification to `CC-GG-RR` (null = unclassified), and `extras` sections. Recognised fields are removed from the JD; the rest stays.
- **Closing**: a posting missing from 2 consecutive successful fetches → `status=closed`, `closed_at`.
- **Matching trigger**: on enrich done, score against all active users and lanes whose hard rules pass. Write `matches` rows; emit activity events and instant alerts for score ≥ `alert_threshold` (80).
- **Locations endpoint** returns only places with ≥1 open job (from the location index). The roles catalog is static seed data (O*NET-like taxonomy) with live job counts used by `roleAvailability`.

---

## 8. Plan gating

Observed (pricing page + code):

| Feature | Free | Pro $29 | Autopilot $49 | Autopilot Max $99 |
|---|---|---|---|---|
| Job matches + match score | yes | yes | yes | yes |
| Search profiles (lanes) | — (1 implied) | 1 | up to 3 | up to 10 |
| Auto-applies | 10 one-time | 100/mo | 300/mo (~10/day) | 1,000/mo (~33/day) |
| Approve in advance by rules | — | — | yes | yes |
| Queue priority / instant alerts | — | — | priority + instant alerts | highest priority + priority support |
| Job search agent | surface is free of credits [O]; visibility allow-listed by agency [O] | | | |

In code: the board requires the `job_autopilot` menu item; a 404 from `/job-autopilot/jobs` shows the "not available" state. Auto-Apply requires `apply_agent`. Quota copy: "{remaining} of {limit} auto-applies left this month on {plan}, plus {n} top-ups" (apply spec).

**Rebuild**: a single top tier: 10 lanes, all filters, the agent, the digest, instant alerts (`alert_threshold` 80), and auto-approve rules all enabled. Keep the lane limit as config (`MAX_LANES = 10`) so tiers can return later.

---

## 9. Design tokens [O]

- Brand (HiringNow theme): `--brand-primary: 11,74,69`; platform default `73,0,255`.
- Autopilot neutrals: `--autopilot-bg 247,247,250`, `border 231,231,236`, `border-strong 216,216,224`, `primary-text 16,16,17`, `body-text 43,43,44`, `secondary-text 96,98,102`, `muted-text 138,141,147`, `secondary 248,248,248`, `tertiary 245,245,244`, `tint 237,232,255` (HiringNow `231,237,236`), `tint-soft 246,243,255` (HiringNow `243,246,246`).
- Status: ok `#0E8A5F`/`#E2F6EE`; warn `#973C00`/`#E17100`/`#FFFBEB`; err `#C7304A`/`#FCE8EC`; info `#0056FF`/`#E4EDFF`; pause `#5B5F6B`/`#EDEEF1`; you `#18181B`.
- Shadows: ap-1 `0 1px 2px rgb(16 16 17/.06)`; ap-2 `0 2px 8px /.06, 0 1px 2px /.04`; ap-3 `0 12px 32px /.10, 0 2px 6px /.05`.
- Type: see §3.13. Focus ring: 2 px outline, offset 2, brand colour.

---

## 10. Open questions and gaps

1. **Lane, Activity and control-room code is absent**. Endpoints, the lane schema, preview math ("≈ N a day" ranges), near-miss thresholds and band→bar mapping are all [I]. Should we ship lanes as described, or keep the shipped single-preferences model and add lanes as saved board queries with a `min_score`?
2. **Score algorithm weights are not in the client**. Only the bands (90/78/65), the four components and the treatment of unstated factors are known. Our weights in §6.13 need tuning against real postings.
3. The **`why` object** is only partially observed (`passed`, `score`, `breakdown.points_available`). The WhyMatchedPanel code is missing, so the factor list shape is our proposal.
4. **Sort "match"**: exactly how "exact filter hits first" is ordered server-side is unknown.
5. The salary filter and Source (ATS) filter UI exist only as strings; `HOURS_PER_YEAR` is assumed to be 2080.
6. `counts.scored/unseen/saved_total` semantics and the "New" badge rule are not wired in the shipped UI.
7. The agent's server prompt, the `explainJob`/`roleAvailability` argument shapes, and `resolveFilters` arguments (probably `{text}` or `{roles[], places[], companies[], industries[], pay}`) are unobserved.
8. `digest_wave`, `last_filters` and `alert_threshold` usage (instant alerts channel: email/push?) is unknown.
9. Taxonomy source for the `CC-GG-RR` role catalog (≈ categories → groups → roles) is unknown. We need to build or license one (O*NET SOC-based suggested).
10. Location token format (`value` of countries vs localities, e.g. "us" vs "san francisco, ca") is unknown. We must define it (suggest `iso2` for countries, `city|region|iso2` slug for localities).
11. Whether failed-filter jobs ever appear in the default feed (the methodology says no; the UI has "Not a match" and outside-filters copy) is unresolved. We propose: hidden by default, visible via search or the agent.
12. Pause/resume of autopilot (`enabled`) and its effect on matching versus the feed is not observed in shipped code.
