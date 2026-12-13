// Behaviour events + tracking privacy controls.
//   POST   /api/events            record one event (signed-in, opt-out aware)
//   GET    /api/events            own recent events + tracking setting
//   PATCH  /api/events            { trackingEnabled: boolean }
//   DELETE /api/events            delete own event history
import { body, ensureDb, handle, newId, query, requireAuth, send } from './_lib.js';

const TYPES = ['view', 'save', 'unsave', 'apply', 'search', 'filter', 'source_click', 'follow', 'unfollow', 'dismiss'];

export default handle(async (req, res) => {
  await ensureDb();
  const auth = await requireAuth(req, res);
  if (!auth) return;

  if (req.method === 'POST') {
    const b = body(req);
    const type = String(b.type || '');
    if (!TYPES.includes(type)) return send(res, 422, { error: `type must be one of ${TYPES.join(', ')}` });
    const setting = await query('SELECT tracking_enabled FROM hireloom.users WHERE id=$1', [auth.id]);
    if (!setting.rows[0]?.tracking_enabled) {
      return send(res, 200, { ok: true, recorded: false, reason: 'tracking-disabled' });
    }
    // Only keep ids that exist, so FK constraints never leak as 500s.
    let jobId = null;
    let companyId = null;
    if (b.jobId) {
      const r = await query('SELECT id, company_id FROM hireloom.jobs WHERE id=$1', [String(b.jobId)]);
      if (r.rows.length) { jobId = r.rows[0].id; companyId = r.rows[0].company_id; }
    }
    if (!companyId && b.companyId) {
      const r = await query('SELECT id FROM hireloom.companies WHERE id=$1', [String(b.companyId)]);
      if (r.rows.length) companyId = r.rows[0].id;
    }
    const meta = b.meta && typeof b.meta === 'object' && !Array.isArray(b.meta)
      ? JSON.stringify(b.meta).slice(0, 2000) : '{}';
    await query(
      `INSERT INTO hireloom.user_events (id, user_id, type, job_id, company_id, query, meta)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
      [newId('ev'), auth.id, type, jobId, companyId, String(b.query || '').slice(0, 200), meta]);
    // Keep history bounded per user.
    await query(
      `DELETE FROM hireloom.user_events WHERE user_id=$1 AND id NOT IN
         (SELECT id FROM hireloom.user_events WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1000)`,
      [auth.id]);
    return send(res, 201, { ok: true, recorded: true });
  }

  if (req.method === 'GET') {
    const setting = await query('SELECT tracking_enabled FROM hireloom.users WHERE id=$1', [auth.id]);
    const r = await query(
      `SELECT e.id, e.type, e.job_id, e.company_id, e.query, e.meta, e.created_at,
              j.title AS job_title, j.category AS job_category, j.skills AS job_skills,
              j.location AS job_location, j.remote AS job_remote, j.company_id AS job_company_id,
              c.name AS company_name
       FROM hireloom.user_events e
       LEFT JOIN hireloom.jobs j ON j.id = e.job_id
       LEFT JOIN hireloom.companies c ON c.id = e.company_id
       WHERE e.user_id=$1 ORDER BY e.created_at DESC LIMIT 300`, [auth.id]);
    return send(res, 200, {
      trackingEnabled: Boolean(setting.rows[0]?.tracking_enabled),
      events: r.rows.map((e) => ({
        id: e.id, type: e.type, jobId: e.job_id, companyId: e.company_id,
        query: e.query, meta: e.meta, createdAt: e.created_at,
        jobTitle: e.job_title, jobCategory: e.job_category, jobSkills: e.job_skills || [],
        jobLocation: e.job_location, jobRemote: e.job_remote,
        jobCompanyId: e.job_company_id, companyName: e.company_name,
      })),
    });
  }

  if (req.method === 'PATCH') {
    const b = body(req);
    if (typeof b.trackingEnabled !== 'boolean') {
      return send(res, 422, { error: 'trackingEnabled boolean is required' });
    }
    await query('UPDATE hireloom.users SET tracking_enabled=$2 WHERE id=$1', [auth.id, b.trackingEnabled]);
    return send(res, 200, { ok: true, trackingEnabled: b.trackingEnabled });
  }

  if (req.method === 'DELETE') {
    const r = await query('DELETE FROM hireloom.user_events WHERE user_id=$1 RETURNING id', [auth.id]);
    return send(res, 200, { ok: true, deleted: r.rows.length });
  }

  return send(res, 405, { error: 'Method not allowed' });
});
