// Aggregator normalization/dedupe unit tests + ingest integration tests
// against a real PostgreSQL engine (PGlite) injected into the API layer.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { dedupeJobs, extractSalaryRange, extractSkills, finalizeJob, normalizeCategory, normalizeType, parseSalaryDetailed, parseSalaryText, sanitizeSalaryBand, stripHtml, toMonthly } from '../aggregator/normalize.mjs';
import { __setDbForTests, ensureDb, query } from '../server/handlers/_lib.js';
import ingestHandler from '../server/handlers/ingest.js';
import jobsHandler from '../server/handlers/jobs.js';

delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;

const rawJob = (over = {}) => ({
  source: 'remoteok',
  externalId: 'ext-1',
  title: 'Senior React Engineer',
  company: 'Acme',
  category: 'Engineering',
  location: 'Remote',
  type: 'Full-time',
  remote: true,
  salaryMin: 60000,
  salaryMax: 90000,
  skills: ['React', 'TypeScript'],
  description: 'Build product surfaces with React and TypeScript in a remote-first team.',
  applyUrl: 'https://example.com/jobs/1',
  publishedAt: '2026-12-12T00:00:00.000Z',
  ...over,
});

test('normalize: html stripped, type/category mapped, annual salary to monthly', () => {
  assert.equal(stripHtml('<p>Hello <b>world</b></p>'), 'Hello world');
  assert.equal(normalizeType('part_time'), 'Part-time');
  assert.equal(normalizeType('freelance'), 'Contract');
  assert.equal(normalizeCategory('', 'Senior UX Designer'), 'Design');
  assert.equal(normalizeCategory('', 'استشارة محامي'), 'Legal');
  assert.equal(normalizeCategory('', 'خدمة عامة'), 'Other');
  assert.equal(toMonthly(120000), 10000);
  assert.equal(toMonthly(5000), 5000);
  assert.deepEqual(parseSalaryText('$60k-$90k'), { salaryMin: 5000, salaryMax: 7500 });
  const job = finalizeJob(rawJob({ description: '<p>Build <b>things</b> with a great remote team today.</p>' }));
  assert.equal(job.salaryMin, 5000);
  assert.equal(job.salaryMax, 7500);
  assert.ok(!job.description.includes('<'));
  assert.ok(job.fingerprint.length === 64);
});

test('normalize: entity-encoded Greenhouse HTML decoded then stripped', () => {
  assert.equal(
    stripHtml('&lt;div class=&quot;x&quot;&gt;&lt;p&gt;Build with React &amp;amp; TypeScript&lt;/p&gt;&lt;/div&gt;'),
    'Build with React & TypeScript');
  assert.equal(stripHtml('caf&#233; &#x2014; remote'), 'café — remote');
  // Double-encoded text stays literal, never becomes markup.
  assert.equal(stripHtml('&amp;lt;b&amp;gt;'), '&lt;b&gt;');
});

test('normalize: stated pay range extracted, market figures ignored', () => {
  assert.deepEqual(extractSalaryRange('Pay range: $150,000 — $200,000 USD'),
    { salaryMin: 12500, salaryMax: 16667 });
  // Multiple location zones widen to the overall band.
  assert.deepEqual(
    extractSalaryRange('Zone 1 $128,000 — $150,000 USD Zone 2 $110,000 — $130,000 USD'),
    { salaryMin: 9167, salaryMax: 12500 });
  assert.deepEqual(extractSalaryRange('$180K - $220K base'), { salaryMin: 15000, salaryMax: 18333 });
  assert.deepEqual(extractSalaryRange('a $124 trillion market, 5-10 years experience'),
    { salaryMin: null, salaryMax: null });
  // finalizeJob: salary + skills come from the full text, past the
  // 6000-char storage cap where ATS postings put the pay range.
  const long = `${'Great team. '.repeat(600)}We use Kubernetes and Terraform daily. `
    + 'The annual base salary range is $120,000 - $160,000.';
  const job = finalizeJob(rawJob({ salaryMin: null, salaryMax: null, skills: [], description: long }));
  assert.equal(job.salaryMin, 10000);
  assert.equal(job.salaryMax, 13333);
  assert.ok(job.skills.includes('Kubernetes') && job.skills.includes('Terraform'));
  assert.ok(job.description.length <= 6000);
  // An explicit feed salary always wins over a stated range.
  const explicit = finalizeJob(rawJob({ description: 'Range $300,000 - $400,000 for this React role.' }));
  assert.equal(explicit.salaryMin, 5000);
});

test('normalize: implausible salary bands are dropped, plausible kept', () => {
  assert.deepEqual(sanitizeSalaryBand(7917, 95833), { salaryMin: null, salaryMax: null });
  assert.deepEqual(sanitizeSalaryBand(10000, 30000), { salaryMin: 10000, salaryMax: 30000 });
  assert.deepEqual(sanitizeSalaryBand(5000, 61000), { salaryMin: null, salaryMax: null });
  // Source typo band is ignored; the real band in the same posting survives.
  assert.deepEqual(
    extractSalaryRange('OTE $95,000 - $1,150,000. Base salary $120,000 - $160,000.'),
    { salaryMin: 10000, salaryMax: 13333 });
  assert.deepEqual(parseSalaryText('$95k-$1,150k'), { salaryMin: null, salaryMax: null });
  assert.equal(parseSalaryDetailed('$95,000-$1,150,000 per year').salaryMin, null);
  const job = finalizeJob(rawJob({ salaryMin: 95000, salaryMax: 1150000 }));
  assert.equal(job.salaryMin, null); assert.equal(job.salaryMax, null);
});

test('normalize: skill extraction precision (generic/ambiguous words)', () => {
  const boiler = 'You will go far here. Our sales and marketing teams rest assured, '
    + 'excel at teamwork, and spark joy in Phoenix.';
  const skills = extractSkills(boiler, 'Software Engineer');
  for (const bad of ['Go', 'Sales', 'Marketing', 'REST', 'Excel', 'Spark', 'Phoenix']) {
    assert.ok(!skills.includes(bad), `${bad} must not match boilerplate`);
  }
  assert.ok(extractSkills('Build Golang microservices with REST APIs', 'Backend Engineer')
    .includes('Go'));
  assert.ok(extractSkills('Build Golang microservices with REST APIs', 'Backend Engineer')
    .includes('REST'));
  assert.ok(!extractSkills('', 'Go To Market Manager').includes('Go'));
  // Generic business skills count from the title, where they are the role.
  assert.ok(extractSkills(boiler, 'Sales Manager').includes('Sales'));
  assert.ok(extractSkills('React and TypeScript with Node.js').includes('TypeScript'));
});

test('normalize: unusable rows rejected, short descriptions backfilled', () => {
  assert.equal(finalizeJob(rawJob({ title: 'x' })), null);
  assert.equal(finalizeJob(rawJob({ company: '' })), null);
  assert.equal(finalizeJob(rawJob({ applyUrl: 'http://insecure.example/j' })), null);
  const job = finalizeJob(rawJob({ description: 'short' }));
  assert.ok(job.description.length >= 30);
});

test('dedupe: fingerprint and cross-source title+company duplicates removed', () => {
  const a = finalizeJob(rawJob());
  const same = finalizeJob(rawJob());
  const otherSource = finalizeJob(rawJob({ source: 'remotive', externalId: 'r-9', applyUrl: 'https://example.com/other' }));
  const different = finalizeJob(rawJob({ externalId: 'ext-2', title: 'Backend Engineer', applyUrl: 'https://example.com/jobs/2' }));
  const out = dedupeJobs([a, same, otherSource, different, null]);
  assert.equal(out.length, 2);
  assert.equal(out[0].externalId, 'ext-1');
});

// ---------- ingest integration ----------
function call(handler, { method = 'POST', url = '/api/ingest', body, token } = {}) {
  return new Promise((resolve) => {
    const req = { method, url, body, headers: token ? { authorization: `Bearer ${token}` } : {} };
    const res = {
      statusCode: 200, headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      end(payload) { resolve({ status: this.statusCode, json: JSON.parse(payload) }); },
    };
    handler(req, res);
  });
}

before(async () => {
  const db = new PGlite();
  const injected = async (text, params = []) => {
    if (!params.length && text.includes(';')) { await db.exec(text); return { rows: [] }; }
    return db.query(text, params);
  };
  __setDbForTests(injected);
  await ensureDb();
});

test('ingest: refuses safely when INGEST_TOKEN is not configured', async () => {
  delete process.env.INGEST_TOKEN;
  const r = await call(ingestHandler, { token: 'anything', body: { source: 'remoteok', jobs: [] } });
  assert.equal(r.status, 503);
  assert.equal(r.json.code, 'INGEST_NOT_CONFIGURED');
});

test('ingest: wrong token 401, unknown source 422', async () => {
  process.env.INGEST_TOKEN = 'test-ingest-secret';
  assert.equal((await call(ingestHandler, { token: 'wrong', body: { source: 'remoteok', jobs: [] } })).status, 401);
  assert.equal((await call(ingestHandler, { body: { source: 'remoteok', jobs: [] } })).status, 401);
  assert.equal((await call(ingestHandler, { token: 'test-ingest-secret', body: { source: 'linkedin', jobs: [] } })).status, 422);
});

test('ingest: insert, update without duplicates, expire vanished, keep history', async () => {
  const token = 'test-ingest-secret';
  const batch = [finalizeJob(rawJob()), finalizeJob(rawJob({
    externalId: 'ext-2', title: 'Backend Engineer', applyUrl: 'https://example.com/jobs/2',
  }))];
  let r = await call(ingestHandler, { token, body: { source: 'remoteok', complete: true, jobs: batch } });
  assert.equal(r.status, 200);
  assert.equal(r.json.inserted, 2);
  assert.equal(r.json.expired, 0);

  // Same batch again with a changed title: updates in place, no duplicates.
  const changed = [{ ...batch[0], title: 'Staff React Engineer' }, batch[1]];
  r = await call(ingestHandler, { token, body: { source: 'remoteok', complete: true, jobs: changed } });
  assert.equal(r.json.inserted, 0);
  assert.equal(r.json.updated, 2);
  let rows = await query(`SELECT title, status, source, apply_url FROM hireloom.jobs WHERE source='remoteok' ORDER BY external_id`);
  assert.equal(rows.rows.length, 2);
  assert.equal(rows.rows[0].title, 'Staff React Engineer');
  assert.equal(rows.rows[0].apply_url, 'https://example.com/jobs/1');

  // Save one external job, then it vanishes from the feed: expired, not deleted.
  const jobId = (await query(`SELECT id FROM hireloom.jobs WHERE source='remoteok' AND external_id='ext-2'`)).rows[0].id;
  await query(`INSERT INTO hireloom.saved_jobs (user_id, job_id) VALUES ('u-seeker', $1) ON CONFLICT DO NOTHING`, [jobId]);
  r = await call(ingestHandler, { token, body: { source: 'remoteok', complete: true, jobs: [changed[0]] } });
  assert.equal(r.json.expired, 1);
  rows = await query(`SELECT status FROM hireloom.jobs WHERE id=$1`, [jobId]);
  assert.equal(rows.rows[0].status, 'expired');
  const saved = await query(`SELECT COUNT(*) AS n FROM hireloom.saved_jobs WHERE job_id=$1`, [jobId]);
  assert.equal(Number(saved.rows[0].n), 1);

  // Partial batch must not expire anything.
  r = await call(ingestHandler, { token, body: { source: 'remoteok', complete: false, jobs: [] } });
  assert.equal(r.json.expired, 0);

  // Zero-result "complete" batch = outage signal: existing open jobs survive.
  r = await call(ingestHandler, { token, body: { source: 'remoteok', complete: true, jobs: [] } });
  assert.equal(r.json.expired, 0);
  assert.equal(r.json.complete, false);
  assert.equal(r.json.emptyCompleteGuard, true);
  rows = await query(`SELECT status FROM hireloom.jobs WHERE source='remoteok' AND external_id='ext-1'`);
  assert.equal(rows.rows[0].status, 'open');

  // Public board shows the external job with source + apply URL, hides expired.
  const board = await call(jobsHandler, { method: 'GET', url: '/api/jobs?q=Staff%20React' });
  const ext = board.json.jobs.find((j) => j.externalId === 'ext-1');
  assert.ok(ext);
  assert.equal(ext.source, 'remoteok');
  assert.equal(ext.isExternal, true);
  assert.equal(ext.applyUrl, 'https://example.com/jobs/1');
  const gone = await call(jobsHandler, { method: 'GET', url: '/api/jobs?q=Backend%20Engineer' });
  assert.ok(!gone.json.jobs.some((j) => j.externalId === 'ext-2'));

  const runs = await query(`SELECT COUNT(*) AS n FROM hireloom.ingest_runs WHERE source='remoteok'`);
  assert.ok(Number(runs.rows[0].n) >= 4);
});
