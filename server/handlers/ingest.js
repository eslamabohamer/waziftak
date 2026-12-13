// POST /api/ingest — authenticated job aggregation intake.
//
// The external aggregator (aggregator/run.mjs, e.g. hourly on InstaBox)
// sends one complete batch per public source:
//   { source: 'remoteok', complete: true, jobs: [normalizedJob, ...] }
//
// Auth: Authorization: Bearer <INGEST_TOKEN> (env). Constant-time compare.
// If INGEST_TOKEN is unset the endpoint refuses safely with 503 — it never
// accepts unauthenticated writes. External jobs are upserted by
// (source, external_id); jobs missing from a complete batch are marked
// 'expired' (never deleted, so saved jobs / application history survive).
import crypto from 'node:crypto';
import { body, cleanSkills, ensureDb, handle, hashPassword, newId, query, send, slugify } from './_lib.js';

export const INGEST_SOURCES = [
  'remoteok', 'remotive', 'arbeitnow', 'jobicy', 'himalayas',
  'weworkremotely', 'jobspresso', 'workingnomads', 'cryptojobslist',
  'mostaql', 'khamsat', 'globaljobs', 'hackernews',
  'greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'browser',
  'telegram', 'facebook',
];
// Browser-bot sites ingest as their own source: browser-<siteId>.
export function isIngestSource(source) {
  return INGEST_SOURCES.includes(source) || /^browser-[a-z0-9][a-z0-9-]{1,40}$/.test(source || '');
}

/** Whitelist-sanitize the aggregator's per-source health snapshot. */
export function sanitizeSourceHealth(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const str = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : null);
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  const breaker = raw.breaker && typeof raw.breaker === 'object' ? {
    state: ['closed', 'open'].includes(raw.breaker.state) ? raw.breaker.state : 'closed',
    failures: num(raw.breaker.failures),
    retryAt: num(raw.breaker.retryAt),
    cooldownMs: num(raw.breaker.cooldownMs),
  } : null;
  const health = {
    status: str(raw.status, 40),
    consecutiveFailures: num(raw.consecutiveFailures),
    lastSuccessAt: str(raw.lastSuccessAt, 40),
    lastFailureAt: str(raw.lastFailureAt, 40),
    lastAttemptAt: str(raw.lastAttemptAt, 40),
    lastJobCount: num(raw.lastJobCount),
    lastDurationMs: num(raw.lastDurationMs),
    lastError: str(raw.lastError, 300),
    lastMode: str(raw.lastMode, 40),
    breaker,
  };
  return JSON.stringify(health).length <= 4000 ? health : null;
}
const TYPES = ['Full-time', 'Part-time', 'Contract', 'Internship'];
const MAX_BATCH = 500;
const AGGREGATOR_USER_ID = 'u-aggregator';

function tokenOk(req) {
  const expected = process.env.INGEST_TOKEN || '';
  if (!expected) return null; // not configured
  const provided = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

async function ensureAggregatorUser() {
  await query(
    `INSERT INTO hireloom.users (id, name, email, password_hash, role, email_verified_at)
     VALUES ($1, 'Waziftak Aggregator', 'aggregator@hireloom.internal', $2, 'company', now())
     ON CONFLICT (id) DO NOTHING`,
    [AGGREGATOR_USER_ID, hashPassword(crypto.randomUUID())]);
  return AGGREGATOR_USER_ID;
}

function validateExternalJob(j, source) {
  if (!j || typeof j !== 'object') return null;
  const title = String(j.title || '').trim().slice(0, 200);
  const company = String(j.company || '').trim().slice(0, 120);
  const applyUrl = String(j.applyUrl || '').trim().slice(0, 1000);
  const externalId = String(j.externalId || applyUrl).trim().slice(0, 300);
  if (title.length < 4 || !company || !externalId || !/^https:\/\//i.test(applyUrl)) return null;
  let description = String(j.description || '').trim().slice(0, 6000);
  if (description.length < 30) {
    description = `${title} at ${company}. Full details and application on the original listing.`;
  }
  const salary = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  };
  let salaryMin = salary(j.salaryMin);
  let salaryMax = salary(j.salaryMax) ?? salaryMin;
  if (salaryMin && salaryMax && salaryMax < salaryMin) salaryMax = salaryMin;
  // Defense in depth at the API boundary: never store implausible bands
  // from source typos / merged base+OTE ranges (USD/month, max 3x spread).
  if (!salaryMin || !salaryMax || salaryMin < 50 || salaryMax > 60000
      || salaryMax / salaryMin > 3) {
    salaryMin = null; salaryMax = null;
  }
  const publishedAt = j.publishedAt && !Number.isNaN(Date.parse(j.publishedAt))
    ? new Date(j.publishedAt).toISOString() : null;
  return {
    source,
    externalId,
    title,
    company,
    category: (/lawyer|legal|attorney|محامي|استشارة قانونية/i.test(`${j.title || ''} ${j.description || ''}`) ? 'Legal' : String(j.category || 'Other').trim().slice(0, 60) || 'Other'),
    location: String(j.location || 'Remote').trim().slice(0, 120) || 'Remote',
    type: TYPES.includes(j.type) ? j.type : 'Full-time',
    remote: j.remote !== false,
    salaryMin,
    salaryMax,
    skills: cleanSkills(j.skills),
    description,
    applyUrl,
    fingerprint: String(j.fingerprint || '').slice(0, 128) || null,
    qualityScore: Number.isFinite(Number(j.qualityScore))
      ? Math.max(0, Math.min(100, Math.round(Number(j.qualityScore)))) : null,
    country: String(j.country || '').trim().slice(0, 80) || null,
    publishedAt,
  };
}

export default handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const ok = tokenOk(req);
  if (ok === null) {
    return send(res, 503, { error: 'Ingest is not configured (INGEST_TOKEN missing).', code: 'INGEST_NOT_CONFIGURED' });
  }
  if (!ok) return send(res, 401, { error: 'Invalid ingest token.' });

  const b = body(req);
  const source = String(b.source || '').trim().toLowerCase();
  if (!isIngestSource(source)) {
    return send(res, 422, { error: `source must be one of ${INGEST_SOURCES.join(', ')}, or browser-<siteId>` });
  }
  if (!Array.isArray(b.jobs)) return send(res, 422, { error: 'jobs array is required' });
  if (b.jobs.length > MAX_BATCH) {
    return send(res, 422, { error: `batch too large: max ${MAX_BATCH} jobs per request` });
  }
  const jobs = b.jobs.map((j) => validateExternalJob(j, source)).filter(Boolean);
  const seenIds = Array.isArray(b.seenExternalIds)
    ? b.seenExternalIds.map((x) => String(x).slice(0, 300)).filter(Boolean).slice(0, 20000)
    : [];
  // A zero-result "complete" batch is treated as a source/parser outage,
  // never as proof that every listing vanished. This prevents one empty
  // response (seen live for khamsat/mostaql/workable) expiring a source.
  const emptyCompleteGuard = b.complete === true && jobs.length === 0 && seenIds.length === 0;
  const complete = b.complete === true && !emptyCompleteGuard;

  await ensureDb();
  const ownerId = await ensureAggregatorUser();

  let inserted = 0;
  let updated = 0;
  let duplicates = 0;
  const seenExternalIds = jobs.map((j) => j.externalId);

  // Batched writes: a 500-job chunk used to run ~3 sequential queries
  // per job (fingerprint check, company lookup, upsert) and blew the
  // aggregator's 90s timeout once full ATS descriptions landed. Now:
  // one fingerprint query, one company query (+ one bulk insert for
  // new companies), one multi-row upsert.
  const byExternalId = new Map();
  for (const job of jobs) byExternalId.set(job.externalId, job);
  let batch = [...byExternalId.values()];

  const fingerprints = [...new Set(batch.map((j) => j.fingerprint).filter(Boolean))];
  if (fingerprints.length) {
    // Cross-source dedupe: the same role+company already open from a
    // different source is not inserted again (browser bot and APIs
    // overlap by design). If that copy later expires, this source's
    // next run inserts its own copy then.
    const dupe = await query(
      `SELECT DISTINCT fingerprint FROM hireloom.jobs
       WHERE fingerprint = ANY($1::text[]) AND source <> $2 AND status = 'open'`,
      [fingerprints, source]);
    const dupeSet = new Set(dupe.rows.map((r) => r.fingerprint));
    duplicates = batch.filter((j) => j.fingerprint && dupeSet.has(j.fingerprint)).length;
    batch = batch.filter((j) => !(j.fingerprint && dupeSet.has(j.fingerprint)));
  }

  if (batch.length) {
    const names = [...new Map(batch.map((j) => [j.company.toLowerCase(), j.company])).values()];
    const found = await query(
      'SELECT id, lower(name) AS key FROM hireloom.companies WHERE lower(name) = ANY($1::text[])',
      [names.map((n) => n.toLowerCase())]);
    const companyIds = new Map(found.rows.map((r) => [r.key, r.id]));
    const missing = names.filter((n) => !companyIds.has(n.toLowerCase()));
    if (missing.length) {
      const params = [];
      const rowsSql = missing.map((name) => {
        const id = `${slugify(name)}-${newId('c').slice(2, 8)}`;
        companyIds.set(name.toLowerCase(), id);
        params.push(id, name);
        return `($${params.length - 1}, $${params.length}, 'External listing', 'Jobs aggregated from public job boards with attribution; applications happen on the original listing.')`;
      });
      await query(
        `INSERT INTO hireloom.companies (id, name, tagline, about) VALUES ${rowsSql.join(',')}
         ON CONFLICT (id) DO NOTHING`, params);
    }

    const params = [];
    const rowsSql = batch.map((job) => {
      const base = params.length;
      params.push(newId('j'), companyIds.get(job.company.toLowerCase()), ownerId,
        job.title, job.category, job.location, job.type, job.remote,
        job.salaryMin, job.salaryMax, job.skills, job.description,
        source, job.externalId, job.applyUrl, job.fingerprint,
        job.publishedAt, job.qualityScore, job.country);
      const ph = Array.from({ length: 19 }, (_, i) => `$${base + i + 1}`);
      // published_at ($17 of the row) doubles as created_at when present.
      return `(${ph.slice(0, 12).join(',')},'open',false,${ph.slice(12).join(',')},now(),COALESCE($${base + 17}::timestamptz, now()))`;
    });
    const r = await query(
      `INSERT INTO hireloom.jobs (id, company_id, owner_id, title, category, location, type,
         remote, salary_min, salary_max, skills, description, status, featured,
         source, external_id, apply_url, fingerprint, published_at, quality_score, country, last_seen_at, created_at)
       VALUES ${rowsSql.join(',')}
       ON CONFLICT (source, external_id) WHERE external_id IS NOT NULL
       DO UPDATE SET company_id=EXCLUDED.company_id, title=EXCLUDED.title,
         category=EXCLUDED.category, location=EXCLUDED.location, type=EXCLUDED.type,
         remote=EXCLUDED.remote, salary_min=EXCLUDED.salary_min, salary_max=EXCLUDED.salary_max,
         skills=EXCLUDED.skills, description=EXCLUDED.description,
         status='open', apply_url=EXCLUDED.apply_url, fingerprint=EXCLUDED.fingerprint,
         quality_score=EXCLUDED.quality_score, country=EXCLUDED.country,
         published_at=COALESCE(EXCLUDED.published_at, hireloom.jobs.published_at),
         last_seen_at=now(), updated_at=now()
       RETURNING (xmax = 0) AS inserted`, params);
    inserted = r.rows.filter((row) => row.inserted).length;
    updated = r.rows.length - inserted;
  }

  let expired = 0;
  if (complete) {
    // Jobs from this source that vanished from the feed expire; rows are
    // kept so saved jobs and application history never break. Chunked
    // batches pass the full seenExternalIds set on the final chunk.
    const seen = seenIds.length ? seenIds : seenExternalIds;
    const r = await query(
      `UPDATE hireloom.jobs SET status='expired', updated_at=now()
       WHERE source=$1 AND status='open' AND NOT (external_id = ANY($2::text[]))
       RETURNING id`,
      [source, seen]);
    expired = r.rows.length;
  }

  const sourceHealth = sanitizeSourceHealth(b.sourceHealth);
  await query(
    `INSERT INTO hireloom.ingest_runs (id, source, received, inserted, updated, expired, complete, health)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
    [newId('ing'), source, jobs.length, inserted, updated, expired, complete,
      sourceHealth ? JSON.stringify(sourceHealth) : null]);

  return send(res, 200, {
    ok: true, source, received: jobs.length, rejected: b.jobs.length - jobs.length,
    inserted, updated, expired, duplicates, complete,
    ...(emptyCompleteGuard ? { emptyCompleteGuard: true } : {}),
    healthStored: Boolean(sourceHealth),
  });
});
