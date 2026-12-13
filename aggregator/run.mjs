#!/usr/bin/env node
// Waziftak (وظيفتك) job aggregator runner — the continuous engine's single pass.
// Designed for an external server (InstaBox) via daemon mode
// (aggregator/daemon.mjs, adaptive per-source scheduling) or cron tiers.
//
// Layering: the browser bot (public listing pages, robots+terms verified)
// is the PRIMARY source layer; public APIs/RSS/ATS are auxiliary, so the
// board keeps saturating even if an API dies. Telegram public channels
// are the fast Arabic/Egyptian light tier.
//
// Sources, ATS companies, browser sites, priorities, limits and intervals
// live in aggregator/sources.config.json — add coverage there, no code.
//
// Environment:
//   INGEST_URL / INGEST_TOKEN   ingest endpoint + shared secret
//   AGGREGATOR_BROWSER=0        disable the browser bot for this run
//                               (default: on; =1 forces it even if the
//                               config entry is disabled)
//   AGGREGATOR_BROWSER_MODE     auto|playwright|http (default auto)
//   AGGREGATOR_STATE / AGGREGATOR_LOCK / AGGREGATOR_HEALTH /
//   AGGREGATOR_CACHE_DIR        state, lock, health file, cache dir paths
//
// Usage:
//   node aggregator/run.mjs              fetch due sources and ingest
//   node aggregator/run.mjs --dry-run    fetch + normalize + report only
//   node aggregator/run.mjs --only=browser,telegram
//   node aggregator/run.mjs --force      ignore per-source intervals
//   node aggregator/daemon.mjs           continuous adaptive engine
//
// Each source (browser sites individually as browser-<site>) is one batch;
// complete=true only when that source fully succeeded fresh, so the
// expiry sweep never expires jobs from a source that merely failed — a
// failed browser site re-sends its last-good cache with complete=false.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fetchAllSources } from './sources.mjs';
import { compareFreshness, dedupeJobs } from './normalize.mjs';
import { dueSources, loadRegistry, validateRegistry } from './registry.mjs';
import { loadHealth, saveHealth } from './resilience.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STATE_PATH = process.env.AGGREGATOR_STATE || path.join(HERE, '.state.json');
export const LOCK_PATH = process.env.AGGREGATOR_LOCK || path.join(HERE, '.lock');
export const HEALTH_PATH = process.env.AGGREGATOR_HEALTH || path.join(HERE, '.health.json');

// Overlap lock: daemon ticks, cron tiers and manual runs must never stack.
// A live lock makes the new invocation skip quietly; a stale lock (dead
// pid) is taken over.
export function acquireLock(lockPath = LOCK_PATH) {
  try {
    if (existsSync(lockPath)) {
      const pid = Number(readFileSync(lockPath, 'utf8').trim());
      if (pid && pid !== process.pid) {
        try { process.kill(pid, 0); return false; } catch { /* stale lock */ }
      }
    }
    writeFileSync(lockPath, String(process.pid));
    return true;
  } catch { return true; }
}
export function releaseLock(lockPath = LOCK_PATH) {
  try {
    if (Number(readFileSync(lockPath, 'utf8').trim()) === process.pid) rmSync(lockPath);
  } catch { /* already gone */ }
}

export function loadState(statePath = STATE_PATH) {
  try { return existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {}; }
  catch { return {}; }
}
function saveState(state, statePath = STATE_PATH) {
  try { writeFileSync(statePath, JSON.stringify(state, null, 2)); } catch { /* best-effort */ }
}

async function postBatch(url, token, payload) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
          'user-agent': 'WaziftakAggregator/1.0 (+https://hireloom-job-board.vercel.app)',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(90000),
      });
      const text = await res.text();
      let data = {};
      try { data = JSON.parse(text); } catch { /* keep raw */ }
      if (!res.ok) {
        const err = new Error(`ingest HTTP ${res.status}: ${data.error || text.slice(0, 200)}`);
        if (res.status < 500 && res.status !== 429) err.nonRetryable = true;
        throw err;
      }
      return data;
    } catch (err) {
      lastError = err;
      if (err.nonRetryable || attempt === 2) break;
      await new Promise((r) => setTimeout(r, 3000 * 2 ** attempt + Math.random() * 1000));
    }
  }
  throw lastError;
}

/**
 * One aggregator pass. Returns the run report (also printed by the CLI).
 * `only`/`force`/`dryRun` mirror the CLI flags; the daemon calls this
 * with its adaptively-due source ids.
 */
export async function runOnce({ only = null, force = false, dryRun = false, log = console.log } = {}) {
  const started = new Date().toISOString();
  const registry = loadRegistry();
  const problems = validateRegistry(registry);
  if (problems.length) {
    console.error('[aggregator] registry problems:', problems.join('; '));
    const report = { started, dryRun, totalJobs: 0, summary: [], failures: problems.map((p) => ({ source: 'registry', error: p })) };
    process.exitCode = 2;
    return report;
  }
  const state = loadState();
  const health = loadHealth(HEALTH_PATH);
  let entries = registry.sources.filter((s) => s.enabled);
  // Browser bot is primary and on by default; AGGREGATOR_BROWSER=0 opts
  // out, =1 (or --only=browser) forces it even if config-disabled.
  const browserEnv = process.env.AGGREGATOR_BROWSER;
  const browserWanted = browserEnv !== '0';
  if (browserWanted && (browserEnv === '1' || only?.includes('browser'))) {
    const browserEntry = registry.sources.find((s) => s.kind === 'browser');
    if (browserEntry && !entries.some((s) => s.id === browserEntry.id)) {
      entries = [...entries, { ...browserEntry, enabled: true }]
        .sort((a, b) => a.priority - b.priority);
    }
  }
  if (!browserWanted) entries = entries.filter((s) => s.kind !== 'browser');
  if (only) entries = entries.filter((s) => only.includes(s.id));
  else if (!force && !dryRun) {
    const due = new Set(dueSources(registry, state).map((s) => s.id));
    entries = entries.filter((s) => due.has(s.id));
  }
  if (!entries.length) {
    const report = { started, dryRun, totalJobs: 0, summary: [], failures: [], note: 'no sources due' };
    log(JSON.stringify(report, null, 2));
    return report;
  }

  let browserFetcher = null;
  if (browserWanted && entries.some((s) => s.kind === 'browser')) {
    const { runBrowserSites } = await import('./browser-bot.mjs');
    browserFetcher = (entry, opts) => runBrowserSites(entry, { ...opts, health, healthPath: HEALTH_PATH });
  }
  const runRegistry = { ...registry, sources: entries };
  const { results, failures, alerts } = await fetchAllSources({
    registry: runRegistry, browserFetcher, health, log,
  });

  let total = 0;
  const summary = [];
  for (const { source, jobs, complete, stats } of results) {
    const entry = entries.find((s) => s.id === source)
      || (source.startsWith('browser-') ? entries.find((s) => s.kind === 'browser') : null);
    const limit = stats?.limit || entry?.limit || 400;
    // Freshness order before the limit slice, so a capped batch keeps the
    // newest listings rather than whatever the page listed first.
    const batch = dedupeJobs([...jobs].sort(compareFreshness)).slice(0, limit);
    // Empty fresh results are an outage/parser signal, not a complete
    // snapshot: ingest with complete=false so existing jobs survive.
    const effectiveComplete = complete && batch.length > 0;
    total += batch.length;
    const { health: sourceHealth, ...restStats } = stats || {};
    const base = { source, fetched: jobs.length, deduped: batch.length,
      complete: effectiveComplete, ...(complete && !batch.length ? { emptyResultGuard: true } : {}),
      ...restStats };
    if (dryRun) {
      summary.push({
        ...base,
        healthStatus: sourceHealth?.status || null,
        sample: batch[0] ? { title: batch[0].title, company: batch[0].company, applyUrl: batch[0].applyUrl } : null,
      });
      continue;
    }
    const url = process.env.INGEST_URL;
    const token = process.env.INGEST_TOKEN;
    if (!url || !token) {
      console.error('[aggregator] INGEST_URL and INGEST_TOKEN must be set (or use --dry-run).');
      process.exitCode = 2;
      saveHealth(HEALTH_PATH, health);
      return { started, dryRun, totalJobs: total, summary, failures, alerts, error: 'INGEST_URL/INGEST_TOKEN missing' };
    }
    try {
      // Ingest cap is 500/request; chunk larger batches. Only the last
      // chunk of a complete source carries complete=true (expiry sweep
      // against the full seen set) and the source-health snapshot.
      let inserted = 0; let updated = 0; let expired = 0; let duplicates = 0;
      const seenExternalIds = batch.map((j) => j.externalId);
      for (let i = 0; i < Math.max(1, Math.ceil(batch.length / 500)); i += 1) {
        const chunk = batch.slice(i * 500, (i + 1) * 500);
        const isLast = (i + 1) * 500 >= batch.length;
        const data = await postBatch(url, token, {
          source, complete: effectiveComplete && isLast, jobs: chunk,
          ...(effectiveComplete && isLast ? { seenExternalIds } : {}),
          ...(isLast && sourceHealth ? { sourceHealth } : {}),
        });
        inserted += data.inserted || 0;
        updated += data.updated || 0;
        expired += data.expired || 0;
        duplicates += data.duplicates || 0;
      }
      summary.push({ ...base, sent: batch.length, inserted, updated, expired, duplicates });
      // Per-source health: last ingest outcome (new/updated/expired).
      const healthKey = stats?.site || source;
      if (health.sites[healthKey]) {
        health.sites[healthKey].lastIngest = {
          at: new Date().toISOString(), inserted, updated, expired, duplicates,
          complete: effectiveComplete,
        };
      }
      state[source] = new Date().toISOString();
      if (entry) state[entry.id] = state[source];
      log(`[aggregator] ${source}: inserted=${inserted} updated=${updated} expired=${expired} duplicates=${duplicates}`);
    } catch (err) {
      summary.push({ ...base, sent: batch.length, error: String(err.message || err) });
      console.error(`[aggregator] ${source}: ingest FAILED (${err.message || err})`);
      process.exitCode = 1;
    }
  }
  if (!dryRun) saveState(state);
  saveHealth(HEALTH_PATH, health);
  if (alerts?.length) {
    for (const alert of alerts) {
      console.error(`[aggregator] ALERT ${alert.siteId}: ${alert.consecutiveFailures} consecutive failures (last success ${alert.lastSuccessAt || 'never'}): ${alert.lastError || ''}`);
    }
  }

  const report = {
    started, finished: new Date().toISOString(), dryRun,
    sourcesRun: entries.map((s) => s.id), totalJobs: total,
    failures, alerts: alerts || [], healthFile: HEALTH_PATH, summary,
  };
  log(JSON.stringify(report, null, 2));
  if (failures.length && !results.length) process.exitCode = 1;
  return report;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const force = args.includes('--force');
  const onlyArg = args.find((a) => a.startsWith('--only='));
  const only = onlyArg ? onlyArg.slice('--only='.length).split(',').filter(Boolean) : null;
  if (!dryRun && !acquireLock()) {
    console.log('[aggregator] another run is in progress; skipping this tick');
  } else {
    runOnce({ only, force, dryRun })
      .catch((err) => {
        console.error('[aggregator] fatal', err);
        process.exitCode = 1;
      })
      .finally(() => { if (!dryRun) releaseLock(); });
  }
}
