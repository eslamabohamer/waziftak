#!/usr/bin/env node
// Continuous aggregator engine (daemon mode) for InstaBox.
//
// Instead of fixed cron tiers, the daemon ticks every 30s and runs each
// source when it is adaptively due:
//   - Base interval from sources.config.json (browser bot 30m primary,
//     Telegram light tier 2m, APIs/ATS auxiliary).
//   - Arabic/Egyptian and high-priority sources run more often.
//   - Active sources (last ingest inserted many new jobs) speed up;
//     idle sources (nothing new) slow down — bounded, never hammering.
//   - Sources in circuit-breaker cooldown are skipped until half-open.
// The overlap lock is held for the daemon's lifetime, so cron/manual runs
// skip quietly while it lives; SIGINT/SIGTERM stop cleanly after the
// current pass. A heartbeat file lets the watchdog cron revive it.
//
// Usage: node aggregator/daemon.mjs [--once]   (--once = single tick, tests)
// Env:   AGGREGATOR_TICK_MS (default 30000), AGGREGATOR_HEARTBEAT path.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadRegistry } from './registry.mjs';
import { loadHealth } from './resilience.mjs';
import { acquireLock, HEALTH_PATH, loadState, releaseLock, runOnce } from './run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const HEARTBEAT_PATH = process.env.AGGREGATOR_HEARTBEAT || path.join(HERE, '.daemon-heartbeat.json');

/** Sources that deserve the fastest cadence (Arabic/Egyptian, priority 1). */
export function isHighPriority(entry) {
  return entry.priority <= 1 || entry.id === 'telegram'
    || (entry.channels || []).some((c) => /arab|egypt|مصر|عرب/i.test(`${c.username} ${c.name || ''}`));
}

/**
 * Adaptive interval for one source given its health entry.
 * Activity = new jobs inserted on the last ingest; freshness pressure
 * comes from priority. Result is clamped to [2m, 4x base] and never
 * below the politeness floor for browser/API sources (10m) except the
 * Telegram light tier.
 */
export function adaptiveIntervalMinutes(entry, healthEntry = null) {
  const base = entry.intervalMinutes || 60;
  let factor = 1;
  if (isHighPriority(entry)) factor *= 0.75;
  const inserted = healthEntry?.lastIngest?.inserted;
  if (Number.isFinite(inserted)) {
    if (inserted >= 50) factor *= 0.5;       // hot source: check twice as often
    else if (inserted >= 10) factor *= 0.75;
    else if (inserted === 0) factor *= 1.5;  // idle: back off
  }
  if (healthEntry?.status === 'alert') factor *= 2; // broken: probe rarely (breaker also gates)
  const floor = entry.id === 'telegram' ? 2 : 10;
  return Math.max(floor, Math.min(base * 4, Math.round(base * factor)));
}

/** Registry entries due at `now`, given state {sourceId: lastRunISO}. */
export function dueEntries(registry, state = {}, health = { sites: {} }, now = Date.now()) {
  return registry.sources.filter((entry) => {
    if (!entry.enabled) return false;
    if (entry.kind === 'browser' && process.env.AGGREGATOR_BROWSER === '0') return false;
    const breaker = health.sites?.[entry.id]?.breaker;
    if (breaker?.state === 'open' && now < (breaker.retryAt || 0)) return false;
    const last = state[entry.id] ? Date.parse(state[entry.id]) : 0;
    const interval = adaptiveIntervalMinutes(entry, health.sites?.[entry.id]);
    return now - last >= interval * 60 * 1000;
  });
}

function writeHeartbeat(extra = {}) {
  try {
    writeFileSync(HEARTBEAT_PATH, JSON.stringify({
      pid: process.pid, at: new Date().toISOString(), ...extra,
    }, null, 2));
  } catch { /* heartbeat is best-effort */ }
}

export async function daemonTick({ log = console.log } = {}) {
  const registry = loadRegistry();
  const state = loadState();
  const health = loadHealth(HEALTH_PATH);
  const due = dueEntries(registry, state, health);
  writeHeartbeat({ due: due.map((s) => s.id) });
  if (!due.length) return { due: [], report: null };
  log(`[daemon] due: ${due.map((s) => `${s.id}(${adaptiveIntervalMinutes(s, health.sites?.[s.id])}m)`).join(', ')}`);
  const report = await runOnce({ only: due.map((s) => s.id), force: true, log });
  writeHeartbeat({ lastRunAt: new Date().toISOString(), totalJobs: report.totalJobs });
  return { due: due.map((s) => s.id), report };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const once = process.argv.includes('--once');
  if (!acquireLock()) {
    console.log('[daemon] another aggregator run/daemon holds the lock; exiting');
    process.exit(0);
  }
  let stopping = false;
  const stop = (signal) => {
    console.log(`[daemon] ${signal} received; stopping after current pass`);
    stopping = true;
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
  const tickMs = Number(process.env.AGGREGATOR_TICK_MS || 30000);
  (async () => {
    console.log(`[daemon] Waziftak (وظيفتك) aggregator engine started (pid ${process.pid}, tick ${tickMs}ms)`);
    writeHeartbeat({ startedAt: new Date().toISOString() });
    do {
      try {
        await daemonTick();
      } catch (err) {
        console.error('[daemon] tick failed (engine stays alive):', err?.message || err);
      }
      if (once || stopping) break;
      await new Promise((r) => setTimeout(r, tickMs));
    } while (!stopping);
    releaseLock();
    console.log('[daemon] stopped cleanly');
  })();
}
