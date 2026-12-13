// Waziftak (وظيفتك) API core: PostgreSQL data layer (schema `hireloom`), scrypt
// password hashing, HS256 JWT auth and server-side RBAC.
//
// Configuration (environment):
//   DATABASE_URL (or POSTGRES_URL) — PostgreSQL connection string (Neon).
//   JWT_SECRET (or AUTH_SECRET)    — JWT signing secret. If unset, a stable
//   RESEND_API_KEY + MAIL_FROM     — optional mail provider (see _mail.js);
//     APP_URL                      — public base URL used in email links.
//     key is derived from DATABASE_URL so sessions survive across serverless
//     instances; with neither set, a clearly-labelled development fallback
//     is used (local work only — set JWT_SECRET in production).
//
// The schema is created and starter content seeded automatically (idempotent)
// on the first request. Nothing here serves in-memory/sample data: without a
// database the API answers 503 DB_NOT_CONFIGURED instead of faking results.
import crypto from 'node:crypto';
import pg from 'pg';
import { STARTER_ACCOUNTS, SEED_COMPANIES, SEED_RECRUITERS, SEED_JOBS, SEED_CANDIDATES, SEED_APPLICATIONS } from './_seed.js';

export const PERMISSIONS = {
  guest: ['browse', 'viewCompany', 'compare'],
  seeker: ['browse', 'viewCompany', 'compare', 'save', 'apply', 'withdrawApplication', 'alert', 'trackApplications', 'editSkills', 'followCompany'],
  company: ['browse', 'viewCompany', 'compare', 'post', 'manageOwnJobs', 'reviewApplicants', 'followCompany'],
  admin: ['browse', 'viewCompany', 'compare', 'post', 'manageOwnJobs', 'reviewApplicants', 'moderate', 'manageUsers', 'viewStats', 'followCompany'],
};
export const can = (role, action) => (PERMISSIONS[role] || PERMISSIONS.guest).includes(action);

export class DbNotConfigured extends Error {
  constructor() { super('Database is not configured: set DATABASE_URL.'); this.code = 'DB_NOT_CONFIGURED'; }
}

// ---------- database ----------
let pool = null;
let injected = null; // tests inject a query function (real PostgreSQL via PGlite)
let readyPromise = null;

export function databaseUrl() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
}
export const dbConfigured = () => Boolean(injected || databaseUrl());

function getPool() {
  if (!pool) {
    const url = databaseUrl();
    if (!url) throw new DbNotConfigured();
    let ssl;
    try {
      const u = new URL(url);
      const local = ['localhost', '127.0.0.1', '::1'].includes(u.hostname);
      if (!local && !u.searchParams.has('sslmode')) ssl = { rejectUnauthorized: false };
    } catch { /* let pg surface the parse error */ }
    pool = new pg.Pool({ connectionString: url, max: 5, ssl });
    pool.on('error', () => {}); // idle-client errors must not crash the function
  }
  return pool;
}

export async function query(text, params = []) {
  if (injected) return injected(text, params);
  return getPool().query(text, params);
}

/** Test hook: run the whole API against an injected PostgreSQL query fn. */
export function __setDbForTests(queryFn) {
  injected = queryFn;
  readyPromise = null;
}

const DDL = `
CREATE SCHEMA IF NOT EXISTS hireloom;
CREATE TABLE IF NOT EXISTS hireloom.meta (
  key TEXT PRIMARY KEY, value TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hireloom.companies (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, tagline TEXT NOT NULL DEFAULT '',
  industry TEXT NOT NULL DEFAULT '', size TEXT NOT NULL DEFAULT '', hq TEXT NOT NULL DEFAULT '',
  hue TEXT NOT NULL DEFAULT '#0c2b2e', about TEXT NOT NULL DEFAULT '',
  perks TEXT[] NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hireloom.users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','company','seeker')),
  company_id TEXT REFERENCES hireloom.companies(id) ON DELETE SET NULL,
  skills TEXT[] NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hireloom.jobs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES hireloom.companies(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES hireloom.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(title) >= 4),
  category TEXT NOT NULL, location TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('Full-time','Part-time','Contract','Internship')),
  remote BOOLEAN NOT NULL DEFAULT false,
  salary_min INTEGER NOT NULL CHECK (salary_min > 0),
  salary_max INTEGER NOT NULL CHECK (salary_max >= salary_min),
  skills TEXT[] NOT NULL DEFAULT '{}',
  description TEXT NOT NULL CHECK (char_length(description) >= 30),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('pending','open','closed')),
  featured BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hireloom.applications (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES hireloom.jobs(id) ON DELETE CASCADE,
  seeker_id TEXT NOT NULL REFERENCES hireloom.users(id) ON DELETE CASCADE,
  cover TEXT NOT NULL CHECK (char_length(cover) >= 20),
  stage TEXT NOT NULL DEFAULT 'Applied'
    CHECK (stage IN ('Applied','Screening','Interview','Offer','Hired','Rejected','Withdrawn')),
  previous_stage TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_hireloom_applications_one_active
  ON hireloom.applications (job_id, seeker_id) WHERE stage <> 'Withdrawn';
CREATE TABLE IF NOT EXISTS hireloom.saved_jobs (
  user_id TEXT NOT NULL REFERENCES hireloom.users(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES hireloom.jobs(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (user_id, job_id)
);
CREATE TABLE IF NOT EXISTS hireloom.job_alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES hireloom.users(id) ON DELETE CASCADE,
  keyword TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'All',
  location TEXT NOT NULL DEFAULT 'All', remote_only BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_status_category ON hireloom.jobs (status, category);
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_company ON hireloom.jobs (company_id);
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_owner ON hireloom.jobs (owner_id);
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_created ON hireloom.jobs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hireloom_applications_job ON hireloom.applications (job_id, stage);
CREATE INDEX IF NOT EXISTS idx_hireloom_applications_seeker ON hireloom.applications (seeker_id);
CREATE INDEX IF NOT EXISTS idx_hireloom_users_role ON hireloom.users (role);
ALTER TABLE hireloom.users ADD COLUMN IF NOT EXISTS headline TEXT NOT NULL DEFAULT '';
ALTER TABLE hireloom.users ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT '';
ALTER TABLE hireloom.users ADD COLUMN IF NOT EXISTS website TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS hireloom.notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES hireloom.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
  job_id TEXT REFERENCES hireloom.jobs(id) ON DELETE SET NULL,
  read_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hireloom_notifications_user
  ON hireloom.notifications (user_id, read_at, created_at DESC);
CREATE TABLE IF NOT EXISTS hireloom.application_events (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES hireloom.applications(id) ON DELETE CASCADE,
  stage TEXT NOT NULL, actor_id TEXT REFERENCES hireloom.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hireloom_application_events_app
  ON hireloom.application_events (application_id, created_at);
CREATE TABLE IF NOT EXISTS hireloom.login_attempts (
  id TEXT PRIMARY KEY, email TEXT NOT NULL, ip TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hireloom_login_attempts_email
  ON hireloom.login_attempts (email, created_at DESC);
-- Email verification / password reset: only the SHA-256 hash of each
-- single-use token is stored; the plaintext travels in the emailed link
-- (or, with no mail provider configured, in email_outbox — see _mail.js).
ALTER TABLE hireloom.users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
-- Bumped on password reset/change so every previously issued JWT stops working.
ALTER TABLE hireloom.users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS hireloom.auth_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES hireloom.users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify','reset')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hireloom_auth_tokens_user
  ON hireloom.auth_tokens (user_id, purpose, used_at);
CREATE TABLE IF NOT EXISTS hireloom.email_outbox (
  id TEXT PRIMARY KEY, to_email TEXT NOT NULL, subject TEXT NOT NULL,
  body TEXT NOT NULL, status TEXT NOT NULL,
  token_id TEXT REFERENCES hireloom.auth_tokens(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hireloom_email_outbox_status
  ON hireloom.email_outbox (status, created_at DESC);
CREATE TABLE IF NOT EXISTS hireloom.auth_email_requests (
  id TEXT PRIMARY KEY, email TEXT NOT NULL, ip TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL CHECK (purpose IN ('verify','reset')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hireloom_auth_email_requests
  ON hireloom.auth_email_requests (purpose, email, created_at DESC);
-- Company follows (LinkedIn-style company alerts): a signed-in user follows
-- a company and gets an in-app notification when it publishes a new job.
-- The (user_id, company_id) primary key makes follow/unfollow idempotent.
CREATE TABLE IF NOT EXISTS hireloom.company_follows (
  user_id TEXT NOT NULL REFERENCES hireloom.users(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES hireloom.companies(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (user_id, company_id)
);
CREATE INDEX IF NOT EXISTS idx_hireloom_company_follows_company
  ON hireloom.company_follows (company_id);
-- External job aggregation (RemoteOK, Remotive, Arbeitnow, Jobicy,
-- Himalayas, We Work Remotely, Jobspresso — public APIs/RSS only).
-- External rows are attributed (source), keep the original apply URL and
-- are expired (status='expired'), never deleted, when they vanish from a
-- complete source batch, so saved jobs/applications history survives.
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'hireloom';
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS external_id TEXT;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS apply_url TEXT;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS fingerprint TEXT;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
ALTER TABLE hireloom.jobs ALTER COLUMN salary_min DROP NOT NULL;
ALTER TABLE hireloom.jobs ALTER COLUMN salary_max DROP NOT NULL;
ALTER TABLE hireloom.jobs DROP CONSTRAINT IF EXISTS jobs_salary_min_check;
ALTER TABLE hireloom.jobs DROP CONSTRAINT IF EXISTS jobs_salary_max_check;
ALTER TABLE hireloom.jobs DROP CONSTRAINT IF EXISTS jobs_status_check;
ALTER TABLE hireloom.jobs ADD CONSTRAINT jobs_status_check
  CHECK (status IN ('pending','open','closed','expired'));
CREATE UNIQUE INDEX IF NOT EXISTS idx_hireloom_jobs_source_external
  ON hireloom.jobs (source, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_source_status
  ON hireloom.jobs (source, status);
CREATE TABLE IF NOT EXISTS hireloom.ingest_runs (
  id TEXT PRIMARY KEY, source TEXT NOT NULL,
  received INTEGER NOT NULL DEFAULT 0, inserted INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0, expired INTEGER NOT NULL DEFAULT 0,
  complete BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hireloom_ingest_runs_source
  ON hireloom.ingest_runs (source, created_at DESC);
-- Per-source health snapshot sent with ingest (browser-bot/API status,
-- circuit breaker, cache use) + aggregator intelligence fields.
ALTER TABLE hireloom.ingest_runs ADD COLUMN IF NOT EXISTS health JSONB;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS quality_score INTEGER;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS country TEXT;
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_fingerprint
  ON hireloom.jobs (fingerprint) WHERE fingerprint IS NOT NULL;
-- Behaviour events powering personalised recommendations. Only recorded
-- for signed-in users who have not opted out (tracking_enabled); users can
-- pause tracking and delete their history from account settings.
ALTER TABLE hireloom.users ADD COLUMN IF NOT EXISTS tracking_enabled BOOLEAN NOT NULL DEFAULT true;
CREATE TABLE IF NOT EXISTS hireloom.user_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES hireloom.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('view','save','unsave','apply','search','filter','source_click','follow','unfollow','dismiss')),
  job_id TEXT REFERENCES hireloom.jobs(id) ON DELETE SET NULL,
  company_id TEXT REFERENCES hireloom.companies(id) ON DELETE SET NULL,
  query TEXT NOT NULL DEFAULT '',
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hireloom_user_events_user
  ON hireloom.user_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hireloom_user_events_job
  ON hireloom.user_events (job_id, type);
-- Filter/facet performance for the aggregated board (thousands of rows):
-- newest-first paging, salary sort/range, type facet, skill overlap and
-- company-name search. All idempotent; created once, then IF NOT EXISTS
-- makes every later cold start a no-op.
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_status_published
  ON hireloom.jobs (status, (COALESCE(published_at, created_at)) DESC);
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_status_salary
  ON hireloom.jobs (status, salary_max DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_status_type
  ON hireloom.jobs (status, type);
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_skills_gin
  ON hireloom.jobs USING gin (skills);
CREATE INDEX IF NOT EXISTS idx_hireloom_companies_lower_name
  ON hireloom.companies (lower(name));
-- Derived filter attributes as STORED generated columns (2026-12-13 perf fix):
-- work mode / level / language used to be regex expressions re-evaluated over
-- every description by each of the ~10 facet queries, which made
-- GET /api/jobs?language=ar take >40s on the live board (7k+ jobs).
-- PostgreSQL now computes them once per row write; filters/facets read the
-- indexed columns. Semantics are identical to the old expressions:
-- hybrid/remote text signals, title level keywords, >=20 Arabic letters.
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS derived_work_mode TEXT
  GENERATED ALWAYS AS (CASE
    WHEN location ~* '\\mhybrid\\M' OR title ~* '\\mhybrid\\M'
      OR description ~* '\\mhybrid\\M' OR location LIKE '%هجين%' OR title LIKE '%هجين%'
      THEN 'hybrid'
    WHEN remote OR location ~* '\\m(remote|wfh)\\M' OR title ~* '\\mremote\\M'
      OR location LIKE '%عن بُعد%' OR location LIKE '%عن بعد%'
      THEN 'remote'
    ELSE 'onsite' END) STORED;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS derived_level TEXT
  GENERATED ALWAYS AS (CASE
    WHEN type = 'Internship' OR title ~* '\\m(intern|internship|trainee)\\M'
      OR title LIKE '%متدرب%' OR title LIKE '%تدريب%' THEN 'intern'
    WHEN title ~* '\\m(manager|director|chief|vp)\\M' OR title ~* '\\mhead of\\M'
      OR title LIKE '%مدير%' THEN 'manager'
    WHEN title ~* '\\m(lead|principal|staff|architect)\\M' OR title LIKE '%قائد%' THEN 'lead'
    WHEN title ~* '\\m(senior|sr)\\M' OR title LIKE '%خبير%' THEN 'senior'
    WHEN title ~* '\\m(junior|jr|entry)\\M' OR title LIKE '%مبتدئ%' THEN 'junior'
    ELSE 'mid' END) STORED;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS derived_language TEXT
  GENERATED ALWAYS AS (CASE
    WHEN char_length(regexp_replace(title || ' ' || description,
          '[^\\u0600-\\u06FF]', '', 'g')) >= 20 THEN 'ar'
    ELSE 'en' END) STORED;
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_status_work_mode
  ON hireloom.jobs (status, derived_work_mode);
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_status_level
  ON hireloom.jobs (status, derived_level);
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_status_language
  ON hireloom.jobs (status, derived_language);

-- Hierarchical place + subcategory facets (2026-12-13): country/city are
-- inferred from the free-text location (Egyptian governorates and Gulf
-- cities in Arabic and English included); subcategory from title/skills.
-- Stored generated columns + indexes keep facet queries fast at 7k+ rows.
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS derived_country TEXT
  GENERATED ALWAYS AS (CASE
    WHEN location ~* '\\m(egypt|cairo|giza|alexandria|mansoura|tanta|aswan|luxor|suez|ismailia|zagazig|benha|damietta|fayoum|minya|sohag|qena|asyut|assiut|port said|new cairo|6th of october|sheikh zayed)\\M'
      OR location LIKE '%مصر%' OR location LIKE '%القاهرة%' OR location LIKE '%الجيزة%'
      OR location LIKE '%الإسكندرية%' OR location LIKE '%المنصورة%' OR location LIKE '%طنطا%'
      OR location LIKE '%أسيوط%' OR location LIKE '%الزقازيق%' OR location LIKE '%بنها%'
      OR location LIKE '%دمياط%' OR location LIKE '%الفيوم%' OR location LIKE '%المنيا%'
      OR location LIKE '%سوهاج%' OR location LIKE '%قنا%' OR location LIKE '%الأقصر%'
      OR location LIKE '%أسوان%' OR location LIKE '%بورسعيد%' OR location LIKE '%السويس%'
      OR location LIKE '%الإسماعيلية%' OR location LIKE '%التجمع%' OR location LIKE '%الشيخ زايد%'
      OR location LIKE '%السادس من أكتوبر%' THEN 'Egypt'
    WHEN location ~* '\\m(saudi|riyadh|jeddah|dammam|khobar|makkah|mecca|medina|ksa)\\M'
      OR location LIKE '%السعودية%' OR location LIKE '%الرياض%' OR location LIKE '%جدة%'
      OR location LIKE '%الدمام%' OR location LIKE '%الخبر%' THEN 'Saudi Arabia'
    WHEN location ~* '\\m(uae|united arab emirates|dubai|abu dhabi|sharjah|ajman)\\M'
      OR location LIKE '%الإمارات%' OR location LIKE '%دبي%' OR location LIKE '%أبوظبي%'
      OR location LIKE '%الشارقة%' THEN 'UAE'
    WHEN location ~* '\\m(qatar|doha)\\M' OR location LIKE '%قطر%' OR location LIKE '%الدوحة%' THEN 'Qatar'
    WHEN location ~* '\\m(kuwait)\\M' OR location LIKE '%الكويت%' THEN 'Kuwait'
    WHEN location ~* '\\m(oman|muscat)\\M' OR location LIKE '%عمان%' OR location LIKE '%مسقط%' THEN 'Oman'
    WHEN location ~* '\\m(bahrain|manama)\\M' OR location LIKE '%البحرين%' OR location LIKE '%المنامة%' THEN 'Bahrain'
    WHEN location ~* '\\m(united states|usa|u\.s\.|new york|san francisco|seattle|austin|boston|chicago|los angeles|denver|atlanta|california|texas|washington|us only|remote - us|remote us)\\M'
      OR location ~ '(^|[^A-Za-z])US([^A-Za-z]|$)' THEN 'United States'
    WHEN location ~* '\\m(united kingdom|london|manchester|edinburgh)\\M'
      OR location ~ '(^|[^A-Za-z])UK([^A-Za-z]|$)' THEN 'United Kingdom'
    WHEN location ~* '\\m(germany|berlin|munich|hamburg)\\M' THEN 'Germany'
    WHEN location ~* '\\m(france|paris)\\M' THEN 'France'
    WHEN location ~* '\\m(ireland|dublin)\\M' THEN 'Ireland'
    WHEN location ~* '\\m(netherlands|amsterdam)\\M' THEN 'Netherlands'
    WHEN location ~* '\\m(spain|madrid|barcelona)\\M' THEN 'Spain'
    WHEN location ~* '\\m(poland|warsaw|krakow)\\M' THEN 'Poland'
    WHEN location ~* '\\m(india|bengaluru|bangalore|mumbai|delhi|hyderabad|pune|chennai)\\M' THEN 'India'
    WHEN location ~* '\\m(singapore)\\M' THEN 'Singapore'
    WHEN location ~* '\\m(japan|tokyo)\\M' THEN 'Japan'
    WHEN location ~* '\\m(canada|toronto|vancouver|montreal)\\M' THEN 'Canada'
    WHEN location ~* '\\m(australia|sydney|melbourne)\\M' THEN 'Australia'
    WHEN location ~* '\\m(brazil|sao paulo)\\M' THEN 'Brazil'
    WHEN location ~* '\\m(remote|anywhere|worldwide|distributed|global|wfh)\\M'
      OR location LIKE '%عن بُعد%' OR location LIKE '%عن بعد%' THEN 'Remote / Global'
    ELSE 'Other' END) STORED;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS derived_city TEXT
  GENERATED ALWAYS AS (CASE
    WHEN location ~* '\\m(cairo|new cairo)\\M' OR location LIKE '%القاهرة%' OR location LIKE '%التجمع%' THEN 'Cairo'
    WHEN location ~* '\\mgiza\\M' OR location LIKE '%الجيزة%' THEN 'Giza'
    WHEN location ~* '\\malexandria\\M' OR location LIKE '%الإسكندرية%' THEN 'Alexandria'
    WHEN location ~* '\\mmansoura\\M' OR location LIKE '%المنصورة%' THEN 'Mansoura'
    WHEN location ~* '\\mtanta\\M' OR location LIKE '%طنطا%' THEN 'Tanta'
    WHEN location ~* '\\m(asyut|assiut)\\M' OR location LIKE '%أسيوط%' THEN 'Asyut'
    WHEN location ~* '\\mzagazig\\M' OR location LIKE '%الزقازيق%' THEN 'Zagazig'
    WHEN location ~* '\\mismailia\\M' OR location LIKE '%الإسماعيلية%' THEN 'Ismailia'
    WHEN location ~* '\\msuez\\M' OR location LIKE '%السويس%' THEN 'Suez'
    WHEN location ~* '\\mport said\\M' OR location LIKE '%بورسعيد%' THEN 'Port Said'
    WHEN location ~* '\\maswan\\M' OR location LIKE '%أسوان%' THEN 'Aswan'
    WHEN location ~* '\\mluxor\\M' OR location LIKE '%الأقصر%' THEN 'Luxor'
    WHEN location ~* '\\mriyadh\\M' OR location LIKE '%الرياض%' THEN 'Riyadh'
    WHEN location ~* '\\mjeddah\\M' OR location LIKE '%جدة%' THEN 'Jeddah'
    WHEN location ~* '\\mdammam\\M' OR location LIKE '%الدمام%' THEN 'Dammam'
    WHEN location ~* '\\mdubai\\M' OR location LIKE '%دبي%' THEN 'Dubai'
    WHEN location ~* '\\mabu dhabi\\M' OR location LIKE '%أبوظبي%' THEN 'Abu Dhabi'
    WHEN location ~* '\\msharjah\\M' OR location LIKE '%الشارقة%' THEN 'Sharjah'
    WHEN location ~* '\\mdoha\\M' OR location LIKE '%الدوحة%' THEN 'Doha'
    WHEN location ~* '\\mkuwait city\\M' OR location LIKE '%مدينة الكويت%' THEN 'Kuwait City'
    WHEN location ~* '\\mmuscat\\M' OR location LIKE '%مسقط%' THEN 'Muscat'
    WHEN location ~* '\\mmanama\\M' OR location LIKE '%المنامة%' THEN 'Manama'
    WHEN location ~* '\\msan francisco\\M' THEN 'San Francisco'
    WHEN location ~* '\\mnew york\\M' THEN 'New York'
    WHEN location ~* '\\mseattle\\M' THEN 'Seattle'
    WHEN location ~* '\\maustin\\M' THEN 'Austin'
    WHEN location ~* '\\mboston\\M' THEN 'Boston'
    WHEN location ~* '\\mchicago\\M' THEN 'Chicago'
    WHEN location ~* '\\mlos angeles\\M' THEN 'Los Angeles'
    WHEN location ~* '\\mlondon\\M' THEN 'London'
    WHEN location ~* '\\mdublin\\M' THEN 'Dublin'
    WHEN location ~* '\\mberlin\\M' THEN 'Berlin'
    WHEN location ~* '\\mparis\\M' THEN 'Paris'
    WHEN location ~* '\\mamsterdam\\M' THEN 'Amsterdam'
    WHEN location ~* '\\m(bengaluru|bangalore)\\M' THEN 'Bengaluru'
    WHEN location ~* '\\msingapore\\M' THEN 'Singapore'
    WHEN location ~* '\\mtokyo\\M' THEN 'Tokyo'
    WHEN location ~* '\\mtoronto\\M' THEN 'Toronto'
    WHEN location ~* '\\msydney\\M' THEN 'Sydney'
    ELSE NULL END) STORED;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS derived_subcategory TEXT
  GENERATED ALWAYS AS (CASE
    WHEN title ~* '\\m(frontend|front-end|front end|react|vue|angular|ui engineer)\\M' THEN 'Frontend'
    WHEN title ~* '\\m(backend|back-end|back end|api|node|django|laravel|rails)\\M' THEN 'Backend'
    WHEN title ~* '\\m(fullstack|full-stack|full stack)\\M' THEN 'Full-stack'
    WHEN title ~* '\\m(mobile|ios|android|flutter|react native)\\M' THEN 'Mobile'
    WHEN title ~* '\\m(devops|sre|platform engineer|infrastructure|cloud|kubernetes)\\M' THEN 'DevOps / Cloud'
    WHEN title ~* '\\m(data|machine learning|ml engineer|ai engineer|analytics|scientist)\\M' THEN 'Data / AI'
    WHEN title ~* '\\m(qa|quality|test engineer|sdet)\\M' THEN 'QA / Testing'
    WHEN title ~* '\\m(security|cyber|infosec)\\M' THEN 'Security'
    WHEN title ~* '\\m(designer|design|ux|ui/ux|product design)\\M' THEN 'Design / UX'
    WHEN title ~* '\\m(product manager|product owner|program manager|project manager)\\M' THEN 'Product / Project'
    WHEN title ~* '\\m(marketing|growth|seo|content|brand|social media)\\M' THEN 'Marketing'
    WHEN title ~* '\\m(sales|account executive|account manager|business development)\\M' THEN 'Sales'
    WHEN title ~* '\\m(support|customer success|customer service|help desk)\\M' THEN 'Support / Success'
    WHEN title ~* '\\m(recruit|talent|human resources|people operations|\\mhr\\M)\\M' THEN 'HR / Recruiting'
    WHEN title ~* '\\m(finance|accountant|accounting|payroll|treasury)\\M' THEN 'Finance'
    WHEN title ~* '\\m(operations|supply|logistics|procurement)\\M' THEN 'Operations'
    WHEN title ~* '\\m(engineer|developer|software|programmer)\\M' THEN 'Engineering (other)'
    ELSE 'Other' END) STORED;
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_status_country
  ON hireloom.jobs (status, derived_country);
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_status_city
  ON hireloom.jobs (status, derived_city);
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_status_subcategory
  ON hireloom.jobs (status, derived_subcategory);
`;

async function seed(q) {
  const done = await q(`SELECT value FROM hireloom.meta WHERE key = 'seed_v1'`);
  if (done.rows.length) return false;
  for (const c of SEED_COMPANIES) {
    await q(
      `INSERT INTO hireloom.companies (id,name,tagline,industry,size,hq,hue,about,perks)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO NOTHING`,
      [c.id, c.name, c.tagline, c.industry, c.size, c.hq, c.hue, c.about, c.perks]);
  }
  const insertUser = async (u, passwordHash) => {
    await q(
      `INSERT INTO hireloom.users (id,name,email,password_hash,role,company_id,skills,email_verified_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,now()) ON CONFLICT (email) DO NOTHING`,
      [u.id, u.name, u.email.toLowerCase(), passwordHash, u.role, u.companyId || null, u.skills || []]);
  };
  // SECURITY: starter accounts are locked with random hashes unless the
  // operator explicitly provides seed passwords via environment (tests /
  // first-boot provisioning). Known/demo passwords are never seeded.
  const seedPasswords = {
    admin: process.env.SEED_ADMIN_PASSWORD,
    company: process.env.SEED_COMPANY_PASSWORD,
    seeker: process.env.SEED_SEEKER_PASSWORD,
  };
  for (const u of STARTER_ACCOUNTS) {
    const pw = seedPasswords[u.role];
    await insertUser(u, hashPassword(pw && pw.length >= 12 ? pw : crypto.randomUUID()));
  }
  // Recruiter/candidate starter rows share one hash of an unguessable random
  // password: they exist as job owners/applicants, not as shared logins.
  const lockedHash = hashPassword(crypto.randomUUID());
  for (const u of SEED_RECRUITERS) await insertUser(u, lockedHash);
  for (const u of SEED_CANDIDATES) await insertUser(u, lockedHash);
  for (const j of SEED_JOBS) {
    await q(
      `INSERT INTO hireloom.jobs (id,company_id,owner_id,title,category,location,type,remote,
         salary_min,salary_max,skills,description,status,featured,created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now() - ($15 || ' days')::interval)
       ON CONFLICT (id) DO NOTHING`,
      [j.id, j.companyId, j.ownerId, j.title, j.category, j.location, j.type, j.remote,
        j.salaryMin, j.salaryMax, j.skills, j.description, j.status, j.featured, String(j.postedDaysAgo)]);
  }
  let n = 0;
  for (const [seekerId, jobId, stage, daysAgo, cover] of SEED_APPLICATIONS) {
    n += 1;
    await q(
      `INSERT INTO hireloom.applications (id,job_id,seeker_id,cover,stage,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5, now() - ($6 || ' days')::interval, now() - ($6 || ' days')::interval)
       ON CONFLICT (id) DO NOTHING`,
      [`a-seed-${n}`, jobId, seekerId, cover, stage, String(daysAgo)]);
  }
  await q(`INSERT INTO hireloom.saved_jobs (user_id, job_id) VALUES ('u-seeker','j2')
           ON CONFLICT DO NOTHING`);
  await q(`INSERT INTO hireloom.job_alerts (id,user_id,keyword,category,location,remote_only)
           VALUES ('al-seed-1','u-seeker','React','Engineering','All',true) ON CONFLICT (id) DO NOTHING`);
  await q(`INSERT INTO hireloom.meta (key, value) VALUES ('seed_v1', now()::text)
           ON CONFLICT (key) DO NOTHING`);
  return true;
}

async function seedExtras(q) {
  const done = await q(`SELECT value FROM hireloom.meta WHERE key = 'extras_v1'`);
  if (done.rows.length) return;
  await q(`INSERT INTO hireloom.application_events (id, application_id, stage, actor_id, created_at)
           SELECT 'ev-' || id, id, stage, seeker_id, created_at FROM hireloom.applications
           ON CONFLICT (id) DO NOTHING`);
  const notes = [
    ['nt-seed-1', 'u-seeker', 'stage', 'Application update', 'Northwind Labs moved your Senior React Engineer application to Interview.', 'j1'],
    ['nt-seed-2', 'u-company', 'application', 'New applicant', 'Omar Adel applied to Senior React Engineer.', 'j1'],
    ['nt-seed-3', 'u-admin', 'moderation', 'Job awaiting moderation', 'React Native Developer at MedBridge is pending review.', 'j13'],
  ];
  for (const [id, userId, type, title, body, jobId] of notes) {
    await q(`INSERT INTO hireloom.notifications (id, user_id, type, title, body, job_id)
             SELECT $1,$2,$3,$4,$5,$6 WHERE EXISTS (SELECT 1 FROM hireloom.users WHERE id=$2)
             ON CONFLICT (id) DO NOTHING`, [id, userId, type, title, body, jobId]);
  }
  await q(`INSERT INTO hireloom.meta (key, value) VALUES ('extras_v1', now()::text)
           ON CONFLICT (key) DO NOTHING`);
}

async function migrateAuthEmail(q) {
  // One-time: accounts that predate email verification (including every
  // seeded/starter account) count as verified, so this feature never locks
  // an existing user out or banners them. Only registrations after this
  // migration start unverified.
  const done = await q(`SELECT value FROM hireloom.meta WHERE key = 'auth_email_v1'`);
  if (done.rows.length) return;
  await q(`UPDATE hireloom.users SET email_verified_at = COALESCE(email_verified_at, created_at)`);
  await q(`INSERT INTO hireloom.meta (key, value) VALUES ('auth_email_v1', now()::text)
           ON CONFLICT (key) DO NOTHING`);
}


async function migrateRebrand(q) {
  // One-time (2026-12-13): platform renamed Hireloom -> وظيفتك | Waziftak.
  // Only legacy *display* names are updated; schema/tables/emails/source ids
  // keep the hireloom identifier so nothing breaks.
  const done = await q(`SELECT value FROM hireloom.meta WHERE key = 'rebrand_waziftak_v1'`);
  if (done.rows.length) return;
  await q(`UPDATE hireloom.users SET name = 'Waziftak Admin' WHERE id = 'u-admin' AND name = 'Hireloom Admin'`);
  await q(`UPDATE hireloom.users SET name = 'Waziftak Aggregator' WHERE name = 'Hireloom Aggregator'`);
  await q(`INSERT INTO hireloom.meta (key, value) VALUES ('rebrand_waziftak_v1', now()::text)
           ON CONFLICT (key) DO NOTHING`);
}

async function migrateSalaryGuard(q) {
  // One-time cleanup of implausible aggregated salary bands already stored
  // (source typos / merged base+OTE). Direct postings are untouched; new
  // ingest is guarded in api/ingest.js + aggregator/normalize.mjs.
  const done = await q(`SELECT value FROM hireloom.meta WHERE key = 'salary_guard_v1'`);
  if (done.rows.length) return;
  await q(`UPDATE hireloom.jobs SET salary_min = NULL, salary_max = NULL
           WHERE source IS NOT NULL AND source <> 'hireloom'
             AND salary_min IS NOT NULL AND salary_max IS NOT NULL
             AND (salary_min < 50 OR salary_max > 60000 OR salary_max > salary_min * 3)`);
  await q(`INSERT INTO hireloom.meta (key, value) VALUES ('salary_guard_v1', now()::text)
           ON CONFLICT (key) DO NOTHING`);
}

/** Create schema + seed starter content once (idempotent, race-safe). */

async function migrateContentFixes(q) {
  const done = await q(`SELECT value FROM hireloom.meta WHERE key = 'content_fixes_v1'`);
  if (done.rows.length) return;
  await q(`UPDATE hireloom.jobs SET category = 'Legal'
    WHERE category = 'Engineering'
      AND (title ~* '(lawyer|legal|attorney|محامي|قانون|استشارة قانونية)'
           OR description ~* '(lawyer|legal consultation|محامي|استشارة قانونية)')`);
  await q(`INSERT INTO hireloom.meta (key, value) VALUES ('content_fixes_v1', now()::text)
           ON CONFLICT (key) DO NOTHING`);
}

async function bootstrapAdmin(q) {
  const email = String(process.env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.ADMIN_BOOTSTRAP_PASSWORD || '');
  if (!email || password.length < 12) return;
  const fp = crypto.createHash('sha256').update(`${email}:${password}`).digest('hex');
  const done = await q(`SELECT value FROM hireloom.meta WHERE key = 'admin_bootstrap_fp'`);
  if (done.rows[0]?.value === fp) return;

  // The seeded administrator has the stable id `u-admin`, but the operator
  // may rotate its email through ADMIN_BOOTSTRAP_EMAIL. An INSERT with
  // ON CONFLICT(email) is not enough in that case: the proposed row still
  // collides with the existing primary key, aborting ensureDb's transaction
  // and taking every DB-backed endpoint down. Resolve both identities first
  // (ensureDb serializes initialization with an advisory lock in production).
  const existing = await q(
    `SELECT id, email FROM hireloom.users
      WHERE id = 'u-admin' OR lower(email) = $1
      ORDER BY CASE WHEN id = 'u-admin' THEN 0 ELSE 1 END`,
    [email]);
  const seededAdmin = existing.rows.find((row) => row.id === 'u-admin');
  const emailOwner = existing.rows.find((row) => String(row.email).toLowerCase() === email);
  const passwordHash = hashPassword(password);

  if (seededAdmin && emailOwner && seededAdmin.id !== emailOwner.id) {
    // Both identities exist as different rows. Promote the account that owns
    // the configured email and lock/demote the stale seeded administrator so
    // there is still exactly one bootstrap-controlled admin login.
    await q(
      `UPDATE hireloom.users
          SET password_hash = $2, role = 'admin', company_id = NULL,
              email_verified_at = COALESCE(email_verified_at, now()),
              token_version = token_version + 1
        WHERE id = $1`,
      [emailOwner.id, passwordHash]);
    await q(
      `UPDATE hireloom.users
          SET password_hash = $1, role = 'seeker',
              token_version = token_version + 1
        WHERE id = 'u-admin'`,
      [hashPassword(crypto.randomUUID())]);
  } else if (seededAdmin || emailOwner) {
    // Normal rotation path: update the existing row in place, including its
    // email when this is the seeded u-admin account under an old address.
    const target = seededAdmin || emailOwner;
    await q(
      `UPDATE hireloom.users
          SET email = $2, password_hash = $3, role = 'admin', company_id = NULL,
              email_verified_at = COALESCE(email_verified_at, now()),
              token_version = token_version + 1
        WHERE id = $1`,
      [target.id, email, passwordHash]);
  } else {
    await q(
      `INSERT INTO hireloom.users (id,name,email,password_hash,role,company_id,skills,email_verified_at)
       VALUES ('u-admin','Waziftak Admin',$1,$2,'admin',NULL,'{}',now())`,
      [email, passwordHash]);
  }

  await q(`INSERT INTO hireloom.meta (key, value) VALUES ('admin_bootstrap_fp', $1)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [fp]);
}

export function ensureDb() {
  if (!readyPromise) {
    readyPromise = (async () => {
      if (injected) {
        await injected(DDL);
        await seed(injected);
        await seedExtras(injected);
        await migrateAuthEmail(injected);
        await migrateRebrand(injected);
        await migrateSalaryGuard(injected);
        await migrateContentFixes(injected);
        await bootstrapAdmin(injected);
        return;
      }
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        // Serialize first-boot init across serverless instances.
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('hireloom-init'))`);
        await client.query(DDL);
        await seed((t, p) => client.query(t, p));
        await seedExtras((t, p) => client.query(t, p));
        await migrateAuthEmail((t, p) => client.query(t, p));
        await migrateRebrand((t, p) => client.query(t, p));
        await migrateSalaryGuard((t, p) => client.query(t, p));
        await migrateContentFixes((t, p) => client.query(t, p));
        await bootstrapAdmin((t, p) => client.query(t, p));
        await client.query('COMMIT');
      } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* already rolled back */ }
        throw err;
      } finally {
        client.release();
      }
    })().catch((err) => { readyPromise = null; throw err; });
  }
  return readyPromise;
}

// ---------- passwords (scrypt) ----------
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, N, r, p, saltB64, hashB64] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const expected = Buffer.from(hashB64, 'base64url');
    const actual = crypto.scryptSync(String(password), Buffer.from(saltB64, 'base64url'),
      expected.length, { N: Number(N), r: Number(r), p: Number(p) });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}

// ---------- JWT (HS256) ----------
export function authSecretMode() {
  if (process.env.JWT_SECRET || process.env.AUTH_SECRET) return 'env-secret';
  if (databaseUrl()) return 'derived-from-database-url';
  return 'dev-fallback';
}
function secret() {
  const env = process.env.JWT_SECRET || process.env.AUTH_SECRET;
  if (env) return env;
  const url = databaseUrl();
  if (url) return crypto.createHash('sha256').update(`hireloom-jwt:${url}`).digest('hex');
  return 'hireloom-dev-only-secret-change-me';
}
const b64url = (buf) => Buffer.from(buf).toString('base64url');

export function signToken(user) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({
    sub: user.id, email: user.email, role: user.role, name: user.name,
    companyId: user.companyId || null, tv: Number(user.tokenVersion ?? 0),
    iat: now, exp: now + 7 * 24 * 3600,
  }));
  const sig = crypto.createHmac('sha256', secret()).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

export function verifyToken(token) {
  try {
    const [header, payload, sig] = String(token).split('.');
    if (!header || !payload || !sig) return null;
    const expected = crypto.createHmac('sha256', secret()).update(`${header}.${payload}`).digest();
    const actual = Buffer.from(sig, 'base64url');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (!claims.sub || !claims.role || claims.exp < Math.floor(Date.now() / 1000)) return null;
    return { id: claims.sub, email: claims.email, role: claims.role, name: claims.name,
      companyId: claims.companyId, tokenVersion: Number(claims.tv ?? 0) };
  } catch { return null; }
}

export function authUser(req) {
  const h = req.headers?.authorization || req.headers?.Authorization || '';
  const token = h.replace(/^Bearer\s+/i, '').trim();
  return token ? verifyToken(token) : null;
}

/** Best-effort client IP for rate limiting (first x-forwarded-for hop). */
export const requestIp = (req) =>
  String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim().slice(0, 64);

/**
 * Signature check plus database check: the account must still exist and the
 * JWT's token_version must match the row, so a password reset/change (which bumps
 * token_version) revokes every session issued before it. Role/email/name
 * come from the database, not stale claims. Returns null when invalid.
 */
export async function authUserChecked(req) {
  const claims = authUser(req);
  if (!claims) return null;
  await ensureDb();
  const row = await getUserRow(claims.id);
  if (!row || Number(row.token_version ?? 0) !== claims.tokenVersion) return null;
  return {
    id: row.id, email: row.email, role: row.role, name: row.name,
    companyId: row.company_id || null, tokenVersion: Number(row.token_version ?? 0),
    emailVerified: Boolean(row.email_verified_at),
  };
}

// ---------- HTTP helpers ----------
export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

export function body(req) {
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body || '{}'); } catch { return {}; }
  }
  return req.body || {};
}

/** Wrap a handler: uniform 503 (no DB) / 500 handling, never leaks internals. */
export function handle(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof DbNotConfigured || err?.code === 'DB_NOT_CONFIGURED') {
        return send(res, 503, { error: 'Database connection is not configured yet (DATABASE_URL missing).', code: 'DB_NOT_CONFIGURED' });
      }
      console.error('hireloom api error', err?.code || '', err?.message || err);
      if (!res.writableEnded) return send(res, 500, { error: 'Internal server error.' });
    }
  };
}

/** Require a signed-in user; with `action`, also enforce the RBAC matrix. */
export async function requireAuth(req, res, action) {
  if (!authUser(req)) { send(res, 401, { error: 'Authentication required. Sign in first.' }); return null; }
  const u = await authUserChecked(req);
  if (!u) { send(res, 401, { error: 'Session is no longer valid. Sign in again.' }); return null; }
  if (action && !can(u.role, action)) {
    send(res, 403, { error: `Role '${u.role}' cannot perform '${action}' (RBAC).` });
    return null;
  }
  return u;
}

// ---------- row mappers ----------
export const mapUser = (r) => r && ({
  id: r.id, name: r.name, email: r.email, role: r.role,
  companyId: r.company_id || null, company: r.company_name || null,
  skills: r.skills || [], headline: r.headline || '', location: r.location || '',
  website: r.website || '', createdAt: r.created_at,
  emailVerified: Boolean(r.email_verified_at),
  emailVerifiedAt: r.email_verified_at || null,
  tokenVersion: Number(r.token_version ?? 0),
});

export const mapNotification = (r) => ({
  id: r.id, type: r.type, title: r.title, body: r.body, jobId: r.job_id,
  read: Boolean(r.read_at), createdAt: r.created_at,
});

/** In-app notification for one user (best-effort: never breaks the action). */
export async function notify(userId, type, title, body = '', jobId = null) {
  if (!userId) return;
  try {
    await query(
      `INSERT INTO hireloom.notifications (id, user_id, type, title, body, job_id)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [newId('nt'), userId, type, title, body, jobId]);
  } catch { /* notifications must not fail the main operation */ }
}
/**
 * In-app notification for every follower of a company (new-job alerts).
 * One INSERT..SELECT so it stays a single query however many followers
 * there are; best-effort like notify(). The actor is excluded so a company
 * user who somehow follows their own company is never self-notified.
 * Returns how many notifications were inserted.
 */
export async function notifyFollowers(companyId, type, title, body = '', jobId = null, excludeUserId = null) {
  if (!companyId) return 0;
  try {
    const r = await query(
      `INSERT INTO hireloom.notifications (id, user_id, type, title, body, job_id)
       SELECT 'nt-' || gen_random_uuid()::text, f.user_id, $2, $3, $4, $5
       FROM hireloom.company_follows f
       WHERE f.company_id = $1 AND ($6::text IS NULL OR f.user_id <> $6)
       RETURNING id`,
      [companyId, type, title, body, jobId, excludeUserId]);
    return r.rows.length;
  } catch { return 0; /* notifications must not fail the main operation */ }
}
export const mapCompany = (r) => ({
  id: r.id, name: r.name, tagline: r.tagline, industry: r.industry, size: r.size,
  hq: r.hq, hue: r.hue, about: r.about, perks: r.perks || [],
  openRoles: Number(r.open_roles ?? 0),
  followers: Number(r.followers ?? 0),
  following: Boolean(r.following),
  ...(r.followed_at ? { followedAt: r.followed_at } : {}),
});
/**
 * Derived job attributes. External sources rarely publish work mode /
 * level / language, so they are inferred deterministically — stored as
 * generated columns (derived_work_mode / derived_level / derived_language,
 * see DDL) so GET /api/jobs filters and facets read indexed values instead
 * of re-running regexes over every description on each request:
 *  - workMode: 'hybrid' when location/title/description say hybrid/هجين,
 *    else 'remote' when the remote flag is set or location/title say
 *    remote/عن بُعد, else 'onsite'.
 *  - level: from the title (intern/junior/mid/senior/lead/manager,
 *    Arabic equivalents included); Internship type counts as intern,
 *    anything unmarked is 'mid'.
 *  - language: 'ar' when title+description carry >= 20 Arabic letters,
 *    else 'en' (a passing mention of Arabic does not flip a listing).
 *  - currency: salaries are normalised to USD/month at ingest
 *    (aggregator/normalize.mjs); there is no per-job currency data.
 */
export const JOB_WORK_MODE_SQL = 'j.derived_work_mode';
export const JOB_LEVEL_SQL = 'j.derived_level';
export const JOB_LANGUAGE_SQL = 'j.derived_language';
export const JOB_COUNTRY_SQL = 'j.derived_country';
export const JOB_CITY_SQL = 'j.derived_city';
export const JOB_SUBCATEGORY_SQL = 'j.derived_subcategory';
export const JOB_POSTED_SQL = `COALESCE(j.published_at, j.created_at)`;

// The same board can arrive through two channels (Jobspresso RSS as
// `jobspresso` and the browser bot as `browser-jobspresso`). Facets,
// filters and source counts must treat them as ONE source, otherwise the
// UI shows the same label twice with split counts (20 + 19).
export const SOURCE_ALIASES = { 'browser-jobspresso': 'jobspresso' };
export const canonicalSource = (s) => SOURCE_ALIASES[s] || s;
export const expandSourceFilter = (sources) => [...new Set(sources.flatMap((s) => {
  const canon = canonicalSource(s);
  return [canon, ...Object.keys(SOURCE_ALIASES).filter((a) => SOURCE_ALIASES[a] === canon)];
}))];
export const JOB_SOURCE_SQL = `CASE WHEN j.source = 'browser-jobspresso' THEN 'jobspresso' ELSE j.source END`;

// Aggregator fallbacks that are not real companies ("Jobspresso listing",
// "Company hidden", freelance-request buckets…). They stay attached to
// their jobs for attribution but must not inflate the company directory
// or the hero company count. `alias` is the companies table alias.
export const placeholderCompanySql = (alias = 'c') => `(
  lower(${alias}.name) LIKE '% listing'
  OR ${alias}.name IN ('Company hidden', 'GlobalJobs org',
    'منظمة دولية عبر GlobalJobs', 'مشروع عمل حر على مستقل', 'طلب خدمة على خمسات')
)`;

// Owner identity is private: only the owner themselves and admins see
// ownerId/ownerEmail. Public/seeker responses omit both fields entirely
// (the aggregator/company account emails used to leak to every guest).
// Callers must pass the viewer explicitly — never `rows.map(mapJob)`,
// which would pass the array index as the viewer.
export const mapJob = (r, viewer = null) => ({
  id: r.id, title: r.title, company: r.company_name, companyId: r.company_id,
  category: r.category, location: r.location, type: r.type, remote: r.remote,
  salaryMin: r.salary_min, salaryMax: r.salary_max, skills: r.skills || [],
  description: r.description, status: r.status, featured: r.featured,
  ...(viewer && (viewer.role === 'admin' || viewer.id === r.owner_id)
    ? { ownerId: r.owner_id, ownerEmail: r.owner_email } : {}),
  source: r.source || 'hireloom',
  externalId: r.external_id || null,
  applyUrl: r.apply_url || null,
  isExternal: Boolean(r.source && r.source !== 'hireloom'),
  publishedAt: r.published_at || null,
  lastSeenAt: r.last_seen_at || null,
  workMode: r.work_mode || (r.remote ? 'remote' : 'onsite'),
  level: r.level || 'mid',
  language: r.language || 'en',
  country: r.country || null, city: r.city || null,
  subcategory: r.subcategory || null,
  currency: 'USD',
  postedDaysAgo: Math.max(0, Math.floor(Number(r.posted_days_ago ?? 0))),
  applicants: Number(r.applicants ?? 0), createdAt: r.created_at,
});
export const mapApplication = (r) => ({
  id: r.id, jobId: r.job_id, seekerId: r.seeker_id, seekerEmail: r.seeker_email,
  seekerName: r.seeker_name, cover: r.cover, stage: r.stage,
  previousStage: r.previous_stage || undefined,
  appliedDaysAgo: Math.max(0, Math.floor(Number(r.applied_days_ago ?? 0))),
  createdAt: r.created_at,
  job: { id: r.job_id, title: r.job_title, company: r.company_name, status: r.job_status },
  events: Array.isArray(r.events) ? r.events : [],
});

export const JOB_SELECT = `
  SELECT j.*, c.name AS company_name, u.email AS owner_email,
    ${JOB_WORK_MODE_SQL} AS work_mode, ${JOB_LEVEL_SQL} AS level,
    ${JOB_LANGUAGE_SQL} AS language,
    ${JOB_COUNTRY_SQL} AS country, ${JOB_CITY_SQL} AS city,
    ${JOB_SUBCATEGORY_SQL} AS subcategory,
    EXTRACT(EPOCH FROM (now() - j.created_at)) / 86400 AS posted_days_ago,
    (SELECT COUNT(*) FROM hireloom.applications a
      WHERE a.job_id = j.id AND a.stage <> 'Withdrawn') AS applicants
  FROM hireloom.jobs j
  JOIN hireloom.companies c ON c.id = j.company_id
  JOIN hireloom.users u ON u.id = j.owner_id`;

export const APPLICATION_SELECT = `
  SELECT a.*, s.email AS seeker_email, s.name AS seeker_name,
    j.title AS job_title, j.status AS job_status, c.name AS company_name,
    EXTRACT(EPOCH FROM (now() - a.created_at)) / 86400 AS applied_days_ago,
    COALESCE((SELECT json_agg(json_build_object('stage', e.stage, 'createdAt', e.created_at)
                               ORDER BY e.created_at)
              FROM hireloom.application_events e WHERE e.application_id = a.id), '[]'::json) AS events
  FROM hireloom.applications a
  JOIN hireloom.users s ON s.id = a.seeker_id
  JOIN hireloom.jobs j ON j.id = a.job_id
  JOIN hireloom.companies c ON c.id = j.company_id`;

export async function getUserRow(id) {
  const r = await query(
    `SELECT u.*, c.name AS company_name FROM hireloom.users u
     LEFT JOIN hireloom.companies c ON c.id = u.company_id WHERE u.id = $1`, [id]);
  return r.rows[0] || null;
}

export const newId = (prefix) => `${prefix}-${crypto.randomUUID()}`;
export const slugify = (s) => String(s).toLowerCase().trim()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'company';
export const cleanSkills = (skills) => (Array.isArray(skills) ? skills : [])
  .map((s) => String(s).trim().slice(0, 40)).filter(Boolean).slice(0, 30);
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
