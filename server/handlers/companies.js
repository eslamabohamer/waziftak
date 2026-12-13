import {
  authUserChecked, body, ensureDb, handle, mapCompany, placeholderCompanySql,
  query, requireAuth, send,
} from './_lib.js';

// Companies + company follows (LinkedIn-style company alerts), kept in this
// one function to stay within Vercel Hobby's 12-function limit:
//   GET    /api/companies?q=&limit=&offset= searchable, paginated list
//                                          (open roles, follower count,
//                                          `following` for the signed-in viewer)
//   GET    /api/companies?id=<id>          one company (404 when absent)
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
    const id = String(url.searchParams.get('id') || '').trim();
    if (id) {
      const company = await fetchCompany(id, viewer?.id || null);
      if (!company) return send(res, 404, { error: 'company not found' });
      return send(res, 200, { company, companies: [company], total: 1, count: 1,
        limit: 1, offset: 0, page: 1, pages: 1 });
    }
    const q = String(url.searchParams.get('q') || '').trim().slice(0, 120);
    const limit = Math.min(500, Math.max(1,
      Math.floor(Number(url.searchParams.get('limit') || 100) || 100)));
    const requestedPage = Math.max(1,
      Math.floor(Number(url.searchParams.get('page') || 1) || 1));
    const offset = url.searchParams.has('offset')
      ? Math.max(0, Math.floor(Number(url.searchParams.get('offset') || 0) || 0))
      : (requestedPage - 1) * limit;
    // Directory lists real companies only: aggregator placeholder buckets
    // ("Jobspresso listing", "Company hidden", …) are excluded from the
    // list and its total (direct ?id= lookup above still resolves them).
    const notPlaceholder = `NOT ${placeholderCompanySql('c')}`;
    const where = q
      ? `WHERE ${notPlaceholder} AND (c.name ILIKE '%' || $2 || '%'
           OR c.industry ILIKE '%' || $2 || '%' OR c.hq ILIKE '%' || $2 || '%')`
      : `WHERE ${notPlaceholder}`;
    const countWhere = q
      ? `WHERE ${notPlaceholder} AND (c.name ILIKE '%' || $1 || '%'
           OR c.industry ILIKE '%' || $1 || '%' OR c.hq ILIKE '%' || $1 || '%')`
      : `WHERE ${notPlaceholder}`;
    const params = q ? [viewer?.id || null, q] : [viewer?.id || null];
    const [totalRow, r] = await Promise.all([
      query(`SELECT COUNT(*) AS total FROM hireloom.companies c ${countWhere}`, q ? [q] : []),
      query(`${COMPANY_SELECT} ${where}
             ORDER BY open_roles DESC, c.name ASC LIMIT ${limit} OFFSET ${offset}`, params),
    ]);
    const companies = r.rows.map(mapCompany);
    const total = Number(totalRow.rows[0].total);
    return send(res, 200, { companies, total, count: companies.length, limit, offset,
      page: Math.floor(offset / limit) + 1, pages: Math.max(1, Math.ceil(total / limit)) });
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
