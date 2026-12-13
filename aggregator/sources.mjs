// Public job sources for the Waziftak (وظيفتك) aggregator.
//
// Only official public APIs / RSS feeds are used — no scraping of pages
// whose terms forbid it. Every job keeps its source attribution and the
// original apply URL, and applicants are sent to the source site.
//
// Politeness: one request per source per run, a descriptive User-Agent
// with a contact URL, a hard timeout, and a minimum delay between sources.
import { finalizeJob, parseSalaryText, stripHtml } from './normalize.mjs';
import { fetchTelegramChannel } from './social.mjs';
import { assertUsableBody, breakerAllows, breakerOnFailure, breakerOnSuccess, parseRetryAfter, recordSiteResult, withRetry } from './resilience.mjs';

export const USER_AGENT = 'WaziftakAggregator/1.0 (+https://hireloom-job-board.vercel.app; job aggregation with attribution, hourly)';

const TIMEOUT_MS = 30000;

async function fetchText(url, accept) {
  // Polite retry for auxiliary API/RSS sources: exponential backoff +
  // jitter on 429/5xx/network, honouring Retry-After; other 4xx stop.
  return withRetry(async () => {
    const res = await fetch(url, {
      headers: { 'user-agent': USER_AGENT, accept },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'follow',
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status} for ${url}`);
      err.status = res.status;
      if (res.status < 500 && res.status !== 429) err.nonRetryable = true;
      const retryAfterMs = parseRetryAfter(res.headers?.get?.('retry-after'));
      if (Number.isFinite(retryAfterMs)) err.retryAfterMs = retryAfterMs;
      throw err;
    }
    return assertUsableBody(res.status, await res.text(), url);
  }, { retries: 2, baseMs: 2000, maxMs: 30000 });
}
const fetchJson = async (url) => JSON.parse(await fetchText(url, 'application/json'));

// ---------- RemoteOK (public API; first array element is a legal notice) ----------
async function remoteok() {
  const data = await fetchJson('https://remoteok.com/api');
  const rows = Array.isArray(data) ? data.filter((r) => r && r.id && r.position) : [];
  return rows.map((r) => finalizeJob({
    source: 'remoteok',
    externalId: String(r.id),
    title: r.position,
    company: r.company,
    category: (r.tags || []).join(' '),
    location: r.location || 'Remote',
    type: 'Full-time',
    remote: true,
    salaryMin: r.salary_min || null,
    salaryMax: r.salary_max || null,
    skills: r.tags || [],
    description: r.description,
    applyUrl: r.apply_url || r.url,
    publishedAt: r.date,
  }));
}

// ---------- Remotive (public API) ----------
async function remotive() {
  const data = await fetchJson('https://remotive.com/api/remote-jobs?limit=100');
  return (data.jobs || []).map((r) => {
    const salary = parseSalaryText(r.salary);
    return finalizeJob({
      source: 'remotive',
      externalId: String(r.id),
      title: r.title,
      company: r.company_name,
      category: r.category,
      location: r.candidate_required_location || 'Remote',
      type: r.job_type,
      remote: true,
      salaryMin: salary.salaryMin,
      salaryMax: salary.salaryMax,
      skills: r.tags || [],
      description: r.description,
      applyUrl: r.url,
      publishedAt: r.publication_date,
    });
  });
}

// ---------- Arbeitnow (public API) ----------
async function arbeitnow() {
  const data = await fetchJson('https://www.arbeitnow.com/api/job-board-api');
  return (data.data || []).map((r) => finalizeJob({
    source: 'arbeitnow',
    externalId: r.slug,
    title: r.title,
    company: r.company_name,
    category: (r.tags || []).join(' '),
    location: r.location || (r.remote ? 'Remote' : ''),
    type: (r.job_types || [])[0],
    remote: Boolean(r.remote),
    skills: r.tags || [],
    description: r.description,
    applyUrl: r.url,
    publishedAt: r.created_at ? new Date(r.created_at * 1000).toISOString() : null,
  }));
}

// ---------- Jobicy (public API) ----------
async function jobicy() {
  const data = await fetchJson('https://jobicy.com/api/v2/remote-jobs?count=50');
  return (data.jobs || []).map((r) => {
    const annual = String(r.salaryPeriod || '').toLowerCase().includes('year');
    return finalizeJob({
      source: 'jobicy',
      externalId: String(r.id),
      title: r.jobTitle,
      company: r.companyName,
      category: (r.jobIndustry || []).join(' '),
      location: r.jobGeo || 'Remote',
      type: (r.jobType || [])[0],
      remote: true,
      salaryMin: annual ? r.annualSalaryMin : null,
      salaryMax: annual ? r.annualSalaryMax : null,
      skills: r.jobIndustry || [],
      description: r.jobDescription || r.jobExcerpt,
      applyUrl: r.url,
      publishedAt: r.pubDate,
    });
  });
}

// ---------- Himalayas (public API) ----------
async function himalayas() {
  const data = await fetchJson('https://himalayas.app/jobs/api?limit=100');
  const rows = data.jobs || data.data || [];
  return rows.map((r) => finalizeJob({
    source: 'himalayas',
    externalId: String(r.guid || r.id || r.applicationLink || r.title),
    title: r.title,
    company: r.companyName,
    category: (r.categories || []).join(' '),
    location: (r.locationRestrictions || []).join(', ') || 'Remote',
    type: r.employmentType,
    remote: true,
    salaryMin: r.minSalary || null,
    salaryMax: r.maxSalary || null,
    skills: r.categories || [],
    description: r.description || r.excerpt,
    applyUrl: r.applicationLink || r.guid,
    publishedAt: r.pubDate ? new Date(r.pubDate * 1000).toISOString() : null,
  }));
}

// ---------- RSS (We Work Remotely, Jobspresso) ----------
function parseRss(xml) {
  const items = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/g;
  const pick = (block, tag) => {
    const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
    if (!m) return '';
    return stripHtml(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
  };
  let m;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    items.push({
      title: pick(block, 'title'),
      link: pick(block, 'link'),
      description: pick(block, 'description'),
      pubDate: pick(block, 'pubDate'),
      category: pick(block, 'category'),
      region: pick(block, 'region'),
      type: pick(block, 'type'),
      company: pick(block, 'company'),
    });
  }
  return items;
}

async function weworkremotely() {
  const xml = await fetchText('https://weworkremotely.com/remote-jobs.rss', 'application/rss+xml, application/xml');
  return parseRss(xml).map((r) => {
    // WWR titles are "Company: Job Title".
    const split = r.title.indexOf(':');
    const company = split > 0 ? r.title.slice(0, split) : r.company;
    const title = split > 0 ? r.title.slice(split + 1) : r.title;
    return finalizeJob({
      source: 'weworkremotely',
      externalId: r.link,
      title,
      company,
      category: r.category,
      location: r.region || 'Remote',
      type: r.type,
      remote: true,
      skills: r.category ? [r.category] : [],
      description: r.description,
      applyUrl: r.link,
      publishedAt: r.pubDate,
    });
  });
}

async function jobspresso() {
  const xml = await fetchText('https://jobspresso.co/feed/?post_type=job_listing', 'application/rss+xml, application/xml');
  return parseRss(xml).map((r) => finalizeJob({
    source: 'jobspresso',
    externalId: r.link,
    title: r.title,
    company: r.company || 'Jobspresso listing',
    category: r.category,
    location: r.region || 'Remote',
    type: r.type,
    remote: true,
    skills: r.category ? [r.category] : [],
    description: r.description,
    applyUrl: r.link,
    publishedAt: r.pubDate,
  }));
}

// ---------- Working Nomads (public API) ----------
async function workingnomads() {
  const data = await fetchJson('https://www.workingnomads.com/api/exposed_jobs/');
  const rows = Array.isArray(data) ? data : data.jobs || [];
  return rows.map((r) => finalizeJob({
    source: 'workingnomads',
    externalId: r.url,
    title: r.title,
    company: r.company_name,
    category: r.category_name,
    location: r.location || 'Remote',
    type: 'Full-time',
    remote: true,
    skills: String(r.tags || '').split(','),
    description: r.description,
    applyUrl: r.url,
    publishedAt: r.pub_date,
  }));
}

// ---------- CryptoJobsList (public RSS) ----------
async function cryptojobslist() {
  const xml = await fetchText('https://cryptojobslist.com/rss', 'application/rss+xml, application/xml');
  return parseRss(xml).map((r) => {
    const split = r.title.lastIndexOf(' at ');
    return finalizeJob({
      source: 'cryptojobslist',
      externalId: r.link,
      title: split > 0 ? r.title.slice(0, split) : r.title,
      company: split > 0 ? r.title.slice(split + 4) : 'CryptoJobsList listing',
      category: r.category,
      location: 'Remote',
      type: 'Full-time',
      remote: true,
      skills: r.category ? [r.category] : [],
      description: r.description,
      applyUrl: r.link,
      publishedAt: r.pubDate,
    });
  });
}

// ---------- ATS public boards (companies come from sources.config.json) ----------
// Greenhouse, Lever, Ashby, SmartRecruiters and Workable all expose public
// job-board APIs meant for embedding listings. One request per company,
// sequential with delay; a failing company never blocks the others, and
// the batch is only marked complete when every company succeeded (so the
// ingest expiry sweep never expires a company that merely failed to load).
const ATS_FETCHERS = {
  async greenhouse(company) {
    // content=true carries the full (entity-encoded) description: without
    // it 64% of the board was stub text with no skills, no stated pay
    // range and nothing for search/recommendations to match on.
    const data = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${company.token}/jobs?content=true`);
    return (data.jobs || []).map((r) => finalizeJob({
      source: 'greenhouse',
      externalId: `${company.token}:${r.id}`,
      title: r.title,
      company: company.name,
      category: (r.departments || []).map((d) => d.name).join(' '),
      location: r.location?.name || 'Remote',
      type: 'Full-time',
      remote: /remote/i.test(r.location?.name || ''),
      // Departments are a category, not skills — skills are extracted
      // from the description text in finalizeJob.
      skills: [],
      description: r.content
        || `${r.title} at ${company.name} (${r.location?.name || 'Remote'}). Full description and application on the official Greenhouse board.`,
      applyUrl: r.absolute_url,
      publishedAt: r.first_published || r.updated_at,
    }));
  },
  async lever(company) {
    const data = await fetchJson(`https://api.lever.co/v0/postings/${company.token}?mode=json`);
    return (Array.isArray(data) ? data : []).map((r) => finalizeJob({
      source: 'lever',
      externalId: `${company.token}:${r.id}`,
      title: r.text,
      company: company.name,
      category: r.categories?.team || r.categories?.department || '',
      location: r.categories?.location || 'Remote',
      type: r.categories?.commitment,
      remote: /remote/i.test(r.categories?.location || '') || r.workplaceType === 'remote',
      skills: [],
      description: r.descriptionPlain || r.description,
      applyUrl: r.applyUrl || r.hostedUrl,
      publishedAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    }));
  },
  async ashby(company) {
    const data = await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${company.token}`);
    return (data.jobs || []).filter((r) => r.isListed !== false).map((r) => finalizeJob({
      source: 'ashby',
      externalId: `${company.token}:${r.id}`,
      title: r.title,
      company: company.name,
      category: r.department || r.team || '',
      location: r.location || 'Remote',
      type: r.employmentType,
      remote: Boolean(r.isRemote) || /remote/i.test(r.location || ''),
      skills: [],
      description: r.descriptionPlain || r.descriptionHtml,
      applyUrl: r.applyUrl || r.jobUrl,
      publishedAt: r.publishedAt,
    }));
  },
  async smartrecruiters(company) {
    const data = await fetchJson(
      `https://api.smartrecruiters.com/v1/companies/${company.token}/postings?limit=100`);
    return (data.content || []).map((r) => finalizeJob({
      source: 'smartrecruiters',
      externalId: `${company.token}:${r.id}`,
      title: r.name,
      company: r.company?.name || company.name,
      category: r.function?.label || r.industry?.label || '',
      location: r.location?.fullLocation || [r.location?.city, r.location?.country].filter(Boolean).join(', ') || 'Remote',
      type: r.typeOfEmployment?.label,
      remote: Boolean(r.location?.remote),
      skills: [],
      description: `${r.name} at ${r.company?.name || company.name}. Full description and application on the official SmartRecruiters board.`,
      applyUrl: `https://jobs.smartrecruiters.com/${company.token}/${r.id}`,
      publishedAt: r.releasedDate,
    }));
  },
  async workable(company) {
    const data = await fetchJson(`https://apply.workable.com/api/v1/widget/accounts/${company.token}`);
    return (data.jobs || []).map((r) => finalizeJob({
      source: 'workable',
      externalId: `${company.token}:${r.shortcode || r.id || r.url}`,
      title: r.title,
      company: company.name,
      category: r.department || '',
      location: [r.city, r.state, r.country].filter(Boolean).join(', ') || 'Remote',
      type: r.employment_type,
      remote: Boolean(r.remote) || /remote/i.test(r.workplace || ''),
      skills: [],
      description: r.description || `${r.title} at ${company.name}. Full description and application on the official Workable board.`,
      applyUrl: r.application_url || r.url,
      publishedAt: r.published_on || r.created_at,
    }));
  },
};

export async function fetchAtsSource(entry, { delayMs = 800, log = console.log } = {}) {
  const fetcher = ATS_FETCHERS[entry.id];
  if (!fetcher) throw new Error(`unknown ATS source: ${entry.id}`);
  const jobs = [];
  const companyStats = [];
  let allOk = true;
  for (const company of entry.companies || []) {
    try {
      const rows = (await fetcher(company)).filter(Boolean);
      jobs.push(...rows);
      companyStats.push({ company: company.name, jobs: rows.length });
      log(`[aggregator] ${entry.id}/${company.token}: ${rows.length} jobs`);
    } catch (err) {
      allOk = false;
      companyStats.push({ company: company.name, jobs: 0, error: String(err?.message || err) });
      log(`[aggregator] ${entry.id}/${company.token}: FAILED (${err?.message || err})`);
    }
    await sleep(delayMs);
  }
  return { jobs, complete: allOk, companyStats };
}


// ---------- Mostaql مستقل (official public RSS, verified 2026-12-13) ----------
// robots.txt only disallows /search* and /ajax/; the site advertises
// https://mostaql.com/rss in every page head ("مشاريع مستقل المفتوحة").
// Terms carry no anti-crawl clause. We store a short snippet + link back,
// never the full project text.
async function mostaql() {
  const xml = await fetchText('https://mostaql.com/rss', 'application/rss+xml, application/xml');
  return parseRss(xml).map((r) => {
    const snippet = stripHtml(r.description || '').slice(0, 300);
    return finalizeJob({
      source: 'mostaql',
      externalId: r.link,
      title: r.title,
      company: 'مشروع عمل حر على مستقل',
      category: r.category,
      location: 'Remote',
      type: 'Contract',
      remote: true,
      skills: r.category ? [r.category] : [],
      description: `${snippet}… — التفاصيل الكاملة والتقديم على مستقل عبر رابط المصدر.`,
      applyUrl: r.link,
      publishedAt: r.pubDate,
    });
  });
}

// ---------- Khamsat خمسات (public service-requests list, verified 2026-12-13) ----------
// robots.txt does not disallow /community/requests and terms carry no
// explicit anti-scraping clause, so this runs cautiously: ONE list-page
// request per cycle (60 min), title + link only, no detail pages, no
// /search or /ajax/, and it stops on any 403 (fetchText throws).
export function parseKhamsatRequests(html) {
  const seen = new Map();
  const re = /<a href="\/community\/requests\/(\d+)-[^"#]*"[^>]*>([^<]{4,160})<\/a>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const [, id, rawTitle] = m;
    if (!seen.has(id)) seen.set(id, stripHtml(rawTitle).trim());
  }
  return [...seen.entries()].map(([id, title]) => ({ id, title }));
}

async function khamsat() {
  const html = await fetchText('https://khamsat.com/community/requests', 'text/html');
  return parseKhamsatRequests(html).map(({ id, title }) => finalizeJob({
    source: 'khamsat',
    externalId: `khamsat-${id}`,
    title,
    company: 'طلب خدمة على خمسات',
    location: 'Remote',
    type: 'Contract',
    remote: true,
    skills: [],
    description: `طلب خدمة منشور على خمسات: ${title}. التفاصيل الكاملة وتقديم العرض على خمسات عبر رابط المصدر.`,
    applyUrl: `https://khamsat.com/community/requests/${id}`,
    publishedAt: null,
  }));
}


// ---------- GlobalJobs.org (public RSS, verified 2026-12-13) ----------
// International/NGO/government board. robots.txt: Allow: / and explicitly
// welcomes AI crawlers; llms.txt advertises the RSS feed to job seekers;
// terms carry no anti-scraping clause. Snippet + link back only.
export function parseGlobalJobsTitle(raw) {
  const m = String(raw || '').match(/^(.*?) job in (.+)$/i);
  return m ? { title: m[1].trim(), location: m[2].trim() }
           : { title: String(raw || '').trim(), location: 'Global' };
}

async function globaljobs() {
  const xml = await fetchText('https://www.globaljobs.org/jobs/feed.rss', 'application/rss+xml, application/xml');
  return parseRss(xml).slice(0, 150).map((r) => {
    const { title, location } = parseGlobalJobsTitle(r.title);
    const snippet = stripHtml(r.description || '').slice(0, 300);
    return finalizeJob({
      source: 'globaljobs',
      externalId: r.link,
      title,
      company: 'منظمة دولية عبر GlobalJobs',
      category: 'Operations',
      location,
      type: 'Full-time',
      remote: /remote/i.test(location),
      skills: [],
      description: `${snippet}… — التفاصيل الكاملة والتقديم على GlobalJobs عبر رابط المصدر.`,
      applyUrl: r.link,
      publishedAt: r.pubDate,
    });
  });
}

// ---------- Hacker News "Who is hiring?" (Algolia HN API, verified 2026-12-13) ----------
// Monthly thread by user whoishiring; top-level comments follow the
// convention "Company | Role | Location | …". The Algolia HN API is a
// public API built for exactly this kind of read access. We keep a short
// snippet + link back to the HN comment; applying happens via the contact
// details in the original post.
export function parseHnHiringComment(comment) {
  const text = stripHtml(comment?.text || '').replace(/\s+/g, ' ').trim();
  if (!text || !comment?.id) return null;
  // Header is the first paragraph ("Company | Role | …"); the body follows.
  const head = stripHtml(String(comment.text).split(/<p>/i)[0]).replace(/\s+/g, ' ').trim().slice(0, 240);
  const parts = head.split('|').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const [company, ...rest] = parts;
  if (company.length < 2 || company.length > 80) return null;
  // Role = segment with a role keyword if any, else first segment that is
  // not a work-mode/location/salary token ("City, ST" counts as location).
  const modeRe = /^(remote|onsite|on-site|hybrid|full[- ]?time|part[- ]?time|contract|intern(ship)?)\b/i;
  const roleRe = /\b(engineer|developer|designer|manager|scientist|analyst|architect|lead|head|director|specialist|consultant|administrator|devops|sre|qa|product|marketing|sales|support|recruiter|writer|editor|founder|intern|cto|ceo|vp)\b/i;
  const isLocation = (p) => modeRe.test(p) || /^[A-Z][\w .'-]+,\s*[A-Z]{2}\b/.test(p) || /^\$/.test(p);
  const roleSeg = rest.find((p) => roleRe.test(p) && p.length <= 90)
    || rest.find((p) => !isLocation(p) && p.length >= 3 && p.length <= 90);
  const locationSeg = rest.find((p) => /remote|onsite|on-site|hybrid/i.test(p))
    || rest.find((p) => /,/.test(p) && p.length <= 60);
  const title = roleSeg || 'وظيفة تقنية';
  const location = (locationSeg || 'Remote').slice(0, 80);
  // Only trust salary parsing when an explicit $ amount is in the header.
  const salary = /\$\s?\d/.test(head) ? parseSalaryText(head) : { salaryMin: null, salaryMax: null };
  return finalizeJob({
    source: 'hackernews',
    externalId: `hn-${comment.id}`,
    title,
    company,
    category: 'Engineering',
    location,
    type: /contract/i.test(head) ? 'Contract' : 'Full-time',
    remote: /remote/i.test(head),
    salaryMin: salary.salaryMin,
    salaryMax: salary.salaryMax,
    skills: [],
    description: `${text.slice(0, 500)}… — المنشور الأصلي وبيانات التواصل على Hacker News عبر رابط المصدر.`,
    applyUrl: `https://news.ycombinator.com/item?id=${comment.id}`,
    publishedAt: comment.created_at || null,
  });
}

async function hackernews() {
  const search = await fetchJson(
    'https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring'
    + '&query=' + encodeURIComponent('Who is hiring') + '&hitsPerPage=5',
  );
  const thread = (search.hits || []).find((h) => /^Ask HN: Who is hiring\?/i.test(h.title || ''));
  if (!thread) throw new Error('hackernews: no current Who is hiring thread found');
  const item = await fetchJson(`https://hn.algolia.com/api/v1/items/${thread.objectID}`);
  return (item.children || []).map(parseHnHiringComment).filter(Boolean);
}

export const SOURCES = {
  remoteok,
  remotive,
  arbeitnow,
  jobicy,
  himalayas,
  weworkremotely,
  jobspresso,
  workingnomads,
  cryptojobslist,
  mostaql,
  khamsat,
  globaljobs,
  hackernews,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Fetch registry sources sequentially (priority order) with polite delays.
 * A failing source is reported, never fatal to the others. Browser-kind
 * sources are handled by browser-bot.mjs and skipped here unless a
 * browserFetcher is injected.
 * Returns { results: [{source, jobs, complete, stats}], failures }.
 */
export async function fetchAllSources({ registry = null, only = null, delayMs = 1500, log = console.log, browserFetcher = null, health = null } = {}) {
  const { loadRegistry } = await import('./registry.mjs');
  const reg = registry || loadRegistry();
  const entries = reg.sources.filter((s) => s.enabled && (!only || only.includes(s.id)));
  const results = [];
  const failures = [];
  for (const entry of entries) {
    const started = Date.now();
    // Circuit breaker for non-browser sources (browser sites have their
    // own per-site breakers inside browser-bot.mjs).
    if (health && entry.kind !== 'browser') {
      const breaker = breakerAllows(health.sites?.[entry.id]?.breaker);
      if (!breaker.allowed) {
        failures.push({ source: entry.id, error: `circuit breaker open until ${new Date(breaker.retryAt).toISOString()}` });
        log(`[aggregator] ${entry.id}: circuit breaker open — skipped this run`);
        continue;
      }
    }
    try {
      let jobs;
      let complete = true;
      let stats = {};
      if (entry.kind === 'social') {
        // Public Telegram channel previews (t.me/s/<channel>), no login.
        jobs = []; let allOk = true; const channelStats = [];
        for (const channel of (entry.channels || []).filter((c) => c.enabled !== false)) {
          try {
            const r = await fetchTelegramChannel(channel, { fetchText });
            jobs.push(...r.jobs);
            channelStats.push({ channel: channel.username, posts: r.posts, jobs: r.jobs.length });
            log(`[aggregator] telegram/${channel.username}: ${r.posts} posts -> ${r.jobs.length} jobs`);
          } catch (err) {
            allOk = false;
            channelStats.push({ channel: channel.username, posts: 0, jobs: 0, error: String(err?.message || err) });
            log(`[aggregator] telegram/${channel.username}: FAILED (${err?.message || err})`);
          }
          await sleep(1200);
        }
        complete = allOk; stats.channels = channelStats;
      } else if (entry.kind === 'ats') {
        ({ jobs, complete, companyStats: stats.companies } = await fetchAtsSource(entry, { log }));
      } else if (entry.kind === 'browser') {
        if (!browserFetcher) {
          log(`[aggregator] ${entry.id}: skipped (browser bot not enabled in this run)`);
          continue;
        }
        // Primary layer: every site is its own ingest source with its own
        // completeness/cache/health, so one broken board never expires or
        // blocks the others.
        const browserResult = await browserFetcher(entry, { log, health });
        for (const siteResult of browserResult.siteResults || []) {
          results.push({
            source: siteResult.source, jobs: siteResult.jobs,
            complete: siteResult.complete,
            stats: { ...siteResult.stats, priority: entry.priority },
          });
          log(`[aggregator] ${siteResult.source}: ${siteResult.jobs.length} jobs${siteResult.complete ? '' : ' (partial/cache — expiry sweep skipped)'}`);
        }
        await sleep(delayMs);
        continue;
      } else {
        const fetcher = SOURCES[entry.id];
        if (!fetcher) throw new Error(`no fetcher for source ${entry.id}`);
        jobs = (await fetcher()).filter(Boolean);
      }
      jobs = jobs.slice(0, entry.limit || 400);
      let sourceHealth = null;
      if (health) {
        sourceHealth = recordSiteResult(health, entry.id, {
          ok: true, jobs: jobs.length, durationMs: Date.now() - started, mode: entry.kind,
        });
        sourceHealth.breaker = breakerOnSuccess(health.sites[entry.id]?.breaker);
      }
      results.push({
        source: entry.id, jobs, complete,
        stats: { ...stats, durationMs: Date.now() - started, priority: entry.priority, health: sourceHealth },
      });
      log(`[aggregator] ${entry.id}: ${jobs.length} jobs${complete ? '' : ' (partial — expiry sweep skipped)'}`);
    } catch (err) {
      failures.push({ source: entry.id, error: String(err?.message || err) });
      if (health) {
        const failedHealth = recordSiteResult(health, entry.id, {
          ok: false, jobs: 0, durationMs: Date.now() - started,
          error: err?.message || err, mode: entry.kind,
        });
        failedHealth.breaker = breakerOnFailure(health.sites[entry.id]?.breaker);
        if (failedHealth.status === 'alert') {
          log(`[aggregator] ALERT ${entry.id}: ${failedHealth.consecutiveFailures} consecutive failures, last success ${failedHealth.lastSuccessAt || 'never'}`);
        }
      }
      log(`[aggregator] ${entry.id}: FAILED (${err?.message || err})`);
    }
    await sleep(delayMs);
  }
  return { results, failures, health, alerts: health?.alerts || [] };
}
