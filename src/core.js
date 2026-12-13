// Pure business logic shared by the UI and unit tests (no DOM, no React).

export const STAGES = ['Applied', 'Screening', 'Interview', 'Offer', 'Hired'];

/** Terminal stage a seeker puts their own application into by withdrawing. */
export const WITHDRAWN_STAGE = 'Withdrawn';

/** Role-based access control matrix. Single source of truth for the UI. */
export const PERMISSIONS = {
  guest: ['browse', 'viewCompany', 'compare'],
  seeker: ['browse', 'viewCompany', 'compare', 'save', 'apply', 'withdrawApplication', 'alert', 'trackApplications', 'editSkills', 'followCompany'],
  company: ['browse', 'viewCompany', 'compare', 'post', 'manageOwnJobs', 'reviewApplicants', 'followCompany'],
  admin: ['browse', 'viewCompany', 'compare', 'post', 'manageOwnJobs', 'reviewApplicants', 'moderate', 'manageUsers', 'viewStats', 'followCompany'],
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
    if (f.location && f.location !== 'All' && !j.location.toLowerCase().includes(String(f.location).toLowerCase())) return false;
    if (f.type && f.type !== 'All' && j.type !== f.type) return false;
    if (f.remoteOnly && !j.remote) return false;
    if (f.minSalary && j.salaryMax < Number(f.minSalary)) return false;
    if (f.minMatch && matchScore(f.skills || [], j.skills) < Number(f.minMatch)) return false;
    return true;
  });
}

export function sortJobs(jobs, sort = 'newest', skills = []) {
  const arr = [...jobs];
  if (sort === 'salary' || sort === 'salary_desc') arr.sort((a, b) => (b.salaryMax ?? -1) - (a.salaryMax ?? -1));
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

export function isWithdrawn(application) {
  return application?.stage === WITHDRAWN_STAGE;
}

/** An application still in play: not withdrawn (Hired counts as active history). */
export function isActiveApplication(application) {
  return Boolean(application) && !isWithdrawn(application);
}

/**
 * Only the owning seeker may withdraw, and only before being Hired.
 * Withdrawing twice, or someone else's application, is never allowed.
 */
export function canWithdraw(application, seekerEmail) {
  return isActiveApplication(application)
    && application.stage !== 'Hired'
    && Boolean(seekerEmail)
    && application.seekerEmail === seekerEmail;
}

/**
 * Withdraw one application, remembering the stage it left from.
 * Returns a new array; returns the original array unchanged when the
 * withdrawal is not allowed, so callers can detect a no-op by identity.
 */
export function withdrawApplication(applications, applicationId, seekerEmail) {
  const target = applications.find((a) => a.id === applicationId);
  if (!canWithdraw(target, seekerEmail)) return applications;
  return applications.map((a) => (a.id === applicationId
    ? { ...a, stage: WITHDRAWN_STAGE, previousStage: a.stage }
    : a));
}

/** The seeker's live application for a job, if any (withdrawn ones don't block re-applying). */
export function activeApplicationFor(applications, seekerEmail, jobId) {
  return applications.find((a) => a.seekerEmail === seekerEmail && a.jobId === jobId && isActiveApplication(a)) || null;
}

export function hasWithdrawnFrom(applications, seekerEmail, jobId) {
  return applications.some((a) => a.seekerEmail === seekerEmail && a.jobId === jobId && isWithdrawn(a));
}

export function salaryLabel(j, lang = 'en') {
  const min = Number(j?.salaryMin);
  const max = Number(j?.salaryMax);
  if (!Number.isFinite(min) || min <= 0) {
    return lang === 'ar' ? 'الراتب غير معلن' : 'Salary not published';
  }
  if (!Number.isFinite(max) || max <= min) return `$${min.toLocaleString('en-US')}/mo`;
  return `$${min.toLocaleString('en-US')}–$${max.toLocaleString('en-US')}/mo`;
}

/** Midpoint of a job's published salary band, or null when the band is unusable. */
export function salaryMidpoint(job) {
  const min = Number(job?.salaryMin);
  const max = Number(job?.salaryMax);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < min) return null;
  return (min + max) / 2;
}

/** Median of a numeric list (null for an empty / all-invalid list). Input is not mutated. */
export function median(values = []) {
  const sorted = values.filter((v) => Number.isFinite(Number(v))).map(Number).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Within this many percent of the category median counts as "around the median". */
export const SALARY_NEAR_MEDIAN_PCT = 5;

/**
 * Salary indicator for one job vs the median salary midpoint of the open
 * jobs in its category (the job itself included when it is open, so the
 * median is the category's published median, not a leave-one-out figure).
 * Pending/closed jobs never enter the median. With fewer than two open
 * jobs in the category there is nothing meaningful to compare against,
 * so the verdict is 'insufficient' instead of a misleading 0%.
 */
export function salaryBenchmark(jobs = [], job) {
  const midpoint = salaryMidpoint(job);
  const peers = (jobs || []).filter((j) => j && j.status === 'open' && j.category === job?.category);
  const categoryMedian = median(peers.map(salaryMidpoint).filter((v) => v !== null));
  const base = { category: job?.category ?? null, sampleSize: peers.length, midpoint, median: categoryMedian };
  if (midpoint === null || categoryMedian === null || categoryMedian <= 0 || peers.length < 2) {
    return { ...base, diffPercent: null, verdict: 'insufficient' };
  }
  const diffPercent = Math.round(((midpoint - categoryMedian) / categoryMedian) * 100);
  const verdict = Math.abs(diffPercent) <= SALARY_NEAR_MEDIAN_PCT ? 'near' : diffPercent > 0 ? 'above' : 'below';
  return { ...base, diffPercent, verdict };
}

const skillKey = (s) => String(s).trim().toLowerCase();

/**
 * Similarity between two jobs, 0–100: shared skills dominate (Jaccard
 * overlap, up to 60), then same category (25), same location or both
 * remote (10), and same job type (5). Returns the score plus the shared
 * skill names (in the first job's spelling) so the UI can explain itself.
 */
export function jobSimilarity(a, b) {
  const aSkills = new Map((a?.skills || []).map((s) => [skillKey(s), s]));
  const bKeys = new Set((b?.skills || []).map(skillKey));
  const sharedSkills = [...aSkills.entries()].filter(([k]) => bKeys.has(k)).map(([, s]) => s);
  const union = new Set([...aSkills.keys(), ...bKeys]).size;
  let score = union ? (sharedSkills.length / union) * 60 : 0;
  if (a?.category && a.category === b?.category) score += 25;
  if ((a?.location && a.location === b?.location) || (a?.remote && b?.remote)) score += 10;
  if (a?.type && a.type === b?.type) score += 5;
  return { score: Math.round(score), sharedSkills };
}

/**
 * "Similar jobs" for a job page: open jobs only, never the job itself,
 * ranked by jobSimilarity (ties: more shared skills, then newer, then
 * fewer applicants, then id for determinism). Jobs with no similarity
 * at all are dropped rather than padded in. Returns
 * [{ job, similarity, sharedSkills }], at most `limit` entries.
 */
export function similarJobs(jobs = [], job, limit = 3) {
  if (!job) return [];
  const cap = Math.max(0, Math.floor(Number(limit)) || 0);
  if (!cap) return [];
  return (jobs || [])
    .filter((j) => j && j.id !== job.id && j.status === 'open')
    .map((j) => {
      const { score, sharedSkills } = jobSimilarity(job, j);
      return { job: j, similarity: score, sharedSkills };
    })
    .filter((r) => r.similarity > 0)
    .sort((x, y) => y.similarity - x.similarity
      || y.sharedSkills.length - x.sharedSkills.length
      || (x.job.postedDaysAgo ?? Infinity) - (y.job.postedDaysAgo ?? Infinity)
      || (x.job.applicants ?? Infinity) - (y.job.applicants ?? Infinity)
      || String(x.job.id).localeCompare(String(y.job.id)))
    .slice(0, cap);
}

/** Side-by-side comparison holds at most this many jobs. */
export const COMPARE_MAX = 3;

/** Only open jobs can be compared — pending/closed listings never enter. */
export function isComparable(job) {
  return Boolean(job) && job.status === 'open';
}

/**
 * Toggle one job in the compare selection (array of job ids).
 * Returns { ids, action, message }: action is 'added', 'removed' or
 * 'rejected' (selection full, or job not open); a rejected toggle returns
 * the original array unchanged plus a user-facing message explaining why.
 * The input array is never mutated.
 */
export function toggleCompare(selectedIds = [], job) {
  const ids = Array.isArray(selectedIds) ? selectedIds : [];
  if (job && ids.includes(job.id)) {
    return { ids: ids.filter((id) => id !== job.id), action: 'removed', message: null };
  }
  if (!isComparable(job)) {
    return { ids, action: 'rejected', message: 'Only open jobs can be compared — this listing is not open.' };
  }
  if (ids.length >= COMPARE_MAX) {
    return { ids, action: 'rejected', message: `You can compare up to ${COMPARE_MAX} jobs at a time — remove one first.` };
  }
  return { ids: [...ids, job.id], action: 'added', message: null };
}

/**
 * Clean a persisted compare selection against the current job list:
 * drops ids that no longer exist or are no longer open, de-duplicates,
 * and caps at COMPARE_MAX, preserving selection order.
 */
export function pruneCompare(selectedIds = [], jobs = []) {
  const open = new Set((jobs || []).filter(isComparable).map((j) => j.id));
  const seen = new Set();
  const out = [];
  for (const id of Array.isArray(selectedIds) ? selectedIds : []) {
    if (!open.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= COMPARE_MAX) break;
  }
  return out;
}

/**
 * Comparison columns for the selected jobs (open only, de-duplicated,
 * capped at COMPARE_MAX, selection order kept). Each entry carries the
 * derived figures plus `best` flags: with two or more jobs, the highest
 * salary midpoint, highest skill match, fewest applicants and newest
 * posting are flagged (ties share the flag). Match is null when the
 * seeker has no skills on file, so the UI can say so instead of
 * showing a misleading 0%.
 */
export function compareJobs(jobs = [], skills = []) {
  const seen = new Set();
  const picked = [];
  for (const job of jobs || []) {
    if (!isComparable(job) || seen.has(job.id)) continue;
    seen.add(job.id);
    picked.push(job);
    if (picked.length >= COMPARE_MAX) break;
  }
  const hasSkills = Array.isArray(skills) && skills.length > 0;
  const entries = picked.map((job) => ({
    job,
    midpoint: salaryMidpoint(job),
    match: hasSkills ? matchScore(skills, job.skills || []) : null,
    missing: hasSkills ? missingSkills(skills, job.skills || []) : null,
    best: { salary: false, match: false, applicants: false, newest: false },
  }));
  if (entries.length < 2) return entries;
  const flagBest = (key, valueOf, better) => {
    const values = entries.map(valueOf).filter((v) => v !== null && Number.isFinite(v));
    if (!values.length) return;
    const best = values.reduce((a, b) => (better(b, a) ? b : a));
    for (const e of entries) if (valueOf(e) === best) e.best[key] = true;
  };
  flagBest('salary', (e) => e.midpoint, (a, b) => a > b);
  flagBest('match', (e) => e.match, (a, b) => a > b);
  flagBest('applicants', (e) => (Number.isFinite(Number(e.job.applicants)) ? Number(e.job.applicants) : null), (a, b) => a < b);
  flagBest('newest', (e) => (Number.isFinite(Number(e.job.postedDaysAgo)) ? Number(e.job.postedDaysAgo) : null), (a, b) => a < b);
  return entries;
}

/**
 * Table-ready comparison rows: [{ key, label, cells }], one cell per
 * compared job in the same order as compareJobs(). A cell is
 * { jobId, text, best, bestLabel } — bestLabel names why a cell won its
 * row ("Highest salary midpoint" etc.) so the highlight is never
 * conveyed by colour alone.
 */
export function compareRows(jobs = [], skills = []) {
  const entries = compareJobs(jobs, skills);
  const money = (v) => `$${Math.round(v).toLocaleString('en-US')}/mo`;
  const cell = (e, text, best = false, bestLabel = null) => ({ jobId: e.job.id, text, best, bestLabel: best ? bestLabel : null });
  return [
    { key: 'company', label: 'Company', cells: entries.map((e) => cell(e, e.job.company || '—')) },
    { key: 'salaryBand', label: 'Salary band', cells: entries.map((e) => cell(e, e.midpoint === null ? 'Not published' : salaryLabel(e.job))) },
    { key: 'salaryMidpoint', label: 'Salary midpoint', cells: entries.map((e) => cell(e, e.midpoint === null ? '—' : money(e.midpoint), e.best.salary, 'Highest salary midpoint')) },
    { key: 'match', label: 'Your skill match', cells: entries.map((e) => cell(e, e.match === null ? 'Add your skills to see your match' : `${e.match}%`, e.best.match, 'Highest skill match')) },
    { key: 'missing', label: 'Missing skills', cells: entries.map((e) => cell(e, e.missing === null ? '—' : e.missing.length ? e.missing.join(', ') : 'None — you cover every listed skill')) },
    { key: 'location', label: 'Location', cells: entries.map((e) => cell(e, `${e.job.location || '—'} · ${e.job.remote ? 'Remote' : 'On-site / hybrid'}`)) },
    { key: 'type', label: 'Job type', cells: entries.map((e) => cell(e, e.job.type || '—')) },
    { key: 'category', label: 'Category', cells: entries.map((e) => cell(e, e.job.category || '—')) },
    { key: 'applicants', label: 'Applicants', cells: entries.map((e) => cell(e, String(e.job.applicants ?? '—'), e.best.applicants, 'Fewest applicants')) },
    { key: 'posted', label: 'Posted', cells: entries.map((e) => cell(e, e.job.postedDaysAgo === 0 ? 'Today' : `${e.job.postedDaysAgo}d ago`, e.best.newest, 'Newest posting')) },
  ];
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

/**
 * Personalised recommendations ("مقترح لك"): score = skill match +
 * behaviour signals (saved/applied/viewed categories, skills, companies,
 * remote preference, salary band) + followed companies + location fit.
 * Dismissed and already-applied jobs are excluded. Every result carries
 * human-readable reasons (Arabic + English) shown on the card.
 */
export function recommendJobs(jobs = [], profile = {}, events = [], followedCompanyIds = [], limit = 6) {
  const skills = profile.skills || [];
  const appliedIds = new Set(profile.appliedJobIds || []);
  const dismissedIds = new Set(events.filter((e) => e.type === 'dismiss').map((e) => e.jobId));
  const followed = new Set(followedCompanyIds);
  const weights = { apply: 5, save: 4, source_click: 3, view: 1, follow: 4 };
  const categoryAffinity = new Map();
  const skillAffinity = new Map();
  const companyAffinity = new Map();
  let remoteSignals = 0;
  let totalSignals = 0;
  const salaryMids = [];
  for (const e of events) {
    const w = weights[e.type] || 0;
    if (!w) continue;
    totalSignals += w;
    if (e.jobCategory) categoryAffinity.set(e.jobCategory, (categoryAffinity.get(e.jobCategory) || 0) + w);
    for (const s of e.jobSkills || []) {
      const key = String(s).toLowerCase();
      skillAffinity.set(key, (skillAffinity.get(key) || 0) + w);
    }
    const cid = e.jobCompanyId || e.companyId;
    if (cid) companyAffinity.set(cid, (companyAffinity.get(cid) || 0) + w);
    if (e.jobRemote) remoteSignals += w;
    const mid = salaryMidpoint({ salaryMin: e.meta?.salaryMin, salaryMax: e.meta?.salaryMax });
    if (mid) salaryMids.push(mid);
  }
  const preferredSalary = salaryMids.length
    ? salaryMids.sort((a, b) => a - b)[Math.floor(salaryMids.length / 2)] : null;
  const userLocation = String(profile.location || '').toLowerCase();

  return jobs
    .filter((j) => j.status === 'open' && !appliedIds.has(j.id) && !dismissedIds.has(j.id))
    .map((job) => {
      const reasons = [];
      let score = 0;
      const match = skills.length ? matchScore(skills, job.skills || []) : 0;
      score += match * 0.45;
      const hitSkills = (job.skills || []).filter((s) =>
        skills.map((x) => x.toLowerCase()).includes(String(s).toLowerCase()));
      if (hitSkills.length) {
        reasons.push({ ar: `يناسب مهاراتك في ${hitSkills.slice(0, 3).join('، ')}`, en: `Matches your ${hitSkills.slice(0, 3).join(', ')} skills` });
      }
      const catW = categoryAffinity.get(job.category) || 0;
      if (catW) { score += Math.min(18, catW * 2); reasons.push({ ar: `مهتم بوظائف ${job.category}`, en: `You engage with ${job.category} roles` }); }
      const skillW = (job.skills || []).reduce((sum, s) => sum + (skillAffinity.get(String(s).toLowerCase()) || 0), 0);
      if (skillW) score += Math.min(15, skillW);
      if (followed.has(job.companyId)) {
        score += 16;
        reasons.push({ ar: 'شركة تتابعها', en: 'A company you follow' });
      } else if (companyAffinity.get(job.companyId)) {
        score += Math.min(10, companyAffinity.get(job.companyId));
        reasons.push({ ar: 'تفاعلت مع هذه الشركة من قبل', en: 'You engaged with this company before' });
      }
      if (job.remote && totalSignals && remoteSignals / totalSignals > 0.5) {
        score += 8;
        reasons.push({ ar: 'تفضّل العمل عن بُعد', en: 'You prefer remote work' });
      }
      if (userLocation && String(job.location || '').toLowerCase().includes(userLocation)) {
        score += 8;
        reasons.push({ ar: 'في موقعك المفضل', en: 'In your preferred location' });
      }
      const mid = salaryMidpoint(job);
      if (preferredSalary && mid && mid >= preferredSalary * 0.85) {
        score += 7;
        reasons.push({ ar: 'راتب ضمن نطاقك المعتاد', en: 'Salary in your usual range' });
      }
      if (job.featured) score += 3;
      score += Math.max(0, 5 - (job.postedDaysAgo || 0));
      if (!reasons.length) reasons.push({ ar: 'وظيفة جديدة قد تناسبك', en: 'A fresh role that may fit you' });
      return { job, score: Math.round(score), match, reasons: reasons.slice(0, 3) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
