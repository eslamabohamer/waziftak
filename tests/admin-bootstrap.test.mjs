// Regression tests for ADMIN_BOOTSTRAP_* account rotation.
//
// Production incident: the seeded administrator already existed as
// id='u-admin' with an old email. Setting ADMIN_BOOTSTRAP_EMAIL to a new
// address made bootstrapAdmin INSERT that same id with ON CONFLICT(email)
// only, so PostgreSQL raised a primary-key conflict, ensureDb rolled back,
// and every DB-backed endpoint returned 503 / Internal server error.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { __setDbForTests, ensureDb, query, verifyPassword } from '../server/handlers/_lib.js';
import { loginHandler } from '../server/handlers/_auth-handlers.js';

const OLD_ADMIN_EMAIL = 'admin@hireloom.app';
const NEW_ADMIN_EMAIL = 'admin@waziftak.app';
const BOOTSTRAP_PASSWORD = 'Bootstrap!Pass123';

process.env.SEED_ADMIN_PASSWORD = 'SeedAdmin!Pass123';
process.env.SEED_COMPANY_PASSWORD = 'SeedCompany!Pass123';
process.env.SEED_SEEKER_PASSWORD = 'SeedSeeker!Pass123';
delete process.env.ADMIN_BOOTSTRAP_EMAIL;
delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;

let queryFn;

function login(email, password) {
  return new Promise((resolve) => {
    const req = { method: 'POST', url: '/api/auth/login', body: { email, password }, headers: {} };
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      end(payload) { resolve({ status: this.statusCode, json: JSON.parse(payload) }); },
    };
    loginHandler(req, res);
  });
}

async function rerunEnsureDb() {
  // Re-registering the same injected DB resets ensureDb's ready promise,
  // simulating a fresh serverless instance after an env-var change.
  __setDbForTests(queryFn);
  await ensureDb();
}

before(async () => {
  const db = new PGlite();
  queryFn = async (text, params = []) => {
    if (!params.length && text.includes(';')) { await db.exec(text); return { rows: [] }; }
    return db.query(text, params);
  };
  __setDbForTests(queryFn);
  await ensureDb();
});

after(() => {
  delete process.env.ADMIN_BOOTSTRAP_EMAIL;
  delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
});

test('bootstrap rotates u-admin email in place instead of PK-conflicting', async () => {
  const beforeRows = await query(
    'SELECT id, email, role, token_version FROM hireloom.users WHERE id = $1', ['u-admin']);
  assert.equal(beforeRows.rows.length, 1);
  assert.equal(beforeRows.rows[0].email, OLD_ADMIN_EMAIL);
  const tokenVersionBefore = Number(beforeRows.rows[0].token_version);

  process.env.ADMIN_BOOTSTRAP_EMAIL = NEW_ADMIN_EMAIL;
  process.env.ADMIN_BOOTSTRAP_PASSWORD = BOOTSTRAP_PASSWORD;

  // This is the exact production failure mode: it must resolve, not throw.
  await rerunEnsureDb();

  const afterRows = await query(
    `SELECT id, email, role, password_hash, token_version, email_verified_at
       FROM hireloom.users WHERE id = 'u-admin' OR lower(email) = $1`, [NEW_ADMIN_EMAIL]);
  assert.equal(afterRows.rows.length, 1, 'exactly one bootstrap admin row');
  const admin = afterRows.rows[0];
  assert.equal(admin.id, 'u-admin', 'existing seeded admin row is reused');
  assert.equal(admin.email, NEW_ADMIN_EMAIL, 'email rotated to bootstrap address');
  assert.equal(admin.role, 'admin');
  assert.ok(admin.email_verified_at, 'bootstrap admin is verified');
  assert.equal(Number(admin.token_version), tokenVersionBefore + 1, 'old sessions invalidated');
  assert.equal(verifyPassword(BOOTSTRAP_PASSWORD, admin.password_hash), true);

  const oldLogin = await login(OLD_ADMIN_EMAIL, 'SeedAdmin!Pass123');
  assert.equal(oldLogin.status, 401, 'old admin email no longer signs in');

  const newLogin = await login(NEW_ADMIN_EMAIL, BOOTSTRAP_PASSWORD);
  assert.equal(newLogin.status, 200, 'new bootstrap admin can sign in');
  assert.equal(newLogin.json.user.role, 'admin');
  assert.equal(newLogin.json.user.email, NEW_ADMIN_EMAIL);

  // Idempotent on the next cold start with the same env fingerprint:
  // no second token_version bump and no duplicate row.
  await rerunEnsureDb();
  const again = await query(
    'SELECT email, token_version FROM hireloom.users WHERE id = $1', ['u-admin']);
  assert.equal(again.rows[0].email, NEW_ADMIN_EMAIL);
  assert.equal(Number(again.rows[0].token_version), tokenVersionBefore + 1);
});

test('bootstrap handles email owned by a different existing user', async () => {
  // A pre-existing non-seeded account owns the next bootstrap email while
  // u-admin still exists: promote the email owner, lock/demote u-admin,
  // and never abort ensureDb.
  const ownerEmail = 'owner-admin@example.com';
  const ownerPassword = 'OwnerBootstrap!123';
  await query(
    `INSERT INTO hireloom.users (id,name,email,password_hash,role,company_id,skills,email_verified_at)
     VALUES ('u-owner','Owner Admin',$1,'locked','seeker',NULL,'{}',now())`,
    [ownerEmail]);

  process.env.ADMIN_BOOTSTRAP_EMAIL = ownerEmail;
  process.env.ADMIN_BOOTSTRAP_PASSWORD = ownerPassword;
  await rerunEnsureDb();

  const owner = await query(
    'SELECT id, email, role, password_hash FROM hireloom.users WHERE lower(email) = $1', [ownerEmail]);
  assert.equal(owner.rows.length, 1);
  assert.equal(owner.rows[0].id, 'u-owner');
  assert.equal(owner.rows[0].role, 'admin');
  assert.equal(verifyPassword(ownerPassword, owner.rows[0].password_hash), true);

  const seeded = await query(
    'SELECT email, role, password_hash FROM hireloom.users WHERE id = $1', ['u-admin']);
  assert.equal(seeded.rows[0].role, 'seeker', 'stale seeded admin demoted');
  assert.equal(verifyPassword(BOOTSTRAP_PASSWORD, seeded.rows[0].password_hash), false,
    'stale seeded admin password locked');

  const ownerLogin = await login(ownerEmail, ownerPassword);
  assert.equal(ownerLogin.status, 200);
  assert.equal(ownerLogin.json.user.role, 'admin');
});
