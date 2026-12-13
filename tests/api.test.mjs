import { test } from 'node:test';
import assert from 'node:assert/strict';
import jobsHandler from '../api/jobs.js';
import loginHandler from '../api/auth/login.js';
import registerHandler from '../api/auth/register.js';
import applicationsHandler from '../api/applications.js';
import savedHandler from '../api/saved.js';
import companiesHandler from '../api/companies.js';
import adminHandler from '../api/admin.js';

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
const login = async (email, password) => (await call(loginHandler, { method: 'POST', body: { email, password } })).json.token;

test('login: demo accounts per role + wrong password rejected', async () => {
  for (const [email, pw, role] of [['admin@demo.dev', 'admin123', 'admin'], ['company@demo.dev', 'company123', 'company'], ['seeker@demo.dev', 'seeker123', 'seeker']]) {
    const r = await call(loginHandler, { method: 'POST', body: { email, password: pw } });
    assert.equal(r.status, 200); assert.equal(r.json.user.role, role); assert.ok(r.json.token);
  }
  assert.equal((await call(loginHandler, { method: 'POST', body: { email: 'seeker@demo.dev', password: 'wrong' } })).status, 401);
});

test('register: seeker ok, admin role refused, duplicate refused, bad email refused', async () => {
  const ok = await call(registerHandler, { method: 'POST', body: { name: 'New Person', email: 'new@example.com', password: 'secret1', role: 'seeker' } });
  assert.equal(ok.status, 201);
  assert.equal((await call(registerHandler, { method: 'POST', body: { name: 'Evil', email: 'evil@example.com', password: 'secret1', role: 'admin' } })).status, 422);
  assert.equal((await call(registerHandler, { method: 'POST', body: { name: 'Dup', email: 'seeker@demo.dev', password: 'secret1', role: 'seeker' } })).status, 409);
  assert.equal((await call(registerHandler, { method: 'POST', body: { name: 'Bad', email: 'nope', password: 'secret1', role: 'seeker' } })).status, 422);
});

test('jobs: public list hides pending, filters work', async () => {
  const all = await call(jobsHandler, { url: '/api/jobs' });
  assert.equal(all.status, 200);
  assert.ok(all.json.jobs.every((j) => j.status === 'open'));
  const eng = await call(jobsHandler, { url: '/api/jobs?category=Engineering&remote=true' });
  assert.ok(eng.json.jobs.length >= 2 && eng.json.jobs.every((j) => j.category === 'Engineering' && j.remote));
  const sal = await call(jobsHandler, { url: '/api/jobs?minSalary=6000' });
  assert.ok(sal.json.jobs.every((j) => j.salaryMax >= 6000));
});

test('RBAC server-side: seeker cannot post, company can, guest gets 401', async () => {
  const seeker = await login('seeker@demo.dev', 'seeker123');
  const company = await login('company@demo.dev', 'company123');
  const payload = { title: 'Platform Engineer', category: 'Engineering', location: 'Remote', type: 'Full-time', salaryMin: 3000, salaryMax: 4500, skills: ['Docker'], description: 'x'.repeat(40) };
  assert.equal((await call(jobsHandler, { method: 'POST', body: payload })).status, 401);
  assert.equal((await call(jobsHandler, { method: 'POST', body: payload, token: seeker })).status, 403);
  const created = await call(jobsHandler, { method: 'POST', body: payload, token: company });
  assert.equal(created.status, 201); assert.equal(created.json.job.company, 'Northwind Labs');
  assert.equal((await call(jobsHandler, { method: 'POST', body: { ...payload, salaryMax: 10 }, token: company })).status, 422);
});

test('apply + track + stage advance with RBAC', async () => {
  const seeker = await login('seeker@demo.dev', 'seeker123');
  const company = await login('company@demo.dev', 'company123');
  assert.equal((await call(applicationsHandler, { method: 'POST', body: { jobId: 'j3', cover: 'short' }, token: seeker })).status, 422);
  const app = await call(applicationsHandler, { method: 'POST', body: { jobId: 'j3', cover: 'I design product systems end to end and ship with engineers.' }, token: seeker });
  assert.equal(app.status, 201); assert.equal(app.json.application.stage, 'Applied');
  assert.equal((await call(applicationsHandler, { method: 'POST', body: { jobId: 'j3', cover: 'Applying twice should be blocked by the API.' }, token: seeker })).status, 409);
  assert.equal((await call(applicationsHandler, { method: 'POST', body: { jobId: 'j2', cover: 'Companies must not apply to jobs.' }, token: company })).status, 403);
  const mine = await call(applicationsHandler, { token: seeker });
  assert.ok(mine.json.applications.some((a) => a.jobId === 'j3'));
  assert.equal((await call(applicationsHandler, { method: 'PATCH', body: { id: app.json.application.id, stage: 'Screening' }, token: seeker })).status, 403);
  const moved = await call(applicationsHandler, { method: 'PATCH', body: { id: app.json.application.id, stage: 'Screening' }, token: company });
  assert.equal(moved.status, 200); assert.equal(moved.json.application.stage, 'Screening');
});

test('saved jobs toggle (seeker only)', async () => {
  const seeker = await login('seeker@demo.dev', 'seeker123');
  const company = await login('company@demo.dev', 'company123');
  assert.equal((await call(savedHandler, { method: 'POST', body: { jobId: 'j1' }, token: company })).status, 403);
  const on = await call(savedHandler, { method: 'POST', body: { jobId: 'j1' }, token: seeker });
  assert.ok(on.json.saved.includes('j1'));
  const off = await call(savedHandler, { method: 'POST', body: { jobId: 'j1' }, token: seeker });
  assert.ok(!off.json.saved.includes('j1'));
});

test('admin stats + moderation; non-admin blocked', async () => {
  const admin = await login('admin@demo.dev', 'admin123');
  const seeker = await login('seeker@demo.dev', 'seeker123');
  assert.equal((await call(adminHandler, { token: seeker })).status, 403);
  const stats = await call(adminHandler, { token: admin });
  assert.equal(stats.status, 200); assert.ok(stats.json.stats.pending >= 1);
  const approved = await call(adminHandler, { method: 'PATCH', body: { jobId: 'j13', status: 'open' }, token: admin });
  assert.equal(approved.status, 200); assert.equal(approved.json.job.status, 'open');
});

test('companies list includes open role counts', async () => {
  const r = await call(companiesHandler, { url: '/api/companies' });
  assert.equal(r.status, 200); assert.equal(r.json.companies.length, 6);
  assert.ok(r.json.companies.every((c) => typeof c.openRoles === 'number'));
});
