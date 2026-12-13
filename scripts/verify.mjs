// Static verification: SEO, accessibility hooks, OpenAPI, schema, real-data
// wiring (no sample-data labels, no product data in localStorage).
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };

const html = readFileSync('app/layout.tsx', 'utf8');
ok(html.includes('وظيفتك | Waziftak — وظائف حقيقية على مقاسك'), 'title present (وظيفتك | Waziftak)');
ok(html.includes("siteName: 'وظيفتك | Waziftak'") && html.includes('Eslam Abuhamer'), 'SEO/OG brand + developer');
ok(html.includes('description:'), 'meta description');
ok(html.includes('openGraph:') && html.includes('twitter:'), 'Open Graph + Twitter tags');
ok(html.includes('lang="ar"') && html.includes('dir="rtl"'), 'Arabic-first html lang/dir');
ok(html.includes('https://waziftak-jobs.vercel.app') && html.includes('canonical'), 'canonical on waziftak domain');
ok(html.includes('/manifest.webmanifest') && html.includes('/favicon.svg'), 'PWA manifest + favicon linked');
ok(html.includes('viewport'), 'responsive viewport');
ok(!/demo/i.test(html), 'no demo labelling in layout');

// UI source: App.tsx plus extracted views/api/account-area modules.
const app = readFileSync('src/App.tsx', 'utf8') + readFileSync('src/views.tsx', 'utf8') + readFileSync('src/api.ts', 'utf8') + readFileSync('src/Profile.tsx', 'utf8') + readFileSync('src/i18n.ts', 'utf8');
ok((app.match(/aria-label/g) || []).length >= 8, 'aria-labels used');
ok((app.match(/htmlFor=/g) || []).length >= 12, 'form labels associated');
ok(app.includes('role="alert"'), 'form errors announced');
ok(app.includes('aria-pressed'), 'toggle buttons expose pressed state');
ok(app.includes('Skip to content'), 'skip link');
ok(!/demo|fictional/i.test(app), 'no demo/fictional labelling in UI');
ok(app.includes('Starter accounts') && app.includes('STARTER_ACCOUNTS'), 'starter accounts surfaced');
ok(app.includes('وظيفتك | Waziftak') && app.includes('تطوير: إسلام أبو حمر') && app.includes('Developed by Eslam Abuhamer'),
  'brand وظيفتك | Waziftak + developer credit in footer/about');
ok(!/>Hireloom</.test(app) && !app.includes('Hireloom home'), 'no legacy Hireloom brand in UI chrome');
ok(app.includes('developer-card') && (app.match(/github\.com\/eslamabohamer/g) || []).length >= 3,
  'developer card on homepage + GitHub link in about/footer');
for (const label of ['Job alerts', 'My applications', 'Post a job', 'Moderate jobs', 'API documentation', 'Companies hiring']) {
  ok(app.includes(label), `UI contains: ${label}`);
}
for (const label of ['Withdraw application', 'Yes, withdraw application', 'Keep my application', 'Re-apply', 'withdrawn-badge']) {
  ok(app.includes(label), `withdraw UI contains: ${label}`);
}
for (const label of ['Similar jobs', 'Salary benchmark', 'above the', 'below the', 'Around the', 'similar-jobs-heading', 'salary-benchmark-heading']) {
  ok(app.includes(label), `similar/benchmark UI contains: ${label}`);
}
for (const label of ['Compare jobs side by side', 'Clear comparison', 'compare-heading', 'Best in this row', 'Remove', 'from comparison']) {
  ok(app.includes(label), `compare UI contains: ${label}`);
}
// The UI must talk to the real API for every product record.
for (const endpoint of ['/api/jobs', '/api/companies', '/api/auth/login', '/api/auth/register',
  '/api/auth/logout', '/api/auth/me', '/api/auth/forgot-password', '/api/auth/reset-password',
  '/api/auth/verify-email', '/api/auth/resend-verification', '/api/auth/change-password',
  '/api/applications', '/api/saved', '/api/alerts', '/api/admin', '/api/notifications']) {
  ok(app.includes(endpoint), `UI calls ${endpoint}`);
}
ok(!app.includes('SEED_JOBS') && !app.includes('DEMO_USERS'), 'no hard-coded seed data in UI');
const localStorageUses = app.match(/localStorage\.(get|set|remove)Item\(([A-Z_]+)/g) || [];
ok(localStorageUses.every((u) => u.includes('SESSION_KEY') || u.includes('COMPARE_KEY')),
  'localStorage keys are constants (session/compare); lang + saved searches use literal keys');
ok(app.includes('hireloom-lang') && app.includes('hireloom-saved-searches') && app.includes("'rtl'"),
  'i18n: persisted language, saved searches, RTL switch');
ok(app.includes('/api/events') && app.includes('trackingEnabled'), 'events/privacy wiring present');

const core = readFileSync('src/core.js', 'utf8');
ok(core.includes('withdrawApplication') && core.includes('WITHDRAWN_STAGE'), 'core withdraw logic present');
ok(core.includes('similarJobs') && core.includes('salaryBenchmark') && core.includes('jobSimilarity'), 'core similar-jobs + salary-benchmark logic present');
ok(core.includes('toggleCompare') && core.includes('compareRows') && core.includes('COMPARE_MAX') && core.includes('pruneCompare'), 'core compare logic present');

const lib = readFileSync('server/handlers/_lib.js', 'utf8');
ok(lib.includes('CREATE SCHEMA IF NOT EXISTS hireloom'), 'hireloom schema auto-created');
ok(lib.includes('scrypt') && lib.includes('timingSafeEqual'), 'scrypt password hashing');
ok(lib.includes("createHmac('sha256'"), 'HS256 JWT signing');
ok(lib.includes('DATABASE_URL') && lib.includes('JWT_SECRET'), 'env-based config');
ok(lib.includes('DB_NOT_CONFIGURED'), 'honest 503 without database');
ok(readFileSync('server/handlers/applications.js', 'utf8').includes("action === 'withdraw'"), 'API withdraw endpoint present');
ok(existsSync('server/handlers/health.js') && existsSync('server/handlers/alerts.js') && existsSync('server/handlers/auth-action.js') && existsSync('server/handlers/_auth-handlers.js') && existsSync('server/handlers/notifications.js'),
  'health/alerts/auth-dispatcher/notifications endpoints exist');
// Vercel Hobby allows at most 12 serverless functions per deployment:
// every non-underscore file under api/ counts as one.
const apiRoutes = readdirSync('app/api', { recursive: true })
  .filter((f) => String(f).endsWith('route.ts'));
ok(apiRoutes.length === 11, `Next.js API route handlers: ${apiRoutes.length} (10 resources + auth dispatcher)`);
for (const label of ['Notifications', 'Profile', 'Confirm delete?', 'Load more jobs', 'Search applicants', 'Profile completeness']) {
  ok(app.includes(label), `roadmap UI contains: ${label}`);
}
ok(lib.includes('hireloom.notifications') && lib.includes('application_events') && lib.includes('login_attempts'),
  'notifications/events/rate-limit tables in migration');
for (const label of ['Forgot password?', 'Resend verification email', 'Set a new password',
  'verify_token', 'reset_token', 'aria-live']) {
  ok(app.includes(label), `email auth UI contains: ${label}`);
}
ok(lib.includes('hireloom.auth_tokens') && lib.includes('hireloom.email_outbox')
  && lib.includes('email_verified_at') && lib.includes('token_version'),
  'auth token/outbox/verification tables in migration');
const authHandlers = readFileSync('server/handlers/_auth-handlers.js', 'utf8');
ok(existsSync('server/handlers/_mail.js') && existsSync('server/handlers/_tokens.js')
  && ['loginHandler', 'logoutHandler', 'meHandler', 'registerHandler',
    'forgotPasswordHandler', 'resetPasswordHandler', 'verifyEmailHandler',
    'resendVerificationHandler', 'changePasswordHandler'].every((h) => authHandlers.includes(`export const ${h}`)),
  'mail/token helpers and all nine auth handlers exist');
for (const label of ['Change password', 'Current password', 'Confirm new password',
  'تغيير كلمة المرور', 'current-password', 'new-password']) {
  ok(app.includes(label), `change-password UI contains: ${label}`);
}
ok(authHandlers.includes('Current password is incorrect')
  && authHandlers.includes('token_version = token_version + 1'),
  'change-password: current-password proof + session revocation in handler');
const mail = readFileSync('server/handlers/_mail.js', 'utf8');
ok(mail.includes('RESEND_API_KEY') && mail.includes('MAIL_FROM') && mail.includes('queued-no-provider'),
  'mailer: Resend only when configured, honest outbox fallback');
const tokens = readFileSync('server/handlers/_tokens.js', 'utf8');
ok(tokens.includes('randomBytes(32)') && tokens.includes("createHash('sha256')"),
  'email tokens: 32 random bytes, SHA-256 hash at rest');

for (const label of ['Companies you follow', 'followed-companies-heading', 'FollowButton',
  'to get new-job alerts', 'Sign in to follow', '/api/companies?following=me']) {
  ok(app.includes(label), `company-follow UI contains: ${label}`);
}
ok(lib.includes('hireloom.company_follows') && lib.includes('notifyFollowers')
  && lib.includes('followCompany'), 'company follows table/helper/permission in migration');
ok(readFileSync('server/handlers/companies.js', 'utf8').includes('cannot follow your own company')
  && readFileSync('server/handlers/jobs.js', 'utf8').includes('notifyFollowers'),
  'follow endpoints + new-job follower alerts wired');
ok(readFileSync('db/schema.sql', 'utf8').includes('CREATE TABLE IF NOT EXISTS hireloom.company_follows'),
  'schema has hireloom.company_follows');

const css = readFileSync('app/globals.css', 'utf8');
ok(css.includes(':focus-visible'), 'visible focus style');
ok(css.includes('@media (max-width:'), 'mobile responsive breakpoint');
ok(css.includes('prefers-reduced-motion'), 'reduced-motion support');
ok(css.includes('.compare-table') && css.includes('.compare-scroll'), 'compare table styles present');

const spec = JSON.parse(readFileSync('public/openapi.json', 'utf8'));
ok(spec.openapi.startsWith('3.'), 'OpenAPI 3 spec');
for (const p of ['/api/health', '/api/jobs', '/api/companies', '/api/auth/login', '/api/auth/register',
  '/api/auth/logout', '/api/auth/me', '/api/auth/forgot-password', '/api/auth/reset-password',
  '/api/auth/verify-email', '/api/auth/resend-verification', '/api/auth/change-password',
  '/api/applications', '/api/saved', '/api/alerts', '/api/admin', '/api/notifications']) {
  ok(spec.paths[p], `OpenAPI documents ${p}`);
}
ok(existsSync('openapi.yaml'), 'openapi.yaml present');
ok(readFileSync('openapi.json', 'utf8') === readFileSync('public/openapi.json', 'utf8'), 'openapi copies in sync');

const schema = readFileSync('db/schema.sql', 'utf8');
for (const t of ['users', 'companies', 'jobs', 'applications', 'saved_jobs', 'job_alerts']) {
  ok(schema.includes(`CREATE TABLE IF NOT EXISTS hireloom.${t}`), `schema has hireloom.${t}`);
}
ok((schema.match(/CREATE INDEX/g) || []).length >= 6, 'schema indexes');
ok(schema.includes('REFERENCES'), 'schema foreign keys');

ok(readFileSync('docker-compose.yml', 'utf8').includes('postgres'), 'docker-compose PostgreSQL');
const envExample = readFileSync('.env.example', 'utf8');
ok(envExample.includes('DATABASE_URL') && envExample.includes('JWT_SECRET'), '.env.example DATABASE_URL + JWT_SECRET');
ok(envExample.includes('RESEND_API_KEY') && envExample.includes('MAIL_FROM') && envExample.includes('APP_URL'),
  '.env.example mail provider vars');

for (const f of ['app/robots.ts', 'app/sitemap.ts', 'public/manifest.webmanifest', 'public/favicon.svg', 'public/favicon.ico']) {
  ok(existsSync(f), `${f} present`);
}
ok(readFileSync('app/robots.ts', 'utf8').includes('https://waziftak-jobs.vercel.app/sitemap.xml'),
  'robots points at sitemap');
ok(readFileSync('app/sitemap.ts', 'utf8').includes('/jobs/') && readFileSync('app/sitemap.ts', 'utf8').includes('/companies/'),
  'dynamic sitemap covers job + company pages');
ok(app.includes('/api/companies?limit=60') && app.includes('company-directory-q')
  && app.includes('loadCompanyDirectory'), 'company directory search + pagination wired');
const readme = readFileSync('README.md', 'utf8');
for (const label of ['admin@hireloom.app', 'company@hireloom.app', 'seeker@hireloom.app', 'PostgreSQL', '/api/health',
  'RESEND_API_KEY', 'MAIL_FROM', 'APP_URL', 'email_outbox', 'queued-no-provider']) {
  ok(readme.includes(label), `README documents ${label}`);
}
ok(!/demo data|fictional/i.test(readme), 'README has no demo-data claims');

// Next.js migration structure
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
ok(Boolean(pkg.dependencies.next && pkg.dependencies.react && pkg.devDependencies.tailwindcss),
  'Next.js + React + Tailwind dependencies');
ok(!pkg.dependencies.vite && !pkg.devDependencies?.vite, 'Vite removed');
for (const f of ['app/layout.tsx', 'app/page.tsx', 'app/globals.css', 'app/jobs/[id]/page.tsx',
  'app/companies/[id]/page.tsx', 'app/not-found.tsx', 'components/ui.tsx',
  'server/adapter.ts', 'server/seo-data.ts', 'next.config.mjs', 'postcss.config.mjs']) {
  ok(existsSync(f), `${f} present (Next.js App Router)`);
}
ok(readFileSync('app/globals.css', 'utf8').includes('@import "tailwindcss"')
  && readFileSync('app/globals.css', 'utf8').includes('design system'),
  'Tailwind + design system in globals.css');
ok(readFileSync('app/jobs/[id]/page.tsx', 'utf8').includes('JobPosting')
  && readFileSync('app/jobs/[id]/page.tsx', 'utf8').includes('generateMetadata'),
  'SSR job page with JobPosting JSON-LD + metadata');
ok(app.includes('hero-search') && app.includes('skeleton-grid') && app.includes('section-head'),
  'organized hero search, skeletons and section heads');

console.log(`verify.mjs: ${checks} checks passed`);
