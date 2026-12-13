import { USERS, body, makeToken, send } from '../_lib.js';

export default function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const { email, password } = body(req);
  const u = USERS.find((x) => x.email === String(email || '').toLowerCase());
  if (!u || u.password !== password) return send(res, 401, { error: 'Invalid email or password' });
  return send(res, 200, { demo: true, token: makeToken(u), user: { name: u.name, email: u.email, role: u.role, company: u.company || null } });
}
