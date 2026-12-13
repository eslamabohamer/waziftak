// Resilience primitives for the aggregator: polite retries with backoff,
// per-site last-good cache, and per-source health tracking.
//
// Design goals (browser bot is a primary source layer, APIs auxiliary):
//   - A flaky site never takes the whole run down and never expires its
//     jobs: the last successful snapshot is re-sent (complete=false) until
//     it is older than the configured max age.
//   - Repeated failure is loud: health file + ALERT log lines once a site
//     crosses the consecutive-failure threshold.
//   - Everything is injectable (sleep/random/now/paths) for unit tests.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Exponential backoff with jitter: base * 2^attempt, capped, + jitter. */
export function backoffDelay(attempt, { baseMs = 5000, maxMs = 60000, jitterMs = 1000, random = Math.random } = {}) {
  const exp = Math.min(maxMs, baseMs * 2 ** attempt);
  return Math.round(exp + random() * jitterMs);
}

/**
 * Guard against "successful" empty responses. Some sites answer datacenter
 * IPs with HTTP 202 and a zero-byte body (bot wall without a challenge
 * page); treating that as success parses to zero jobs and — before the
 * ingest empty-complete guard — expired the source's real listings.
 * An empty/whitespace body, or any 202, is a failure: recorded in health,
 * never bypassed, and not retried within the run (the wall will not move
 * in seconds; the circuit breaker spaces out later probes).
 */
export function assertUsableBody(status, text, url) {
  if (status === 202 || !String(text || '').trim()) {
    const err = new Error(`empty response body (HTTP ${status}) for ${url} — likely bot wall, stopping, no bypass attempted`);
    err.status = status;
    err.nonRetryable = true;
    throw err;
  }
  return text;
}

/** Parse a Retry-After header (seconds or HTTP date) into ms, or null. */
export function parseRetryAfter(value, now = Date.now()) {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/**
 * Run fn(attempt) with polite retries. Errors carrying `nonRetryable=true`
 * (robots disallow, CAPTCHA/login wall, 401/403) stop immediately — we
 * never hammer a site that told us to stop. `error.retryAfterMs` (from a
 * 429/503 Retry-After header) overrides the computed backoff when larger.
 */
export async function withRetry(fn, {
  retries = 2, baseMs = 5000, maxMs = 60000, jitterMs = 1000,
  sleepImpl = sleep, random = Math.random, onRetry = null,
} = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;
      if (err?.nonRetryable || attempt === retries) throw err;
      let delay = backoffDelay(attempt, { baseMs, maxMs, jitterMs, random });
      if (Number.isFinite(err?.retryAfterMs)) delay = Math.max(delay, Math.min(err.retryAfterMs, 300000));
      if (onRetry) onRetry({ attempt: attempt + 1, retries, delayMs: delay, error: err });
      await sleepImpl(delay);
    }
  }
  throw lastError;
}

/** Round-robin rotation so a slow/timing-out run does not always starve
 *  the same tail sites: each run starts at a different offset. */
export function rotateSites(sites, offset = 0) {
  if (!sites.length) return [];
  const start = ((offset % sites.length) + sites.length) % sites.length;
  return [...sites.slice(start), ...sites.slice(0, start)];
}

// ---------- last-good cache (one file per browser site) ----------
export function cachePathFor(cacheDir, siteId) {
  const safe = String(siteId).replace(/[^a-z0-9-_]/gi, '-');
  return path.join(cacheDir, `browser-${safe}.json`);
}

function writeJsonAtomic(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  renameSync(tmp, file);
}

export function saveSiteCache(cacheDir, siteId, jobs, { now = Date.now() } = {}) {
  const snapshot = { siteId, savedAt: new Date(now).toISOString(), jobs };
  writeJsonAtomic(cachePathFor(cacheDir, siteId), snapshot);
  return snapshot;
}

/**
 * Load a site's last-good snapshot. Returns null when missing, corrupt, or
 * older than maxAgeMs — stale listings must not be re-sent forever.
 */
export function loadSiteCache(cacheDir, siteId, { now = Date.now(), maxAgeMs = 72 * 3600 * 1000 } = {}) {
  try {
    const file = cachePathFor(cacheDir, siteId);
    if (!existsSync(file)) return null;
    const snapshot = JSON.parse(readFileSync(file, 'utf8'));
    const savedAtMs = Date.parse(snapshot.savedAt);
    if (!Array.isArray(snapshot.jobs) || Number.isNaN(savedAtMs)) return null;
    const ageMs = now - savedAtMs;
    if (ageMs > maxAgeMs) return null;
    return { jobs: snapshot.jobs, savedAt: snapshot.savedAt, ageMs };
  } catch {
    return null;
  }
}

// ---------- health tracking ----------
export const DEFAULT_ALERT_AFTER_FAILURES = 3;

export function emptyHealth() {
  return { version: 1, updatedAt: null, rotationOffset: 0, sites: {}, alerts: [] };
}

export function loadHealth(healthPath) {
  try {
    if (!existsSync(healthPath)) return emptyHealth();
    const parsed = JSON.parse(readFileSync(healthPath, 'utf8'));
    return { ...emptyHealth(), ...parsed, sites: parsed.sites || {}, alerts: parsed.alerts || [] };
  } catch {
    return emptyHealth();
  }
}

export function saveHealth(healthPath, health, { now = Date.now() } = {}) {
  health.updatedAt = new Date(now).toISOString();
  writeJsonAtomic(healthPath, health);
  return health;
}

/**
 * Record one site attempt outcome into the health map.
 * result: { ok, jobs, durationMs, error, fromCache, cacheAgeMs, mode, pages }
 * A cache fallback still counts as a failure for alerting (the live site
 * is down), but its status is 'degraded-cache' until the alert threshold.
 */
export function recordSiteResult(health, siteId, result, {
  now = Date.now(), alertAfter = DEFAULT_ALERT_AFTER_FAILURES,
} = {}) {
  const at = new Date(now).toISOString();
  const prev = health.sites[siteId] || {
    siteId, status: 'unknown', consecutiveFailures: 0, totalRuns: 0, totalFailures: 0,
    lastSuccessAt: null, lastFailureAt: null, lastAttemptAt: null,
    lastJobCount: 0, lastDurationMs: null, lastError: null, lastMode: null,
    cache: null,
  };
  const entry = { ...prev, totalRuns: prev.totalRuns + 1, lastAttemptAt: at,
    lastDurationMs: result.durationMs ?? null, lastMode: result.mode || prev.lastMode };
  if (result.ok) {
    entry.status = 'ok';
    entry.consecutiveFailures = 0;
    entry.lastSuccessAt = at;
    entry.lastJobCount = result.jobs ?? 0;
    entry.lastError = null;
    entry.cache = { savedAt: at, jobs: result.jobs ?? 0, usedAt: prev.cache?.usedAt || null };
  } else {
    entry.consecutiveFailures = prev.consecutiveFailures + 1;
    entry.totalFailures = prev.totalFailures + 1;
    entry.lastFailureAt = at;
    entry.lastError = String(result.error || 'unknown error').slice(0, 300);
    if (result.fromCache) {
      entry.lastJobCount = result.jobs ?? 0;
      entry.cache = {
        savedAt: result.cacheSavedAt || prev.cache?.savedAt || null,
        jobs: result.jobs ?? 0,
        usedAt: at,
        ageMs: result.cacheAgeMs ?? null,
      };
    }
    entry.status = entry.consecutiveFailures >= alertAfter
      ? 'alert'
      : (result.fromCache ? 'degraded-cache' : 'degraded');
  }
  entry.pages = result.pages ?? prev.pages ?? null;
  health.sites[siteId] = entry;
  health.alerts = Object.values(health.sites)
    .filter((s) => s.status === 'alert')
    .map((s) => ({
      siteId: s.siteId, consecutiveFailures: s.consecutiveFailures,
      lastFailureAt: s.lastFailureAt, lastSuccessAt: s.lastSuccessAt, lastError: s.lastError,
    }));
  return entry;
}

// ---------- circuit breaker (per source/site) ----------
// closed --(threshold consecutive failures)--> open (cooldown, cache only)
// open --(cooldown elapsed)--> half-open (single probe, no retries)
// half-open --success--> closed; --failure--> open with doubled cooldown.
export function emptyBreaker() {
  return { state: 'closed', failures: 0, openedAt: null, cooldownMs: 0, retryAt: null };
}

export function breakerAllows(breaker, { now = Date.now() } = {}) {
  if (!breaker || breaker.state === 'closed') return { allowed: true, halfOpen: false };
  if (breaker.state === 'open' && now >= (breaker.retryAt || 0)) {
    return { allowed: true, halfOpen: true };
  }
  return { allowed: false, halfOpen: false, retryAt: breaker.retryAt };
}

export function breakerOnSuccess() {
  return emptyBreaker();
}

export function breakerOnFailure(breaker, {
  now = Date.now(), threshold = 3, cooldownMs = 30 * 60 * 1000, maxCooldownMs = 6 * 3600 * 1000,
} = {}) {
  const prev = breaker || emptyBreaker();
  const failures = (prev.failures || 0) + 1;
  if (failures < threshold && prev.state !== 'open') {
    return { ...prev, state: 'closed', failures };
  }
  // Opening (or re-opening after a failed half-open probe): double the
  // previous cooldown so a persistently broken source is probed rarely.
  const nextCooldown = Math.min(maxCooldownMs, prev.cooldownMs ? prev.cooldownMs * 2 : cooldownMs);
  return {
    state: 'open', failures,
    openedAt: new Date(now).toISOString(),
    cooldownMs: nextCooldown,
    retryAt: now + nextCooldown,
  };
}
