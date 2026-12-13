import { authSecretMode, dbConfigured, ensureDb, query, send } from './_lib.js';
import { mailProviderConfigured } from './_mail.js';

// GET /api/health — database connectivity + aggregator source health,
// without leaking any secret/host. `sources` is the latest ingest run
// per source (browser-bot sites individually as browser-<site>), with
// the health snapshot the aggregator sent (status, consecutive failures,
// circuit breaker, last success) so a dead source is visible at a glance.
export default async function handler(req, res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  const base = {
    service: 'hireloom', schema: 'hireloom', brand: 'وظيفتك | Waziftak', developer: 'Eslam Abuhamer',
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
    let sources = [];
    try {
      const runs = await query(
        `SELECT DISTINCT ON (source) source, received, inserted, updated,
                expired, complete, health, created_at
         FROM hireloom.ingest_runs
         ORDER BY source, created_at DESC`);
      sources = runs.rows.map((run) => ({
        source: run.source,
        lastRunAt: run.created_at,
        received: Number(run.received), inserted: Number(run.inserted),
        updated: Number(run.updated), expired: Number(run.expired),
        complete: Boolean(run.complete),
        health: run.health || null,
        alert: run.health?.status === 'alert' || (run.health?.consecutiveFailures || 0) >= 3,
      })).sort((a, b) => String(b.lastRunAt).localeCompare(String(a.lastRunAt)));
    } catch { /* ingest_runs may not exist on a brand-new DB */ }
    return send(res, 200, {
      ok: true, database: 'connected', seeded: Boolean(row.seeded),
      counts: { jobs: Number(row.jobs), users: Number(row.users), companies: Number(row.companies) },
      sources,
      sourceAlerts: sources.filter((s) => s.alert).map((s) => s.source),
      ...base,
    });
  } catch {
    return send(res, 503, { ok: false, database: 'unreachable', ...base });
  }
}
