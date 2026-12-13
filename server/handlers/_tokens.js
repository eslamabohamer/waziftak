// Single-use email tokens: address verification (24h) and password reset
// (1h). Tokens are 32 random bytes; only their SHA-256 hash is stored in
// hireloom.auth_tokens, so a database leak does not hand out usable links.
// Issuing a token invalidates every earlier unused token of the same
// purpose for that user, and consuming one is an atomic single-use update.
import crypto from 'node:crypto';
import { newId, query } from './_lib.js';
import { appUrl, mailProviderConfigured, sendMail } from './_mail.js';

export const TOKEN_TTL_MS = { verify: 24 * 3600 * 1000, reset: 3600 * 1000 };

export const hashAuthToken = (token) =>
  crypto.createHash('sha256').update(String(token)).digest('hex');

export const generateAuthToken = () => crypto.randomBytes(32).toString('base64url');

/** Remove action links from queued mail whose token can no longer be used. */
async function scrubOutbox(tokenIds) {
  const ids = (tokenIds || []).filter(Boolean);
  if (!ids.length) return;
  try {
    await query(
      `UPDATE hireloom.email_outbox
          SET body = '[link removed: token used or superseded]'
        WHERE token_id = ANY($1::text[]) AND body NOT LIKE '[link removed%'`, [ids]);
  } catch { /* scrubbing must not break the auth flow */ }
}

/** Invalidate every unused token for a user (optionally one purpose). */
export async function invalidateAuthTokens(userId, purpose = null) {
  const r = purpose
    ? await query(
      `UPDATE hireloom.auth_tokens SET used_at = now()
        WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL RETURNING id`,
      [userId, purpose])
    : await query(
      `UPDATE hireloom.auth_tokens SET used_at = now()
        WHERE user_id = $1 AND used_at IS NULL RETURNING id`, [userId]);
  await scrubOutbox(r.rows.map((row) => row.id));
  return r.rows.length;
}

/**
 * Issue a token and email its link. Returns mail status only — the plaintext
 * token is never returned to API callers, it travels in the email/outbox.
 */
export async function issueAuthToken(user, purpose, req) {
  await invalidateAuthTokens(user.id, purpose);
  const token = generateAuthToken();
  const id = newId('tok');
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS[purpose]);
  await query(
    `INSERT INTO hireloom.auth_tokens (id, user_id, purpose, token_hash, expires_at)
     VALUES ($1,$2,$3,$4,$5)`,
    [id, user.id, purpose, hashAuthToken(token), expiresAt.toISOString()]);
  const param = purpose === 'verify' ? 'verify_token' : 'reset_token';
  const link = `${appUrl(req)}/?${param}=${encodeURIComponent(token)}`;
  const name = user.name ? `Hi ${user.name},` : 'Hi,';
  const mail = purpose === 'verify'
    ? {
      subject: 'Verify your Waziftak (وظيفتك) email address',
      text: `${name}\n\nConfirm this email address for your Waziftak (وظيفتك) account:\n${link}\n\n`
        + 'The link expires in 24 hours and can be used once. '
        + 'If you did not create a Waziftak account, you can ignore this message.\n\nDeveloped by Eslam Abuhamer · تطوير: إسلام أبو حمر',
    }
    : {
      subject: 'Reset your Waziftak (وظيفتك) password',
      text: `${name}\n\nReset your Waziftak (وظيفتك) password:\n${link}\n\n`
        + 'The link expires in 1 hour and can be used once. '
        + 'If you did not request this, you can ignore this message — your password stays unchanged.',
    };
  const result = await sendMail({ to: user.email, ...mail, tokenId: id });
  return { ...result, mailProviderConfigured: mailProviderConfigured(), expiresAt: expiresAt.toISOString() };
}

/**
 * Atomically consume a token: succeeds exactly once, only before expiry.
 * Returns the owning user_id, or null for unknown/expired/used tokens
 * (callers answer all three identically).
 */
export async function consumeAuthToken(token, purpose) {
  if (!token || String(token).length < 20) return null;
  const r = await query(
    `UPDATE hireloom.auth_tokens SET used_at = now()
      WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
      RETURNING id, user_id`,
    [hashAuthToken(token), purpose]);
  if (!r.rows.length) return null;
  await scrubOutbox([r.rows[0].id]);
  return r.rows[0].user_id;
}

/**
 * Rate limit for token-issuing requests: max 3 per email and 10 per IP per
 * hour and purpose. Attempts are recorded for existing and non-existing
 * emails alike, so the limiter itself cannot be used to enumerate accounts.
 * Returns true when the request may proceed.
 */
export async function checkEmailRequestLimit({ email, ip, purpose }) {
  const counts = await query(
    `SELECT
       (SELECT COUNT(*) FROM hireloom.auth_email_requests
         WHERE purpose = $1 AND email = $2 AND created_at > now() - interval '1 hour') AS by_email,
       (SELECT COUNT(*) FROM hireloom.auth_email_requests
         WHERE purpose = $1 AND ip = $3 AND $3 <> '' AND created_at > now() - interval '1 hour') AS by_ip`,
    [purpose, email, ip || '']);
  if (Number(counts.rows[0].by_email) >= 3 || Number(counts.rows[0].by_ip) >= 10) return false;
  await query(
    'INSERT INTO hireloom.auth_email_requests (id, email, ip, purpose) VALUES ($1,$2,$3,$4)',
    [newId('aer'), email, ip || '', purpose]);
  return true;
}
