# وظيفتك | Waziftak — منصة وظائف

**تطوير: إسلام أبو حمر · Developed by Eslam Abuhamer**

**Live:** https://waziftak-jobs.vercel.app (legacy https://hireloom-job-board.vercel.app still works)
**Health:** https://waziftak-jobs.vercel.app/api/health
**API docs (in-app):** open the live site → “API docs”, or fetch `/openapi.json`

> **Rebrand note (2026-12-13):** the platform was renamed from “Hireloom” to
> **«وظيفتك | Waziftak»**. The live URL above stays the same, and some
> *internal* identifiers deliberately keep the legacy `hireloom` name so
> nothing breaks: the PostgreSQL schema/tables/indexes (`hireloom.*`), the
> seeded starter-account emails (`*@hireloom.app`), the direct-posting
> `source='hireloom'` value, browser `localStorage` keys
> (`hireloom-session-v1`, `hireloom-lang`, …), the Vercel project name
> (`hireloom-job-board`), `/api/health`'s `service`/`schema` fields, and the
> aggregator's systemd unit/user/paths on InstaBox. Everything user-facing
> (site, SEO, emails, API docs, brand assets) says وظيفتك | Waziftak.

«وظيفتك» (Waziftak) is a bilingual (Arabic/English) job platform built to fix the three things job seekers hate most:
hidden salaries, applying into a void, and irrelevant listings. Every job
shows its salary band and a **skill-match score** before you apply, and every
application is tracked **stage by stage** (Applied → Screening → Interview →
Offer → Hired) instead of disappearing into silence.

All product data — accounts, companies, jobs, saved roles, applications,
alerts — lives in **PostgreSQL** (schema `hireloom`) behind the Next.js Route Handlers in [`app/api/`](app/api/) (logic in
[`server/handlers/`](server/handlers/)). The browser keeps only the session token
and the compare selection in `localStorage`; everything else is server-side
and follows the user across devices and browsers.

## Accounts & admin provisioning (no demo credentials)

There are **no starter/demo passwords** and no one-click sign-in buttons.
Seeded starter rows are locked with random unguessable password hashes.
Anyone can register a real seeker or company account.

The operator provisions the admin account through deployment environment
variables (never committed): set `ADMIN_BOOTSTRAP_EMAIL` and
`ADMIN_BOOTSTRAP_PASSWORD` (12+ characters) in Vercel, redeploy, then sign
in and change the password from the profile page. Rotating the env password
and redeploying re-provisions it and revokes old sessions. For local tests
only, `SEED_ADMIN_PASSWORD` / `SEED_COMPANY_PASSWORD` /
`SEED_SEEKER_PASSWORD` seed known test passwords into a throwaway database.

## Features

### Core
- **Real auth** — register (seeker or company) / sign in / sign out against
  PostgreSQL; passwords hashed with **scrypt** (`node:crypto`), sessions are
  signed **HS256 JWTs** (7-day expiry).
- **Email verification & password reset** — new accounts get a single-use
  verification link (24h expiry; sign-in is not blocked meanwhile, an
  unverified banner offers resend), and “Forgot password?” issues a
  single-use reset link (1h expiry, enumeration-safe response, rate-limited
  per email/IP). Tokens are 32 random bytes stored only as SHA-256 hashes;
  issuing a new link invalidates earlier ones, and a successful reset bumps
  `users.token_version`, revoking every session issued before it. Seeded and
  pre-existing accounts count as verified. Mail goes through the **Resend**
  HTTP API when `RESEND_API_KEY` + `MAIL_FROM` are set; **without a mail
  provider nothing is sent** — messages queue in the `hireloom.email_outbox`
  table with status `queued-no-provider` (treat that table as sensitive: it
  holds the action links until they are used or superseded, then bodies are
  scrubbed), and the API/UI say so instead of claiming delivery.
- **Signed-in password change** — from the dashboard Profile tab (English +
  Arabic labels): the current password must be proven even with a valid
  session, the new password follows the registration rules and must differ
  from the current one, and failed attempts share the login rate limit
  (10 failures per email in 15 minutes → `429`). On success
  `users.token_version` is bumped, so **every other session is signed out**
  and outstanding verification/reset links die, while the response carries
  a **fresh token for the current session** so you stay signed in here; a
  `security` in-app notification records the change
  (`POST /api/auth/change-password`).
- **RBAC enforced in the API** — `admin` / `company` / `seeker`: a seeker
  token posting a job gets `403`, a guest gets `401`, only admins reach the
  admin console, companies only edit/review their own jobs and applicants.
  Job-owner identity is private: `ownerId`/`ownerEmail` are returned only to
  the owner and admins, never in public or seeker job responses.
- **Job posting & management** — companies publish, edit, close, reopen and
  delete roles; changes persist and appear for everyone immediately.
- **Search & filtering** — keyword, category, location, job type, remote-only,
  minimum salary, minimum skill-match, and sorting (newest / best match /
  highest salary / fewest applicants).
- **Compare jobs side by side** — up to **3 open jobs**, persisted as a UI
  preference; the table lines up company, salary band + midpoint, your
  skill-match % and missing skills, location/remote, type, category,
  applicants and posted age, marking the strongest value per row “★ Best”.
- **Saved jobs & application tracking** — saved roles and applications are
  stored per account; watch the stage tracker move as the company advances you.
- **Similar jobs + salary benchmark** — every job page ends with up to three
  *Similar jobs* ranked by shared skills (Jaccard), category, location/remote
  and type, plus a **salary benchmark** vs the category median of open roles.
- **Withdraw & re-apply** — seekers withdraw their own application (terminal
  `Withdrawn` stage remembering where it left); the company sees it marked
  and can no longer advance it; re-applying creates a fresh application.
- **Job alerts** — saved keyword/category/location searches stored per
  account; matching roles surface instantly under the alert.
- **Follow companies** — LinkedIn-style company alerts: any signed-in user
  can follow a company (never their own; guests are prompted to sign in)
  from the companies list, a company page or a job page. Followers get an
  in-app notification the moment the company **publishes a new job** or
  **reopens** a closed/pending one (plain edits do not re-alert). Follower
  counts show on every company card/page, followed companies with their
  open-role counts live in the seeker dashboard's Job alerts tab, and
  follow/unfollow is idempotent (`POST`/`DELETE /api/companies`,
  `GET /api/companies?following=me`; rows in `hireloom.company_follows`).
- **Admin console** — platform stats, moderation queue (one seeded job starts
  `pending`), featuring, removal, and the full user list.
- **In-app notifications** — a bell with unread count for every role: new
  applicants and withdrawals notify the company, stage changes notify the
  seeker, moderation decisions notify the job owner, new postings notify
  admins and the company's followers.
- **Application history** — every stage change is recorded
  (`application_events`) and shown as a timeline on both dashboards.
- **Server-side faceted search** — all filtering, sorting, facet counting
  and pagination happen in PostgreSQL; the client only ever receives one
  page (see “Job filters” below).
- **Profiles** — headline, location and portfolio link per account, with a
  profile-completeness meter for seekers; company applicant lists are
  searchable/filterable by stage.
- **Login rate limiting** — 10 failed attempts per email in 15 minutes
  returns `429`; destructive actions ask for inline confirmation; loading,
  empty and error states are explicit throughout.
- **Documented API** — OpenAPI 3.0 in [`openapi.yaml`](openapi.yaml) /
  [`openapi.json`](openapi.json), rendered in-app under “API docs”, covering
  health, jobs, companies, auth (register/login/logout/me), applications,
  saved jobs, alerts, admin, email verification / password reset
  (`forgot-password`, `reset-password`, `verify-email`,
  `resend-verification`) and signed-in password change
  (`change-password`). `GET /api/health` reports database connectivity,
  seed status and `mailProviderConfigured` without exposing secrets.

- **Arabic / English UI with real RTL** — a persisted language toggle
  (`hireloom-lang`) flips `document.dir` and translates navigation, hero,
  home sections, filters, job cards and apply actions; job titles and
  descriptions stay exactly as their source published them.
- **Organised home page** — hero counters are the real unfiltered platform
  totals from the database (`stats` on `GET /api/jobs`: open jobs, companies,
  distinct sources — never page size or a hard-coded figure), then
  “Recommended for you”, browse-by-category and companies-hiring-now cards
  (Arabic/English labels, open-role counts, sorted descending, show-more
  past 12), then latest jobs with saved searches (persisted locally,
  one-tap re-run) and easy filters. Category values stay English in the
  API/DB; only their display label is translated.
- **Behaviour events + smart recommendations** — signed-in views, saves,
  applications, searches, filters, source clicks, follows and dismissals
  are stored per user (`hireloom.user_events`) and rank “Recommended for
  you” by skill match, category/skill/company affinity, followed
  companies, remote preference, location and typical salary — every card
  shows its reasons in Arabic and English. Tracking can be paused and the
  history deleted from Profile → Recommendation tracking
  (`GET/POST/PATCH/DELETE /api/events`).
- **Company directory search + pagination** — `GET /api/companies?q=&limit=&offset=&page=`
  (default limit 100, max 500; `?id=` returns one company) backs a searchable
  Arabic/English directory that loads 60 companies at a time instead of the
  whole directory on first paint. First visits open Arabic/RTL by default
  (a saved language choice still wins), and `robots.txt`, `sitemap.xml`, a
  PWA manifest and favicon are served from `public/` with canonical/OG URLs
  on https://waziftak-jobs.vercel.app.
- **Ingest safety guards** — a zero-result batch is never treated as a
  complete snapshot (it cannot expire a source's existing jobs; the runner
  and `/api/ingest` both enforce this), and implausible salary bands
  (USD/month max $60k, spread >3x — source typos / merged base+OTE ranges)
  are dropped instead of published.
- **Company salary insight** — company cards show the median published
  salary of their open roles (Glassdoor-style), next to open-role and
  follower counts.

### Job filters (`GET /api/jobs`)

The board holds thousands of aggregated listings, so search is fully
server-side. Multi-value filters accept comma lists and/or repeated
parameters. Invalid enum values return `422`.

| Parameter | Meaning |
|---|---|
| `q` | Multi-word text search: **every** word must match title, company, description, skills, location or category |
| `source` | Listing source (`hireloom`, `remoteok`, `remotive`, …), multi |
| `company` / `companyId` | Company name search (substring) / exact company |
| `location` (`city` alias) | Location text match (substring, case-insensitive) |
| `country` / `cityName` | Hierarchical place filters on stored generated columns `derived_country`/`derived_city` (Egypt + governorates/cities, Gulf, US, UK, EU…, `Remote / Global`, `Other`), multi |
| `region` | Quick place group: `egypt` \| `gulf` \| `europe` \| `asia` \| `americas` \| `remote-global` (else `422`) |
| `subcategory` | Job-family filter on `derived_subcategory` (Frontend, Backend, Full-stack, Mobile, DevOps / Cloud, Data / AI, QA, Security, Design / UX, Product, Marketing, Sales, Support, HR, Finance, Operations…), multi |
| `workMode` | `remote` \| `hybrid` \| `onsite`, multi (`remote=true` still works) |
| `type` | `Full-time` \| `Part-time` \| `Contract` \| `Internship`, multi |
| `level` | `intern` \| `junior` \| `mid` \| `senior` \| `lead` \| `manager`, multi |
| `category` | Category, multi |
| `skills` + `skillsMode` | Skill filter, multi; `any` (default) or `all`, case-insensitive |
| `minSalary` / `maxSalary` / `hasSalary` | Salary band overlap (USD/month); `hasSalary=true` keeps only published salaries |
| `currency` | Only `USD` exists — salaries are normalised to USD/month at ingest; anything else is `422` |
| `postedWithin` | `today` \| `week` \| `month` (on `published_at`, falling back to `created_at`) |
| `language` | `ar` \| `en`, multi |
| `minMatch` | Minimum skill-match %; needs `skills` or a signed-in profile with skills |
| `sort` | `newest` (default) \| `salary_desc` (nulls last; `salary` alias) \| `match` (by `skills` or profile skills) \| `applicants` |
| `limit` / `offset` / `page` | Page size (default 100, max 100), offset, or 1-based `page` when offset is absent (explicit offset wins) |
| `facets=0` | Skip facet counts |

Response: `{ count, total, limit, offset, page, pages, jobs, facets, stats }`,
where `stats` is `{ openJobs, companies, sources }` — unfiltered platform
totals, unaffected by filters or page size (also present with `facets=0`).
`facets` carries counts for `sources`, `categories`, `types`, `workModes`,
`levels`, `languages`, `companies` (top 30), `locations` (top 30), `skills`
(top 30), `countries` (top 40), `cities` (top 40), `subcategories` (top 30),
`postedWithin` and `currencies`; each facet's counts exclude that
facet's own filter, so the UI shows what widening it would yield. The
filter panel (collapsible on mobile, Arabic/English with RTL) shows those
counts next to every option, with clear-all, a results counter and
previous/next + numbered pagination.

**Inferred fields** — external sources rarely publish work mode, level,
language or currency, so the first three are derived deterministically and
stored as indexed PostgreSQL **generated columns**
(`derived_work_mode`/`derived_level`/`derived_language` in `api/_lib.js`,
shared by filters, facets and the per-job fields
`workMode`/`level`/`language`/`currency`; computing them once per row write
instead of re-running regexes over every description per facet query took
the Arabic-language filter from >40s to sub-second on the 7k-job board):
work mode is
`hybrid` when location/title/description say hybrid/هجين, else `remote` when
the remote flag is set or location/title say remote/عن بُعد, else `onsite`;
level comes from the title (intern/junior/senior/lead/manager + Arabic
equivalents, `Internship` type counts as intern, unmarked is `mid`);
language is `ar` when title+description carry ≥20 Arabic letters, else
`en`. Indexes backing the filters (status+published, status+salary,
status+type, GIN on skills, lower(company name)) are created idempotently
in the same DDL migration as the schema.

### Beyond the brief (from comparing Indeed, LinkedIn, Wellfound, Glassdoor, ZipRecruiter)
Indeed/ZipRecruiter win on **saved-search alerts**, LinkedIn on
**profile-driven matching**, Wellfound/Glassdoor on **salary transparency and
company research**, RemoteOK on **aggregation breadth**, Wuzzuf/Bayt/GulfTalent
on **Arabic-first local listings**, and seekers consistently complain about
**application silence**. Waziftak implements those lessons: skill-match
scoring with the exact gap named, job alerts + saved searches, salary
transparency + filters + company median salaries, company pages, the
application stage tracker, behaviour-based recommendations with visible
reasons, Arabic/RTL, and near-real-time aggregation from 20+ public sources with a browser-bot primary layer (verified public listing pages every 30 minutes, Arabic Telegram light tier every 2 minutes, APIs/ATS auxiliary, adaptive daemon scheduling with cache/circuit-breaker/health)
(including Arabic Telegram channels) — plus withdraw/re-apply, side-by-side
compare, and similar-jobs + salary benchmarking. Still missing vs the big
platforms (ordered in the roadmap below): shareable public candidate
profiles, company reviews, candidate↔company messaging, interview
scheduling, resume analysis, skill assessments and verified-company badges.

## Tech stack

- **Frontend:** **Next.js 16 (App Router) + React 19 + TypeScript +
  Tailwind CSS 4**, Arabic-first RTL with English toggle, Cairo font via
  `next/font`, organized design system (tokens + reusable components in
  [`components/ui.tsx`](components/ui.tsx) + `app/globals.css`), responsive
  mobile-first, WCAG-AA-conscious contrast, labelled forms, visible focus,
  skip link, reduced-motion support, skeleton/empty/error states.
  Migrated from Vite on 2026-12-13 with every feature preserved.
- **SEO/SSR:** server-rendered home shell, SSR job pages (`/jobs/[id]`,
  JobPosting JSON-LD) and company pages (`/companies/[id]`) with
  `generateMetadata`, dynamic `sitemap.xml` (jobs + companies) and
  `robots.txt`, Open Graph/Twitter cards, canonical on
  `waziftak-jobs.vercel.app`.
- **Backend:** Next.js Route Handlers in [`app/api/`](app/api/) wrapping the
  proven handlers in [`server/handlers/`](server/handlers/) through
  [`server/adapter.ts`](server/adapter.ts) — same public `/api/*` URLs,
  methods and response shapes (ingest/bot untouched). JWT sessions
  (scrypt passwords), server-side RBAC + validation.
- **Database:** PostgreSQL via `DATABASE_URL` (Neon in production), accessed
  with the `pg` driver. All tables live in a dedicated **`hireloom` schema**
  so the database can be shared with other projects. The schema and starter
  content are created automatically (idempotent migration, seeded once) on
  the first API request — see [`db/schema.sql`](db/schema.sql) for the
  reference DDL. Without `DATABASE_URL` the API honestly answers
  `503 DB_NOT_CONFIGURED` instead of serving sample data.

## Configuration

| Env var | Purpose |
|---|---|
| `DATABASE_URL` (or `POSTGRES_URL`) | PostgreSQL connection string (Neon). Required. |
| `JWT_SECRET` (or `AUTH_SECRET`) | JWT signing secret. If unset, a stable key is derived from `DATABASE_URL`; set it explicitly in production. |
| `RESEND_API_KEY` | Resend API key for verification/reset email. Optional — see below. |
| `MAIL_FROM` | Sender for outgoing mail, e.g. `Waziftak <no-reply@yourdomain>`. Required with `RESEND_API_KEY`. |
| `APP_URL` | Public base URL used to build verification/reset links (e.g. `https://hireloom-job-board.vercel.app`). Falls back to the request host. |
| `INGEST_TOKEN` | Shared secret for `POST /api/ingest` (job aggregation). If unset, ingest refuses safely with 503. |

Email is only actually sent when **both** `RESEND_API_KEY` and `MAIL_FROM`
are set. Until then, verification and reset messages are queued in the
`hireloom.email_outbox` table (`status = 'queued-no-provider'`) and the UI
states that delivery is not configured — no email is claimed sent.

## Run locally

```bash
npm install
cp .env.example .env        # set DATABASE_URL (and JWT_SECRET)
docker compose up -d        # optional: local PostgreSQL 16
npm run dev                 # http://localhost:5173 (UI; API needs `vercel dev` or a deployed API)
npm run build               # type-check + production build
npm test                    # unit + API integration tests, then static verification
```

## API quick tour

```bash
curl /api/health
curl '/api/jobs?category=Engineering&remote=true'
curl -X POST /api/auth/login -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"<your-password>"}'
# → { token, user: { role: "company", ... } }
curl -X POST /api/jobs -H 'authorization: Bearer <token>' \
  -H 'content-type: application/json' -d '{...}'   # seeker token → 403, guest → 401
```

## Job aggregation (real external listings)

Waziftak aggregates real jobs **only where access is public and permitted**.
The **browser bot is the primary source layer** — public listing pages
verified live for robots.txt + terms — because APIs can die, change terms,
or rate-limit; official public APIs/RSS and ATS boards are the auxiliary
layer, and public Telegram channels are the fast Arabic/Egyptian tier.
No login automation, no CAPTCHA/protection bypass, no fake accounts, and
no scraping against site terms. Every external listing is attributed with
a source badge (e.g. “via NoDesk”, “via Telegram”) and applications happen
on the original listing. This is the largest lawful coverage we can run —
it is not, honestly, literally every job on the internet.

Sources are declared in **`aggregator/sources.config.json`** (the source
registry): each entry has `enabled`, `priority`, `limit` and
`intervalMinutes`. **Add coverage without code changes**: append an ATS
company `{name, token}`, a Telegram channel `{username, name}`, or a
browser site `{url, selectors, maxPages, delayMs}` — after the robots +
terms verification below.

| Kind | Sources |
|---|---|
| **Browser bot (primary, every 30 min)** | NoDesk, Authentic Jobs, VueJobs, Elixir Jobs, Jobspresso, Django Jobs, Python Job Board — each its own ingest source `browser-<site>` |
| Telegram public channels (light tier, every 2 min) | `arabengjob` (وظايف مهندسين), `arabonlinework` (فرص عمل عن بعد), `remotejobsarab` (وظائف عن بعد), `remotejobss`, `RemoteJobs`, `wazayefegypt` |
| Public APIs (auxiliary) | RemoteOK, Remotive, Arbeitnow, Jobicy, Himalayas, Working Nomads, **Hacker News** monthly “Ask HN: Who is hiring?” via the public Algolia HN API (193 postings on first fetch, snippet + link back to the HN comment) |
| Public RSS (auxiliary) | We Work Remotely, Jobspresso, CryptoJobsList, **مستقل Mostaql** (official `mostaql.com/rss`, Arabic freelance projects, snippet + link back) |
| Public list page (cautious) | **خمسات Khamsat** `/community/requests` — one request/hour, title + link only (see audit below) |
| ATS boards (config companies) | Greenhouse (24 companies incl. Stripe, Airbnb, Figma, Vercel, Cloudflare, Databricks…; fetched with `content=true` so full descriptions feed skill extraction, stated pay-range parsing and search), Ashby (11 incl. OpenAI, Notion, Ramp, Linear, Supabase…), Lever (Palantir), SmartRecruiters (LVMH). Workable is **disabled** (2026-12-13): its public widget API now returns an empty jobs array for every probed account, so the source only produced false “ok, 0 jobs” health; the fetcher stays for an approved API key. ATS department/team names are categories, never skills; skills come from the description text, and an explicit `$A — $B` pay range in the posting becomes the salary band when the feed carries none |

### Browser bot audit (live verification, 2026-12-13)

A site is enabled only after fetching its listing page **and** robots.txt
**and** its terms, and confirming robots allows the listing path and the
terms do not forbid automated access. Live extraction counts are from a
real dry run with the configured selectors (HTTP extraction mode; the
same selectors drive Playwright/Chromium on InstaBox — in the dev sandbox
Chromium cannot egress through the proxy, `ERR_TUNNEL_CONNECTION_FAILED`,
so the bot auto-fell back to HTTP extraction and reported it):

| Site | robots.txt | Terms | Live jobs |
|---|---|---|---|
| NoDesk `nodesk.co/remote-jobs/` | `Allow: /`, Content-Signal `search=yes,use=reference` | no automated-access prohibition found | 50 (1 page) |
| Authentic Jobs `authenticjobs.com/jobs/` | `Allow: /` (only `/admin/`, `/post/edit/` disallowed) | no prohibition found | 49 (1 page) |
| VueJobs `vuejobs.com/jobs` | only login/account/feed paths disallowed, `search=yes` | no prohibition found | 60 (3 pages) |
| Elixir Jobs `elixirjobs.net/` | only `/login`, `/admin` disallowed | no prohibition found | 20 (2 pages, 19 deduped) |
| Jobspresso `jobspresso.co/remote-work/` | query URLs disallowed (`/*?`), listing path allowed; page ships a crawler list | no prohibition found | 20 (1 page, no pagination) |
| Django Jobs `djangojobs.net/jobs` | `Allow: /` (api/dashboard/login disallowed) | no prohibition found | 24 (2 pages) |
| Python Job Board `python.org/jobs/` | only `/~guido/orlijn/`, `/webstats/` disallowed for `*` | no prohibition found | 21 (1 page) |
| **Total** | | | **244 fetched, 243 deduped, all `complete=true`, health `ok`** |

**Rejected after verification (terms forbid automated access/scraping):**
Y Combinator Jobs + Hacker News Jobs (YC legal: no data mining/robots/
scraping), Dribbble, LaraJobs (explicit anti-harvest/scrape terms),
Wellfound, Remotive (scrape/crawl forbidden without written permission —
its public API remains the route), CryptocurrencyJobs. **Rejected by
robots.txt:** Akhtaboot and Jobzella (`Disallow: /` for `*`). **Blocked/
unreachable, not bypassed:** Wuzzuf, Bayt, GulfTalent (403), Hatla2ee
(403), FlexJobs/Remote.co/NaukriGulf/Dubizzle (timeout), GolangCafe/
RustJobs (429 security checkpoint), ProductHunt Jobs (fetch terminated).
**Deferred (lawful but JS-rendered; selectors must be verified in a real
browser on InstaBox before enabling):** RemoteOK (legal allows site/API
data use with link-back; robots `search=yes,use=reference`), JustRemote,
Dynamite Jobs, GitLab Careers, Canonical Careers — all present in the
config disabled with the reason recorded. Facebook/LinkedIn/X/Indeed/
Glassdoor have no public, terms-compliant job feed (login walls + terms
forbid scraping); the disabled `facebook` registry entry documents this,
and the lawful route to the same employers is their ATS boards + public
Telegram mirrors, which we do aggregate.

### User-requested 19 sites audit (live robots + terms check, 2026-12-13)

Every site the owner asked for was checked live (robots.txt + terms +
public page, polite identified UA, stop at any 403/CAPTCHA). Enabled only
where a public channel is permitted; the rest live in the registry as
`kind: "catalog"` entries — disabled, never fetched, with the documented
reason and the lawful alternative. The same catalog mechanism holds the
owner's **150-site list** (`aggregator/user-source-list-150.txt`, all 150
now in the registry: 132 catalogued by category — global, remote,
freelance, Europe, Americas, Asia-Pacific, international orgs,
company-direct — plus 18 already covered by enabled/catalogued sources).
Entries start `pending-check` and are promoted only after verification +
live extraction, in priority batches during the 15-minute cycles.
**Batch 1 (2026-12-13, international/remote/company-direct):**
**GlobalJobs.org enabled** via its public RSS (robots `Allow: /`, AI
crawlers explicitly welcome, feed advertised in `llms.txt`, 150 roles);
Zapier and Cloudflare were already covered via Ashby/Greenhouse ATS;
ReliefWeb needs a free approved API appname (`needs-permission`);
4dayweek's terms ban automated extraction despite its RSS
(`disabled-terms`); The Muse API, Impactpool, UNjobs and Devex returned
403 (`disabled-protection`, not bypassed); EuropeRemotely, WorkingRemote
and RemoteHub were unreachable. Remaining `pending-check` entries are
checked in later batches.

| Site | Status | Why / lawful path |
|---|---|---|
| We Work Remotely, Himalayas, RemoteOK | ✅ already enabled | Official public RSS/API |
| **مستقل Mostaql** | ✅ **enabled** (`mostaql`, RSS, 30 min) | Official RSS advertised in every page head; robots only disallows `/search*`, `/ajax/`; no anti-crawl clause in terms. Snippet + link back, 20 projects on first live fetch |
| **خمسات Khamsat** | ✅ **enabled cautiously** (`khamsat`, 60 min) | `/community/requests` not disallowed by robots; no explicit anti-scraping clause. One list request/hour, title + link only, stops on 403. Service requests, not classic job ads; 25 on first live fetch |
| LinkedIn | ⛔ catalog `disabled-terms` | robots `Disallow: /` for `*`, user agreement 8.2 bans scrapers/bots and redistribution. Path: written whitelist/partner agreement |
| Wuzzuf | ⛔ catalog `disabled-terms` | Terms limit use to personal non-commercial, ban redistribution; bot gets Cloudflare 403. Path: agreement with BasharSoft |
| فرصنا Forasna | ⛔ catalog `needs-permission` | robots allows `/`, no explicit anti-scrape clause, but homepage is Cloudflare-403 and no official feed; absence of a ban is not a republication licence. Path: BasharSoft permission (one ask may cover Wuzzuf) |
| Bayt | ⛔ catalog `disabled-terms` | Terms 6.5.10 ban spiders/robots/intelligent agents; 6.6 bans commercial reuse; 403. Path: partnership |
| Egypt government jobs (CAOA) | ⛔ catalog `unreachable` | Site timed out completely (no robots/terms readable); public vacancy announcements are meant to be published, so this is the cleanest future source — re-check from a network that reaches it, then enable with attribution |
| Egypt Manpower (labour.gov.eg) | ⛔ catalog `unreachable` | Redirects then empty reply; real channel is the weekly employment bulletin PDF. Re-check reachability, then extract from the bulletin |
| Upwork | ⛔ catalog `disabled-terms` | robots disallows RSS/API/search; 403 CAPTCHA; policy bans scraping/job-monitoring bots. Path: approved API key after review |
| Fiverr | ⛔ catalog `disabled-terms` | Terms + community standards ban robots/scraping; 403 bot check; seller services, not vacancies |
| FlexJobs | ⛔ catalog `disabled-terms` | Terms ban scraping/data-mining; paid paywall hides employer/apply. No public feed |
| Indeed | ⛔ catalog `disabled-terms` | Terms D.21 ban automated access + reproducing listings; RSS disallowed/discontinued; 403 security check |
| Naukri Gulf | ⛔ catalog `disabled-terms` | Terms ban crawlers and extraction for a similar service; no official API/RSS. Path: `legal@naukrigulf.com` written permission |
| GulfTalent | ⛔ catalog `needs-permission` | Scraping banned except a narrow search-engine minimal-snippet exception; storing/redistributing needs prior written permission; category pages 403 |
| Tanqeeb | ⛔ catalog `disabled-terms` | Legal text bans scrape/harvest/collect without written permission; robots blocks parameterized search |
| أريد Ureed | ⛔ catalog `needs-permission` | Projects behind account SPA + Turnstile, no public API; disclaimer bans copying/embedding without express permission; only RSS is the blog |

### Resilience: the engine does not sleep

- **Daemon mode** (`aggregator/daemon.mjs`): ticks every 30s, runs each
  source when adaptively due — Arabic/Egyptian + priority-1 sources more
  often, hot sources (many new jobs last ingest) speed up, idle sources
  slow down, all bounded (Telegram floor 2m, others 10m, cap 4× base).
  Browser bot base cadence 30m, Telegram 2m, APIs/RSS auxiliary 60m,
  ATS 30–60m. The overlap lock is held for the daemon's lifetime;
  SIGINT/SIGTERM stop cleanly after the current pass; a heartbeat file
  (`aggregator/.daemon-heartbeat.json`) feeds the watchdog.
- **Retries:** exponential backoff + jitter (browser sites, API/RSS
  fetches, ingest posts), honouring `Retry-After`; never retried on
  robots disallow, CAPTCHA/login wall, or 401/403 — we stop and report.
- **Empty-body guard:** an HTTP 202 or zero-byte “success” (seen live from
  Khamsat/Mostaql toward the InstaBox egress IP — a bot wall with no
  challenge page) is a loud source failure recorded in health, never a
  zero-job success; combined with the ingest empty-complete guard it can
  no longer expire a source’s real listings. No bypass is attempted.
- **Circuit breaker per source/site:** after 3 consecutive failures the
  breaker opens (30m cooldown, doubling to 6h), the site is not touched
  and its cache is served; after cooldown a single half-open probe
  (no retries) closes it on success or re-opens it on failure.
- **Last-good cache:** every successful browser site snapshot is saved to
  `aggregator/.cache/browser-<site>.json` (atomic write). A failed site
  re-sends its snapshot with `complete=false` — its jobs are never
  expired by an outage — until the snapshot is older than 72h
  (`cacheMaxAgeHours`), after which it sends nothing rather than stale
  listings.
- **Rotation + pacing:** browser site order rotates every run
  (round-robin offset in the health file), 4s delay between pages/sites
  (robots `Crawl-delay` respected when larger), per-site page caps
  (1–3 configured, hard max 10) and per-site job limits.
- **Health + alerts:** `aggregator/.health.json` tracks per source/site
  last success/failure/attempt, job count, duration, mode, pages, cache
  use, breaker state and last ingest (inserted/updated/expired/
  duplicates). After 3 consecutive failures the status becomes `alert`
  with loud `[browser-bot] ALERT …` / `[aggregator] ALERT …` log lines.
  The same health snapshot is sent with ingest (`sourceHealth`, stored
  in `hireloom.ingest_runs.health`) and is readable at **`GET
  /api/health`** (`sources[]` + `sourceAlerts[]`, no secrets exposed).
- **Intelligence** (`aggregator/normalize.mjs`): cross-source fingerprint
  (same role+company from bot and API dedupes at ingest; the surviving
  copy expires normally and the other source re-inserts next run if
  needed), quality score + spam/scam rejection, category/level/work-mode
  classification, skill extraction from title+description, salary
  normalization with currency detection (USD/EUR/GBP/EGP/SAR/AED/KWD/QAR
  → USD/month, approximate documented rates), country + language
  (ar/en/mixed) detection, freshness ordering before limit slices.
- **Source discovery** (`aggregator/discover.mjs`): mines apply-URL
  domains from cached/known jobs into `aggregator/source-suggestions.json`
  ranked by jobs seen. Suggestions are **never auto-enabled** — each must
  pass the robots + terms audit above first. Known/rejected domains are
  excluded so they are not re-suggested.

**Telegram extraction** (`aggregator/social.mjs`) parses unstructured
Arabic/English posts: title, company, location, type, remote, skills,
salary, apply link or apply-by-email, publish date and channel attribution.
Digest posts split into one job per role. Non-job posts (lessons, promos),
scam patterns (guaranteed income, giveaways, upfront fees), stale posts
(>60 days) and duplicates are rejected before ingest.

The aggregator posts chunked batches per source to `POST /api/ingest`.
The endpoint requires `Authorization: Bearer <INGEST_TOKEN>`
(constant-time compare; unset token → safe 503), upserts by
`(source, external_id)`, skips cross-source fingerprint duplicates, and
marks jobs that vanished from a **complete** batch as `expired` — never
deleted, so saved jobs and application history survive. Partial/cache
batches skip the expiry sweep. Runs are logged in `hireloom.ingest_runs`.

### Running continuously on InstaBox

```bash
# one-time setup (Node.js 18+)
git clone <this-repo> hireloom && cd hireloom
npm install
npm i -D playwright && npx playwright install --with-deps chromium
printf 'INGEST_URL=https://hireloom-job-board.vercel.app/api/ingest\nINGEST_TOKEN=<secret>\n' > ~/.hireloom-aggregator.env
chmod 600 ~/.hireloom-aggregator.env

node aggregator/run.mjs --dry-run --only=browser   # live bot check, no writes
node aggregator/run.mjs --dry-run                  # all sources, report only
node aggregator/discover.mjs --from-cache          # new-source suggestions

# Preferred: systemd daemon (adaptive scheduling, Restart=always)
sudo cp aggregator/systemd/hireloom-aggregator.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now hireloom-aggregator
journalctl -u hireloom-aggregator -f

# Watchdog safety net (also the no-systemd path): cron every 5 minutes
# revives the daemon if the heartbeat is stale or the pid is dead —
# covers crashes and free-plan host sleeps/reboots.
# */5 * * * * ~/hireloom/aggregator/watchdog.sh >> ~/aggregator-watchdog.log 2>&1

# Cron-only fallback (no daemon): light tier + full tier, overlap lock
# makes overlapping ticks skip quietly.
# */2  * * * * cd ~/hireloom && set -a && . ~/.hireloom-aggregator.env && node aggregator/run.mjs --force --only=telegram >> ~/aggregator.log 2>&1
# */30 * * * * cd ~/hireloom && set -a && . ~/.hireloom-aggregator.env && AGGREGATOR_BROWSER_MODE=playwright node aggregator/run.mjs >> ~/aggregator.log 2>&1
```

**Free-plan sleep:** if the host pauses when idle, the daemon cannot wake
itself. Keep an external wake-up: the watchdog cron above (if cron still
runs), the host's own scheduled restart, or an external uptime monitor
pinging the host every few minutes so it never idles out; on wake, the
watchdog/systemd restarts the engine and adaptive scheduling immediately
runs whatever became due (browser bot first). `AGGREGATOR_BROWSER=0`
disables the bot for a run; `AGGREGATOR_BROWSER_MODE=playwright|http|auto`
selects rendering (auto falls back to HTTP extraction with the same
selectors when Chromium is unavailable or cannot egress).

Until `INGEST_TOKEN` is set in Vercel **and** on the aggregator server, the
live board keeps serving direct postings only and ingest refuses safely.

## Tests

`npm test` runs the `node:test` suites (including aggregator
normalization/dedupe, Telegram extraction, browser-bot fixtures, registry,
recommendations, i18n mirroring, events/privacy and ingest
auth/upsert/expire integration) — core logic (RBAC matrix, match
scoring, filtering, alerts, stage/withdraw rules, similar-jobs ranking,
salary-benchmark maths, compare rules, validation) and **API integration
tests against a real PostgreSQL engine** (PGlite) covering health/seed,
scrypt hashing, JWT login, registration persistence, email verification /
password reset (hashed single-use expiring tokens, enumeration-safe forgot
password, session revocation, outbox fallback and Resend delivery with a
fake provider), signed-in password change (current-password proof,
weak/same-as-current rejection, other sessions revoked while a fresh token
keeps the current one, outstanding reset links invalidated, login-shared
rate limiting), RBAC 401/403 paths,
job CRUD + ownership, apply/track/advance, saved jobs, alerts, company
follows (idempotent follow/unfollow, self-follow refusal, follower
counts, new-job/reopen notifications to followers only), admin
moderation, withdraw/re-apply, faceted filters/facets and owner-identity privacy — plus `scripts/verify.mjs` static checks
(153 checks: SEO, accessibility hooks, OpenAPI coverage, schema, real-data
wiring).

## Data-honesty fixes (2026-12-13 cycle)

- **Canonical sources:** a board arriving through two channels (Jobspresso
  RSS `jobspresso` + browser bot `browser-jobspresso`) is now ONE source in
  facets, the `source=` filter and the hero source count — no more the same
  label twice with split counts.
- **Placeholder companies** ("Jobspresso listing", "Company hidden",
  freelance-request buckets…) stay attached to their jobs for attribution
  but are excluded from the company directory and the hero company count.
- **Source-health alerts:** `/api/health` now flags a source (`alert` +
  `alertReasons`) when its latest run received 0, was incomplete-empty,
  went stale (>2h; bot tiers run every 2–30 min), or the aggregator
  snapshot reports failures — dead sources no longer report `ok`.
- **Honest apply button:** the button names the aggregating source only
  when the apply URL actually lives on that source's domain; otherwise it
  says "Apply on the original listing" (Telegram posts often link out).

## Development roadmap (ordered)

From the shared professionalism roadmap (`../ROADMAP.md`) and the platform
comparison above; shipped items are in Features. Next, in order:

1. **Email notifications** — job-alert digests, stage-change and
   followed-company emails once a mail provider key is configured
   (in-app notifications and the outbox already exist).
2. **Shareable candidate profile** — opt-in public profile link with
   skills, headline and application-ready summary (LinkedIn/Wellfound).
3. **Candidate CV upload + resume analysis** — PDF with size/type limits,
   skill extraction, and concrete improvement suggestions vs target roles.
4. **Company trust** — verified-company badges, user company/salary
   reviews with moderation, spam/abuse reporting (Glassdoor).
5. **Messaging + interview scheduling** — candidate↔company threads tied
   to an application, with proposed/confirmed interview times.
6. **Skill assessments** — short verified quizzes that badge profile skills.
7. **Account hardening** — two-factor authentication on top of scrypt +
   JWT + rate limiting + verification/reset/session revocation.
8. **Aggregation growth** — more ATS companies and Arabic Telegram
   channels via config, permitted browser-bot sites, and an official
   Facebook feed if Meta ever offers one with permission.
9. **Experience/data** — dark mode, keyboard shortcuts, external salary
   market data beyond the board's own bands.

## Project structure

```
app/        Next.js App Router: layout (metadata/OG/Cairo font), home,
            jobs/[id] + companies/[id] SSR pages, sitemap.ts, robots.ts,
            globals.css (Tailwind + design system), api/ Route Handlers
components/ Reusable design-system primitives (Badge/Card/SectionHeading…)
src/        Interactive board UI (App.tsx, views.tsx, Profile.tsx,
            i18n.ts Arabic/English, data.ts types, core.js pure logic)
server/     adapter.ts (Next ↔ legacy handler transport), seo-data.ts
            (SSR reads), handlers/ (health, jobs, companies, applications,
            saved, alerts, admin, notifications, events, ingest,
            auth-action dispatcher, _auth-handlers.js nine auth handlers,
            _lib.js PostgreSQL/JWT/RBAC, _mail.js, _tokens.js, _seed.js)
aggregator/ Job aggregation bot (sources, browser bot, daemon) — unchanged
            by the Next.js migration; runs on InstaBox
db/         PostgreSQL schema reference (hireloom schema)
tests/      node:test unit + API integration tests
scripts/    static verification
openapi.*   OpenAPI 3.0 specification (also served at /openapi.json)
```

Built by [eslamabohamer](https://github.com/eslamabohamer) — Full-Stack
Developer (React / TypeScript / Node.js).

## Brand & Facebook presence

Visual identity created in Canva (deep teal `#0c2b2e`, lime `#c6f24e`,
cream): profile logo, Facebook cover and five Arabic post templates
(remote, coding, Egypt, career tip, job of the day) in `brand/`, with a
daily content/growth/monetization plan in `brand/CONTENT-PLAN.md`.
Official page: https://www.facebook.com/profile.php?id=61597309510002
