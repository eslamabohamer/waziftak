# Hireloom — Job Board

**Live:** https://hireloom-job-board.vercel.app
**Health:** https://hireloom-job-board.vercel.app/api/health
**API docs (in-app):** open the live site → “API docs”, or fetch `/openapi.json`

A full-stack job board built to fix the three things job seekers hate most:
hidden salaries, applying into a void, and irrelevant listings. Every job
shows its salary band and a **skill-match score** before you apply, and every
application is tracked **stage by stage** (Applied → Screening → Interview →
Offer → Hired) instead of disappearing into silence.

All product data — accounts, companies, jobs, saved roles, applications,
alerts — lives in **PostgreSQL** (schema `hireloom`) behind the Node.js
serverless API in [`api/`](api/). The browser keeps only the session token
and the compare selection in `localStorage`; everything else is server-side
and follows the user across devices and browsers.

## Starter accounts (seeded in PostgreSQL, one-click on the sign-in page)

| Role    | Email                  | Password      | Can do |
|---------|------------------------|---------------|--------|
| Admin   | `admin@hireloom.app`   | `Admin123!`   | Stats, moderate/approve/feature/remove jobs, view users, post jobs |
| Company | `company@hireloom.app` | `Company123!` | Post/edit/close/delete own jobs, review applicants, advance stages |
| Seeker  | `seeker@hireloom.app`  | `Seeker123!`  | Save jobs, apply, track stages, withdraw/re-apply, job alerts, follow companies, edit skills |

These are ordinary seeded accounts with starter content (6 companies,
13 jobs, applications) so the board is useful on first boot; every row is
editable/deletable through the product. **Anyone can register** a real
seeker or company account — registration is open. Change or remove the
starter accounts before using this for a real client.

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
- **RBAC enforced in the API** — `admin` / `company` / `seeker`: a seeker
  token posting a job gets `403`, a guest gets `401`, only admins reach the
  admin console, companies only edit/review their own jobs and applicants.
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
- **Server-side search** — keyword/category/location/type/remote/salary
  filtering, sorting and pagination happen in PostgreSQL
  (`GET /api/jobs?q=&sort=&limit=&offset=`, response carries `total`); the
  board pages through results with “Load more”.
- **Profiles** — headline, location and portfolio link per account, with a
  profile-completeness meter for seekers; company applicant lists are
  searchable/filterable by stage.
- **Login rate limiting** — 10 failed attempts per email in 15 minutes
  returns `429`; destructive actions ask for inline confirmation; loading,
  empty and error states are explicit throughout.
- **Documented API** — OpenAPI 3.0 in [`openapi.yaml`](openapi.yaml) /
  [`openapi.json`](openapi.json), rendered in-app under “API docs”, covering
  health, jobs, companies, auth (register/login/logout/me), applications,
  saved jobs, alerts, admin and email verification / password reset
  (`forgot-password`, `reset-password`, `verify-email`,
  `resend-verification`). `GET /api/health` reports database connectivity,
  seed status and `mailProviderConfigured` without exposing secrets.

### Beyond the brief (from comparing Indeed, LinkedIn, Wellfound, Glassdoor, ZipRecruiter)
Indeed/ZipRecruiter win on **saved-search alerts**, LinkedIn on
**profile-driven matching**, Wellfound/Glassdoor on **salary transparency and
company research**, and seekers consistently complain about **application
silence**. Hireloom implements all five lessons: skill-match scoring with the
exact gap named, job alerts, salary transparency + filters, company pages,
and the application stage tracker — plus withdraw/re-apply, side-by-side
compare, and similar-jobs + salary benchmarking.

## Tech stack

- **Frontend:** React 18 + TypeScript + Vite, custom design system (no UI kit),
  responsive, WCAG-AA-conscious contrast, labelled forms, visible focus,
  skip link, reduced-motion support, SEO/Open Graph meta.
- **Backend:** Node.js serverless functions in [`api/`](api/) (Vercel),
  JWT bearer auth, server-side RBAC + validation.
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
| `MAIL_FROM` | Sender for outgoing mail, e.g. `Hireloom <no-reply@yourdomain>`. Required with `RESEND_API_KEY`. |
| `APP_URL` | Public base URL used to build verification/reset links (e.g. `https://hireloom-job-board.vercel.app`). Falls back to the request host. |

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
  -d '{"email":"company@hireloom.app","password":"Company123!"}'
# → { token, user: { role: "company", ... } }
curl -X POST /api/jobs -H 'authorization: Bearer <token>' \
  -H 'content-type: application/json' -d '{...}'   # seeker token → 403, guest → 401
```

## Tests

`npm test` runs the `node:test` suites — core logic (RBAC matrix, match
scoring, filtering, alerts, stage/withdraw rules, similar-jobs ranking,
salary-benchmark maths, compare rules, validation) and **API integration
tests against a real PostgreSQL engine** (PGlite) covering health/seed,
scrypt hashing, JWT login, registration persistence, email verification /
password reset (hashed single-use expiring tokens, enumeration-safe forgot
password, session revocation, outbox fallback and Resend delivery with a
fake provider), RBAC 401/403 paths,
job CRUD + ownership, apply/track/advance, saved jobs, alerts, company
follows (idempotent follow/unfollow, self-follow refusal, follower
counts, new-job/reopen notifications to followers only), admin
moderation and withdraw/re-apply — plus `scripts/verify.mjs` static checks
(SEO, accessibility hooks, OpenAPI coverage, schema, real-data wiring).

## Development roadmap (ordered)

From the shared professionalism roadmap (`../ROADMAP.md`); items already
shipped are in Features above. Next, in order:

1. **Account hardening** — two-factor authentication and signed-in password
   change (today: scrypt + JWT + login rate limiting + email verification +
   password reset + session revocation on reset).
2. **Email notifications** — job-alert digests, stage-change emails and
   followed-company new-job emails on top of the existing in-app
   notifications (in-app company-follow alerts are shipped).
3. **Candidate CV upload** — PDF resume with size/type limits and preview,
   plus resume parsing to auto-fill profile skills.
4. **Company workflow** — internal applicant notes, interview scheduling,
   and CSV export of applicants; printable reports.
5. **Trust & monetisation** — company verification, spam/abuse reporting,
   user company/salary reviews, paid featured jobs (test checkout).
6. **Experience** — dark mode, Arabic/English with RTL, keyboard shortcuts,
   lazy-loaded routes and image optimisation.
7. **Data** — salary benchmarking against external market data (today's
   benchmark uses the board's own published bands).

## Project structure

```
src/        React + TypeScript UI (App.tsx, data.ts types, core.js pure logic)
api/        Node.js serverless functions (health, jobs, companies,
            applications, saved, alerts, admin, notifications, and one
            dynamic auth/[action].js dispatching login / logout / me /
            register / verify-email / forgot-password / reset-password /
            resend-verification — consolidated to stay within Vercel
            Hobby's 12-function limit)
            + _auth-handlers.js (the eight auth endpoint handlers)
            + _lib.js (PostgreSQL, JWT, RBAC) + _mail.js (Resend/outbox)
            + _tokens.js (hashed single-use email tokens) + _seed.js
db/         PostgreSQL schema reference (hireloom schema)
tests/      node:test unit + API integration tests
scripts/    static verification
openapi.*   OpenAPI 3.0 specification (also served at /openapi.json)
```

Built by [eslamabohamer](https://github.com/eslamabohamer) — Full-Stack
Developer (React / TypeScript / Node.js).
