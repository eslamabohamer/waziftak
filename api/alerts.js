import { body, ensureDb, handle, newId, query, requireAuth, send } from './_lib.js';

const mapAlert = (r) => ({
  id: r.id, keyword: r.keyword, category: r.category, location: r.location,
  remoteOnly: r.remote_only, email: r.email, createdAt: r.created_at,
});

async function listAlerts(auth) {
  const r = await query(
    `SELECT a.*, u.email FROM hireloom.job_alerts a
     JOIN hireloom.users u ON u.id = a.user_id
     WHERE a.user_id = $1 ORDER BY a.created_at DESC`, [auth.id]);
  return r.rows.map(mapAlert);
}

export default handle(async (req, res) => {
  const auth = await requireAuth(req, res, 'alert'); // seeker only
  if (!auth) return;
  await ensureDb();

  if (req.method === 'GET') return send(res, 200, { alerts: await listAlerts(auth) });

  if (req.method === 'POST') {
    const b = body(req);
    const keyword = String(b.keyword || '').trim();
    if (!keyword) return send(res, 422, { error: 'keyword is required' });
    const id = newId('al');
    await query(
      `INSERT INTO hireloom.job_alerts (id, user_id, keyword, category, location, remote_only)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, auth.id, keyword.slice(0, 80), String(b.category || 'All'), String(b.location || 'All'),
        Boolean(b.remoteOnly)]);
    return send(res, 201, { alerts: await listAlerts(auth) });
  }

  if (req.method === 'DELETE') {
    const url = new URL(req.url, 'http://x');
    const id = url.searchParams.get('id') || body(req).id;
    const r = await query(
      'DELETE FROM hireloom.job_alerts WHERE id = $1 AND user_id = $2 RETURNING id', [id, auth.id]);
    if (!r.rows.length) return send(res, 404, { error: 'alert not found' });
    return send(res, 200, { alerts: await listAlerts(auth) });
  }

  return send(res, 405, { error: 'Method not allowed' });
});
