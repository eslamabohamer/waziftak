// Outgoing mail for Waziftak (وظيفتك) (email verification, password reset).
//
// Delivery is real only when a provider is configured:
//   RESEND_API_KEY + MAIL_FROM  -> sent via the Resend HTTP API.
//   APP_URL                     -> public base URL used to build links
//                                  (falls back to the request's host).
// Without a provider the message is queued in hireloom.email_outbox with
// status 'queued-no-provider' and reported as NOT delivered — the API and
// UI never claim an email was sent when it was not. The outbox body holds
// the action link, so treat that table as sensitive; bodies are scrubbed
// once their token is used or superseded (see _tokens.js).
import { newId, query } from './_lib.js';

export const mailProviderConfigured = () =>
  Boolean(process.env.RESEND_API_KEY && process.env.MAIL_FROM);

let fetchImpl = null; // tests inject a fake Resend endpoint
export function __setMailFetchForTests(fn) { fetchImpl = fn; }

/** Public base URL for email links: APP_URL, else the request host. */
export function appUrl(req) {
  const configured = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').trim();
  if (!host) return '';
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim()
    || (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}

async function queue(to, subject, text, status, tokenId) {
  await query(
    `INSERT INTO hireloom.email_outbox (id, to_email, subject, body, status, token_id)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [newId('mail'), to, subject, text, status, tokenId || null]);
  // Status only — never the recipient link or token.
  console.log(`hireloom mail ${status}: "${subject}"`);
  return { delivered: false, status };
}

/**
 * Send one plain-text email. Returns { delivered, status } where status is
 * 'sent' | 'queued-no-provider' | 'queued-provider-error'. Provider failures
 * queue the message instead of losing it or pretending it went out.
 */
export async function sendMail({ to, subject, text, tokenId = null }) {
  if (!mailProviderConfigured()) {
    return queue(to, subject, text, 'queued-no-provider', tokenId);
  }
  try {
    const doFetch = fetchImpl || fetch;
    const res = await doFetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ from: process.env.MAIL_FROM, to: [to], subject, text }),
    });
    if (!res.ok) {
      console.error(`hireloom mail provider error: HTTP ${res.status}`);
      return queue(to, subject, text, 'queued-provider-error', tokenId);
    }
    console.log(`hireloom mail sent: "${subject}"`);
    return { delivered: true, status: 'sent' };
  } catch (err) {
    console.error('hireloom mail provider unreachable:', err?.code || err?.message || 'error');
    return queue(to, subject, text, 'queued-provider-error', tokenId);
  }
}
