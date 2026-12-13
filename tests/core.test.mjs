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
