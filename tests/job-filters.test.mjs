// Faceted GET /api/jobs filters against real PostgreSQL (PGlite): source,
// company, location text, inferred workMode/level/language, skills,
// salary range, postedWithin, multi-word q, sort (incl. match), facets
// with own-dimension exclusion, and pagination. Seed board (12 open) plus
// three inserted rows: an external remote Lead role, an Arabic onsite
// listing with no salary, and an external junior part-time role.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { __setDbForTests, ensureDb, query } from '../server/handlers/_lib.js';
import jobsHandler from '../server/handlers/jobs.js';
import companiesHandler from '../server/handlers/companies.js';
import { loginHandler } from '../server/handlers/_auth-handlers.js';

process.env.SEED_ADMIN_PASSWORD = 'TestAdmin!123';
process.env.SEED_COMPANY_PASSWORD = 'TestCompany!123';
process.env.SEED_SEEKER_PASSWORD = 'TestSeeker!123';
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;

function call(handler, { method = 'GET', url = '/', body, token } = {}) {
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
const get = (qs, token) => call(jobsHandler, { url: `/api/jobs?${qs}`, token });
const ids = (r) => r.json.jobs.map((j) => j.id);

before(async () => {
  const db = new PGlite();
  __setDbForTests(async (text, params = []) => {
    if (!params.length && text.includes(';')) { await db.exec(text); return { rows: [] }; }
    return db.query(text, params);
  });
  await ensureDb();
  const insert = (row) => query(
    `INSERT INTO hireloom.jobs (id, company_id, owner_id, title, category, location, type,
       remote, salary_min, salary_max, skills, description, status, source, external_id,
       published_at, created_at)
     VALUES ($1,'northwind','u-company',$2,$3,$4,$5,$6,$7,$8,$9,$10,'open',$11,$12,
       now() - ($13 || ' days')::interval, now() - ($13 || ' days')::interval)`, row);
  await insert(['x1', 'Lead Platform Engineer', 'Engineering', 'Remote - Europe', 'Full-time',
    true, 8000, 10000, ['Go', 'Kubernetes'],
    'Own our Kubernetes platform across regions: reliability, cost and developer experience for every product team.',
    'remoteok', 'ext-1', '0']);
  await insert(['x2', 'مهندس برمجيات', 'Engineering', 'القاهرة، مصر', 'Full-time',
    false, null, null, ['Python'],
    'نبحث عن مهندس برمجيات للانضمام إلى فريقنا في القاهرة للعمل على منصات تعليمية تخدم آلاف الطلاب في المنطقة العربية.',
    'remotive', 'ext-2', '20']);
  await insert(['x3', 'Junior QA Engineer', 'Engineering', 'Berlin, Germany', 'Part-time',
    false, 1000, 1500, ['Python', 'SQL'],
    'Test our billing flows end to end, automate regression suites and pair with engineers on release quality.',
    'remoteok', 'ext-3', '3']);
});

test('facets: all dimensions with counts summing to the open total', async () => {
  const r = await get('status=open&limit=5');
  assert.equal(r.status, 200);
  assert.equal(r.json.total, 15); // 12 seeded open + 3 inserted
  assert.equal(r.json.count, 5);
  const f = r.json.facets;
  for (const key of ['sources', 'categories', 'types', 'workModes', 'levels', 'languages',
    'companies', 'locations', 'skills', 'postedWithin', 'currencies']) {
    assert.ok(Array.isArray(f[key]) && f[key].length, `facets.${key}`);
    assert.ok(f[key].every((x) => typeof x.value === 'string' && x.count > 0));
  }
  const sum = (arr) => arr.reduce((a, x) => a + x.count, 0);
  assert.equal(sum(f.sources), 15);
  assert.equal(sum(f.workModes), 15);
  assert.equal(sum(f.levels), 15);
  assert.equal(sum(f.languages), 15);
  assert.equal(f.sources.find((x) => x.value === 'remoteok').count, 2);
  assert.equal(f.languages.find((x) => x.value === 'ar').count, 1);
  assert.equal(f.currencies[0].value, 'USD');
  assert.equal(f.currencies[0].count, 14); // x2 publishes no salary
  const noFacets = await get('facets=0');
  assert.ok(!('facets' in noFacets.json));
});

test('stats: unfiltered platform totals for the hero, whatever the filters/page', async () => {
  const r = await get('status=open&limit=5');
  // 15 open jobs (12 seeded + 3 inserted; the pending seed excluded),
  // 6 seeded companies, 3 distinct sources among open jobs.
  assert.deepEqual(r.json.stats, { openJobs: 15, freelance: 0, companies: 6, sources: 3 });
  const filtered = await get('q=kubernetes&category=Engineering&limit=1');
  assert.equal(filtered.json.total, 1);
  assert.deepEqual(filtered.json.stats, r.json.stats); // filters never shrink hero counts
  const noFacets = await get('facets=0&limit=1');
  assert.deepEqual(noFacets.json.stats, r.json.stats); // stats ride along without facets
});

test('source filter; its facet still shows the other sources (own-dimension exclusion)', async () => {
  const r = await get('source=remoteok');
  assert.deepEqual(ids(r).sort(), ['x1', 'x3']);
  const sources = Object.fromEntries(r.json.facets.sources.map((x) => [x.value, x.count]));
  assert.equal(sources.remoteok, 2);
  assert.equal(sources.remotive, 1);
  assert.equal(sources.hireloom, 12);
  const multi = await get('source=remoteok,remotive');
  assert.equal(multi.json.total, 3);
});

test('workMode inferred from remote flag + location/description text', async () => {
  const hybrid = await get('workMode=hybrid');
  assert.ok(ids(hybrid).includes('j4')); // "Hybrid from our Cairo office"
  assert.ok(!ids(hybrid).includes('j1'));
  const remote = await get('workMode=remote&limit=100');
  assert.ok(ids(remote).includes('x1') && ids(remote).includes('j1'));
  assert.ok(!ids(remote).includes('j4') && !ids(remote).includes('x2'));
  const onsite = await get('workMode=onsite&limit=100');
  assert.ok(ids(onsite).includes('j3') && ids(onsite).includes('x2') && ids(onsite).includes('x3'));
  const both = await get('workMode=hybrid,onsite&limit=100');
  assert.equal(both.json.total, hybrid.json.total + onsite.json.total);
  const legacy = await get('remote=true&limit=100');
  assert.deepEqual(ids(legacy).sort(), ids(remote).sort());
});

test('level inferred from title (incl. Internship type), multi-value', async () => {
  assert.ok(ids(await get('level=senior')).includes('j1'));
  assert.ok(!ids(await get('level=senior')).includes('x1'));
  assert.deepEqual(ids(await get('level=lead')), ['x1']);
  assert.ok(ids(await get('level=manager')).includes('j9')); // Product Manager
  assert.ok(ids(await get('level=intern')).includes('j11'));
  assert.ok(ids(await get('level=junior')).includes('x3'));
  const multi = await get('level=lead,manager');
  assert.ok(ids(multi).includes('x1') && ids(multi).includes('j9'));
});

test('language inferred from Arabic letter count', async () => {
  assert.deepEqual(ids(await get('language=ar')), ['x2']);
  const en = await get('language=en&limit=100');
  assert.equal(en.json.total, 14);
  assert.ok(!ids(en).includes('x2'));
});

test('company name search, location/city/country text match', async () => {
  const company = await get('company=northwind&limit=100');
  assert.ok(ids(company).includes('x1') && ids(company).includes('j1'));
  assert.ok(company.json.jobs.every((j) => j.company === 'Northwind Labs'));
  const cairo = await get('location=cairo&limit=100'); // substring, case-insensitive
  assert.ok(ids(cairo).includes('j4') && ids(cairo).includes('j9'));
  assert.ok(ids(await get('city=Berlin&limit=100')).includes('x3'));
  assert.ok(ids(await get('country=Germany')).includes('x3'));
  assert.ok(ids(await get('location=القاهرة')).includes('x2'));
});

test('type and category accept comma lists', async () => {
  const types = await get('type=Contract,Part-time&limit=100');
  assert.ok(ids(types).includes('j7') && ids(types).includes('x3'));
  assert.ok(types.json.jobs.every((j) => ['Contract', 'Part-time'].includes(j.type)));
  const cats = await get('category=Design,Data&limit=100');
  assert.ok(cats.json.jobs.every((j) => ['Design', 'Data'].includes(j.category)));
  assert.ok(cats.json.total >= 3);
});

test('skills any vs all, case-insensitive', async () => {
  const any = await get('skills=python,sql&limit=100');
  assert.ok(ids(any).includes('x2')); // Python only
  assert.ok(ids(any).includes('x3'));
  const all = await get('skills=Python,SQL&skillsMode=all&limit=100');
  assert.ok(ids(all).includes('x3'));
  assert.ok(!ids(all).includes('x2'));
  assert.ok(all.json.jobs.every((j) =>
    ['python', 'sql'].every((s) => j.skills.map((x) => x.toLowerCase()).includes(s))));
});

test('salary range, hasSalary, currency validation', async () => {
  assert.deepEqual(ids(await get('minSalary=9000')), ['x1']);
  const cheap = await get('maxSalary=1000&limit=100');
  assert.ok(ids(cheap).includes('j11') && ids(cheap).includes('x3'));
  assert.ok(!ids(cheap).includes('x1'));
  const band = await get('minSalary=4000&maxSalary=5000&limit=100');
  assert.ok(band.json.jobs.every((j) => j.salaryMax >= 4000 && (j.salaryMin ?? j.salaryMax) <= 5000));
  const withSalary = await get('hasSalary=true&limit=100');
  assert.equal(withSalary.json.total, 14);
  assert.ok(!ids(withSalary).includes('x2'));
  assert.equal((await get('currency=USD')).status, 200);
  assert.equal((await get('currency=EUR')).status, 422);
  assert.equal((await get('minSalary=5000&maxSalary=1000')).status, 422);
});

test('postedWithin today/week/month on published_at', async () => {
  const today = await get('postedWithin=today&limit=100');
  assert.ok(ids(today).includes('x1'));
  assert.ok(!ids(today).includes('x2') && !ids(today).includes('x3'));
  const week = await get('postedWithin=week&limit=100');
  assert.ok(ids(week).includes('x3') && !ids(week).includes('x2'));
  const month = await get('postedWithin=month&limit=100');
  assert.ok(ids(month).includes('x2'));
  assert.ok(today.json.total <= week.json.total && week.json.total <= month.json.total);
});

test('multi-word q: every token must match somewhere', async () => {
  assert.deepEqual(ids(await get('q=vue%20cairo')), ['j4']); // title/skill + location
  assert.ok(ids(await get('q=react%20northwind')).includes('j1')); // skill + company
  assert.deepEqual(ids(await get('q=kubernetes')), ['x1']); // skill/description
  assert.equal((await get('q=react%20zzz-no-match')).json.total, 0);
  assert.ok(ids(await get('q=clinic%20onboarding')).includes('j9')); // description words
});

test('sort newest / salary_desc (nulls last) / match by skills param and by profile', async () => {
  const newest = await get('sort=newest&limit=100');
  assert.equal(newest.json.jobs[0].id, 'x1'); // published today
  const salary = await get('sort=salary_desc&limit=100');
  assert.equal(salary.json.jobs[0].id, 'x1'); // 10000 max
  assert.equal(salary.json.jobs.at(-1).id, 'x2'); // no salary sorts last
  assert.equal(ids(await get('sort=salary&limit=1'))[0], 'x1'); // legacy alias
  const match = await get('sort=match&skills=Go,Kubernetes&limit=100');
  assert.equal(match.json.jobs[0].id, 'x1');
  const login = await call(loginHandler, {
    method: 'POST', body: { email: 'seeker@hireloom.app', password: 'TestSeeker!123' },
  });
  const profileMatch = await get('sort=match&limit=100', login.json.token);
  assert.equal(profileMatch.json.jobs[0].id, 'j1'); // 4 of the seeker's skills
  const minMatch = await get('skills=React&minMatch=20&limit=100');
  assert.ok(ids(minMatch).includes('j1') && ids(minMatch).includes('j7'));
  assert.equal((await get('minMatch=50')).status, 422); // no skills, not signed in
});

test('pagination limit/offset with total, page, pages; no overlap', async () => {
  const p1 = await get('limit=5&offset=0');
  const p2 = await get('limit=5&offset=5');
  const p3 = await get('limit=5&offset=10');
  assert.equal(p1.json.total, 15);
  assert.equal(p1.json.page, 1); assert.equal(p2.json.page, 2);
  assert.equal(p1.json.pages, 3);
  const all = [...ids(p1), ...ids(p2), ...ids(p3)];
  assert.equal(new Set(all).size, 15);
  assert.equal((await get('limit=500')).json.limit, 100); // capped
  // page= is honoured when offset is absent; explicit offset wins.
  const byPage = await get('limit=5&page=2');
  assert.equal(byPage.json.page, 2); assert.equal(byPage.json.offset, 5);
  assert.deepEqual(ids(byPage), ids(p2));
  const offsetWins = await get('limit=5&page=3&offset=0');
  assert.equal(offsetWins.json.page, 1); assert.equal(offsetWins.json.offset, 0);
});

test('derived fields ride along on each job; invalid enums are 422', async () => {
  const x1 = (await get('source=remoteok&level=lead')).json.jobs[0];
  assert.equal(x1.workMode, 'remote');
  assert.equal(x1.level, 'lead');
  assert.equal(x1.language, 'en');
  assert.equal(x1.currency, 'USD');
  const x2 = (await get('language=ar')).json.jobs[0];
  assert.equal(x2.workMode, 'onsite');
  assert.equal(x2.language, 'ar');
  for (const qs of ['workMode=moon', 'level=god', 'language=fr', 'postedWithin=year',
    'sort=random', 'skillsMode=some', 'minSalary=-5']) {
    assert.equal((await get(qs)).status, 422, qs);
  }
});

test('owner identity is private: guests/seekers see no ownerId/ownerEmail, owner and admin do', async () => {
  const guest = await get('limit=100&facets=0');
  assert.ok(guest.json.jobs.length > 0);
  for (const j of guest.json.jobs) {
    assert.ok(!('ownerId' in j) && !('ownerEmail' in j), `leaked owner on ${j.id}`);
  }
  const seeker = await call(loginHandler, {
    method: 'POST', body: { email: 'seeker@hireloom.app', password: 'TestSeeker!123' },
  });
  const asSeeker = await get('limit=100&facets=0', seeker.json.token);
  assert.ok(asSeeker.json.jobs.every((j) => !('ownerEmail' in j)));
  const company = await call(loginHandler, {
    method: 'POST', body: { email: 'company@hireloom.app', password: 'TestCompany!123' },
  });
  const asCompany = await get('limit=100&facets=0', company.json.token);
  const own = asCompany.json.jobs.filter((j) => 'ownerId' in j);
  assert.ok(own.length > 0, 'company sees owner fields on its own jobs');
  assert.ok(own.every((j) => j.ownerEmail === 'company@hireloom.app'));
  assert.ok(asCompany.json.jobs.some((j) => !('ownerEmail' in j)), 'but not on other companies jobs');
  const admin = await call(loginHandler, {
    method: 'POST', body: { email: 'admin@hireloom.app', password: 'TestAdmin!123' },
  });
  const asAdmin = await get('limit=100&facets=0', admin.json.token);
  assert.ok(asAdmin.json.jobs.every((j) => 'ownerId' in j && 'ownerEmail' in j));
});

test('derived columns are stored generated columns that track row writes', async () => {
  const cols = await query(
    `SELECT column_name, is_generated FROM information_schema.columns
     WHERE table_schema = 'hireloom' AND table_name = 'jobs'
       AND column_name LIKE 'derived_%' ORDER BY column_name`);
  assert.deepEqual(cols.rows.map((r) => r.column_name),
    ['derived_city', 'derived_country', 'derived_language', 'derived_level', 'derived_subcategory', 'derived_work_mode']);
  assert.ok(cols.rows.every((r) => r.is_generated === 'ALWAYS'));
  // Editing a title re-derives level without any application code touching it.
  await query(`UPDATE hireloom.jobs SET title = 'Senior QA Engineer' WHERE id = 'x3'`);
  const senior = await get('level=senior&facets=0');
  assert.ok(ids(senior).includes('x3'));
  await query(`UPDATE hireloom.jobs SET title = 'Junior QA Engineer' WHERE id = 'x3'`);
});

test('hierarchical place + subcategory filters and facets', async () => {
  const egypt = await get('status=open&country=Egypt');
  assert.ok(ids(egypt).includes('x2'));
  assert.ok(egypt.json.jobs.every((j) => j.country === 'Egypt'));
  const cairo = await get('status=open&cityName=Cairo');
  assert.ok(ids(cairo).includes('x2'));
  assert.ok(cairo.json.jobs.every((j) => j.city === 'Cairo'));
  const region = await get('status=open&region=egypt');
  assert.deepEqual(ids(region), ids(egypt));
  const remoteGlobal = await get('status=open&region=remote-global&limit=100');
  assert.ok(remoteGlobal.json.jobs.every((j) => j.workMode === 'remote'));
  assert.ok(ids(remoteGlobal).includes('x1'));
  const qa = await get('status=open&subcategory=QA%20%2F%20Testing');
  assert.ok(ids(qa).includes('x3'));
  assert.ok(qa.json.jobs.every((j) => j.subcategory === 'QA / Testing'));
  const all = await get('status=open&limit=1');
  for (const key of ['countries', 'cities', 'subcategories']) {
    assert.ok(Array.isArray(all.json.facets[key]) && all.json.facets[key].length, `facets.${key}`);
  }
  assert.ok(all.json.facets.countries.find((x) => x.value === 'Egypt').count >= 1);
  assert.ok(all.json.facets.cities.find((x) => x.value === 'Cairo').count >= 1);
  const bad = await get('region=mars');
  assert.equal(bad.status, 422);
});

test('direct id lookup and freelance listing separation', async () => {
  const one = await get('id=j12');
  assert.equal(one.status, 200); assert.equal(one.json.job.id, 'j12');
  const many = await get('ids=j12,j11');
  assert.deepEqual(many.json.jobs.map((j) => j.id), ['j12', 'j11']);
  assert.equal((await get('listing=freelance')).json.total, 0);
  assert.equal((await get('listing=bogus')).status, 422);
});

test('canonical source: jobspresso RSS + browser channel are one facet/filter; placeholder companies excluded', async () => {
  await query(
    `INSERT INTO hireloom.companies (id, name, tagline, industry, size, hq, hue, about)
     VALUES ('ph1', 'Jobspresso listing', 'External listing', 'Other', '', 'Remote', '200',
             'Aggregator placeholder bucket, not a real company.')`);
  const insert = (row) => query(
    `INSERT INTO hireloom.jobs (id, company_id, owner_id, title, category, location, type,
       remote, salary_min, salary_max, skills, description, status, source, external_id,
       published_at, created_at)
     VALUES ($1,$2,'u-company',$3,'Engineering','Remote','Full-time',true,NULL,NULL,
       ARRAY['Go'],'A real aggregated listing used to verify canonical source handling end to end.',
       'open',$4,$5,now(),now())`, row);
  await insert(['x4', 'northwind', 'Browser Channel Role', 'browser-jobspresso', 'bj-1']);
  await insert(['x5', 'ph1', 'RSS Channel Role', 'jobspresso', 'jp-1']);
  try {
    const r = await get('status=open&limit=1');
    const jp = r.json.facets.sources.filter((x) => x.value.includes('jobspresso'));
    assert.deepEqual(jp, [{ value: 'jobspresso', count: 2 }]); // one merged facet
    assert.equal(r.json.stats.sources, 4); // hireloom, remoteok, remotive, jobspresso
    assert.equal(r.json.stats.companies, 6); // placeholder bucket not counted
    const filtered = await get('source=jobspresso&limit=100');
    assert.deepEqual(ids(filtered).sort(), ['x4', 'x5']); // both channels match
    const dir = await call(companiesHandler, { url: '/api/companies?limit=100' });
    assert.equal(dir.json.total, 6);
    assert.ok(!dir.json.companies.some((c) => c.id === 'ph1'));
    const direct = await call(companiesHandler, { url: '/api/companies?id=ph1' });
    assert.equal(direct.status, 200); // attribution lookup still resolves
  } finally {
    await query(`DELETE FROM hireloom.jobs WHERE id IN ('x4','x5')`);
    await query(`DELETE FROM hireloom.companies WHERE id = 'ph1'`);
  }
});
