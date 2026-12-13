// Social extraction (Telegram public previews), browser-bot fixtures,
// registry validation, behaviour events + privacy, recommendations, i18n.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { parseTelegramPreview, jobsFromSocialPost } from '../aggregator/social.mjs';
import { robotsAllows, extractJobsFromHtml } from '../aggregator/browser-bot.mjs';
import { loadRegistry, validateRegistry, dueSources } from '../aggregator/registry.mjs';
import { recommendJobs } from '../src/core.js';
import { __setDbForTests, ensureDb } from '../server/handlers/_lib.js';
import { loginHandler } from '../server/handlers/_auth-handlers.js';
import eventsHandler from '../server/handlers/events.js';
import jobsHandler from '../server/handlers/jobs.js';

process.env.SEED_ADMIN_PASSWORD = 'TestAdmin!123';
process.env.SEED_COMPANY_PASSWORD = 'TestCompany!123';
process.env.SEED_SEEKER_PASSWORD = 'TestSeeker!123';
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;

const NOW = Date.parse('2026-12-13T12:00:00Z');
const post = (over = {}) => ({
  channel: 'arabengjob', postId: 'arabengjob/293',
  url: 'https://t.me/arabengjob/293',
  text: 'وظيفة جديدة: مهندس معماري\nالشركة: شركة البناء الحديثة\nالمكان: السعودية\nنوع الدوام: دوام كامل\nللتفاصيل والتقديم من هنا:\nhttps://arabengjobs.net/jobs/arch-1',
  links: ['https://arabengjobs.net/jobs/arch-1'],
  publishedAt: '2026-12-13T11:21:34+00:00', ...over,
});

test('telegram: structured Arabic post extracted with channel attribution', () => {
  const [job] = jobsFromSocialPost(post(), { channelName: 'وظايف مهندسين', now: NOW });
  assert.equal(job.source, 'telegram');
  assert.equal(job.title, 'مهندس معماري');
  assert.equal(job.company, 'شركة البناء الحديثة');
  assert.equal(job.location, 'السعودية');
  assert.equal(job.applyUrl, 'https://arabengjobs.net/jobs/arch-1');
  assert.ok(job.description.includes('t.me/arabengjob/293'));
});

test('telegram: preview HTML parsed (posts, links, dates), service msgs skipped', () => {
  const html = `<div class="tgme_widget_message_wrap"><div data-post="arabengjob/293">
    <div class="tgme_widget_message_text">وظيفة جديدة: مهندس معماري<br>الشركة: شركة البناء<br>
    <a href="https://arabengjobs.net/jobs/arch-1">apply</a></div>
    <time datetime="2026-12-13T11:21:34+00:00"></time></div></div>
    <div class="tgme_widget_message_wrap"><div data-post="arabengjob/1"></div></div>`;
  const posts = parseTelegramPreview(html, 'arabengjob');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].links[0], 'https://arabengjobs.net/jobs/arch-1');
  assert.equal(jobsFromSocialPost(posts[0], { now: NOW }).length, 1);
});

test('telegram: non-jobs, scams, promos and stale posts rejected', () => {
  assert.equal(jobsFromSocialPost(post({ text: '🎓 دليل القبول | الدرس 3\nمعرض الأعمال: كيف تجمع أعمالك دون خبرة، أنشئ حساباً على Behance وابدأ بتصميمات بسيطة ونماذج أولية', links: [] }), { now: NOW }).length, 0);
  assert.equal(jobsFromSocialPost(post({ text: 'Earn $500 per day! Guaranteed income investment opportunity, double your money. Apply now https://scam.example', links: ['https://scam.example'] }), { now: NOW }).length, 0);
  assert.equal(jobsFromSocialPost(post({ publishedAt: '2023-03-24T00:00:00Z' }), { now: NOW }).length, 0);
  assert.equal(jobsFromSocialPost(post({ text: 'اشترك في قناتنا على واتساب ليصلك جديد الوظائف أولاً بأول، فعّل الإشعارات الآن https://whatsapp.com/channel/x', links: ['https://whatsapp.com/channel/x'] }), { now: NOW }).length, 0);
});

test('telegram: digest post splits into one job per role; email-apply kept', () => {
  const digest = post({
    text: '5 remote roles in marketing and engineering\n\nMarketing Manager — Alpaca\nRemote: North America. B2B marketing, HubSpot, Google Ads.\n\nSenior Full Stack Engineer — Canonical\nRemote: EMEA. React, TypeScript, Node.js.',
    links: ['https://t.me/RemoteJobs'],
  });
  const jobs = jobsFromSocialPost(digest, { channelName: 'Remote Jobs', now: NOW });
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].company, 'Alpaca');
  assert.ok(jobs[1].skills.includes('React'));
  const emailJob = jobsFromSocialPost(post({
    text: "We're hiring (Senior Accountant) for Abnaa Sinai for construction.\nLocation: Maadi, Cairo.\nSend your CV to hr@example.com mentioning the title.",
    links: [],
  }), { now: NOW });
  assert.equal(emailJob.length, 1);
  assert.equal(emailJob[0].applyUrl, 'https://t.me/arabengjob/293');
});

test('browser bot: robots.txt respected, fixture extraction works', () => {
  assert.equal(robotsAllows('User-agent: *\nDisallow: /jobs/', '/jobs/1'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /private/\nAllow: /jobs/', '/jobs/1'), true);
  const html = `<div class="job-listing"><h3 class="job-title">React Developer</h3>
    <span class="job-company">Acme</span><span class="job-location">Remote</span>
    <a href="/jobs/42">Apply</a></div>`;
  const jobs = extractJobsFromHtml(html, {
    url: 'https://example.com/careers', name: 'Example',
    selectors: { item: '.job-listing', title: '.job-title', company: '.job-company', location: '.job-location', link: 'a' },
  });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].title, 'React Developer');
  assert.equal(jobs[0].applyUrl, 'https://example.com/jobs/42');
});

test('registry: config valid, telegram channels present, facebook disabled, due logic', () => {
  const reg = loadRegistry();
  assert.deepEqual(validateRegistry(reg), []);
  const tg = reg.sources.find((s) => s.id === 'telegram');
  assert.ok(tg.channels.filter((c) => c.enabled !== false).length >= 5);
  assert.equal(reg.sources.find((s) => s.id === 'facebook').enabled, false);
  const due = dueSources(reg, { telegram: new Date(NOW).toISOString() }, NOW);
  assert.ok(!due.some((s) => s.id === 'telegram'));
  assert.ok(due.some((s) => s.id === 'remoteok'));
});

test('recommendations: skills/followed rank first, dismiss+applied excluded, bilingual reasons', () => {
  const jobs = [
    { id: 'a', status: 'open', title: 'React Dev', companyId: 'c1', skills: ['React', 'TypeScript'], category: 'Engineering', location: 'Remote', remote: true, salaryMin: 3000, salaryMax: 4000, postedDaysAgo: 1 },
    { id: 'b', status: 'open', title: 'Chef', companyId: 'c2', skills: ['Cooking'], category: 'Operations', location: 'Cairo', remote: false, salaryMin: 500, salaryMax: 700, postedDaysAgo: 1 },
    { id: 'c', status: 'open', title: 'React Dev 2', companyId: 'c1', skills: ['React'], category: 'Engineering', location: 'Remote', remote: true, salaryMin: 3000, salaryMax: 4000, postedDaysAgo: 1 },
    { id: 'd', status: 'open', title: 'Applied React', companyId: 'c1', skills: ['React'], category: 'Engineering', location: 'Remote', remote: true, salaryMin: 3000, salaryMax: 4000, postedDaysAgo: 1 },
  ];
  const events = [{ type: 'save', jobId: 'x', jobCategory: 'Engineering', jobSkills: ['React'], jobCompanyId: 'c1', jobRemote: true },
    { type: 'dismiss', jobId: 'c' }];
  const recs = recommendJobs(jobs, { skills: ['React'], location: 'Remote', appliedJobIds: ['d'] }, events, ['c1'], 6);
  assert.equal(recs[0].job.id, 'a');
  assert.ok(!recs.some((r) => r.job.id === 'c' || r.job.id === 'd'));
  assert.ok(recs[0].reasons.some((r) => /React/.test(r.en) && /React/.test(r.ar)));
  assert.ok(recs[0].reasons.some((r) => r.ar.includes('تتابعها')));
});

test('i18n: ar/en dictionaries mirror keys, RTL switch wired', () => {
  const src = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  const keys = (block) => [...block.matchAll(/^\s{4}(\w+):/gm)].map((m) => m[1]).sort();
  const [en, ar] = src.split(/\n  ar: \{/);
  assert.deepEqual(keys(ar), keys(en.split('en: {')[1]));
  assert.ok(src.includes("lang === 'ar' ? 'rtl' : 'ltr'"));
  assert.ok(src.includes('hireloom-lang'));
});

// --- events API integration (PGlite) ---
function call(handler, { method = 'GET', url = '/', body, token } = {}) {
  return new Promise((resolve) => {
    const req = { method, url, body, headers: token ? { authorization: `Bearer ${token}` } : {} };
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; },
      end(payload) { resolve({ status: this.statusCode, json: JSON.parse(payload) }); } };
    handler(req, res);
  });
}
let seekerToken;
before(async () => {
  const db = new PGlite();
  __setDbForTests(async (text, params = []) => {
    if (!params.length && text.includes(';')) { await db.exec(text); return { rows: [] }; }
    return db.query(text, params);
  });
  await ensureDb();
  seekerToken = (await call(loginHandler, { method: 'POST', body: { email: 'seeker@hireloom.app', password: 'TestSeeker!123' } })).json.token;
});

test('events: record, list own, opt-out stops recording, delete history, auth required', async () => {
  assert.equal((await call(eventsHandler, { method: 'GET' })).status, 401);
  const jobs = (await call(jobsHandler, { url: '/api/jobs' })).json.jobs;
  const jobId = jobs[0].id;
  let r = await call(eventsHandler, { method: 'POST', token: seekerToken, body: { type: 'view', jobId } });
  assert.equal(r.status, 201);
  r = await call(eventsHandler, { method: 'POST', token: seekerToken, body: { type: 'search', query: 'react' } });
  assert.equal(r.json.recorded, true);
  r = await call(eventsHandler, { method: 'GET', token: seekerToken });
  assert.equal(r.json.trackingEnabled, true);
  assert.equal(r.json.events.length, 2);
  assert.equal(r.json.events.find((e) => e.type === 'view').jobCategory, jobs[0].category);
  // opt out
  r = await call(eventsHandler, { method: 'PATCH', token: seekerToken, body: { trackingEnabled: false } });
  assert.equal(r.json.trackingEnabled, false);
  r = await call(eventsHandler, { method: 'POST', token: seekerToken, body: { type: 'view', jobId } });
  assert.equal(r.json.recorded, false);
  r = await call(eventsHandler, { method: 'GET', token: seekerToken });
  assert.equal(r.json.events.length, 2);
  // delete history
  r = await call(eventsHandler, { method: 'DELETE', token: seekerToken });
  assert.equal(r.json.deleted, 2);
  r = await call(eventsHandler, { method: 'GET', token: seekerToken });
  assert.equal(r.json.events.length, 0);
  assert.equal((await call(eventsHandler, { method: 'POST', token: seekerToken, body: { type: 'bogus' } })).status, 422);
});
