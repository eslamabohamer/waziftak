import {
  JOB_CITY_SQL, JOB_COUNTRY_SQL, JOB_LANGUAGE_SQL, JOB_LEVEL_SQL, JOB_POSTED_SQL,
  JOB_SELECT, JOB_SOURCE_SQL, JOB_SUBCATEGORY_SQL, JOB_WORK_MODE_SQL,
  authUserChecked, body, cleanSkills, ensureDb, expandSourceFilter, getUserRow,
  handle, mapJob, newId, notify, notifyFollowers, placeholderCompanySql, query,
  requireAuth, send, slugify,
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
    // Faceted server-side search over the whole board (thousands of
    // aggregated rows; the client only ever receives one page).
    // Multi-value filters accept comma lists and/or repeated params.
    // Supported: q (multi-word AND across title/company/description/
    // skills/location/category), source, company (name search), companyId,
    // location/city/country (text match), workMode=remote|hybrid|onsite
    // (inferred, see _lib), remote=true (legacy), type, level=
    // intern|junior|mid|senior|lead|manager (inferred from title),
    // category, skills (+skillsMode=any|all), minSalary, maxSalary,
    // hasSalary, currency=USD (only currency stored), postedWithin=
    // today|week|month, language=ar|en (inferred), minMatch (needs skills
    // param or a signed-in seeker), sort=newest|salary_desc|match|
    // applicants (salary = legacy alias), limit/offset (or page), facets=0.
    // Response: { count, total, limit, offset, page, pages, jobs, facets,
    // stats } where each facet's counts exclude that facet's own filter, so
    // the UI can show what widening a filter would yield. `stats` is the
    // unfiltered platform totals for the hero counters — open jobs, all
    // companies, distinct sources among open jobs — independent of the
    // page size and of any active filter.
    const url = new URL(req.url, 'http://x');
    const sp = url.searchParams;
    const viewer = await authUserChecked(req);
    const bad = (msg) => send(res, 422, { error: msg });
    // Direct lookup by id(s): job detail / comparison must never depend on
    // the first board page. Visibility mirrors list rules.
    const directIds = [...new Set([...sp.getAll('id'), ...sp.getAll('ids')]
      .flatMap((v) => String(v).split(',')).map((v) => v.trim()).filter(Boolean))].slice(0, 20);
    if (directIds.length) {
      const r = await query(`${JOB_SELECT} WHERE j.id = ANY($1)`, [directIds]);
      const visibleRows = r.rows.filter((row) => row.status === 'open'
        || viewer?.role === 'admin' || row.owner_id === viewer?.id);
      const byId = new Map(visibleRows.map((row) => [row.id, mapJob(row, viewer)]));
      const found = directIds.map((id) => byId.get(id)).filter(Boolean);
      if (sp.has('id') && !found.length) return send(res, 404, { error: 'job not found' });
      return send(res, 200, { job: found[0] || null, jobs: found, total: found.length });
    }
    const listing = (sp.get('listing') || 'jobs').toLowerCase();
    if (!['jobs', 'freelance', 'all'].includes(listing)) return bad('listing must be jobs|freelance|all');

    const multi = (name) => [...new Set(sp.getAll(name)
      .flatMap((v) => String(v).split(',')).map((v) => v.trim()).filter(Boolean))];
    const enumMulti = (name, allowed) => {
      const vals = multi(name).map((v) => v.toLowerCase());
      const invalid = vals.filter((v) => !allowed.includes(v));
      return invalid.length ? { error: `${name} must be one of ${allowed.join('|')}` } : { vals };
    };

    const workModes = enumMulti('workMode', ['remote', 'hybrid', 'onsite']);
    if (workModes.error) return bad(workModes.error);
    const levels = enumMulti('level', ['intern', 'junior', 'mid', 'senior', 'lead', 'manager']);
    if (levels.error) return bad(levels.error);
    const languages = enumMulti('language', ['ar', 'en']);
    if (languages.error) return bad(languages.error);
    const regions = enumMulti('region',
      ['egypt', 'gulf', 'europe', 'asia', 'americas', 'remote-global']);
    if (regions.error) return bad(regions.error);
    const postedRaw = (sp.get('postedWithin') || sp.get('datePosted') || '').toLowerCase();
    const POSTED = { today: '1 day', '24h': '1 day', week: '7 days', '7d': '7 days', month: '30 days', '30d': '30 days' };
    if (postedRaw && !POSTED[postedRaw]) return bad('postedWithin must be today|week|month');
    const skillsMode = (sp.get('skillsMode') || 'any').toLowerCase();
    if (!['any', 'all'].includes(skillsMode)) return bad('skillsMode must be any|all');
    const currency = (sp.get('currency') || '').toUpperCase();
    if (currency && currency !== 'USD') {
      return bad('currency: salaries are stored normalised to USD/month; no other currency data exists');
    }
    const num = (name) => {
      const raw = sp.get(name);
      if (raw === null || raw === '') return 0;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : NaN;
    };
    const minSalary = num('minSalary'); const maxSalary = num('maxSalary');
    const minMatch = num('minMatch');
    if ([minSalary, maxSalary, minMatch].some(Number.isNaN)) return bad('salary/match filters must be non-negative numbers');
    if (minSalary && maxSalary && minSalary > maxSalary) return bad('minSalary must be <= maxSalary');
    if (minMatch > 100) return bad('minMatch must be between 0 and 100');
    const sortRaw = (sp.get('sort') || 'newest').toLowerCase();
    const sort = sortRaw === 'salary' ? 'salary_desc' : sortRaw;
    if (!['newest', 'salary_desc', 'match', 'applicants'].includes(sort)) {
      return bad('sort must be newest|salary_desc|match|applicants');
    }

    // Skills driving match sort / minMatch: explicit param wins, else the
    // signed-in user's profile skills.
    let matchSkills = multi('skills');
    const skillFilter = matchSkills;
    if (!matchSkills.length && viewer && (sort === 'match' || minMatch > 0)) {
      const me = await getUserRow(viewer.id);
      matchSkills = cleanSkills(me?.skills || []);
    }

    // Each clause is tagged with its facet key so facet counts can exclude
    // their own dimension. Params are collected once, in clause order.
    const clauses = []; // { key, sql ('?' placeholders), values }
    const add = (key, sql, values = []) => clauses.push({ key, sql, values });
    const esc = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

    // Visibility: guests/seekers see open jobs; a company also sees its own
    // pending/closed jobs; admins see everything (moderation). An explicit
    // status filter can only narrow that visibility, never widen it.
    const statusParam = sp.get('status');
    if (statusParam && !STATUSES.includes(statusParam)) {
      return bad('status must be open|closed|pending');
    }
    if (statusParam === 'open') add('status', `j.status = 'open'`);
    else if (viewer?.role === 'admin') { if (statusParam) add('status', 'j.status = ?', [statusParam]); }
    else if (viewer?.role === 'company') {
      add('status', `(j.status = 'open' OR j.owner_id = ?)`, [viewer.id]);
      if (statusParam) add('status', 'j.status = ?', [statusParam]);
    } else add('status', `j.status = 'open'`);

    const q = (sp.get('q') || '').trim();
    if (q) {
      // Every word must hit somewhere (title/company/description/skills/
      // location/category) — "react cairo" narrows, never widens.
      for (const token of q.split(/\s+/).slice(0, 8)) {
        add('q', `(j.title ILIKE '%' || ? || '%' OR c.name ILIKE '%' || ? || '%'
          OR j.description ILIKE '%' || ? || '%' OR j.location ILIKE '%' || ? || '%'
          OR j.category ILIKE '%' || ? || '%'
          OR array_to_string(j.skills, ' ') ILIKE '%' || ? || '%')`,
          Array(6).fill(esc(token)));
      }
    }
    const sources = multi('source');
    // Canonical source filter: source=jobspresso also matches the
    // browser-bot channel (browser-jobspresso) — one board, one filter.
    if (sources.length) add('sources', 'j.source = ANY(?)', [expandSourceFilter(sources)]);
    // Freelance service requests (Khamsat/Mostaql) live in their own
    // section and never dominate the jobs board. Explicit source filter
    // for those sources still works.
    const FREELANCE = ['khamsat', 'mostaql'];
    if (!sources.some((x) => FREELANCE.includes(x))) {
      if (listing === 'jobs') add('listing', `COALESCE(j.source,'') <> ALL(?)`, [FREELANCE]);
      else if (listing === 'freelance') add('listing', 'j.source = ANY(?)', [FREELANCE]);
    }
    const company = (sp.get('company') || '').trim();
    if (company) add('companies', `c.name ILIKE '%' || ? || '%'`, [esc(company)]);
    const companyId = sp.get('companyId');
    if (companyId) add('companies', 'j.company_id = ?', [companyId]);
    const location = (sp.get('location') || sp.get('city') || '').trim(); // country is the derived-country facet below
    if (location && location !== 'All') add('locations', `j.location ILIKE '%' || ? || '%'`, [esc(location)]);
    const countries = multi('country');
    if (countries.length) add('countries', `${JOB_COUNTRY_SQL} = ANY(?)`, [countries]);
    const cities = multi('cityName');
    if (cities.length) add('cities', `${JOB_CITY_SQL} = ANY(?)`, [cities]);
    const subcategories = multi('subcategory');
    if (subcategories.length) add('subcategories', `${JOB_SUBCATEGORY_SQL} = ANY(?)`, [subcategories]);
    if (regions.vals.length) {
      const REGION_COUNTRIES = {
        egypt: ['Egypt'],
        gulf: ['Saudi Arabia', 'UAE', 'Qatar', 'Kuwait', 'Oman', 'Bahrain'],
        europe: ['United Kingdom', 'Germany', 'France', 'Ireland', 'Netherlands', 'Spain', 'Poland'],
        asia: ['India', 'Singapore', 'Japan'],
        americas: ['United States', 'Canada', 'Brazil'],
      };
      const parts = []; const vals = [];
      for (const r of regions.vals) {
        if (r === 'remote-global') parts.push(`${JOB_WORK_MODE_SQL} = 'remote'`);
        else { parts.push(`${JOB_COUNTRY_SQL} = ANY(?)`); vals.push(REGION_COUNTRIES[r]); }
      }
      add('regions', `(${parts.join(' OR ')})`, vals);
    }
    const modeVals = [...workModes.vals];
    if (sp.get('remote') === 'true' && !modeVals.includes('remote')) modeVals.push('remote');
    if (modeVals.length) add('workModes', `${JOB_WORK_MODE_SQL} = ANY(?)`, [modeVals]);
    const types = multi('type').filter((v) => v !== 'All');
    if (types.length) add('types', 'j.type = ANY(?)', [types]);
    if (levels.vals.length) add('levels', `${JOB_LEVEL_SQL} = ANY(?)`, [levels.vals]);
    const categories = multi('category').filter((v) => v !== 'All');
    if (categories.length) add('categories', 'j.category = ANY(?)', [categories]);
    if (skillFilter.length) {
      const lowered = skillFilter.map((s) => s.toLowerCase());
      if (skillsMode === 'all') {
        add('skills', `(SELECT COUNT(DISTINCT lower(s)) FROM unnest(j.skills) s
          WHERE lower(s) = ANY(?)) = ?`, [lowered, lowered.length]);
      } else {
        add('skills', `EXISTS (SELECT 1 FROM unnest(j.skills) s WHERE lower(s) = ANY(?))`, [lowered]);
      }
    }
    if (minSalary > 0) add('salary', 'j.salary_max >= ?', [minSalary]);
    if (maxSalary > 0) add('salary', 'COALESCE(j.salary_min, j.salary_max) <= ?', [maxSalary]);
    if (sp.get('hasSalary') === 'true') add('salary', 'j.salary_max IS NOT NULL');
    if (postedRaw) add('postedWithin', `${JOB_POSTED_SQL} >= now() - ?::interval`, [POSTED[postedRaw]]);
    if (languages.vals.length) add('languages', `${JOB_LANGUAGE_SQL} = ANY(?)`, [languages.vals]);
    if (minMatch > 0) {
      if (!matchSkills.length) return bad('minMatch needs a skills parameter or a signed-in profile with skills');
      add('match', `(CASE WHEN cardinality(j.skills) = 0 THEN 100 ELSE
        100.0 * (SELECT COUNT(*) FROM unnest(j.skills) s WHERE lower(s) = ANY(?))
        / cardinality(j.skills) END) >= ?`,
        [matchSkills.map((s) => s.toLowerCase()), minMatch]);
    }

    // Build a WHERE for one query, renumbering placeholders so each query
    // binds exactly the parameters it references (facet queries drop their
    // own clause, params included).
    const whereFor = (excludeKey = null) => {
      const parts = []; const params = [];
      for (const c of clauses) {
        if (c.key === excludeKey) continue;
        let sql = c.sql;
        for (const v of c.values) { params.push(v); sql = sql.replace('?', `$${params.length}`); }
        parts.push(sql);
      }
      return { sql: parts.length ? `WHERE ${parts.join(' AND ')}` : '', params };
    };
    const FROM = 'FROM hireloom.jobs j JOIN hireloom.companies c ON c.id = j.company_id';

    const limit = Math.min(100, Math.max(1, Math.floor(Number(sp.get('limit') || 100) || 100)));
    const requestedPage = Math.max(1, Math.floor(Number(sp.get('page') || 1) || 1));
    const offset = sp.has('offset')
      ? Math.max(0, Math.floor(Number(sp.get('offset') || 0) || 0))
      : (requestedPage - 1) * limit;

    // Match ordering needs its skills as a trailing parameter (after the
    // WHERE params, which are shared by every query below).
    const mainWhere = whereFor();
    let order; const pageParams = [...mainWhere.params];
    if (sort === 'salary_desc') order = 'j.salary_max DESC NULLS LAST, j.created_at DESC';
    else if (sort === 'applicants') order = 'applicants ASC, j.created_at DESC';
    else if (sort === 'match' && matchSkills.length) {
      pageParams.push(matchSkills.map((s) => s.toLowerCase()));
      const idx = pageParams.length;
      order = `(SELECT COUNT(*) FROM unnest(j.skills) s WHERE lower(s) = ANY($${idx})) DESC,
        (CASE WHEN cardinality(j.skills) = 0 THEN 0 ELSE
          (SELECT COUNT(*) FROM unnest(j.skills) s WHERE lower(s) = ANY($${idx}))::float
          / cardinality(j.skills) END) DESC, j.created_at DESC`;
    } else order = JOB_POSTED_SQL + ' DESC, j.created_at DESC'; // newest: pure recency

    const facetQuery = (key, expr, cap = 50) => {
      const w = whereFor(key);
      return query(
        `SELECT ${expr} AS value, COUNT(*) AS count ${FROM} ${w.sql}
         GROUP BY 1 ORDER BY count DESC, value ASC LIMIT ${cap}`, w.params)
        .then((r) => r.rows.filter((x) => x.value !== null && x.value !== '')
          .map((x) => ({ value: x.value, count: Number(x.count) })));
    };

    const wantFacets = sp.get('facets') !== '0';
    const [totalRow, statsRow, page, facets] = await Promise.all([
      query(`SELECT COUNT(*) AS total ${FROM} ${mainWhere.sql}`, mainWhere.params),
      query(`SELECT (SELECT COUNT(*) FROM hireloom.jobs WHERE status = 'open' AND COALESCE(source,'') NOT IN ('khamsat','mostaql')) AS open_jobs,
                    (SELECT COUNT(*) FROM hireloom.jobs WHERE status = 'open' AND source IN ('khamsat','mostaql')) AS freelance,
                    (SELECT COUNT(*) FROM hireloom.companies c
                      WHERE NOT ${placeholderCompanySql('c')}) AS companies,
                    (SELECT COUNT(DISTINCT CASE WHEN source = 'browser-jobspresso'
                        THEN 'jobspresso' ELSE source END) FROM hireloom.jobs
                      WHERE status = 'open' AND source IS NOT NULL AND source <> '') AS sources`),
      query(`${JOB_SELECT} ${mainWhere.sql} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, pageParams),
      wantFacets ? Promise.all([
        facetQuery('sources', JOB_SOURCE_SQL),
        facetQuery('categories', 'j.category'),
        facetQuery('types', 'j.type'),
        facetQuery('workModes', JOB_WORK_MODE_SQL),
        facetQuery('levels', JOB_LEVEL_SQL),
        facetQuery('languages', JOB_LANGUAGE_SQL),
        facetQuery('companies', 'c.name', 30),
        facetQuery('locations', 'j.location', 30),
        facetQuery('countries', JOB_COUNTRY_SQL, 40),
        facetQuery('cities', JOB_CITY_SQL, 40),
        facetQuery('subcategories', JOB_SUBCATEGORY_SQL, 30),
        (() => { const w = whereFor('skills'); return query(
          `SELECT s AS value, COUNT(*) AS count ${FROM}, unnest(j.skills) s
           ${w.sql} GROUP BY 1 ORDER BY count DESC, value ASC LIMIT 30`, w.params); })()
          .then((r) => r.rows.map((x) => ({ value: x.value, count: Number(x.count) }))),
        query(`SELECT COUNT(*) FILTER (WHERE ${JOB_POSTED_SQL} >= now() - interval '1 day') AS today,
                      COUNT(*) FILTER (WHERE ${JOB_POSTED_SQL} >= now() - interval '7 days') AS week,
                      COUNT(*) FILTER (WHERE ${JOB_POSTED_SQL} >= now() - interval '30 days') AS month,
                      COUNT(*) FILTER (WHERE j.salary_max IS NOT NULL) AS with_salary
               ${FROM} ${whereFor('postedWithin').sql}`, whereFor('postedWithin').params)
          .then((r) => r.rows[0]),
      ]).then(([sourcesF, categoriesF, typesF, workModesF, levelsF, languagesF,
        companiesF, locationsF, countriesF, citiesF, subcategoriesF, skillsF, extra]) => ({
        sources: sourcesF, categories: categoriesF, types: typesF,
        workModes: workModesF, levels: levelsF, languages: languagesF,
        companies: companiesF, locations: locationsF, skills: skillsF,
        countries: countriesF, cities: citiesF, subcategories: subcategoriesF,
        postedWithin: [
          { value: 'today', count: Number(extra.today) },
          { value: 'week', count: Number(extra.week) },
          { value: 'month', count: Number(extra.month) },
        ],
        currencies: [{ value: 'USD', count: Number(extra.with_salary) }],
      })) : Promise.resolve(null),
    ]);

    const total = Number(totalRow.rows[0].total);
    const jobs = page.rows.map((r) => mapJob(r, viewer));
    const s = statsRow.rows[0];
    return send(res, 200, {
      count: jobs.length, total, limit, offset,
      page: Math.floor(offset / limit) + 1, pages: Math.max(1, Math.ceil(total / limit)),
      jobs,
      stats: {
        openJobs: Number(s.open_jobs), freelance: Number(s.freelance || 0), companies: Number(s.companies),
        sources: Number(s.sources),
      },
      ...(facets ? { facets } : {}),
    });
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
      const name = String(b.company || 'Waziftak').trim() || 'Waziftak';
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
    return send(res, 201, { job: mapJob(created, auth) });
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
    return send(res, 200, { job: mapJob(updated, auth) });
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
