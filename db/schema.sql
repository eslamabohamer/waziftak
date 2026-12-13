-- وظيفتك | Waziftak — PostgreSQL schema (schema `hireloom` inside the shared database).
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

-- External job aggregation (browser bot primary, APIs auxiliary).
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'hireloom';
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS external_id TEXT;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS apply_url TEXT;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS fingerprint TEXT;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS quality_score INTEGER;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS country TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_hireloom_jobs_source_external
  ON hireloom.jobs (source, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_fingerprint
  ON hireloom.jobs (fingerprint) WHERE fingerprint IS NOT NULL;
CREATE TABLE IF NOT EXISTS hireloom.ingest_runs (
  id TEXT PRIMARY KEY, source TEXT NOT NULL,
  received INTEGER NOT NULL DEFAULT 0, inserted INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0, expired INTEGER NOT NULL DEFAULT 0,
  complete BOOLEAN NOT NULL DEFAULT false, health JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hireloom_ingest_runs_source
  ON hireloom.ingest_runs (source, created_at DESC);

-- Derived filter attributes as STORED generated columns (2026-12-13 perf fix):
-- work mode / level / language used to be regex expressions re-evaluated over
-- every description by each of the ~10 facet queries, which made
-- GET /api/jobs?language=ar take >40s on the live board (7k+ jobs).
-- PostgreSQL now computes them once per row write; filters/facets read the
-- indexed columns. Semantics are identical to the old expressions:
-- hybrid/remote text signals, title level keywords, >=20 Arabic letters.
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS derived_work_mode TEXT
  GENERATED ALWAYS AS (CASE
    WHEN location ~* '\mhybrid\M' OR title ~* '\mhybrid\M'
      OR description ~* '\mhybrid\M' OR location LIKE '%هجين%' OR title LIKE '%هجين%'
      THEN 'hybrid'
    WHEN remote OR location ~* '\m(remote|wfh)\M' OR title ~* '\mremote\M'
      OR location LIKE '%عن بُعد%' OR location LIKE '%عن بعد%'
      THEN 'remote'
    ELSE 'onsite' END) STORED;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS derived_level TEXT
  GENERATED ALWAYS AS (CASE
    WHEN type = 'Internship' OR title ~* '\m(intern|internship|trainee)\M'
      OR title LIKE '%متدرب%' OR title LIKE '%تدريب%' THEN 'intern'
    WHEN title ~* '\m(manager|director|chief|vp)\M' OR title ~* '\mhead of\M'
      OR title LIKE '%مدير%' THEN 'manager'
    WHEN title ~* '\m(lead|principal|staff|architect)\M' OR title LIKE '%قائد%' THEN 'lead'
    WHEN title ~* '\m(senior|sr)\M' OR title LIKE '%خبير%' THEN 'senior'
    WHEN title ~* '\m(junior|jr|entry)\M' OR title LIKE '%مبتدئ%' THEN 'junior'
    ELSE 'mid' END) STORED;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS derived_language TEXT
  GENERATED ALWAYS AS (CASE
    WHEN char_length(regexp_replace(title || ' ' || description,
          '[^\u0600-\u06FF]', '', 'g')) >= 20 THEN 'ar'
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
    WHEN location ~* '\m(egypt|cairo|giza|alexandria|mansoura|tanta|aswan|luxor|suez|ismailia|zagazig|benha|damietta|fayoum|minya|sohag|qena|asyut|assiut|port said|new cairo|6th of october|sheikh zayed)\M'
      OR location LIKE '%مصر%' OR location LIKE '%القاهرة%' OR location LIKE '%الجيزة%'
      OR location LIKE '%الإسكندرية%' OR location LIKE '%المنصورة%' OR location LIKE '%طنطا%'
      OR location LIKE '%أسيوط%' OR location LIKE '%الزقازيق%' OR location LIKE '%بنها%'
      OR location LIKE '%دمياط%' OR location LIKE '%الفيوم%' OR location LIKE '%المنيا%'
      OR location LIKE '%سوهاج%' OR location LIKE '%قنا%' OR location LIKE '%الأقصر%'
      OR location LIKE '%أسوان%' OR location LIKE '%بورسعيد%' OR location LIKE '%السويس%'
      OR location LIKE '%الإسماعيلية%' OR location LIKE '%التجمع%' OR location LIKE '%الشيخ زايد%'
      OR location LIKE '%السادس من أكتوبر%' THEN 'Egypt'
    WHEN location ~* '\m(saudi|riyadh|jeddah|dammam|khobar|makkah|mecca|medina|ksa)\M'
      OR location LIKE '%السعودية%' OR location LIKE '%الرياض%' OR location LIKE '%جدة%'
      OR location LIKE '%الدمام%' OR location LIKE '%الخبر%' THEN 'Saudi Arabia'
    WHEN location ~* '\m(uae|united arab emirates|dubai|abu dhabi|sharjah|ajman)\M'
      OR location LIKE '%الإمارات%' OR location LIKE '%دبي%' OR location LIKE '%أبوظبي%'
      OR location LIKE '%الشارقة%' THEN 'UAE'
    WHEN location ~* '\m(qatar|doha)\M' OR location LIKE '%قطر%' OR location LIKE '%الدوحة%' THEN 'Qatar'
    WHEN location ~* '\m(kuwait)\M' OR location LIKE '%الكويت%' THEN 'Kuwait'
    WHEN location ~* '\m(oman|muscat)\M' OR location LIKE '%عمان%' OR location LIKE '%مسقط%' THEN 'Oman'
    WHEN location ~* '\m(bahrain|manama)\M' OR location LIKE '%البحرين%' OR location LIKE '%المنامة%' THEN 'Bahrain'
    WHEN location ~* '\m(united states|usa|u\.s\.|new york|san francisco|seattle|austin|boston|chicago|los angeles|denver|atlanta|california|texas|washington|us only|remote - us|remote us)\M'
      OR location ~ '(^|[^A-Za-z])US([^A-Za-z]|$)' THEN 'United States'
    WHEN location ~* '\m(united kingdom|london|manchester|edinburgh)\M'
      OR location ~ '(^|[^A-Za-z])UK([^A-Za-z]|$)' THEN 'United Kingdom'
    WHEN location ~* '\m(germany|berlin|munich|hamburg)\M' THEN 'Germany'
    WHEN location ~* '\m(france|paris)\M' THEN 'France'
    WHEN location ~* '\m(ireland|dublin)\M' THEN 'Ireland'
    WHEN location ~* '\m(netherlands|amsterdam)\M' THEN 'Netherlands'
    WHEN location ~* '\m(spain|madrid|barcelona)\M' THEN 'Spain'
    WHEN location ~* '\m(poland|warsaw|krakow)\M' THEN 'Poland'
    WHEN location ~* '\m(india|bengaluru|bangalore|mumbai|delhi|hyderabad|pune|chennai)\M' THEN 'India'
    WHEN location ~* '\m(singapore)\M' THEN 'Singapore'
    WHEN location ~* '\m(japan|tokyo)\M' THEN 'Japan'
    WHEN location ~* '\m(canada|toronto|vancouver|montreal)\M' THEN 'Canada'
    WHEN location ~* '\m(australia|sydney|melbourne)\M' THEN 'Australia'
    WHEN location ~* '\m(brazil|sao paulo)\M' THEN 'Brazil'
    WHEN location ~* '\m(remote|anywhere|worldwide|distributed|global|wfh)\M'
      OR location LIKE '%عن بُعد%' OR location LIKE '%عن بعد%' THEN 'Remote / Global'
    ELSE 'Other' END) STORED;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS derived_city TEXT
  GENERATED ALWAYS AS (CASE
    WHEN location ~* '\m(cairo|new cairo)\M' OR location LIKE '%القاهرة%' OR location LIKE '%التجمع%' THEN 'Cairo'
    WHEN location ~* '\mgiza\M' OR location LIKE '%الجيزة%' THEN 'Giza'
    WHEN location ~* '\malexandria\M' OR location LIKE '%الإسكندرية%' THEN 'Alexandria'
    WHEN location ~* '\mmansoura\M' OR location LIKE '%المنصورة%' THEN 'Mansoura'
    WHEN location ~* '\mtanta\M' OR location LIKE '%طنطا%' THEN 'Tanta'
    WHEN location ~* '\m(asyut|assiut)\M' OR location LIKE '%أسيوط%' THEN 'Asyut'
    WHEN location ~* '\mzagazig\M' OR location LIKE '%الزقازيق%' THEN 'Zagazig'
    WHEN location ~* '\mismailia\M' OR location LIKE '%الإسماعيلية%' THEN 'Ismailia'
    WHEN location ~* '\msuez\M' OR location LIKE '%السويس%' THEN 'Suez'
    WHEN location ~* '\mport said\M' OR location LIKE '%بورسعيد%' THEN 'Port Said'
    WHEN location ~* '\maswan\M' OR location LIKE '%أسوان%' THEN 'Aswan'
    WHEN location ~* '\mluxor\M' OR location LIKE '%الأقصر%' THEN 'Luxor'
    WHEN location ~* '\mriyadh\M' OR location LIKE '%الرياض%' THEN 'Riyadh'
    WHEN location ~* '\mjeddah\M' OR location LIKE '%جدة%' THEN 'Jeddah'
    WHEN location ~* '\mdammam\M' OR location LIKE '%الدمام%' THEN 'Dammam'
    WHEN location ~* '\mdubai\M' OR location LIKE '%دبي%' THEN 'Dubai'
    WHEN location ~* '\mabu dhabi\M' OR location LIKE '%أبوظبي%' THEN 'Abu Dhabi'
    WHEN location ~* '\msharjah\M' OR location LIKE '%الشارقة%' THEN 'Sharjah'
    WHEN location ~* '\mdoha\M' OR location LIKE '%الدوحة%' THEN 'Doha'
    WHEN location ~* '\mkuwait city\M' OR location LIKE '%مدينة الكويت%' THEN 'Kuwait City'
    WHEN location ~* '\mmuscat\M' OR location LIKE '%مسقط%' THEN 'Muscat'
    WHEN location ~* '\mmanama\M' OR location LIKE '%المنامة%' THEN 'Manama'
    WHEN location ~* '\msan francisco\M' THEN 'San Francisco'
    WHEN location ~* '\mnew york\M' THEN 'New York'
    WHEN location ~* '\mseattle\M' THEN 'Seattle'
    WHEN location ~* '\maustin\M' THEN 'Austin'
    WHEN location ~* '\mboston\M' THEN 'Boston'
    WHEN location ~* '\mchicago\M' THEN 'Chicago'
    WHEN location ~* '\mlos angeles\M' THEN 'Los Angeles'
    WHEN location ~* '\mlondon\M' THEN 'London'
    WHEN location ~* '\mdublin\M' THEN 'Dublin'
    WHEN location ~* '\mberlin\M' THEN 'Berlin'
    WHEN location ~* '\mparis\M' THEN 'Paris'
    WHEN location ~* '\mamsterdam\M' THEN 'Amsterdam'
    WHEN location ~* '\m(bengaluru|bangalore)\M' THEN 'Bengaluru'
    WHEN location ~* '\msingapore\M' THEN 'Singapore'
    WHEN location ~* '\mtokyo\M' THEN 'Tokyo'
    WHEN location ~* '\mtoronto\M' THEN 'Toronto'
    WHEN location ~* '\msydney\M' THEN 'Sydney'
    ELSE NULL END) STORED;
ALTER TABLE hireloom.jobs ADD COLUMN IF NOT EXISTS derived_subcategory TEXT
  GENERATED ALWAYS AS (CASE
    WHEN title ~* '\m(frontend|front-end|front end|react|vue|angular|ui engineer)\M' THEN 'Frontend'
    WHEN title ~* '\m(backend|back-end|back end|api|node|django|laravel|rails)\M' THEN 'Backend'
    WHEN title ~* '\m(fullstack|full-stack|full stack)\M' THEN 'Full-stack'
    WHEN title ~* '\m(mobile|ios|android|flutter|react native)\M' THEN 'Mobile'
    WHEN title ~* '\m(devops|sre|platform engineer|infrastructure|cloud|kubernetes)\M' THEN 'DevOps / Cloud'
    WHEN title ~* '\m(data|machine learning|ml engineer|ai engineer|analytics|scientist)\M' THEN 'Data / AI'
    WHEN title ~* '\m(qa|quality|test engineer|sdet)\M' THEN 'QA / Testing'
    WHEN title ~* '\m(security|cyber|infosec)\M' THEN 'Security'
    WHEN title ~* '\m(designer|design|ux|ui/ux|product design)\M' THEN 'Design / UX'
    WHEN title ~* '\m(product manager|product owner|program manager|project manager)\M' THEN 'Product / Project'
    WHEN title ~* '\m(marketing|growth|seo|content|brand|social media)\M' THEN 'Marketing'
    WHEN title ~* '\m(sales|account executive|account manager|business development)\M' THEN 'Sales'
    WHEN title ~* '\m(support|customer success|customer service|help desk)\M' THEN 'Support / Success'
    WHEN title ~* '\m(recruit|talent|human resources|people operations|\mhr\M)\M' THEN 'HR / Recruiting'
    WHEN title ~* '\m(finance|accountant|accounting|payroll|treasury)\M' THEN 'Finance'
    WHEN title ~* '\m(operations|supply|logistics|procurement)\M' THEN 'Operations'
    WHEN title ~* '\m(engineer|developer|software|programmer)\M' THEN 'Engineering (other)'
    ELSE 'Other' END) STORED;
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_status_country
  ON hireloom.jobs (status, derived_country);
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_status_city
  ON hireloom.jobs (status, derived_city);
CREATE INDEX IF NOT EXISTS idx_hireloom_jobs_status_subcategory
  ON hireloom.jobs (status, derived_subcategory);
