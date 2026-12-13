// API integration tests against a real PostgreSQL engine (PGlite, WASM
// build of Postgres) injected into the same data layer production uses with
// `pg` + DATABASE_URL. Covers auth, RBAC, CRUD, saved jobs, alerts, admin.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { __setDbForTests, ensureDb, hashPassword, query, verifyPassword, verifyToken } from '../server/handlers/_lib.js';
import healthHandler from '../server/handlers/health.js';
import jobsHandler from '../server/handlers/jobs.js';
import { loginHandler, logoutHandler, meHandler, registerHandler } from '../server/handlers/_auth-handlers.js';
import authDispatchHandler from '../server/handlers/auth-action.js';
import applicationsHandler from '../server/handlers/applications.js';
import savedHandler from '../server/handlers/saved.js';
import alertsHandler from '../server/handlers/alerts.js';
import companiesHandler from '../server/handlers/companies.js';
import adminHandler from '../server/handlers/admin.js';
import notificationsHandler from '../server/handlers/notifications.js';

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
const tokenCache = new Map();
const login = async (email, password) => {
  const key = `${email}:${password}`;
  if (!tokenCache.has(key)) {
    tokenCache.set(key, (await call(loginHandler, { method: 'POST', body: { email, password } })).json.token);
  }
  return tokenCache.get(key);
};
const STARTER = {
  admin: ['admin@hireloom.app', 'TestAdmin!123'],
  company: ['company@hireloom.app', 'TestCompany!123'],
  seeker: ['seeker@hireloom.app', 'TestSeeker!123'],
};

let injectedQuery = null;
before(async () => {
  const db = new PGlite();
  injectedQuery = async (text, params = []) => {
    if (!params.length && text.includes(';')) { await db.exec(text); return { rows: [] }; }
    return db.query(text, params);
  };
  __setDbForTests(injectedQuery);
  await ensureDb();
});

test('health: 503 not_configured without DATABASE_URL (no fake data)', async () => {
  __setDbForTests(null);
  try {
    const r = await call(healthHandler, { url: '/api/health' });
    assert.equal(r.status, 503);
    assert.equal(r.json.database, 'not_configured');
    assert.equal((await call(jobsHandler, { url: '/api/jobs' })).status, 503);
  } finally {
    __setDbForTests(injectedQuery);
    await ensureDb();
  }
});

test('health: connected, schema seeded once with starter content', async () => {
  const r = await call(healthHandler, { url: '/api/health' });
  assert.equal(r.status, 200);
  assert.equal(r.json.database, 'connected');
  assert.equal(r.json.schema, 'hireloom');
  assert.equal(r.json.seeded, true);
  assert.deepEqual(r.json.counts, { jobs: 13, users: 20, companies: 6 });
  await ensureDb(); // idempotent: no duplicate seed
  const again = await call(healthHandler, { url: '/api/health' });
  assert.deepEqual(again.json.counts, r.json.counts);
});

test('health: dead/stale sources alert with reasons, healthy source does not', async () => {
  await query(
    `INSERT INTO hireloom.ingest_runs (id, source, received, inserted, updated, expired, complete, created_at)
     VALUES ('run-dead', 'khamsat', 0, 0, 0, 25, false, now()),
            ('run-alive', 'remoteok', 99, 3, 96, 0, true, now()),
            ('run-stale', 'globaljobs', 150, 150, 0, 0, true, now() - interval '5 hours')`);
  try {
    const r = await call(healthHandler, { url: '/api/health' });
    assert.equal(r.status, 200);
    assert.ok(r.json.sourceAlerts.includes('khamsat'));
    assert.ok(r.json.sourceAlerts.includes('globaljobs'));
    assert.ok(!r.json.sourceAlerts.includes('remoteok'));
    const dead = r.json.sources.find((s) => s.source === 'khamsat');
    assert.ok(dead.alertReasons.includes('zero-received'));
    assert.ok(dead.alertReasons.includes('incomplete-empty'));
    const stale = r.json.sources.find((s) => s.source === 'globaljobs');
    assert.deepEqual(stale.alertReasons, ['stale']);
  } finally {
    await query(`DELETE FROM hireloom.ingest_runs WHERE id IN ('run-dead','run-alive','run-stale')`);
  }
});

test('passwords are scrypt-hashed in the database, never returned', async () => {
  const r = await query('SELECT password_hash FROM hireloom.users WHERE email = $1', [STARTER.seeker[0]]);
  assert.match(r.rows[0].password_hash, /^scrypt\$/);
  assert.ok(!r.rows[0].password_hash.includes(STARTER.seeker[1]));
  const h = hashPassword('hunter2');
  assert.ok(verifyPassword('hunter2', h));
  assert.ok(!verifyPassword('wrong', h));
});

test('login: starter accounts per role, JWT issued, wrong password rejected', async () => {
  for (const [role, [email, pw]] of Object.entries(STARTER)) {
    const r = await call(loginHandler, { method: 'POST', body: { email, password: pw } });
    assert.equal(r.status, 200); assert.equal(r.json.user.role, role);
    assert.equal(r.json.token.split('.').length, 3, 'signed JWT');
    assert.equal(verifyToken(r.json.token).role, role);
    assert.ok(!('password' in r.json.user) && !('password_hash' in r.json.user));
  }
  assert.equal((await call(loginHandler, { method: 'POST', body: { email: STARTER.seeker[0], password: 'wrong' } })).status, 401);
  const token = await login(...STARTER.seeker);
  const tampered = `${token.slice(0, -2)}xx`;
  assert.equal((await call(meHandler, { token: tampered })).status, 401);
  assert.equal((await call(meHandler, {})).status, 401);
  const me = await call(meHandler, { token });
  assert.equal(me.json.user.email, STARTER.seeker[0]);
  assert.ok(me.json.user.skills.includes('React'));
});

test('register: seeker + company persist, duplicate/admin/bad email refused', async () => {
  const ok = await call(registerHandler, { method: 'POST', body: { name: 'New Person', email: 'new@example.com', password: 'secret1', role: 'seeker', skills: ['Vue'] } });
  assert.equal(ok.status, 201);
  // Real persistence: the new account can sign in afterwards.
  const relogin = await call(loginHandler, { method: 'POST', body: { email: 'new@example.com', password: 'secret1' } });
  assert.equal(relogin.status, 200);
  assert.deepEqual(relogin.json.user.skills, ['Vue']);
  const comp = await call(registerHandler, { method: 'POST', body: { name: 'Acme Founder', email: 'founder@acme.example.com', password: 'secret1', role: 'company', company: 'Acme Studio' } });
  assert.equal(comp.status, 201);
  assert.equal(comp.json.user.company, 'Acme Studio');
  assert.ok(comp.json.user.companyId);
  assert.equal((await call(registerHandler, { method: 'POST', body: { name: 'Evil', email: 'evil@example.com', password: 'secret1', role: 'admin' } })).status, 422);
  assert.equal((await call(registerHandler, { method: 'POST', body: { name: 'Dup', email: STARTER.seeker[0], password: 'secret1', role: 'seeker' } })).status, 409);
  assert.equal((await call(registerHandler, { method: 'POST', body: { name: 'Bad', email: 'nope', password: 'secret1', role: 'seeker' } })).status, 422);
});

test('profile skills update persists (PATCH /api/auth/me)', async () => {
  const token = await login('new@example.com', 'secret1');
  const patched = await call(meHandler, { method: 'PATCH', body: { skills: ['React', 'Docker'] }, token });
  assert.deepEqual(patched.json.user.skills, ['React', 'Docker']);
  const me = await call(meHandler, { token });
  assert.deepEqual(me.json.user.skills, ['React', 'Docker']);
});

test('jobs: public list hides pending, filters work, applicants are real counts', async () => {
  const all = await call(jobsHandler, { url: '/api/jobs' });
  assert.equal(all.status, 200);
  assert.equal(all.json.count, 12);
  assert.ok(all.json.jobs.every((j) => j.status === 'open'));
  assert.ok(!all.json.jobs.some((j) => j.id === 'j13'), 'pending job hidden from guests');
  const j1 = all.json.jobs.find((j) => j.id === 'j1');
  assert.equal(j1.applicants, 4);
  assert.equal(j1.company, 'Northwind Labs');
  const eng = await call(jobsHandler, { url: '/api/jobs?category=Engineering&remote=true' });
  assert.ok(eng.json.jobs.length >= 2 && eng.json.jobs.every((j) => j.category === 'Engineering' && j.remote));
  const sal = await call(jobsHandler, { url: '/api/jobs?minSalary=6000' });
  assert.ok(sal.json.jobs.every((j) => j.salaryMax >= 6000));
  const q = await call(jobsHandler, { url: '/api/jobs?q=react' });
  assert.ok(q.json.jobs.some((j) => j.id === 'j1'));
  const admin = await login(...STARTER.admin);
  const adminList = await call(jobsHandler, { url: '/api/jobs', token: admin });
  assert.ok(adminList.json.jobs.some((j) => j.id === 'j13' && j.status === 'pending'), 'admin sees pending');
});

test('RBAC + job CRUD: guest 401, seeker 403, company posts/edits/deletes own', async () => {
  const seeker = await login(...STARTER.seeker);
  const company = await login(...STARTER.company);
  const founder = await login('founder@acme.example.com', 'secret1');
  const payload = { title: 'Platform Engineer', category: 'Engineering', location: 'Remote', type: 'Full-time', remote: true, salaryMin: 3000, salaryMax: 4500, skills: ['Docker'], description: 'Own the platform that every product team ships on, end to end.' };
  assert.equal((await call(jobsHandler, { method: 'POST', body: payload })).status, 401);
  assert.equal((await call(jobsHandler, { method: 'POST', body: payload, token: seeker })).status, 403);
  const created = await call(jobsHandler, { method: 'POST', body: payload, token: company });
  assert.equal(created.status, 201);
  assert.equal(created.json.job.company, 'Northwind Labs');
  const id = created.json.job.id;
  assert.equal((await call(jobsHandler, { method: 'POST', body: { ...payload, salaryMax: 10 }, token: company })).status, 422);
  // Edit own job; another company cannot edit or delete it; featuring is admin-only.
  const edited = await call(jobsHandler, { method: 'PATCH', body: { id, title: 'Senior Platform Engineer', salaryMax: 5000 }, token: company });
  assert.equal(edited.status, 200);
  assert.equal(edited.json.job.title, 'Senior Platform Engineer');
  assert.equal((await call(jobsHandler, { method: 'PATCH', body: { id, title: 'Hijacked Title' }, token: founder })).status, 403);
  assert.equal((await call(jobsHandler, { method: 'PATCH', body: { id, featured: true }, token: company })).status, 403);
  assert.equal((await call(jobsHandler, { method: 'DELETE', url: `/api/jobs?id=${id}`, token: founder })).status, 403);
  // Close hides it from guests but the owner still sees it; then delete.
  await call(jobsHandler, { method: 'PATCH', body: { id, status: 'closed' }, token: company });
  const guest = await call(jobsHandler, { url: '/api/jobs' });
  assert.ok(!guest.json.jobs.some((j) => j.id === id));
  const owner = await call(jobsHandler, { url: '/api/jobs', token: company });
  assert.ok(owner.json.jobs.some((j) => j.id === id && j.status === 'closed'));
  assert.equal((await call(jobsHandler, { method: 'DELETE', url: `/api/jobs?id=${id}`, token: company })).status, 200);
  assert.equal((await call(jobsHandler, { method: 'DELETE', url: `/api/jobs?id=${id}`, token: company })).status, 404);
});

test('apply + track + stage advance with ownership RBAC', async () => {
  const seeker = await login('new@example.com', 'secret1');
  const company = await login(...STARTER.company);
  const founder = await login('founder@acme.example.com', 'secret1');
  assert.equal((await call(applicationsHandler, { method: 'POST', body: { jobId: 'j1', cover: 'short' }, token: seeker })).status, 422);
  const app = await call(applicationsHandler, { method: 'POST', body: { jobId: 'j1', cover: 'I build React/TypeScript products end to end and ship weekly.' }, token: seeker });
  assert.equal(app.status, 201); assert.equal(app.json.application.stage, 'Applied');
  assert.equal(app.json.application.job.title, 'Senior React Engineer');
  assert.equal((await call(applicationsHandler, { method: 'POST', body: { jobId: 'j1', cover: 'Applying twice should be blocked by the API.' }, token: seeker })).status, 409);
  assert.equal((await call(applicationsHandler, { method: 'POST', body: { jobId: 'j2', cover: 'Companies must not apply to jobs at all.' }, token: company })).status, 403);
  assert.equal((await call(applicationsHandler, { method: 'POST', body: { jobId: 'j13', cover: 'Pending jobs must not accept applications.' }, token: seeker })).status, 404);
  const mine = await call(applicationsHandler, { token: seeker });
  assert.ok(mine.json.applications.some((a) => a.jobId === 'j1'));
  const id = app.json.application.id;
  assert.equal((await call(applicationsHandler, { method: 'PATCH', body: { id, stage: 'Screening' }, token: seeker })).status, 403);
  assert.equal((await call(applicationsHandler, { method: 'PATCH', body: { id, stage: 'Screening' }, token: founder })).status, 403, 'other company cannot advance');
  const moved = await call(applicationsHandler, { method: 'PATCH', body: { id, stage: 'Screening' }, token: company });
  assert.equal(moved.status, 200); assert.equal(moved.json.application.stage, 'Screening');
  const companyView = await call(applicationsHandler, { token: company });
  assert.ok(companyView.json.applications.some((a) => a.id === id), 'company sees its applicants');
  const founderView = await call(applicationsHandler, { token: founder });
  assert.ok(!founderView.json.applications.some((a) => a.id === id), 'other company does not');
});

test('saved jobs toggle + persist (seeker only)', async () => {
  const seeker = await login(...STARTER.seeker);
  const company = await login(...STARTER.company);
  assert.equal((await call(savedHandler, { method: 'POST', body: { jobId: 'j1' }, token: company })).status, 403);
  assert.equal((await call(savedHandler, {})).status, 401);
  const beforeSaved = await call(savedHandler, { token: seeker });
  assert.ok(beforeSaved.json.saved.includes('j2'), 'seeded saved job');
  const on = await call(savedHandler, { method: 'POST', body: { jobId: 'j1' }, token: seeker });
  assert.ok(on.json.saved.includes('j1'));
  const persisted = await call(savedHandler, { token: seeker });
  assert.ok(persisted.json.saved.includes('j1') && persisted.json.jobs.some((j) => j.id === 'j1'));
  const off = await call(savedHandler, { method: 'POST', body: { jobId: 'j1' }, token: seeker });
  assert.ok(!off.json.saved.includes('j1'));
  assert.equal((await call(savedHandler, { method: 'POST', body: { jobId: 'nope' }, token: seeker })).status, 404);
});

test('job alerts CRUD (seeker only)', async () => {
  const seeker = await login(...STARTER.seeker);
  const company = await login(...STARTER.company);
  assert.equal((await call(alertsHandler, { token: company })).status, 403);
  const initial = await call(alertsHandler, { token: seeker });
  assert.equal(initial.json.alerts.length, 1);
  const created = await call(alertsHandler, { method: 'POST', body: { keyword: 'Vue', category: 'Engineering', location: 'Cairo', remoteOnly: false }, token: seeker });
  assert.equal(created.status, 201);
  assert.equal(created.json.alerts.length, 2);
  const id = created.json.alerts.find((a) => a.keyword === 'Vue').id;
  const deleted = await call(alertsHandler, { method: 'DELETE', url: `/api/alerts?id=${id}`, token: seeker });
  assert.equal(deleted.json.alerts.length, 1);
  assert.equal((await call(alertsHandler, { method: 'POST', body: { keyword: ' ' }, token: seeker })).status, 422);
});

test('admin stats + moderation; non-admin blocked', async () => {
  const admin = await login(...STARTER.admin);
  const seeker = await login(...STARTER.seeker);
  assert.equal((await call(adminHandler, {})).status, 401);
  assert.equal((await call(adminHandler, { token: seeker })).status, 403);
  const stats = await call(adminHandler, { token: admin });
  assert.equal(stats.status, 200);
  assert.equal(stats.json.stats.pending, 1);
  assert.ok(stats.json.stats.users >= 22);
  assert.equal(stats.json.pendingJobs[0].id, 'j13');
  assert.ok(stats.json.users.some((u) => u.email === 'new@example.com'));
  const approved = await call(adminHandler, { method: 'PATCH', body: { jobId: 'j13', status: 'open' }, token: admin });
  assert.equal(approved.status, 200); assert.equal(approved.json.job.status, 'open');
  const guest = await call(jobsHandler, { url: '/api/jobs' });
  assert.ok(guest.json.jobs.some((j) => j.id === 'j13'), 'approved job is public');
  // Restore pending so the suite stays order-independent for re-runs in-process.
  await call(adminHandler, { method: 'PATCH', body: { jobId: 'j13', status: 'pending' }, token: admin });
});

test('companies list includes open role counts', async () => {
  const r = await call(companiesHandler, { url: '/api/companies' });
  assert.equal(r.status, 200);
  assert.ok(r.json.companies.length >= 6);
  const northwind = r.json.companies.find((c) => c.id === 'northwind');
  assert.equal(northwind.openRoles, 3);
  assert.ok(r.json.companies.every((c) => typeof c.openRoles === 'number'));
  // Search + pagination + single-company lookup (directory UI).
  const page1 = await call(companiesHandler, { url: '/api/companies?limit=2&page=1' });
  assert.equal(page1.json.companies.length, 2);
  assert.ok(page1.json.total >= 6); assert.equal(page1.json.page, 1);
  const page2 = await call(companiesHandler, { url: '/api/companies?limit=2&page=2' });
  assert.equal(page2.json.offset, 2);
  assert.ok(!page2.json.companies.some((c) => page1.json.companies.some((x) => x.id === c.id)));
  const found = await call(companiesHandler, { url: '/api/companies?q=northwind' });
  assert.ok(found.json.companies.some((c) => c.id === 'northwind'));
  assert.ok(found.json.total < page1.json.total);
  const one = await call(companiesHandler, { url: '/api/companies?id=northwind' });
  assert.equal(one.json.company.id, 'northwind');
  assert.equal((await call(companiesHandler, { url: '/api/companies?id=nope' })).status, 404);
});

test('withdraw application: owner only, terminal, re-apply allowed, Hired locked', async () => {
  const seeker = await login(...STARTER.seeker);
  const company = await login(...STARTER.company);
  const cover = 'I turn payment data into decisions the whole team can act on.';
  const app = await call(applicationsHandler, { method: 'POST', body: { jobId: 'j5', cover }, token: seeker });
  assert.equal(app.status, 201);
  const id = app.json.application.id;
  assert.equal((await call(applicationsHandler, { method: 'PATCH', body: { id, action: 'withdraw' } })).status, 401);
  assert.equal((await call(applicationsHandler, { method: 'PATCH', body: { id, action: 'withdraw' }, token: company })).status, 403);
  assert.equal((await call(applicationsHandler, { method: 'PATCH', body: { id: 'nope', action: 'withdraw' }, token: seeker })).status, 404);
  const withdrawn = await call(applicationsHandler, { method: 'PATCH', body: { id, action: 'withdraw' }, token: seeker });
  assert.equal(withdrawn.status, 200);
  assert.equal(withdrawn.json.application.stage, 'Withdrawn');
  assert.equal(withdrawn.json.application.previousStage, 'Applied');
  assert.equal((await call(applicationsHandler, { method: 'PATCH', body: { id, action: 'withdraw' }, token: seeker })).status, 409);
  const admin = await login(...STARTER.admin);
  assert.equal((await call(applicationsHandler, { method: 'PATCH', body: { id, stage: 'Screening' }, token: admin })).status, 409);
  const mine = await call(applicationsHandler, { token: seeker });
  assert.ok(mine.json.applications.some((a) => a.id === id && a.stage === 'Withdrawn'));
  const again = await call(applicationsHandler, { method: 'POST', body: { jobId: 'j5', cover }, token: seeker });
  assert.equal(again.status, 201); assert.equal(again.json.application.stage, 'Applied');
  assert.equal((await call(applicationsHandler, { method: 'POST', body: { jobId: 'j5', cover }, token: seeker })).status, 409);
  const hired = await call(applicationsHandler, { method: 'PATCH', body: { id: again.json.application.id, stage: 'Hired' }, token: admin });
  assert.equal(hired.status, 200);
  assert.equal((await call(applicationsHandler, { method: 'PATCH', body: { id: again.json.application.id, action: 'withdraw' }, token: seeker })).status, 409);
});

test('logout requires auth and succeeds with a valid token', async () => {
  assert.equal((await call(logoutHandler, { method: 'POST' })).status, 401);
  const token = await login(...STARTER.seeker);
  assert.equal((await call(logoutHandler, { method: 'POST', token })).status, 200);
});

test('server-side search: sort + pagination + total', async () => {
  const page1 = await call(jobsHandler, { url: '/api/jobs?status=open&sort=salary&limit=3&offset=0' });
  assert.equal(page1.status, 200);
  assert.equal(page1.json.jobs.length, 3);
  assert.ok(page1.json.total >= 12);
  assert.ok(page1.json.jobs[0].salaryMax >= page1.json.jobs[1].salaryMax);
  const page2 = await call(jobsHandler, { url: '/api/jobs?status=open&sort=salary&limit=3&offset=3' });
  assert.ok(!page2.json.jobs.some((j) => page1.json.jobs.some((x) => x.id === j.id)), 'pages do not overlap');
  const byApplicants = await call(jobsHandler, { url: '/api/jobs?status=open&sort=applicants&limit=5' });
  const counts = byApplicants.json.jobs.map((j) => j.applicants);
  assert.deepEqual(counts, [...counts].sort((a, b) => a - b));
  // status filter cannot widen guest visibility to pending jobs.
  const pending = await call(jobsHandler, { url: '/api/jobs?status=pending' });
  assert.ok(pending.json.jobs.every((j) => j.status === 'open'));
  assert.equal((await call(jobsHandler, { url: '/api/jobs?status=bogus' })).status, 422);
});

test('notifications: seeded, triggered by applications, mark read', async () => {
  const seeker = await login(...STARTER.seeker);
  const company = await login(...STARTER.company);
  const seekerNotes = await call(notificationsHandler, { token: seeker });
  assert.equal(seekerNotes.status, 200);
  assert.ok(seekerNotes.json.unread >= 1, 'seeded stage notification');
  assert.equal((await call(notificationsHandler, {})).status, 401);
  const beforeNotes = await call(notificationsHandler, { token: company });
  const fresh = await login('new@example.com', 'secret1');
  const app = await call(applicationsHandler, {
    method: 'POST', token: fresh,
    body: { jobId: 'j2', cover: 'Node and PostgreSQL work is exactly my background, happy to talk.' },
  });
  assert.equal(app.status, 201);
  assert.deepEqual(app.json.application.events.map((e) => e.stage), ['Applied'], 'history recorded');
  const afterNotes = await call(notificationsHandler, { token: company });
  assert.equal(afterNotes.json.unread, beforeNotes.json.unread + 1, 'owner notified of new applicant');
  const note = afterNotes.json.notifications[0];
  assert.equal(note.jobId, 'j2');
  const marked = await call(notificationsHandler, { method: 'PATCH', body: { id: note.id }, token: company });
  assert.equal(marked.json.unread, afterNotes.json.unread - 1);
  const allRead = await call(notificationsHandler, { method: 'PATCH', body: { all: true }, token: company });
  assert.equal(allRead.json.unread, 0);
  // Stage advance notifies the seeker and extends the history.
  await call(applicationsHandler, { method: 'PATCH', body: { id: app.json.application.id, stage: 'Screening' }, token: company });
  const freshNotes = await call(notificationsHandler, { token: fresh });
  assert.ok(freshNotes.json.notifications.some((n) => n.type === 'stage'));
  const mine = await call(applicationsHandler, { token: fresh });
  const withHistory = mine.json.applications.find((a) => a.id === app.json.application.id);
  assert.deepEqual(withHistory.events.map((e) => e.stage), ['Applied', 'Screening']);
});

test('profile fields persist and validate', async () => {
  const token = await login('new@example.com', 'secret1');
  const patched = await call(meHandler, {
    method: 'PATCH', token,
    body: { headline: 'Full-stack developer', location: 'Cairo', website: 'https://example.com/me' },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.user.headline, 'Full-stack developer');
  const me = await call(meHandler, { token });
  assert.equal(me.json.user.website, 'https://example.com/me');
  assert.equal((await call(meHandler, { method: 'PATCH', token, body: { website: 'not-a-url' } })).status, 422);
});

test('login rate limiting: repeated failures return 429', async () => {
  for (let i = 0; i < 10; i++) {
    const r = await call(loginHandler, { method: 'POST', body: { email: 'lockme@example.com', password: 'wrong' } });
    assert.equal(r.status, 401);
  }
  const blocked = await call(loginHandler, { method: 'POST', body: { email: 'lockme@example.com', password: 'wrong' } });
  assert.equal(blocked.status, 429);
});

test('auth dispatcher: /api/auth/[action] routes by URL and 404s unknown actions', async () => {
  const okLogin = await call(authDispatchHandler, {
    method: 'POST', url: '/api/auth/login',
    body: { email: 'seeker@hireloom.app', password: 'TestSeeker!123' },
  });
  assert.equal(okLogin.status, 200);
  assert.ok(okLogin.json.token);
  const me = await call(authDispatchHandler, {
    method: 'GET', url: '/api/auth/me', token: okLogin.json.token,
  });
  assert.equal(me.status, 200);
  assert.equal(me.json.user.email, 'seeker@hireloom.app');
  const unknown = await call(authDispatchHandler, { method: 'POST', url: '/api/auth/nope' });
  assert.equal(unknown.status, 404);
  const wrongMethod = await call(authDispatchHandler, { method: 'GET', url: '/api/auth/login' });
  assert.equal(wrongMethod.status, 405);
});
