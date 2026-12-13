import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAGES, alertMatches, can, filterJobs, matchScore, missingSkills, nextStage, sortJobs, validateApplication, validateAuth, validateJob } from '../src/core.js';

const JOBS = [
  { id: '1', title: 'React Engineer', company: 'A', category: 'Engineering', location: 'Remote', type: 'Full-time', remote: true, salaryMin: 4000, salaryMax: 6000, skills: ['React', 'TypeScript'], status: 'open', postedDaysAgo: 1, applicants: 10 },
  { id: '2', title: 'Designer', company: 'B', category: 'Design', location: 'Berlin', type: 'Part-time', remote: false, salaryMin: 2000, salaryMax: 3000, skills: ['Figma'], status: 'open', postedDaysAgo: 3, applicants: 5 },
  { id: '3', title: 'Node Dev', company: 'A', category: 'Engineering', location: 'Cairo', type: 'Contract', remote: true, salaryMin: 2500, salaryMax: 3500, skills: ['Node.js', 'React'], status: 'pending', postedDaysAgo: 0, applicants: 0 },
];

test('RBAC: seeker can save/apply but cannot post or moderate', () => {
  assert.equal(can('seeker', 'save'), true);
  assert.equal(can('seeker', 'apply'), true);
  assert.equal(can('seeker', 'post'), false);
  assert.equal(can('seeker', 'moderate'), false);
  assert.equal(can('seeker', 'manageUsers'), false);
});

test('RBAC: company can post/review but cannot apply or moderate', () => {
  assert.equal(can('company', 'post'), true);
  assert.equal(can('company', 'reviewApplicants'), true);
  assert.equal(can('company', 'apply'), false);
  assert.equal(can('company', 'moderate'), false);
});

test('RBAC: admin can moderate/manage users; guest only browses', () => {
  assert.equal(can('admin', 'moderate'), true);
  assert.equal(can('admin', 'manageUsers'), true);
  assert.equal(can('admin', 'viewStats'), true);
  assert.equal(can('guest', 'browse'), true);
  assert.equal(can('guest', 'apply'), false);
  assert.equal(can('nonsense', 'post'), false);
});

test('skill match score + missing skills', () => {
  assert.equal(matchScore(['React', 'TypeScript'], ['React', 'TypeScript']), 100);
  assert.equal(matchScore(['react'], ['React', 'TypeScript']), 50);
  assert.equal(matchScore([], ['React']), 0);
  assert.equal(matchScore(['React'], []), 100);
  assert.deepEqual(missingSkills(['React'], ['React', 'Docker']), ['Docker']);
});

test('search + filters: query, category, location, type, remote, salary, match', () => {
  assert.equal(filterJobs(JOBS, { query: 'react' }).length, 1); // pending hidden
  assert.equal(filterJobs(JOBS, { category: 'Design' }).length, 1);
  assert.equal(filterJobs(JOBS, { location: 'Berlin' })[0].id, '2');
  assert.equal(filterJobs(JOBS, { type: 'Part-time' }).length, 1);
  assert.equal(filterJobs(JOBS, { remoteOnly: true }).length, 1);
  assert.equal(filterJobs(JOBS, { minSalary: 5000 }).length, 1);
  assert.equal(filterJobs(JOBS, { minMatch: 100, skills: ['React', 'TypeScript'] }).length, 1);
  assert.equal(filterJobs(JOBS, { query: 'zzz-no-match' }).length, 0);
  assert.equal(filterJobs(JOBS, { onlyOpen: false }).length, 3);
});

test('sorting: salary, match, applicants, newest', () => {
  assert.equal(sortJobs(JOBS, 'salary')[0].id, '1');
  assert.equal(sortJobs(JOBS, 'applicants')[0].id, '3');
  assert.equal(sortJobs(JOBS, 'newest')[0].id, '3');
  assert.equal(sortJobs(JOBS, 'match', ['Figma'])[0].id, '2');
});

test('job alerts match keyword/category/location', () => {
  assert.equal(alertMatches(JOBS, { keyword: 'react', category: 'All', location: 'All' }).length, 1);
  assert.equal(alertMatches(JOBS, { keyword: '', category: 'Design', location: 'All' }).length, 1);
  assert.equal(alertMatches(JOBS, { keyword: 'react', category: 'Design', location: 'All' }).length, 0);
});

test('application stages advance and cap at Hired', () => {
  assert.equal(nextStage('Applied'), 'Screening');
  assert.equal(nextStage('Offer'), 'Hired');
  assert.equal(nextStage('Hired'), 'Hired');
  assert.equal(STAGES.length, 5);
});

test('auth validation', () => {
  assert.deepEqual(validateAuth({ email: 'a@b.co', password: 'secret' }, 'login'), {});
  assert.ok(validateAuth({ email: 'nope', password: '123' }, 'login').email);
  assert.ok(validateAuth({ email: 'a@b.co', password: '123' }, 'login').password);
  assert.ok(validateAuth({ name: 'x', email: 'a@b.co', password: 'secret', role: 'admin' }, 'register').name);
  assert.ok(validateAuth({ name: 'Valid Name', email: 'a@b.co', password: 'secret', role: 'admin' }, 'register').role);
});

test('job + application validation', () => {
  const good = { title: 'Backend Engineer', category: 'Engineering', location: 'Remote', type: 'Full-time', salaryMin: 2000, salaryMax: 3000, description: 'x'.repeat(40), skills: ['Node.js'] };
  assert.deepEqual(validateJob(good), {});
  assert.ok(validateJob({ ...good, salaryMax: 1000 }).salaryMax);
  assert.ok(validateJob({ ...good, description: 'short' }).description);
  assert.ok(validateJob({ ...good, skills: [] }).skills);
  assert.deepEqual(validateApplication({ cover: 'x'.repeat(25) }), {});
  assert.ok(validateApplication({ cover: 'hi' }).cover);
});

import { WITHDRAWN_STAGE, activeApplicationFor, canWithdraw, hasWithdrawnFrom, isActiveApplication, isWithdrawn, withdrawApplication } from '../src/core.js';

const APPS = [
  { id: 'a1', jobId: '1', seekerEmail: 'seeker@example.com', stage: 'Interview' },
  { id: 'a2', jobId: '2', seekerEmail: 'seeker@example.com', stage: 'Hired' },
  { id: 'a3', jobId: '1', seekerEmail: 'other@example.com', stage: 'Applied' },
];

test('RBAC: only seekers can withdraw applications', () => {
  assert.equal(can('seeker', 'withdrawApplication'), true);
  assert.equal(can('company', 'withdrawApplication'), false);
  assert.equal(can('admin', 'withdrawApplication'), false);
  assert.equal(can('guest', 'withdrawApplication'), false);
});

test('withdraw: owner withdraws, stage + previousStage recorded, input untouched', () => {
  const next = withdrawApplication(APPS, 'a1', 'seeker@example.com');
  assert.notEqual(next, APPS);
  assert.equal(next[0].stage, WITHDRAWN_STAGE);
  assert.equal(next[0].previousStage, 'Interview');
  assert.equal(APPS[0].stage, 'Interview'); // original not mutated
  assert.equal(next[1], APPS[1]); // other applications untouched
  assert.ok(isWithdrawn(next[0]));
  assert.equal(isActiveApplication(next[0]), false);
  assert.equal(nextStage(WITHDRAWN_STAGE), WITHDRAWN_STAGE); // terminal
});

test('withdraw: non-owner, double-withdraw and Hired are refused (no-op)', () => {
  assert.equal(withdrawApplication(APPS, 'a1', 'other@example.com'), APPS);
  assert.equal(withdrawApplication(APPS, 'a1', null), APPS);
  assert.equal(withdrawApplication(APPS, 'missing', 'seeker@example.com'), APPS);
  assert.equal(canWithdraw(APPS[1], 'seeker@example.com'), false); // Hired
  assert.equal(withdrawApplication(APPS, 'a2', 'seeker@example.com'), APPS);
  const once = withdrawApplication(APPS, 'a1', 'seeker@example.com');
  assert.equal(canWithdraw(once[0], 'seeker@example.com'), false);
  assert.equal(withdrawApplication(once, 'a1', 'seeker@example.com'), once);
});

test('re-apply: withdrawn application frees the job, active one blocks it', () => {
  assert.equal(activeApplicationFor(APPS, 'seeker@example.com', '1')?.id, 'a1');
  assert.equal(hasWithdrawnFrom(APPS, 'seeker@example.com', '1'), false);
  const withdrawn = withdrawApplication(APPS, 'a1', 'seeker@example.com');
  assert.equal(activeApplicationFor(withdrawn, 'seeker@example.com', '1'), null);
  assert.equal(hasWithdrawnFrom(withdrawn, 'seeker@example.com', '1'), true);
  // Another seeker's active application for the same job is unaffected.
  assert.equal(activeApplicationFor(withdrawn, 'other@example.com', '1')?.id, 'a3');
  // After re-applying, the fresh active application blocks duplicates again.
  const reapplied = [{ id: 'a9', jobId: '1', seekerEmail: 'seeker@example.com', stage: 'Applied' }, ...withdrawn];
  assert.equal(activeApplicationFor(reapplied, 'seeker@example.com', '1')?.id, 'a9');
});

import { SALARY_NEAR_MEDIAN_PCT, jobSimilarity, median, salaryBenchmark, salaryMidpoint, similarJobs } from '../src/core.js';

const SJ = (id, over = {}) => ({
  id, title: `Job ${id}`, company: 'Acme Co', category: 'Engineering', location: 'Remote',
  type: 'Full-time', remote: true, salaryMin: 4000, salaryMax: 6000,
  skills: ['React', 'TypeScript'], status: 'open', postedDaysAgo: 1, applicants: 10, ...over,
});

test('similar jobs: ranked by skills/category/location, self + closed/pending excluded', () => {
  const target = SJ('t');
  const jobs = [
    target,
    SJ('same', { skills: ['react', 'TypeScript', 'CSS'] }), // case-insensitive overlap
    SJ('cat-only', { skills: ['Docker'], location: 'Cairo', remote: false }),
    SJ('unrelated', { category: 'Marketing', skills: ['SEO'], location: 'Berlin', remote: false, type: 'Part-time' }),
    SJ('closed-twin', { status: 'closed' }),
    SJ('pending-twin', { status: 'pending' }),
  ];
  const out = similarJobs(jobs, target);
  assert.deepEqual(out.map((r) => r.job.id), ['same', 'cat-only']); // unrelated (score 0) dropped
  assert.deepEqual(out[0].sharedSkills, ['React', 'TypeScript']);
  assert.ok(out[0].similarity > out[1].similarity);
  assert.equal(similarJobs(jobs, target, 1).length, 1); // limit honoured
  assert.deepEqual(similarJobs(jobs, target, 0), []);
  assert.deepEqual(similarJobs(jobs, null), []);
  assert.deepEqual(similarJobs([], target), []);
});

test('similar jobs: location/remote and type break skill ties deterministically', () => {
  const target = SJ('t');
  const near = SJ('near', { skills: ['React'], postedDaysAgo: 5 });
  const far = SJ('far', { skills: ['React'], location: 'Berlin', remote: false, type: 'Contract', postedDaysAgo: 0 });
  const out = similarJobs([target, far, near], target);
  assert.deepEqual(out.map((r) => r.job.id), ['near', 'far']);
  assert.equal(jobSimilarity(target, target).score, 100);
  assert.equal(jobSimilarity(SJ('a', { skills: [] }), SJ('b', { skills: [] })).sharedSkills.length, 0);
});

test('salary benchmark: above / below / near the category median (open jobs only)', () => {
  const jobs = [
    SJ('low', { salaryMin: 2000, salaryMax: 3000 }),   // midpoint 2500
    SJ('mid', { salaryMin: 4000, salaryMax: 6000 }),   // midpoint 5000
    SJ('high', { salaryMin: 7000, salaryMax: 9000 }),  // midpoint 8000
    SJ('closed-rich', { salaryMin: 50000, salaryMax: 60000, status: 'closed' }), // must not skew median
    SJ('other-cat', { category: 'Design', salaryMin: 50000, salaryMax: 60000 }),
  ];
  const high = salaryBenchmark(jobs, jobs[2]);
  assert.equal(high.median, 5000);
  assert.equal(high.sampleSize, 3);
  assert.equal(high.diffPercent, 60);
  assert.equal(high.verdict, 'above');
  const low = salaryBenchmark(jobs, jobs[0]);
  assert.equal(low.diffPercent, -50);
  assert.equal(low.verdict, 'below');
  const mid = salaryBenchmark(jobs, jobs[1]);
  assert.equal(mid.diffPercent, 0);
  assert.equal(mid.verdict, 'near');
  // Just inside the near band still counts as near.
  const nearJobs = [SJ('a', { salaryMin: 4900, salaryMax: 5100 }), SJ('b', { salaryMin: 4700, salaryMax: 4900 })];
  assert.ok(Math.abs(salaryBenchmark(nearJobs, nearJobs[0]).diffPercent) <= SALARY_NEAR_MEDIAN_PCT);
  assert.equal(salaryBenchmark(nearJobs, nearJobs[0]).verdict, 'near');
});

test('salary benchmark: insufficient data instead of a misleading 0%', () => {
  const solo = SJ('solo', { category: 'Operations' });
  const out = salaryBenchmark([solo, SJ('eng')], solo);
  assert.equal(out.verdict, 'insufficient');
  assert.equal(out.diffPercent, null);
  assert.equal(out.sampleSize, 1);
  assert.equal(salaryBenchmark([], solo).verdict, 'insufficient');
  assert.equal(salaryBenchmark([solo], null).verdict, 'insufficient');
  assert.equal(salaryMidpoint({ salaryMin: 3000, salaryMax: 1000 }), null);
  assert.equal(salaryMidpoint(null), null);
});

test('median: odd/even/empty, input not mutated', () => {
  const input = [9, 1, 5];
  assert.equal(median(input), 5);
  assert.deepEqual(input, [9, 1, 5]);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
});

import { COMPARE_MAX, compareJobs, compareRows, isComparable, pruneCompare, toggleCompare } from '../src/core.js';

const CJ = (id, over = {}) => ({
  id, title: `Job ${id}`, company: `Co ${id}`, category: 'Engineering', location: 'Remote',
  type: 'Full-time', remote: true, salaryMin: 4000, salaryMax: 6000,
  skills: ['React', 'TypeScript'], status: 'open', postedDaysAgo: 1, applicants: 10, ...over,
});

test('compare: guests and seekers may compare (RBAC)', () => {
  assert.equal(can('guest', 'compare'), true);
  assert.equal(can('seeker', 'compare'), true);
});

test('compare: toggle adds/removes, enforces max 3 with a message, input untouched', () => {
  assert.equal(COMPARE_MAX, 3);
  const a = toggleCompare([], CJ('a'));
  assert.deepEqual(a, { ids: ['a'], action: 'added', message: null });
  const full = ['a', 'b', 'c'];
  const rejected = toggleCompare(full, CJ('d'));
  assert.equal(rejected.action, 'rejected');
  assert.equal(rejected.ids, full); // unchanged, same array
  assert.match(rejected.message, /up to 3 jobs/);
  const removed = toggleCompare(full, CJ('b'));
  assert.deepEqual(removed.ids, ['a', 'c']);
  assert.equal(removed.action, 'removed');
  assert.deepEqual(full, ['a', 'b', 'c']); // original not mutated
});

test('compare: pending/closed jobs are never comparable', () => {
  assert.equal(isComparable(CJ('a')), true);
  assert.equal(isComparable(CJ('a', { status: 'pending' })), false);
  assert.equal(isComparable(CJ('a', { status: 'closed' })), false);
  assert.equal(isComparable(null), false);
  const rejected = toggleCompare([], CJ('p', { status: 'pending' }));
  assert.equal(rejected.action, 'rejected');
  assert.match(rejected.message, /Only open jobs/);
  // A job that closed after being selected can still be toggled off.
  assert.deepEqual(toggleCompare(['x'], CJ('x', { status: 'closed' })).ids, []);
});

test('compare: prune drops stale/closed/duplicate ids and caps at 3', () => {
  const jobs = [CJ('a'), CJ('b'), CJ('c'), CJ('d'), CJ('e', { status: 'closed' })];
  assert.deepEqual(pruneCompare(['e', 'a', 'gone', 'a', 'b', 'c', 'd'], jobs), ['a', 'b', 'c']);
  assert.deepEqual(pruneCompare(null, jobs), []);
  assert.deepEqual(pruneCompare(['a'], []), []);
});

test('compare: best flags for salary/match/applicants/newest, ties shared', () => {
  const jobs = [
    CJ('rich', { salaryMin: 7000, salaryMax: 9000, skills: ['React', 'Docker'], applicants: 40, postedDaysAgo: 6 }),
    CJ('fit', { salaryMin: 3000, salaryMax: 5000, skills: ['React', 'TypeScript'], applicants: 5, postedDaysAgo: 0 }),
    CJ('tied', { salaryMin: 6000, salaryMax: 10000, skills: ['React', 'TypeScript'], applicants: 5, postedDaysAgo: 0 }),
  ];
  const [rich, fit, tied] = compareJobs(jobs, ['React', 'TypeScript']);
  assert.equal(rich.midpoint, 8000);
  assert.equal(rich.best.salary, true); // tied at 8000 with 'tied'
  assert.equal(tied.best.salary, true);
  assert.equal(fit.best.salary, false);
  assert.equal(fit.match, 100);
  assert.equal(fit.best.match, true);
  assert.equal(tied.best.match, true);
  assert.equal(rich.best.match, false);
  assert.deepEqual(rich.missing, ['Docker']);
  assert.equal(fit.best.applicants, true); // tied fewest (5)
  assert.equal(tied.best.applicants, true);
  assert.equal(fit.best.newest, true);
  assert.equal(rich.best.newest, false);
  // A single job has nothing to beat: no best flags.
  assert.deepEqual(compareJobs([jobs[0]], ['React'])[0].best, { salary: false, match: false, applicants: false, newest: false });
});

test('compare: no skills means null match (not 0%), closed/dupes dropped, capped', () => {
  const jobs = [CJ('a'), CJ('a'), CJ('b', { status: 'closed' }), CJ('c'), CJ('d'), CJ('e')];
  const entries = compareJobs(jobs, []);
  assert.deepEqual(entries.map((e) => e.job.id), ['a', 'c', 'd']);
  assert.equal(entries[0].match, null);
  assert.equal(entries[0].missing, null);
  assert.equal(entries[0].best.match, false);
});

test('compare rows: labels, formatted cells and accessible best labels', () => {
  const rows = compareRows([
    CJ('a', { company: 'Alpha', salaryMin: 4000, salaryMax: 6000, applicants: 30, postedDaysAgo: 3 }),
    CJ('b', { company: 'Beta', salaryMin: 2000, salaryMax: 3000, skills: ['React', 'Docker'], location: 'Cairo', remote: false, type: 'Contract', category: 'Design', applicants: 4, postedDaysAgo: 0 }),
  ], ['React', 'TypeScript']);
  assert.deepEqual(rows.map((r) => r.key), ['company', 'salaryBand', 'salaryMidpoint', 'match', 'missing', 'location', 'type', 'category', 'applicants', 'posted']);
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.cells]));
  assert.equal(byKey.company[0].text, 'Alpha');
  assert.equal(byKey.salaryBand[0].text, '$4,000–$6,000/mo');
  assert.equal(byKey.salaryMidpoint[0].text, '$5,000/mo');
  assert.equal(byKey.salaryMidpoint[0].best, true);
  assert.equal(byKey.salaryMidpoint[0].bestLabel, 'Highest salary midpoint');
  assert.equal(byKey.salaryMidpoint[1].bestLabel, null);
  assert.equal(byKey.match[0].text, '100%');
  assert.equal(byKey.missing[0].text, 'None — you cover every listed skill');
  assert.equal(byKey.missing[1].text, 'Docker');
  assert.equal(byKey.location[1].text, 'Cairo · On-site / hybrid');
  assert.equal(byKey.applicants[1].bestLabel, 'Fewest applicants');
  assert.equal(byKey.posted[1].text, 'Today');
  assert.equal(byKey.posted[1].bestLabel, 'Newest posting');
  // Without skills the match row explains itself instead of faking 0%.
  const guestRows = compareRows([CJ('a'), CJ('b')], []);
  const guestMatch = guestRows.find((r) => r.key === 'match');
  assert.match(guestMatch.cells[0].text, /Add your skills/);
  assert.equal(guestMatch.cells[0].best, false);
});
