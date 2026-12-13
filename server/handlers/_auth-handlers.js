// Waziftak (وظيفتك) auth endpoint handlers, consolidated into one underscore module
// so Vercel counts a single serverless function for all of /api/auth/*
// (Hobby plan limit: 12 functions per deployment). The public URLs are
// unchanged: api/auth/[action].js dispatches /api/auth/<action> here.
// Each handler keeps its original method checks, status codes and
// request/response shapes.
import crypto from 'node:crypto';
import {
  EMAIL_RE, body, cleanSkills, ensureDb, getUserRow, handle, hashPassword,
  mapUser, newId, notify, query, requestIp, requireAuth, send, signToken,
  slugify, verifyPassword,
} from './_lib.js';
import { mailProviderConfigured } from './_mail.js';
import {
  checkEmailRequestLimit, consumeAuthToken, invalidateAuthTokens,
  issueAuthToken,
} from './_tokens.js';


// ----- /api/auth/login -----
export const loginHandler = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  await ensureDb();
  const { email, password } = body(req);
  const cleanEmail = String(email || '').trim().toLowerCase();
  // Brute-force guard: 10 failed attempts per email in 15 minutes -> 429.
  const attempts = await query(
    `SELECT COUNT(*) AS n FROM hireloom.login_attempts
     WHERE email = $1 AND created_at > now() - interval '15 minutes'`, [cleanEmail]);
  if (Number(attempts.rows[0].n) >= 10) {
    return send(res, 429, { error: 'Too many failed sign-in attempts. Try again in 15 minutes.' });
  }
  const r = await query(
    `SELECT u.*, c.name AS company_name FROM hireloom.users u
     LEFT JOIN hireloom.companies c ON c.id = u.company_id
     WHERE u.email = $1`, [cleanEmail]);
  const row = r.rows[0];
  if (!row || !verifyPassword(password || '', row.password_hash)) {
    const ip = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
    await query('INSERT INTO hireloom.login_attempts (id, email, ip) VALUES ($1,$2,$3)',
      [newId('la'), cleanEmail, ip]);
    return send(res, 401, { error: 'Invalid email or password' });
  }
  await query('DELETE FROM hireloom.login_attempts WHERE email = $1', [cleanEmail]);
  const user = mapUser(row);
  return send(res, 200, { token: signToken(user), user });
});


// ----- /api/auth/logout -----
// JWT logout: the client discards its token. Requires a valid (not revoked)
// token so the endpoint also acts as a session check. Password reset revokes
// all sessions server-side via users.token_version (see _lib.js).
export const logoutHandler = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const user = await requireAuth(req, res);
  if (!user) return;
  return send(res, 200, { ok: true, message: 'Signed out. Discard the token client-side.' });
});


// ----- /api/auth/me -----
// GET /api/auth/me — current user from the database.
// PATCH /api/auth/me — update own profile (name, skills).
export const meHandler = handle(async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  await ensureDb();
  if (req.method === 'GET') {
    const row = await getUserRow(auth.id);
    if (!row) return send(res, 401, { error: 'Account no longer exists.' });
    return send(res, 200, { user: mapUser(row) });
  }
  if (req.method === 'PATCH') {
    const b = body(req);
    const sets = [];
    const params = [];
    if (b.name !== undefined) {
      if (String(b.name).trim().length < 2) return send(res, 422, { error: 'name is required' });
      params.push(String(b.name).trim()); sets.push(`name = $${params.length}`);
    }
    if (b.skills !== undefined) {
      params.push(cleanSkills(b.skills)); sets.push(`skills = $${params.length}`);
    }
    for (const field of ['headline', 'location', 'website']) {
      if (b[field] !== undefined) {
        const value = String(b[field]).trim().slice(0, 200);
        if (field === 'website' && value && !/^https?:\/\//i.test(value)) {
          return send(res, 422, { error: 'website must start with http:// or https://' });
        }
        params.push(value); sets.push(`${field} = $${params.length}`);
      }
    }
    if (!sets.length) return send(res, 422, { error: 'nothing to update (name, skills, headline, location, website)' });
    params.push(auth.id);
    await query(`UPDATE hireloom.users SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
    const row = await getUserRow(auth.id);
    return send(res, 200, { user: mapUser(row) });
  }
  return send(res, 405, { error: 'Method not allowed' });
});


// ----- /api/auth/register -----
const HUES = ['#0c2b2e', '#7a2e0e', '#14532d', '#3b2a6d', '#1d4e2e', '#8a5a00', '#7c2d4e', '#1e3a5f'];

export const registerHandler = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  await ensureDb();
  const { name, email, password, role, company, skills } = body(req);
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!name || String(name).trim().length < 2) return send(res, 422, { error: 'name is required' });
  if (!EMAIL_RE.test(cleanEmail)) return send(res, 422, { error: 'valid email is required' });
  if (!password || String(password).length < 6) return send(res, 422, { error: 'password must be at least 6 characters' });
  if (!['seeker', 'company'].includes(role)) return send(res, 422, { error: "role must be 'seeker' or 'company' (admins are seeded)" });

  const existing = await query('SELECT id FROM hireloom.users WHERE email = $1', [cleanEmail]);
  if (existing.rows.length) return send(res, 409, { error: 'email already registered' });

  let companyId = null;
  let companyName = null;
  if (role === 'company') {
    companyName = String(company || '').trim() || String(name).trim();
    // A fresh company row per registration: claiming an existing company's
    // name never grants access to that company's jobs.
    companyId = `${slugify(companyName)}-${crypto.randomBytes(3).toString('hex')}`;
    const hue = HUES[crypto.createHash('sha256').update(companyName).digest()[0] % HUES.length];
    await query(
      `INSERT INTO hireloom.companies (id, name, hue) VALUES ($1, $2, $3)`,
      [companyId, companyName, hue]);
  }

  const id = newId('u');
  const r = await query(
    `INSERT INTO hireloom.users (id, name, email, password_hash, role, company_id, skills)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [id, String(name).trim(), cleanEmail, hashPassword(password), role, companyId,
      role === 'seeker' ? cleanSkills(skills) : []]);
  const user = mapUser({ ...r.rows[0], company_name: companyName });
  // New accounts start unverified and get a verification link by email.
  // Sign-in is not blocked meanwhile (the UI shows a resend banner), and a
  // mail hiccup must not fail registration — resend stays available.
  let verification = { status: 'failed', mailProviderConfigured: false };
  try {
    verification = await issueAuthToken(r.rows[0], 'verify', req);
  } catch (err) {
    console.error('hireloom verification issue failed', err?.code || err?.message || 'error');
  }
  return send(res, 201, {
    token: signToken(user),
    user,
    emailVerification: {
      status: verification.status,
      mailProviderConfigured: verification.mailProviderConfigured,
    },
  });
});


// ----- /api/auth/forgot-password -----
// POST /api/auth/forgot-password — request a password-reset link.
// Enumeration-safe: the response is identical whether or not the email has
// an account (and when rate-limited, the link is silently not issued).
export const forgotPasswordHandler = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  await ensureDb();
  const email = String(body(req).email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return send(res, 422, { error: 'valid email is required' });

  const allowed = await checkEmailRequestLimit({ email, ip: requestIp(req), purpose: 'reset' });
  if (allowed) {
    const r = await query('SELECT id, name, email FROM hireloom.users WHERE email = $1', [email]);
    if (r.rows.length) {
      try {
        await issueAuthToken(r.rows[0], 'reset', req);
      } catch (err) {
        // Never leak account existence through a mail/token failure.
        console.error('hireloom reset issue failed', err?.code || err?.message || 'error');
      }
    }
  }
  return send(res, 200, {
    ok: true,
    mailProviderConfigured: mailProviderConfigured(),
    message: 'If an account exists for that email, password reset instructions are on their way.',
  });
});


// ----- /api/auth/reset-password -----
// POST /api/auth/reset-password — set a new password with a reset token.
// The token is single-use and expires after 1 hour. A successful reset
// bumps token_version, revoking every JWT issued before it, and proves
// mailbox ownership, so the address counts as verified afterwards.
export const resetPasswordHandler = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  await ensureDb();
  const { token, password } = body(req);
  // Validate before consuming so a weak password does not burn the link.
  if (!password || String(password).length < 6) {
    return send(res, 422, { error: 'password must be at least 6 characters' });
  }
  const userId = await consumeAuthToken(token, 'reset');
  if (!userId) {
    return send(res, 400, { error: 'This password reset link is invalid or has expired. Request a new one.' });
  }
  const r = await query(
    `UPDATE hireloom.users
        SET password_hash = $1, token_version = token_version + 1,
            email_verified_at = COALESCE(email_verified_at, now())
      WHERE id = $2 RETURNING email`,
    [hashPassword(password), userId]);
  await invalidateAuthTokens(userId);
  if (r.rows.length) {
    await query('DELETE FROM hireloom.login_attempts WHERE email = $1', [r.rows[0].email]);
  }
  return send(res, 200, {
    ok: true,
    message: 'Password updated. Sign in with your new password — earlier sessions have been signed out.',
  });
});


// ----- /api/auth/verify-email -----
// POST /api/auth/verify-email — confirm an address with a verification
// token (single-use, 24h expiry). No session needed: the link is the proof.
export const verifyEmailHandler = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  await ensureDb();
  const userId = await consumeAuthToken(body(req).token, 'verify');
  if (!userId) {
    return send(res, 400, { error: 'This verification link is invalid or has expired. Sign in and request a new one.' });
  }
  const r = await query(
    `UPDATE hireloom.users SET email_verified_at = COALESCE(email_verified_at, now())
      WHERE id = $1 RETURNING email, email_verified_at`, [userId]);
  return send(res, 200, {
    ok: true,
    emailVerified: true,
    email: r.rows[0]?.email || null,
    message: 'Email address verified. Thanks!',
  });
});


// ----- /api/auth/resend-verification -----
// POST /api/auth/resend-verification — signed-in users only. Issues a fresh
// verification link (superseding earlier ones), rate-limited per email/IP.
// Honest about delivery: 'queued-no-provider' means no mail provider is
// configured and the message is waiting in the outbox, not in an inbox.
export const resendVerificationHandler = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const auth = await requireAuth(req, res);
  if (!auth) return;
  await ensureDb();
  const row = await getUserRow(auth.id);
  if (!row) return send(res, 401, { error: 'Account no longer exists.' });
  if (row.email_verified_at) {
    return send(res, 200, { ok: true, alreadyVerified: true, emailVerified: true, message: 'Your email address is already verified.' });
  }
  const allowed = await checkEmailRequestLimit({ email: row.email, ip: requestIp(req), purpose: 'verify' });
  if (!allowed) {
    return send(res, 429, { error: 'Too many verification requests. Try again in an hour.' });
  }
  const result = await issueAuthToken(row, 'verify', req);
  return send(res, 200, {
    ok: true,
    alreadyVerified: false,
    emailVerified: false,
    status: result.status,
    mailProviderConfigured: result.mailProviderConfigured,
    message: result.delivered
      ? `Verification email sent to ${row.email}.`
      : 'Email delivery is not configured on this deployment yet, so the verification message was queued on the server instead of sent.',
  });
});


// ----- /api/auth/change-password -----
// POST /api/auth/change-password — signed-in password change. The current
// password must be proven (scrypt verify) even with a valid session, so a
// stolen JWT alone cannot lock the owner out. Failed current-password
// attempts share the login rate limit (10 failures per email in 15 minutes
// -> 429, recorded in login_attempts so they also slow credential stuffing
// against /login). On success token_version is bumped — revoking every
// other session and any outstanding email links — and a fresh token for
// THIS session is returned so the user is not signed out here.
export const changePasswordHandler = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const auth = await requireAuth(req, res);
  if (!auth) return;
  await ensureDb();
  const { currentPassword, newPassword } = body(req);
  // Same validation as registration, checked before any credential work so
  // a weak new password never consumes rate-limit budget.
  if (!newPassword || String(newPassword).length < 6) {
    return send(res, 422, { error: 'new password must be at least 6 characters' });
  }
  if (!currentPassword) {
    return send(res, 422, { error: 'current password is required' });
  }
  const attempts = await query(
    `SELECT COUNT(*) AS n FROM hireloom.login_attempts
     WHERE email = $1 AND created_at > now() - interval '15 minutes'`, [auth.email]);
  if (Number(attempts.rows[0].n) >= 10) {
    return send(res, 429, { error: 'Too many failed attempts. Try again in 15 minutes.' });
  }
  const row = await getUserRow(auth.id);
  if (!row) return send(res, 401, { error: 'Account no longer exists.' });
  if (!verifyPassword(currentPassword, row.password_hash)) {
    await query('INSERT INTO hireloom.login_attempts (id, email, ip) VALUES ($1,$2,$3)',
      [newId('la'), auth.email, requestIp(req)]);
    return send(res, 401, { error: 'Current password is incorrect.' });
  }
  if (String(newPassword) === String(currentPassword)) {
    return send(res, 422, { error: 'new password must be different from your current password' });
  }
  // Compare-and-swap on token_version: if another session changed the
  // password (or a reset landed) since this request authenticated, this
  // session is already revoked and must not overwrite the newer password.
  const updated = await query(
    `UPDATE hireloom.users
        SET password_hash = $1, token_version = token_version + 1
      WHERE id = $2 AND token_version = $3 RETURNING id`,
    [hashPassword(newPassword), auth.id, auth.tokenVersion]);
  if (!updated.rows.length) {
    return send(res, 409, { error: 'Your session is no longer valid. Sign in again.' });
  }
  await invalidateAuthTokens(auth.id);
  await query('DELETE FROM hireloom.login_attempts WHERE email = $1', [auth.email]);
  await notify(auth.id, 'security', 'Password changed',
    'Your Waziftak (وظيفتك) password was changed. Every other session has been signed out.');
  const fresh = await getUserRow(auth.id);
  const user = mapUser(fresh);
  return send(res, 200, {
    ok: true,
    token: signToken(user),
    user,
    message: 'Password changed. Every other session has been signed out; this one stays signed in.',
  });
});
