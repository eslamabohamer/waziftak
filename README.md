# Hireloom — Job Board

**Live demo:** https://hireloom-job-board.vercel.app
**API docs (in-app):** open the live site → “API docs”, or fetch `/openapi.json`

A full-stack job board built to fix the three things job seekers hate most:
hidden salaries, applying into a void, and irrelevant listings. Every job
shows its salary band and a **skill-match score** before you apply, and every
application is tracked **stage by stage** (Applied → Screening → Interview →
Offer → Hired) instead of disappearing into silence.

> ⚠️ **Demo data:** all companies, jobs and people in the live demo are
> fictional seed data, labelled as such in the UI. The live deployment runs
> the Node.js serverless API on in-memory seed data and persists user actions
> (session, saved jobs, applications, posted jobs, alerts) in `localStorage`.
> The production data layer is PostgreSQL — see
> [`db/schema.sql`](db/schema.sql), [`docker-compose.yml`](docker-compose.yml)
> and `DATABASE_URL` in [`.env.example`](.env.example).

## Demo accounts (one-click on the sign-in page)

| Role    | Email             | Password     | Can do |
|---------|-------------------|--------------|--------|
| Admin   | `admin@demo.dev`  | `admin123`   | Stats, moderate/approve/feature/remove jobs, view users, post jobs |
| Company | `company@demo.dev`| `company123` | Post/close/delete own jobs, review applicants, advance stages |
| Seeker  | `seeker@demo.dev` | `seeker123`  | Save jobs, apply, track stages, job alerts, edit skills |

## Features

### Core
- **Auth** — register (seeker or company) / sign in, with validation and
  duplicate-email protection; session persisted in `localStorage`.
- **RBAC** — `admin` / `company` / `seeker` permission matrix enforced in the
  UI **and** server-side in the API (a seeker token posting a job gets `403`,
  a guest gets `401`).
- **Job posting & management** — companies publish, close, reopen and delete
  roles; new company jobs appear on the board immediately.
- **Search & filtering** — keyword, category, location, job type, remote-only,
  minimum salary, minimum skill-match, and sorting (newest / best match /
  highest salary / fewest applicants).
- **Saved jobs & application tracking** — save roles, apply with a cover note,
  and watch the stage tracker move as the company advances you.
- **Admin console** — platform stats, moderation queue (one seeded job is
  `pending` approval), featuring, removal, and a user list.
- **Documented API** — OpenAPI 3.0 spec in [`openapi.yaml`](openapi.yaml) /
  [`openapi.json`](openapi.json), rendered in-app under “API docs”, covering
  jobs, companies, auth, applications, saved jobs and admin endpoints.

### Beyond the brief (from comparing Indeed, LinkedIn, Wellfound, Glassdoor, ZipRecruiter)
Research notes: Indeed/ZipRecruiter win on **saved-search alerts**, LinkedIn
on **profile-driven matching**, Wellfound/Glassdoor on **salary transparency
and company research**, and seekers consistently complain about **application
silence**. Hireloom implements all five lessons:

1. **Skill-match scoring** — a match ring on every card, computed from your
   profile skills, with the exact skill gap named on the job page and a
   “min. match” filter.
2. **Job alerts** — save a keyword/category/location search; matching roles
   surface instantly under the alert.
3. **Salary transparency + salary/type/remote filters** — no listing without
   a published band.
4. **Company pages** — perks, size, HQ and all open roles before you apply.
5. **Application stage tracker** — companies advance candidates stage by
   stage; seekers always see where they stand.

## Tech stack

- **Frontend:** React 18 + TypeScript + Vite, custom design system (no UI kit),
  responsive, WCAG-AA-conscious contrast, labelled forms, visible focus,
  skip link, reduced-motion support, SEO/Open Graph meta.
- **Backend:** Node.js serverless functions in [`api/`](api/) (Vercel),
  bearer-token auth carrying the role, server-side RBAC + validation.
- **Database (production):** PostgreSQL 16 schema with enums, foreign keys,
  uniqueness (one application per seeker per job), GIN skill/full-text indexes
  and salary/category indexes — [`db/schema.sql`](db/schema.sql).

## Run locally

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # type-check + production build
npm test             # unit + API tests, then static verification
```

With PostgreSQL:

```bash
cp .env.example .env
docker compose up -d   # PostgreSQL 16, schema auto-loaded from db/schema.sql
# DATABASE_URL=postgres://hireloom:hireloom_dev_only@localhost:5432/hireloom
```

## API quick tour

```bash
curl /api/jobs?category=Engineering\&remote=true
curl -X POST /api/auth/login -H 'content-type: application/json' \
  -d '{"email":"company@demo.dev","password":"company123"}'
# → { token, user: { role: "company", ... } }
curl -X POST /api/jobs -H 'authorization: Bearer <token>' \
  -H 'content-type: application/json' -d '{...}'   # seeker token → 403
```

## Tests

`npm test` runs 18 `node:test` cases (RBAC matrix, match scoring, filtering,
alerts, stage logic, validation, and full API handler tests including
401/403/409/422 paths) plus `scripts/verify.mjs` (40 checks: SEO tags,
accessibility hooks, OpenAPI coverage, schema tables/indexes, demo-data
labelling, built output).

## Roadmap

- Wire the API to PostgreSQL via `DATABASE_URL` (schema is ready) with
  hashed passwords (argon2) and signed JWTs replacing demo tokens.
- Email delivery for job alerts and stage-change notifications.
- Resume upload + parsing to auto-fill profile skills.
- Company verification and spam/abuse reporting in the admin console.
- Saved-search digest scheduling and salary benchmarking per category.

## Project structure

```
src/        React + TypeScript UI (App.tsx, data.ts, core.js pure logic)
api/        Node.js serverless functions (jobs, auth, applications, saved, companies, admin)
db/         PostgreSQL schema
tests/      node:test unit + API tests
scripts/    static verification
openapi.*   OpenAPI 3.0 specification (also served at /openapi.json)
```

Built by [eslamabohamer](https://github.com/eslamabohamer) — Full-Stack
Developer (React / TypeScript / Node.js).
