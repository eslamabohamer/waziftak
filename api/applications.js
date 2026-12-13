import { APPLICATIONS, JOBS, body, requireRole, send } from './_lib.js';

const STAGES = ['Applied', 'Screening', 'Interview', 'Offer', 'Hired'];

export default function handler(req, res) {
  if (req.method === 'POST') {
    const user = requireRole(req, res, 'apply');
    if (!user) return;
    const { jobId, cover } = body(req);
    if (!JOBS.some((j) => j.id === jobId && j.status === 'open')) return send(res, 404, { error: 'open job not found' });
    if (!cover || cover.trim().length < 20) return send(res, 422, { error: 'cover must be at least 20 characters' });
    if (APPLICATIONS.some((a) => a.jobId === jobId && a.seekerEmail === user.email)) return send(res, 409, { error: 'already applied to this job' });
    const app = { id: `a${Date.now()}`, jobId, seekerEmail: user.email, cover, stage: 'Applied' };
    APPLICATIONS.unshift(app);
    return send(res, 201, { demo: true, application: app });
  }
  if (req.method === 'GET') {
    const user = requireRole(req, res, 'apply');
    if (!user) return;
    return send(res, 200, { demo: true, applications: APPLICATIONS.filter((a) => a.seekerEmail === user.email) });
  }
  if (req.method === 'PATCH') {
    const user = requireRole(req, res, 'reviewApplicants');
    if (!user) return;
    const { id, stage } = body(req);
    if (!STAGES.includes(stage)) return send(res, 422, { error: `stage must be one of ${STAGES.join(', ')}` });
    const app = APPLICATIONS.find((a) => a.id === id);
    if (!app) return send(res, 404, { error: 'application not found' });
    app.stage = stage;
    return send(res, 200, { demo: true, application: app });
  }
  return send(res, 405, { error: 'Method not allowed' });
}
