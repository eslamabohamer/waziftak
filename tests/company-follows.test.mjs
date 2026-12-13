// Company follows + new-job alerts: integration tests against a real
// PostgreSQL engine (PGlite), same harness as api.test.mjs. Covers
// follow/unfollow idempotency, self-follow refusal, auth/404 handling,
// follower counts, and in-app notifications on publish and reopen.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { __setDbForTests, ensureDb, query } from '../server/handlers/_lib.js';
import { loginHandler, registerHandler } from '../server/handlers/_auth-handlers.js';
import companiesHandler from '../server/handlers/companies.js';
import jobsHandler from '../server/handlers/jobs.js';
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
const login = async (email, password) =>
  (await call(loginHandler, { method: 'POST', body: { email, password } })).json.token;

let seeker; let company; let admin; let outsider;
const companyJobNotes = async (token) => {
  const r = await call(notificationsHandler, { token });
  return r.json.notifications.filter((n) => n.type === 'company_job');
};

before(async () => {
  const db = new PGlite();
  __setDbForTests(async (text, params = []) => {
    if (!params.length && text.includes(';')) { await db.exec(text); return { rows: [] }; }
    return db.query(text, params);
  });
  await ensureDb();
  seeker = await login('seeker@hireloom.app', 'TestSeeker!123');
  company = await login('company@hireloom.app', 'TestCompany!123'); // Northwind Labs
  admin = await login('admin@hireloom.app', 'TestAdmin!123');
  const reg = await call(registerHandler, {
    method: 'POST',
    body: { name: 'Out Sider', email: 'outsider@example.com', password: 'secret1', role: 'seeker', skills: [] },
  });
  assert.equal(reg.status, 201);
  outsider = reg.json.token;
});

test('follows: guests get 401, public list carries follower counts', async () => {
  assert.equal((await call(companiesHandler, { method: 'POST', body: { companyId: 'northwind' } })).status, 401);
  assert.equal((await call(companiesHandler, { method: 'DELETE', url: '/api/companies?companyId=northwind' })).status, 401);
  assert.equal((await call(companiesHandler, { url: '/api/companies?following=me' })).status, 401);
  const list = await call(companiesHandler, { url: '/api/companies' });
  assert.equal(list.status, 200);
  const northwind = list.json.companies.find((c) => c.id === 'northwind');
  assert.equal(northwind.followers, 0);
  assert.equal(northwind.following, false, 'guest follows nobody');
  assert.equal(typeof northwind.openRoles, 'number');
});

test('follow: persists, is idempotent, and shows in my follows + counts', async () => {
  const first = await call(companiesHandler, { method: 'POST', body: { companyId: 'northwind' }, token: seeker });
  assert.equal(first.status, 200);
  assert.equal(first.json.company.following, true);
  assert.equal(first.json.company.followers, 1);
  assert.deepEqual(first.json.following, ['northwind']);
  assert.equal(first.json.companies[0].openRoles, 3, 'followed payload carries open-job count');
  assert.ok(first.json.companies[0].followedAt, 'followed payload carries followedAt');

  const again = await call(companiesHandler, { method: 'POST', body: { companyId: 'northwind' }, token: seeker });
  assert.equal(again.status, 200, 'following twice is not an error');
  assert.equal(again.json.company.followers, 1, 'still one follower');
  const rows = await query(
    "SELECT COUNT(*) AS n FROM hireloom.company_follows WHERE company_id = 'northwind'");
  assert.equal(Number(rows.rows[0].n), 1, 'one row in the database');

  const mine = await call(companiesHandler, { url: '/api/companies?following=me', token: seeker });
  assert.deepEqual(mine.json.following, ['northwind']);
  // `following` is viewer-specific: another user does not see it as theirs.
  const otherView = await call(companiesHandler, { url: '/api/companies', token: outsider });
  const northwind = otherView.json.companies.find((c) => c.id === 'northwind');
  assert.equal(northwind.followers, 1);
  assert.equal(northwind.following, false);
});

test('follow: unknown company 404, missing companyId 422', async () => {
  assert.equal((await call(companiesHandler, { method: 'POST', body: { companyId: 'nope' }, token: seeker })).status, 404);
  assert.equal((await call(companiesHandler, { method: 'DELETE', url: '/api/companies?companyId=nope', token: seeker })).status, 404);
  assert.equal((await call(companiesHandler, { method: 'POST', body: {}, token: seeker })).status, 422);
});

test('self-follow is forbidden; other companies and admins may follow', async () => {
  const self = await call(companiesHandler, { method: 'POST', body: { companyId: 'northwind' }, token: company });
  assert.equal(self.status, 403, 'Northwind user cannot follow Northwind');
  const other = await call(companiesHandler, { method: 'POST', body: { companyId: 'pixelforge' }, token: company });
  assert.equal(other.status, 200, 'a company may follow a different company');
  assert.equal(other.json.company.following, true);
  const byAdmin = await call(companiesHandler, { method: 'POST', body: { companyId: 'northwind' }, token: admin });
  assert.equal(byAdmin.status, 200);
  assert.equal(byAdmin.json.company.followers, 2, 'seeker + admin follow Northwind');
  // Clean up so notification counts below stay exact.
  await call(companiesHandler, { method: 'DELETE', url: '/api/companies?companyId=northwind', token: admin });
  await call(companiesHandler, { method: 'DELETE', url: '/api/companies?companyId=pixelforge', token: company });
});

test('publishing a job notifies followers only; edits do not, reopen does', async () => {
  assert.equal((await companyJobNotes(seeker)).length, 0);
  const payload = {
    title: 'Follow Alert Engineer', category: 'Engineering', location: 'Remote',
    type: 'Full-time', remote: true, salaryMin: 3000, salaryMax: 4500,
    skills: ['React'], description: 'Build the alerting surface followers rely on every day.',
  };
  const created = await call(jobsHandler, { method: 'POST', body: payload, token: company });
  assert.equal(created.status, 201);
  const jobId = created.json.job.id;

  const notes = await companyJobNotes(seeker);
  assert.equal(notes.length, 1, 'follower notified exactly once');
  assert.equal(notes[0].jobId, jobId);
  assert.match(notes[0].title, /New job at Northwind Labs/);
  assert.match(notes[0].body, /Follow Alert Engineer/);
  assert.equal((await companyJobNotes(outsider)).length, 0, 'non-follower not notified');
  assert.equal((await companyJobNotes(company)).length, 0, 'publisher not self-notified');

  // Plain edit of an already-open job: no new alert.
  const edited = await call(jobsHandler, {
    method: 'PATCH', token: company, body: { id: jobId, title: 'Follow Alert Engineer II' },
  });
  assert.equal(edited.status, 200);
  assert.equal((await companyJobNotes(seeker)).length, 1, 'edit does not re-alert');

  // Close: no alert. Reopen: followers are alerted again.
  await call(jobsHandler, { method: 'PATCH', token: company, body: { id: jobId, status: 'closed' } });
  assert.equal((await companyJobNotes(seeker)).length, 1, 'closing does not alert');
  const reopened = await call(jobsHandler, {
    method: 'PATCH', token: company, body: { id: jobId, status: 'open' },
  });
  assert.equal(reopened.status, 200);
  const after = await companyJobNotes(seeker);
  assert.equal(after.length, 2, 'reopen alerts followers');
  assert.match(after[0].title, /Job reopened at Northwind Labs/);
  assert.equal(after[0].jobId, jobId);
});

test('unfollow: idempotent, drops the count, stops future alerts', async () => {
  const off = await call(companiesHandler, {
    method: 'DELETE', url: '/api/companies?companyId=northwind', token: seeker,
  });
  assert.equal(off.status, 200);
  assert.equal(off.json.company.following, false);
  assert.equal(off.json.company.followers, 0);
  assert.deepEqual(off.json.following, []);
  const offAgain = await call(companiesHandler, {
    method: 'DELETE', body: { companyId: 'northwind' }, token: seeker,
  });
  assert.equal(offAgain.status, 200, 'unfollowing twice is not an error');
  assert.equal(offAgain.json.company.followers, 0);

  const before = (await companyJobNotes(seeker)).length;
  const created = await call(jobsHandler, {
    method: 'POST', token: company,
    body: {
      title: 'Post Unfollow Role', category: 'Engineering', location: 'Remote',
      type: 'Contract', remote: true, salaryMin: 2000, salaryMax: 3000,
      skills: ['Node.js'], description: 'A role published after the seeker unfollowed us.',
    },
  });
  assert.equal(created.status, 201);
  assert.equal((await companyJobNotes(seeker)).length, before, 'no alert after unfollowing');
});
