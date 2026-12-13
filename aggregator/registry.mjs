// Source registry: loads aggregator/sources.config.json so new sources,
// ATS companies and browser sites are added by configuration, not code.
// Each entry carries scheduling (intervalMinutes), priority and a per-run
// limit; run.mjs reports per-source statistics from this registry.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const CONFIG_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sources.config.json');

export function loadRegistry(configPath = CONFIG_PATH) {
  const raw = JSON.parse(readFileSync(configPath, 'utf8'));
  const sources = (raw.sources || [])
    .filter((s) => s && s.id)
    .map((s) => ({
      enabled: true,
      priority: 5,
      limit: 400,
      intervalMinutes: 60,
      ...s,
    }))
    .sort((a, b) => a.priority - b.priority);
  return { defaults: raw.defaults || {}, sources };
}

/** Sources due to run given a {sourceId: lastRunISO} state map. */
export function dueSources(registry, state = {}, now = Date.now()) {
  return registry.sources.filter((s) => {
    if (!s.enabled) return false;
    const last = state[s.id] ? Date.parse(state[s.id]) : 0;
    return now - last >= s.intervalMinutes * 60 * 1000;
  });
}

export function validateRegistry(registry) {
  const problems = [];
  const seen = new Set();
  for (const s of registry.sources) {
    if (seen.has(s.id)) problems.push(`duplicate source id: ${s.id}`);
    seen.add(s.id);
    if (!['api', 'rss', 'ats', 'browser', 'social', 'catalog', 'html'].includes(s.kind)) problems.push(`${s.id}: unknown kind ${s.kind}`);
    if (s.kind === 'catalog') {
      // Catalogued but not fetched: disabled by terms/protection, awaiting
      // permission, unreachable, or queued for a later compliance batch
      // (the user's 150-site list is added here first, then promoted to a
      // real kind only after robots/terms verification + live extraction).
      if (s.enabled) problems.push(`${s.id}: catalog source must stay disabled until verified`);
      if (!['disabled-terms', 'disabled-protection', 'needs-permission',
        'unreachable', 'pending-check'].includes(s.status)) {
        problems.push(`${s.id}: catalog status invalid`);
      }
      if (!/^https:\/\//.test(s.url || '')) problems.push(`${s.id}: catalog url must be https`);
      if (!s.category) problems.push(`${s.id}: catalog category required`);
      if (!s.reason) problems.push(`${s.id}: catalog reason required`);
    }
    if (s.kind === 'ats' && !(s.companies || []).length) problems.push(`${s.id}: ats source needs companies[]`);
    if (s.kind === 'social') {
      for (const ch of s.channels || []) {
        if (!/^[A-Za-z0-9_]{4,}$/.test(ch.username || '')) problems.push(`${s.id}: bad channel username ${ch.username}`);
      }
      if (s.enabled && !(s.channels || []).some((c) => c.enabled !== false)) problems.push(`${s.id}: social source needs an enabled channel`);
    }
    if (s.kind === 'browser') {
      const siteIds = new Set();
      for (const site of s.sites || []) {
        if (siteIds.has(site.id)) problems.push(`${s.id}/${site.id}: duplicate browser site id`);
        siteIds.add(site.id);
        if (!/^[a-z0-9][a-z0-9-]*$/.test(site.id || '')) problems.push(`${s.id}/${site.id}: site id must be a slug`);
        if (site.enabled && !site.selectors?.item) problems.push(`${s.id}/${site.id}: browser site needs selectors.item`);
        if (site.enabled && !/^https:\/\//.test(site.url || '')) problems.push(`${s.id}/${site.id}: url must be https`);
        if (site.maxPages !== undefined && !(site.maxPages >= 1 && site.maxPages <= 10)) {
          problems.push(`${s.id}/${site.id}: maxPages must be 1..10`);
        }
        if (site.delayMs !== undefined && site.delayMs < 1000) problems.push(`${s.id}/${site.id}: delayMs must be >= 1000 (polite pacing)`);
        if (site.retries !== undefined && !(site.retries >= 0 && site.retries <= 5)) problems.push(`${s.id}/${site.id}: retries must be 0..5`);
        if (site.pageUrlTemplate && !site.pageUrlTemplate.includes('{page}')) {
          problems.push(`${s.id}/${site.id}: pageUrlTemplate must contain {page}`);
        }
      }
      if (s.enabled && !(s.sites || []).some((site) => site.enabled)) {
        problems.push(`${s.id}: browser source enabled but no site enabled`);
      }
      if (s.cacheMaxAgeHours !== undefined && !(s.cacheMaxAgeHours > 0)) problems.push(`${s.id}: cacheMaxAgeHours must be positive`);
    }
  }
  return problems;
}
