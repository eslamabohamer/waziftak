#!/usr/bin/env node
// Source discovery: mine the domains of apply URLs we already see (from
// browser-bot caches / any jobs JSON) for legitimate new source
// candidates, and write aggregator/source-suggestions.json.
//
// Suggestions are NEVER auto-enabled: each candidate must pass the same
// live robots.txt + terms verification as the current browser sites
// (see README audit) before a human/agent adds it to sources.config.json
// with selectors.
//
// Usage:
//   node aggregator/discover.mjs --from-cache
//   cat jobs.json | node aggregator/discover.mjs
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadRegistry } from './registry.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SUGGESTIONS_PATH = path.join(HERE, 'source-suggestions.json');

// Domains already covered by a source, or known non-candidates (login
// walls / terms forbid automated access — do not re-suggest them).
export const KNOWN_OR_REJECTED = new Set([
  'remoteok.com', 'remotive.com', 'arbeitnow.com', 'jobicy.com',
  'himalayas.app', 'workingnomads.com', 'weworkremotely.com',
  'jobspresso.co', 'cryptojobslist.com', 'nodesk.co', 'vuejobs.com',
  'elixirjobs.net', 'authenticjobs.com', 'djangojobs.net', 'python.org',
  'boards.greenhouse.io', 'jobs.lever.co', 'jobs.ashbyhq.com',
  'jobs.smartrecruiters.com', 'apply.workable.com', 't.me',
  'linkedin.com', 'indeed.com', 'glassdoor.com', 'facebook.com',
  'wuzzuf.net', 'bayt.com', 'wellfound.com', 'dribbble.com',
  'ycombinator.com', 'news.ycombinator.com', 'larajobs.com',
  'cryptocurrencyjobs.co', 'akhtaboot.com', 'jobzella.com',
]);

export function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
}

/**
 * Rank candidate domains by how many distinct jobs link to them.
 * jobs: [{applyUrl, company, title, source}]
 */
export function discoverCandidates(jobs, { known = KNOWN_OR_REJECTED, minJobs = 2 } = {}) {
  const byDomain = new Map();
  for (const job of jobs || []) {
    const domain = domainOf(job.applyUrl || job.url || '');
    if (!domain || known.has(domain)) continue;
    const entry = byDomain.get(domain) || {
      domain, jobs: 0, companies: new Set(), viaSources: new Set(), sampleApplyUrl: job.applyUrl,
    };
    entry.jobs += 1;
    if (job.company) entry.companies.add(job.company);
    if (job.source) entry.viaSources.add(job.source);
    byDomain.set(domain, entry);
  }
  return [...byDomain.values()]
    .filter((e) => e.jobs >= minJobs)
    .sort((a, b) => b.jobs - a.jobs)
    .map((e) => ({
      domain: e.domain,
      jobsSeen: e.jobs,
      companies: [...e.companies].slice(0, 5),
      viaSources: [...e.viaSources],
      sampleApplyUrl: e.sampleApplyUrl,
      status: 'unverified',
      nextSteps: [
        'Fetch https://' + e.domain + '/robots.txt and confirm the listing path is allowed for *',
        'Read the site terms: reject if automated access/scraping is forbidden',
        'Confirm public listing page (no login/CAPTCHA) and craft selectors',
        'Only then add to sources.config.json browser sites (enabled) with an audit note',
      ],
    }));
}

function jobsFromCache(cacheDir = path.join(HERE, '.cache')) {
  if (!existsSync(cacheDir)) return [];
  const jobs = [];
  for (const file of readdirSync(cacheDir).filter((f) => f.endsWith('.json'))) {
    try {
      const snapshot = JSON.parse(readFileSync(path.join(cacheDir, file), 'utf8'));
      jobs.push(...(snapshot.jobs || []));
    } catch { /* skip corrupt cache */ }
  }
  return jobs;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  let jobs = [];
  if (process.argv.includes('--from-cache')) {
    jobs = jobsFromCache();
  } else {
    const input = readFileSync(0, 'utf8');
    const parsed = JSON.parse(input || '[]');
    jobs = Array.isArray(parsed) ? parsed : parsed.jobs || [];
  }
  // Also exclude domains of configured browser sites dynamically.
  const registry = loadRegistry();
  const known = new Set(KNOWN_OR_REJECTED);
  for (const source of registry.sources) {
    for (const site of source.sites || []) {
      const d = domainOf(site.url);
      if (d) known.add(d);
    }
  }
  const candidates = discoverCandidates(jobs, { known });
  const out = {
    generatedAt: new Date().toISOString(),
    jobsScanned: jobs.length,
    note: 'Candidates only — never auto-enabled. Verify robots.txt + terms live before adding to sources.config.json.',
    candidates,
  };
  writeFileSync(SUGGESTIONS_PATH, JSON.stringify(out, null, 2));
  console.log(`[discover] scanned ${jobs.length} jobs, ${candidates.length} candidate domain(s) -> ${SUGGESTIONS_PATH}`);
  for (const c of candidates.slice(0, 15)) console.log(`  ${c.domain}: ${c.jobsSeen} jobs via ${c.viaSources.join(',')}`);
}
