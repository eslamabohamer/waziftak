// Browser-bot primary layer: extraction fixtures, robots, retry/backoff,
// last-good cache, health + circuit breaker, rotation, daemon adaptive
// scheduling, source discovery, aggregator intelligence, and ingest of
// browser-<site> sources with health snapshots (PGlite).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import {
  robotsAllows, robotsCrawlDelay, checkRobotsDetailed,
  extractJobsFromHtml, runBrowserSites, siteSourceId,
} from '../aggregator/browser-bot.mjs';
import {
  assertUsableBody, backoffDelay, withRetry, rotateSites, saveSiteCache, loadSiteCache,
  loadHealth, recordSiteResult, breakerAllows, breakerOnFailure, breakerOnSuccess,
} from '../aggregator/resilience.mjs';
import {
  extractSkills, detectLanguage, detectCountry, detectLevel,
  parseSalaryDetailed, isSpamJob, qualityScore, fingerprint, finalizeJob,
} from '../aggregator/normalize.mjs';
import { adaptiveIntervalMinutes, dueEntries } from '../aggregator/daemon.mjs';
import { discoverCandidates } from '../aggregator/discover.mjs';
import { loadRegistry, validateRegistry } from '../aggregator/registry.mjs';
import { __setDbForTests, ensureDb, query } from '../server/handlers/_lib.js';
import ingestHandler, { isIngestSource, sanitizeSourceHealth } from '../server/handlers/ingest.js';
import healthHandler from '../server/handlers/health.js';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'hireloom-bot-'));
const noSleep = async () => {};

const SITE = {
  id: 'fixture', name: 'Fixture Board', enabled: true,
  url: 'https://fixture.example/jobs/', maxPages: 1, delayMs: 1000,
  selectors: {
    item: 'li.job-card', title: 'h3 a', company: '.company',
    location: '.loc', salary: '.pay', date: 'time@datetime', link: 'h3 a',
  },
};
const PAGE = `<ul>
  <li class="job-card"><h3><a href=/jobs/1/>Senior React Engineer</a></h3>
    <span class="company">Acme</span><span class="loc">Cairo, Egypt</span>
    <span class="pay">$120k - $150k</span><time datetime="2026-12-12">Dec 12</time></li>
  <li class="job-card"><h3><a href="/jobs/2/">Backend Developer</a></h3>
    <span class="company">Globex</span><span class="loc">Remote</span></li>
</ul>`;

test('extraction: descendant selectors, unquoted href, salary/date, per-site source', () => {
  const jobs = extractJobsFromHtml(PAGE, SITE);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].source, 'browser-fixture');
  assert.equal(siteSourceId(SITE), 'browser-fixture');
  assert.equal(jobs[0].title, 'Senior React Engineer');
  assert.equal(jobs[0].company, 'Acme');
  assert.equal(jobs[0].applyUrl, 'https://fixture.example/jobs/1/');
  assert.equal(jobs[0].salaryMin, 10000);
  assert.equal(jobs[0].country, 'Egypt');
  assert.equal(jobs[0].level, 'senior');
  assert.ok(jobs[0].skills.includes('React'));
  assert.equal(jobs[0].publishedAt, '2026-12-12T00:00:00.000Z');
});

test('extraction: company-meta separator and at-company text parsing', () => {
  const meta = extractJobsFromHtml(
    `<article class="group"><h2>Elixir Dev</h2><h3>INSART - Lisbon, Portugal</h3><a href="/offers/1">x</a></article>`,
    { id: 'elixirjobs', name: 'Elixir Jobs', url: 'https://elixirjobs.net/', companyMetaSeparator: ' - ', remoteDefault: false,
      selectors: { item: 'article.group', title: 'h2', company: 'h3', link: 'a' } });
  assert.equal(meta[0].company, 'INSART');
  assert.equal(meta[0].location, 'Lisbon, Portugal');

  const crawl = extractJobsFromHtml(
    `<div class="jp-crawl-jobs"><ul><li><a href="https://jobspresso.co/job/x/">Team Lead</a> at Chaos (Europe) <time datetime="2026-12-13">Dec 13, 2026</time></li></ul></div>`,
    { id: 'jobspresso', name: 'Jobspresso', url: 'https://jobspresso.co/remote-work/', parseAtCompanyFromText: true, companyFallback: false,
      selectors: { item: '.jp-crawl-jobs li', title: 'a', date: 'time@datetime', link: 'a' } });
  assert.equal(crawl[0].company, 'Chaos');
  assert.equal(crawl[0].location, 'Europe');
});

test('robots: query disallow, crawl-delay, 5xx means do-not-crawl', async () => {
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*?', '/remote-work/'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*?', '/remote-work/?page=2'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /jobs/', '/jobs/1'), false);
  assert.equal(robotsCrawlDelay('User-agent: *\nCrawl-delay: 30\nDisallow: /x'), 30);
  const five = await checkRobotsDetailed('https://x.example/jobs', async () => ({ ok: false, status: 503, text: async () => '' }));
  assert.equal(five.allowed, false);
  const missing = await checkRobotsDetailed('https://x.example/jobs', async () => ({ ok: false, status: 404, text: async () => '' }));
  assert.equal(missing.allowed, true);
});

test('retry: exponential backoff + jitter, Retry-After, non-retryable stops', async () => {
  assert.equal(backoffDelay(0, { baseMs: 1000, jitterMs: 0 }), 1000);
  assert.equal(backoffDelay(2, { baseMs: 1000, jitterMs: 0 }), 4000);
  const delays = [];
  let calls = 0;
  const out = await withRetry(async () => {
    calls += 1;
    if (calls < 3) throw new Error('flaky');
    return 'ok';
  }, { retries: 3, baseMs: 100, jitterMs: 0, sleepImpl: async (ms) => delays.push(ms) });
  assert.equal(out, 'ok');
  assert.deepEqual(delays, [100, 200]);

  let blocked = 0;
  await assert.rejects(withRetry(async () => {
    blocked += 1;
    const e = new Error('captcha'); e.nonRetryable = true; throw e;
  }, { retries: 5, sleepImpl: noSleep }), /captcha/);
  assert.equal(blocked, 1);
});

test('cache: last-good snapshot honoured until max age', () => {
  const dir = tmp();
  const jobs = [{ title: 'Cached Job', externalId: '1' }];
  saveSiteCache(dir, 'fixture', jobs, { now: 1000 });
  assert.equal(loadSiteCache(dir, 'fixture', { now: 2000, maxAgeMs: 5000 }).jobs.length, 1);
  assert.equal(loadSiteCache(dir, 'fixture', { now: 100000, maxAgeMs: 5000 }), null);
  assert.equal(loadSiteCache(dir, 'missing', { now: 2000 }), null);
});

test('health + breaker: alert threshold, open/half-open/close, cooldown doubling', () => {
  const health = { version: 1, rotationOffset: 0, sites: {}, alerts: [] };
  for (let i = 0; i < 3; i += 1) {
    recordSiteResult(health, 'fixture', { ok: false, error: 'boom', jobs: 0 }, { now: 1000 + i });
  }
  assert.equal(health.sites.fixture.status, 'alert');
  assert.equal(health.alerts.length, 1);

  let breaker = breakerOnFailure(null, { now: 0, threshold: 1, cooldownMs: 1000 });
  assert.equal(breaker.state, 'open');
  assert.equal(breakerAllows(breaker, { now: 500 }).allowed, false);
  assert.equal(breakerAllows(breaker, { now: 1500 }).halfOpen, true);
  breaker = breakerOnFailure(breaker, { now: 1500, threshold: 1, cooldownMs: 1000 });
  assert.equal(breaker.cooldownMs, 2000); // doubled after failed probe
  assert.equal(breakerOnSuccess().state, 'closed');
  assert.deepEqual(rotateSites([1, 2, 3], 1), [2, 3, 1]);
});

function fakeFetch({ robots = 'User-agent: *\nAllow: /', page = PAGE, pageStatus = 200 } = {}) {
  return async (url) => {
    if (String(url).endsWith('/robots.txt')) {
      return { ok: true, status: 200, url, text: async () => robots, headers: { get: () => null } };
    }
    return {
      ok: pageStatus < 400, status: pageStatus, url,
      text: async () => page, headers: { get: () => null },
    };
  };
}
const ENTRY = { id: 'browser', kind: 'browser', sites: [SITE], cacheMaxAgeHours: 72, alertAfterFailures: 3 };

test('bot run: success caches + health ok; failure serves cache complete=false', async () => {
  const dir = tmp();
  const healthPath = path.join(dir, 'health.json');
  const cacheDir = path.join(dir, 'cache');
  const ok = await runBrowserSites(ENTRY, {
    mode: 'http', fetchImpl: fakeFetch(), sleepImpl: noSleep, log: () => {},
    cacheDir, healthPath,
  });
  assert.equal(ok.complete, true);
  assert.equal(ok.siteResults[0].source, 'browser-fixture');
  assert.equal(ok.siteResults[0].jobs.length, 2);
  assert.equal(loadHealth(healthPath).sites.fixture.status, 'ok');
  assert.ok(existsSync(path.join(cacheDir, 'browser-fixture.json')));

  const down = await runBrowserSites(ENTRY, {
    mode: 'http', fetchImpl: fakeFetch({ pageStatus: 500 }), sleepImpl: noSleep, log: () => {},
    cacheDir, healthPath,
  });
  assert.equal(down.complete, false); // cached batch never expires jobs
  assert.equal(down.siteResults[0].jobs.length, 2);
  assert.equal(down.siteResults[0].stats.fromCache, true);
  const health = loadHealth(healthPath);
  assert.equal(health.sites.fixture.status, 'degraded-cache');
  assert.equal(health.sites.fixture.consecutiveFailures, 1);
  assert.ok(health.sites.fixture.cache.usedAt);
});

test('bot run: robots disallow is non-retryable and never fetches the page', async () => {
  const dir = tmp();
  let pageFetches = 0;
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/robots.txt')) {
      return { ok: true, status: 200, url, text: async () => 'User-agent: *\nDisallow: /jobs/', headers: { get: () => null } };
    }
    pageFetches += 1;
    return { ok: true, status: 200, url, text: async () => PAGE, headers: { get: () => null } };
  };
  const r = await runBrowserSites(ENTRY, {
    mode: 'http', fetchImpl, sleepImpl: noSleep, log: () => {},
    cacheDir: path.join(dir, 'cache'), healthPath: path.join(dir, 'health.json'),
  });
  assert.equal(pageFetches, 0);
  assert.equal(r.siteResults[0].complete, false);
  assert.match(r.siteResults[0].stats.error, /robots/);
});

test('intelligence: skills, language, country, salary currency, spam, quality', () => {
  assert.ok(extractSkills('React and TypeScript with Node.js').includes('TypeScript'));
  assert.equal(detectLanguage('وظيفة مهندس برمجيات في القاهرة للعمل عن بعد مع فريق كبير'), 'ar');
  assert.equal(detectCountry('Cairo'), 'Egypt');
  assert.equal(detectLevel('Junior Developer'), 'junior');
  const egp = parseSalaryDetailed('30,000 EGP per month');
  assert.equal(egp.currency, 'EGP');
  assert.ok(egp.salaryMin > 500 && egp.salaryMin < 800);
  assert.equal(isSpamJob({ title: 'Easy money', description: 'Guaranteed income, pay upfront fee' }), true);
  assert.equal(finalizeJob({
    source: 'browser-fixture', title: 'Easy money job', company: 'Scam',
    applyUrl: 'https://x.example/1', description: 'Guaranteed income for everyone, send bitcoin fee to apply now please.',
  }), null);
  const good = finalizeJob({
    source: 'browser-fixture', title: 'Senior React Engineer', company: 'Acme',
    applyUrl: 'https://x.example/2', location: 'Cairo, Egypt', salaryText: '$120k',
    description: 'Build React and TypeScript product surfaces with a remote team in Egypt. '.repeat(4),
  });
  assert.ok(qualityScore(good) >= 70);
  // Cross-source fingerprint ignores the carrying source.
  assert.equal(
    fingerprint({ title: 'React Dev', company: 'Acme', source: 'remoteok' }),
    fingerprint({ title: 'React Dev!', company: 'acme', source: 'browser-nodesk' }));
});

test('daemon: adaptive intervals favour Arabic/priority + active sources', () => {
  const telegram = { id: 'telegram', priority: 2, intervalMinutes: 2, channels: [{ username: 'wazayefegypt', name: 'Jobs Egypt' }] };
  assert.equal(adaptiveIntervalMinutes(telegram, null), 2);
  const browser = { id: 'browser', priority: 1, intervalMinutes: 30 };
  const hot = adaptiveIntervalMinutes(browser, { lastIngest: { inserted: 80 } });
  const idle = adaptiveIntervalMinutes(browser, { lastIngest: { inserted: 0 } });
  assert.ok(hot < idle, `${hot} < ${idle}`);
  assert.ok(hot >= 10);
  const registry = { sources: [
    { id: 'browser', kind: 'browser', enabled: true, priority: 1, intervalMinutes: 30 },
    { id: 'remoteok', kind: 'api', enabled: true, priority: 2, intervalMinutes: 60 },
  ] };
  const due = dueEntries(registry, { browser: new Date(0).toISOString(), remoteok: new Date().toISOString() }, { sites: {} });
  assert.deepEqual(due.map((s) => s.id), ['browser']);
});

test('discovery: candidate domains ranked, known/rejected excluded, unverified', () => {
  const jobs = [
    { applyUrl: 'https://newboard.example/jobs/1', company: 'A', source: 'browser-nodesk' },
    { applyUrl: 'https://newboard.example/jobs/2', company: 'B', source: 'telegram' },
    { applyUrl: 'https://www.linkedin.com/jobs/1', company: 'C', source: 'telegram' },
    { applyUrl: 'https://nodesk.co/remote-jobs/x/', company: 'D', source: 'browser-nodesk' },
  ];
  const candidates = discoverCandidates(jobs);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].domain, 'newboard.example');
  assert.equal(candidates[0].status, 'unverified');
});

test('registry: browser primary layer enabled with verified sites only', () => {
  const registry = loadRegistry();
  assert.deepEqual(validateRegistry(registry), []);
  const browser = registry.sources.find((s) => s.id === 'browser');
  assert.equal(browser.enabled, true);
  assert.equal(browser.priority, 1);
  assert.equal(browser.intervalMinutes, 30);
  const enabled = browser.sites.filter((s) => s.enabled).map((s) => s.id);
  assert.deepEqual(enabled.sort(), ['authenticjobs', 'djangojobs', 'elixirjobs', 'jobspresso', 'nodesk', 'pythonjobs', 'vuejobs']);
  for (const site of browser.sites.filter((s) => !s.enabled)) {
    assert.match(site.$comment || '', /DEFERRED/);
  }
});

// ---------- ingest + health endpoint (PGlite) ----------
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
  __setDbForTests(async (text, params = []) => {
    if (!params.length && text.includes(';')) { await db.exec(text); return { rows: [] }; }
    return db.query(text, params);
  });
  await ensureDb();
});

test('ingest: browser-<site> source, health stored, cross-source dupe skipped', async () => {
  process.env.INGEST_TOKEN = 'test-ingest-secret';
  assert.equal(isIngestSource('browser-nodesk'), true);
  assert.equal(isIngestSource('browser-'), false);
  assert.equal(sanitizeSourceHealth('nope'), null);

  const job = finalizeJob({
    source: 'browser-nodesk', externalId: 'https://nodesk.co/remote-jobs/acme-react/',
    title: 'React Engineer', company: 'Acme', location: 'Remote',
    applyUrl: 'https://nodesk.co/remote-jobs/acme-react/',
    description: 'Build React product surfaces with TypeScript in a remote-first team.',
  });
  const health = {
    status: 'ok', consecutiveFailures: 0, lastJobCount: 1, lastMode: 'http',
    lastSuccessAt: new Date().toISOString(), breaker: { state: 'closed', failures: 0 },
    evil: 'dropped',
  };
  let r = await call(ingestHandler, {
    token: 'test-ingest-secret',
    body: { source: 'browser-nodesk', complete: true, jobs: [job], sourceHealth: health },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.inserted, 1);
  assert.equal(r.json.healthStored, true);

  // Same role+company arriving via an API source is a duplicate copy.
  const copy = { ...job, source: 'remoteok', externalId: 'rok-1', applyUrl: 'https://remoteok.com/remote-jobs/1' };
  r = await call(ingestHandler, {
    token: 'test-ingest-secret',
    body: { source: 'remoteok', complete: true, jobs: [copy] },
  });
  assert.equal(r.json.duplicates, 1);
  assert.equal(r.json.inserted, 0);
  const rows = await query(`SELECT source, quality_score FROM hireloom.jobs WHERE fingerprint = $1`, [job.fingerprint]);
  assert.equal(rows.rows.length, 1);
  assert.equal(rows.rows[0].source, 'browser-nodesk');
  assert.ok(rows.rows[0].quality_score > 0);

  // Health endpoint exposes per-source status without secrets.
  const h = await call(healthHandler, { method: 'GET', url: '/api/health' });
  assert.equal(h.status, 200);
  const nodesk = h.json.sources.find((s) => s.source === 'browser-nodesk');
  assert.ok(nodesk);
  assert.equal(nodesk.health.status, 'ok');
  assert.equal(nodesk.alert, false);
  assert.equal(JSON.stringify(h.json).includes('test-ingest-secret'), false);
});

test('empty/202 response body is a loud failure, never zero-job success', () => {
  // khamsat/mostaql answer the InstaBox egress IP with HTTP 202 + 0 bytes;
  // that must fail the source (health + breaker), not parse to 0 jobs.
  for (const [status, body] of [[202, ''], [202, '<html>queued</html>'], [200, ''], [200, '  \n ']]) {
    assert.throws(
      () => assertUsableBody(status, body, 'https://example.com/feed'),
      (err) => err.nonRetryable === true && err.status === status && /empty response body/.test(err.message),
    );
  }
  assert.equal(assertUsableBody(200, '<rss>ok</rss>', 'https://example.com/feed'), '<rss>ok</rss>');
});
