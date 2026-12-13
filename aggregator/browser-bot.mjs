// Browser bot layer — a PRIMARY, parallel source layer next to the APIs
// (APIs can die or change terms; public listing pages with attribution are
// the durable fallback). Each configured site is its own ingest source
// (`browser-<siteId>`) so expiry, cache and health are per-site.
//
// Rules baked in (non-negotiable):
//   - Public pages only. No automated login, no fake accounts, no CAPTCHA
//     or bot-protection bypass. If a page blocks us, we stop and report.
//   - A site is enabled in sources.config.json only after live verification
//     that robots.txt allows the listing path AND its terms do not forbid
//     automated access (see README "Browser bot" for the audit table).
//   - robots.txt is fetched and honoured before every site (and every
//     pagination URL); Crawl-delay is respected; disallowed paths skipped.
//   - Polite pacing: delay between pages/sites, small page caps,
//     descriptive User-Agent with a contact URL, exponential-backoff
//     retries with jitter (never on robots/CAPTCHA/401/403), a per-site
//     circuit breaker with half-open probing, and round-robin rotation of
//     site order so no site is always last.
//   - Last-good cache: a failed site re-sends its last successful snapshot
//     (complete=false, so nothing expires) until the snapshot is too old.
//   - Health: aggregator/.health.json tracks last success/failure, job
//     counts, duration, mode, cache use and breaker state per site, with
//     ALERT log lines after repeated failures; the same health object is
//     sent with ingest and readable via GET /api/health.
//
// Runtime modes (AGGREGATOR_BROWSER_MODE=auto|playwright|http):
//   - playwright: real Chromium rendering (InstaBox). Install once:
//       npm i -D playwright && npx playwright install --with-deps chromium
//   - http: polite fetch + the same selector extraction on static HTML.
//     Works for server-rendered boards; JS-only boards extract 0 and are
//     reported as failures (cache fallback), never silently faked.
//   - auto (default): Playwright when available, else HTTP fallback.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { finalizeJob, stripHtml } from './normalize.mjs';
import { USER_AGENT } from './sources.mjs';
import {
  assertUsableBody, loadHealth, loadSiteCache, recordSiteResult, rotateSites, saveHealth,
  saveSiteCache, sleep, withRetry, parseRetryAfter,
  breakerAllows, breakerOnFailure, breakerOnSuccess,
} from './resilience.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_CACHE_DIR = process.env.AGGREGATOR_CACHE_DIR || path.join(HERE, '.cache');
export const DEFAULT_HEALTH_PATH = process.env.AGGREGATOR_HEALTH || path.join(HERE, '.health.json');

export function siteSourceId(site) {
  return site?.id ? `browser-${site.id}` : 'browser';
}

// ---------- robots.txt ----------
/** Minimal robots.txt parser: returns true when `path` is allowed for us. */
export function robotsAllows(robotsText, pathName) {
  if (!robotsText) return true;
  const groups = [];
  let current = null;
  for (const rawLine of String(robotsText).split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const k = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (k === 'user-agent') {
      if (!current || current.rules.length) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
    } else if (current && (k === 'disallow' || k === 'allow' || k === 'crawl-delay')) {
      current.rules.push({ type: k, path: value });
    }
  }
  const applicable = groups.filter((g) =>
    g.agents.some((a) => a === '*' || USER_AGENT.toLowerCase().includes(a)));
  let best = null;
  for (const group of applicable) {
    for (const rule of group.rules) {
      if (!rule.path || rule.type === 'crawl-delay') continue;
      // Escape regex chars (including '?', so "Disallow: /*?" means
      // "any URL with a query string", not "everything"), then expand *.
      const pattern = rule.path
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\\\$$/, '$');
      if (new RegExp(`^${pattern}`).test(pathName)) {
        if (!best || rule.path.length > best.path.length) best = rule;
      }
    }
  }
  return !best || best.type === 'allow';
}

/** Crawl-delay (seconds) declared for us / '*', or 0. */
export function robotsCrawlDelay(robotsText) {
  if (!robotsText) return 0;
  let agents = [];
  let delay = 0;
  for (const rawLine of String(robotsText).split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) { agents = []; continue; }
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const k = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (k === 'user-agent') agents.push(value.toLowerCase());
    else if (k === 'crawl-delay' && agents.some((a) => a === '*' || USER_AGENT.toLowerCase().includes(a))) {
      const n = Number(value);
      if (Number.isFinite(n) && n > delay) delay = n;
    }
  }
  return delay;
}

/**
 * Detailed robots check. 404/no robots => allowed by convention.
 * 5xx or network failure => NOT allowed this run (per robots spec, a
 * server error means "assume full disallow" until it recovers); the site
 * falls back to its last-good cache instead of crawling blind.
 */
export async function checkRobotsDetailed(url, fetchImpl = fetch) {
  const u = new URL(url);
  try {
    const res = await fetchImpl(`${u.origin}/robots.txt`, {
      headers: { 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 404 || res.status === 410) return { allowed: true, status: res.status, crawlDelaySec: 0, reason: 'no robots.txt' };
    if (!res.ok) return { allowed: false, status: res.status, crawlDelaySec: 0, reason: `robots.txt HTTP ${res.status}` };
    const text = await res.text();
    const target = u.pathname + u.search;
    return {
      allowed: robotsAllows(text, target),
      status: res.status,
      crawlDelaySec: robotsCrawlDelay(text),
      reason: robotsAllows(text, target) ? 'allowed' : `disallowed: ${target}`,
    };
  } catch (err) {
    return { allowed: false, status: 0, crawlDelaySec: 0, reason: `robots.txt fetch failed: ${err?.message || err}` };
  }
}

export async function checkRobots(url, fetchImpl = fetch) {
  return (await checkRobotsDetailed(url, fetchImpl)).allowed;
}

// ---------- static HTML extraction (same selectors as Playwright) ----------
// Supported selector subset (enough for real boards, unit-tested):
//   tag, .class, tag.class, .a.b, #id, [attr], [attr="v"], [attr*="v"],
//   descendant chains "li.job h3 a", and a trailing "@attr" to read an
//   attribute instead of text (e.g. "time@datetime", "img@alt").
// Playwright mode passes selectors to querySelectorAll, so full CSS works
// there; keep config selectors inside this subset so HTTP fallback matches.
function parseSimpleSelector(part) {
  const attrMatch = part.match(/\[([a-z0-9-_]+)(?:(\*?=)["']?([^"'\]]*)["']?)?\]/i);
  const withoutAttr = part.replace(/\[[^\]]*\]/, '');
  const idMatch = withoutAttr.match(/#([a-z0-9-_]+)/i);
  const classes = [...withoutAttr.matchAll(/\.([a-z0-9-_]+)/gi)].map((m) => m[1]);
  const tag = withoutAttr.replace(/[.#][a-z0-9-_]+/gi, '').trim().toLowerCase() || null;
  return {
    tag: tag && tag !== '*' ? tag : null,
    classes,
    id: idMatch ? idMatch[1] : null,
    attr: attrMatch ? { name: attrMatch[1].toLowerCase(), op: attrMatch[2] || null, value: attrMatch[3] || '' } : null,
  };
}

function attrValue(attrs, name) {
  const m = String(attrs || '').match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
}

function matchesSimple(tag, attrs, sel) {
  if (sel.tag && tag.toLowerCase() !== sel.tag) return false;
  if (sel.classes.length) {
    const have = (attrValue(attrs, 'class') || '').split(/\s+/);
    if (!sel.classes.every((c) => have.includes(c))) return false;
  }
  if (sel.id && attrValue(attrs, 'id') !== sel.id) return false;
  if (sel.attr) {
    const v = attrValue(attrs, sel.attr.name);
    if (v === null) return false;
    if (sel.attr.op === '=' && v !== sel.attr.value) return false;
    if (sel.attr.op === '*=' && !v.includes(sel.attr.value)) return false;
  }
  return true;
}

export function findHtmlBlocks(html, selector) {
  const parts = String(selector || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  let blocks = [html];
  for (const part of parts) {
    const sel = parseSimpleSelector(part);
    const next = [];
    for (const block of blocks) {
      const openRe = /<([a-z0-9]+)(\s[^>]*)?>/gi;
      let match;
      while ((match = openRe.exec(block)) !== null) {
        const [openTag, tag, attrs = ''] = match;
        if (!matchesSimple(tag, attrs, sel)) continue;
        if (/\s\/>$/.test(openTag) || /^(img|br|hr|input|meta|link)$/i.test(tag)) { // unquoted href=/path/> is NOT self-closing
          next.push(openTag);
          continue;
        }
        let depth = 1;
        const scan = new RegExp(`<(/?)${tag}(\\s[^>]*)?>`, 'gi');
        scan.lastIndex = openRe.lastIndex;
        let inner;
        while ((inner = scan.exec(block)) !== null) {
          depth += inner[1] ? -1 : 1;
          if (depth === 0) break;
        }
        const end = inner ? scan.lastIndex : block.length;
        next.push(block.slice(match.index, end));
        openRe.lastIndex = end; // do not descend into a matched item again
      }
    }
    blocks = next;
    if (!blocks.length) break;
  }
  return blocks;
}

function splitAttrSelector(selector) {
  const m = String(selector || '').match(/^(.*?)@([a-z0-9-_]+)$/i);
  return m ? { selector: m[1], attr: m[2].toLowerCase() } : { selector, attr: null };
}

function pickText(block, selector) {
  if (!selector) return '';
  const { selector: sel, attr } = splitAttrSelector(selector);
  const blocks = findHtmlBlocks(block, sel);
  if (!blocks.length) return '';
  if (attr) {
    const open = blocks[0].match(/^<[a-z0-9]+(\s[^>]*)?>/i);
    return attrValue(open?.[1] || '', attr) || '';
  }
  return stripHtml(blocks[0]);
}

function pickAllText(block, selector) {
  if (!selector) return [];
  const { selector: sel, attr } = splitAttrSelector(selector);
  return findHtmlBlocks(block, sel).map((b) => {
    if (attr) {
      const open = b.match(/^<[a-z0-9]+(\s[^>]*)?>/i);
      return attrValue(open?.[1] || '', attr) || '';
    }
    return stripHtml(b);
  }).filter(Boolean);
}

function pickHref(block, selector, baseUrl) {
  const candidates = selector ? findHtmlBlocks(block, selector) : [block];
  for (const candidate of candidates) {
    // The matched element itself may be the anchor, or contain one.
    const m = candidate.match(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    const href = m ? (m[1] ?? m[2] ?? m[3]) : null;
    if (href) {
      try { return new URL(href.replace(/&amp;/g, '&'), baseUrl).href; } catch { return ''; }
    }
  }
  return '';
}

/** Next-page URL from a "next" selector in static HTML, or null. */
export function extractNextHref(html, site, pageUrl = site.url) {
  if (!site.selectors?.next) return null;
  return pickHref(html, site.selectors.next, pageUrl) || null;
}

function shapeJob(site, row, pageUrl) {
  let title = row.title || '';
  let company = row.company || '';
  // "Company: Title" (We Work Remotely style) or "Title at Company".
  if (site.splitTitleCompany === 'colon' && title.includes(':') && !company) {
    const i = title.indexOf(':');
    company = title.slice(0, i).trim();
    title = title.slice(i + 1).trim();
  } else if (site.splitTitleCompany === 'at' && !company) {
    const m = title.match(/^(.*?)\s+at\s+(.+)$/i);
    if (m) { title = m[1].trim(); company = m[2].trim(); }
  }
  // Company block that also contains the title (Python Job Board style:
  // "New <Title> <Company>"): strip the title and badge words back out.
  if (company && title && company.includes(title)) {
    company = company.replace(title, ' ').replace(/^\s*new\b/i, ' ').replace(/\s+/g, ' ').trim();
  }
  // "Company - Location" / "Company · Location" meta lines.
  let location = row.location || '';
  if (site.companyMetaSeparator && company.includes(site.companyMetaSeparator)) {
    const [c, ...rest] = company.split(site.companyMetaSeparator);
    company = c.trim();
    if (!location) location = rest.join(site.companyMetaSeparator).trim();
  }
  // Jobspresso-style crawl list: "Title at Company (Location)" in item text.
  if (site.parseAtCompanyFromText && !company) {
    const m = String(row.text || '').match(/\bat\s+(.+?)(?:\s*\(([^)]+)\))?\s*(?:\w{3,9}\s+\d{1,2},?\s+\d{4})?\s*$/i);
    if (m) { company = m[1].trim(); if (!location && m[2]) location = m[2].trim(); }
  }
  return finalizeJob({
    source: siteSourceId(site),
    externalId: row.href,
    title,
    company: company || (site.companyFallback === false ? '' : site.name),
    location: location || site.defaultLocation || 'Remote',
    type: row.type || site.defaultType || 'Full-time',
    remote: site.remoteDefault === false ? /remote/i.test(row.text || '') : true,
    salaryText: row.salary || '',
    skills: row.tags || [],
    description: row.text,
    applyUrl: row.href,
    publishedAt: row.date || null,
  });
}

/** Extract normalized jobs from a saved/static listing page. */
export function extractJobsFromHtml(html, site, pageUrl = site.url) {
  const selectors = site.selectors || {};
  return findHtmlBlocks(html, selectors.item || '.job-listing')
    .map((block) => shapeJob(site, {
      title: pickText(block, selectors.title),
      company: pickText(block, selectors.company),
      location: pickText(block, selectors.location),
      type: pickText(block, selectors.type),
      salary: pickText(block, selectors.salary),
      date: pickText(block, selectors.date),
      tags: pickAllText(block, selectors.tags),
      href: pickHref(block, selectors.link || 'a', pageUrl),
      text: stripHtml(block),
    }, pageUrl))
    .filter(Boolean);
}

// ---------- page fetching (Playwright or HTTP, same extraction) ----------
const CHALLENGE_RE = /captcha|verify you are human|are you a robot|attention required|sign in to continue|log in to continue/i;

function httpError(status, url, retryAfterMs) {
  const err = new Error(`HTTP ${status} for ${url}`);
  err.status = status;
  if (status === 401 || status === 403 || status === 404 || status === 410) err.nonRetryable = true;
  if (Number.isFinite(retryAfterMs)) err.retryAfterMs = retryAfterMs;
  return err;
}

async function fetchPageHttp(url, { fetchImpl }) {
  const res = await fetchImpl(url, {
    headers: { 'user-agent': USER_AGENT, accept: 'text/html' },
    signal: AbortSignal.timeout(30000),
    redirect: 'follow',
  });
  if (!res.ok) throw httpError(res.status, url, parseRetryAfter(res.headers?.get?.('retry-after')));
  const html = assertUsableBody(res.status, await res.text(), url);
  if (CHALLENGE_RE.test(stripHtml(html).slice(0, 4000))) {
    const err = new Error(`challenge/login wall at ${url} — stopping, no bypass attempted`);
    err.nonRetryable = true;
    throw err;
  }
  return { html, finalUrl: res.url || url };
}

async function fetchPagePlaywright(context, url, site) {
  const page = await context.newPage();
  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    const status = response?.status() || 0;
    if (status >= 400) {
      throw httpError(status, url, parseRetryAfter(response.headers?.()['retry-after']));
    }
    // Give JS boards a bounded chance to render the listings.
    if (site.selectors?.item) {
      await page.waitForSelector(site.selectors.item, { timeout: site.waitMs || 12000 }).catch(() => {});
    }
    if (site.scrollTimes) {
      for (let i = 0; i < Math.min(site.scrollTimes, 3); i += 1) {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => {});
        await page.waitForTimeout(800);
      }
    }
    const text = await page.evaluate(() => document.body?.innerText?.slice(0, 4000) || '');
    if (CHALLENGE_RE.test(text)) {
      const err = new Error(`challenge/login wall at ${url} — stopping, no bypass attempted`);
      err.nonRetryable = true;
      throw err;
    }
    const rows = await page.$$eval(site.selectors.item, (items, selectors) => items.map((el) => {
      const pick = (sel) => {
        if (!sel) return '';
        const m = sel.match(/^(.*?)@([a-z0-9-_]+)$/i);
        const node = m ? el.querySelector(m[1]) : el.querySelector(sel);
        if (!node) return '';
        return (m ? node.getAttribute(m[2]) || '' : node.textContent?.trim() || '');
      };
      const pickAll = (sel) => (sel
        ? [...el.querySelectorAll(sel.replace(/@[a-z0-9-_]+$/i, ''))].map((n) => n.textContent?.trim() || '').filter(Boolean)
        : []);
      const linkNode = selectors.link ? el.querySelector(selectors.link) : el.querySelector('a');
      const anchor = el.tagName === 'A' ? el : (linkNode?.tagName === 'A' ? linkNode : linkNode?.querySelector('a'));
      return {
        title: pick(selectors.title),
        company: pick(selectors.company),
        location: pick(selectors.location),
        type: pick(selectors.type),
        salary: pick(selectors.salary),
        date: pick(selectors.date),
        tags: pickAll(selectors.tags),
        href: anchor ? anchor.href : '',
        text: el.textContent?.replace(/\s+/g, ' ').trim() || '',
      };
    }), site.selectors).catch(() => []);
    const nextHref = site.selectors?.next
      ? await page.$eval(site.selectors.next, (el) => (el.tagName === 'A' ? el.href : el.querySelector('a')?.href || '')).catch(() => '')
      : '';
    return { rows, nextHref: nextHref || null, finalUrl: page.url() };
  } finally {
    await page.close().catch(() => {});
  }
}

function pageUrlsFor(site) {
  const maxPages = Math.max(1, Math.min(site.maxPages || 1, 10));
  if (!site.pageUrlTemplate) return null; // follow next-selector instead
  const urls = [site.url];
  const start = site.pageStart ?? 2;
  for (let p = start; urls.length < maxPages; p += 1) {
    urls.push(site.pageUrlTemplate.replace('{page}', String(p)));
  }
  return urls;
}

async function fetchSiteOnce(site, { mode, context, fetchImpl, sleepImpl, log, delayMs }) {
  const maxPages = Math.max(1, Math.min(site.maxPages || 1, 10));
  const planned = pageUrlsFor(site);
  const visited = new Set();
  const jobs = [];
  let url = site.url;
  let pages = 0;
  while (url && pages < maxPages && !visited.has(url)) {
    visited.add(url);
    const robots = await checkRobotsDetailed(url, fetchImpl);
    if (!robots.allowed) {
      const err = new Error(`robots.txt ${robots.reason} — skipped`);
      err.nonRetryable = true;
      throw err;
    }
    const pageDelay = Math.max(delayMs, (robots.crawlDelaySec || 0) * 1000);
    let nextHref = null;
    if (mode === 'playwright') {
      const r = await fetchPagePlaywright(context, url, site);
      for (const row of r.rows) {
        const job = shapeJob(site, row, r.finalUrl);
        if (job) jobs.push(job);
      }
      nextHref = r.nextHref;
    } else {
      const r = await fetchPageHttp(url, { fetchImpl });
      jobs.push(...extractJobsFromHtml(r.html, site, r.finalUrl));
      nextHref = extractNextHref(r.html, site, r.finalUrl);
    }
    pages += 1;
    log(`[browser-bot] ${site.id} page ${pages}: ${jobs.length} listings so far (${mode})`);
    url = planned ? planned[pages] || null : nextHref;
    if (url && pages < maxPages) await sleepImpl(pageDelay);
  }
  const byId = new Map();
  for (const job of jobs) if (!byId.has(job.externalId)) byId.set(job.externalId, job);
  return { jobs: [...byId.values()], pages };
}

/**
 * Run all enabled browser sites. Returns per-site results (each its own
 * ingest source), the combined jobs, overall completeness (true only when
 * every site succeeded fresh), health and alerts.
 */
export async function runBrowserSites(entry, {
  log = console.log,
  fetchImpl = fetch,
  sleepImpl = sleep,
  random = Math.random,
  nowFn = Date.now,
  cacheDir = DEFAULT_CACHE_DIR,
  healthPath = DEFAULT_HEALTH_PATH,
  health = null,
  mode = process.env.AGGREGATOR_BROWSER_MODE || 'auto',
  playwrightLoader = null,
} = {}) {
  const sites = (entry.sites || []).filter((s) => s.enabled);
  const alertAfter = entry.alertAfterFailures || 3;
  const cacheMaxAgeMs = (entry.cacheMaxAgeHours || 72) * 3600 * 1000;
  const healthState = health || loadHealth(healthPath);
  const ordered = rotateSites(sites, healthState.rotationOffset || 0);
  healthState.rotationOffset = (healthState.rotationOffset || 0) + 1;
  if (ordered.length > 1) log(`[browser-bot] rotation order: ${ordered.map((s) => s.id).join(' -> ')}`);

  // Resolve runtime mode once for the whole run.
  let context = null;
  let browser = null;
  let effectiveMode = mode;
  if (mode !== 'http') {
    try {
      const pw = playwrightLoader ? await playwrightLoader() : await import('playwright');
      const proxy = proxyFromEnv();
      browser = await pw.chromium.launch({ headless: true, ...(proxy ? { proxy } : {}) });
      context = await browser.newContext({ userAgent: USER_AGENT });
      effectiveMode = 'playwright';
    } catch (err) {
      if (mode === 'playwright') throw new Error(`playwright mode requested but unavailable: ${err?.message || err}`);
      effectiveMode = 'http';
      log(`[browser-bot] Playwright unavailable (${String(err?.message || err).slice(0, 160)}); HTTP extraction fallback with same selectors`);
    }
  }

  const siteResults = [];
  try {
    for (const [index, site] of ordered.entries()) {
      const started = nowFn();
      const delayMs = Math.max(1000, site.delayMs || entry.delayMs || 4000);
      const limit = site.limit || entry.siteLimit || 200;
      const breaker = breakerAllows(healthState.sites[site.id]?.breaker, { now: nowFn() });
      let result;
      if (!breaker.allowed) {
        // Circuit open: do not touch the site; serve cache, stay incomplete.
        const cached = loadSiteCache(cacheDir, site.id, { now: nowFn(), maxAgeMs: cacheMaxAgeMs });
        const error = `circuit breaker open until ${new Date(breaker.retryAt).toISOString()}`;
        log(`[browser-bot] ${site.id}: ${error}; ${cached ? `serving ${cached.jobs.length} cached jobs` : 'no fresh cache'}`);
        const entryHealth = recordSiteResult(healthState, site.id, {
          ok: false, jobs: cached?.jobs.length || 0, durationMs: nowFn() - started,
          error, fromCache: Boolean(cached), cacheAgeMs: cached?.ageMs,
          cacheSavedAt: cached?.savedAt, mode: effectiveMode,
        }, { now: nowFn(), alertAfter });
        entryHealth.breaker = healthState.sites[site.id].breaker;
        result = {
          source: siteSourceId(site), siteId: site.id,
          jobs: (cached?.jobs || []).slice(0, limit), complete: false,
          stats: { site: site.id, mode: effectiveMode, fromCache: Boolean(cached), circuitOpen: true, health: entryHealth, limit, durationMs: nowFn() - started },
        };
      } else {
        try {
          const retries = breaker.halfOpen ? 0 : (site.retries ?? entry.retries ?? 2);
          const attemptSite = (modeToUse) => withRetry(
            () => fetchSiteOnce(site, { mode: modeToUse, context, fetchImpl, sleepImpl, log, delayMs }),
            {
              retries,
              baseMs: site.retryBaseMs || entry.retryBaseMs || 5000,
              maxMs: 60000, sleepImpl, random,
              onRetry: ({ attempt, delayMs: d, error }) =>
                log(`[browser-bot] ${site.id}: retry ${attempt}/${retries} in ${d}ms (${error?.message || error})`),
            });
          let fetched;
          try {
            fetched = await attemptSite(effectiveMode);
          } catch (err) {
            // Auto mode: if Chromium cannot reach the network at all
            // (proxy/tunnel in some sandboxes), fall back to HTTP
            // extraction for this and the remaining sites instead of
            // failing every board.
            if (mode === 'auto' && effectiveMode === 'playwright'
              && /ERR_TUNNEL|ERR_PROXY|net::ERR_/i.test(String(err?.message || err))) {
              log(`[browser-bot] Chromium network unreachable (${String(err?.message || err).slice(0, 120)}); switching to HTTP extraction fallback`);
              effectiveMode = 'http';
              fetched = await attemptSite('http');
            } else {
              throw err;
            }
          }
          const { jobs, pages } = fetched;
          if (!jobs.length && !site.allowEmpty) {
            throw new Error('extracted 0 jobs (selector drift or JS-only page in HTTP mode)');
          }
          const limited = jobs.slice(0, limit);
          saveSiteCache(cacheDir, site.id, limited, { now: nowFn() });
          const entryHealth = recordSiteResult(healthState, site.id, {
            ok: true, jobs: limited.length, durationMs: nowFn() - started,
            mode: effectiveMode, pages,
          }, { now: nowFn(), alertAfter });
          entryHealth.breaker = breakerOnSuccess(healthState.sites[site.id]?.breaker);
          log(`[browser-bot] ${site.id}: ${limited.length} jobs (${pages} page(s), ${effectiveMode})`);
          result = {
            source: siteSourceId(site), siteId: site.id, jobs: limited, complete: true,
            stats: { site: site.id, mode: effectiveMode, pages, fromCache: false, health: entryHealth, limit, durationMs: nowFn() - started },
          };
        } catch (err) {
          const cached = loadSiteCache(cacheDir, site.id, { now: nowFn(), maxAgeMs: cacheMaxAgeMs });
          const entryHealth = recordSiteResult(healthState, site.id, {
            ok: false, jobs: cached?.jobs.length || 0, durationMs: nowFn() - started,
            error: err?.message || err, fromCache: Boolean(cached),
            cacheAgeMs: cached?.ageMs, cacheSavedAt: cached?.savedAt, mode: effectiveMode,
          }, { now: nowFn(), alertAfter });
          entryHealth.breaker = breakerOnFailure(healthState.sites[site.id]?.breaker, {
            now: nowFn(),
            threshold: entry.circuitFailureThreshold || 3,
            cooldownMs: entry.circuitCooldownMs || 30 * 60 * 1000,
          });
          log(`[browser-bot] ${site.id}: FAILED (${err?.message || err})`
            + (cached ? ` — serving ${cached.jobs.length} cached jobs (age ${Math.round(cached.ageMs / 60000)}m, complete=false)` : ' — no fresh cache'));
          if (entryHealth.status === 'alert') {
            log(`[browser-bot] ALERT ${site.id}: ${entryHealth.consecutiveFailures} consecutive failures, last success ${entryHealth.lastSuccessAt || 'never'} — check selectors/robots/terms`);
          }
          result = {
            source: siteSourceId(site), siteId: site.id,
            jobs: (cached?.jobs || []).slice(0, limit), complete: false,
            stats: { site: site.id, mode: effectiveMode, fromCache: Boolean(cached), error: String(err?.message || err), health: entryHealth, limit, durationMs: nowFn() - started },
          };
        }
      }
      siteResults.push(result);
      if (index < ordered.length - 1) await sleepImpl(delayMs);
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    saveHealth(healthPath, healthState, { now: nowFn() });
  }

  const jobs = siteResults.flatMap((r) => r.jobs);
  return {
    jobs,
    complete: siteResults.length > 0 && siteResults.every((r) => r.complete),
    siteResults,
    health: healthState,
    alerts: healthState.alerts || [],
    mode: effectiveMode,
  };
}

function proxyFromEnv() {
  const raw = process.env.AGGREGATOR_PROXY || process.env.https_proxy || process.env.HTTPS_PROXY;
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return {
      server: `${u.protocol}//${u.host}`,
      ...(u.username ? { username: decodeURIComponent(u.username) } : {}),
      ...(u.password ? { password: decodeURIComponent(u.password) } : {}),
    };
  } catch {
    return null;
  }
}
