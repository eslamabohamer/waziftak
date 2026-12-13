import { JOBS, body, requireRole, send } from './_lib.js';

export default function handler(req, res) {
  if (req.method === 'GET') {
    const url = new URL(req.url, 'http://x');
    const q = (url.searchParams.get('q') || '').toLowerCase();
    const category = url.searchParams.get('category');
    const location = url.searchParams.get('location');
    const type = url.searchParams.get('type');
    const remote = url.searchParams.get('remote');
    const minSalary = Number(url.searchParams.get('minSalary') || 0);
    const jobs = JOBS.filter((j) => j.status === 'open')
      .filter((j) => !q || `${j.title} ${j.company} ${j.skills.join(' ')}`.toLowerCase().includes(q))
      .filter((j) => !category || j.category === category)
      .filter((j) => !location || j.location === location)
      .filter((j) => !type || j.type === type)
      .filter((j) => remote !== 'true' || j.remote)
      .filter((j) => j.salaryMax >= minSalary);
    return send(res, 200, { demo: true, count: jobs.length, jobs });
  }
  if (req.method === 'POST') {
    const user = requireRole(req, res, 'post');
    if (!user) return;
    const b = body(req);
    if (!b.title || b.title.length < 4) return send(res, 422, { error: 'title must be at least 4 characters' });
    if (!(b.salaryMax >= b.salaryMin && b.salaryMin > 0)) return send(res, 422, { error: 'salary band invalid: 0 < salaryMin <= salaryMax' });
    const job = { id: `j${Date.now()}`, status: 'open', ownerEmail: user.email, company: user.company || b.company || 'Demo Company', ...b };
    JOBS.unshift(job);
    return send(res, 201, { demo: true, job });
  }
  return send(res, 405, { error: 'Method not allowed' });
}
