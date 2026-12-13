import { body, ensureDb, handle, mapNotification, query, requireAuth, send } from './_lib.js';

async function payload(userId) {
  const r = await query(
    `SELECT * FROM hireloom.notifications WHERE user_id = $1
     ORDER BY created_at DESC LIMIT 50`, [userId]);
  const notifications = r.rows.map(mapNotification);
  return { notifications, unread: notifications.filter((n) => !n.read).length };
}

// In-app notifications for the signed-in user (any role).
export default handle(async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  await ensureDb();

  if (req.method === 'GET') return send(res, 200, await payload(auth.id));

  if (req.method === 'PATCH') {
    const b = body(req);
    if (b.all) {
      await query(
        `UPDATE hireloom.notifications SET read_at = now()
         WHERE user_id = $1 AND read_at IS NULL`, [auth.id]);
    } else if (b.id) {
      const r = await query(
        `UPDATE hireloom.notifications SET read_at = now()
         WHERE id = $1 AND user_id = $2 RETURNING id`, [b.id, auth.id]);
      if (!r.rows.length) return send(res, 404, { error: 'notification not found' });
    } else {
      return send(res, 422, { error: 'id or all:true is required' });
    }
    return send(res, 200, await payload(auth.id));
  }

  if (req.method === 'DELETE') {
    const url = new URL(req.url, 'http://x');
    const id = url.searchParams.get('id') || body(req).id;
    const r = await query(
      'DELETE FROM hireloom.notifications WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, auth.id]);
    if (!r.rows.length) return send(res, 404, { error: 'notification not found' });
    return send(res, 200, await payload(auth.id));
  }

  return send(res, 405, { error: 'Method not allowed' });
});
