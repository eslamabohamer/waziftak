// Static verification: SEO, accessibility hooks, OpenAPI, schema, demo-data labelling.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };

const html = readFileSync('index.html', 'utf8');
ok(/<title>Hireloom/.test(html), 'title present');
ok(html.includes('name="description"'), 'meta description');
ok(html.includes('og:title') && html.includes('og:description'), 'Open Graph tags');
ok(html.includes('lang="en"'), 'html lang');
ok(html.includes('name="viewport"'), 'responsive viewport');

const app = readFileSync('src/App.tsx', 'utf8');
ok((app.match(/aria-label/g) || []).length >= 8, 'aria-labels used');
ok((app.match(/htmlFor=/g) || []).length >= 12, 'form labels associated');
ok(app.includes('role="alert"'), 'form errors announced');
ok(app.includes('aria-pressed'), 'toggle buttons expose pressed state');
ok(app.includes('Skip to content'), 'skip link');
ok(app.includes('Demo environment'), 'demo data labelled in UI');
ok(app.includes('admin@demo.dev') || app.includes('DEMO_USERS'), 'demo accounts surfaced');
for (const label of ['Job alerts', 'My applications', 'Post a job', 'Moderate jobs', 'API documentation', 'Companies hiring']) {
  ok(app.includes(label), `UI contains: ${label}`);
}

const css = readFileSync('src/styles.css', 'utf8');
ok(css.includes(':focus-visible'), 'visible focus style');
ok(css.includes('@media (max-width:'), 'mobile responsive breakpoint');
ok(css.includes('prefers-reduced-motion'), 'reduced-motion support');

const spec = JSON.parse(readFileSync('public/openapi.json', 'utf8'));
ok(spec.openapi.startsWith('3.'), 'OpenAPI 3 spec');
for (const p of ['/api/jobs', '/api/companies', '/api/auth/login', '/api/auth/register', '/api/applications', '/api/saved', '/api/admin']) {
  ok(spec.paths[p], `OpenAPI documents ${p}`);
}
ok(existsSync('openapi.yaml'), 'openapi.yaml present');

const schema = readFileSync('db/schema.sql', 'utf8');
for (const t of ['users', 'companies', 'jobs', 'applications', 'saved_jobs', 'job_alerts']) {
  ok(schema.includes(`CREATE TABLE ${t}`), `schema has ${t}`);
}
ok((schema.match(/CREATE INDEX/g) || []).length >= 6, 'schema indexes');
ok(schema.includes('REFERENCES'), 'schema foreign keys');

ok(readFileSync('docker-compose.yml', 'utf8').includes('postgres'), 'docker-compose PostgreSQL');
ok(readFileSync('.env.example', 'utf8').includes('DATABASE_URL'), '.env.example DATABASE_URL');

if (existsSync('dist/index.html')) {
  const dist = readFileSync('dist/index.html', 'utf8');
  ok(dist.includes('<title>Hireloom'), 'built dist has title');
  ok(existsSync('dist/openapi.json'), 'built dist serves openapi.json');
}

console.log(`verify.mjs: ${checks} checks passed`);
