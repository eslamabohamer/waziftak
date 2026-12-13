-- Hireloom — PostgreSQL schema (schema `hireloom` inside the shared database).
-- The API creates this automatically (idempotent migration + one-time starter
-- seed) on first request when DATABASE_URL is set; this file is the readable
-- reference and can also be run manually / via docker-compose.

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
  password_hash TEXT NOT NULL,               -- scrypt hash, never plaintext
  role TEXT NOT NULL CHECK (role IN ('admin','company','seeker')),
  company_id TEXT REFERENCES hireloom.companies(id) ON DELETE SET NULL,
  skills TEXT[] NOT NULL DEFAULT '{}',      -- powers skill-match scoring
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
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
  previous_stage TEXT,                      -- stage it was withdrawn from, if any
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One ACTIVE application per seeker per job; withdrawn history does not block re-applying.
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

-- Profile fields, in-app notifications, application history, login guard.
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

-- Email verification / password reset. Only the SHA-256 hash of each
-- single-use token is stored (verify: 24h expiry, reset: 1h); the plaintext
-- travels in the emailed link, or in email_outbox when no mail provider
-- (RESEND_API_KEY + MAIL_FROM) is configured. token_version is bumped on
-- password reset to revoke previously issued JWTs. Accounts that predate
-- this feature are marked verified by a one-time migration in the API.
ALTER TABLE hireloom.users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
ALTER TABLE hireloom.users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS hireloom.auth_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES hireloom.users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify','reset')),
  token_hash TEXT NOT NULL UNIQUE,          -- SHA-256 of the token, never plaintext
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,                      -- set on use or when superseded
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hireloom_auth_tokens_user
  ON hireloom.auth_tokens (user_id, purpose, used_at);

CREATE TABLE IF NOT EXISTS hireloom.email_outbox (
  id TEXT PRIMARY KEY, to_email TEXT NOT NULL, subject TEXT NOT NULL,
  body TEXT NOT NULL,                       -- holds the action link: sensitive
  status TEXT NOT NULL,                     -- queued-no-provider | queued-provider-error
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

-- Company follows (LinkedIn-style company alerts): any signed-in user can
-- follow a company (never their own); followers get an in-app notification
-- (type 'company_job') when the company publishes a new job or reopens one.
-- The composite primary key makes follow/unfollow idempotent.
CREATE TABLE IF NOT EXISTS hireloom.company_follows (
  user_id TEXT NOT NULL REFERENCES hireloom.users(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES hireloom.companies(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (user_id, company_id)
);
CREATE INDEX IF NOT EXISTS idx_hireloom_company_follows_company
  ON hireloom.company_follows (company_id);
