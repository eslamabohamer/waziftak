import {
  authUserChecked, body, ensureDb, handle, mapCompany, query, requireAuth, send,
} from './_lib.js';

// Companies + company follows (LinkedIn-style company alerts), kept in this
// one function to stay within Vercel Hobby's 12-function limit:
//   GET    /api/companies                  list (open roles, follower count,
//                                          `following` for the signed-in viewer)
//   GET    /api/companies?following=me     companies the signed-in user follows
//   POST   /api/companies {companyId}      follow (idempotent)
//   DELETE /api/companies?companyId=<id>   unfollow (idempotent)
// Any signed-in role may follow, except a company following itself (403).
// Followers get an in-app notification when the company publishes a new job
// (or reopens one) — see api/jobs.js.

const COMPANY_SELECT = `
  SELECT c.*,
    (SELECT COUNT(*) FROM hireloom.jobs j
      WHERE j.company_id = c.id AND j.status = 'open') AS open_roles,
    (SELECT COUNT(*) FROM hireloom.company_follows f
      WHERE f.company_id = c.id) AS followers,
    EXISTS (SELECT 1 FROM hireloom.company_follows f
      WHERE f.company_id = c.id AND f.user_id = $1) AS following
  FROM hireloom.companies c`;

async function fetchCompany(companyId, viewerId) {
  const r = await query(`${COMPANY_SELECT} WHERE c.id = $2`, [viewerId, companyId]);
  return r.rows[0] ? mapCompany(r.rows[0]) : null;
}

/** The signed-in user's followed companies, most recently followed first. */
async function followsPayload(userId) {
  const r = await query(
    `SELECT c.*,
       (SELECT COUNT(*) FROM hireloom.jobs j
         WHERE j.company_id = c.id AND j.status = 'open') AS open_roles,
       (SELECT COUNT(*) FROM hireloom.company_follows f
         WHERE f.company_id = c.id) AS followers,
       true AS following, mine.created_at AS followed_at
     FROM hireloom.company_follows mine
     JOIN hireloom.companies c ON c.id = mine.company_id
     WHERE mine.user_id = $1
     ORDER BY mine.created_at DESC, c.name ASC`, [userId]);
  const companies = r.rows.map(mapCompany);
  return { following: companies.map((c) => c.id), companies };
}

export default handle(async (req, res) => {
  if (req.method === 'GET') {
    await ensureDb();
    const url = new URL(req.url, 'http://x');
    if (url.searchParams.get('following') === 'me') {
      const auth = await requireAuth(req, res, 'followCompany'); // guest 401
      if (!auth) return;
      return send(res, 200, await followsPayload(auth.id));
    }
    const viewer = await authUserChecked(req); // null for guests: following=false
    const r = await query(
      `${COMPANY_SELECT} ORDER BY open_roles DESC, c.name ASC`, [viewer?.id || null]);
    return send(res, 200, { companies: r.rows.map(mapCompany) });
  }

  if (req.method === 'POST' || req.method === 'DELETE') {
    const auth = await requireAuth(req, res, 'followCompany'); // guest 401
    if (!auth) return;
    await ensureDb();
    const url = new URL(req.url, 'http://x');
    const companyId = String(
      body(req).companyId || url.searchParams.get('companyId') || '').trim();
    if (!companyId) return send(res, 422, { error: 'companyId is required' });
    const exists = await query('SELECT id FROM hireloom.companies WHERE id = $1', [companyId]);
    if (!exists.rows.length) return send(res, 404, { error: 'company not found' });
    if (req.method === 'POST') {
      if (auth.companyId && auth.companyId === companyId) {
        return send(res, 403, { error: 'You cannot follow your own company.' });
      }
      // Idempotent: following twice keeps one row (PK user_id + company_id).
      await query(
        `INSERT INTO hireloom.company_follows (user_id, company_id) VALUES ($1, $2)
         ON CONFLICT (user_id, company_id) DO NOTHING`, [auth.id, companyId]);
    } else {
      // Idempotent: unfollowing a company you do not follow is a no-op.
      await query(
        'DELETE FROM hireloom.company_follows WHERE user_id = $1 AND company_id = $2',
        [auth.id, companyId]);
    }
    return send(res, 200, {
      company: await fetchCompany(companyId, auth.id),
      ...(await followsPayload(auth.id)),
    });
  }

  return send(res, 405, { error: 'Method not allowed' });
});
