import { JOB_SELECT, body, ensureDb, handle, mapJob, query, requireAuth, send } from './_lib.js';

async function savedPayload(userId) {
  const r = await query(
    `${JOB_SELECT} JOIN hireloom.saved_jobs s ON s.job_id = j.id
     WHERE s.user_id = $1 ORDER BY s.created_at DESC`, [userId]);
  const jobs = r.rows.map((row) => mapJob(row, { id: userId }));
  return { saved: jobs.map((j) => j.id), jobs };
}

export default handle(async (req, res) => {
  const auth = await requireAuth(req, res, 'save'); // guest 401, company/admin 403
  if (!auth) return;
  await ensureDb();

  if (req.method === 'GET') return send(res, 200, await savedPayload(auth.id));

  if (req.method === 'POST') {
    const { jobId } = body(req);
    const job = await query('SELECT id FROM hireloom.jobs WHERE id = $1', [jobId]);
    if (!job.rows.length) return send(res, 404, { error: 'job not found' });
    const existing = await query(
      'SELECT 1 FROM hireloom.saved_jobs WHERE user_id = $1 AND job_id = $2', [auth.id, jobId]);
    if (existing.rows.length) {
      await query('DELETE FROM hireloom.saved_jobs WHERE user_id = $1 AND job_id = $2', [auth.id, jobId]);
    } else {
      await query('INSERT INTO hireloom.saved_jobs (user_id, job_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [auth.id, jobId]);
    }
    return send(res, 200, await savedPayload(auth.id));
  }

  if (req.method === 'DELETE') {
    const url = new URL(req.url, 'http://x');
    const jobId = url.searchParams.get('jobId') || body(req).jobId;
    await query('DELETE FROM hireloom.saved_jobs WHERE user_id = $1 AND job_id = $2', [auth.id, jobId]);
    return send(res, 200, await savedPayload(auth.id));
  }

  return send(res, 405, { error: 'Method not allowed' });
});
