import { authSecretMode, dbConfigured, ensureDb, query, send } from './_lib.js';
import { mailProviderConfigured } from './_mail.js';

// GET /api/health — database connectivity without leaking any secret/host.
export default async function handler(req, res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  const base = {
    service: 'hireloom', schema: 'hireloom',
    authSecret: authSecretMode(), mailProviderConfigured: mailProviderConfigured(),
    time: new Date().toISOString(),
  };
  if (!dbConfigured()) {
    return send(res, 503, { ok: false, database: 'not_configured', ...base });
  }
  try {
    await ensureDb();
    const r = await query(
      `SELECT (SELECT COUNT(*) FROM hireloom.jobs) AS jobs,
              (SELECT COUNT(*) FROM hireloom.users) AS users,
              (SELECT COUNT(*) FROM hireloom.companies) AS companies,
              EXISTS (SELECT 1 FROM hireloom.meta WHERE key='seed_v1') AS seeded`);
    const row = r.rows[0];
    return send(res, 200, {
      ok: true, database: 'connected', seeded: Boolean(row.seeded),
      counts: { jobs: Number(row.jobs), users: Number(row.users), companies: Number(row.companies) },
      ...base,
    });
  } catch {
    return send(res, 503, { ok: false, database: 'unreachable', ...base });
  }
}
