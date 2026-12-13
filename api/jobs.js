import {
  JOB_SELECT, authUserChecked, body, cleanSkills, ensureDb, getUserRow, handle,
  mapJob, newId, notify, notifyFollowers, query, requireAuth, send, slugify,
} from './_lib.js';

const TYPES = ['Full-time', 'Part-time', 'Contract', 'Internship'];
const STATUSES = ['pending', 'open', 'closed'];

function validateJob(b) {
  if (!b.title || String(b.title).trim().length < 4) return 'title must be at least 4 characters';
  if (!b.category || !String(b.category).trim()) return 'category is required';
  if (!b.location || String(b.location).trim().length < 2) return 'location is required';
  if (!TYPES.includes(b.type)) return `type must be one of ${TYPES.join(', ')}`;
  if (!(Number(b.salaryMin) > 0) || !(Number(b.salaryMax) >= Number(b.salaryMin))) {
    return 'salary band invalid: 0 < salaryMin <= salaryMax';
  }
  if (!b.description || String(b.description).trim().length < 30) return 'description must be at least 30 characters';
  if (!cleanSkills(b.skills).length) return 'at least one skill is required';
  return null;
}

async function fetchJob(id) {
  const r = await query(`${JOB_SELECT} WHERE j.id = $1`, [id]);
  return r.rows[0] || null;
}

export default handle(async (req, res) => {
  await ensureDb();

  if (req.method === 'GET') {
    const url = new URL(req.url, 'http://x');
    const viewer = await authUserChecked(req);
    const where = [];
    const params = [];
    const add = (clause, value) => { params.push(value); where.push(clause.replace('?', `$${params.length}`)); };

    // Visibility: guests/seekers see open jobs; a company also sees its own
    // pending/closed jobs; admins see everything (moderation). An explicit
    // status filter can only narrow that visibility, never widen it.
    const statusParam = url.searchParams.get('status');
    if (statusParam && !STATUSES.includes(statusParam)) {
      return send(res, 422, { error: 'status must be open|closed|pending' });
    }
    if (statusParam === 'open') where.push(`j.status = 'open'`);
    else if (viewer?.role === 'admin') { if (statusParam) add('j.status = ?', statusParam); }
    else if (viewer?.role === 'company') {
      add(`(j.status = 'open' OR j.owner_id = ?)`, viewer.id);
      if (statusParam) add('j.status = ?', statusParam);
    } else where.push(`j.status = 'open'`);

    const q = (url.searchParams.get('q') || '').trim();
    if (q) add(`(j.title ILIKE '%' || ? || '%' OR c.name ILIKE '%' || ? || '%'
      OR j.category ILIKE '%' || ? || '%' OR array_to_string(j.skills, ' ') ILIKE '%' || ? || '%')`,
      q); // placeholder replaced once; expand below
    // The q clause above needs the same param four times; rebuild params safely.
    // (Handled by rewriting the last clause with explicit indexes.)
    if (q) {
      const idx = params.length;
      where[where.length - 1] =
        `(j.title ILIKE '%' || $${idx} || '%' OR c.name ILIKE '%' || $${idx} || '%'` +
        ` OR j.category ILIKE '%' || $${idx} || '%' OR array_to_string(j.skills, ' ') ILIKE '%' || $${idx} || '%')`;
    }
    const category = url.searchParams.get('category');
    if (category && category !== 'All') add('j.category = ?', category);
    const location = url.searchParams.get('location');
    if (location && location !== 'All') add('j.location = ?', location);
    const type = url.searchParams.get('type');
    if (type && type !== 'All') add('j.type = ?', type);
    if (url.searchParams.get('remote') === 'true') where.push('j.remote = true');
    const minSalary = Number(url.searchParams.get('minSalary') || 0);
    if (minSalary > 0) add('j.salary_max >= ?', minSalary);
    const companyId = url.searchParams.get('companyId');
    if (companyId) add('j.company_id = ?', companyId);

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const totalRow = await query(
      `SELECT COUNT(*) AS total FROM hireloom.jobs j
       JOIN hireloom.companies c ON c.id = j.company_id ${whereSql}`, params);
    const sort = url.searchParams.get('sort') || 'newest';
    const order = sort === 'salary' ? 'j.salary_max DESC, j.created_at DESC'
      : sort === 'applicants' ? 'applicants ASC, j.created_at DESC'
      : 'j.featured DESC, j.created_at DESC';
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 100) || 100));
    const offset = Math.max(0, Number(url.searchParams.get('offset') || 0) || 0);
    const r = await query(
      `${JOB_SELECT} ${whereSql} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, params);
    const jobs = r.rows.map(mapJob);
    return send(res, 200, { count: jobs.length, total: Number(totalRow.rows[0].total), limit, offset, jobs });
  }

  if (req.method === 'POST') {
    const auth = await requireAuth(req, res, 'post'); // guest 401, seeker 403
    if (!auth) return;
    const b = body(req);
    const err = validateJob(b);
    if (err) return send(res, 422, { error: err });
    const me = await getUserRow(auth.id);
    if (!me) return send(res, 401, { error: 'Account no longer exists.' });
    let companyId = me.company_id;
    if (!companyId) {
      // Admin posting without a company: find-or-create the named company.
      const name = String(b.company || 'Hireloom').trim() || 'Hireloom';
      const found = await query('SELECT id FROM hireloom.companies WHERE lower(name) = lower($1) LIMIT 1', [name]);
      if (found.rows.length) companyId = found.rows[0].id;
      else {
        companyId = `${slugify(name)}-${newId('c').slice(2, 8)}`;
        await query('INSERT INTO hireloom.companies (id, name) VALUES ($1, $2)', [companyId, name]);
      }
    }
    const id = newId('j');
    await query(
      `INSERT INTO hireloom.jobs (id, company_id, owner_id, title, category, location, type,
         remote, salary_min, salary_max, skills, description, status, featured)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'open',false)`,
      [id, companyId, auth.id, String(b.title).trim(), String(b.category).trim(),
        String(b.location).trim(), b.type, Boolean(b.remote), Math.round(Number(b.salaryMin)),
        Math.round(Number(b.salaryMax)), cleanSkills(b.skills), String(b.description).trim()]);
    const admins = await query(`SELECT id FROM hireloom.users WHERE role = 'admin' AND id <> $1`, [auth.id]);
    for (const a of admins.rows) {
      await notify(a.id, 'job', 'New job posted', `${String(b.title).trim()} was just published.`, id);
    }
    const created = await fetchJob(id);
    // Company followers get a new-job alert (in-app notification).
    await notifyFollowers(companyId, 'company_job',
      `New job at ${created.company_name}`,
      `${created.title} — ${created.location}${created.remote ? ' · Remote' : ''}. You follow ${created.company_name}, so we thought you would want to see it first.`,
      id, auth.id);
    return send(res, 201, { job: mapJob(created) });
  }

  if (req.method === 'PATCH') {
    const auth = await requireAuth(req, res, 'manageOwnJobs');
    if (!auth) return;
    const b = body(req);
    const id = b.id || b.jobId;
    if (!id) return send(res, 422, { error: 'id is required' });
    const existing = await fetchJob(id);
    if (!existing) return send(res, 404, { error: 'job not found' });
    if (auth.role !== 'admin' && existing.owner_id !== auth.id) {
      return send(res, 403, { error: 'You can only edit your own jobs.' });
    }
    const merged = {
      title: b.title ?? existing.title, category: b.category ?? existing.category,
      location: b.location ?? existing.location, type: b.type ?? existing.type,
      remote: b.remote ?? existing.remote, salaryMin: b.salaryMin ?? existing.salary_min,
      salaryMax: b.salaryMax ?? existing.salary_max, skills: b.skills ?? existing.skills,
      description: b.description ?? existing.description,
    };
    const err = validateJob(merged);
    if (err) return send(res, 422, { error: err });
    let status = existing.status;
    if (b.status !== undefined) {
      if (!STATUSES.includes(b.status)) return send(res, 422, { error: 'status must be open|closed|pending' });
      if (b.status === 'pending' && auth.role !== 'admin') {
        return send(res, 403, { error: 'Only admins can move a job back to pending.' });
      }
      status = b.status;
    }
    let featured = existing.featured;
    if (b.featured !== undefined) {
      if (auth.role !== 'admin') return send(res, 403, { error: 'Only admins can feature jobs.' });
      featured = Boolean(b.featured);
    }
    await query(
      `UPDATE hireloom.jobs SET title=$2, category=$3, location=$4, type=$5, remote=$6,
         salary_min=$7, salary_max=$8, skills=$9, description=$10, status=$11, featured=$12,
         updated_at=now() WHERE id=$1`,
      [id, String(merged.title).trim(), String(merged.category).trim(), String(merged.location).trim(),
        merged.type, Boolean(merged.remote), Math.round(Number(merged.salaryMin)),
        Math.round(Number(merged.salaryMax)), cleanSkills(merged.skills),
        String(merged.description).trim(), status, featured]);
    if (auth.id !== existing.owner_id && (status !== existing.status || featured !== existing.featured)) {
      await notify(existing.owner_id, 'moderation', 'Job updated by admin',
        `Your job “${existing.title}” is now ${status}${featured ? ' and featured' : ''}.`, id);
    }
    const updated = await fetchJob(id);
    // Reopening (closed/pending -> open) alerts company followers, like a
    // fresh posting; plain edits to an already-open job do not.
    if (status === 'open' && existing.status !== 'open') {
      await notifyFollowers(existing.company_id, 'company_job',
        `Job reopened at ${updated.company_name}`,
        `${updated.title} is open for applications again at ${updated.company_name}, a company you follow.`,
        id, auth.id);
    }
    return send(res, 200, { job: mapJob(updated) });
  }

  if (req.method === 'DELETE') {
    const auth = await requireAuth(req, res, 'manageOwnJobs');
    if (!auth) return;
    const url = new URL(req.url, 'http://x');
    const id = url.searchParams.get('id') || body(req).id || body(req).jobId;
    if (!id) return send(res, 422, { error: 'id is required' });
    const existing = await fetchJob(id);
    if (!existing) return send(res, 404, { error: 'job not found' });
    if (auth.role !== 'admin' && existing.owner_id !== auth.id) {
      return send(res, 403, { error: 'You can only delete your own jobs.' });
    }
    await query('DELETE FROM hireloom.jobs WHERE id = $1', [id]);
    return send(res, 200, { ok: true, deleted: id });
  }

  return send(res, 405, { error: 'Method not allowed' });
});
