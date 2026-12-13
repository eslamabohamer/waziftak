import {
  APPLICATION_SELECT, JOB_SELECT, body, ensureDb, handle, mapApplication,
  mapJob, mapUser, notify, query, requireAuth, send,
} from './_lib.js';

// Admin only: platform stats, moderation, user list.
export default handle(async (req, res) => {
  const auth = await requireAuth(req, res, 'viewStats'); // guest 401, non-admin 403
  if (!auth) return;
  await ensureDb();

  if (req.method === 'GET') {
    const stats = await query(
      `SELECT (SELECT COUNT(*) FROM hireloom.jobs) AS jobs,
              (SELECT COUNT(*) FROM hireloom.jobs WHERE status='open') AS open,
              (SELECT COUNT(*) FROM hireloom.jobs WHERE status='pending') AS pending,
              (SELECT COUNT(*) FROM hireloom.jobs WHERE status='closed') AS closed,
              (SELECT COUNT(*) FROM hireloom.applications) AS applications,
              (SELECT COUNT(*) FROM hireloom.users) AS users,
              (SELECT COUNT(*) FROM hireloom.companies) AS companies`);
    const s = stats.rows[0];
    const pending = await query(`${JOB_SELECT} WHERE j.status='pending' ORDER BY j.created_at DESC`);
    const users = await query(
      `SELECT u.*, c.name AS company_name FROM hireloom.users u
       LEFT JOIN hireloom.companies c ON c.id = u.company_id ORDER BY u.created_at ASC`);
    const latest = await query(`${APPLICATION_SELECT} ORDER BY a.created_at DESC LIMIT 10`);
    return send(res, 200, {
      stats: {
        jobs: Number(s.jobs), open: Number(s.open), pending: Number(s.pending),
        closed: Number(s.closed), applications: Number(s.applications),
        users: Number(s.users), companies: Number(s.companies),
      },
      pendingJobs: pending.rows.map((r) => mapJob(r, auth)),
      users: users.rows.map(mapUser),
      latestApplications: latest.rows.map(mapApplication),
    });
  }

  if (req.method === 'PATCH') {
    const { jobId, status, featured } = body(req);
    if (!jobId) return send(res, 422, { error: 'jobId is required' });
    if (status !== undefined && !['open', 'closed', 'pending'].includes(status)) {
      return send(res, 422, { error: 'status must be open|closed|pending' });
    }
    const sets = [];
    const params = [jobId];
    if (status !== undefined) { params.push(status); sets.push(`status = $${params.length}`); }
    if (featured !== undefined) { params.push(Boolean(featured)); sets.push(`featured = $${params.length}`); }
    if (!sets.length) return send(res, 422, { error: 'nothing to update (status, featured)' });
    const r = await query(
      `UPDATE hireloom.jobs SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING id`, params);
    if (!r.rows.length) return send(res, 404, { error: 'job not found' });
    const job = await query(`${JOB_SELECT} WHERE j.id = $1`, [jobId]);
    if (job.rows[0] && job.rows[0].owner_id !== auth.id) {
      await notify(job.rows[0].owner_id, 'moderation', 'Job moderation update',
        `Your job “${job.rows[0].title}” is now ${job.rows[0].status}${job.rows[0].featured ? ' and featured' : ''}.`, jobId);
    }
    return send(res, 200, { job: mapJob(job.rows[0], auth) });
  }

  if (req.method === 'DELETE') {
    const url = new URL(req.url, 'http://x');
    const jobId = url.searchParams.get('jobId') || body(req).jobId;
    const r = await query('DELETE FROM hireloom.jobs WHERE id = $1 RETURNING id', [jobId]);
    if (!r.rows.length) return send(res, 404, { error: 'job not found' });
    return send(res, 200, { ok: true, deleted: jobId });
  }

  return send(res, 405, { error: 'Method not allowed' });
});
