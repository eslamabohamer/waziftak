// Hireloom API core: PostgreSQL data layer (schema `hireloom`), scrypt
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
-- Bumped on password reset so every previously issued JWT stops working.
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
  for (const u of STARTER_ACCOUNTS) await insertUser(u, hashPassword(u.password));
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

/** Create schema + seed starter content once (idempotent, race-safe). */
export function ensureDb() {
  if (!readyPromise) {
    readyPromise = (async () => {
      if (injected) {
        await injected(DDL);
        await seed(injected);
        await seedExtras(injected);
        await migrateAuthEmail(injected);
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
 * JWT's token_version must match the row, so a password reset (which bumps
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
export const mapJob = (r) => ({
  id: r.id, title: r.title, company: r.company_name, companyId: r.company_id,
  category: r.category, location: r.location, type: r.type, remote: r.remote,
  salaryMin: r.salary_min, salaryMax: r.salary_max, skills: r.skills || [],
  description: r.description, status: r.status, featured: r.featured,
  ownerId: r.owner_id, ownerEmail: r.owner_email,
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
