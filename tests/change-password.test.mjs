// Signed-in password change integration tests against a real PostgreSQL
// engine (PGlite), same harness as auth-email.test.mjs: current-password
// proof, validation, session revocation with a fresh token for the current
// session, and the login-shared rate limit.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { __setDbForTests, ensureDb, query } from '../server/handlers/_lib.js';
import {
  changePasswordHandler, forgotPasswordHandler, loginHandler, meHandler,
  registerHandler, resetPasswordHandler,
} from '../server/handlers/_auth-handlers.js';
import authDispatcher from '../server/handlers/auth-action.js';

delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.RESEND_API_KEY;
delete process.env.MAIL_FROM;
delete process.env.APP_URL;

function call(handler, { method = 'GET', url = '/', body, token } = {}) {
  return new Promise((resolve) => {
    const req = {
      method, url, body,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    };
    const res = {
      statusCode: 200, headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      end(payload) { resolve({ status: this.statusCode, json: JSON.parse(payload) }); },
    };
    handler(req, res);
  });
}

const register = (email, password = 'secret1') =>
  call(registerHandler, { method: 'POST', body: { name: 'Test Person', email, password, role: 'seeker', skills: [] } });
const login = (email, password) =>
  call(loginHandler, { method: 'POST', body: { email, password } });
const change = (token, currentPassword, newPassword) =>
  call(changePasswordHandler, { method: 'POST', token, body: { currentPassword, newPassword } });

before(async () => {
  const db = new PGlite();
  __setDbForTests(async (text, params = []) => {
    if (!params.length && text.includes(';')) { await db.exec(text); return { rows: [] }; }
    return db.query(text, params);
  });
  await ensureDb();
});

test('change password: unauthenticated and bogus tokens get 401, wrong method 405', async () => {
  const reg = await register('cp-guest@example.com');
  assert.equal((await change(undefined, 'secret1', 'newpass1')).status, 401);
  assert.equal((await change('not-a-real-token', 'secret1', 'newpass1')).status, 401);
  assert.equal((await call(changePasswordHandler, { method: 'GET', token: reg.json.token })).status, 405);
});

test('change password: wrong current, weak new, missing current and same-as-current are rejected', async () => {
  const reg = await register('cp-validate@example.com', 'oldpass1');
  const token = reg.json.token;
  const wrong = await change(token, 'wrongpass', 'newpass1');
  assert.equal(wrong.status, 401);
  assert.match(wrong.json.error, /current password is incorrect/i);
  const weak = await change(token, 'oldpass1', 'short');
  assert.equal(weak.status, 422);
  assert.match(weak.json.error, /at least 6 characters/);
  assert.equal((await change(token, '', 'newpass1')).status, 422, 'current password required');
  const same = await change(token, 'oldpass1', 'oldpass1');
  assert.equal(same.status, 422);
  assert.match(same.json.error, /different from your current/);
  // Nothing changed: old password and the original session still work.
  assert.equal((await login('cp-validate@example.com', 'oldpass1')).status, 200);
  assert.equal((await call(meHandler, { token })).status, 200);
});

test('change password: success revokes other sessions, fresh token keeps this one, old links die', async () => {
  const reg = await register('cp-success@example.com', 'oldpass1');
  const otherSession = await login('cp-success@example.com', 'oldpass1');
  assert.equal(otherSession.status, 200);
  // An outstanding reset link issued before the change must not survive it.
  await call(forgotPasswordHandler, { method: 'POST', body: { email: 'cp-success@example.com' } });
  const mail = await query(
    `SELECT body FROM hireloom.email_outbox WHERE to_email = $1
      ORDER BY created_at DESC, id DESC LIMIT 1`, ['cp-success@example.com']);
  const resetToken = mail.rows[0].body.match(/reset_token=([A-Za-z0-9_-]+)/)[1];

  const done = await change(reg.json.token, 'oldpass1', 'newpass1');
  assert.equal(done.status, 200);
  assert.equal(done.json.ok, true);
  assert.ok(done.json.token && done.json.token !== reg.json.token, 'fresh token returned');
  assert.equal(done.json.user.email, 'cp-success@example.com');

  assert.equal((await call(meHandler, { token: done.json.token })).status, 200,
    'current session stays signed in with the fresh token');
  assert.equal((await call(meHandler, { token: reg.json.token })).status, 401,
    'pre-change token revoked');
  assert.equal((await call(meHandler, { token: otherSession.json.token })).status, 401,
    'other session revoked');
  assert.equal((await change(reg.json.token, 'newpass1', 'another1')).status, 401,
    'revoked token cannot change the password again');
  assert.equal((await login('cp-success@example.com', 'oldpass1')).status, 401, 'old password rejected');
  assert.equal((await login('cp-success@example.com', 'newpass1')).status, 200, 'new password works');
  assert.equal(
    (await call(resetPasswordHandler, { method: 'POST', body: { token: resetToken, password: 'hijack1' } })).status,
    400, 'reset link issued before the change is invalidated');
  const notes = await query(
    `SELECT COUNT(*) AS n FROM hireloom.notifications n
       JOIN hireloom.users u ON u.id = n.user_id
      WHERE u.email = $1 AND n.type = 'security'`, ['cp-success@example.com']);
  assert.equal(Number(notes.rows[0].n), 1, 'security notification recorded');
});

test('change password: reachable through the /api/auth/change-password dispatcher', async () => {
  const reg = await register('cp-route@example.com', 'oldpass1');
  const done = await call(authDispatcher, {
    method: 'POST', url: '/api/auth/change-password', token: reg.json.token,
    body: { currentPassword: 'oldpass1', newPassword: 'newpass1' },
  });
  assert.equal(done.status, 200);
  assert.equal((await login('cp-route@example.com', 'newpass1')).status, 200);
});

test('change password: rate-limited like login after 10 failed current-password attempts', async () => {
  const reg = await register('cp-limited@example.com', 'oldpass1');
  for (let i = 0; i < 10; i++) {
    assert.equal((await change(reg.json.token, 'wrongpass', 'newpass1')).status, 401);
  }
  const blocked = await change(reg.json.token, 'oldpass1', 'newpass1');
  assert.equal(blocked.status, 429, 'even the correct current password is refused while limited');
  assert.equal((await login('cp-limited@example.com', 'oldpass1')).status, 429,
    'failures share the login_attempts budget, so login is limited too');
});
