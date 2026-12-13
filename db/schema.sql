-- Hireloom — PostgreSQL schema (production data layer).
-- The live demo runs on clearly-labelled fictional seed data; point
-- DATABASE_URL at a real PostgreSQL (docker-compose.yml) and run this file
-- to provision the production tables the API is designed against.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE user_role AS ENUM ('admin', 'company', 'seeker');
CREATE TYPE job_status AS ENUM ('pending', 'open', 'closed');
CREATE TYPE application_stage AS ENUM ('Applied', 'Screening', 'Interview', 'Offer', 'Hired', 'Rejected');

CREATE TABLE companies (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL UNIQUE,
  tagline     TEXT,
  industry    TEXT,
  size        TEXT,
  hq          TEXT,
  about       TEXT,
  perks       TEXT[] NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  email         CITEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,               -- bcrypt/argon2 hash, never plaintext
  role          user_role NOT NULL DEFAULT 'seeker',
  company_id    UUID REFERENCES companies(id) ON DELETE SET NULL,
  skills        TEXT[] NOT NULL DEFAULT '{}', -- powers skill-match scoring
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT company_role_needs_company CHECK (role <> 'company' OR company_id IS NOT NULL)
);

CREATE TABLE jobs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  owner_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title        TEXT NOT NULL CHECK (char_length(title) >= 4),
  category     TEXT NOT NULL,
  location     TEXT NOT NULL,
  type         TEXT NOT NULL CHECK (type IN ('Full-time','Part-time','Contract','Internship')),
  remote       BOOLEAN NOT NULL DEFAULT false,
  salary_min   INTEGER NOT NULL CHECK (salary_min > 0),
  salary_max   INTEGER NOT NULL CHECK (salary_max >= salary_min),
  skills       TEXT[] NOT NULL DEFAULT '{}',
  description  TEXT NOT NULL CHECK (char_length(description) >= 30),
  status       job_status NOT NULL DEFAULT 'pending',  -- admin moderation gate
  featured     BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at    TIMESTAMPTZ
);

CREATE TABLE applications (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id      UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  seeker_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cover       TEXT NOT NULL CHECK (char_length(cover) >= 20),
  stage       application_stage NOT NULL DEFAULT 'Applied',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (job_id, seeker_id)                  -- one application per seeker per job
);

CREATE TABLE saved_jobs (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id     UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, job_id)
);

CREATE TABLE job_alerts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  keyword     TEXT NOT NULL,
  category    TEXT,
  location    TEXT,
  remote_only BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Search / filter indexes (category + location + salary are the hot paths)
CREATE INDEX idx_jobs_status_category ON jobs (status, category);
CREATE INDEX idx_jobs_location        ON jobs (location);
CREATE INDEX idx_jobs_salary          ON jobs (salary_max DESC);
CREATE INDEX idx_jobs_company         ON jobs (company_id);
CREATE INDEX idx_jobs_skills          ON jobs USING GIN (skills);
CREATE INDEX idx_jobs_search          ON jobs USING GIN (to_tsvector('english', title || ' ' || description));
CREATE INDEX idx_applications_job     ON applications (job_id, stage);
CREATE INDEX idx_applications_seeker  ON applications (seeker_id);
CREATE INDEX idx_users_role           ON users (role);
