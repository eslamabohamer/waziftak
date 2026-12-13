import { useEffect, useRef, useState } from 'react';
import { ALL_SKILLS, CATEGORIES, LOCATIONS, STARTER_ACCOUNTS, TYPES } from './data';
import type { Alert, AppNotification, Application, Company, Job, Role, User } from './data';
import { COMPARE_MAX, STAGES, activeApplicationFor, alertMatches, can, compareJobs, compareRows, filterJobs, hasWithdrawnFrom, isWithdrawn, matchScore, missingSkills, nextStage, pruneCompare, salaryBenchmark, salaryLabel, similarJobs, sortJobs, toggleCompare, validateApplication, validateAuth, validateJob } from './core.js';

type View = 'jobs' | 'companies' | 'company' | 'job' | 'dashboard' | 'auth' | 'docs';
interface Session { token: string; user: User }

// localStorage holds only the session token and UI preferences (compare
// selection). Every product record lives in PostgreSQL behind /api/*.
const SESSION_KEY = 'hireloom-session-v1';
const COMPARE_KEY = 'hireloom-compare-v1';

function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw) { const s = JSON.parse(raw); if (s?.token && s?.user) return s; }
  } catch { /* fresh start */ }
  return null;
}
function loadCompare(): string[] {
  try { return JSON.parse(localStorage.getItem(COMPARE_KEY) || '[]'); } catch { return []; }
}

async function apiFetch(path: string, token: string | null, opts: { method?: string; body?: unknown } = {}): Promise<any> {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & { status?: number; code?: string };
    err.status = res.status; err.code = data.code;
    throw err;
  }
  return data;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(loadSession);
  const [compare, setCompare] = useState<string[]>(loadCompare);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [savedJobs, setSavedJobs] = useState<Job[]>([]);
  const [applications, setApplications] = useState<Application[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [followedCompanies, setFollowedCompanies] = useState<Company[]>([]);
  const [adminData, setAdminData] = useState<any>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [boardJobs, setBoardJobs] = useState<Job[] | null>(null);
  const [boardTotal, setBoardTotal] = useState(0);
  const [boardLoading, setBoardLoading] = useState(false);
  const [pageLimit, setPageLimit] = useState(12);
  const boardSeq = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  // Email deep links: /?verify_token=… confirms the address on load,
  // /?reset_token=… opens the reset form. Tokens are stripped from the URL
  // immediately so they do not linger in history or get shared by accident.
  const [deepLink, setDeepLink] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return { verify: params.get('verify_token') || '', reset: params.get('reset_token') || '' };
    } catch { return { verify: '', reset: '' }; }
  });
  const [view, setView] = useState<View>(deepLink.reset ? 'auth' : 'jobs');
  const [authNotice, setAuthNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [resendMsg, setResendMsg] = useState('');
  const [resendBusy, setResendBusy] = useState(false);
  const deepLinkHandled = useRef(false);
  const [selectedJob, setSelectedJob] = useState<string | null>(null);
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [filters, setFilters] = useState({ query: '', category: 'All', location: 'All', type: 'All', remoteOnly: false, minSalary: 0, minMatch: 0, sort: 'newest' });
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const user = session?.user || null;
  const role: Role | 'guest' = user?.role || 'guest';
  const skills = user?.skills || [];

  useEffect(() => {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  }, [session]);
  useEffect(() => { localStorage.setItem(COMPARE_KEY, JSON.stringify(compare)); }, [compare]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 3600); return () => clearTimeout(t); }, [toast]);

  async function loadAll(token: string | null) {
    setLoading(true);
    try {
      let me: User | null = null;
      if (token) {
        try {
          me = (await apiFetch('/api/auth/me', token)).user;
          setSession((s) => (s && s.token === token ? { token, user: me! } : s));
        } catch (e: any) {
          if (e.status === 401) { setSession(null); token = null; }
          else throw e;
        }
      }
      const [jobsData, companiesData] = await Promise.all([
        apiFetch('/api/jobs', token), apiFetch('/api/companies', token),
      ]);
      setJobs(jobsData.jobs); setCompanies(companiesData.companies);
      if (token && me) {
        const apps = await apiFetch('/api/applications', token);
        setApplications(apps.applications);
        if (me.role === 'seeker') {
          const [saved, alertData] = await Promise.all([
            apiFetch('/api/saved', token), apiFetch('/api/alerts', token),
          ]);
          setSavedIds(saved.saved); setSavedJobs(saved.jobs); setAlerts(alertData.alerts);
        } else { setSavedIds([]); setSavedJobs([]); setAlerts([]); }
        setAdminData(me.role === 'admin' ? await apiFetch('/api/admin', token) : null);
        const notes = await apiFetch('/api/notifications', token);
        setNotifications(notes.notifications);
        const follows = await apiFetch('/api/companies?following=me', token);
        setFollowedCompanies(follows.companies);
      } else {
        setApplications([]); setSavedIds([]); setSavedJobs([]); setAlerts([]); setAdminData(null); setNotifications([]); setFollowedCompanies([]);
      }
      setLoadError('');
    } catch (e: any) {
      setLoadError(e.code === 'DB_NOT_CONFIGURED'
        ? 'The database connection is still being set up, so live jobs cannot load yet. Please try again shortly.'
        : `Could not load live data: ${e.message}`);
    } finally {
      setLoading(false);
    }
  }
  const refresh = () => loadAll(sessionRef.current?.token || null);

  useEffect(() => { loadAll(loadSession()?.token || null); /* first load */ }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (deepLinkHandled.current || (!deepLink.verify && !deepLink.reset)) return;
    deepLinkHandled.current = true;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('verify_token');
      url.searchParams.delete('reset_token');
      window.history.replaceState(null, '', url.toString());
    } catch { /* URL cleanup is best-effort */ }
    if (deepLink.verify) {
      apiFetch('/api/auth/verify-email', null, { method: 'POST', body: { token: deepLink.verify } })
        .then((data) => {
          setAuthNotice({ kind: 'success', text: data.message || 'Email address verified. Thanks!' });
          refresh();
        })
        .catch((e: any) => setAuthNotice({ kind: 'error', text: e.message }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const seq = ++boardSeq.current;
    setBoardLoading(true);
    const t = setTimeout(async () => {
      const params = new URLSearchParams({ status: 'open', limit: String(pageLimit), offset: '0' });
      if (filters.query.trim()) params.set('q', filters.query.trim());
      if (filters.category !== 'All') params.set('category', filters.category);
      if (filters.location !== 'All') params.set('location', filters.location);
      if (filters.type !== 'All') params.set('type', filters.type);
      if (filters.remoteOnly) params.set('remote', 'true');
      if (filters.minSalary) params.set('minSalary', String(filters.minSalary));
      params.set('sort', filters.sort === 'match' ? 'newest' : filters.sort);
      try {
        const data = await apiFetch(`/api/jobs?${params}`, sessionRef.current?.token || null);
        if (boardSeq.current !== seq) return;
        setBoardJobs(data.jobs); setBoardTotal(data.total);
      } catch { if (boardSeq.current === seq) { setBoardJobs(null); } }
      finally { if (boardSeq.current === seq) setBoardLoading(false); }
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.query, filters.category, filters.location, filters.type, filters.remoteOnly, filters.minSalary, filters.sort, pageLimit, session?.token]);

  const boardSource = boardJobs ?? jobs.filter((j) => j.status === 'open');
  const visible = sortJobs(filterJobs(boardSource, { minMatch: filters.minMatch, skills }), filters.sort, skills);
  const job = jobs.find((j) => j.id === selectedJob) || savedJobs.find((j) => j.id === selectedJob) || null;
  const company = companies.find((c) => c.id === selectedCompany) || null;
  const myApplications = role === 'seeker' ? applications : [];
  const appliedIds = new Set(myApplications.filter((a) => !isWithdrawn(a)).map((a) => a.jobId));
  const withdrawnIds = new Set(myApplications.filter((a) => isWithdrawn(a) && !appliedIds.has(a.jobId)).map((a) => a.jobId));

  const compareIds = pruneCompare(compare, jobs);
  const compareSelected = compareIds.map((id) => jobs.find((j) => j.id === id)!).filter(Boolean);
  useEffect(() => {
    if (jobs.length && JSON.stringify(compareIds) !== JSON.stringify(compare)) setCompare(compareIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs]);

  const go = (v: View) => { setView(v); window.scrollTo({ top: 0 }); };

  function toggleCompareJob(j: Job) {
    const result = toggleCompare(compareIds, j);
    if (result.action === 'rejected') { setToast(result.message || 'That job cannot be compared.'); return; }
    setCompare(result.ids);
    setToast(result.action === 'added'
      ? `Added “${j.title}” to comparison (${result.ids.length} of ${COMPARE_MAX}).${result.ids.length >= 2 ? ' Open “Compare” to see them side by side.' : ' Pick at least one more job to compare.'}`
      : `Removed “${j.title}” from comparison.`);
  }
  function goCompare() {
    go('jobs');
    setTimeout(() => document.getElementById('compare-heading')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  }

  async function toggleSave(id: string) {
    if (!can(role, 'save') || !session) { setToast('Sign in as a job seeker to save jobs.'); go('auth'); return; }
    try {
      const data = await apiFetch('/api/saved', session.token, { method: 'POST', body: { jobId: id } });
      setSavedIds(data.saved); setSavedJobs(data.jobs);
      setToast(data.saved.includes(id) ? 'Saved. Find it in your dashboard.' : 'Removed from saved jobs.');
    } catch (e: any) { setToast(e.message); }
  }

  async function toggleFollow(c: Company) {
    if (!session || !can(role, 'followCompany')) {
      setToast(`Sign in to follow ${c.name} and get new-job alerts.`); go('auth'); return;
    }
    if (user?.companyId === c.id) {
      setToast('This is your own company — your followers get an alert when you post a job.'); return;
    }
    try {
      const data = c.following
        ? await apiFetch(`/api/companies?companyId=${encodeURIComponent(c.id)}`, session.token, { method: 'DELETE' })
        : await apiFetch('/api/companies', session.token, { method: 'POST', body: { companyId: c.id } });
      setFollowedCompanies(data.companies);
      setCompanies((prev) => prev.map((x) => (x.id === c.id
        ? { ...x, followers: data.company.followers, following: data.company.following } : x)));
      setToast(data.company.following
        ? `Following ${c.name} — we will notify you here when they post a new job.`
        : `Unfollowed ${c.name}. You will no longer get their new-job alerts.`);
    } catch (e: any) { setToast(e.message); }
  }

  async function apply(jobId: string, cover: string): Promise<string | null> {
    if (!can(role, 'apply') || !session) return 'Only job seekers can apply. Sign in with a seeker account.';
    const errs = validateApplication({ cover });
    if (errs.cover) return errs.cover;
    if (activeApplicationFor(applications, user!.email, jobId)) return 'You already applied to this job.';
    const reapplying = hasWithdrawnFrom(applications, user!.email, jobId);
    try {
      await apiFetch('/api/applications', session.token, { method: 'POST', body: { jobId, cover } });
      await refresh();
      setToast(reapplying ? 'Application re-sent after your earlier withdrawal. Track its stage in your dashboard.' : 'Application sent. Track its stage in your dashboard.');
      return null;
    } catch (e: any) { return e.message; }
  }

  async function authRequest(path: string, payload: unknown): Promise<string | null> {
    try {
      const data = await apiFetch(path, null, { method: 'POST', body: payload });
      setSession({ token: data.token, user: data.user });
      sessionRef.current = { token: data.token, user: data.user };
      await loadAll(data.token);
      setToast(`Welcome! Signed in as ${data.user.email}.`);
      go('dashboard');
      return null;
    } catch (e: any) { return e.message; }
  }

  async function resendVerification() {
    if (!session) return;
    setResendBusy(true); setResendMsg('');
    try {
      const data = await apiFetch('/api/auth/resend-verification', session.token, { method: 'POST' });
      setResendMsg(data.message || 'Verification request recorded.');
      if (data.alreadyVerified) refresh();
    } catch (e: any) { setResendMsg(e.message); }
    setResendBusy(false);
  }

  async function signOut() {
    const token = session?.token;
    setSession(null); sessionRef.current = null;
    if (token) { try { await apiFetch('/api/auth/logout', token, { method: 'POST' }); } catch { /* token discarded anyway */ } }
    go('jobs'); setToast('Signed out.');
    loadAll(null);
  }

  // Mutations used by the dashboard; each persists via the API then reloads.
  const mutate = async (fn: () => Promise<unknown>, msg: string): Promise<string | null> => {
    try { await fn(); await refresh(); setToast(msg); return null; }
    catch (e: any) { setToast(e.message); return e.message; }
  };
  const token = () => sessionRef.current?.token || null;
  const dashboardActions = {
    updateJob: (id: string, patch: any, msg: string) =>
      mutate(() => apiFetch('/api/jobs', token(), { method: 'PATCH', body: { id, ...patch } }), msg),
    deleteJob: (id: string, msg: string) =>
      mutate(() => apiFetch(`/api/jobs?id=${encodeURIComponent(id)}`, token(), { method: 'DELETE' }), msg),
    createJob: (payload: any) =>
      mutate(() => apiFetch('/api/jobs', token(), { method: 'POST', body: payload }), `“${payload.title}” is live on the board.`),
    advance: (app: Application) =>
      mutate(() => apiFetch('/api/applications', token(), { method: 'PATCH', body: { id: app.id, stage: nextStage(app.stage) } }),
        `${app.seekerName} moved to ${nextStage(app.stage)}.`),
    withdraw: (app: Application, jobTitle: string) =>
      mutate(() => apiFetch('/api/applications', token(), { method: 'PATCH', body: { id: app.id, action: 'withdraw' } }),
        `Application for “${jobTitle}” withdrawn. The company will see it as withdrawn — you can re-apply later.`),
    createAlert: async (payload: any) => {
      try {
        const data = await apiFetch('/api/alerts', token(), { method: 'POST', body: payload });
        setAlerts(data.alerts); setToast('Alert created — matching jobs are listed under it instantly.');
      } catch (e: any) { setToast(e.message); }
    },
    deleteAlert: async (id: string) => {
      try {
        const data = await apiFetch(`/api/alerts?id=${encodeURIComponent(id)}`, token(), { method: 'DELETE' });
        setAlerts(data.alerts); setToast('Alert deleted.');
      } catch (e: any) { setToast(e.message); }
    },
    saveProfile: async (payload: any) => {
      try {
        const data = await apiFetch('/api/auth/me', token(), { method: 'PATCH', body: payload });
        setSession((s) => (s ? { ...s, user: data.user } : s));
        setToast('Profile saved.');
        return null;
      } catch (e: any) { setToast(e.message); return e.message; }
    },
    saveSkills: async (next: string[]) => {
      try {
        const data = await apiFetch('/api/auth/me', token(), { method: 'PATCH', body: { skills: next } });
        setSession((s) => (s ? { ...s, user: data.user } : s));
        setToast('Skills saved — match scores updated across the board.');
      } catch (e: any) { setToast(e.message); }
    },
  };

  const unread = notifications.filter((n) => !n.read).length;
  async function markNotifications(payload: any) {
    try {
      const data = await apiFetch('/api/notifications', token(), { method: 'PATCH', body: payload });
      setNotifications(data.notifications);
    } catch (e: any) { setToast(e.message); }
  }
  function openNotification(n: AppNotification) {
    if (!n.read) markNotifications({ id: n.id });
    setShowNotifications(false);
    if (n.jobId) { setSelectedJob(n.jobId); go('job'); }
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
          {compareIds.length > 0 && <button className="nav" onClick={goCompare} aria-label={`Compare ${compareIds.length} selected jobs side by side`}>Compare ({compareIds.length}/{COMPARE_MAX})</button>}
          <button className={view === 'docs' ? 'nav on' : 'nav'} onClick={() => go('docs')}>API docs</button>
          {user && <button className={view === 'dashboard' ? 'nav on' : 'nav'} onClick={() => go('dashboard')}>Dashboard <span className="role-chip">{role}</span></button>}
        </nav>
        <div className="top-actions">
          {user ? (
            <>
              <span className="bell-wrap">
                <button className="btn ghost bell" onClick={() => setShowNotifications((v) => !v)}
                  aria-expanded={showNotifications} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
                  🔔{unread > 0 && <span className="bell-badge">{unread}</span>}
                </button>
                {showNotifications && (
                  <div className="notifications" role="region" aria-label="Notifications">
                    <div className="row between">
                      <strong>Notifications</strong>
                      {unread > 0 && <button className="link" onClick={() => markNotifications({ all: true })}>Mark all read</button>}
                    </div>
                    {notifications.length === 0 && <p className="hint">Nothing yet — application updates, moderation decisions and new jobs from companies you follow will appear here.</p>}
                    {notifications.map((n) => (
                      <button key={n.id} className={n.read ? 'notification' : 'notification unread'} onClick={() => openNotification(n)}>
                        <strong>{n.title}</strong>
                        <span>{n.body}</span>
                        <span className="meta">{new Date(n.createdAt).toLocaleDateString()}</span>
                      </button>
                    ))}
                  </div>
                )}
              </span>
              <span className="who">{user.name}</span>
              <button className="btn ghost" onClick={signOut}>Sign out</button>
            </>
          ) : (
            <button className="btn solid" onClick={() => go('auth')}>Sign in / Register</button>
          )}
        </div>
      </header>

      {loadError ? (
        <div className="live-strip error" role="alert">
          {loadError} <button className="link" onClick={refresh}>Retry</button>
        </div>
      ) : (
        <div className="live-strip" role="note">
          Live board — accounts, jobs, saved roles and applications are stored on the server and follow you across devices.
        </div>
      )}

      {authNotice && (
        <div className={authNotice.kind === 'error' ? 'live-strip error' : 'live-strip'}
          role={authNotice.kind === 'error' ? 'alert' : 'status'} aria-live="polite">
          {authNotice.text}
        </div>
      )}
      {user && user.emailVerified === false && (
        <div className="verify-banner" role="status">
          <span>Please verify your email address ({user.email}) — check your inbox for the verification link. You can keep using Hireloom meanwhile.</span>
          <button className="btn ghost" onClick={resendVerification} disabled={resendBusy}>
            {resendBusy ? 'Sending…' : 'Resend verification email'}
          </button>
          {resendMsg && <span aria-live="polite">{resendMsg}</span>}
        </div>
      )}

      <main id="main">
        {loading && jobs.length === 0 && view !== 'docs' && (
          <section className="page"><p className="hint" role="status">Loading live jobs…</p></section>
        )}

        {view === 'jobs' && (
          <>
            <section className="hero">
              <div className="hero-copy">
                <p className="kicker">✦ Salary-transparent · Skill-matched · No ghosting</p>
                <h1>Jobs, woven<br />to <span className="hl">fit you.</span></h1>
                <p className="lede">Every listing shows its salary band and your skill-match score before you apply — then tracks your application stage by stage, so silence is never the answer.</p>
                <div className="hero-stats" aria-label="Platform statistics">
                  <div><strong>{jobs.filter((j) => j.status === 'open').length}</strong><span>open roles</span></div>
                  <div><strong>{companies.length}</strong><span>companies</span></div>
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

              <p className="count" role="status">{boardLoading ? 'Searching…' : `${boardTotal} job${boardTotal === 1 ? '' : 's'} found`}{role === 'seeker' ? ' · match scores use your profile skills' : ''} · tap “⇄ Compare” on up to {COMPARE_MAX} jobs to see them side by side</p>
              {compareSelected.length > 0 && (
                <CompareSection selected={compareSelected} skills={role === 'seeker' ? skills : []} signedInSeeker={role === 'seeker'}
                  onRemove={toggleCompareJob} onClear={() => { setCompare([]); setToast('Comparison cleared.'); }}
                  onOpen={(id: string) => { setSelectedJob(id); go('job'); }} />
              )}
              {!loading && !boardLoading && visible.length === 0 && <div className="empty"><h2>No jobs match those filters</h2><p>Loosen the salary or match threshold — or set a job alert in your dashboard and we will watch for you.</p></div>}
              <div className="grid">
                {visible.map((j) => (
                  <JobCard key={j.id} job={j} companies={companies} skills={skills} saved={savedIds.includes(j.id)} applied={appliedIds.has(j.id)} withdrawn={withdrawnIds.has(j.id)}
                    onOpen={() => { setSelectedJob(j.id); go('job'); }} onSave={() => toggleSave(j.id)}
                    compared={compareIds.includes(j.id)} onCompare={() => toggleCompareJob(j)} />
                ))}
              </div>
              {boardJobs && boardJobs.length < boardTotal && (
                <p className="load-more">
                  <button className="btn ghost" onClick={() => setPageLimit((n) => n + 12)}>
                    Load more jobs ({boardJobs.length} of {boardTotal})
                  </button>
                </p>
              )}
            </section>
          </>
        )}

        {view === 'job' && job && (
          <JobDetail key={job.id} job={job} allJobs={jobs} skills={skills} role={role} saved={savedIds.includes(job.id)} applied={appliedIds.has(job.id)} withdrawn={withdrawnIds.has(job.id)}
            savedIds={savedIds} appliedIds={appliedIds} withdrawnIds={withdrawnIds} companies={companies}
            compareIds={compareIds} onToggleCompare={toggleCompareJob} onViewCompare={goCompare}
            onOpenJob={(id: string) => { setSelectedJob(id); go('job'); }} onToggleSave={toggleSave}
            onBack={() => go('jobs')} onSave={() => toggleSave(job.id)} onApply={(cover: string) => apply(job.id, cover)}
            companyFollow={companies.find((c) => c.id === job.companyId) || null} user={user} onToggleFollow={toggleFollow}
            onCompany={() => { const c = companies.find((x) => x.id === job.companyId || x.name === job.company); if (c) { setSelectedCompany(c.id); go('company'); } }} />
        )}

        {view === 'companies' && (
          <section className="page">
            <h1 className="page-title">Companies hiring now</h1>
            <p className="lede dark">Research before you apply — perks, size and every open role in one place.</p>
            <div className="grid">
              {companies.map((c) => (
                <article key={c.id} className="company-card">
                  <span className="avatar" style={{ background: c.hue }} aria-hidden="true">{c.name[0]}</span>
                  <h2>{c.name}</h2><p className="tag">{c.tagline}</p>
                  <p className="meta">{c.industry} · {c.size} people · {c.hq}</p>
                  <p className="meta"><strong>{c.openRoles ?? jobs.filter((j) => j.companyId === c.id && j.status === 'open').length} open roles</strong> · {c.followers ?? 0} follower{(c.followers ?? 0) === 1 ? '' : 's'}</p>
                  <div className="row wrap">
                    <button className="btn solid" onClick={() => { setSelectedCompany(c.id); go('company'); }}>View company</button>
                    <FollowButton company={c} user={user} onToggle={toggleFollow} />
                  </div>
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
              <p className="meta">{company.industry} · {company.size} people · HQ {company.hq}</p>
              <div className="row wrap follow-row">
                <FollowButton company={company} user={user} onToggle={toggleFollow} />
                <span className="meta">{company.followers ?? 0} follower{(company.followers ?? 0) === 1 ? '' : 's'} · {user ? `follow to get an in-app notification when ${company.name} posts a new job` : `sign in to follow ${company.name} and get new-job alerts`}</span>
              </div></div>
            </div>
            <p className="about">{company.about}</p>
            <h2>Perks</h2>
            <ul className="chips">{company.perks.map((p) => <li key={p}>{p}</li>)}</ul>
            <h2>Open roles at {company.name}</h2>
            <div className="grid">
              {jobs.filter((j) => j.companyId === company.id && j.status === 'open').map((j) => (
                <JobCard key={j.id} job={j} companies={companies} skills={skills} saved={savedIds.includes(j.id)} applied={appliedIds.has(j.id)} withdrawn={withdrawnIds.has(j.id)}
                  onOpen={() => { setSelectedJob(j.id); go('job'); }} onSave={() => toggleSave(j.id)}
                  compared={compareIds.includes(j.id)} onCompare={() => toggleCompareJob(j)} />
              ))}
            </div>
          </section>
        )}

        {view === 'auth' && (
          <Auth
            resetToken={deepLink.reset}
            onResetDone={() => setDeepLink((d) => ({ ...d, reset: '' }))}
            onLogin={(email: string, password: string) => authRequest('/api/auth/login', { email, password })}
            onRegister={(payload: any) => authRequest('/api/auth/register', payload)} />
        )}

        {view === 'dashboard' && user && (
          <Dashboard user={user} jobs={jobs} companies={companies} applications={applications}
            savedJobs={savedJobs} savedIds={savedIds} alerts={alerts} adminData={adminData}
            followedCompanies={followedCompanies} onToggleFollow={toggleFollow}
            onOpenCompany={(id: string) => { setSelectedCompany(id); go('company'); }}
            actions={dashboardActions} setToast={setToast}
            onOpenJob={(id: string) => { setSelectedJob(id); go('job'); }} toggleSave={toggleSave}
            compareIds={compareIds} onToggleCompare={toggleCompareJob} />
        )}
        {view === 'dashboard' && !user && (
          <section className="page"><h1 className="page-title">Please sign in</h1><button className="btn solid" onClick={() => go('auth')}>Go to sign in</button></section>
        )}

        {view === 'docs' && <ApiDocs />}
      </main>

      <footer>
        <p><strong>Hireloom</strong> — full-stack job board by eslamabohamer. React + TypeScript + Node.js serverless API + PostgreSQL.</p>
        <p>Jobs, accounts and applications are stored in PostgreSQL. <button className="link" onClick={() => go('docs')}>API documentation</button></p>
      </footer>
      {toast && <div className="toast" role="status" aria-live="polite">{toast}</div>}
    </div>
  );
}

function MatchRing({ score }: { score: number | null }) {
  const r = 16; const c = 2 * Math.PI * r;
  const shown = score ?? 0;
  return (
    <span className="ring" role="img" aria-label={score === null ? 'Sign in as a seeker to see your skill match' : `Skill match ${score} percent`}>
      <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
        <circle cx="22" cy="22" r={r} className="ring-bg" />
        <circle cx="22" cy="22" r={r} className="ring-fg" strokeDasharray={c} strokeDashoffset={c - (shown / 100) * c} />
      </svg>
      <b>{score === null ? '—' : `${score}%`}</b>
    </span>
  );
}

function FollowButton({ company, user, onToggle }: any) {
  if (user?.companyId && user.companyId === company.id) {
    return <span className="meta" role="status">Your company</span>;
  }
  const following = Boolean(company.following);
  return (
    <button className={following ? 'btn follow-toggle on' : 'btn ghost'} onClick={() => onToggle(company)}
      aria-pressed={following}
      aria-label={following ? `Unfollow ${company.name} and stop new-job alerts` : `Follow ${company.name} to get new-job alerts`}>
      {following ? '✓ Following' : '+ Follow'}
    </button>
  );
}

function JobCard({ job, companies, skills, saved, applied, withdrawn, onOpen, onSave, compared, onCompare }: any) {
  const score = skills.length ? matchScore(skills, job.skills) : null;
  return (
    <article className={`card${job.featured ? ' featured' : ''}`}>
      {job.featured && <span className="ribbon">Featured</span>}
      <div className="card-top">
        <span className="avatar" style={{ background: (companies || []).find((c: Company) => c.id === job.companyId || c.name === job.company)?.hue || '#0c2b2e' }} aria-hidden="true">{job.company[0]}</span>
        <div><h3>{job.title}</h3><p className="meta">{job.company} · {job.location}{job.remote ? ' · Remote' : ''}</p></div>
        <MatchRing score={score} />
      </div>
      <p className="salary">{salaryLabel(job)} <span>· {job.type}</span></p>
      <ul className="chips small">{job.skills.map((s: string) => <li key={s} className={skills.map((x: string) => x.toLowerCase()).includes(s.toLowerCase()) ? 'hit' : ''}>{s}</li>)}</ul>
      <p className="meta">{job.postedDaysAgo === 0 ? 'Posted today' : `Posted ${job.postedDaysAgo}d ago`} · {job.applicants} applicants · {job.category}</p>
      <div className="card-actions">
        <button className="btn solid" onClick={onOpen}>View & apply</button>
        <button className="btn ghost" onClick={onSave} aria-pressed={saved} aria-label={`${saved ? 'Unsave' : 'Save'} ${job.title}`}>{saved ? '★ Saved' : '☆ Save'}</button>
        {onCompare && job.status === 'open' && (
          <button className={compared ? 'btn compare-toggle on' : 'btn ghost'} onClick={onCompare} aria-pressed={Boolean(compared)}
            aria-label={`${compared ? 'Remove' : 'Add'} ${job.title} ${compared ? 'from' : 'to'} comparison`}>{compared ? '⇄ Comparing ✓' : '⇄ Compare'}</button>
        )}
        {applied && <span className="applied-badge">Applied ✓</span>}
        {!applied && withdrawn && <span className="withdrawn-badge">Withdrawn — you can re-apply</span>}
      </div>
    </article>
  );
}

function CompareSection({ selected, skills, signedInSeeker, onRemove, onClear, onOpen }: any) {
  const entries = compareJobs(selected, skills);
  const rows = compareRows(selected, skills);
  return (
    <section className="compare" aria-labelledby="compare-heading">
      <div className="row between wrap">
        <h2 id="compare-heading" tabIndex={-1}>Compare jobs side by side ({selected.length} of {COMPARE_MAX})</h2>
        <button className="btn ghost" onClick={onClear}>Clear comparison</button>
      </div>
      <ul className="compare-chips" aria-label="Jobs selected for comparison">
        {selected.map((j: Job) => (
          <li key={j.id}>
            <span>{j.title} · {j.company}</span>
            <button className="compare-remove" onClick={() => onRemove(j)} aria-label={`Remove ${j.title} from comparison`}>✕</button>
          </li>
        ))}
      </ul>
      {selected.length < 2 ? (
        <p className="hint" role="status">Pick at least one more open job with its “⇄ Compare” button and the side-by-side table will appear here. You can compare up to {COMPARE_MAX} jobs at a time.</p>
      ) : (
        <>
          <p className="hint">
            “★ Best” marks the strongest value in each comparable row (highest salary midpoint and skill match, fewest applicants, newest posting) — ties share the mark.
            {!signedInSeeker && ' Sign in as a job seeker to see your personal skill-match % and missing skills here.'}
            {signedInSeeker && skills.length === 0 && ' Add skills in your dashboard to see your personal skill-match % and missing skills here.'}
          </p>
          <div className="compare-scroll" tabIndex={0} role="region" aria-label="Job comparison table, scrollable">
            <table className="compare-table">
              <caption>Side-by-side comparison of {selected.length} open jobs</caption>
              <thead>
                <tr>
                  <th scope="col"><span className="sr-only">Attribute</span></th>
                  {entries.map(({ job: j }: any) => (
                    <th key={j.id} scope="col">
                      <button className="link compare-title" onClick={() => onOpen(j.id)} aria-label={`View ${j.title} at ${j.company}`}>{j.title}</button>
                      <span className="compare-company">{j.company}</span>
                      <button className="btn ghost compare-remove-btn" onClick={() => onRemove(j)} aria-label={`Remove ${j.title} from comparison`}>Remove</button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row: any) => (
                  <tr key={row.key}>
                    <th scope="row">{row.label}</th>
                    {row.cells.map((c: any) => (
                      <td key={c.jobId} className={c.best ? 'best' : undefined}>
                        {c.text}
                        {c.best && <span className="best-badge" aria-label={`Best in this row: ${c.bestLabel}`}>★ Best — {c.bestLabel}</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function JobDetail({ job, allJobs, skills, role, saved, applied, withdrawn, savedIds, appliedIds, withdrawnIds, companies, compareIds, onToggleCompare, onViewCompare, onOpenJob, onToggleSave, onBack, onSave, onApply, onCompany, companyFollow, user, onToggleFollow }: any) {
  const [cover, setCover] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const score = skills.length ? matchScore(skills, job.skills) : null;
  const missing = skills.length ? missingSkills(skills, job.skills) : job.skills;
  const benchmark = salaryBenchmark(allJobs || [], job);
  const similar = similarJobs(allJobs || [], job, 3);
  const money = (v: number | null) => (v === null ? '—' : `$${Math.round(v).toLocaleString()}/mo`);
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
      {job.status === 'open' && onToggleCompare && (
        <div className="row wrap compare-detail-actions">
          <button className={compareIds?.includes(job.id) ? 'btn compare-toggle on' : 'btn ghost'} onClick={() => onToggleCompare(job)}
            aria-pressed={Boolean(compareIds?.includes(job.id))}
            aria-label={`${compareIds?.includes(job.id) ? 'Remove' : 'Add'} ${job.title} ${compareIds?.includes(job.id) ? 'from' : 'to'} comparison`}>
            {compareIds?.includes(job.id) ? '⇄ Comparing ✓ — tap to remove' : `⇄ Add to comparison (up to ${COMPARE_MAX} jobs)`}
          </button>
          {(compareIds?.length || 0) >= 2 && <button className="btn solid" onClick={onViewCompare}>View comparison ({compareIds.length})</button>}
        </div>
      )}
      {companyFollow && onToggleFollow && (
        <div className="row wrap follow-row">
          <FollowButton company={companyFollow} user={user} onToggle={onToggleFollow} />
          <span className="meta">{companyFollow.followers ?? 0} follower{(companyFollow.followers ?? 0) === 1 ? '' : 's'} · follow {job.company} to be notified when they post new jobs</span>
        </div>
      )}
      <h2>About the role</h2>
      <p className="about">{job.description}</p>
      <h2>Skills</h2>
      <ul className="chips">{job.skills.map((s: string) => <li key={s} className={skills.length && !missing.includes(s) ? 'hit' : ''}>{s}{skills.length && !missing.includes(s) ? ' ✓' : ''}</li>)}</ul>
      {score === null
        ? <p className="hint">Sign in as a job seeker and add your skills to see your match score for this role.</p>
        : missing.length > 0
          ? <p className="hint">Gap to close: <strong>{missing.join(', ')}</strong> — you still match {score}% of this role.</p>
          : <p className="hint">You match every listed skill for this role. 🎯</p>}
      <p className="meta">{job.applicants} applicants so far · {job.postedDaysAgo === 0 ? 'posted today' : `posted ${job.postedDaysAgo} days ago`}</p>

      <section className="benchmark" aria-labelledby="salary-benchmark-heading">
        <h2 id="salary-benchmark-heading">Salary benchmark</h2>
        {benchmark.verdict === 'insufficient' ? (
          <p className="hint" role="status">
            Not enough open {job.category} roles on the board yet to benchmark this salary against a category median
            ({benchmark.sampleSize} open {benchmark.sampleSize === 1 ? 'role' : 'roles'}) — the published band above is still exact.
          </p>
        ) : (
          <>
            <p className={`benchmark-verdict ${benchmark.verdict}`} role="status">
              {benchmark.verdict === 'above' && <>▲ {benchmark.diffPercent}% above the {job.category} median</>}
              {benchmark.verdict === 'below' && <>▼ {Math.abs(benchmark.diffPercent ?? 0)}% below the {job.category} median</>}
              {benchmark.verdict === 'near' && <>≈ Around the {job.category} median ({benchmark.diffPercent}% vs median)</>}
            </p>
            <div className="benchmark-bar" aria-hidden="true">
              <span className="benchmark-median" />
              <span className="benchmark-marker" style={{ left: `${Math.min(96, Math.max(4, 50 + (benchmark.diffPercent ?? 0)))}%` }} />
            </div>
            <p className="hint">
              This role's midpoint is <strong>{money(benchmark.midpoint)}</strong> vs a <strong>{money(benchmark.median)}</strong> median
              across {benchmark.sampleSize} open {job.category} roles on this board. The centre tick is the median; within ±5% counts as “around the median”.
            </p>
          </>
        )}
      </section>

      <div className="apply-box">
        <h2>Apply</h2>
        {applied ? <p className="ok" role="status">✓ You already applied — track the stage, or withdraw it, from your dashboard.</p> : (
          <>
            {withdrawn && <p className="hint" role="status">You withdrew your earlier application for this role. Changed your mind? You can apply again below — the company will see a fresh application.</p>}
            <label htmlFor="cover">Why are you a fit? (min. 20 characters)</label>
            <textarea id="cover" rows={4} value={cover} onChange={(e) => setCover(e.target.value)} placeholder="Two or three sentences about relevant work…" aria-describedby={error ? 'cover-err' : undefined} />
            {error && <p className="err" id="cover-err" role="alert">{error}</p>}
            {!can(role, 'apply') && <p className="hint">Applying needs a job-seeker account (RBAC). Starter seeker: seeker@hireloom.app / Seeker123! — or register your own.</p>}
            <div className="row">
              <button className="btn solid" disabled={busy} onClick={async () => { setBusy(true); setError((await onApply(cover)) || ''); setBusy(false); }}>{busy ? 'Sending…' : 'Send application'}</button>
              <button className="btn ghost" onClick={onSave} aria-pressed={saved}>{saved ? '★ Saved' : '☆ Save for later'}</button>
            </div>
          </>
        )}
      </div>

      <section className="similar" aria-labelledby="similar-jobs-heading">
        <h2 id="similar-jobs-heading">Similar jobs</h2>
        <p className="hint">Open roles ranked by shared skills, then category and location — closed and pending listings are never suggested.</p>
        {similar.length === 0 ? (
          <p className="hint" role="status">No similar open roles right now — set a job alert in your dashboard and matching roles will surface there.</p>
        ) : (
          <div className="grid">
            {similar.map(({ job: s, similarity, sharedSkills }: any) => (
              <div key={s.id} className="similar-item">
                <p className="similar-reason">
                  <strong>{similarity}% similar</strong>
                  {sharedSkills.length > 0 && <> · shares {sharedSkills.join(', ')}</>}
                  {s.category === job.category && <> · same category</>}
                  {(s.location === job.location || (s.remote && job.remote)) && <> · {s.remote && job.remote ? 'both remote' : `same location (${s.location})`}</>}
                </p>
                <JobCard job={s} companies={companies} skills={skills} saved={savedIds?.includes(s.id)} applied={appliedIds?.has(s.id)} withdrawn={withdrawnIds?.has(s.id)}
                  onOpen={() => onOpenJob(s.id)} onSave={() => onToggleSave(s.id)}
                  compared={compareIds?.includes(s.id)} onCompare={onToggleCompare ? () => onToggleCompare(s) : undefined} />
              </div>
            ))}
          </div>
        )}
      </section>
    </section>
  );
}

function Auth({ onLogin, onRegister, resetToken, onResetDone }: {
  onLogin: (email: string, password: string) => Promise<string | null>;
  onRegister: (payload: any) => Promise<string | null>;
  resetToken?: string;
  onResetDone?: () => void;
}) {
  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | 'reset'>(resetToken ? 'reset' : 'login');
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'seeker' as Role, company: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotResult, setForgotResult] = useState('');
  const [resetForm, setResetForm] = useState({ password: '', confirm: '' });
  const [resetResult, setResetResult] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = validateAuth(form, mode) as unknown as Record<string, string>;
    setErrors(errs); setFormError('');
    if (Object.keys(errs).length) return;
    setBusy(true);
    const err = mode === 'login'
      ? await onLogin(form.email.trim(), form.password)
      : await onRegister({
          name: form.name.trim(), email: form.email.trim(), password: form.password, role: form.role,
          company: form.role === 'company' ? (form.company.trim() || form.name.trim()) : undefined,
          skills: form.role === 'seeker' ? ['React', 'JavaScript'] : [],
        });
    setBusy(false);
    if (err) setFormError(err);
  }

  async function submitForgot(e: React.FormEvent) {
    e.preventDefault();
    setFormError(''); setForgotResult('');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(forgotEmail.trim())) {
      setFormError('Please enter a valid email address.');
      return;
    }
    setBusy(true);
    try {
      const data = await apiFetch('/api/auth/forgot-password', null, {
        method: 'POST', body: { email: forgotEmail.trim() },
      });
      setForgotResult(data.mailProviderConfigured
        ? data.message
        : `${data.message} Note: email delivery is not configured on this deployment yet, so no message can actually be delivered until the site owner sets it up.`);
    } catch (err: any) { setFormError(err.message); }
    setBusy(false);
  }

  async function submitReset(e: React.FormEvent) {
    e.preventDefault();
    setFormError(''); setResetResult('');
    if (resetForm.password.length < 6) { setFormError('Password must be at least 6 characters.'); return; }
    if (resetForm.password !== resetForm.confirm) { setFormError('Passwords do not match.'); return; }
    setBusy(true);
    try {
      const data = await apiFetch('/api/auth/reset-password', null, {
        method: 'POST', body: { token: resetToken, password: resetForm.password },
      });
      setResetResult(data.message || 'Password updated. Sign in with your new password.');
      onResetDone?.(); // consumed: do not reopen the reset form on remount
    } catch (err: any) { setFormError(err.message); }
    setBusy(false);
  }

  const heading = mode === 'login' ? 'Welcome back'
    : mode === 'register' ? 'Create your account'
    : mode === 'forgot' ? 'Forgot your password?' : 'Set a new password';

  return (
    <section className="page narrow">
      <h1 className="page-title">{heading}</h1>
      {(mode === 'login' || mode === 'register') && (
        <div className="tabs" role="tablist" aria-label="Authentication mode">
          <button role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'tab on' : 'tab'} onClick={() => setMode('login')}>Sign in</button>
          <button role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'tab on' : 'tab'} onClick={() => setMode('register')}>Register</button>
        </div>
      )}

      {mode === 'forgot' && (
        <form className="form" onSubmit={submitForgot} noValidate>
          <p className="hint">Enter the email you registered with and we will send you a link to set a new password. The link expires in 1 hour.</p>
          <label htmlFor="forgot-email">Email</label>
          <input id="forgot-email" type="email" autoComplete="email" value={forgotEmail}
            onChange={(e) => setForgotEmail(e.target.value)} />
          {formError && <p className="err" role="alert">{formError}</p>}
          {forgotResult && <p className="success" role="status" aria-live="polite">{forgotResult}</p>}
          <button className="btn solid big" type="submit" disabled={busy}>{busy ? 'Please wait…' : 'Send reset link'}</button>
          <p><button type="button" className="link" onClick={() => { setMode('login'); setFormError(''); }}>Back to sign in</button></p>
        </form>
      )}

      {mode === 'reset' && (
        <form className="form" onSubmit={submitReset} noValidate>
          {resetResult ? (
            <>
              <p className="success" role="status" aria-live="polite">{resetResult}</p>
              <button type="button" className="btn solid big" onClick={() => { setMode('login'); setResetResult(''); }}>Go to sign in</button>
            </>
          ) : (
            <>
              <p className="hint">Choose a new password for your account. Earlier sessions will be signed out.</p>
              <label htmlFor="reset-password">New password</label>
              <input id="reset-password" type="password" autoComplete="new-password" value={resetForm.password}
                onChange={(e) => setResetForm({ ...resetForm, password: e.target.value })} />
              <label htmlFor="reset-password-confirm">Confirm new password</label>
              <input id="reset-password-confirm" type="password" autoComplete="new-password" value={resetForm.confirm}
                onChange={(e) => setResetForm({ ...resetForm, confirm: e.target.value })} />
              {formError && <p className="err" role="alert">{formError}</p>}
              <button className="btn solid big" type="submit" disabled={busy}>{busy ? 'Please wait…' : 'Set new password'}</button>
              <p><button type="button" className="link" onClick={() => { setMode('forgot'); setFormError(''); }}>Request a new reset link</button></p>
            </>
          )}
        </form>
      )}

      {(mode === 'login' || mode === 'register') && (
        <>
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
            <button className="btn solid big" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
            {mode === 'login' && (
              <p><button type="button" className="link"
                onClick={() => { setForgotEmail(form.email); setFormError(''); setForgotResult(''); setMode('forgot'); }}>
                Forgot password?
              </button></p>
            )}
            {mode === 'register' && (
              <p className="hint">We will email you a link to verify your address. You can sign in and use Hireloom right away.</p>
            )}
          </form>

          <div className="starter-box">
            <h2>Starter accounts</h2>
            <p>Seeded accounts for exploring each role (RBAC) — or register your own above; your account is stored on the server.</p>
            <div className="row wrap">
              {STARTER_ACCOUNTS.map((u) => (
                <button key={u.email} className="btn ghost" disabled={busy}
                  onClick={async () => { setBusy(true); const err = await onLogin(u.email, u.password); setBusy(false); if (err) setFormError(err); }}>
                  {u.role}: {u.email} / {u.password}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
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

function Dashboard({ user, jobs, companies, applications, savedJobs, alerts, adminData, actions, setToast, onOpenJob, toggleSave, compareIds, onToggleCompare, followedCompanies, onToggleFollow, onOpenCompany }: any) {
  const role: Role = user.role;
  const myApps = role === 'seeker' ? applications : [];
  const myJobs = jobs.filter((j: Job) => j.ownerId === user.id || (user.companyId && j.companyId === user.companyId));
  const applicants = role === 'company' ? applications : [];
  const activeApps = myApps.filter((a: Application) => !isWithdrawn(a));
  const activeApplicants = applicants.filter((a: Application) => !isWithdrawn(a));
  const [tab, setTab] = useState(role === 'admin' ? 'overview' : role === 'company' ? 'jobs' : 'applications');
  const [confirmingWithdraw, setConfirmingWithdraw] = useState<string | null>(null);
  const [editing, setEditing] = useState<Job | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [applicantQuery, setApplicantQuery] = useState('');
  const [applicantStage, setApplicantStage] = useState('All');

  const tabs: [string, string][] = role === 'seeker'
    ? [['applications', `My applications (${activeApps.length})`], ['saved', `Saved (${savedJobs.length})`], ['alerts', 'Job alerts'], ['skills', 'My skills'], ['profile', 'Profile']]
    : role === 'company'
      ? [['jobs', `My jobs (${myJobs.length})`], ['post', editing ? 'Edit job' : 'Post a job'], ['applicants', `Applicants (${activeApplicants.length})`], ['profile', 'Profile']]
      : [['overview', 'Overview'], ['moderate', 'Moderate jobs'], ['users', 'Users'], ['post', editing ? 'Edit job' : 'Post a job'], ['profile', 'Profile']];

  const jobTitle = (a: Application) => jobs.find((j: Job) => j.id === a.jobId)?.title || a.job?.title || a.jobId;
  const jobCompany = (a: Application) => jobs.find((j: Job) => j.id === a.jobId)?.company || a.job?.company || '';

  return (
    <section className="page">
      <h1 className="page-title">{role === 'admin' ? 'Admin console' : role === 'company' ? `${user.company || user.name} — hiring dashboard` : `Hi ${user.name.split(' ')[0]}, your job hunt`}</h1>
      <p className="meta big">Signed in as {user.email} · role <strong>{role}</strong> · permissions: {['save', 'apply', 'withdrawApplication', 'post', 'moderate', 'manageUsers'].filter((a) => can(role, a)).join(', ') || 'browse'}</p>
      <div className="tabs" role="tablist" aria-label="Dashboard sections">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'tab on' : 'tab'}
            onClick={() => { setTab(id); if (id !== 'post') setEditing(null); }}>{label}</button>
        ))}
      </div>

      {tab === 'applications' && (
        <div className="stack">
          {myApps.length === 0 && <div className="empty"><h2>No applications yet</h2><p>Find a role with a high match score and apply — its stage will be tracked here.</p></div>}
          {myApps.map((a: Application) => {
            const withdrawn = isWithdrawn(a);
            return (
              <article key={a.id} className={withdrawn ? 'panel withdrawn-panel' : 'panel'}>
                <div className="row between wrap"><h3>{jobTitle(a)} <span className="meta">· {jobCompany(a)}</span></h3><span className="meta">applied {a.appliedDaysAgo === 0 ? 'today' : `${a.appliedDaysAgo}d ago`}</span></div>
                {withdrawn ? (
                  <>
                    <p className="hint" role="status"><span className="withdrawn-badge">Withdrawn</span> You withdrew this application{a.previousStage ? ` at the ${a.previousStage} stage` : ''}. The company sees it as withdrawn and cannot advance it.</p>
                    <div className="row wrap">
                      <button className="btn solid" onClick={() => onOpenJob(a.jobId)} aria-label={`Re-apply to ${jobTitle(a)} at ${jobCompany(a)}`}>Re-apply</button>
                      <button className="btn ghost" onClick={() => onOpenJob(a.jobId)}>View job</button>
                    </div>
                  </>
                ) : (
                  <>
                    <StageTracker stage={a.stage} />
                    {a.events && a.events.length > 0 && (
                      <p className="meta">History: {a.events.map((e: any) => `${e.stage} (${new Date(e.createdAt).toLocaleDateString()})`).join(' → ')}</p>
                    )}
                    <p className="hint">Current stage: <strong>{a.stage}</strong>{a.stage !== 'Hired' && a.stage !== 'Rejected' ? ` — next step is ${nextStage(a.stage)}.` : a.stage === 'Hired' ? ' 🎉' : ''}</p>
                    {confirmingWithdraw === a.id ? (
                      <div className="confirm-box" role="group" aria-label={`Confirm withdrawing your application for ${jobTitle(a)}`}>
                        <p><strong>Withdraw your application for {jobTitle(a)}?</strong> {jobCompany(a)} will see it as withdrawn. You can apply again later if the role is still open.</p>
                        <div className="row wrap">
                          <button className="btn danger" onClick={async () => { await actions.withdraw(a, jobTitle(a)); setConfirmingWithdraw(null); }} aria-label={`Confirm withdrawal of application for ${jobTitle(a)}`}>Yes, withdraw application</button>
                          <button className="btn ghost" onClick={() => setConfirmingWithdraw(null)}>Keep my application</button>
                        </div>
                      </div>
                    ) : (
                      <div className="row wrap">
                        <button className="btn ghost" onClick={() => onOpenJob(a.jobId)}>View job</button>
                        {a.stage !== 'Hired' && (
                          <button className="btn danger" onClick={() => setConfirmingWithdraw(a.id)} aria-label={`Withdraw application for ${jobTitle(a)} at ${jobCompany(a)}`}>Withdraw application</button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}

      {tab === 'saved' && (
        <div className="grid">
          {savedJobs.length === 0 && <div className="empty"><h2>Nothing saved yet</h2><p>Tap ☆ Save on any job to keep it here.</p></div>}
          {savedJobs.map((j: Job) => (
            <JobCard key={j.id} job={j} companies={companies} skills={user.skills || []} saved
              applied={myApps.some((a: Application) => a.jobId === j.id && !isWithdrawn(a))}
              withdrawn={myApps.some((a: Application) => a.jobId === j.id && isWithdrawn(a)) && !myApps.some((a: Application) => a.jobId === j.id && !isWithdrawn(a))}
              onOpen={() => onOpenJob(j.id)} onSave={() => toggleSave(j.id)}
              compared={compareIds?.includes(j.id)} onCompare={onToggleCompare ? () => onToggleCompare(j) : undefined} />
          ))}
        </div>
      )}

      {tab === 'profile' && <Profile user={user} applications={myApps} savedCount={savedJobs.length} alertsCount={alerts.length} onSave={actions.saveProfile} />}
      {tab === 'alerts' && <Alerts alerts={alerts} jobs={jobs} actions={actions} setToast={setToast} onOpenJob={onOpenJob} followedCompanies={followedCompanies} user={user} onToggleFollow={onToggleFollow} onOpenCompany={onOpenCompany} />}
      {tab === 'skills' && <SkillsEditor skills={user.skills || []} onSave={actions.saveSkills} />}

      {tab === 'jobs' && (
        <div className="stack">
          {myJobs.length === 0 && <div className="empty"><h2>No jobs yet</h2><p>Post your first role from the “Post a job” tab.</p></div>}
          {myJobs.map((j: Job) => (
            <article key={j.id} className="panel row between wrap">
              <div><h3>{j.title}</h3><p className="meta">{j.company} · {salaryLabel(j)} · {j.applicants} applicants · status <strong>{j.status}</strong></p></div>
              <div className="row wrap">
                <button className="btn ghost" onClick={() => onOpenJob(j.id)}>View</button>
                <button className="btn ghost" onClick={() => { setEditing(j); setTab('post'); }}>Edit</button>
                {j.status === 'open'
                  ? <button className="btn ghost" onClick={() => actions.updateJob(j.id, { status: 'closed' }, 'Job closed — hidden from seekers.')}>Close</button>
                  : <button className="btn ghost" onClick={() => actions.updateJob(j.id, { status: 'open' }, 'Job reopened.')}>Reopen</button>}
                {confirmingDelete === j.id ? (
                  <>
                    <button className="btn danger" onClick={async () => { await actions.deleteJob(j.id, 'Job deleted.'); setConfirmingDelete(null); }}>Confirm delete?</button>
                    <button className="btn ghost" onClick={() => setConfirmingDelete(null)}>Cancel</button>
                  </>
                ) : (
                  <button className="btn danger" onClick={() => setConfirmingDelete(j.id)}>Delete</button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {tab === 'post' && (
        <PostJob key={editing?.id || 'new'} user={user} editing={editing}
          onSave={async (payload: any) => {
            const err = editing
              ? await actions.updateJob(editing.id, payload, `“${payload.title}” updated.`)
              : await actions.createJob(payload);
            if (!err) { setEditing(null); setTab(role === 'admin' ? 'moderate' : 'jobs'); }
            return err;
          }} />
      )}

      {tab === 'applicants' && (
        <div className="stack">
          <form className="filters" onSubmit={(e) => e.preventDefault()} aria-label="Search and filter applicants">
            <div className="f grow">
              <label htmlFor="applicant-q">Search applicants</label>
              <input id="applicant-q" type="search" placeholder="Name, job or cover note…" value={applicantQuery} onChange={(e) => setApplicantQuery(e.target.value)} />
            </div>
            <div className="f">
              <label htmlFor="applicant-stage">Stage</label>
              <select id="applicant-stage" value={applicantStage} onChange={(e) => setApplicantStage(e.target.value)}>
                <option>All</option>{[...STAGES, 'Rejected', 'Withdrawn'].map((st) => <option key={st}>{st}</option>)}
              </select>
            </div>
          </form>
          {applicants.length === 0 && <div className="empty"><h2>No applicants yet</h2><p>Applications to your jobs will appear here with stage controls.</p></div>}
          {[...activeApplicants, ...applicants.filter((a: Application) => isWithdrawn(a))]
            .filter((a: Application) => applicantStage === 'All' || a.stage === applicantStage)
            .filter((a: Application) => !applicantQuery.trim()
              || `${a.seekerName} ${jobTitle(a)} ${a.cover}`.toLowerCase().includes(applicantQuery.trim().toLowerCase()))
            .map((a: Application) => {
            const withdrawn = isWithdrawn(a);
            return (
              <article key={a.id} className={withdrawn ? 'panel withdrawn-panel' : 'panel'}>
                <div className="row between wrap"><h3>{a.seekerName} {withdrawn && <span className="withdrawn-badge">Withdrawn</span>}</h3><span className="meta">{jobTitle(a)} · applied {a.appliedDaysAgo === 0 ? 'today' : `${a.appliedDaysAgo}d ago`}</span></div>
                <p className="about">“{a.cover}”</p>
                {a.events && a.events.length > 0 && (
                  <p className="meta">History: {a.events.map((e: any) => `${e.stage} (${new Date(e.createdAt).toLocaleDateString()})`).join(' → ')}</p>
                )}
                {withdrawn ? (
                  <p className="hint" role="status">Withdrawn by the candidate{a.previousStage ? ` at the ${a.previousStage} stage` : ''} — no further action possible. They may re-apply as a fresh application.</p>
                ) : (
                  <>
                    <StageTracker stage={a.stage} />
                    {a.stage !== 'Hired' && a.stage !== 'Rejected'
                      ? <button className="btn solid" onClick={() => actions.advance(a)}>Move to {nextStage(a.stage)}</button>
                      : <p className="ok">{a.stage === 'Hired' ? 'Hired 🎉' : 'Rejected'}</p>}
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}

      {tab === 'overview' && role === 'admin' && (
        <>
          <div className="stat-grid">
            <div className="stat"><strong>{adminData?.stats.jobs ?? jobs.length}</strong><span>total jobs</span></div>
            <div className="stat"><strong>{adminData?.stats.open ?? jobs.filter((j: Job) => j.status === 'open').length}</strong><span>open</span></div>
            <div className="stat"><strong>{adminData?.stats.pending ?? jobs.filter((j: Job) => j.status === 'pending').length}</strong><span>pending review</span></div>
            <div className="stat"><strong>{adminData?.stats.applications ?? applications.length}</strong><span>applications</span></div>
            <div className="stat"><strong>{adminData?.stats.users ?? 0}</strong><span>users</span></div>
            <div className="stat"><strong>{adminData?.stats.companies ?? companies.length}</strong><span>companies</span></div>
          </div>
          <h2>Latest applications</h2>
          <div className="stack">
            {(adminData?.latestApplications || []).map((a: Application) => (
              <article key={a.id} className="panel row between wrap">
                <span><strong>{a.seekerName}</strong> → {jobTitle(a)}</span>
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
                {j.status === 'pending' && <button className="btn solid" onClick={() => actions.updateJob(j.id, { status: 'open' }, 'Approved — now live for seekers.')}>Approve</button>}
                <button className="btn ghost" onClick={() => { setEditing(j); setTab('post'); }}>Edit</button>
                <button className="btn ghost" onClick={() => actions.updateJob(j.id, { featured: !j.featured }, j.featured ? 'Unfeatured.' : 'Featured on the board.')}>{j.featured ? 'Unfeature' : 'Feature'}</button>
                {j.status !== 'closed' && <button className="btn ghost" onClick={() => actions.updateJob(j.id, { status: 'closed' }, 'Job closed by admin.')}>Close</button>}
                {confirmingDelete === j.id ? (
                  <>
                    <button className="btn danger" onClick={async () => { await actions.deleteJob(j.id, 'Job removed by admin.'); setConfirmingDelete(null); }}>Confirm remove?</button>
                    <button className="btn ghost" onClick={() => setConfirmingDelete(null)}>Cancel</button>
                  </>
                ) : (
                  <button className="btn danger" onClick={() => setConfirmingDelete(j.id)}>Remove</button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {tab === 'users' && role === 'admin' && (
        <div className="stack">
          {(adminData?.users || []).map((u: User) => (
            <article key={u.id} className="panel row between wrap">
              <span><strong>{u.name}</strong> <span className="meta">{u.email}{u.company ? ` · ${u.company}` : ''}</span></span>
              <span className="role-chip">{u.role}</span>
            </article>
          ))}
          <p className="hint">Every registered account, stored in PostgreSQL.</p>
        </div>
      )}
    </section>
  );
}

function Profile({ user, applications, savedCount, alertsCount, onSave }: any) {
  const [form, setForm] = useState({
    name: user.name || '', headline: user.headline || '',
    location: user.location || '', website: user.website || '',
  });
  const [busy, setBusy] = useState(false);
  const skills = user.skills || [];
  const completeness = Math.min(100,
    (form.name.trim() ? 20 : 0) + (form.headline.trim() ? 20 : 0)
    + (form.location.trim() ? 15 : 0) + (form.website.trim() ? 15 : 0)
    + (skills.length >= 3 ? 30 : skills.length ? 15 : 0));
  return (
    <div className="panel">
      <h3>Profile</h3>
      <p className="meta">{user.email} · role <strong>{user.role}</strong>{user.company ? ` · ${user.company}` : ''}</p>
      {user.role === 'seeker' && (
        <>
          <p className="hint">Profile completeness: <strong>{completeness}%</strong>
            {' '}· {applications.length} application{applications.length === 1 ? '' : 's'} · {savedCount} saved · {alertsCount} alert{alertsCount === 1 ? '' : 's'} · {skills.length} skills</p>
          <div className="benchmark-bar" aria-hidden="true">
            <span className="benchmark-marker" style={{ left: `${completeness}%` }} />
          </div>
        </>
      )}
      <form className="form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); await onSave(form); setBusy(false); }}>
        <label htmlFor="profile-name">Full name</label>
        <input id="profile-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <label htmlFor="profile-headline">Headline</label>
        <input id="profile-headline" value={form.headline} onChange={(e) => setForm({ ...form, headline: e.target.value })}
          placeholder={user.role === 'seeker' ? 'e.g. React developer, 3 years' : 'e.g. Hiring lead'} />
        <label htmlFor="profile-location">Location</label>
        <input id="profile-location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="e.g. Cairo / Remote" />
        <label htmlFor="profile-website">Website / portfolio link</label>
        <input id="profile-website" type="url" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder="https://…" />
        <button className="btn solid" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
      </form>
    </div>
  );
}

function Alerts({ alerts, jobs, actions, setToast, onOpenJob, followedCompanies, user, onToggleFollow, onOpenCompany }: any) {
  const [form, setForm] = useState({ keyword: '', category: 'All', location: 'All', remoteOnly: false });
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  return (
    <div className="stack">
      <form className="panel form inline" onSubmit={async (e) => {
        e.preventDefault();
        if (!form.keyword.trim()) { setToast('Give the alert a keyword, e.g. React.'); return; }
        await actions.createAlert({ ...form, keyword: form.keyword.trim() });
        setForm({ keyword: '', category: 'All', location: 'All', remoteOnly: false });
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
      <section aria-labelledby="followed-companies-heading">
        <h3 id="followed-companies-heading">Companies you follow ({(followedCompanies || []).length})</h3>
        <p className="hint">Follow a company and we will notify you in-app the moment they publish a new job — no daily re-checking.</p>
        {(followedCompanies || []).length === 0 && (
          <div className="empty"><h2>Not following any companies yet</h2><p>Tap “+ Follow” on a company page (or on any job) and their new postings will land in your notifications.</p></div>
        )}
        <div className="stack">
          {(followedCompanies || []).map((c: Company) => (
            <article key={c.id} className="panel row between wrap">
              <span className="row wrap">
                <span className="avatar" style={{ background: c.hue }} aria-hidden="true">{c.name[0]}</span>
                <span><strong>{c.name}</strong> <span className="meta">· {c.openRoles ?? 0} open role{(c.openRoles ?? 0) === 1 ? '' : 's'} · {c.followers ?? 0} follower{(c.followers ?? 0) === 1 ? '' : 's'}</span></span>
              </span>
              <span className="row wrap">
                <button className="btn ghost" onClick={() => onOpenCompany(c.id)} aria-label={`View ${c.name} and its open roles`}>View company</button>
                <FollowButton company={c} user={user} onToggle={onToggleFollow} />
              </span>
            </article>
          ))}
        </div>
      </section>
      {alerts.length === 0 && <div className="empty"><h2>No alerts yet</h2><p>Save a search once — matching roles surface here instead of you re-checking daily.</p></div>}
      {alerts.map((a: Alert) => {
        const hits = alertMatches(jobs, a);
        return (
          <article key={a.id} className="panel">
            <div className="row between wrap">
              <h3>🔔 “{a.keyword}” <span className="meta">{a.category} · {a.location}{a.remoteOnly ? ' · remote' : ''} · {hits.length} match{hits.length === 1 ? '' : 'es'}</span></h3>
              {confirmingDelete === a.id ? (
                <span className="row">
                  <button className="btn danger" onClick={async () => { await actions.deleteAlert(a.id); setConfirmingDelete(null); }}>Confirm delete?</button>
                  <button className="btn ghost" onClick={() => setConfirmingDelete(null)}>Cancel</button>
                </span>
              ) : (
                <button className="btn danger" onClick={() => setConfirmingDelete(a.id)}>Delete alert</button>
              )}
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

function SkillsEditor({ skills, onSave }: { skills: string[]; onSave: (skills: string[]) => Promise<void> }) {
  const [draft, setDraft] = useState<string[]>(skills);
  useEffect(() => setDraft(skills), [skills]);
  const toggle = (s: string) => setDraft(draft.includes(s) ? draft.filter((x) => x !== s) : [...draft, s]);
  return (
    <div className="panel">
      <h3>Your skills power the match score</h3>
      <p className="hint">Toggle skills, save, and watch every job's match ring update. Currently: <strong>{draft.join(', ') || 'none'}</strong></p>
      <div className="row wrap" role="group" aria-label="Skill picker">
        {ALL_SKILLS.map((s) => (
          <button key={s} className={draft.includes(s) ? 'chip-btn on' : 'chip-btn'} aria-pressed={draft.includes(s)} onClick={() => toggle(s)}>{s}</button>
        ))}
      </div>
      <button className="btn solid" onClick={() => onSave(draft)}>Save skills</button>
    </div>
  );
}

function PostJob({ user, editing, onSave }: any) {
  const [form, setForm] = useState(editing ? {
    title: editing.title, category: editing.category, location: editing.location, type: editing.type,
    remote: editing.remote, salaryMin: editing.salaryMin, salaryMax: editing.salaryMax,
    skills: editing.skills.join(', '), description: editing.description,
  } : { title: '', category: 'Engineering', location: 'Remote', type: 'Full-time', remote: true, salaryMin: 2000, salaryMax: 3500, skills: 'React, TypeScript', description: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const skills = form.skills.split(',').map((s: string) => s.trim()).filter(Boolean);
    const payload = { ...form, title: form.title.trim(), description: form.description.trim(), salaryMin: Number(form.salaryMin), salaryMax: Number(form.salaryMax), skills };
    const errs: Record<string, string> = validateJob(payload) as unknown as Record<string, string>;
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    await onSave(payload);
    setBusy(false);
  }
  const F = ({ id, label, children }: any) => (
    <><label htmlFor={id}>{label}</label>{children}{errors[id] && <p className="err" role="alert">{errors[id]}</p>}</>
  );
  return (
    <form className="panel form" onSubmit={submit} noValidate>
      <h3>{editing ? `Edit “${editing.title}”` : `Post a job as ${user.company || user.name}`}</h3>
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
      <button className="btn solid big" type="submit" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Publish job'}</button>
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
      <p className="lede dark">Node.js serverless functions under <code>/api</code> backed by PostgreSQL, documented with OpenAPI 3.0. Raw spec: <a href="/openapi.json" target="_blank" rel="noreferrer">/openapi.json</a> (also <code>openapi.yaml</code> in the repo). Auth: <code>POST /api/auth/login</code> returns a signed JWT; RBAC is enforced server-side on every endpoint.</p>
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
        <pre>{`curl /api/health
curl '/api/jobs?category=Engineering&remote=true'
curl -X POST /api/auth/login -H 'content-type: application/json' \\
  -d '{"email":"company@hireloom.app","password":"Company123!"}'
curl -X POST /api/jobs -H 'authorization: Bearer <token>' \\
  -H 'content-type: application/json' -d '{...}'   # seeker token → 403`}</pre>
      </div>
    </section>
  );
}
