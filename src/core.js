// Pure business logic shared by the UI and unit tests (no DOM, no React).

export const STAGES = ['Applied', 'Screening', 'Interview', 'Offer', 'Hired'];

/** Role-based access control matrix. Single source of truth for the UI. */
export const PERMISSIONS = {
  guest: ['browse', 'viewCompany'],
  seeker: ['browse', 'viewCompany', 'save', 'apply', 'alert', 'trackApplications', 'editSkills'],
  company: ['browse', 'viewCompany', 'post', 'manageOwnJobs', 'reviewApplicants'],
  admin: ['browse', 'viewCompany', 'post', 'manageOwnJobs', 'reviewApplicants', 'moderate', 'manageUsers', 'viewStats'],
};

export function can(role, action) {
  return (PERMISSIONS[role] || PERMISSIONS.guest).includes(action);
}

/** Percentage of a job's required skills the seeker already has (0–100). */
export function matchScore(userSkills = [], jobSkills = []) {
  if (!jobSkills.length) return 100;
  const mine = new Set(userSkills.map((s) => s.trim().toLowerCase()));
  const hit = jobSkills.filter((s) => mine.has(s.trim().toLowerCase())).length;
  return Math.round((hit / jobSkills.length) * 100);
}

export function missingSkills(userSkills = [], jobSkills = []) {
  const mine = new Set(userSkills.map((s) => s.trim().toLowerCase()));
  return jobSkills.filter((s) => !mine.has(s.trim().toLowerCase()));
}

export function filterJobs(jobs, f = {}) {
  const q = (f.query || '').trim().toLowerCase();
  return jobs.filter((j) => {
    if (f.onlyOpen !== false && j.status !== 'open') return false;
    if (q && !`${j.title} ${j.company} ${j.skills.join(' ')} ${j.category}`.toLowerCase().includes(q)) return false;
    if (f.category && f.category !== 'All' && j.category !== f.category) return false;
    if (f.location && f.location !== 'All' && j.location !== f.location) return false;
    if (f.type && f.type !== 'All' && j.type !== f.type) return false;
    if (f.remoteOnly && !j.remote) return false;
    if (f.minSalary && j.salaryMax < Number(f.minSalary)) return false;
    if (f.minMatch && matchScore(f.skills || [], j.skills) < Number(f.minMatch)) return false;
    return true;
  });
}

export function sortJobs(jobs, sort = 'newest', skills = []) {
  const arr = [...jobs];
  if (sort === 'salary') arr.sort((a, b) => b.salaryMax - a.salaryMax);
  else if (sort === 'match') arr.sort((a, b) => matchScore(skills, b.skills) - matchScore(skills, a.skills));
  else if (sort === 'applicants') arr.sort((a, b) => a.applicants - b.applicants);
  else arr.sort((a, b) => a.postedDaysAgo - b.postedDaysAgo);
  return arr;
}

/** Jobs matching a saved alert (keyword + optional category/location). */
export function alertMatches(jobs, alert) {
  return filterJobs(jobs, { query: alert.keyword, category: alert.category, location: alert.location, remoteOnly: alert.remoteOnly });
}

export function nextStage(stage) {
  const i = STAGES.indexOf(stage);
  return i >= 0 && i < STAGES.length - 1 ? STAGES[i + 1] : stage;
}

export function salaryLabel(j) {
  return `$${j.salaryMin.toLocaleString()}–$${j.salaryMax.toLocaleString()}/mo`;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateAuth({ name, email, password, role }, mode) {
  const errors = {};
  if (mode === 'register' && (!name || name.trim().length < 2)) errors.name = 'Please enter your name (2+ characters).';
  if (!EMAIL_RE.test(email || '')) errors.email = 'Please enter a valid email address.';
  if (!password || password.length < 6) errors.password = 'Password must be at least 6 characters.';
  if (mode === 'register' && !['seeker', 'company'].includes(role)) errors.role = 'Choose seeker or company.';
  return errors;
}

export function validateJob(j) {
  const errors = {};
  if (!j.title || j.title.trim().length < 4) errors.title = 'Title needs at least 4 characters.';
  if (!j.category) errors.category = 'Pick a category.';
  if (!j.location || j.location.trim().length < 2) errors.location = 'Location is required.';
  if (!j.type) errors.type = 'Pick a job type.';
  if (!(Number(j.salaryMin) > 0)) errors.salaryMin = 'Enter a positive minimum salary.';
  if (!(Number(j.salaryMax) >= Number(j.salaryMin))) errors.salaryMax = 'Maximum must be ≥ minimum.';
  if (!j.description || j.description.trim().length < 30) errors.description = 'Description needs at least 30 characters.';
  if (!j.skills || j.skills.length === 0) errors.skills = 'Add at least one skill.';
  return errors;
}

export function validateApplication(a) {
  const errors = {};
  if (!a.cover || a.cover.trim().length < 20) errors.cover = 'Tell the company why you fit (20+ characters).';
  return errors;
}
