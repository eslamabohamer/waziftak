import { USERS, body, makeToken, send } from '../_lib.js';

export default function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const { name, email, password, role, company } = body(req);
  if (!name || name.length < 2) return send(res, 422, { error: 'name is required' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || '')) return send(res, 422, { error: 'valid email is required' });
  if (!password || password.length < 6) return send(res, 422, { error: 'password must be at least 6 characters' });
  if (!['seeker', 'company'].includes(role)) return send(res, 422, { error: "role must be 'seeker' or 'company' (admins are seeded)" });
  if (USERS.some((x) => x.email === email.toLowerCase())) return send(res, 409, { error: 'email already registered' });
  const u = { name, email: email.toLowerCase(), password, role, company };
  USERS.push(u);
  return send(res, 201, { demo: true, token: makeToken(u), user: { name: u.name, email: u.email, role: u.role } });
}
