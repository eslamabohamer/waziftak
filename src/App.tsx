import { useEffect, useMemo, useState } from 'react';
import { ALL_SKILLS, CATEGORIES, COMPANIES, DEMO_USERS, LOCATIONS, SEED_APPLICATIONS, SEED_JOBS, TYPES } from './data';
import type { Alert, Application, Job, Role, User } from './data';
import { STAGES, alertMatches, can, filterJobs, matchScore, missingSkills, nextStage, salaryLabel, sortJobs, validateApplication, validateAuth, validateJob } from './core.js';

type View = 'jobs' | 'companies' | 'company' | 'job' | 'dashboard' | 'auth' | 'docs';

interface Store {
  session: string | null;
  users: User[];
  saved: string[];
  applications: Application[];
  extraJobs: Job[];
  overrides: Record<string, Partial<Job> & { deleted?: boolean }>;
  alerts: Alert[];
  skills: string[];
}

const KEY = 'hireloom-v1';
const initial: Store = {
  session: null, users: [], saved: ['j2'], applications: SEED_APPLICATIONS,
  extraJobs: [], overrides: {}, alerts: [], skills: DEMO_USERS[2].skills || [],
};

function load(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...initial, ...JSON.parse(raw) };
  } catch { /* fresh start */ }
  return initial;
}

export default function App() {
  const [store, setStore] = useState<Store>(load);
  const [view, setView] = useState<View>('jobs');
  const [selectedJob, setSelectedJob] = useState<string | null>(null);
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [filters, setFilters] = useState({ query: '', category: 'All', location: 'All', type: 'All', remoteOnly: false, minSalary: 0, minMatch: 0, sort: 'newest' });

  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(store)); }, [store]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 3600); return () => clearTimeout(t); }, [toast]);

  const allUsers = [...DEMO_USERS, ...store.users];
  const user: User | null = allUsers.find((u) => u.email === store.session) || null;
  const role: Role | 'guest' = user?.role || 'guest';
  const skills = user?.role === 'seeker' ? store.skills : (user?.skills || store.skills);

  const jobs: Job[] = useMemo(() => [...store.extraJobs, ...SEED_JOBS]
    .map((j) => ({ ...j, ...(store.overrides[j.id] || {}) }))
    .filter((j) => !(store.overrides[j.id] as any)?.deleted), [store]);

  const visible = sortJobs(filterJobs(jobs, { ...filters, skills }), filters.sort, skills);
  const job = jobs.find((j) => j.id === selectedJob) || null;
  const company = COMPANIES.find((c) => c.id === selectedCompany) || null;
  const myApplications = store.applications.filter((a) => a.seekerEmail === user?.email);
  const appliedIds = new Set(myApplications.map((a) => a.jobId));

  const patch = (p: Partial<Store>) => setStore((s) => ({ ...s, ...p }));
  const go = (v: View) => { setView(v); window.scrollTo({ top: 0 }); };

  function toggleSave(id: string) {
    if (!can(role, 'save')) { setToast('Sign in as a job seeker to save jobs.'); go('auth'); return; }
    patch({ saved: store.saved.includes(id) ? store.saved.filter((x) => x !== id) : [...store.saved, id] });
    setToast(store.saved.includes(id) ? 'Removed from saved jobs.' : 'Saved. Find it in your dashboard.');
  }

  function apply(jobId: string, cover: string): string | null {
    if (!can(role, 'apply')) return 'Only job seekers can apply. Sign in with a seeker account.';
    const errs = validateApplication({ cover });
    if (errs.cover) return errs.cover;
    if (appliedIds.has(jobId)) return 'You already applied to this job.';
    const app: Application = { id: `a${Date.now()}`, jobId, seekerEmail: user!.email, seekerName: user!.name, cover, stage: 'Applied', appliedDaysAgo: 0 };
    patch({ applications: [app, ...store.applications] });
    setToast('Application sent. Track its stage in your dashboard.');
    return null;
  }

  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      <header className="topbar">
        <button className="brand" onClick={() => go('jobs')} aria-label="Hireloom home">
          <span className="brand-mark" aria-hidden="true">H</span>
          <span>Hireloom<em>job board</em></span>
        </button>
        <nav aria-label="Main navigation">
          <button className={view === 'jobs' || view === 'job' ? 'nav on' : 'nav'} onClick={() => go('jobs')}>Jobs</button>
          <button className={view === 'companies' || view === 'company' ? 'nav on' : 'nav'} onClick={() => go('companies')}>Companies</button>
          <button className={view === 'docs' ? 'nav on' : 'nav'} onClick={() => go('docs')}>API docs</button>
          {user && <button className={view === 'dashboard' ? 'nav on' : 'nav'} onClick={() => go('dashboard')}>Dashboard <span className="role-chip">{role}</span></button>}
        </nav>
        <div className="top-actions">
          {user ? (
            <>
              <span className="who">{user.name}</span>
              <button className="btn ghost" onClick={() => { patch({ session: null }); go('jobs'); setToast('Signed out.'); }}>Sign out</button>
            </>
          ) : (
            <button className="btn solid" onClick={() => go('auth')}>Sign in / Register</button>
          )}
        </div>
      </header>

      <div className="demo-strip" role="note">
        Demo environment — all companies, jobs and people are fictional sample data. Your actions are saved in this browser only.
      </div>

      <main id="main">
        {view === 'jobs' && (
          <>
            <section className="hero">
              <div className="hero-copy">
                <p className="kicker">✦ Salary-transparent · Skill-matched · No ghosting</p>
                <h1>Jobs, woven<br />to <span className="hl">fit you.</span></h1>
                <p className="lede">Every listing shows its salary band and your skill-match score before you apply — then tracks your application stage by stage, so silence is never the answer.</p>
                <div className="hero-stats" aria-label="Platform statistics">
                  <div><strong>{jobs.filter((j) => j.status === 'open').length}</strong><span>open roles</span></div>
                  <div><strong>{COMPANIES.length}</strong><span>companies</span></div>
                  <div><strong>100%</strong><span>salary shown</span></div>
                </div>
              </div>
              <div className="hero-card" aria-hidden="true">
                <div className="ticket">
                  <span className="ticket-tag">MATCH 92%</span>
                  <h3>Senior React Engineer</h3>
                  <p>Northwind Labs · Remote</p>
                  <p className="ticket-salary">$4,500–$6,500/mo</p>
                  <div className="stage-dots"><i className="done" /><i className="done" /><i className="done" /><i /><i /></div>
                  <p className="ticket-stage">Stage: Interview → Offer next</p>
                </div>
                <div className="sticker s1">no cover-letter void</div>
                <div className="sticker s2">alerts that match</div>
              </div>
            </section>

            <section className="board" aria-label="Job listings">
              <form className="filters" onSubmit={(e) => e.preventDefault()} aria-label="Search and filter jobs">
                <div className="f grow">
                  <label htmlFor="q">Search title, company or skill</label>
                  <input id="q" type="search" placeholder="e.g. React, designer, FinchPay…" value={filters.query} onChange={(e) => setFilters({ ...filters, query: e.target.value })} />
                </div>
                <div className="f">
                  <label htmlFor="cat">Category</label>
                  <select id="cat" value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
                    <option>All</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </div>
                <div className="f">
                  <label htmlFor="loc">Location</label>
                  <select id="loc" value={filters.location} onChange={(e) => setFilters({ ...filters, location: e.target.value })}>
                    <option>All</option>{LOCATIONS.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </div>
                <div className="f">
                  <label htmlFor="type">Job type</label>
                  <select id="type" value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}>
                    <option>All</option>{TYPES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </div>
                <div className="f">
                  <label htmlFor="sal">Min. salary (USD/mo)</label>
                  <select id="sal" value={filters.minSalary} onChange={(e) => setFilters({ ...filters, minSalary: Number(e.target.value) })}>
                    <option value={0}>Any</option><option value={2000}>$2,000+</option><option value={3500}>$3,500+</option><option value={5000}>$5,000+</option>
                  </select>
                </div>
                <div className="f">
                  <label htmlFor="match">Min. skill match</label>
                  <select id="match" value={filters.minMatch} onChange={(e) => setFilters({ ...filters, minMatch: Number(e.target.value) })}>
                    <option value={0}>Any</option><option value={50}>50%+</option><option value={75}>75%+</option><option value={100}>100%</option>
                  </select>
                </div>
                <div className="f">
                  <label htmlFor="sort">Sort by</label>
                  <select id="sort" value={filters.sort} onChange={(e) => setFilters({ ...filters, sort: e.target.value })}>
                    <option value="newest">Newest</option><option value="match">Best match</option>
                    <option value="salary">Highest salary</option><option value="applicants">Fewest applicants</option>
                  </select>
                </div>
                <label className="check">
                  <input type="checkbox" checked={filters.remoteOnly} onChange={(e) => setFilters({ ...filters, remoteOnly: e.target.checked })} /> Remote only
                </label>
                <button type="button" className="btn ghost" onClick={() => setFilters({ query: '', category: 'All', location: 'All', type: 'All', remoteOnly: false, minSalary: 0, minMatch: 0, sort: 'newest' })}>Reset</button>
              </form>

              <p className="count" role="status">{visible.length} job{visible.length === 1 ? '' : 's'} found{role === 'seeker' ? ' · match scores use your profile skills' : ''}</p>
              {visible.length === 0 && <div className="empty"><h2>No jobs match those filters</h2><p>Loosen the salary or match threshold — or set a job alert in your dashboard and we will watch for you.</p></div>}
              <div className="grid">
                {visible.map((j) => (
                  <JobCard key={j.id} job={j} skills={skills} saved={store.saved.includes(j.id)} applied={appliedIds.has(j.id)}
                    onOpen={() => { setSelectedJob(j.id); go('job'); }} onSave={() => toggleSave(j.id)} />
                ))}
              </div>
            </section>
          </>
        )}

        {view === 'job' && job && (
          <JobDetail job={job} skills={skills} role={role} saved={store.saved.includes(job.id)} applied={appliedIds.has(job.id)}
            onBack={() => go('jobs')} onSave={() => toggleSave(job.id)} onApply={(cover: string) => apply(job.id, cover)}
            onCompany={() => { const c = COMPANIES.find((x) => x.name === job.company); if (c) { setSelectedCompany(c.id); go('company'); } }} />
        )}

        {view === 'companies' && (
          <section className="page">
            <h1 className="page-title">Companies hiring now</h1>
            <p className="lede dark">Research before you apply — perks, size and every open role in one place.</p>
            <div className="grid">
              {COMPANIES.map((c) => (
                <article key={c.id} className="company-card">
                  <span className="avatar" style={{ background: c.hue }} aria-hidden="true">{c.name[0]}</span>
                  <h2>{c.name}</h2><p className="tag">{c.tagline}</p>
                  <p className="meta">{c.industry} · {c.size} people · {c.hq}</p>
                  <p className="meta"><strong>{jobs.filter((j) => j.company === c.name && j.status === 'open').length} open roles</strong></p>
                  <button className="btn solid" onClick={() => { setSelectedCompany(c.id); go('company'); }}>View company</button>
                </article>
              ))}
            </div>
          </section>
        )}

        {view === 'company' && company && (
          <section className="page">
            <button className="btn ghost" onClick={() => go('companies')}>← All companies</button>
            <div className="company-hero">
              <span className="avatar big" style={{ background: company.hue }} aria-hidden="true">{company.name[0]}</span>
              <div><h1 className="page-title">{company.name}</h1><p className="tag">{company.tagline}</p>
              <p className="meta">{company.industry} · {company.size} people · HQ {company.hq}</p></div>
            </div>
            <p className="about">{company.about}</p>
            <h2>Perks</h2>
            <ul className="chips">{company.perks.map((p) => <li key={p}>{p}</li>)}</ul>
            <h2>Open roles at {company.name}</h2>
            <div className="grid">
              {jobs.filter((j) => j.company === company.name && j.status === 'open').map((j) => (
                <JobCard key={j.id} job={j} skills={skills} saved={store.saved.includes(j.id)} applied={appliedIds.has(j.id)}
                  onOpen={() => { setSelectedJob(j.id); go('job'); }} onSave={() => toggleSave(j.id)} />
              ))}
            </div>
          </section>
        )}

        {view === 'auth' && (
          <Auth allUsers={allUsers} onDone={(email, newUser) => {
            if (newUser) patch({ users: [...store.users, newUser], session: email, skills: newUser.skills?.length ? newUser.skills : store.skills });
            else patch({ session: email });
            setToast(`Welcome! Signed in as ${email}.`); go('dashboard');
          }} />
        )}

        {view === 'dashboard' && user && (
          <Dashboard user={user} jobs={jobs} store={store} patch={patch} setToast={setToast}
            onOpenJob={(id: string) => { setSelectedJob(id); go('job'); }} toggleSave={toggleSave} allUsers={allUsers} />
        )}
        {view === 'dashboard' && !user && (
          <section className="page"><h1 className="page-title">Please sign in</h1><button className="btn solid" onClick={() => go('auth')}>Go to sign in</button></section>
        )}

        {view === 'docs' && <ApiDocs />}
      </main>

      <footer>
        <p><strong>Hireloom</strong> — full-stack job board demo by eslamabohamer. React + TypeScript + Node.js serverless API + PostgreSQL schema.</p>
        <p>All listings and people are fictional demo data. <button className="link" onClick={() => go('docs')}>API documentation</button></p>
      </footer>
      {toast && <div className="toast" role="status" aria-live="polite">{toast}</div>}
    </div>
  );
}

function MatchRing({ score }: { score: number }) {
  const r = 16; const c = 2 * Math.PI * r;
  return (
    <span className="ring" role="img" aria-label={`Skill match ${score} percent`}>
      <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
        <circle cx="22" cy="22" r={r} className="ring-bg" />
        <circle cx="22" cy="22" r={r} className="ring-fg" strokeDasharray={c} strokeDashoffset={c - (score / 100) * c} />
      </svg>
      <b>{score}%</b>
    </span>
  );
}

function JobCard({ job, skills, saved, applied, onOpen, onSave }: any) {
  const score = matchScore(skills, job.skills);
  return (
    <article className={`card${job.featured ? ' featured' : ''}`}>
      {job.featured && <span className="ribbon">Featured</span>}
      <div className="card-top">
        <span className="avatar" style={{ background: COMPANIES.find((c) => c.name === job.company)?.hue || '#0c2b2e' }} aria-hidden="true">{job.company[0]}</span>
        <div><h3>{job.title}</h3><p className="meta">{job.company} · {job.location}{job.remote ? ' · Remote' : ''}</p></div>
        <MatchRing score={score} />
      </div>
      <p className="salary">{salaryLabel(job)} <span>· {job.type}</span></p>
      <ul className="chips small">{job.skills.map((s: string) => <li key={s} className={skills.map((x: string) => x.toLowerCase()).includes(s.toLowerCase()) ? 'hit' : ''}>{s}</li>)}</ul>
      <p className="meta">{job.postedDaysAgo === 0 ? 'Posted today' : `Posted ${job.postedDaysAgo}d ago`} · {job.applicants} applicants · {job.category}</p>
      <div className="card-actions">
        <button className="btn solid" onClick={onOpen}>View & apply</button>
        <button className="btn ghost" onClick={onSave} aria-pressed={saved} aria-label={`${saved ? 'Unsave' : 'Save'} ${job.title}`}>{saved ? '★ Saved' : '☆ Save'}</button>
        {applied && <span className="applied-badge">Applied ✓</span>}
      </div>
    </article>
  );
}

function JobDetail({ job, skills, role, saved, applied, onBack, onSave, onApply, onCompany }: any) {
  const [cover, setCover] = useState('');
  const [error, setError] = useState('');
  const score = matchScore(skills, job.skills);
  const missing = missingSkills(skills, job.skills);
  return (
    <section className="page narrow">
      <button className="btn ghost" onClick={onBack}>← Back to jobs</button>
      <div className="detail-head">
        <div>
          <h1 className="page-title">{job.title}</h1>
          <p className="meta big"><button className="link" onClick={onCompany}>{job.company}</button> · {job.location}{job.remote ? ' · Remote' : ''} · {job.type} · {job.category}</p>
          <p className="salary big">{salaryLabel(job)} <span>salary band published upfront</span></p>
        </div>
        <MatchRing score={score} />
      </div>
      <h2>About the role</h2>
      <p className="about">{job.description}</p>
      <h2>Skills</h2>
      <ul className="chips">{job.skills.map((s: string) => <li key={s} className={missing.includes(s) ? '' : 'hit'}>{s}{missing.includes(s) ? '' : ' ✓'}</li>)}</ul>
      {missing.length > 0
        ? <p className="hint">Gap to close: <strong>{missing.join(', ')}</strong> — you still match {score}% of this role.</p>
        : <p className="hint">You match every listed skill for this role. 🎯</p>}
      <p className="meta">{job.applicants} applicants so far · {job.postedDaysAgo === 0 ? 'posted today' : `posted ${job.postedDaysAgo} days ago`}</p>

      <div className="apply-box">
        <h2>Apply</h2>
        {applied ? <p className="ok" role="status">✓ You already applied — track the stage from your dashboard.</p> : (
          <>
            <label htmlFor="cover">Why are you a fit? (min. 20 characters)</label>
            <textarea id="cover" rows={4} value={cover} onChange={(e) => setCover(e.target.value)} placeholder="Two or three sentences about relevant work…" aria-describedby={error ? 'cover-err' : undefined} />
            {error && <p className="err" id="cover-err" role="alert">{error}</p>}
            {!can(role, 'apply') && <p className="hint">Applying needs a job-seeker account (RBAC). Demo: seeker@demo.dev / seeker123.</p>}
            <div className="row">
              <button className="btn solid" onClick={() => setError(onApply(cover) || '')}>Send application</button>
              <button className="btn ghost" onClick={onSave} aria-pressed={saved}>{saved ? '★ Saved' : '☆ Save for later'}</button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function Auth({ allUsers, onDone }: { allUsers: User[]; onDone: (email: string, u?: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'seeker' as Role, company: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = validateAuth(form, mode) as unknown as Record<string, string>;
    setErrors(errs); setFormError('');
    if (Object.keys(errs).length) return;
    if (mode === 'login') {
      const u = allUsers.find((x) => x.email.toLowerCase() === form.email.trim().toLowerCase());
      if (!u || u.password !== form.password) { setFormError('No account matches that email + password. Try a demo account below.'); return; }
      onDone(u.email);
    } else {
      if (allUsers.some((x) => x.email.toLowerCase() === form.email.trim().toLowerCase())) { setFormError('That email is already registered — sign in instead.'); return; }
      const u: User = { name: form.name.trim(), email: form.email.trim().toLowerCase(), password: form.password, role: form.role, company: form.role === 'company' ? (form.company.trim() || form.name.trim()) : undefined, skills: form.role === 'seeker' ? ['React', 'JavaScript'] : [] };
      onDone(u.email, u);
    }
  }

  return (
    <section className="page narrow">
      <h1 className="page-title">{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
      <div className="tabs" role="tablist" aria-label="Authentication mode">
        <button role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'tab on' : 'tab'} onClick={() => setMode('login')}>Sign in</button>
        <button role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'tab on' : 'tab'} onClick={() => setMode('register')}>Register</button>
      </div>
      <form className="form" onSubmit={submit} noValidate>
        {mode === 'register' && (
          <>
            <label htmlFor="name">Full name</label>
            <input id="name" autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-describedby={errors.name ? 'e-name' : undefined} />
            {errors.name && <p className="err" id="e-name" role="alert">{errors.name}</p>}
            <label htmlFor="role">I am a…</label>
            <select id="role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              <option value="seeker">Job seeker</option>
              <option value="company">Company / recruiter</option>
            </select>
            {form.role === 'company' && (
              <>
                <label htmlFor="company">Company name</label>
                <input id="company" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} placeholder="e.g. Acme Studio" />
              </>
            )}
          </>
        )}
        <label htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} aria-describedby={errors.email ? 'e-email' : undefined} />
        {errors.email && <p className="err" id="e-email" role="alert">{errors.email}</p>}
        <label htmlFor="password">Password</label>
        <input id="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} aria-describedby={errors.password ? 'e-pass' : undefined} />
        {errors.password && <p className="err" id="e-pass" role="alert">{errors.password}</p>}
        {formError && <p className="err" role="alert">{formError}</p>}
        <button className="btn solid big" type="submit">{mode === 'login' ? 'Sign in' : 'Create account'}</button>
      </form>

      <div className="demo-box">
        <h2>One-click demo accounts</h2>
        <p>Demo data only — each role sees a different dashboard (RBAC).</p>
        <div className="row wrap">
          {DEMO_USERS.map((u) => (
            <button key={u.email} className="btn ghost" onClick={() => onDone(u.email)}>
              {u.role}: {u.email} / {u.password}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function StageTracker({ stage }: { stage: string }) {
  const idx = STAGES.indexOf(stage);
  return (
    <ol className="tracker" aria-label={`Application stage: ${stage}`}>
      {STAGES.map((s, i) => (
        <li key={s} className={i <= idx ? 'done' : ''} aria-current={i === idx ? 'step' : undefined}>
          <span className="dot" aria-hidden="true">{i < idx ? '✓' : i + 1}</span>{s}
        </li>
      ))}
    </ol>
  );
}

function Dashboard({ user, jobs, store, patch, setToast, onOpenJob, toggleSave, allUsers }: any) {
  const role: Role = user.role;
  const myApps = store.applications.filter((a: Application) => a.seekerEmail === user.email);
  const savedJobs = jobs.filter((j: Job) => store.saved.includes(j.id));
  const myJobs = jobs.filter((j: Job) => j.ownerEmail === user.email || (user.company && j.company === user.company));
  const applicants = store.applications.filter((a: Application) => myJobs.some((j: Job) => j.id === a.jobId));
  const [tab, setTab] = useState(role === 'admin' ? 'overview' : role === 'company' ? 'jobs' : 'applications');

  const tabs: [string, string][] = role === 'seeker'
    ? [['applications', `My applications (${myApps.length})`], ['saved', `Saved (${savedJobs.length})`], ['alerts', 'Job alerts'], ['skills', 'My skills']]
    : role === 'company'
      ? [['jobs', `My jobs (${myJobs.length})`], ['post', 'Post a job'], ['applicants', `Applicants (${applicants.length})`]]
      : [['overview', 'Overview'], ['moderate', 'Moderate jobs'], ['users', 'Users'], ['post', 'Post a job']];

  function setOverride(id: string, o: any, msg: string) {
    patch({ overrides: { ...store.overrides, [id]: { ...(store.overrides[id] || {}), ...o } } });
    setToast(msg);
  }
  function advance(app: Application) {
    patch({ applications: store.applications.map((a: Application) => a.id === app.id ? { ...a, stage: nextStage(a.stage) } : a) });
    setToast(`${app.seekerName} moved to ${nextStage(app.stage)}.`);
  }

  return (
    <section className="page">
      <h1 className="page-title">{role === 'admin' ? 'Admin console' : role === 'company' ? `${user.company || user.name} — hiring dashboard` : `Hi ${user.name.split(' ')[0]}, your job hunt`}</h1>
      <p className="meta big">Signed in as {user.email} · role <strong>{role}</strong> · permissions: {['save', 'apply', 'post', 'moderate', 'manageUsers'].filter((a) => can(role, a)).join(', ') || 'browse'}</p>
      <div className="tabs" role="tablist" aria-label="Dashboard sections">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'tab on' : 'tab'} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab === 'applications' && (
        <div className="stack">
          {myApps.length === 0 && <div className="empty"><h2>No applications yet</h2><p>Find a role with a high match score and apply — its stage will be tracked here.</p></div>}
          {myApps.map((a: Application) => {
            const j = jobs.find((x: Job) => x.id === a.jobId);
            if (!j) return null;
            return (
              <article key={a.id} className="panel">
                <div className="row between"><h3>{j.title} <span className="meta">· {j.company}</span></h3><span className="meta">applied {a.appliedDaysAgo === 0 ? 'today' : `${a.appliedDaysAgo}d ago`}</span></div>
                <StageTracker stage={a.stage} />
                <p className="hint">Current stage: <strong>{a.stage}</strong>{a.stage !== 'Hired' ? ` — next step is ${nextStage(a.stage)}.` : ' 🎉'}</p>
                <button className="btn ghost" onClick={() => onOpenJob(j.id)}>View job</button>
              </article>
            );
          })}
        </div>
      )}

      {tab === 'saved' && (
        <div className="grid">
          {savedJobs.length === 0 && <div className="empty"><h2>Nothing saved yet</h2><p>Tap ☆ Save on any job to keep it here.</p></div>}
          {savedJobs.map((j: Job) => (
            <JobCard key={j.id} job={j} skills={store.skills} saved applied={myApps.some((a: Application) => a.jobId === j.id)}
              onOpen={() => onOpenJob(j.id)} onSave={() => toggleSave(j.id)} />
          ))}
        </div>
      )}

      {tab === 'alerts' && <Alerts store={store} patch={patch} jobs={jobs} user={user} setToast={setToast} onOpenJob={onOpenJob} />}
      {tab === 'skills' && <SkillsEditor store={store} patch={patch} setToast={setToast} />}

      {tab === 'jobs' && (
        <div className="stack">
          {myJobs.length === 0 && <div className="empty"><h2>No jobs yet</h2><p>Post your first role from the “Post a job” tab.</p></div>}
          {myJobs.map((j: Job) => (
            <article key={j.id} className="panel row between wrap">
              <div><h3>{j.title}</h3><p className="meta">{j.company} · {salaryLabel(j)} · {j.applicants} applicants · status <strong>{j.status}</strong></p></div>
              <div className="row">
                <button className="btn ghost" onClick={() => onOpenJob(j.id)}>View</button>
                {j.status === 'open'
                  ? <button className="btn ghost" onClick={() => setOverride(j.id, { status: 'closed' }, 'Job closed — hidden from seekers.')}>Close</button>
                  : <button className="btn ghost" onClick={() => setOverride(j.id, { status: 'open' }, 'Job reopened.')}>Reopen</button>}
                <button className="btn danger" onClick={() => setOverride(j.id, { deleted: true }, 'Job deleted.')}>Delete</button>
              </div>
            </article>
          ))}
        </div>
      )}

      {tab === 'post' && <PostJob user={user} store={store} patch={patch} setToast={setToast} done={() => setTab(role === 'admin' ? 'moderate' : 'jobs')} />}

      {tab === 'applicants' && (
        <div className="stack">
          {applicants.length === 0 && <div className="empty"><h2>No applicants yet</h2><p>Applications to your jobs will appear here with stage controls.</p></div>}
          {applicants.map((a: Application) => {
            const j = jobs.find((x: Job) => x.id === a.jobId);
            return (
              <article key={a.id} className="panel">
                <div className="row between wrap"><h3>{a.seekerName}</h3><span className="meta">{j?.title} · applied {a.appliedDaysAgo === 0 ? 'today' : `${a.appliedDaysAgo}d ago`}</span></div>
                <p className="about">“{a.cover}”</p>
                <StageTracker stage={a.stage} />
                {a.stage !== 'Hired'
                  ? <button className="btn solid" onClick={() => advance(a)}>Move to {nextStage(a.stage)}</button>
                  : <p className="ok">Hired 🎉</p>}
              </article>
            );
          })}
        </div>
      )}

      {tab === 'overview' && role === 'admin' && (
        <>
          <div className="stat-grid">
            <div className="stat"><strong>{jobs.length}</strong><span>total jobs</span></div>
            <div className="stat"><strong>{jobs.filter((j: Job) => j.status === 'open').length}</strong><span>open</span></div>
            <div className="stat"><strong>{jobs.filter((j: Job) => j.status === 'pending').length}</strong><span>pending review</span></div>
            <div className="stat"><strong>{store.applications.length}</strong><span>applications</span></div>
            <div className="stat"><strong>{allUsers.length}</strong><span>users</span></div>
            <div className="stat"><strong>{COMPANIES.length}</strong><span>companies</span></div>
          </div>
          <h2>Latest applications</h2>
          <div className="stack">
            {store.applications.slice(0, 6).map((a: Application) => (
              <article key={a.id} className="panel row between wrap">
                <span><strong>{a.seekerName}</strong> → {jobs.find((j: Job) => j.id === a.jobId)?.title || a.jobId}</span>
                <span className="role-chip">{a.stage}</span>
              </article>
            ))}
          </div>
        </>
      )}

      {tab === 'moderate' && role === 'admin' && (
        <div className="stack">
          {jobs.map((j: Job) => (
            <article key={j.id} className="panel row between wrap">
              <div><h3>{j.title} {j.featured && <span className="role-chip">featured</span>}</h3>
                <p className="meta">{j.company} · {salaryLabel(j)} · status <strong>{j.status}</strong></p></div>
              <div className="row wrap">
                {j.status === 'pending' && <button className="btn solid" onClick={() => setOverride(j.id, { status: 'open' }, 'Approved — now live for seekers.')}>Approve</button>}
                <button className="btn ghost" onClick={() => setOverride(j.id, { featured: !j.featured }, j.featured ? 'Unfeatured.' : 'Featured on the board.')}>{j.featured ? 'Unfeature' : 'Feature'}</button>
                {j.status !== 'closed' && <button className="btn ghost" onClick={() => setOverride(j.id, { status: 'closed' }, 'Job closed by admin.')}>Close</button>}
                <button className="btn danger" onClick={() => setOverride(j.id, { deleted: true }, 'Job removed by admin.')}>Remove</button>
              </div>
            </article>
          ))}
        </div>
      )}

      {tab === 'users' && role === 'admin' && (
        <div className="stack">
          {allUsers.map((u: User) => (
            <article key={u.email} className="panel row between wrap">
              <span><strong>{u.name}</strong> <span className="meta">{u.email}{u.company ? ` · ${u.company}` : ''}</span></span>
              <span className="role-chip">{u.role}</span>
            </article>
          ))}
          <p className="hint">Demo users are seeded; accounts you register in this browser appear here too.</p>
        </div>
      )}
    </section>
  );
}

function Alerts({ store, patch, jobs, user, setToast, onOpenJob }: any) {
  const [form, setForm] = useState({ keyword: '', category: 'All', location: 'All', remoteOnly: false });
  const mine = store.alerts.filter((a: Alert) => a.email === user.email);
  return (
    <div className="stack">
      <form className="panel form inline" onSubmit={(e) => {
        e.preventDefault();
        if (!form.keyword.trim()) { setToast('Give the alert a keyword, e.g. React.'); return; }
        patch({ alerts: [{ id: `al${Date.now()}`, ...form, keyword: form.keyword.trim(), email: user.email }, ...store.alerts] });
        setForm({ keyword: '', category: 'All', location: 'All', remoteOnly: false });
        setToast('Alert created — matching jobs are listed under it instantly.');
      }}>
        <h3>New job alert</h3>
        <label htmlFor="al-kw">Keyword</label>
        <input id="al-kw" value={form.keyword} onChange={(e) => setForm({ ...form, keyword: e.target.value })} placeholder="e.g. React" />
        <label htmlFor="al-cat">Category</label>
        <select id="al-cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}><option>All</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
        <label htmlFor="al-loc">Location</label>
        <select id="al-loc" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })}><option>All</option>{LOCATIONS.map((c) => <option key={c}>{c}</option>)}</select>
        <label className="check"><input type="checkbox" checked={form.remoteOnly} onChange={(e) => setForm({ ...form, remoteOnly: e.target.checked })} /> Remote only</label>
        <button className="btn solid" type="submit">Create alert</button>
      </form>
      {mine.length === 0 && <div className="empty"><h2>No alerts yet</h2><p>Save a search once — matching roles surface here instead of you re-checking daily.</p></div>}
      {mine.map((a: Alert) => {
        const hits = alertMatches(jobs, a);
        return (
          <article key={a.id} className="panel">
            <div className="row between wrap">
              <h3>🔔 “{a.keyword}” <span className="meta">{a.category} · {a.location}{a.remoteOnly ? ' · remote' : ''} · {hits.length} match{hits.length === 1 ? '' : 'es'}</span></h3>
              <button className="btn danger" onClick={() => patch({ alerts: store.alerts.filter((x: Alert) => x.id !== a.id) })}>Delete alert</button>
            </div>
            <ul className="alert-hits">
              {hits.map((j: Job) => <li key={j.id}><button className="link" onClick={() => onOpenJob(j.id)}>{j.title}</button> <span className="meta">· {j.company} · {salaryLabel(j)}</span></li>)}
              {hits.length === 0 && <li className="meta">No matches yet — new postings will appear here.</li>}
            </ul>
          </article>
        );
      })}
    </div>
  );
}

function SkillsEditor({ store, patch, setToast }: any) {
  const toggle = (s: string) => {
    const next = store.skills.includes(s) ? store.skills.filter((x: string) => x !== s) : [...store.skills, s];
    patch({ skills: next });
  };
  return (
    <div className="panel">
      <h3>Your skills power the match score</h3>
      <p className="hint">Toggle skills and watch every job's match ring update. Currently: <strong>{store.skills.join(', ') || 'none'}</strong></p>
      <div className="row wrap" role="group" aria-label="Skill picker">
        {ALL_SKILLS.map((s) => (
          <button key={s} className={store.skills.includes(s) ? 'chip-btn on' : 'chip-btn'} aria-pressed={store.skills.includes(s)} onClick={() => toggle(s)}>{s}</button>
        ))}
      </div>
      <button className="btn solid" onClick={() => setToast('Skills saved — match scores updated across the board.')}>Save skills</button>
    </div>
  );
}

function PostJob({ user, store, patch, setToast, done }: any) {
  const [form, setForm] = useState({ title: '', category: 'Engineering', location: 'Remote', type: 'Full-time', remote: true, salaryMin: 2000, salaryMax: 3500, skills: 'React, TypeScript', description: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const skills = form.skills.split(',').map((s) => s.trim()).filter(Boolean);
    const errs: Record<string, string> = validateJob({ ...form, skills }) as unknown as Record<string, string>;
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const job: Job = {
      id: `j${Date.now()}`, title: form.title.trim(), company: user.company || user.name, category: form.category,
      location: form.location, type: form.type, remote: form.remote, salaryMin: Number(form.salaryMin), salaryMax: Number(form.salaryMax),
      skills, description: form.description.trim(), postedDaysAgo: 0, applicants: 0, status: 'open', ownerEmail: user.email,
    };
    patch({ extraJobs: [job, ...store.extraJobs] });
    setToast(`“${job.title}” is live on the board.`);
    done();
  }
  const F = ({ id, label, children }: any) => (
    <><label htmlFor={id}>{label}</label>{children}{errors[id] && <p className="err" role="alert">{errors[id]}</p>}</>
  );
  return (
    <form className="panel form" onSubmit={submit} noValidate>
      <h3>Post a job as {user.company || user.name}</h3>
      <F id="title" label="Job title"><input id="title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Senior Backend Engineer" /></F>
      <div className="form-grid">
        <div><F id="category" label="Category"><select id="category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></F></div>
        <div><F id="location" label="Location"><select id="location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })}>{LOCATIONS.map((c) => <option key={c}>{c}</option>)}</select></F></div>
        <div><F id="type" label="Job type"><select id="type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{TYPES.map((c) => <option key={c}>{c}</option>)}</select></F></div>
        <div><label htmlFor="remote">Remote?</label><select id="remote" value={form.remote ? 'yes' : 'no'} onChange={(e) => setForm({ ...form, remote: e.target.value === 'yes' })}><option value="yes">Remote</option><option value="no">On-site / hybrid</option></select></div>
        <div><F id="salaryMin" label="Salary min (USD/mo)"><input id="salaryMin" type="number" min={0} value={form.salaryMin} onChange={(e) => setForm({ ...form, salaryMin: Number(e.target.value) })} /></F></div>
        <div><F id="salaryMax" label="Salary max (USD/mo)"><input id="salaryMax" type="number" min={0} value={form.salaryMax} onChange={(e) => setForm({ ...form, salaryMax: Number(e.target.value) })} /></F></div>
      </div>
      <F id="skills" label="Skills (comma-separated)"><input id="skills" value={form.skills} onChange={(e) => setForm({ ...form, skills: e.target.value })} /></F>
      <F id="description" label="Description (min. 30 characters)"><textarea id="description" rows={5} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What will they build, with whom, and what does success look like?" /></F>
      <button className="btn solid big" type="submit">Publish job</button>
    </form>
  );
}

function ApiDocs() {
  const [spec, setSpec] = useState<any>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    fetch('/openapi.json').then((r) => r.json()).then(setSpec).catch(() => setErr('Could not load /openapi.json in this environment — the file ships in the repo root as openapi.yaml.'));
  }, []);
  const paths = spec ? Object.entries<any>(spec.paths) : [];
  return (
    <section className="page">
      <h1 className="page-title">API documentation</h1>
      <p className="lede dark">Node.js serverless functions under <code>/api</code>, documented with OpenAPI 3.0. Raw spec: <a href="/openapi.json" target="_blank" rel="noreferrer">/openapi.json</a> (also <code>openapi.yaml</code> in the repo). Demo auth: <code>POST /api/auth/login</code> returns a bearer token carrying the role; RBAC is enforced server-side too.</p>
      {err && <p className="err" role="alert">{err}</p>}
      {!spec && !err && <p role="status">Loading spec…</p>}
      <div className="stack">
        {paths.flatMap(([path, ops]) => Object.entries<any>(ops).map(([method, op]) => (
          <article key={`${method}-${path}`} className="panel endpoint">
            <span className={`method m-${method}`}>{method.toUpperCase()}</span>
            <code>{path}</code>
            <span>{op.summary}</span>
            {op['x-roles'] && <span className="role-chip">{op['x-roles'].join(' · ')}</span>}
          </article>
        )))}
      </div>
      <div className="panel">
        <h2>Try it</h2>
        <pre>{`curl /api/jobs?category=Engineering&remote=true
curl -X POST /api/auth/login -H 'content-type: application/json' \\
  -d '{"email":"company@demo.dev","password":"company123"}'
curl -X POST /api/jobs -H 'authorization: Bearer <token>' \\
  -H 'content-type: application/json' -d '{...}'   # seeker token → 403`}</pre>
      </div>
    </section>
  );
}
