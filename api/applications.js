import {
  APPLICATION_SELECT, body, ensureDb, getUserRow, handle, mapApplication,
  newId, notify, query, requireAuth, send,
} from './_lib.js';

const STAGES = ['Applied', 'Screening', 'Interview', 'Offer', 'Hired', 'Rejected'];
const WITHDRAWN = 'Withdrawn';

async function recordEvent(applicationId, stage, actorId) {
  await query(
    `INSERT INTO hireloom.application_events (id, application_id, stage, actor_id)
     VALUES ($1,$2,$3,$4)`, [newId('ev'), applicationId, stage, actorId]);
}

async function fetchApplication(id) {
  const r = await query(`${APPLICATION_SELECT} WHERE a.id = $1`, [id]);
  return r.rows[0] || null;
}

export default handle(async (req, res) => {
  await ensureDb();

  if (req.method === 'POST') {
    const auth = await requireAuth(req, res, 'apply'); // guest 401, company/admin 403
    if (!auth) return;
    const { jobId, cover } = body(req);
    if (!cover || String(cover).trim().length < 20) {
      return send(res, 422, { error: 'cover must be at least 20 characters' });
    }
    const job = await query(
      `SELECT j.id, j.title, j.owner_id, c.name AS company_name FROM hireloom.jobs j
       JOIN hireloom.companies c ON c.id = j.company_id
       WHERE j.id = $1 AND j.status = 'open'`, [jobId]);
    if (!job.rows.length) return send(res, 404, { error: 'open job not found' });
    const dup = await query(
      `SELECT id FROM hireloom.applications
       WHERE job_id = $1 AND seeker_id = $2 AND stage <> 'Withdrawn'`, [jobId, auth.id]);
    if (dup.rows.length) return send(res, 409, { error: 'already applied to this job' });
    const id = newId('a');
    try {
      await query(
        `INSERT INTO hireloom.applications (id, job_id, seeker_id, cover)
         VALUES ($1, $2, $3, $4)`, [id, jobId, auth.id, String(cover).trim()]);
    } catch (err) {
      if (err?.code === '23505') return send(res, 409, { error: 'already applied to this job' });
      throw err;
    }
    await recordEvent(id, 'Applied', auth.id);
    await notify(job.rows[0].owner_id, 'application', 'New applicant',
      `${auth.name} applied to ${job.rows[0].title}.`, jobId);
    return send(res, 201, { application: mapApplication(await fetchApplication(id)) });
  }

  if (req.method === 'GET') {
    const auth = await requireAuth(req, res);
    if (!auth) return;
    let r;
    if (auth.role === 'seeker') {
      r = await query(`${APPLICATION_SELECT} WHERE a.seeker_id = $1 ORDER BY a.created_at DESC`, [auth.id]);
    } else if (auth.role === 'company') {
      const me = await getUserRow(auth.id);
      r = await query(
        `${APPLICATION_SELECT} WHERE j.owner_id = $1 OR j.company_id = $2
         ORDER BY a.created_at DESC`, [auth.id, me?.company_id || '']);
    } else {
      r = await query(`${APPLICATION_SELECT} ORDER BY a.created_at DESC LIMIT 500`);
    }
    return send(res, 200, { applications: r.rows.map(mapApplication) });
  }

  if (req.method === 'PATCH') {
    const { id, stage, action } = body(req);
    if (!id) return send(res, 422, { error: 'id is required' });

    // Seeker withdraws their own application.
    if (action === 'withdraw' || stage === WITHDRAWN) {
      const auth = await requireAuth(req, res, 'withdrawApplication'); // guest 401, company 403
      if (!auth) return;
      const app = await fetchApplication(id);
      if (!app) return send(res, 404, { error: 'application not found' });
      if (app.seeker_id !== auth.id) return send(res, 403, { error: 'You can only withdraw your own application.' });
      if (app.stage === WITHDRAWN) return send(res, 409, { error: 'application already withdrawn' });
      if (app.stage === 'Hired') return send(res, 409, { error: 'a Hired application can no longer be withdrawn' });
      await query(
        `UPDATE hireloom.applications SET stage='Withdrawn', previous_stage=$2, updated_at=now()
         WHERE id=$1`, [id, app.stage]);
      await recordEvent(id, WITHDRAWN, auth.id);
      const owner = await query('SELECT owner_id, title FROM hireloom.jobs WHERE id = $1', [app.job_id]);
      if (owner.rows[0]) {
        await notify(owner.rows[0].owner_id, 'withdrawn', 'Application withdrawn',
          `${app.seeker_name} withdrew their application for ${owner.rows[0].title}.`, app.job_id);
      }
      return send(res, 200, { application: mapApplication(await fetchApplication(id)) });
    }

    // Company/admin advances (or rejects) an applicant for their own job.
    const auth = await requireAuth(req, res, 'reviewApplicants');
    if (!auth) return;
    if (!STAGES.includes(stage)) return send(res, 422, { error: `stage must be one of ${STAGES.join(', ')}` });
    const app = await fetchApplication(id);
    if (!app) return send(res, 404, { error: 'application not found' });
    if (auth.role !== 'admin') {
      const job = await query('SELECT owner_id, company_id FROM hireloom.jobs WHERE id = $1', [app.job_id]);
      const me = await getUserRow(auth.id);
      const owns = job.rows[0] && (job.rows[0].owner_id === auth.id || job.rows[0].company_id === me?.company_id);
      if (!owns) return send(res, 403, { error: 'You can only review applicants for your own jobs.' });
    }
    if (app.stage === WITHDRAWN) return send(res, 409, { error: 'application was withdrawn by the candidate' });
    await query(
      `UPDATE hireloom.applications SET stage=$2, updated_at=now() WHERE id=$1`, [id, stage]);
    await recordEvent(id, stage, auth.id);
    await notify(app.seeker_id, 'stage', 'Application update',
      `${app.company_name} moved your ${app.job_title} application to ${stage}.`, app.job_id);
    return send(res, 200, { application: mapApplication(await fetchApplication(id)) });
  }

  return send(res, 405, { error: 'Method not allowed' });
});
