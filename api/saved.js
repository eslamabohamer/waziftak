import { JOBS, body, requireRole, send } from './_lib.js';

const SAVED = new Map(); // email -> Set(jobId) (demo in-memory)

export default function handler(req, res) {
  const user = requireRole(req, res, 'save');
  if (!user) return;
  const set = SAVED.get(user.email) || new Set();
  SAVED.set(user.email, set);
  if (req.method === 'GET') return send(res, 200, { demo: true, saved: [...set] });
  if (req.method === 'POST') {
    const { jobId } = body(req);
    if (!JOBS.some((j) => j.id === jobId)) return send(res, 404, { error: 'job not found' });
    set.has(jobId) ? set.delete(jobId) : set.add(jobId);
    return send(res, 200, { demo: true, saved: [...set] });
  }
  return send(res, 405, { error: 'Method not allowed' });
}
