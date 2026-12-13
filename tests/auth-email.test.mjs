// Email verification + password reset integration tests against a real
// PostgreSQL engine (PGlite), same harness as api.test.mjs. No live mail
// provider and no live Neon needed: without RESEND_API_KEY/MAIL_FROM the
// mailer must queue into email_outbox, which is also how tests read the
// action links a user would receive by email.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { __setDbForTests, ensureDb, query } from '../server/handlers/_lib.js';
import { __setMailFetchForTests, mailProviderConfigured } from '../server/handlers/_mail.js';
import { generateAuthToken, hashAuthToken } from '../server/handlers/_tokens.js';
import healthHandler from '../server/handlers/health.js';
import {
  forgotPasswordHandler as forgotHandler, loginHandler, meHandler,
  registerHandler, resendVerificationHandler as resendHandler,
  resetPasswordHandler as resetHandler, verifyEmailHandler as verifyHandler,
} from '../server/handlers/_auth-handlers.js';

process.env.SEED_ADMIN_PASSWORD = 'TestAdmin!123';
process.env.SEED_COMPANY_PASSWORD = 'TestCompany!123';
process.env.SEED_SEEKER_PASSWORD = 'TestSeeker!123';
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.RESEND_API_KEY;
delete process.env.MAIL_FROM;
delete process.env.APP_URL;

function call(handler, { method = 'GET', url = '/', body, token, headers = {} } = {}) {
  return new Promise((resolve) => {
    const req = {
      method, url, body,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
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

async function latestOutbox(email) {
  const r = await query(
    'SELECT * FROM hireloom.email_outbox WHERE to_email = $1 ORDER BY created_at DESC, id DESC LIMIT 1',
    [email]);
  return r.rows[0] || null;
}
const tokenFromBody = (body) => body.match(/(?:verify|reset)_token=([A-Za-z0-9_-]+)/)?.[1];

before(async () => {
  const db = new PGlite();
  __setDbForTests(async (text, params = []) => {
    if (!params.length && text.includes(';')) { await db.exec(text); return { rows: [] }; }
    return db.query(text, params);
  });
  await ensureDb();
});

test('token primitives: 32 random bytes, SHA-256 hash at rest', () => {
  const a = generateAuthToken();
  const b = generateAuthToken();
  assert.notEqual(a, b);
  assert.ok(Buffer.from(a, 'base64url').length >= 32);
  assert.equal(hashAuthToken(a), crypto.createHash('sha256').update(a).digest('hex'));
  assert.notEqual(hashAuthToken(a), a);
});

test('seeded/starter users are verified and can still sign in; health reports no mail provider', async () => {
  const health = await call(healthHandler, { url: '/api/health' });
  assert.equal(health.status, 200);
  assert.equal(health.json.mailProviderConfigured, false);
  assert.equal(mailProviderConfigured(), false);
  const r = await login('seeker@hireloom.app', 'TestSeeker!123');
  assert.equal(r.status, 200);
  assert.equal(r.json.user.emailVerified, true);
  const rows = await query(
    'SELECT COUNT(*) AS n FROM hireloom.users WHERE email_verified_at IS NULL');
  assert.equal(Number(rows.rows[0].n), 0, 'no pre-existing user left unverified');
});

test('register: unverified but not locked out, verification queued in outbox (no provider)', async () => {
  const r = await register('verify-me@example.com');
  assert.equal(r.status, 201);
  assert.equal(r.json.user.emailVerified, false);
  assert.equal(r.json.emailVerification.status, 'queued-no-provider');
  assert.equal(r.json.emailVerification.mailProviderConfigured, false);
  // Login still allowed while unverified (UI shows the resend banner).
  const relogin = await login('verify-me@example.com', 'secret1');
  assert.equal(relogin.status, 200);
  assert.equal(relogin.json.user.emailVerified, false);

  const mail = await latestOutbox('verify-me@example.com');
  assert.equal(mail.status, 'queued-no-provider');
  const token = tokenFromBody(mail.body);
  assert.ok(token, 'outbox body carries the verification link');
  const stored = await query(
    `SELECT t.* FROM hireloom.auth_tokens t JOIN hireloom.users u ON u.id = t.user_id
      WHERE u.email = $1 AND t.purpose = 'verify'`, ['verify-me@example.com']);
  assert.equal(stored.rows.length, 1);
  assert.equal(stored.rows[0].token_hash, hashAuthToken(token), 'only the hash is stored');
  assert.notEqual(stored.rows[0].token_hash, token);
  const ttlH = (new Date(stored.rows[0].expires_at) - Date.now()) / 3600000;
  assert.ok(ttlH > 23 && ttlH <= 24, `verify TTL ~24h, got ${ttlH}`);
});

test('verify: marks verified, single-use, outbox link scrubbed', async () => {
  const token = tokenFromBody((await latestOutbox('verify-me@example.com')).body);
  const ok = await call(verifyHandler, { method: 'POST', body: { token } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.emailVerified, true);
  const again = await call(verifyHandler, { method: 'POST', body: { token } });
  assert.equal(again.status, 400, 'second use rejected');
  assert.equal((await call(verifyHandler, { method: 'POST', body: { token: 'bogus-token-value-123456' } })).status, 400);
  const me = await login('verify-me@example.com', 'secret1');
  assert.equal(me.json.user.emailVerified, true);
  const mail = await latestOutbox('verify-me@example.com');
  assert.ok(!mail.body.includes(token), 'used link scrubbed from outbox');
});

test('resend: auth required, supersedes old link, already-verified is a no-op', async () => {
  assert.equal((await call(resendHandler, { method: 'POST' })).status, 401);
  const reg = await register('resend@example.com');
  const firstToken = tokenFromBody((await latestOutbox('resend@example.com')).body);
  const resent = await call(resendHandler, { method: 'POST', token: reg.json.token });
  assert.equal(resent.status, 200);
  assert.equal(resent.json.status, 'queued-no-provider');
  assert.match(resent.json.message, /not configured/);
  const secondToken = tokenFromBody((await latestOutbox('resend@example.com')).body);
  assert.notEqual(secondToken, firstToken);
  assert.equal((await call(verifyHandler, { method: 'POST', body: { token: firstToken } })).status, 400,
    'superseded link invalidated');
  assert.equal((await call(verifyHandler, { method: 'POST', body: { token: secondToken } })).status, 200);
  const noop = await call(resendHandler, { method: 'POST', token: reg.json.token });
  assert.equal(noop.json.alreadyVerified, true);
});

test('resend rate limit: 429 after 3 requests in an hour', async () => {
  const reg = await register('limited@example.com');
  for (let i = 0; i < 3; i++) {
    assert.equal((await call(resendHandler, { method: 'POST', token: reg.json.token })).status, 200);
  }
  assert.equal((await call(resendHandler, { method: 'POST', token: reg.json.token })).status, 429);
});

test('forgot password: enumeration-safe, reset changes password, revokes old sessions', async () => {
  const reg = await register('reset-me@example.com', 'oldpass1');
  const oldJwt = reg.json.token;
  const existing = await call(forgotHandler, { method: 'POST', body: { email: 'reset-me@example.com' } });
  const missing = await call(forgotHandler, { method: 'POST', body: { email: 'nobody-here@example.com' } });
  assert.equal(existing.status, 200);
  assert.deepEqual(missing, existing, 'identical response whether the account exists or not');
  assert.equal(existing.json.mailProviderConfigured, false);
  assert.equal(await latestOutbox('nobody-here@example.com'), null, 'no mail queued for unknown email');

  const mail = await latestOutbox('reset-me@example.com');
  assert.equal(mail.status, 'queued-no-provider');
  const token = tokenFromBody(mail.body);
  const stored = await query(
    `SELECT t.* FROM hireloom.auth_tokens t JOIN hireloom.users u ON u.id = t.user_id
      WHERE u.email = $1 AND t.purpose = 'reset'`, ['reset-me@example.com']);
  assert.equal(stored.rows[0].token_hash, hashAuthToken(token));
  const ttlH = (new Date(stored.rows[0].expires_at) - Date.now()) / 3600000;
  assert.ok(ttlH > 0.9 && ttlH <= 1, `reset TTL ~1h, got ${ttlH}`);

  // Weak password is rejected without burning the link.
  assert.equal((await call(resetHandler, { method: 'POST', body: { token, password: 'short' } })).status, 422);
  const done = await call(resetHandler, { method: 'POST', body: { token, password: 'newpass1' } });
  assert.equal(done.status, 200);
  assert.equal((await call(resetHandler, { method: 'POST', body: { token, password: 'another1' } })).status, 400,
    'reset token is single-use');
  assert.equal((await login('reset-me@example.com', 'oldpass1')).status, 401, 'old password rejected');
  const relogin = await login('reset-me@example.com', 'newpass1');
  assert.equal(relogin.status, 200, 'new password works');
  assert.equal(relogin.json.user.emailVerified, true, 'reset via emailed link verifies the address');
  // Session issued before the reset is revoked; the fresh one works.
  assert.equal((await call(meHandler, { token: oldJwt })).status, 401);
  assert.equal((await call(meHandler, { token: relogin.json.token })).status, 200);
});

test('expired tokens are rejected', async () => {
  await register('expired@example.com');
  const token = tokenFromBody((await latestOutbox('expired@example.com')).body);
  await query(
    `UPDATE hireloom.auth_tokens SET expires_at = now() - interval '1 minute'
      WHERE token_hash = $1`, [hashAuthToken(token)]);
  assert.equal((await call(verifyHandler, { method: 'POST', body: { token } })).status, 400);
  const me = await login('expired@example.com', 'secret1');
  assert.equal(me.json.user.emailVerified, false, 'expired link did not verify');
});

test('forgot password rate limit: same generic response, no further tokens issued', async () => {
  await register('flooded@example.com');
  let last;
  for (let i = 0; i < 5; i++) {
    last = await call(forgotHandler, { method: 'POST', body: { email: 'flooded@example.com' } });
    assert.equal(last.status, 200);
  }
  const tokens = await query(
    `SELECT COUNT(*) AS n FROM hireloom.auth_tokens t JOIN hireloom.users u ON u.id = t.user_id
      WHERE u.email = $1 AND t.purpose = 'reset'`, ['flooded@example.com']);
  assert.equal(Number(tokens.rows[0].n), 3, 'only 3 reset tokens issued per hour');
  const missing = await call(forgotHandler, { method: 'POST', body: { email: 'flooded-ghost@example.com' } });
  assert.deepEqual(missing.json, last.json, 'rate-limited response still enumeration-safe');
});

test('mail provider configured: sends via Resend API with APP_URL links, nothing queued', async () => {
  const sent = [];
  process.env.RESEND_API_KEY = 'test-key-not-real';
  process.env.MAIL_FROM = 'Hireloom <no-reply@example.com>';
  process.env.APP_URL = 'https://hireloom.example.com/';
  __setMailFetchForTests(async (url, opts) => {
    sent.push({ url, opts, payload: JSON.parse(opts.body) });
    return { ok: true, status: 200 };
  });
  try {
    assert.equal(mailProviderConfigured(), true);
    const health = await call(healthHandler, { url: '/api/health' });
    assert.equal(health.json.mailProviderConfigured, true);
    const reg = await register('provider@example.com');
    assert.equal(reg.json.emailVerification.status, 'sent');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, 'https://api.resend.com/emails');
    assert.equal(sent[0].opts.headers.authorization, 'Bearer test-key-not-real');
    assert.deepEqual(sent[0].payload.to, ['provider@example.com']);
    assert.match(sent[0].payload.text, /https:\/\/hireloom\.example\.com\/\?verify_token=[A-Za-z0-9_-]+/);
    assert.equal(await latestOutbox('provider@example.com'), null, 'sent mail is not queued');
    // The emailed token really verifies.
    const token = tokenFromBody(sent[0].payload.text);
    assert.equal((await call(verifyHandler, { method: 'POST', body: { token } })).status, 200);
  } finally {
    __setMailFetchForTests(null);
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
    delete process.env.APP_URL;
  }
});

test('mail provider failure: queued as provider-error, never claimed sent', async () => {
  process.env.RESEND_API_KEY = 'test-key-not-real';
  process.env.MAIL_FROM = 'Hireloom <no-reply@example.com>';
  __setMailFetchForTests(async () => ({ ok: false, status: 500 }));
  try {
    const reg = await register('provider-down@example.com');
    assert.equal(reg.status, 201, 'registration survives provider failure');
    assert.equal(reg.json.emailVerification.status, 'queued-provider-error');
    const mail = await latestOutbox('provider-down@example.com');
    assert.equal(mail.status, 'queued-provider-error');
    assert.ok(tokenFromBody(mail.body), 'queued message keeps the link for later delivery');
  } finally {
    __setMailFetchForTests(null);
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
  }
});
