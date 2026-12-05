# Headstart

Headstart is an AI job-search agent: a rebuild of app.hiringnow.ai with every feature of the top plan and no payments. Everyone gets the top plan, and there are no upgrade buttons, paywalls or credit checks. The usage counters the original has are kept (1,000 auto-applies a month, 10 search lanes).

What it does:

- **Profile and onboarding.** Sign in with an email code, a password or Google. Upload a résumé, check what was read, and answer the employment questions forms ask. That one profile powers everything below.
- **Jobs.** A live index read from public ATS boards (Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, Recruitee), polled every 5 minutes. Every posting is enriched and scored 0–100 against your profile and preferences. You also get:
  - lanes: saved searches, each with its own match bar;
  - an activity feed;
  - a job-search agent chat that sets the board's filters for you;
  - "add a link" for postings the index missed.
- **Auto-Apply.** A [browser-use](https://github.com/browser-use/browser-use) agent finds its way through the employer's site and fills the employer's form with your answers and a tailored résumé. When only you can answer a question it asks you, and it holds every application for your approval (or applies your lane's approve-in-advance rules). Each application gets a full receipt.
- **Documents.** A résumé builder with 24 templates and PDF/DOCX export, an analyzer and a 42-check ATS checker, tailoring to a job description, LinkedIn import, translation and share links. Also cover and resignation letter builders.
- **Tracker.** A kanban or list of your applications, with notes, checklists, contacts, interviews, email templates and linked documents.
- **Tools.** An AI Assistant chat that can drive the builders, 13 free tools, mock interviews with a scored report, and interview prep.
- **Twinny.** An AI twin of you, built from your profile and the stories you add. You publish it at `/twinny/:slug`; recruiters chat with it, and questions it can't answer come back to you.
- **MCP server.** A real MCP endpoint at `/mcp` (streamable HTTP) so AI assistants can read and edit your résumés. It connects through OAuth sign-in or a private link.
- **Agency (white-label) admin.** Brand and theme, email templates, user management and "view as user".

## Setup

Requirements: Node ≥ 22.18 (it runs TypeScript natively), pnpm, Google Chrome (headless, used for PDFs and Auto-Apply), and [uv](https://docs.astral.sh/uv) for the browser agent. Install the agent once with `pnpm browser-use:setup` and the crawler with `pnpm crawl:setup`.

```sh
pnpm install
cp .env.example .env        # add OPENROUTER_API_KEY at least
pnpm dev                    # API on :4540, web on :4541 (Vite proxies /api, /mcp, /uploads)
```

Open http://localhost:4541. The first account created becomes the agency admin. Without `RESEND_API_KEY`, the sign-in screen shows the verification code itself (never in production).

For production, run `pnpm build` and then `pnpm start`. The API serves the built web app from `web/dist` on one port. Set `APP_URL` and `WEB_URL` to that origin.

## Environment variables

`.env.example` lists every variable. The main ones:

| Variable | What it does |
|---|---|
| `OPENROUTER_API_KEY` | Needed for every AI feature (import, tailoring, writing, chat, scoring help, Twinny, interviews). Without it the app runs and AI calls return "AI is not configured" with a recovery hint. |
| `APPLY_LIVE` | Set it to `1` to let Auto-Apply press the employer's final submit. That only happens after the user approves. When unset, applications are filled end to end and stop before submit, recorded as "Test run". |
| `CHROME_PATH` | Path to Chrome or Chromium. The default is `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`. It always runs headless. |
| `RESEND_API_KEY` | Sends email through Resend. Without it, email is logged to the console. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | "Sign in with Google" and Gmail inbox connect (Auto-Apply reads verification codes, read-only). |
| `APP_URL` | The API's public origin. Used for OAuth callbacks, emailed links and secure cookies. |
| `WEB_URL` | The web app's origin: `:4541` in development, the same as `APP_URL` in production. Used for MCP OAuth consent and links. |

Others: `PUBLIC_URL` (Twinny links), `MS_CLIENT_ID`/`MS_CLIENT_SECRET` (Outlook), `APP_SECRET` (encryption key for stored tokens and passwords), `DATA_DIR`/`DB_PATH`, `JOBS_INGEST=0`, `JOBS_LLM_ENRICH=0`, `MODEL_*` overrides, `VITE_EXTENSION_URL`.

## Scripts

| Script | What it does |
|---|---|
| `pnpm dev` | API with `--watch` on 4540 and Vite on 4541 |
| `pnpm build` | Builds the web app into `web/dist` |
| `pnpm start` | Runs the API, which also serves `web/dist` |
| `pnpm test` | `node:test` suites in `tests/*.test.ts`. Each file gets its own temporary database and the mock OpenRouter, and nothing touches the network. |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm e2e` | Browser end-to-end run (`tests/e2e/run.ts`), described below |
| `pnpm ingest` | One ingestion pass against the public job boards. Options: `--all`, `--vendor=greenhouse`, `--source=<id>`, `--limit=N`. |

### End-to-end run

`pnpm e2e` does the following:

1. Builds the web app.
2. Starts the API on a temporary database with the mock OpenRouter (`scripts/mock-openrouter.ts`).
3. Seeds the job index from in-memory fixture boards through the real ingestion code, with no network.
4. Serves a local Greenhouse-like application form.
5. Drives a single headless Chrome through the main journeys:
   - sign-up, onboarding with a résumé PDF, then profile, preferences and a lane;
   - the board, job detail, tailoring and a kanban drag;
   - builder edits, a template change and a PDF download;
   - a cover letter and an ATS check;
   - a dry-run Auto-Apply through to its receipt;
   - Twinny publish and a public chat;
   - MCP over HTTP;
   - the assistant, a mock interview, and the agency "view as user".

Each step makes assertions and saves a screenshot to `tests/e2e/out/` (gitignored). The browser can't reach anything except the local servers. Set `E2E_SKIP_BUILD=1` to reuse an existing build.

## Resume files and uploads

- **PDFs are built to be read by applicant systems.** Fonts are embedded from local static files (`server/areas/documents/fonts.ts`), never fetched at render time; the PDF is tagged and titled; headings stay real words.
- **Every resume is read back before it is sent.** `server/areas/documents/readable.ts` extracts the text from the finished PDF and compares it with the resume (name, email, phone, headings, entries, word coverage). If the chosen template does not read back, the application uses the plain layout of the same resume and says so in its activity log. Ledger is the one template that currently needs this.
- **Tailoring uses the posting's own terms only with proof.** A term new to the resume needs a word-for-word quote from the resume behind it; a named tool, language or certification is never added.
- **Uploads are confirmed, not assumed.** After attaching, the worker waits for the site to finish, treats the site's own error as a refusal, retries once with a Word version, and never counts a dropped file as attached. `APPLY_UPLOAD_TIMEOUT_MS` (default 25000) bounds the wait.

## Architecture

Read `docs/ARCHITECTURE.md` first. It covers the stack (Hono with `node:sqlite`, React 19 with Vite and Tailwind v4, OpenRouter, playwright-core), the conventions, the nine areas and who owns what, the cross-area public modules, and the safety rules. Behaviour, copy and data shapes come from the specs in `docs/spec/01..06`. `docs/PARITY.md` tracks, section by section, what matches the original and what doesn't yet.

```
server/            Hono API: lib/ (db, auth, ai, jobs queue, files, email, profile), areas/<area>/, db/migrations/
web/src/           React app: shell/, components/ui.tsx, areas/<area>/
tests/             node:test suites + fixtures; tests/e2e/run.ts
scripts/           dev runner, mock OpenRouter, one-off ingestion
docs/              ARCHITECTURE.md, PARITY.md, spec/, recon/ (reference only — never execute recon/chunks)
```

## Safety notes

- **Auto-Apply never submits on its own.** A real submission needs the user's approval, either per application or in advance through a lane's rules. The server must also run with `APPLY_LIVE=1`, and the user's test mode must be off. Otherwise the worker stops before the final submit.
- **Answers come only from the user.** Form answers and tailored résumés use only what the user wrote. When the profile has no answer, the application waits in "Needs you"; it never invents one. Answers the user gives are remembered for the next form, and the user can correct or forget them.
- **Ingestion is polite.** It reads only public job-board APIs and pages, with concurrency limits, backoff and ETags, and identifies itself as `User-Agent: HeadstartBot/1.0`.
- **Inbox access is narrow.** It is read-only and limited to verification emails triggered by the user's own applications. Codes are used and not kept. Disconnecting revokes access at the provider.
- **Secrets are encrypted at rest.** Stored OAuth tokens and job-site passwords use AES-256-GCM (`APP_SECRET`, or a generated key in `DATA_DIR`).
- **The job index is crawled with [Scrapy](https://scrapy.org)** (`crawler/`), in three spiders. `discover` finds employers' boards in the public Common Crawl index (static index files, nothing is asked of any employer). `verify` keeps the boards that are live with jobs, on the hiring system's own public feed. `boards` reads the boards that are due: polite per-host limits, AutoThrottle, and conditional requests so an unchanged board costs one small answer. The server hands it work and takes its results (`server/areas/jobs/crawl.ts`); parsing, dedupe, closing and scheduling stay in `ingest.ts`. Discovered boards are read daily, and more often only while they keep changing. Run `pnpm crawl status` to see where things stand. A stored posting takes about 23 KB, so `pnpm crawl import` only adds as many boards as the disk can hold.
- **A job is re-checked with the employer's own system right before applying.** If it is no longer listed, the application stops as "This posting closed" and nothing is sent.
- **browser-use decides where to click, never what to say or whether to send.** It is pinned to the 0.13 line: 1.x lets the model run Python as the server's user while it reads employers' pages. Its actions are a short list (`browser-agent/agent.py`): no scripts, files, searches or free navigation. It can only type values the answer engine issued. The server attaches documents and fills password fields. Two separate guards hold back the final submit: one inside the page and one on the boards' own submission requests (`server/areas/apply/browser/guard.ts`). browser-use telemetry and cloud sync are off. CAPTCHAs are never attempted.
- **Chrome is always headless,** both for PDFs and for Auto-Apply. Tests and the e2e run only ever use local fixtures, never real employers or external services.
