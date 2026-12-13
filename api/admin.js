import { APPLICATIONS, JOBS, USERS, body, requireRole, send } from './_lib.js';

export default function handler(req, res) {
  const user = requireRole(req, res, 'viewStats');
  if (!user) return;
  if (req.method === 'GET') {
    return send(res, 200, {
      demo: true,
      stats: {
        jobs: JOBS.length,
        open: JOBS.filter((j) => j.status === 'open').length,
        pending: JOBS.filter((j) => j.status === 'pending').length,
        applications: APPLICATIONS.length,
        users: USERS.length,
      },
      pendingJobs: JOBS.filter((j) => j.status === 'pending'),
    });
  }
  if (req.method === 'PATCH') {
    const { jobId, status } = body(req);
    if (!['open', 'closed', 'pending'].includes(status)) return send(res, 422, { error: 'status must be open|closed|pending' });
    const job = JOBS.find((j) => j.id === jobId);
    if (!job) return send(res, 404, { error: 'job not found' });
    job.status = status;
    return send(res, 200, { demo: true, job });
  }
  return send(res, 405, { error: 'Method not allowed' });
}
