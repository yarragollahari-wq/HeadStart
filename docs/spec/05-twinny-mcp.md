# 05 — Twinny (AI career twin) and MCP Server

Build spec for two areas of the HiringNow / ResumeUp logged-in app:

1. **Twinny**: the user's AI career twin. It has a public link where recruiters and AI hiring agents chat with an AI version of the candidate, plus an owner workbench for training it.
2. **MCP Server screen**: Account Settings → MCP Server, which connects Claude, ChatGPT, Cursor and VS Code to the user's resumes.

Sources: `docs/recon/strings/*.txt` (lingo dictionary), `docs/recon/chunks/*.js` (minified bundles), `docs/recon/css/*.css`, and the public marketing pages resumeup.ai/twinny and resumeup.ai/mcp (read-only).

Legend: **[observed]** means seen directly in bundle code or the string dictionary. **[inferred]** means deduced from naming, copy or behaviour; verify it before treating it as fact.

Brand note: the code hard-codes "ResumeUp" in several strings ("Used by ResumeUp", "We couldn't reach ResumeUp…", "sign in to ResumeUp", MCP server key `resumeup`, localStorage prefix `resumeup.`). The rebuild must replace every one of these with our brand name, using a brand config value. The product is named "Twinny"; the rebuild should make that name configurable too.

---

## 0. Where the code lives (for engineers re-checking)

| Area | Bundle | Notes |
|---|---|---|
| Twin API client (all `/api/twin…` calls) | `5177-*.js` module `32285` (duplicated in `resume-builder` page chunk) | **[observed]** full client, quoted in §4 |
| Sidebar badge and "New" pill | `5177-*.js` modules `4291`, `8194`, sidebar `14` | **[observed]** |
| `/dashboard/twinny` page, MyTwin header, LinkEditor, Readiness, SetupChecklist, ShareStrip, TwinSetup, ConversationsPanel | `app_[locale]_dashboard_twinny_page-*.js` | **[observed]** |
| InstructionsPanel (Customize + Hiring details), PublishDialog, TwinChat, StoryFlow/Interview, StoryIntro/StoryExample, SourcesList, InboxPanel, KnowledgePanel/AddKnowledge, StoryTargets, TryTwinny, timeAgo | `36651-*.js` | **[observed]** |
| TwinWelcome ("What is Twinny?" 6-screen explainer), analytics helper | `73883-*.js` | **[observed]** |
| Profile-page Twinny rail, auto-build, TwinnyEmails, McpServerScreen | `app_[locale]_dashboard_[tab]_page-*.js` | **[observed]** |
| TwinLaunch modal, dashboard Twinny tool card | `app_[locale]_dashboard_page-*.js`, `36269-*.js` | **[observed]** |
| TwinShareNudge, TwinnyPreviewCard (resume builder) | `app_[locale]_resume-builder_[resumeId]_page-*.js` | **[observed]** |
| **Public pages** (TwinPublicPage, TwinChatPage, TwinProfilePage, ProfileSections, shared, TwinUnavailable), WelcomeFlow, onboarding/ResumeStep+ReviewStep, FinishReveal, TwinSoFarPanel, PreviewTwin, StoriesPanel, TwinIntro, TwinnyStatusCard, TwinnyView | **not in captured bundles** | Strings only. Their behaviour below is reconstructed from copy and marked [inferred]. |

---

## 1. Overview

### 1.1 Concept [observed: copy]
- Twinny is "an AI version of you" / "a resume reimagined". Recruiters and AI hiring agents ask it about your work through one link and get answers "in your words, any time".
- It learns from three inputs:
  - the user's **resume/profile**;
  - **stories**: short guided interviews about one role or project;
  - **knowledge**: uploaded files, written notes and links/whole websites.
- It "never guesses" and "only says what you've told it". A question it can't answer is saved to the owner's **inbox** ("To answer"). The owner answers once and "Twinny uses it from now on".
- Hiring details (pay, notice period, work permit, relocation) are shared only if the owner chooses **Share** for each one. Otherwise Twinny says the candidate prefers to talk directly, and passes the question on.
- "Your email and phone number are never shared." Uploaded files: "Email addresses and phone numbers are left out."
- Draft vs Live: "Only you can talk to Twinny until you publish it." The owner can publish and unpublish at any time.
- Every public chat is logged as a **Conversation** that the owner can read.

### 1.2 Twin lifecycle (status enum) [observed]
`twin.status ∈ { "draft", "interviewing", "ready", "published" }`
- `null`, `draft` or `interviewing`: not built. `/dashboard/twinny` shows the **TwinSetup** build screen. The nudge state is `build`.
- `ready`: built but not public (Draft badge). The nudge state is `publish`.
- `published`: live (Live badge, green dot). The nudge state is `share`.
- Other fields: `published_at` (truthy means it has been published before) and `updating` (true while the twin re-learns after profile edits).
- Helpers in code [observed]:
  - `isBuilt = status ∈ {ready, published}`
  - `hasBeenPublished = isBuilt && (status === "published" || !!published_at)`

### 1.3 Architecture [observed]
- The browser calls **Next.js route handlers** at `/api/twin{path}` (same origin). These proxy to the ResumeUp backend; `/api/twin/{path}` probably maps to `api.resumeup.ai/twin/{path}` [inferred].
- The response envelope is `{ success: boolean, data?: any, message?: string, statusCode?: number }`.
- The MCP connection endpoints use the general API client (axios-like, module `16045`) against the main API base (`/mcp-connection`). They do not go through `/api/twin`.
- Twin chat uses **assistant-ui** (`@assistant-ui/react`), with `useChatRuntime` and `AssistantChatTransport` over the **Vercel AI SDK v5 UI-message stream** (see §4.6).
- Markdown in answers is rendered with react-markdown and remark-gfm, in a prose style.
- Analytics: PostHog `capture(event, {feature:"twinny", ...})` (see §7.12).

---

## 2. Routes and screens

### 2.1 Route map

| Route | Who | Purpose |
|---|---|---|
| `/{locale?}/dashboard/twinny` | owner | Twinny workbench. **[observed]** Gated by `menu_json` item `id === "twin"`; if it is missing, `router.replace('/dashboard')`. |
| `/{locale?}/dashboard/twinny?tab=knowledge\|stories\|customize\|behavior\|instructions\|hiring\|preview\|conversations` | owner | Deep-link tabs. **[observed]** `stories→knowledge`; `behavior`/`instructions→customize`; `preview` opens the Try modal. |
| `/dashboard/twinny?tab=knowledge` plus KnowledgePanel `?tab=stories` / `?tab=inbox` | owner | Opens the Stories or To answer group. **[observed]** |
| `/dashboard/twinny?story=1` or `?story=<target>` | owner | Opens the Story dialog (target = a story target id). The param is removed from the URL afterwards. **[observed]** |
| `/dashboard/twinny?from=download\|share` | owner | Sets the eyebrow on the TwinSetup intro modal: "Your resume is ready. Now let it talk." / "Want a link that answers back?" **[observed]** |
| `/dashboard/profile` | owner | Profile page. It has a Twinny **rail** (sidebar card) and a **Hiring details** section; the twin is auto-built and auto-published from the profile (§2.9). `?view=twinny` redirects to `/dashboard/twinny`. `?from=twin` suppresses the profile-import modal. **[observed]** |
| `/dashboard/{tab}?tab=mcp-server` (Account Settings) | owner | MCP Server screen (§3). Settings tab id `mcp-server`, shown if `menu_json` has `mcp_server`. **[observed]** |
| Account Settings `?tab=twinny-emails` | owner | Twinny email preferences, shown if `menu_json` has `twin`. **[observed]** |
| `/{locale?}/twinny/{slug}` | public | Public Twinny page and chat. **[observed]** link builder. On the main ResumeUp host (`app.resumeup.ai`) the link becomes `https://resumeup.ai/twinny/{slug}`; on agency hosts it is `${origin}${localePrefix}/twinny/${slug}`. |

Public link builder [observed]:
```js
function twinLink(slug, origin, localePrefix = "") {
  const host = origin.replace(/^https?:\/\//, "").toLowerCase().replace(/:\d+$/, "");
  return MAIN_APP_HOSTS.has(host)           // {"app.resumeup.ai"}
    ? `https://resumeup.ai/twinny/${slug}`
    : `${origin}${localePrefix}/twinny/${slug}`;
}
```
Rebuild: always use `${publicOrigin}/twinny/${slug}`, with a configurable public origin.

Locale prefix [observed]: supported locales are `de,en,es,fr,it,ja,ko,pt,zh`. The prefix is `""` for `en`, otherwise `/{locale}`.

### 2.2 Dashboard navigation entry [observed]
- The sidebar item "Twinny" (code `twin`) navigates to `/dashboard/twinny`.
- **Badge**: a brand-coloured pill showing the number of open questions.
  - Source: `GET /me/questions/count`. It is fetched on mount and on window `focus`, throttled to once per 60 s.
  - The page also pushes updates via `window.dispatchEvent(new CustomEvent("twin:inbox", {detail: count}))`.
- **"New" pill** (menuHighlight): a small uppercase "New" pill with a pulsing dot. It shows when the badge is 0 and the user is not on the Twinny page.
- Copy: page header "Train Twinny" (older variant: "Train your twin"), subtitle "Teach it what it should know and how it should answer, then share its link."
- Page load error state:
  - Heading "This page couldn't load".
  - Body "Check your connection and try again."
  - Button "Try again".
  - This shows when `getUserDetails()` (the menu fetch) fails.

### 2.3 `/dashboard/twinny` — top-level state machine [observed]
1. `GET /me`. While `twin === undefined`, show 2 skeleton blocks (150 px and 360 px).
2. If the fetch errors and there is no twin, show the error alert (`twin.message || "Couldn't load Twinny."`).
3. If `twin === null` or status ∉ {ready, published}, show **TwinSetup** (§2.4). Fire `twin_setup_viewed`.
4. Otherwise show **MyTwin**:
   - Header (§2.5)
   - SetupChecklist (§2.6)
   - Tabs: **Knowledge | Customize | Hiring details | Conversations**
   - Modals: TwinWelcome, StoryDialog, TryTwinny, PublishDialog
5. Re-fetch `/me` on window focus, throttled to once per 60 s. Every `/me` load dispatches the `twin:inbox` event with `counts.open_questions`.
6. Tabs are lazily mounted: a tab mounts on first visit and stays mounted, using `hidden`.
   - The Knowledge tab badge shows `counts.open_questions` (brand tone).
   - The Conversations tab badge shows `counts.conversations` (neutral tone).
   - ARIA: `role=tablist` labelled "Twinny"; tab ids `twin-tab-{key}`; panels `twin-panel-{key}`.

### 2.4 TwinSetup (build screen) [observed]
**Layout**
- A blurred, non-interactive skeleton of the workbench sits behind the content (header card, 4 checklist lines, tab strip, a 280 px panel).
- On top of it, the **TwinWelcome** modal (variant `intro`) opens automatically. Its `action` slot holds the build controls below.
- If the modal is closed, a centred card appears over the blur:
  - Lock icon.
  - Heading "Build Twinny to open this".
  - Body "A resume reimagined. Recruiters and AI hiring agents ask it about your work." (older copy: "An AI version of you that recruiters and AI hiring agents can talk to.")
  - Button "Get started →", which reopens the modal.

**Data**
- `GET /onboarding` → `onboarding = { profile_ready: boolean, profile?: { role?: string, roles?: number, projects?: number, schools?: number, skills?: number }, step?: string }`.
- A load error shows an alert plus "Try again".

**Action slot states**
- **Loading**: a 40×192 px pulse placeholder.
- **Profile ready** (`profile_ready && !forceUpload`):
  - The line "Learns from your profile:" followed by a dot-separated list: `role` (string), "N roles"/"1 role", "N projects"/"1 project", "N schools"/"1 school", "N skills"/"1 skill" (zero counts omitted).
  - Primary button "Build my Twinny →".
  - Under it, either the error alert, or the note "🛡 Ready in about half a minute. It only says what your profile says."
- **No profile**:
  - Primary button "⬆ Upload your resume", which opens a file picker (`.pdf,.docx`). The button also accepts drag-and-drop and shows a ring while dragging over.
  - Note: "PDF, DOCX or LinkedIn PDF. No resume? [Fill in your profile instead]". The link fires `twin_profile_instead` and goes to `/dashboard/profile?from=twin`.
  - Older copy variants: "Add your resume to build Twinny", "PDF or DOCX, or drop it here. A LinkedIn PDF works too.", "It also fills your ResumeUp profile, so your next resume takes seconds."
- **Reading resume** (upload path): progress card "Step {n} of 4 · About a minute. You can keep this open."
  - Step texts: "Uploading your resume" → "Reading your resume" → "Filling your profile" → "Building your Twinny".
  - The step index maps from server status messages: `{"Uploading your resume":0, "Building your profile":2}`, else 1.
  - The card title shows the latest status message from the stream.
- **Building**: progress card. Its title cycles by elapsed time:
  - 0 s "Building your Twinny"
  - 5 s "Picking out what you've done"
  - 14 s "Writing Twinny's introduction"
  - After an upload it shows as step 4 of 4; otherwise as a single step with no "Step" label.

**Progress bar algorithm** [observed]: `sub = min(0.92, 1 - exp(-elapsedSec/8))`, updated every 200 ms. `percent = round((stepIndex + sub)/total*100)`.

**Resume validation** [observed]: extension must be `pdf` or `docx`. Errors:
- size 0: "The selected file is empty. Please upload a valid file."
- over 2 MB: "Please upload a file smaller than 2MB."
- wrong extension: "Please upload .pdf or .docx file formats only."

**Upload pipeline** [observed]
1. Upload the file to the existing resume uploader: `POST {API}/resume/upload-file` (multipart `file`, `user_id`) → `data.upload_id`. On failure: "We couldn't upload that file. Try again, or pick another."
2. Status line "Opening your resume". Wait for upload processing (helper `eu.T(upload_id,{signal})` → `{completed, failed}`; its internals are not captured).
   - If failed: "We couldn't open that file. Try a different PDF or DOCX."
   - If not completed: "The upload is taking longer than usual. Try again."
3. `POST /api/profile/import/stream`
   - Headers: `token: <supabase access_token>`, JSON body `{upload_id}`.
   - Response is SSE (`data: {...}\n\n`). Event types: `status`/`verifying` `{message}` (update the step line), `done`, `error {message}`.
   - Overall timeout 180 s: "Reading your resume took too long. Try again."
   - If the stream ends without done: "The connection dropped before we finished reading your resume."
4. `POST /api/twin/build` → `{build}`. On success, call `onBuilt()` → `twin_built` → re-fetch `/me`.

**Build error handling**: for status codes 409/422/502 show the server message, else "Twinny couldn't be built just now. Please try again." A 422 also sets `forceUpload=true`, which switches to the upload UI. Other errors reload `/onboarding`.

### 2.5 MyTwin header card [observed]
A gradient card (brand tint → white).

**Left side**
- Avatar circle with the first letter of `display_name` (fallback "T"). A status dot sits on it: green when published, grey otherwise.
- Title "{name}'s Twinny" (fallback "Your Twinny"). The name is normalised: an ALL-CAPS name becomes Title Case (§7.9).
- Badge "Live" (emerald) or "Draft" (grey).

**Subtitle**
- Draft: "Only you can talk to Twinny until you publish it. · What's Twinny?" The link opens TwinWelcome (variant `built`; `gotIt` when the checklist is complete).
- Live: the link without protocol, then:
  - Copy icon button. It writes the URL to the clipboard, fires `twin_link_copied {placement:"header"}`, shows a check for 1.6 s, and on failure toasts "Couldn't copy the link".
  - Pencil icon "Change link", which opens **LinkEditor** inline in place of the link (§2.5.1).
  - "· What's Twinny?"

**Right-side buttons**
- Draft: "💬 Try your Twinny" (secondary), "Publish" (primary).
- Live:
  - "Unpublish" (ghost; "Unpublishing…" while busy). Calls `POST /me/unpublish`, toasts "Twinny is offline", fires `twin_unpublished`. On error: "Couldn't take it offline. Try again."
  - "💬 Try your Twinny".
  - "Open page ↗" (primary), which runs `window.open(link,'_blank','noopener')`.
- Older copy variants: "Copy link", "Open", "Preview your twin", "Preview Twinny", "How to train", "Questions waiting", "Why Twinny?"

**ShareStrip** (live only, footer of the header)
- Text: "**Share your link wherever you apply.** Questions it can't answer come back to you."
- Button "in Share on LinkedIn". It fires `twin_share_linkedin` and opens `https://www.linkedin.com/feed/?shareActive=true&text=` with this exact prefilled text [observed]:

```
My resume can only say so much, so I made it answer back.

Meet my Twinny: an AI version of me, trained on my resume and my own stories. Ask it about my projects, the results, or how I work, and it answers right away, in my words. If it doesn't know something, it says so and passes the question to me.

Ask it anything: {link}
```

#### 2.5.1 LinkEditor (change slug) [observed]
- Inline form, max width 560 px.
- Input group: a prefix showing the link base (the link without protocol, minus the slug) with a link icon, then the slug input (`aria-label "Twinny link"`, maxLength 48, autofocus with text selected), then a status icon (spinner / green check / red x).
- Buttons: "Save" ("Saving" while busy; disabled unless the slug is valid and free) and "Cancel". Esc cancels.
- **Normalisation on input**: `value.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+/,"").slice(0,48)`. Trailing hyphens are stripped before checking or saving.
- **Availability check**: debounced 400 ms. `GET /me/slug?slug=` → `{slug, available: boolean, reason?: "taken"|"reserved"|"invalid"}`. The result is ignored if it is stale (request counter) or `slug ≠ current value`.
- **Status line** (aria-live):
  - default: "Your current link stops working once you save a new one."
  - checking: "Checking if it's free…"
  - taken: "Taken by someone else" (red)
  - reserved: "Used by ResumeUp" (red; rebuild: "Reserved")
  - invalid: "3 to 48 letters, numbers or hyphens" (red)
  - free: "It's yours to take. Your current link stops working once you save." (green)
  - request error: message or "Couldn't check that link."
- **Save**: `PATCH /me/slug {slug}` → `{twin}`, fires `twin_link_changed {placement:"header"}`. On error show the message or "Couldn't change the link. Try again." and re-check.
- **Slug rules**:
  - [observed] 3–48 chars of `[a-z0-9-]`, unique, a reserved list exists.
  - [inferred] no leading or trailing hyphen.
  - [inferred] The old slug stops working at once, with no redirect.
  - [inferred] The default slug is generated from the display name, like `jessica-park`, plus a suffix on collision.
- **Visibility of the editor**: only shown while **published** (the pencil sits next to the live link).

### 2.6 SetupChecklist and Readiness [observed]
**Steps and weights**

| key | weight | done when |
|---|---|---|
| `resume` | 25 | always true once the twin is built |
| `knowledge` | 25 | any source exists, or any fact with `origin === "owner"` or `added === true` (checked after the Knowledge panel loads its sources and facts) |
| `hiring` | 15 | `isHiringDone(persona)`, see §7.2 |
| `preview` | 15 | the user has opened "Try your Twinny" at least once (localStorage `resumeup.twin-previewed.{userId}="1"`) |
| `publish` | 20 | `status === "published"` |

- `percent = Σ weight of done steps`.
- `next` = the first step that is not done.
- When every step is done, the checklist is not rendered.
- Fire `twin_setup_step_done {step}` when a step flips to done.

**UI**
- Collapsible section (`aria-label "Set up Twinny"`).
- Header row: "Set up Twinny", then "{doneCount} of 5 done". When collapsed, add "Next: {title of next}".
- A 180 px **Readiness** progressbar (`aria-label "How ready Twinny is"`, h-1.5, brand fill, 700 ms width transition).
- A chevron.
- Collapsed state is persisted per user in localStorage `resumeup.twin-setup.{userId}` as `{collapsed: boolean}`.

Each step row:
- Numbered circle: filled brand with a check when done, a brand ring when it is next, grey ring otherwise.
- Title, then the time estimate if not done.
- Expands as an accordion. Only one step is open at a time; the default is `next`.
- The expanded body text is followed by an action button.

| key | title | body | time | action |
|---|---|---|---|---|
| resume | Twinny learned your experience | It already answers questions about your work. | — | — |
| knowledge | Add what your resume leaves out | Tell a story: pick one role, answer a few questions, and Twinny learns how you'd tell it. Files, notes and links work too. | 5 min | Tell a story |
| hiring | Answer what recruiters ask first | Pay, notice period, work permit and relocation. For each, choose whether Twinny shares it or asks them to talk to you. | 2 min | Add hiring details |
| preview | Try it like a recruiter | Ask it hard questions. If an answer sounds off, fix it in Customize. | 3 min | Try your Twinny |
| publish | Publish and share your link | Anyone with the link can ask. Questions it can't answer come to you. | 1 min | Publish |

**Action handlers**
- knowledge: open the Story dialog (latest role).
- hiring: switch to the Hiring tab and smooth-scroll to the tabs.
- preview: open Try.
- publish: open the PublishDialog.
- Each action fires `twin_checklist_step_clicked {step}`.

**Highlight**: after the twin is first built, or after "Got it/Start" in TwinWelcome, the checklist un-collapses, opens `next`, and pulses a brand border for 1.6 s. TwinWelcome scrolls to it after 250 ms.

### 2.7 Knowledge tab (KnowledgePanel and AddKnowledge) [observed]
**Header**
- Title "What Twinny knows".
- Subtitle "The more you add, the more Twinny answers like you."
- Right side: the popover menu button "+ Add knowledge ▾" (w-300, `role=menu`) with 4 items:

| way | title | detail |
|---|---|---|
| upload | Upload files | PDF, Word, slides or images |
| write | Write a note | Projects and answers in your words |
| url | Add a link | Portfolio, articles or a whole site |
| story | Tell your story (or "Continue your story" if a story is in progress) | A short guided interview, with a › chevron |

- **story**: if a story is in progress, resume it (`onStory(target)`); otherwise open the Stories group and scroll to it.

**Accordion groups** (only one open at a time)
- Header: icon tile, title, count badge, summary line, chevron.
- Ids: `group-answer|files|notes|links|stories|resume` (`-header`/`-body`).
- Order:
  1. **To answer** (urgent brand tone)
     - Summary: "Questions Twinny couldn't answer, and ones you skipped". Count = visitor questions + skipped interview questions.
     - Hidden when there are no open questions at all.
     - Contains two **InboxPanel** lists: visitors (heading "People asked · N" when both lists exist) and interview (heading "You skipped · N").
  2. **Files**
     - Summary "PDF, Word, slides or images", plus a "Reading N" chip while sources are pending.
     - Empty: "No files yet. Upload a portfolio, a case study or a deck." with a "+ Upload files" button.
     - Non-empty: SourcesList, with "+ Upload files" at the bottom.
  3. **Notes**
     - Summary "Projects and answers in your words".
     - Empty: "No notes yet. Write about a project, a decision or what you want next." with "+ Write a note".
  4. **Links**
     - Summary "Portfolio, articles or a whole site".
     - Empty: "No links yet. Add your portfolio, GitHub or articles you wrote." with "+ Add a link".
  5. **Stories**
     - Summary "Your path, and a story for each role or project". Count = facts with origin ≠ `source`.
     - Contents:
       - Promo banner: "Recruiters remember stories, not bullet points" / "A few questions about one role, and Twinny answers like you would in an interview." with "See the difference →", which opens the Story dialog with StoryIntro.
       - The **StoryTargets** list (§2.7.4).
       - The sub-heading "What Twinny learned from them" over a FactsList of non-resume facts.
  6. **From your resume**
     - Summary "Picked up from your resume, which Twinny also reads". Count = facts with origin `source`.
     - Empty: "Nothing picked out yet. Twinny still reads your resume when it answers."

**Add dialogs** (modal, max 560 px)
- Header: icon tile, title, description.
- Footer bar: "Cancel" plus the primary action.

| way | dialog title | description |
|---|---|---|
| upload | Upload files | Twinny reads them and answers from what they say. Email addresses and phone numbers are left out. |
| write | Write a note | Anything you'd like Twinny to know, in your own words. |
| url | Add a link | Twinny reads the page and answers from what it says. |

- **Upload**
  - Dropzone with "**Click to upload** or drag and drop" ("Drop to add" while dragging) and "PDF, Word, PowerPoint, text or images · up to 10 MB each".
  - Accept: `.pdf,.doc,.docx,.ppt,.pptx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp`. Multiple files, max 10 queued.
  - File rows show a type icon (image / slides / csv / doc), the name, and the size (`<1 MB → "N KB"` with min 1, else `"x.x MB"`). Files over 10 MB (`0xA00000` = 10,485,760 bytes) get a red row, "· over 10 MB", and the message "Files over 10 MB can't be uploaded. Remove them to continue."
  - Remove ✕ per row.
  - Button "Upload" or "Upload {n} files". It is disabled when nothing is queued or a file is oversize.
  - Uploads run **sequentially**: `POST /me/sources/upload` (multipart `file`, `visibility=public`). Per-file errors are joined as "{name}: {message|didn't upload}"; the failed files stay queued.
  - Success toast: "Twinny is reading your file(s)".
  - Event: `twin_source_added {kind:"file", type}`.
- **Write a note**
  - "Title (optional)" (max 200, placeholder "e.g. Why I moved into product").
  - "What should Twinny know?" (textarea, 9 rows, max 200,000 chars, placeholder "A story, a project write-up, answers to questions you get asked often…").
  - Button "Save note", which runs `POST /me/sources/text {title, text, visibility:"public"}`.
  - Toast "Twinny is reading what you wrote". Event `{kind:"note", chars}`. Error "That didn't save. Try again."
- **Add a link**
  - "Link" (url input with link icon, max 2000, placeholder "https://your-portfolio.com"), helper "A web page, an online PDF or a public Google Doc."
  - Checkbox card "Read the whole website / Up to 50 pages on the same site, starting from this link."
  - Button "Add link", which runs `POST /me/sources/url {url, whole_site, visibility:"public"}`.
  - Toast "Twinny is reading the site|link". Event `{kind:"site"|"link"}`. Error "That link couldn't be added. Try again."
- After any add, close the dialog and bump the reload key so sources, facts and stories refetch.

#### 2.7.1 SourcesList row [observed]
- Kind icon and label:
  - `kind:"document"` → File
  - `kind:"text"` → Written note
  - `kind:"website"` with `mode:"site"` → Whole site
  - otherwise → Link
- Title: `title || file_name || url || "Untitled"`. If both url and title exist, the url shows on the second line.
- Meta line:
  - kind label (hidden inside the per-kind groups, except "Whole site");
  - status chip: "Reading" (working tone) while `pending|processing`; "N passages"/"1 passage" when `ready`; "Couldn't read it" (error tone) when `failed`, with `source.error` in red below.
- Actions:
  - "Read it again" (refresh icon, spins while busy) → `POST /me/sources/:id/refresh` → `{source}`.
  - "Remove" (trash) → `DELETE /me/sources/:id`. **No confirmation** in this list.
  - Errors toast: "That didn't work. Try again."
- **Polling**: while any source is pending or processing, re-fetch `GET /me/sources` every 3 s.

#### 2.7.2 FactsList row [observed]
- Statement text.
- Meta line:
  - category label (§5.3; fallback "Fact");
  - "· Answer to: {question}" when there is `fact.question`, else "· {label}";
  - a "From resume" chip (tooltip "Twinny also reads your resume itself") when `origin === "source"`;
  - [observed in older strings] a "🔒 Only you" marker for private facts.
- Hover actions:
  - **Edit** → inline textarea (max 2000) with "Cancel"/"Save". Save is disabled if the text is empty or unchanged. Calls `PATCH /me/facts/:id {statement}` → `{fact, introduction_updated}`. If `introduction_updated === false`, toast "Saved, but Twinny's introduction didn't update. Try again."
  - **Remove** → inline confirmation "Remove? [Remove] [Keep]" ("Removing…" while busy) → `DELETE /me/facts/:id`, toast "Twinny has forgotten it".
  - Errors: "That didn't save. Try again."

#### 2.7.3 InboxPanel (To answer) [observed]
Two sections:

| section | data | meta line | save | dismiss |
|---|---|---|---|---|
| `visitors` | `GET /me/questions` → `[{id, question, asked_count, last_asked_at}]` | "Asked once" / "Asked {n} times" · timeAgo(last_asked_at) | `POST /me/questions/:id/answer {text, visibility:"public"}` | `POST /me/questions/:id/dismiss` |
| `interview` | `GET /me/interview-questions` → `[{id, question, anchor_label, example}]` | `anchor_label` with " · " replaced by ", ", or "About you" | `POST /me/interview-questions/:id/answer {text, visibility:"public"}` | `POST /me/interview-questions/:id/dismiss` |

- Row layout: the question (bold), the meta line, and the buttons "Dismiss" and "Answer".
- **Answer** expands:
  - an optional "**For example:** {example}" box;
  - a textarea (3 rows, max 2000, placeholder "Answer the way you'd say it. Twinny uses it from now on.");
  - "Cancel" and "Save answer".
  - Success toast "Twinny knows this now"; the row is removed and the parent refreshes counts.
  - Errors: "That didn't save. Try again." / "Couldn't dismiss it. Try again."
- Paging: shows 5 rows, then "Show {min(5, remaining)} more".
- Empty states:
  - visitors: "Nothing to answer" / "When someone asks Twinny something it wasn't told, the question shows up here. Your answer teaches it."
  - interview: "No open questions" / "Questions you skip in an interview wait here until you answer or dismiss them."
- Events: `twin_inbox_answered|dismissed {kind:"visitor"|"interview", asked_count?}`.

#### 2.7.4 StoryTargets [observed]
- Intro: "Recruiters ask most about your path and your latest roles. Each story is three or four quick questions: what it was, what you did, and what came of it."
- Rows: the `career` target first, then `entries[]`. Each row has an icon by section: career=route/compass (brand tile); `work-experience`=briefcase; `project`=folder; `education`=graduation cap.
- **Name**:
  - career: "Your career story", with the sub-line "From your first step to today, and what's next".
  - others: from `label` split on " · ". If there are more than 2 parts and the last contains a digit, the last part is the date ("when") and the rest is the name.
- **Status text**:
  - `in_progress` → "In progress"
  - no stories → "Not told yet"
  - else "N stories"/"1 story", plus " · N things learned"/"1 thing learned" if there are facts
  - shown as "{when} · {status}"
- **Button**:
  - in_progress → "Continue" (accent style)
  - has stories → "Add another"
  - career → "Tell it"
  - else → "Tell a story"
  - Clicking calls `onTell(target.target)`.

### 2.8 Story dialog (StoryDialog, StoryIntro, StoryExample, StoryFlow, InterviewScreen) [observed]
**Shell**
- A full-screen Radix dialog with a translucent backdrop.
- It cannot be dismissed by clicking outside or pressing Esc through Radix; Esc is handled manually.
- Width 720 px, or 960 px while the intro shows. Uses the `twin-root twin-onboarding` theme (§7.11).
- sr-only title "Tell your story".

**Intro (StoryIntro)**
- Shown when `showIntro` is set, or the first time (localStorage `resumeup:twinny-story-intro-seen` ≠ "1").
- Left column:
  - Heading "Show what your resume *can't say*" (italic serif accent).
  - Body "A short guided chat about one piece of your work. Twinny learns how you'd tell it, then tells recruiters in your words."
  - Numbered steps: 1 "Pick a role or project / Start with your latest role, or your career story."; 2 "Answer a few questions / What it was, what you did, and what changed."; 3 "See what Twinny learned / Edit or remove any of it from Knowledge."
  - Button "Start my story →" and the note "About 5 minutes".
- Right column (StoryExample): an auto-toggling comparison that switches every 4.5 s and stops when the user clicks.
  - Tabs "Resume only" / "With a story" (`aria-label` "Compare answers").
  - The chat card shows "Jessica's Twinny · Online · answers any time". The recruiter asks "How did you build the document summarizer?".
  - Resume answer (tag "From resume"): "I built an NLP-based document summarizer for large text and PDF files."
  - Story answer (tag "From a story"): "Our legal team spent two hours on every 80-page contract. I split each file into chunks, summarized them, then combined the summaries. Review dropped to about 15 minutes, and the team uses it every day."
  - With reduced motion it shows the story answer.
- Start sets the seen flag and moves to the flow.

**Flow states**: `starting → interview → finishing → done`.
1. **starting**: `POST /story/start` with `{target}`, or `{}` for the latest role → `{interview}`.
   - Wait screen: title "Planning your story", detail "A few questions about one piece of work: what it was, what you did, and what came of it. This takes a few seconds.", and an indeterminate progress track.
   - On error: the alert plus "Try again" / "Close".
   - If `interview.saving`, poll (below).
2. **interview** (InterviewScreen):
   - Eyebrow (lightbulb or sparkle icon): "A recruiter might ask", or "Quick follow-up" when `question.is_follow_up`. Then "· {aboutLabel}", which is the first 2 parts of `story.label` split by " · ".
   - Question heading (22–25 px; follow-ups slightly smaller). Hyphenated words are kept unbroken (`nowrap` around `\S-\S` tokens).
   - **Example answer** card, shown by default and toggled with the "💡 Example" button. The header is "Example answer", plus "· fill the blanks with your own" when the example contains `[...]`. Bracketed `[blank]` parts render as dashed chips.
   - Answer textarea (sr label "Your answer", placeholder "Type your answer…"). It auto-grows to 320 px, has min height 112 px and max 6000 chars, disables Grammarly, and submits on Ctrl/Cmd+Enter.
   - Footer:
     - "Skip" (ghost). Shows "Moving on…" while skipping.
     - "💡 Example" toggle.
     - Progress `"{current} of {total}"` with segment bars (done / current / remaining). `current = min(done+1, target)`.
     - Primary "Continue →" ("Saving…"). Disabled when the answer is empty.
   - Under the card (desktop) or inside it (mobile): "Done for now? [Save my story]" ("Saving…"). This calls finish.
   - **Toast notice** (bottom, dark pill), shown after the question changes:
     - after an answer with new facts: "Twinny learned something new" / "Twinny learned {count} new things", detail "“{first new fact statement}”", for 4.2 s;
     - after an answer without new facts: "Answer saved" (2.8 s);
     - after a skip: "Skipped" (2.8 s).
   - **Leave guard**: closing while the textarea has a draft shows an inline banner `role=alertdialog` "Leave this answer?": "Leave without sending this answer?" with [Keep writing] [Leave].
   - API:
     - answer: `POST /interview/:id/answer {question_id, text}` → `{interview}`. On error, `GET /interview/current`; if it is in progress and (`saving` or the question id changed), accept it, else show the error.
     - skip: `POST /interview/:id/skip {question_id}`. A 409 refetches current.
   - **Saving poll**: while `interview.saving`, call `GET /interview/current` every 1.5 s, up to 30 times.
   - Non-question states:
     - `saving` → "Saving your last answer" / "Your next question will be here in a moment." with [Check again].
     - `can_finish` → auto-finishes once: "Saving your story" / "Adding what you told it to Twinny." ([Try again] on error).
     - else → "Your next question didn't load" / "Nothing you've done is lost. Try loading it again." with [Try again].
3. **finishing**: `POST /interview/:id/finish` → `{reveal}`. Screen: "Saving your story" / "Adding what you said to Twinny."
4. **done** (story recap):
   - "✓ Saved".
   - Heading: "Your career story" if the label is "Your career story"; else "Your story · {name}" or "Your story".
   - Body: "This is how Twinny will tell it to recruiters, in your words." If there are no facts: "Twinny didn't pick out anything it can repeat this time. Answers that say what you did and what changed teach it the most."
   - Facts grouped by consecutive `step`, each group headed by:
     - career story: by step index — "How I started", "Turning point", "What ties it together", "What's next";
     - other stories: by `topic` — situation "Situation", action "What I did", result "Result", decision "Hard moment", gap_or_transition "Moving on", next "What's next", motivation "Why", impact "Result", working_style "How I work";
     - fallback "Part {n}".
   - "Something off? Edit it under Knowledge → Stories."
   - Buttons: "Back to Twinny", "Add another story" (restarts with the same target), "Try asking it" (opens Try).
   - Closing reports `learned=true` if any new fact was created. The parent then fires `twin_story_finished`, switches to the Knowledge tab, bumps `storyTold` (opens the Stories group), and reloads `/me`.

**Story model**: [observed] the topics include STAR (situation/action/result) plus decision, impact, motivation, working_style, gap_or_transition and next. The career story has 4 fixed steps. "Each story is three or four quick questions". Interview progress is `{done, target}`.

### 2.9 Profile-page integration (auto-build) [observed]
- When `menu_json` has `twin`, the profile page:
  - inserts a **"Hiring details"** section (`code:"twinny-hiring"`) right after the `user-profile-employment-information` section;
  - shows a right **Twinny rail**.
- **useTwinny state machine** (phases `loading|waiting|building|publishing|ready|error`):
  1. `GET /me`. If it has been published before: `ready`. While `twin.updating`, poll `/me` every 5 s, up to 48 times.
  2. If the twin is not built: `GET /onboarding`. If `!profile_ready`, the phase is `waiting` ("Add a role, project or school on the left. Your Twinny is then built and goes live by itself.").
  3. Else the phase is `building` (or `publishing` if already built). Call `POST /api/twin/profile-saved`, then poll `/me` every 5 s, up to 36 times (3 min). When published: `justPublished=true`, event `twin_published {placement:"profile", automatic:true}`.
  4. On timeout: error "Twinny is taking longer than usual. Try again in a moment."
  - The whole sequence re-runs on every profile save (`T` counter).
  - **The backend auto-builds and auto-publishes the twin after a profile save** [observed from copy: "Your Twinny is then built and published by itself"].
- **Rail (TwinnyRail)**:
  - Header: "Your Twinny" + status chip, and "Your AI clone, built from this profile."
  - Status chip values: Not live (idle), Building / Publishing / Updating (working, spinner), Live / Just published (live), Offline (built but not published), error.
  - Stats `dl`: Chats = `counts.conversations`; Facts known = `public_facts + private_facts`; Unanswered = `open_questions`.
  - Fake input "Ask your Twinny anything…" opens Try. "Try asking" lists up to 3 `suggested_questions`, each of which opens Try.
  - If not published: "Only you can see it until you publish it." with [Publish]/"Publishing…".
  - "Couldn't answer yet · N": up to 3 open questions, each linking to `/dashboard/twinny?tab=knowledge` with "Answer".
  - Footer: "Manage Twinny →" (or "What's Twinny?" when not built), plus copy-link and "Open public page" icon buttons when live.
- **TwinnyStatusCard** strings (not captured): "Only you can see it until you publish it again." [Publish again], "Built from your profile. About half a minute.", "Goes live by itself once your profile has a role, project or school."
- **TwinnyPending**: "Your Twinny is being built from your profile. This opens in about half a minute." / "Loading your Twinny…" / "Twinny couldn't be built just now." [Try again] / "Add a role, project or school to your profile. Your Twinny is then built and published by itself, and this opens."
- **sections.tsx**: profile nav entries "Knowledge for your Twinny", "Customize your Twinny", "Hiring details"; a segmented control "Profile | Twinny" (`aria-label` "Profile or Twinny").
- **BackToTwinny** banner: "**Twinny learns from this profile.** Add your roles, studies and skills, then build it." with "← Back to Twinny".

### 2.10 Customize tab and Hiring details tab (InstructionsPanel) [observed]
One component, `InstructionsPanel({part: "customize"|"hiring", twin, onSaved, onTry, hideTitle, placement})`.

**Header**
- Title: "Customize answers" / "Hiring details".
- Subtitle:
  - customize: "How Twinny sounds, and the rules it follows when it answers."
  - hiring: "What recruiters ask early. Twinny says only what you write here, and nothing is shared until you choose Share."
- Right side: when clean and saved this session, "Try your Twinny →". When dirty, "Save changes". Otherwise "✓ Saved".

**Customize → card "Voice" / "How Twinny sounds when it answers."**
- Row "Tone" / "The overall feel of its answers." with a segmented radio: `friendly` Friendly | `professional` Professional | `neutral` Neutral.
- Row "Answer length" / "How much it says in one reply." with: `concise` Short | `standard` Standard | `thorough` Detailed.

**Customize → card "Rules" / "Group them by topic, like “When asked about salary”. Rules can make Twinny more careful, never less."**
- Card actions: "✨ Generate" and "+ Add section".
- **Section card**:
  - collapse chevron;
  - title input (max 120, placeholder "New section", autofocus when new);
  - "✨ Suggest" button (`aria-label` "Suggest rules");
  - ⋯ menu with "🗑 Delete section".
- Body: numbered rule textareas (2 rows, auto-size, max 2000, placeholder "Add a rule…"), each with a trash button, and "+ Add rule" at the bottom.
- **Suggest**: `POST /me/instructions/suggest {title, rules: nonEmptyRules}` → `{rules: string[]}`. The new rules are appended. An empty result toasts "No new suggestions for this section."; an error toasts "Couldn't suggest rules. Try again."
- **Generate dialog**:
  - Title "Generate rules", body "Twinny drafts every section from what it knows about you. You review the draft before anything is saved."
  - Textarea "Anything to steer it? (optional)" (4 rows, max 1000, placeholder "e.g. Use a warmer tone, or add rules for screening calls").
  - Buttons "Cancel" and "✨ Generate" ("Drafting…").
  - Calls `POST /me/instructions/generate {prompt, sections: currentSectionsWithNonEmptyRules}` → `{sections}`. The draft replaces the sections in the local form state; it is **not saved**.
  - A banner then shows "✨ This is a generated draft. Review it, then save, or discard it to keep your saved rules." with [Discard draft].
  - Error: "We couldn't draft instructions right now. Please try again."
- Empty: "No rules yet. Twinny follows your tone and answer length above."
- **Budget counter**: `used / 20,000` (locale formatted), where `used = Σ(section.title.length + Σ rule.length)`. Red when over; Save is disabled when over 20,000.
- New section id: `Math.random().toString(36).slice(2,12)`, as `{id, title:"", rules:[""]}`.

**Hiring → card "Your answers" / "For each one, choose whether Twinny shares it or asks people to talk to you directly."**

| key | label | placeholder | legacy `allow` topic |
|---|---|---|---|
| `pay` | Pay expectations | e.g. $140–160k base | `salary` |
| `notice` | Notice period | e.g. 4 weeks, or available now | `availability` |
| `work_permit` | Work permit | e.g. US citizen, or need H-1B sponsorship | — |
| `relocation` | Relocation | e.g. Open to New York or San Francisco | — |

- Each row: a label, a segmented control **Share | Ask me directly** (`share:true|false`; unselected = `null`), and a text input (max 200).
- Helper text under each row:
  - `share === null` and the field has a legacy topic: "Not chosen yet. Twinny says it can't speak to this."
  - `share === null` and no legacy topic: "Not chosen yet. Twinny says it hasn't been told, and passes the question to you."
  - `share === true` with a value: "Twinny gives this exactly as written."
  - `share === true` with an empty value: "Add your answer, or Twinny will say it hasn't been told."
  - `share === false`: "Twinny says you'd rather talk about it directly, and passes the question to you."
- Toggle row "Links to my profiles" / "Shares the LinkedIn and website links on your profile when someone asks where to find you." (switch → `allow.profile_links`).
- Footer: "Your email and phone number are never shared."
- Older copy: "What Twinny may talk about — Off by default."

**Dirty tracking and save**
- Dirty compares only that part's fields:
  - customize: `{tone, length, sections}`
  - hiring: `{practical, profile_links}`
- When dirty, a **sticky bottom bar** shows "You have unsaved changes" with [Discard] [Save changes].
- **Save**: `PATCH /me/persona` with the full persona. The part not being edited keeps its saved values:
```json
{
  "tone": "friendly|professional|neutral",
  "length": "concise|standard|thorough",
  "allow": { "...savedAllow": true, "profile_links": true, "salary": true, "availability": false },
  "practical": { "pay": {"value":"", "share": true}, "notice": {...}, "work_permit": {...}, "relocation": {...} },
  "sections": [ { "id": "abc", "title": "When asked about salary", "rules": ["..."] } ]
}
```
  - `allow.salary = !!practical.pay.share` and `allow.availability = !!practical.notice.share`.
  - Empty rules are filtered out before sending.
  - Response `{twin}`.
  - Toast "Changes saved" / "Hiring details saved". Event `twin_settings_saved {part, placement, tone, length, sections: count, shared: count of shared practical keys}`.
  - Error "That didn't save. Try again."
- **Form initialisation** [observed]: `allow = {salary:false, availability:false, profile_links:false, ...persona.allow}`. For each practical key, `share = persona.practical[key]?.share ?? (topic && allow[topic] ? true : null)`.

### 2.11 Conversations tab (ConversationsPanel) [observed]
- Card title "Conversations". Description:
  - "Chats people have with Twinny on its page, newest first." (0)
  - "1 chat people had with Twinny on its page, newest first."
  - "{n} chats people had with Twinny on its page, newest first."
- **List**: `GET /me/conversations` → `[{id, preview, message_count, last_message_at}]`.
  - Row: chat icon, `preview || "Conversation"`, "N messages"/"1 message" · timeAgo, and a › chevron.
- **Empty**: "No conversations yet" / "Once Twinny is live, every chat people have with it shows up here for you to read."
- **Detail**: `GET /me/conversations/:id` → `{conversation:{messages:[{id, role:"visitor"|"twin", text, answered?:boolean, sources:[{label}]}]}}`.
  - Back button "← All conversations".
  - Visitor bubbles are right-aligned in brand colour; twin bubbles are left-aligned in white.
  - A twin message with `answered === false` shows an amber chip "Not answered · sent to your inbox".
  - Twin messages with sources show "Answered from {labels joined by ', '}".
  - Errors: "Couldn't load conversations." / "Couldn't load this conversation."
- **No visitor identity is shown**: no name, email or company. The list items are anonymous [observed]. This means no lead capture (see §8).

### 2.12 Try your Twinny (TryTwinny modal and TwinChat preview mode) [observed]
- Radix dialog, 760×min(800, 100dvh−32) px, `twin-root` theme with an accent from the brand `primaryColor` (default `#4900FF`).
- Header:
  - serif avatar tile with the first initial and a green dot;
  - title "{firstName}'s Twinny" (fallback "Your Twinny");
  - "Try it as a recruiter would. Uses your saved settings, nothing here is saved.";
  - "↺ New chat" (remounts the chat);
  - ✕ close.
- Chat: `api="/api/twin/me/preview/chat"`, `mode="preview"`, `suggestions=twin.suggested_questions`.
- Opening it sets the `preview` checklist flag (`twin_tried`).
- **TwinChat thread UI**
  - **Empty state**:
    - large initial tile;
    - "Ask me what a recruiter would." (serif);
    - "{firstName}'s Twinny answers from what you've told it. Try a hard question, then fix anything that sounds off.";
    - up to **4** suggestion cards in a 2-column grid; clicking one sends it.
  - Assistant messages: small avatar, name label "{firstName}'s Twinny", white bubble, markdown. A three-dot bounce shows while running with no text yet.
  - User messages: right-aligned accent-soft bubble.
  - **Sources footer** (data part `twin-sources`): "Answered from" plus chips with labels de-duplicated (texts merged). In preview mode a chip is a button that expands the supporting passage text.
  - **Teach-it box** (data part `twin-check`, preview mode only, when `!answered && !failed && question`):
    - "Twinny wasn't told this" / "Write the answer the way you'd say it. Twinny uses it from now on.";
    - textarea (3 rows, max 2000, placeholder 'e.g. "Yes — I'm open to relocating for the right role."');
    - button "Teach it" ("Saving…") → `POST /me/facts {statement, visibility:"public", question}`;
    - then "✓ Twinny knows this now." with "Ask again", which re-sends the question as a user message;
    - calls `onTaught` (reload `/me`).
    - Older strings also have a "Who can see this: Only me | Anyone can see" selector.
  - **Composer**:
    - auto-grow textarea (1–6 rows, max 4000 chars), `aria-label`/placeholder "Ask {name}'s Twinny anything…";
    - Send button (hidden while running) and a Stop button (square, while running);
    - hint "Enter to send · Shift + Enter for a new line".
  - Errors show above the composer and clear when a new run starts. Error text normalisation: HTML or >300 chars → generic; JSON → `.message` or `.detail`.
- The **PreviewTwin** component is older (strings only): an inline preview pane "Preview · What visitors see, with your saved instructions. Not saved." with "Start a new chat", "← Back to training", "Chat history / Conversations people had with Twinny on its page."

### 2.13 PublishDialog [observed]
- Opens with `POST`-free loads in parallel: `GET /me/facts` and `GET /me/sources` (keeping only `status === "ready"`).
- Header: globe icon; chip "1 thing shared" / "{n} things shared" (facts + ready sources).
- Title "Check what Twinny will share".
- Body "Anyone with your link can ask Twinny about these, and about your resume. Remove anything you'd rather keep to yourself."
- Body content:
  - skeleton while loading;
  - empty: "Nothing beyond your resume is shared right now.";
  - section **Files and links (n)**: kind icon, title (`title || file_name || url || "Untitled"`), kind label;
  - section **What it knows (n)**: facts grouped by `label` (empty label → "General"). Each fact shows its statement and the meta "{category label} · {From resume | From a story | Added by you}" (origin `source`/`interview`/other).
- Every row has a hover trash → inline [Keep] [Remove] → `DELETE /me/sources/:id` or `DELETE /me/facts/:id` (events `twin_publish_item_removed {kind}`).
- Footer: "🔒 You can unpublish anytime." with [Not yet] and [🌐 Publish Twinny] (disabled until loaded).
- Publish:
  1. `POST /me/publish` → `{twin}`.
  2. On error, `GET /me`; if `status === "published"`, treat it as success, else rethrow ("Couldn't publish. Try again.").
  3. Toast "Twinny is live", event `twin_published`.
  4. **Navigate to the public page**: a same-origin link → `router.push(`${locale}/twinny/${slug}`)`; otherwise `location.assign(link)`.
- Older variants mention "Hidden"/"Make anything private". The current UI has **remove only, no hide toggle**.

### 2.14 TwinWelcome ("What is Twinny?" explainer) [observed]
- A 6-screen auto-advancing modal with optional voice-over.
- Screens: `squeeze, silent, answers, learns, control, start`.
  - Durations in seconds: `[9.48, 8.04, 9.87, 10.76, 9.4, 7.23]`.
  - Audio files `/audio/twinny/twinny-{1..6}.mp3` (preloaded).
  - Auto-advance after `duration + 0.9 s` (+1.5 s if voice is on), or 900 ms after the audio ends.
- Voice toggle: "Mute Twinny" / "Hear Twinny". Persisted in localStorage `resumeup.twinny-voice` = `on|off`.
- Progress segments ("Screen n of 6"). Arrow keys ←/→ navigate; "Next →"; the last screen shows the CTA plus "Replay".
- Copy (title / body):
  1. squeeze: "One resume page can't *say it all.*" / "Your best work gets squeezed into bullet points. The stories, results and proof behind them get left out." (visual: Jessica Park resume, "Two years of work, one line.")
  2. silent: "And it can't *answer like you.*" / "When a recruiter has a question, your resume stays silent, and they move on to the next candidate." (visual: "13 / 48", "No answer", "Skipped. On to the next candidate")
  3. answers: "Twinny shows your work, and *answers like you.*" / "Recruiters and AI hiring agents ask through one link, and get answers in your words, any time."
  4. learns: "It learns from *everything you give it.*" / "Your resume, the stories you tell it, and the knowledge you add: project files, notes, and links to your portfolio or articles." (counter animates to 48 "things about her work")
  5. control: "It never guesses. The rest *comes to you.*" / "You choose what it shares, like pay or notice period. Anything it can't answer goes to your inbox." (demo: "What salary are you expecting?" → "Sent to Jessica's inbox · Jessica prefers to talk about pay directly, so I've passed your question on.")
  6. start: "Your work, *ready to be asked about.*" / variant body (below); `gotIt` → "Your Twinny is published. Share your link and let recruiters ask away." (visual: "…/twinny/**jessica-park**", Copy link, "Add it to: Resume · LinkedIn · Job sites · Email")
- Variants:

| variant | CTA | note | final body |
|---|---|---|---|
| `intro` | Build my Twinny | Ready in about half a minute. | Start with your resume, and Twinny is ready in about half a minute. Add stories and knowledge later, so it answers like you. |
| `built` | Continue setup | — | Your resume is in. Next, add stories and knowledge, so it answers like you. |
| `visitor` (public page) | Create your Twinny | Free to start. | same as intro |

- `gotIt` replaces the CTA with "Got it" or "Go to Twinny".
- Events: `twin_intro_step`; modal events with name `welcome`, or `public_welcome` for the visitor variant.

### 2.15 Nudges elsewhere in the app [observed]
**Nudge state resolver**
- `getTwinNudge()` is cached for 60 s. It returns `{kind:"hidden"}` unless `user.agency_is_our_platform === true` and `menu_json` has `twin`.
- Otherwise it calls `GET /me`: no twin, `draft` or `interviewing` → `build`; `published` → `share` (with slug); else → `publish`.
- Rebuild: drop the agency check (always visible).

**TwinLaunch** (dashboard home modal)
- Shown 1.2 s after dashboard load when all of these hold: kind = `build`; no other dialog is open; no query string; and localStorage `resumeup.twinny-launch-seen.{userId}` is not "1" (set when shown).
- Content:
  - animated mini chat with floating chips "How big was the impact?" and "Why streaming, not batch?";
  - "Jessica's Twinny" answer "I led it. Fraud alerts went from minutes to two seconds, so fraud is caught as it happens." (tag "From a work story");
  - eyebrow "Introducing Twinny";
  - title "Your resume, now it *answers back.*";
  - body "One link where recruiters ask about your work, and get answers in your words. Ready in about half a minute.";
  - buttons "Set up my Twinny →" (→ `/dashboard/twinny`) and "Maybe later".

**Dashboard tools card "twinny"** (hidden if kind is `hidden`)
- build: "Twinny – a resume reimagined" / "Built from your resume. Recruiters and AI hiring agents ask it about your work, and you see every question."
- publish: "Publish your Twinny" / "Your Twinny is built. Publish it to get a link recruiters and AI hiring agents can chat with."
- share: "Your Twinny" / "It's live. Share your link, see what recruiters and AI hiring agents ask, and teach it new stories."
- Badge `isNew`. Clicking goes to `/dashboard/twinny`.

**TwinShareNudge** (resume share/download surfaces; `source` prop)
- share kind:
  - "Send your Twinny with it" / "Your resume shows one page. Your Twinny answers what's behind it.";
  - link field with a copy button ("Twinny link copied");
  - if a resume link exists, "Copy both links" copies `My resume: {resumeLink} Ask my Twinny anything: {twinLink}` ("Both links copied");
  - copy error: "Couldn't copy. Select the link and copy it instead."
- build/publish kinds:
  - "Let recruiters ask your resume questions" / "A link shows one page. Twinny answers what's behind it, at any hour, in your own words." [Build Twinny →]
  - or "Your Twinny is ready to share" / "Publish it to get a link you can send with this resume." [Publish Twinny]
  - plus [Not now].
  - Snooze: localStorage `resumeup.twin-nudge.{userId}` = `{dismissals, snoozedUntil}`. Each dismissal adds 1 and snoozes 72 h (`2.592e8` ms). The nudge is hidden after 3 dismissals. Snooze does not apply to the share kind.

**TwinnyPreviewCard** (resume builder preview sidebar; dismiss key `resumeup:twinny-preview-card-dismissed`)
- build: "Let recruiters ask about this resume" / "Build your Twinny from it. It answers questions about your work, any time." [Build Twinny] (New badge)
- publish: "Your Twinny is built" / "Publish it to get a link you can send with this resume." [Publish]
- share: "Add your Twinny to this resume" / "Its link goes in your contact details, so recruiters can ask it anything about your work." [Add to resume]
  - Writes the twin link into the first empty field of `personal-information-website-url_0` or `personal-information-extra-link_0` and toasts "Twinny link added to your resume".
  - If both are full, it copies the link: "Your website and extra link are both in use, so we copied your Twinny link. Paste it where you like." On failure: "Your link fields are full. Open Twinny to copy its link."
- When any resume field already contains `/twinny/`: "Your Twinny is on this resume" / "Recruiters can open the link and ask it anything about your work." (no CTA)
- Build and publish open `/dashboard/twinny` in a new tab.

### 2.16 Twinny emails (Account Settings) [observed]
- Title "Twinny emails" / "Which emails Twinny may send you. Your Twinny itself is not affected."
- A single switch row: key `inbox`, "New questions for you" / "When someone asks your Twinny something it can't answer. At most one email a day."
- `GET /me/notifications` → `{notifications:{inbox:boolean}}`.
- Toggling sends `PATCH /me/notifications {inbox}` → `{notifications}`. The change is optimistic and rolls back on error.
- Toasts "Emails on"/"Emails off". Errors "Couldn't load your email settings." / "That didn't save. Try again."
- Event `twin_email_pref_changed`.
- **Algorithm** [inferred from copy]: a daily digest email when new unanswered visitor questions exist, at most one per day per user.

### 2.17 Public Twinny page (`/twinny/{slug}`) — strings only, [inferred] structure
The bundle for this route was not captured. Rebuild from the copy below.

**Shared chrome (shared.tsx)**
- Header:
  - brand logo;
  - "✨ What is Twinny?" (opens TwinWelcome variant `visitor`);
  - "↪ Sign in";
  - CTA "Create your Twinny" (short "Create yours");
  - a "Share" button that copies the page URL and shows "✓ Link copied".
- Footer: "© {year} {brand}" with "Terms" and "Privacy" links (each shown only if the agency has that URL).
- Disclaimer under the composer: "Twinny is an AI. It answers only from what {firstName} shared."
- Consent line depends on which policy links exist:
  - "By chatting you agree to the [Terms] and [Privacy Policy]."
  - "By chatting you agree to the [Terms]."
  - "By chatting you agree to the [Privacy Policy]."
- CTA clicks are tracked via `twin_public_cta {cta, slug, surface:"app"}` [observed helper].

**TwinProfilePage** (landing/profile view)
- Badge "● Twinny is live".
- "About" section: the twin introduction/bio, with Read more / Show less.
- Card "Ask {firstName}'s Twinny" / "An AI twin that answers using only what {firstName} shared." with an input and an "Ask" button.
- **ProfileSections**: Experience, Projects, Education, Certifications, Awards and Skills (chips), with the "Ongoing" label for current items.
  - Each item has "Ask about this ↗", which jumps into the chat with a prefilled question about that item [inferred].
  - Lists collapse with "Show {more} more" / "Show less".
- Link "See {firstName}'s full profile →" (from the chat view back to the profile).
- "Follow {firstName} for more…": shows profile links (LinkedIn/website) when `allow.profile_links` is on [inferred].

**TwinPublicPage / TwinChatPage** (chat view)
- Hero: "✨ {firstName}'s AI twin" and "Hi, I'm {firstName}'s Twinny. Ask me about my work, what I've built and what I want next."
- Empty state "Start a conversation" / "Hey, I'm {firstName}'s Twinny. Ask me about my work, what I've built and what I want next."
- "Try asking" suggestion chips (from `suggested_questions`) and "Ask me about: {topics}".
- A "Suggested ▾" dropdown and a "More suggestions" button above the composer during the chat.
- Send/Stop.
- Assistant bubbles show "Answered from {source labels}" chips (non-interactive in public mode).
- When the twin can't answer, its text says so (e.g. "I don't know that one yet, so I won't guess. I've saved your question for {firstName}.") and the question is logged to the owner inbox server-side.
- **Conversation persistence** [observed API, inferred flow]:
  - The browser generates a random **visitor key**, stored in localStorage and sent as the `X-Visitor-Key` header.
  - Conversation ids are kept per slug in local storage [inferred].
  - On revisit: "Loading your conversation…" → `GET /api/twin/public/{slug}/conversations/{id}` with `X-Visitor-Key` → `{conversation}`, which hydrates `initialMessages`.
  - The public chat endpoint is probably `POST /api/twin/public/{slug}/chat` [inferred], the same protocol as the preview.
- **TwinUnavailable**: "This Twinny couldn't load right now" / "Please try again in a moment." [Try again]. Shown on 5xx. An unknown or unpublished slug should 404 [inferred].
- Theme: `.twin-root` CSS variables with the agency `primaryColor` as `--twin-accent` (§7.11).

### 2.18 Legacy and alternate onboarding (strings only) [inferred: older "interview-first" flow, keep as optional]
- **WelcomeFlow**: a full-page onboarding:
  - "Reading your experience and choosing what to ask";
  - "Picking up where you left off";
  - "Writing Twinny's introduction";
  - "Save and finish later" → "Your progress is saved / Every answer is kept. Next time you sign in, you'll pick up right here." [Keep going] [Sign out].
- **onboarding/ResumeStep**: "Start with your résumé" / "Twinny reads it first, then asks you about the things a résumé can't say." / "I don't have one, I'll type it in".
- **onboarding/ReviewStep**: an editable profile review:
  - First name, Last name;
  - Experience (Job title, Company, From "e.g. 2023-06", To "e.g. Present", What you did "A line or two is plenty.");
  - Education (School, Degree, Field of study, From, To);
  - Skills (Group (optional) "e.g. Languages", "Skills, separated by commas" "e.g. Python, SQL, Figma");
  - "🗑 Remove", "Done", "Start the interview", "Loading your profile…".
- **TwinSoFarPanel**: a side panel during the interview: "Twinny so far / What it now knows, in your words.", empty "Your answers will show up here as things Twinny knows about you.", "🔒 Only you see this".
- **FinishReveal**: "People can ask it things like" (suggested questions), "{…} It answers from {n facts} you shared; anything marked private stays with you.", [Open Twinny]. Maps to `/interview/:id/finish` → `reveal`.
- **StoriesPanel** (older): "Candidate story / Capture the roles you're applying for and what makes you a fit…", "Questions you haven't answered yet / From your interviews. Twinny doesn't know these yet; answer any you like."
- **TwinIntro** (older landing):
  - "Let recruiters ask your resume anything" / "Twinny is an AI version of you. It learns from your resume and your own answers. Then it talks to recruiters about your work, in your words, whenever they ask." [See how it works];
  - "Why build Twinny / A recruiter has questions your resume can't answer. Usually they move on. Twinny answers them for you.";
  - "How it works", "Common questions" (FAQ items not in the dictionary);
  - Maya example: "What's the biggest project you've led?" → "I led the redesign of checkout at Northwind. Four people, five months. Failed payments dropped by about a third, and it's still the work I'm proudest of." (Answered from Resume, Interview); "Have you worked with Figma variables?" → "I don't know that one yet, so I won't guess. I've saved your question for Maya."
- **WaitScreen**: generic [Try again] [Close].
- Rebuild recommendation: implement the current flow (§2.4 TwinSetup + Story dialog). These legacy screens are optional.

---

## 3. MCP Server screen (Account Settings → "MCP Server") [observed]

### 3.1 Purpose and copy
- Title "ResumeUp MCP Server" (rebuild: "{Brand} MCP Server").
- Subtitle "Give ChatGPT, Claude, and your other AI assistants access to your resumes — so you can find, tailor, and update them just by asking."
- The MCP exposes **resumes only**. Twinny is not exposed over MCP.
- Settings tab id `mcp-server`, gated by `menu_json` id `mcp_server`.

### 3.2 Layout
- Optional dismissible banner (after a rotation): "**Link updated.** Your previous link no longer works — update any assistant that was still using the old one." with ✕ "Dismiss".
- A loader while fetching.
- Card "Connect your AI assistant" with two method tabs:
  - **OAuth Sign-in** (badge "(Recommended)")
  - **Access Link**

**OAuth tab**
- If `mcp_url` exists:
  - read-only field "Server URL" (globe icon) with a copy button (toast "Server URL copied");
  - helper "Paste this into your assistant's connector settings, then sign in with your ResumeUp account when it asks. That's all. Nothing to copy or keep secret.";
  - "Setup guide" with client pills.
- Else: "Your connection details aren't ready yet — refresh the page in a moment."
- **Setup guide** client pills (toggle; one open at a time): `claude-desktop` "Claude Desktop", `claude-code` "Claude Code", `web` "Claude.ai web / ChatGPT".
  - Claude Desktop:
    1. "Open `claude_desktop_config.json`:" (macOS `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows `%APPDATA%\Claude\claude_desktop_config.json`)
    2. "Paste the block below. If `mcpServers` already exists, merge the `resumeup` entry into it instead of replacing the whole block."
    3. "Fully quit and reopen Claude Desktop, then sign in when the window opens."
    - Code block: `{"mcpServers":{"resumeup":{"type":"http","url":"<mcp_url>"}}}` (pretty JSON, 2 spaces).
    - Note: "Cursor and VS Code use the same block in a `.mcp.json` file at your project root."
  - Claude Code: "Open a terminal." → "Run the command below." → "Run `/mcp` in Claude Code and complete the sign-in." Code: `claude mcp add --transport http resumeup <mcp_url>`.
  - Web: "Open Settings → Connectors → Add custom connector." → "Paste the **Server URL** above as the remote MCP server URL." → "Click Add, then sign in to ResumeUp when the window opens."

**Access Link tab**
- **Not connected**:
  - "No link yet" / "For assistants that can't sign in, create a private link that connects them in one paste. If yours can sign in, OAuth Sign-in is simpler.";
  - button "🔗 Create link" ("Creating…").
  - The setup guide uses placeholders: config `{"mcpServers":{"resumeup":{"type":"http","url":"<mcp_url>","headers":{"Authorization":"Bearer YOUR_ACCESS_TOKEN"}}}}`; command `claude mcp add --transport http resumeup <mcp_url> --header "Authorization: Bearer YOUR_ACCESS_TOKEN"`; note "Create your link above first, then swap `YOUR_ACCESS_TOKEN` for the real value."
- **Connected with the key available** (`key_available && api_key`):
  - field "Your private link" (link icon) showing the **masked** URL: `capability_url.replace(/\/c\/[^/]+\/mcp/, "/c/{key_prefix}" + "•"×28 + "/mcp")`;
  - Reveal/Hide eye toggle and copy (toast "Link copied");
  - warning "Anyone with this link can reach your resumes, so keep it to yourself. Paste it into assistants that can't sign in. Shared it by mistake? Regenerate to switch the old one off."
- **Connected, key not retrievable**: notice "This link was set up before we could show it here, so we can't display it now. It still works — regenerate to see and copy a fresh one. Your old link stops working the moment you do."
- Metadata: "Created" (date medium, time short) and "Last used" (or "Never used").
- Buttons:
  - "⟳ Regenerate" ("Regenerating…"). Confirm dialog "Create a new link?" / "This makes a new link and switches off the current one right away. Any assistant still using the old link will stop working until you update it with the new one." [Create new link] [Cancel].
  - "Disconnect". Confirm dialog "Disconnect all assistants?" / "This switches off your link. Every assistant connected through it stops working right away. You can set it up again anytime." [Disconnect] [Cancel] ("Disconnecting…").
- The setup guide with a real connection uses `connect.mcp_json` and `connect.claude_code_command` from the server:
  - Desktop step 3 is "Fully quit and reopen Claude Desktop.";
  - Code step 3 is "Restart Claude Code and run `/mcp` to confirm the connection.";
  - Web: "Paste **your private link** above as the server URL (leave any sign-in fields blank)." / "Click Add — the link connects you, so there's no sign-in step."
- Copy failure toast: "Could not copy — select and copy manually."

### 3.3 MCP connection API [observed]
| Method | Path (main API) | Request | Response `data` |
|---|---|---|---|
| GET | `/mcp-connection` | — | `{connected:boolean, mcp_url:string, key?:{key_prefix, name, created_at, last_used_at\|null}, key_available?:boolean, api_key?:string, capability_url?:string, connect?:{mcp_json:object, claude_code_command:string}}` |
| POST | `/mcp-connection` | `{}` | `{key_prefix, mcp_url, api_key, capability_url, connect, rotated:boolean}`. The client then sets `{connected:true, key:{key_prefix, name:"ResumeUp MCP", created_at:now, last_used_at:null}, key_available:true, ...}`. Toast "New link created" if rotated, else "Your link is ready". |
| DELETE | `/mcp-connection` | — | success → `{connected:false, mcp_url}`, toast "Assistants disconnected" |

- Errors: "Couldn't load your connection. Please refresh." / "Couldn't create the link. Please try again." / "Couldn't disconnect. Please try again."
- **Capability URL format** [observed pattern]: `{API}/c/{api_key}/mcp`. The key starts with `key_prefix`.
- **Default server URL**: `https://api.resumeup.ai/mcp` (rebuild: `{API_BASE}/mcp`).
- [inferred] The backend stores only a hash of `api_key` plus `key_prefix`, which is why "key not retrievable" exists for old keys. The new design stores an encrypted key so it can be re-shown.
- There is one active link per user. Regenerate rotates it and invalidates the old one at once.

### 3.4 MCP server itself (from the public resumeup.ai/mcp page) [observed: marketing; tool ids inferred]
- Transport: **Streamable HTTP** at `/mcp`.
- Auth:
  - **OAuth 2.1 with PKCE** and dynamic client registration [inferred, needed for Claude/ChatGPT custom connectors]: the "Sign in with your account" flow; "One click mints a new credential".
  - Or a bearer token: `Authorization: Bearer <api_key>`, or the capability URL `/c/{key}/mcp`.
- Safety notes: every call checks resume ownership; tailoring creates a copy, so the original stays untouched; edits touch only the named item; revoking disconnects everything immediately.
- Clients: Claude Desktop, Claude.ai, ChatGPT, Claude Code, Cursor, VS Code.
- **Tools (12)**. Tool ids are not published; suggested ids are [inferred]:

| Group | Marketing name | Description | Suggested tool id | Suggested params |
|---|---|---|---|---|
| Read | Find the right resume | Every resume you have, newest first. | `list_resumes` | `{limit?, query?}` |
| Read | Open a resume | A full document with sections, entries, and styling. | `get_resume` | `{resume_id}` |
| Read | Review a section | One section, plus the fields it accepts. | `get_resume_section` | `{resume_id, section_code}` |
| Read | Explore templates | Templates available to you. | `list_templates` | `{}` |
| Edit | Edit a detail | Add or update one entry. | `upsert_resume_entry` | `{resume_id, section_code, entry_index?, fields}` |
| Edit | Remove an entry | Remove a single entry. | `remove_resume_entry` | `{resume_id, section_code, entry_index}` |
| Edit | Reorder experience | Resequence jobs, degrees, projects. | `reorder_entries` | `{resume_id, section_code, order[]}` |
| Edit | Reorder sections | Move whole sections up or down. | `reorder_sections` | `{resume_id, order[]}` |
| Edit | Change the look | Switch the visual template. | `set_template` | `{resume_id, template_id}` |
| Create | Tailor it to a job | A job-matched copy, original untouched. | `tailor_resume` | `{resume_id, job_description \| job_url}` → new resume id |
| Create | Rewrite for impact | Rewrite a section for tone or impact. | `rewrite_section` | `{resume_id, section_code, instruction?}` |
| Create | Create a finished PDF | A finished PDF, straight from chat. | `export_pdf` | `{resume_id}` → download URL |

- Example prompts: "Tailor my resume to this job post." / "Rewrite my last role so it leads with results." / "Switch to the modern template and send me a PDF."
- These tools should reuse the resume endpoints from the resume spec (`/api/resume/save`, `/api/resume/tailor-to-jd/...`, `/resume-download`, etc.).

---

## 4. API endpoints (Twinny)

### 4.1 Transport conventions [observed]
- Client base: `fetch('/api/twin' + path, {headers:{'Content-Type':'application/json'}, cache:'no-store'})`. Auth is the session cookie on our Next app; the proxy adds the bearer token [inferred].
- Every response is `{success, data, message?, statusCode?}`. The client returns `data` and throws `TwinApiError(message, statusCode)` when `!success`.
- Errors:
  - network failure: "We couldn't reach ResumeUp. Check your connection and try again."
  - 504/524 with a non-JSON body: "That took too long. Check again in a moment."
  - default: "Something went wrong. Please try again."
- Multipart upload: `POST` with a FormData body and no JSON header. A 413 gives "That file is too large."

### 4.2 Owner endpoints

| Method | Path | Body / query | Response `data` |
|---|---|---|---|
| GET | `/onboarding` | — | `{onboarding:{profile_ready, profile:{role?, roles?, projects?, schools?, skills?}, step?}}` |
| POST | `/build` | — | `{build}` (shape unknown; client ignores it). Errors 409 (already building?), 422 (profile not ready → upload), 502. |
| POST | `/profile-saved` (Next route `/api/twin/profile-saved`) | — | Triggers an auto-build/publish/refresh after a profile save. |
| GET | `/me` | — | `{twin: Twin \| null}` |
| PATCH | `/me/persona` | Persona (§2.10) | `{twin}` |
| GET | `/me/slug?slug=` | — | `{slug, available, reason?}` (note: `data` itself, not wrapped) |
| PATCH | `/me/slug` | `{slug}` | `{twin}` |
| POST | `/me/publish` | — | `{twin}` |
| POST | `/me/unpublish` | — | `{twin}` |
| GET | `/me/facts` | — | `{facts: Fact[]}` |
| POST | `/me/facts` | `{statement, visibility:"public", question?}` | (unused by the client; likely `{fact}`) |
| PATCH | `/me/facts/:id` | `{statement}` (and probably `visibility`) | `{fact, introduction_updated:boolean}` |
| DELETE | `/me/facts/:id` | — | — |
| GET | `/me/questions` | — | `{questions: VisitorQuestion[]}` (open only) |
| GET | `/me/questions/count` | — | `{count:number}` |
| POST | `/me/questions/:id/answer` | `{text, visibility:"public"}` | creates a fact (origin `owner`, `question` set), closes the question |
| POST | `/me/questions/:id/dismiss` | — | — |
| GET | `/me/interview-questions` | — | `{questions: InterviewQuestion[]}` (skipped story questions) |
| POST | `/me/interview-questions/:id/answer` | `{text, visibility:"public"}` | — |
| POST | `/me/interview-questions/:id/dismiss` | — | — |
| GET | `/me/sources` | — | `{sources: Source[]}` |
| POST | `/me/sources/upload` | multipart `file`, `visibility` | `{source}` |
| POST | `/me/sources/text` | `{title, text, visibility}` | `{source}` |
| POST | `/me/sources/url` | `{url, whole_site:boolean, visibility}` | `{source}` |
| POST | `/me/sources/:id/refresh` | — | `{source}` (re-ingest) |
| DELETE | `/me/sources/:id` | — | — |
| POST | `/me/instructions/suggest` | `{title, rules:string[]}` | `{rules:string[]}` (only new rules) |
| POST | `/me/instructions/generate` | `{prompt, sections:Section[]}` | `{sections:Section[]}` |
| GET | `/me/notifications` | — | `{notifications:{inbox:boolean}}` |
| PATCH | `/me/notifications` | `{inbox:boolean}` | `{notifications}` |
| GET | `/me/conversations` | — | `{conversations: ConversationSummary[]}` (newest first) |
| GET | `/me/conversations/:id` | — | `{conversation:{id?, messages: ConversationMessage[]}}` |
| GET | `/me/stories` | — | `{stories: StoriesOverview}` |
| POST | `/story/start` | `{target?}` | `{interview: Interview}` (creates a new interview or resumes the in-progress one for that target) |
| GET | `/interview/current` | — | `{interview: Interview}` |
| POST | `/interview/:id/answer` | `{question_id, text}` | `{interview}` |
| POST | `/interview/:id/skip` | `{question_id}` | `{interview}`. 409 if the question already changed. |
| POST | `/interview/:id/finish` | — | `{reveal}` (client reads facts from `interview.story_facts`) |
| POST (stream) | `/me/preview/chat` (`/api/twin/me/preview/chat`) | AI SDK chat request | UI message stream (§4.6). Uses saved settings and **does not log** a conversation. |

### 4.3 Public endpoints
| Method | Path | Notes |
|---|---|---|
| GET | `/public/:slug/conversations/:conversationId` | **[observed]** header `X-Visitor-Key: <key>` → `{conversation}` (restores a visitor's own chat) |
| GET | `/public/:slug` | **[inferred]** public profile: `{display_name, first_name, headline, introduction/about, topics[], suggested_questions[], profile sections (experience/projects/education/certifications/awards/skills), links (if profile_links)}`. 404 unless published. |
| POST (stream) | `/public/:slug/chat` | **[inferred]** same protocol as preview. Headers `X-Visitor-Key`; body has `conversation_id?`. The server creates or appends a conversation, logs unanswered questions to the owner inbox (dedupe and `asked_count++`), returns a conversation id via a data part or header [inferred], and rate-limits per visitor key and IP [inferred]. |

### 4.4 Unknown or legacy endpoints in the path list
- `/api/twin${e}` is the generic proxy.
- `/runs`, `/runs/stream`, `/threads`, `/projects/threads` belong to other features (resumeup-gpt), not Twinny.

### 4.5 Next.js route handlers to build
- `app/api/twin/[...path]/route.ts`: authenticated proxy (or a direct implementation) for all of §4.2.
- `app/api/twin/me/preview/chat/route.ts`: streaming.
- `app/api/twin/public/[slug]/chat/route.ts` and `.../conversations/[id]/route.ts`: unauthenticated, streaming.
- `app/api/twin/profile-saved/route.ts`.
- `app/api/profile/import/stream/route.ts`: owned by the profile spec, reused here.

### 4.6 Chat streaming format [observed client library; server shape inferred]
- The client is `useChatRuntime({transport: new AssistantChatTransport({api, body: () => extraBody}), messages: initialMessages})` (assistant-ui plus AI SDK v5).
- **Request**: `POST {api}`, JSON `{id, messages: UIMessage[], trigger:"submit-message"|"regenerate-message", messageId?, ...body}`. assistant-ui may also add `system`/`tools` fields; the server should ignore them. Each `UIMessage` is `{id, role:"user"|"assistant", parts:[{type:"text", text}]}`.
- **Response**: AI SDK **UI Message Stream** over SSE. Header `x-vercel-ai-ui-message-stream: v1`, `Content-Type: text/event-stream`. Events are `data: {json}\n\n`:
  - `{"type":"start","messageId":"..."}`
  - `{"type":"text-start","id":"t1"}`, then repeated `{"type":"text-delta","id":"t1","delta":"..."}`, then `{"type":"text-end","id":"t1"}`
  - `{"type":"data-twin-sources","data":{"sources":[{"label":"Resume","text":"…supporting passage…"},{"label":"Story · Senior Backend Engineer","text":"…"}]}}` [observed part name and fields `label`, `text`]
  - `{"type":"data-twin-check","data":{"answered":false,"failed":false,"question":"Have you worked with Figma variables?"}}` [observed fields]
  - `{"type":"finish"}` then `data: [DONE]`
  - Errors: `{"type":"error","errorText":"…"}`. The client shows the string, or a JSON `{message|detail}`.
- assistant-ui maps `data-<name>` parts to the `by_name` renderers `twin-sources` and `twin-check` [observed].
- A conversation id for public chats could be carried in a `data-twin-conversation` part or a response header [inferred; pick one].

---

## 5. Data models (field names as seen in code)

### 5.1 Twin [observed unless noted]
```ts
type TwinStatus = "draft" | "interviewing" | "ready" | "published";
interface Twin {
  id?: string;                 // [inferred]
  slug: string;
  status: TwinStatus;
  display_name: string;        // may be ALL CAPS; normalised client-side
  suggested_questions: string[];
  published_at?: string | null;
  updating?: boolean;          // re-learning after profile change
  counts: { open_questions: number; conversations: number; public_facts: number; private_facts: number };
  persona: Persona;
  introduction?: string;       // [inferred] "Twinny's introduction" regenerated on fact edits
  topics?: string[];           // [inferred] "Ask me about: …"
}
interface Persona {
  tone: "friendly" | "professional" | "neutral";
  length: "concise" | "standard" | "thorough";
  allow: { salary: boolean; availability: boolean; profile_links: boolean };
  practical: Record<"pay"|"notice"|"work_permit"|"relocation", { value: string; share: boolean | null }>;
  sections: { id: string; title: string; rules: string[] }[];
}
```
Defaults [inferred from copy "Off by default"]: `tone:"friendly"` (?), `length:"standard"`, every `allow` flag false, every practical `share:null`, `sections: []`.

### 5.2 Source [observed]
```ts
interface Source {
  id: string;
  kind: "document" | "text" | "website";
  mode?: "page" | "site";       // website only; "site" = whole-site crawl (≤50 pages, same site)
  title?: string; file_name?: string; url?: string;
  status: "pending" | "processing" | "ready" | "failed";
  passages?: number;            // chunk count when ready
  error?: string;               // when failed
  visibility?: "public" | "private"; // always "public" from the current UI
  created_at?: string;          // [inferred]
}
```

### 5.3 Fact (knowledge atom) [observed]
```ts
interface Fact {
  id: string;
  statement: string;            // first-person sentence in the user's words
  category: "decision"|"impact"|"motivation"|"working_style"|"skill_evidence"|"project"|"education"|"goal"|"compensation"|"availability"|"personal"|"answer";
  origin: "source" | "interview" | "owner";   // resume | story | added by owner (inbox answer / teach-it)
  added?: boolean;              // true = added manually (counts toward the knowledge step)
  label?: string;               // grouping label, e.g. "Senior Backend Engineer · Northwind · 2021–2024"
  question?: string;            // when it answers a question → "Answer to: {question}"
  visibility?: "public" | "private";          // "🔒 Only you" when private
  step?: number; topic?: string;              // story facts: step index + topic (see §2.8)
}
```
Category labels: Decision, Impact, Motivation, How you work, Skill in practice, Project, Education, What's next, Pay, Availability, Personal, Your answer. Fallback: "Fact".

### 5.4 Questions
```ts
interface VisitorQuestion { id: string; question: string; asked_count: number; last_asked_at: string; }   // [observed]
interface InterviewQuestion { id: string; question: string; anchor_label?: string; example?: string; }  // [observed]
```

### 5.5 Stories and interview [observed]
```ts
interface StoryTarget {
  target: string;               // id passed to /story/start
  label: string;                // "Title · Company · 2021–2024" (date part optional) or "Your career story"
  section: "career" | "work-experience" | "project" | "education";
  stories: number; facts: number; in_progress: boolean;
}
interface StoriesOverview { career: StoryTarget; entries: StoryTarget[]; }
interface Interview {
  interview_id: string;
  status: "in_progress" | "finished" | string;
  question: { id: string; question: string; example?: string; topic?: string; is_follow_up?: boolean } | null;
  saving: boolean;              // server is still processing the last answer
  can_finish: boolean;
  progress: { done: number; target: number };
  facts: Fact[];                // all facts so far in this interview
  new_fact_ids: string[];       // facts created by the last answer
  story?: { label: string };
  story_facts?: Fact[];         // for the recap (with step/topic)
}
```

### 5.6 Conversations [observed]
```ts
interface ConversationSummary { id: string; preview: string; message_count: number; last_message_at: string; }
interface ConversationMessage { id: string; role: "visitor" | "twin"; text: string; answered?: boolean; sources: { label: string; text?: string }[]; }
```

### 5.7 Notifications: `{ inbox: boolean }` [observed]

### 5.8 Suggested DB schema (rebuild) [inferred]
- `twins` (user_id PK/unique, slug unique, status, display_name, introduction, topics jsonb, suggested_questions jsonb, persona jsonb, published_at, updating, created_at, updated_at)
- `twin_sources` (id, twin_id, kind, mode, title, file_name, storage_key, url, status, passages, error, visibility, created_at)
- `twin_passages` (id, source_id, twin_id, text, embedding vector, meta)
- `twin_facts` (id, twin_id, statement, category, origin, added, label, question, visibility, step, topic, interview_id, source_ref, embedding, created_at)
- `twin_story_targets` (derived from profile entries; id/target, section, label)
- `twin_interviews` (id, twin_id, target, status, plan jsonb, progress, created_at, finished_at) + `twin_interview_questions` (id, interview_id, question, example, topic, is_follow_up, status: asked|answered|skipped|dismissed, answer_text)
- `twin_visitor_questions` (id, twin_id, question, normalized_hash, asked_count, last_asked_at, status: open|answered|dismissed)
- `twin_conversations` (id, twin_id, visitor_key_hash, created_at, last_message_at, message_count, preview) + `twin_messages` (id, conversation_id, role, text, answered, sources jsonb, created_at)
- `twin_notification_prefs` (user_id, inbox boolean, last_inbox_email_at)
- `reserved_slugs` (slug)
- `mcp_keys` (id, user_id, key_prefix, key_hash, key_encrypted, name, created_at, last_used_at, revoked_at) + OAuth tables (clients, auth codes, tokens)

---

## 6. Answering behaviour (server-side) [inferred from copy; must implement]

### 6.1 Retrieval and generation
- Context per question:
  - (a) the owner's resume/profile, which is always available ("Twinny also reads your resume itself");
  - (b) public facts (all origins);
  - (c) retrieved passages from ready sources (vector search, top-k);
  - (d) persona (tone, length, rules sections);
  - (e) practical hiring details per share setting;
  - (f) profile links if `allow.profile_links`.
- First-person voice ("Hi, I'm {firstName}'s Twinny"; answers like "I led the redesign…"). Tone maps to `friendly|professional|neutral`; length to `concise` (1–2 sentences), `standard` (a short paragraph), `thorough` (detailed).
- **Never guess**: if the context doesn't support an answer, reply along the lines of "I don't know that one yet, so I won't guess. I've saved your question for {firstName}.", emit `data-twin-check {answered:false, question}`, and create or bump a `VisitorQuestion` (dedupe by normalised text, `asked_count++`, `last_asked_at=now`). Only for public chats, not preview.
- **Sources**: emit `data-twin-sources` with labels such as "Resume", "Story · {role}", "{file title}", "Note", "{link title}" and the supporting passage `text`. Labels are de-duplicated client-side.
- **Rules** can only make it more careful: they are appended as constraints and must never unlock unsupported claims.
- **Hiring details**:
  - `share:true` with a value: quote the value "exactly as written".
  - `share:true` with no value: say it hasn't been told, and log the question.
  - `share:false`: say the candidate prefers to talk about it directly, and pass the question on (logged as unanswered).
  - `share:null`: pay and notice → "can't speak to this"; work permit and relocation → "hasn't been told", passed on.
- Email and phone are **never** disclosed. PII is stripped from uploaded documents at ingest ("Email addresses and phone numbers are left out").
- Private facts (`visibility:"private"`) are excluded from public answers and the publish preview counts, but used in the owner preview? [open question; the code always sends `"public"` now].
- `failed:true` in the twin-check means generation failed (the teach box is hidden).

### 6.2 Ingestion
- Files (pdf/doc/docx/ppt/pptx/txt/md/csv/png/jpg/jpeg/webp, ≤10 MB): extract text (OCR images and slides), strip email/phone, chunk into "passages", embed, status → ready. Failures set `error`.
- Links: fetch a single page, an online PDF or a public Google Doc. `whole_site` crawls up to **50 pages on the same site** starting from the URL.
- Notes: text ≤200,000 chars, chunked and embedded. Optionally extract facts.
- "Read it again" re-runs ingestion.
- "Twinny reads it in a minute or two" (empty-state copy).

### 6.3 Building from the resume
- `POST /build` (~30 s, "Ready in about half a minute"):
  - extracts resume facts (`origin:"source"`, with labels per role/project/school);
  - writes the introduction ("Writing Twinny's introduction") and `suggested_questions`;
  - generates the slug from the name;
  - creates story targets from profile entries;
  - status → `ready` (or `published` for the auto-publish path from the profile).
- Fact edits regenerate the introduction (`introduction_updated`).

### 6.4 Story interview generation
- `/story/start` plans 3–4 recruiter-style questions for the target ("Choosing what a recruiter would ask" / "Planning your story"). The topics follow situation → action → result (plus decision/impact/motivation/working_style/next). The career story follows how I started → turning point → what ties it together → what's next.
- Each question includes an `example` answer with `[blanks]`.
- After each answer:
  - asynchronously (`saving:true`) extract facts in the user's words (`new_fact_ids`);
  - optionally ask **one follow-up** (`is_follow_up`) when the answer is thin.
- Skipped questions become `InterviewQuestion`s in the inbox.
- `can_finish` when the target count is reached. Finishing persists `story_facts` with step/topic and increments the target's `stories`/`facts`.
- Users can stop early ("Done for now? Save my story").

### 6.5 Rules generation
- `suggest`: given a section title and existing rules, return only *new* rules (none if nothing useful).
- `generate`: draft all sections from the knowledge base, with an optional steering prompt (≤1000 chars), respecting the 20,000-char budget. The draft is returned unsaved.

---

## 7. Algorithms and constants (quick reference)

1. **Readiness**: weights resume 25 / knowledge 25 / hiring 15 / preview 15 / publish 20 = 100.
2. **Hiring done** [observed]:
```js
const legacy = { pay: persona.allow?.salary, notice: persona.allow?.availability };
isHiringDone = ["pay","notice","work_permit","relocation"].every(k => {
  const s = persona.practical?.[k]?.share;
  return s === true || s === false || (s == null && !persona.practical?.[k] && !!legacy[k]);
});
```
3. **Knowledge done**: `sources.length > 0 || facts.some(f => f.origin === "owner" || f.added === true)`.
4. **Slug**: normalise `[^a-z0-9]+ → "-"`, strip leading/trailing "-", 3–48 chars, uniqueness plus a reserved list, check debounce 400 ms.
5. **Limits**:

| Limit | Value |
|---|---|
| chat input | 4000 |
| interview answer | 6000 |
| inbox/teach/fact edit | 2000 |
| rule | 2000 |
| section title | 120 |
| rules budget | 20,000 chars total |
| generate prompt | 1000 |
| note title | 200 |
| note text | 200,000 |
| URL | 2000 |
| practical value | 200 |
| upload | ≤10 files, 10 MB each |
| resume for build | pdf/docx ≤2 MB |
| whole site | ≤50 pages |

6. **Polling**:

| What | Interval | Cap |
|---|---|---|
| sources while pending | 3 s | — |
| interview saving | 1.5 s | 30 tries |
| profile auto-build | 5 s | 36 tries |
| updating | 5 s | 48 tries |
| `/me` and question count on window focus | ≥60 s apart | — |
| nudge cache | 60 s | — |

7. **timeAgo** [observed]: <1 min "just now"; <60 "{m} min ago"; <24 h "{h} h ago"; 1 day "1 day ago"; <7 "{d} days ago"; else `toLocaleDateString({day:"numeric", month:"short"})`.
8. **Toast durations**: interview notice 2.8 s / 4.2 s with detail; copy check 1.6 s.
9. **Name normalisation** [observed]: if `name === name.toUpperCase()`, lowercase it and capitalise after start, space, `'` or `-`. First name = first whitespace token.
10. **Twin progress bar** during setup (§2.4).
11. **Theme tokens** (`.twin-root`) [observed CSS]:

| Token | Value |
|---|---|
| `--twin-accent` | agency primary, default `#4900ff` |
| `--twin-wash` | `#f6f3ff` |
| `--twin-surface` | `#fff` |
| `--twin-ink` | `#221e36` |
| `--twin-muted` | `#6b6680` |
| `--twin-faint` | `#736e88` |
| `--twin-line` | `#e7e1f4` |
| `--twin-fact` | `#faf8ff` |
| `--twin-accent-soft` | `color-mix(in srgb, accent 9%, #fff)` |
| `--twin-accent-ink` | `color-mix(in oklab, accent 78%, #000)` |

   - `.twin-onboarding` overrides: wash `#fcfcfd`, ink `#101828`, muted `#5d6474`, faint `#8a909c`, line `#eaecf0`, fact `#f6f7f9`.
   - Serif font `--font-twin-serif: "Alegreya"`. UI font features `cv02 cv03 cv04 cv11` (Inter).
   - Progress track: 3 px with an indeterminate animation.
12. **Analytics events** (PostHog; `feature:"twinny"`) [observed]:
    - Setup and build: `twin_setup_viewed`, `twin_setup_step_done{step}`, `twin_checklist_step_clicked{step}`, `twin_build_started{from_resume,step}`, `twin_built`, `twin_resume_uploaded{type,bytes}`, `twin_profile_instead`.
    - Link and publishing: `twin_link_copied{placement}`, `twin_link_changed`, `twin_share_linkedin`, `twin_published{placement?,automatic?}`, `twin_unpublished`, `twin_publish_item_removed{kind}`.
    - Knowledge and settings: `twin_tried`, `twin_settings_saved{…}`, `twin_source_added{kind,…}`, `twin_inbox_answered|dismissed{kind}`.
    - Stories: `twin_story_opened{about,intro?,placement?}`, `twin_story_finished{then?}`, `twin_story_question_answered{topic,follow_up,done,target,chars}`, `twin_story_question_skipped`.
    - Intro, launch, rail, email: `twin_intro_step`, `twin_launch_shown|clicked|dismissed`, `twin_rail_shown|cta`, `twin_email_pref_changed`.
    - Modals: `twin_modal_{shown|cta|dismissed}{modal: try|publish|story|welcome|public_welcome|launch}`.
    - Nudges and public: `twin_nudge_{shown|clicked|dismissed}{source,placement,kind}`, `twin_public_cta{cta,slug,surface}`.
13. **localStorage keys** (rename the prefix to our brand):
    - `resumeup.twin-setup.{uid}`
    - `resumeup.twin-previewed.{uid}`
    - `resumeup.twinny-voice`
    - `resumeup:twinny-story-intro-seen`
    - `resumeup.twinny-launch-seen.{uid}`
    - `resumeup.twin-nudge.{uid}`
    - `resumeup:twinny-preview-card-dismissed`
    - public visitor key and conversation id [inferred]
14. **Window event** `twin:inbox` (detail = open question count) keeps the sidebar badge in sync.

---

## 8. Visibility, privacy and lead capture

- **Visibility of content**:
  - [observed] Every write from the current UI sends `visibility:"public"`.
  - The type supports `"private"`: older strings have "Who can see this: Only me / Anyone can see" and "🔒 Only you", and FinishReveal says "anything marked private stays with you".
  - Rebuild: keep the field. Optionally expose a visibility selector on facts (controls.tsx: "Only me" / "Anyone can see").
- **Draft vs published**: only the owner can chat (preview) until published. Unpublishing takes the link offline at once.
- **Publish review** lists everything beyond the resume and allows removal before publishing.
- **Lead capture**: **none observed**.
  - No strings ask recruiters for a name, email or company.
  - The public page says "Nothing to sign up for on their side" (marketing).
  - Conversations are anonymous and keyed by a browser visitor key.
  - Rebuild: no lead form. Optionally add one later behind a flag.
- **Notifications**: the inbox email digest only (at most one per day). No in-app notification centre beyond the badge and counts.
- **Consent**: "By chatting you agree to the Terms and Privacy Policy" on the public page; "Twinny is an AI" disclaimer.

---

## 9. Plan gating

- **Original** [observed]:
  - The `/dashboard/twinny` page, settings tabs and nudges are gated by `menu_json` entries (`twin`, `mcp_server`) supplied per agency and plan by `getUserDetails()`.
  - Nudges also require `agency_is_our_platform === true`. TwinWelcome says "Free to start".
  - No credit counters or upgrade modals were found in the Twinny code.
- **Rebuild**:
  - Everything is unlocked for every user, at the top plan, with no payment.
  - Always include `twin` and `mcp_server` in the menu.
  - Drop the `agency_is_our_platform` check.
  - No per-feature quotas apart from the technical limits in §7.5.
  - Keep sensible abuse limits on public chat: per IP and visitor key, e.g. 30 messages per 10 min [inferred].

---

## 10. Open questions and gaps

1. **Public page bundle not captured**. The exact layout of `/twinny/[slug]` (profile vs chat split, route segments such as `/twinny/{slug}/chat`?), the public API paths (`/public/:slug`, `/public/:slug/chat`), the visitor-key generation, and how the conversation id returns to the client are all inferred. Recommend capturing `app_[locale]_twinny_[slug]_page-*.js` if possible.
2. **Response shapes not seen**: `POST /build` → `build`, `/interview/:id/finish` → `reveal`, `/me/facts` POST response, the public profile payload.
3. **Interview planning details**: question count per story (copy says 3–4), when follow-ups trigger, career-story steps vs topics. These are server-side and unknown.
4. **Private visibility**: whether private facts are used in the owner preview, and whether a UI to set it still exists (current code is public-only).
5. **Slug reserved list and default slug format**: unknown. Reason codes are known.
6. **Rate limits, chat model, embedding model, retrieval k, crawl rules** (robots, same-origin definition): unknown.
7. **MCP tool ids and schemas**: only marketing names and descriptions are known. The OAuth server endpoints (`/.well-known/oauth-authorization-server`, `/authorize`, `/token`, `/register`) and the consent screen UI are not in the captured client.
8. **Twinny email content/template** and send time: unknown.
9. `TwinIntro` "How it works" / "Common questions" items are not in the dictionary (likely hard-coded or removed).
10. `profile/twinny/TwinnyView` and `TwinnyStatusCard` (an alternate embedded workbench inside the profile page) are known only by strings. Their behaviour mirrors MyTwin tabs (Knowledge/Customize/Hiring details/Conversations).
11. `/api/twin/profile-saved` semantics: whether it always auto-publishes (copy says it does) or only builds. The rebuild should decide whether a first auto-publish is desirable.
