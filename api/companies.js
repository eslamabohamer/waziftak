import { COMPANIES, JOBS, send } from './_lib.js';

export default function handler(req, res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  const companies = COMPANIES.map((c) => ({
    ...c, openRoles: JOBS.filter((j) => j.company === c.name && j.status === 'open').length,
  }));
  return send(res, 200, { demo: true, companies });
}
