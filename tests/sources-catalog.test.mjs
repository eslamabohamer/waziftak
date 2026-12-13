// Compliance-catalog + Arabic freelance source tests (2026-12-13 batch):
// the 19 user-requested sites are either enabled through a lawful public
// channel (Mostaql RSS, Khamsat public requests list, plus the already-live
// We Work Remotely / Himalayas / RemoteOK) or catalogued disabled with a
// documented robots/terms reason. Catalog entries must never be fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRegistry, validateRegistry } from '../aggregator/registry.mjs';
import { parseGlobalJobsTitle, parseHnHiringComment, parseKhamsatRequests, SOURCES } from '../aggregator/sources.mjs';

test('registry validates clean with catalog entries', async () => {
  const registry = await loadRegistry();
  assert.deepEqual(validateRegistry(registry), []);
});

test('user-requested sites: lawful ones enabled, banned ones catalogued disabled', async () => {
  const registry = await loadRegistry();
  const byId = new Map(registry.sources.map((s) => [s.id, s]));
  for (const id of ['weworkremotely', 'himalayas', 'remoteok', 'mostaql', 'khamsat', 'globaljobs']) {
    assert.equal(byId.get(id)?.enabled, true, `${id} should be enabled`);
    assert.equal(typeof SOURCES[id], 'function', `${id} needs a fetcher`);
  }
  for (const id of ['linkedin', 'wuzzuf', 'forasna', 'bayt', 'egypt-gov-jobs',
    'egypt-manpower', 'upwork', 'fiverr', 'flexjobs', 'indeed',
    'naukrigulf', 'gulftalent', 'tanqeeb', 'ureed']) {
    const entry = byId.get(id);
    assert.ok(entry, `${id} must be in the registry`);
    assert.equal(entry.kind, 'catalog', `${id} must stay catalogued`);
    assert.equal(entry.enabled, false, `${id} must stay disabled`);
    assert.ok(entry.reason?.length > 40, `${id} needs a documented reason`);
    assert.equal(SOURCES[id], undefined, `${id} must have no fetcher`);
  }
});

test('khamsat parser extracts unique request id + title pairs', () => {
  const html = `
    <a href="/community/requests/802260-%D8%AA%D8%B5%D9%85%D9%8A%D9%85">تصميم متجر إلكتروني</a>
    <a href="/community/requests/802260-x#replies">تصميم متجر إلكتروني</a>
    <a href="/community/requests/802097-y">تصميم لوحات</a>
    <a href="/community/requests">كل الطلبات</a>
    <a href="/search?q=x">بحث</a>`;
  assert.deepEqual(parseKhamsatRequests(html), [
    { id: '802260', title: 'تصميم متجر إلكتروني' },
    { id: '802097', title: 'تصميم لوحات' },
  ]);
});

test('150-site list is fully catalogued or already covered', async () => {
  const { readFile } = await import('node:fs/promises');
  const urls = (await readFile(new URL('../aggregator/user-source-list-150.txt', import.meta.url), 'utf8'))
    .split('\n').map((l) => l.trim()).filter(Boolean);
  assert.equal(urls.length, 150);
  const registry = await loadRegistry();
  const catalogUrls = new Set(registry.sources.filter((s) => s.kind === 'catalog').map((s) => s.url));
  const coveredHosts = ['weworkremotely.com', 'remoteok.com', 'remotive.com', 'workingnomads.com',
    'himalayas.app', 'jobspresso.co', 'arbeitnow.com', 'nodesk.co', 'indeed.', 'linkedin.com',
    'flexjobs.com', 'upwork.com', 'fiverr.com', 'globaljobs.org'];
  const catalogIds = new Set(registry.sources.filter((s) => s.kind === 'catalog').map((s) => s.id));
  for (const url of urls) {
    // Regional duplicates (simplyhired.ca vs .com) share one catalog entry.
    const host = new URL(url).hostname.replace(/^www\./, '');
    const base = host.split('.')[0];
    assert.ok(catalogUrls.has(url) || catalogIds.has(base)
      || coveredHosts.some((h) => url.includes(h)),
      `${url} must be catalogued or already covered`);
  }
});

test('globaljobs title parser splits role and location', () => {
  assert.deepEqual(parseGlobalJobsTitle('Director of Operations job in Santiago, Chile'),
    { title: 'Director of Operations', location: 'Santiago, Chile' });
  assert.deepEqual(parseGlobalJobsTitle('Programme Officer'),
    { title: 'Programme Officer', location: 'Global' });
});

test('hackernews Who-is-hiring parser extracts company/role/remote, rejects chatter', () => {
  const job = parseHnHiringComment({
    id: 12345,
    created_at: '2026-12-01T17:00:00Z',
    text: 'Acme Inc | Senior React Engineer | REMOTE (worldwide) | $150k-$190k<p>We build widgets. Apply: jobs@acme.example</p>',
  });
  assert.equal(job.company, 'Acme Inc');
  assert.equal(job.title, 'Senior React Engineer');
  assert.equal(job.remote, true);
  assert.equal(job.source, 'hackernews');
  assert.equal(job.applyUrl, 'https://news.ycombinator.com/item?id=12345');
  assert.ok(job.salaryMin > 0 && job.salaryMax >= job.salaryMin);
  const onsite = parseHnHiringComment({
    id: 12346, created_at: '2026-12-01T17:00:00Z',
    text: 'Shepherd (Series B) | ONSITE | San Francisco, CA | Backend Engineer<p>Insurance AI.</p>',
  });
  assert.equal(onsite.company, 'Shepherd (Series B)');
  assert.equal(onsite.title, 'Backend Engineer');
  assert.equal(onsite.remote, false);
  assert.equal(parseHnHiringComment({ id: 1, text: 'Great thread, thanks!' }), null);
  assert.equal(parseHnHiringComment({ id: 2, text: '' }), null);
  assert.equal(typeof SOURCES.hackernews, 'function');
});
