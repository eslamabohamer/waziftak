// Shared demo data + RBAC for the serverless API.
// NOTE: this is the demo layer (in-memory seed data, clearly fictional).
// Production swaps these arrays for PostgreSQL via DATABASE_URL — see db/schema.sql.
export const USERS = [
  { name: 'Demo Admin', email: 'admin@demo.dev', password: 'admin123', role: 'admin' },
  { name: 'Demo Recruiter', email: 'company@demo.dev', password: 'company123', role: 'company', company: 'Northwind Labs' },
  { name: 'Demo Seeker', email: 'seeker@demo.dev', password: 'seeker123', role: 'seeker' },
];

export const PERMISSIONS = {
  seeker: ['save', 'apply'],
  company: ['post', 'reviewApplicants'],
  admin: ['post', 'reviewApplicants', 'moderate', 'viewStats'],
};
export const can = (role, action) => (PERMISSIONS[role] || []).includes(action);

export const JOBS = [
  { id: 'j1', title: 'Senior React Engineer', company: 'Northwind Labs', category: 'Engineering', location: 'Remote', type: 'Full-time', remote: true, salaryMin: 4500, salaryMax: 6500, skills: ['React', 'TypeScript', 'Node.js'], status: 'open', ownerEmail: 'company@demo.dev' },
  { id: 'j2', title: 'Full-Stack Developer (Node + PostgreSQL)', company: 'Northwind Labs', category: 'Engineering', location: 'Remote', type: 'Full-time', remote: true, salaryMin: 3500, salaryMax: 5200, skills: ['Node.js', 'PostgreSQL', 'Docker'], status: 'open', ownerEmail: 'company@demo.dev' },
  { id: 'j3', title: 'Product Designer', company: 'PixelForge', category: 'Design', location: 'Berlin', type: 'Full-time', remote: false, salaryMin: 3800, salaryMax: 5400, skills: ['Figma', 'CSS'], status: 'open', ownerEmail: 'company@demo.dev' },
  { id: 'j5', title: 'Data Analyst', company: 'FinchPay', category: 'Data', location: 'Dubai', type: 'Full-time', remote: true, salaryMin: 2800, salaryMax: 4200, skills: ['SQL', 'Python'], status: 'open', ownerEmail: 'company@demo.dev' },
  { id: 'j13', title: 'React Native Developer', company: 'MedBridge', category: 'Engineering', location: 'Remote', type: 'Full-time', remote: true, salaryMin: 2600, salaryMax: 4000, skills: ['React', 'TypeScript'], status: 'pending', ownerEmail: 'company@demo.dev' },
];

export const APPLICATIONS = [
  { id: 'a1', jobId: 'j1', seekerEmail: 'seeker@demo.dev', stage: 'Interview' },
];

export const COMPANIES = [
  { id: 'northwind', name: 'Northwind Labs', industry: 'SaaS', hq: 'Remote' },
  { id: 'pixelforge', name: 'PixelForge', industry: 'Design agency', hq: 'Berlin' },
  { id: 'medbridge', name: 'MedBridge', industry: 'Healthtech', hq: 'Cairo' },
  { id: 'finchpay', name: 'FinchPay', industry: 'Fintech', hq: 'Dubai' },
  { id: 'greengrid', name: 'GreenGrid', industry: 'Climate tech', hq: 'London' },
  { id: 'eduspark', name: 'EduSpark', industry: 'Edtech', hq: 'Riyadh' },
];

/** Demo token: base64(email:role). Production would use signed JWTs. */
export const makeToken = (u) => Buffer.from(`${u.email}:${u.role}`).toString('base64url');
export function authUser(req) {
  const h = req.headers?.authorization || req.headers?.Authorization || '';
  const token = h.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  try {
    const [email, role] = Buffer.from(token, 'base64url').toString().split(':');
    const u = USERS.find((x) => x.email === email && x.role === role);
    return u ? { email: u.email, role: u.role, name: u.name, company: u.company } : null;
  } catch { return null; }
}

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
}

export function requireRole(req, res, action) {
  const u = authUser(req);
  if (!u) { send(res, 401, { error: 'Authentication required. POST /api/auth/login first.' }); return null; }
  if (!can(u.role, action)) { send(res, 403, { error: `Role '${u.role}' cannot perform '${action}' (RBAC).` }); return null; }
  return u;
}

export const body = (req) => (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {});
