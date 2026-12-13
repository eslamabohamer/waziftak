// Server-side reads for the SSR job/company pages and the sitemap.
// Uses the same PostgreSQL layer as the API (server/handlers/_lib.js);
// returns nulls instead of throwing when the DB is unreachable so pages
// degrade to the interactive board rather than erroring.
import { JOB_SELECT, dbConfigured, ensureDb, mapJob, query } from './handlers/_lib.js';

export async function getJob(id: string) {
  if (!dbConfigured()) return null;
  try {
    await ensureDb();
    const r = await query(`${JOB_SELECT} WHERE j.id = $1 AND j.status = 'open'`, [id]);
    return r.rows[0] ? mapJob(r.rows[0], null) : null;
  } catch {
    return null;
  }
}

export async function getCompany(id: string) {
  if (!dbConfigured()) return null;
  try {
    await ensureDb();
    const r = await query(
      `SELECT c.*,
         (SELECT COUNT(*) FROM hireloom.jobs j WHERE j.company_id = c.id AND j.status = 'open') AS open_roles
       FROM hireloom.companies c WHERE c.id = $1`,
      [id],
    );
    if (!r.rows[0]) return null;
    const jobs = await query(
      `${JOB_SELECT} WHERE j.company_id = $1 AND j.status = 'open'
       ORDER BY j.created_at DESC LIMIT 24`,
      [id],
    );
    return {
      ...r.rows[0],
      openRoles: Number(r.rows[0].open_roles || 0),
      jobs: jobs.rows.map((row: any) => mapJob(row, null)),
    };
  } catch {
    return null;
  }
}

export async function sitemapEntries() {
  if (!dbConfigured()) return { jobs: [] as any[], companies: [] as any[] };
  try {
    await ensureDb();
    const [jobs, companies] = await Promise.all([
      query(
        `SELECT id, updated_at FROM hireloom.jobs WHERE status = 'open'
         ORDER BY created_at DESC LIMIT 5000`,
      ),
      query(
        `SELECT c.id, MAX(j.updated_at) AS updated_at
         FROM hireloom.companies c
         JOIN hireloom.jobs j ON j.company_id = c.id AND j.status = 'open'
         GROUP BY c.id ORDER BY updated_at DESC LIMIT 2000`,
      ),
    ]);
    return { jobs: jobs.rows, companies: companies.rows };
  } catch {
    return { jobs: [] as any[], companies: [] as any[] };
  }
}
