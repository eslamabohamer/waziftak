'use client';

import { useEffect, useRef, useState } from 'react';
import { ALL_SKILLS, CATEGORIES, LOCATIONS, SOURCE_LABELS, sourceLabel, TYPES } from './data';
import type { Alert, AppNotification, Application, Company, Job, Role, User } from './data';
import { Profile } from './Profile';
import { COMPARE_MAX, STAGES, activeApplicationFor, alertMatches, can, compareJobs, compareRows, filterJobs, hasWithdrawnFrom, isWithdrawn, matchScore, missingSkills, nextStage, pruneCompare, median, recommendJobs, salaryBenchmark, salaryLabel, similarJobs, sortJobs, toggleCompare, validateApplication, validateAuth, validateJob } from './core.js';
import { STRINGS, applyLang, categoryLabel, loadLang } from './i18n';
import type { Lang } from './i18n';
import { apiFetch } from './api';
import { MatchRing, FollowButton, JobCard, CompareSection, JobDetail, Auth, StageTracker, Dashboard, Alerts, SkillsEditor, PostJob, ApiDocs } from './views';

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


export default function App({ initialJobId, initialCompanyId }: { initialJobId?: string; initialCompanyId?: string } = {}) {
  const [session, setSession] = useState<Session | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [lang, setLang] = useState<Lang>('ar');
  const t = STRINGS[lang];
  const [userEvents, setUserEvents] = useState<any[]>([]);
  const [trackingEnabled, setTrackingEnabled] = useState(true);
  const [compare, setCompare] = useState<string[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [directoryCompanies, setDirectoryCompanies] = useState<Company[]>([]);
  const [directoryTotal, setDirectoryTotal] = useState(0);
  const [companyQuery, setCompanyQuery] = useState('');
  const [companySearch, setCompanySearch] = useState('');
  const [directoryLoading, setDirectoryLoading] = useState(false);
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
  const [boardFacets, setBoardFacets] = useState<any>(null);
  const [boardLoading, setBoardLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [totalOpen, setTotalOpen] = useState(0);
  // Unfiltered platform totals from /api/jobs `stats` (hero counters);
  // null until the first response lands, so the hero shows '—', never a
  // page-size or hard-coded number.
  const [boardStats, setBoardStats] = useState<{ openJobs: number; companies: number; sources: number } | null>(null);
  const [categoryLimit, setCategoryLimit] = useState(12);
  const [companyLimit, setCompanyLimit] = useState(12);
  const PAGE_SIZE = 12;
  const boardSeq = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  // Email deep links: /?verify_token=… confirms the address on load,
  // /?reset_token=… opens the reset form. Tokens are stripped from the URL
  // immediately so they do not linger in history or get shared by accident.
  const [deepLink, setDeepLink] = useState({ verify: '', reset: '' });
  const [view, setView] = useState<View>(initialJobId ? 'job' : initialCompanyId ? 'company' : 'jobs');
  const [authNotice, setAuthNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [resendMsg, setResendMsg] = useState('');
  const [resendBusy, setResendBusy] = useState(false);
  const deepLinkHandled = useRef(false);
  const [selectedJob, setSelectedJob] = useState<string | null>(initialJobId || null);
  const [detailJob, setDetailJob] = useState<Job | null>(null);
  const [companyJobs, setCompanyJobs] = useState<Job[]>([]);
  const [compareJobsData, setCompareJobsData] = useState<Job[]>([]);
  const [listing, setListing] = useState<'jobs' | 'freelance'>('jobs');
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const DEFAULT_FILTERS = {
    query: '', category: 'All', location: '', type: 'All', workMode: '', source: '',
    company: '', level: '', language: '', postedWithin: '', skills: [] as string[],
    country: '', city: '', region: '', subcategory: '',
    minSalary: 0, maxSalary: 0, hasSalary: false, minMatch: 0, sort: 'newest',
  };
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  // Any filter change restarts paging at page 1.
  const updateFilters = (patch: Partial<typeof DEFAULT_FILTERS>) => {
    setFilters((f) => ({ ...f, ...patch })); setPage(1);
  };
  const clearFilters = () => { setFilters(DEFAULT_FILTERS); setPage(1); };
  const [savedSearches, setSavedSearches] = useState<any[]>([]);
  function persistSearches(next: any[]) {
    setSavedSearches(next);
    try { localStorage.setItem('hireloom-saved-searches', JSON.stringify(next)); } catch { /* ignore */ }
  }
  // Hydration-safe restore: server HTML is Arabic/guest; saved session,
  // language, compare picks and email deep links load after mount.
  useEffect(() => {
    setSession(loadSession());
    setLang(loadLang());
    setCompare(loadCompare());
    try { setSavedSearches(JSON.parse(localStorage.getItem('hireloom-saved-searches') || '[]')); } catch { /* ignore */ }
    try {
      const params = new URLSearchParams(window.location.search);
      const verify = params.get('verify_token') || '';
      const reset = params.get('reset_token') || '';
      const q = params.get('q') || '';
      if (verify || reset) setDeepLink({ verify, reset });
      if (reset) setView('auth');
      if (q) setFilters((f) => ({ ...f, query: q }));
    } catch { /* ignore */ }
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sessionRef = useRef(session);
  sessionRef.current = session;

  const user = session?.user || null;
  const role: Role | 'guest' = user?.role || 'guest';
  const skills = user?.skills || [];

  useEffect(() => {
    if (!hydrated) return;
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  }, [session, hydrated]);
  useEffect(() => { if (hydrated) localStorage.setItem(COMPARE_KEY, JSON.stringify(compare)); }, [compare, hydrated]);
  useEffect(() => { if (hydrated) applyLang(lang); }, [lang, hydrated]);
  // Behaviour events (opt-out aware server-side) power recommendations.
  function track(type: string, payload: any = {}) {
    const tok = sessionRef.current?.token;
    if (!tok) return;
    apiFetch('/api/events', tok, { method: 'POST', body: { type, ...payload } })
      .then(() => apiFetch('/api/events', tok))
      .then((d) => { setUserEvents(d.events || []); setTrackingEnabled(d.trackingEnabled !== false); })
      .catch(() => {});
  }
  useEffect(() => {
    if (!session?.token) { setUserEvents([]); return; }
    apiFetch('/api/events', session.token)
      .then((d) => { setUserEvents(d.events || []); setTrackingEnabled(d.trackingEnabled !== false); })
      .catch(() => {});
  }, [session?.token]);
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
        apiFetch('/api/jobs?status=open&limit=100&facets=0', token),
        apiFetch('/api/companies?limit=60', token),
      ]);
      setJobs(jobsData.jobs); setCompanies(companiesData.companies);
      setDirectoryCompanies(companiesData.companies);
      setDirectoryTotal(Number(companiesData.total || companiesData.companies.length));
      setTotalOpen(Number(jobsData.total || 0));
      if (jobsData.stats) setBoardStats(jobsData.stats);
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
  useEffect(() => { if (initialCompanyId) openCompany(initialCompanyId); }, []); // eslint-disable-line react-hooks/exhaustive-deps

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
  }, [deepLink]);

  useEffect(() => {
    const seq = ++boardSeq.current;
    setBoardLoading(true);
    const t = setTimeout(async () => {
      // All filtering/sorting/paging is server-side; one page + facets.
      const params = new URLSearchParams({
        status: 'open', listing, limit: String(PAGE_SIZE), offset: String((page - 1) * PAGE_SIZE),
      });
      if (filters.query.trim()) params.set('q', filters.query.trim());
      if (filters.category !== 'All') params.set('category', filters.category);
      if (filters.location.trim()) params.set('location', filters.location.trim());
      if (filters.country) params.set('country', filters.country);
      if (filters.city) params.set('cityName', filters.city);
      if (filters.region) params.set('region', filters.region);
      if (filters.subcategory) params.set('subcategory', filters.subcategory);
      if (filters.type !== 'All') params.set('type', filters.type);
      if (filters.workMode) params.set('workMode', filters.workMode);
      if (filters.source) params.set('source', filters.source);
      if (filters.company.trim()) params.set('company', filters.company.trim());
      if (filters.level) params.set('level', filters.level);
      if (filters.language) params.set('language', filters.language);
      if (filters.postedWithin) params.set('postedWithin', filters.postedWithin);
      if (filters.skills.length) params.set('skills', filters.skills.join(','));
      const lo = Math.min(filters.minSalary || Infinity, filters.maxSalary || Infinity);
      const hi = Math.max(filters.minSalary || 0, filters.maxSalary || 0);
      if (Number.isFinite(lo) && lo > 0) params.set('minSalary', String(lo));
      if (hi > 0 && filters.maxSalary) params.set('maxSalary', String(hi));
      if (filters.hasSalary) params.set('hasSalary', 'true');
      if (filters.minMatch && skills.length) params.set('minMatch', String(filters.minMatch));
      params.set('sort', filters.sort);
      try {
        const data = await apiFetch(`/api/jobs?${params}`, sessionRef.current?.token || null);
        if (boardSeq.current !== seq) return;
        setBoardJobs(data.jobs); setBoardTotal(data.total); setBoardFacets(data.facets || null);
        if (data.stats) setBoardStats(data.stats); // unfiltered, safe under any filter
      } catch { if (boardSeq.current === seq) { setBoardJobs(null); } }
      finally { if (boardSeq.current === seq) setBoardLoading(false); }
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, page, listing, session?.token]);

  // Server page is authoritative; the local fallback only covers a failed
  // board request, filtering the already-loaded jobs client-side.
  const visible = boardJobs ?? sortJobs(
    filterJobs(jobs, { query: filters.query, category: filters.category, location: filters.location,
      type: filters.type, remoteOnly: filters.workMode === 'remote',
      minSalary: filters.minSalary, minMatch: filters.minMatch, skills }),
    filters.sort, skills);
  const facetCount = (list: any[] | undefined, value: string) =>
    list?.find((x) => x.value === value)?.count;
  const fmt = (n: number) => n.toLocaleString('en-US'); // Western numerals in both languages
  // Browse sections: facet categories (counts exclude the category filter
  // itself) and companies, both sorted by open roles descending, capped
  // with a show-more step. The selected category stays visible past the cap.
  const categoryFacets: { value: string; count?: number }[] = boardFacets?.categories?.length
    ? [...boardFacets.categories].sort((a: any, b: any) =>
      b.count - a.count || String(a.value).localeCompare(String(b.value)))
    : CATEGORIES.map((c) => ({ value: c }));
  const visibleCategories = categoryFacets.slice(0, categoryLimit);
  if (filters.category !== 'All'
    && !visibleCategories.some((x) => x.value === filters.category)) {
    const selected = categoryFacets.find((x) => x.value === filters.category);
    if (selected) visibleCategories.push(selected);
  }
  const sortedCompanies = [...companies].sort((a, b) =>
    (b.openRoles || 0) - (a.openRoles || 0) || a.name.localeCompare(b.name));
  const visibleCompanies = sortedCompanies.slice(0, companyLimit);
  const heroStats = {
    openJobs: boardStats?.openJobs ?? (totalOpen || null),
    companies: boardStats?.companies ?? (companies.length || null),
    sources: boardStats?.sources ?? null,
  };
  const activeFilterCount = [
    filters.query.trim(), filters.category !== 'All', filters.location.trim(),
    filters.type !== 'All', filters.workMode, filters.source, filters.company.trim(),
    filters.level, filters.language, filters.postedWithin, filters.skills.length,
    filters.country, filters.city, filters.region, filters.subcategory,
    filters.minSalary, filters.maxSalary, filters.hasSalary, filters.minMatch,
  ].filter(Boolean).length;
  const pages = Math.max(1, Math.ceil(boardTotal / PAGE_SIZE));
  const job = detailJob?.id === selectedJob ? detailJob : (boardJobs || []).find((j) => j.id === selectedJob) || jobs.find((j) => j.id === selectedJob) || savedJobs.find((j) => j.id === selectedJob) || companyJobs.find((j) => j.id === selectedJob) || null;
  const company = [...companies, ...directoryCompanies, ...followedCompanies]
    .find((c) => c.id === selectedCompany) || null;
  const myApplications = role === 'seeker' ? applications : [];
  const appliedIds = new Set(myApplications.filter((a) => !isWithdrawn(a)).map((a) => a.jobId));
  const withdrawnIds = new Set(myApplications.filter((a) => isWithdrawn(a) && !appliedIds.has(a.jobId)).map((a) => a.jobId));

  const compareIds = [...new Set(compare)].slice(0, COMPARE_MAX);
  const allKnownJobs = [...(boardJobs || []), ...jobs, ...savedJobs, ...companyJobs, ...compareJobsData, ...(detailJob ? [detailJob] : [])];
  const compareSelected = compareIds.map((id) => allKnownJobs.find((j) => j.id === id)!).filter(Boolean);
  const recommendations = user ? recommendJobs(jobs, { skills, location: user.location, appliedJobIds: [...appliedIds] }, userEvents, followedCompanies.map((c) => c.id), 6) : [];
  // Detail/compare/company jobs are fetched by id/companyId directly —
  // never limited to the first board page.
  useEffect(() => {
    if (!selectedJob) { setDetailJob(null); return; }
    let live = true;
    apiFetch(`/api/jobs?id=${encodeURIComponent(selectedJob)}`, sessionRef.current?.token || null)
      .then((d) => { if (live && d.job) setDetailJob(d.job); }).catch(() => {});
    return () => { live = false; };
  }, [selectedJob, session?.token]);
  useEffect(() => {
    if (!compare.length) { setCompareJobsData([]); return; }
    let live = true;
    apiFetch(`/api/jobs?ids=${compare.map(encodeURIComponent).join(',')}`, sessionRef.current?.token || null)
      .then((d) => { if (live) setCompareJobsData(d.jobs || []); }).catch(() => {});
    return () => { live = false; };
  }, [compare.join(','), session?.token]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (v: View) => { setView(v); window.scrollTo({ top: 0 }); };
  const pushPath = (path: string) => { try { if (window.location.pathname !== path) window.history.pushState(null, '', path); } catch { /* ignore */ } };
  const openJob = (id: string) => { setSelectedJob(id); pushPath(`/jobs/${encodeURIComponent(id)}`); go('job'); };
  useEffect(() => {
    const onPop = () => {
      const m = window.location.pathname.match(/^\/(jobs|companies)\/(.+)$/);
      if (m?.[1] === 'jobs') { setSelectedJob(decodeURIComponent(m[2])); setView('job'); }
      else if (m?.[1] === 'companies') { setSelectedCompany(decodeURIComponent(m[2])); setView('company'); }
      else setView('jobs');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  async function loadCompanyDirectory(query = companySearch, append = false) {
    setDirectoryLoading(true);
    try {
      const params = new URLSearchParams({ limit: '60',
        offset: String(append ? directoryCompanies.length : 0) });
      if (query.trim()) params.set('q', query.trim());
      const data = await apiFetch(`/api/companies?${params}`, sessionRef.current?.token || null);
      setDirectoryCompanies((prev) => append
        ? [...prev, ...data.companies.filter((c: Company) => !prev.some((x) => x.id === c.id))]
        : data.companies);
      setDirectoryTotal(Number(data.total || 0));
      setCompanySearch(query);
    } catch (e: any) { setToast(e.message); }
    finally { setDirectoryLoading(false); }
  }
  async function openCompany(id: string) {
    if (![...companies, ...directoryCompanies, ...followedCompanies].some((c) => c.id === id)) {
      try {
        const data = await apiFetch(`/api/companies?id=${encodeURIComponent(id)}`,
          sessionRef.current?.token || null);
        if (data.company) setDirectoryCompanies((prev) => [...prev, data.company]);
      } catch { /* job card still opens; company page needs the record */ }
    }
    setSelectedCompany(id); pushPath(`/companies/${encodeURIComponent(id)}`); go('company');
    try {
      const data = await apiFetch(`/api/jobs?status=open&listing=all&companyId=${encodeURIComponent(id)}&limit=100&facets=0`,
        sessionRef.current?.token || null);
      setCompanyJobs(data.jobs || []);
    } catch { setCompanyJobs([]); }
  }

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
      track(data.saved.includes(id) ? 'save' : 'unsave', { jobId: id });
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
      const patchCompany = (prev: Company[]) => prev.map((x) => (x.id === c.id
        ? { ...x, followers: data.company.followers, following: data.company.following } : x));
      setCompanies(patchCompany); setDirectoryCompanies(patchCompany);
      track(data.company.following ? 'follow' : 'unfollow', { companyId: c.id });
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
      track('apply', { jobId });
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
    changePassword: async (payload: any) => {
      try {
        const data = await apiFetch('/api/auth/change-password', token(), { method: 'POST', body: payload });
        setSession({ token: data.token, user: data.user });
        sessionRef.current = { token: data.token, user: data.user };
        setToast('Password changed. Every other session has been signed out.');
        return null;
      } catch (e: any) { return e.message; }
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
    if (n.jobId) { openJob(n.jobId); }
  }

  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      <header className="topbar">
        <button className="brand" onClick={() => go('jobs')} aria-label="وظيفتك | Waziftak home">
          <span className="brand-mark" aria-hidden="true">و</span>
          <span>{t.brandName}<em>{t.brandTag}</em></span>
        </button>
        <nav aria-label="Main navigation">
          <button className={view === 'jobs' || view === 'job' ? 'nav on' : 'nav'} onClick={() => go('jobs')}>{t.jobs}</button>
          <button className={view === 'companies' || view === 'company' ? 'nav on' : 'nav'} onClick={() => go('companies')}>{t.companies}</button>
          {compareIds.length > 0 && <button className="nav" onClick={goCompare} aria-label={`Compare ${compareIds.length} selected jobs side by side`}>Compare ({compareIds.length}/{COMPARE_MAX})</button>}
          {user && <button className={view === 'dashboard' ? 'nav on' : 'nav'} onClick={() => go('dashboard')}>{t.dashboard} <span className="role-chip">{role}</span></button>}
        </nav>
        <div className="top-actions">
          <button className="btn ghost lang-toggle" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')} aria-label="Switch language / تبديل اللغة">{lang === 'ar' ? 'English' : 'العربية'}</button>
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
              <button className="btn ghost" onClick={signOut}>{t.signOut}</button>
            </>
          ) : (
            <button className="btn solid" onClick={() => go('auth')}>{t.signIn}</button>
          )}
        </div>
      </header>

      {loadError && (
        <div className="live-strip error" role="alert">
          {loadError} <button className="link" onClick={refresh}>Retry</button>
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
          <span>Please verify your email address ({user.email}) — check your inbox for the verification link. You can keep using Waziftak (وظيفتك) meanwhile.</span>
          <button className="btn ghost" onClick={resendVerification} disabled={resendBusy}>
            {resendBusy ? 'Sending…' : 'Resend verification email'}
          </button>
          {resendMsg && <span aria-live="polite">{resendMsg}</span>}
        </div>
      )}

      <main id="main">
        {loading && jobs.length === 0 && view !== 'docs' && (
          <section className="board" aria-busy="true">
            <p className="sr-only" role="status">{lang === 'ar' ? 'جارٍ تحميل الوظائف الحية…' : 'Loading live jobs…'}</p>
            <div className="skeleton-grid" aria-hidden="true">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="skeleton"><i /><i /><i /><i /></div>
              ))}
            </div>
          </section>
        )}

        {view === 'jobs' && (
          <>
            <section className="hero">
              <div className="hero-copy">
                <p className="kicker">{t.kicker}</p>
                <h1>{t.heroTitleA}<br /><span className="hl">{t.heroTitleB}</span></h1>
                <p className="lede">{t.heroLede}</p>
                <form className="hero-search" role="search" onSubmit={(e) => {
                  e.preventDefault();
                  document.getElementById('latest-jobs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}>
                  <label className="sr-only" htmlFor="hero-q">{t.searchLabel}</label>
                  <input id="hero-q" type="search" placeholder={t.searchPlaceholder}
                    value={filters.query}
                    onChange={(e) => updateFilters({ query: e.target.value })} />
                  <button type="submit" className="btn">{lang === 'ar' ? 'ابحث' : 'Search'}</button>
                </form>
                <div className="hero-quick" aria-label={t.quickPlaces}>
                  {([['egypt', t.regionEgypt], ['gulf', t.regionGulf],
                    ['remote-global', t.regionRemote], ['europe', t.regionEurope]] as const).map(([v, label]) => (
                    <button type="button" key={v} aria-pressed={filters.region === v}
                      className={filters.region === v ? 'on' : ''}
                      onClick={() => {
                        updateFilters({ region: filters.region === v ? '' : v });
                        document.getElementById('latest-jobs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}>{label}</button>
                  ))}
                </div>
                <div className="hero-stats" aria-label={t.platformStats}>
                  <div><strong>{heroStats.openJobs !== null ? fmt(heroStats.openJobs) : '—'}</strong><span>{t.openRoles}</span></div>
                  <div><strong>{heroStats.companies !== null ? fmt(heroStats.companies) : '—'}</strong><span>{t.companiesCount}</span></div>
                  <div><strong>{heroStats.sources !== null ? fmt(heroStats.sources) : '—'}</strong><span>{t.sources}</span></div>
                </div>
                <div className="developer-card">
                  <span className="developer-avatar" aria-hidden="true">إ</span>
                  <span className="developer-text">
                    <strong lang="ar">تطوير: إسلام أبو حمر</strong>
                    <span lang="en">Developed by Eslam Abuhamer</span>
                  </span>
                  <a className="developer-github" href="https://github.com/eslamabohamer" target="_blank" rel="noreferrer" aria-label="GitHub — Eslam Abuhamer">GitHub ↗</a>
                </div>
              </div>
              <div className="hero-card" aria-hidden="true">
                <div className="ticket">
                  <span className="ticket-tag">{t.ticketMatch}</span>
                  <h3>Senior React Engineer</h3>
                  <p>Northwind Labs · {t.remote}</p>
                  <p className="ticket-salary" dir="ltr">$4,500–$6,500/mo</p>
                  <div className="stage-dots"><i className="done" /><i className="done" /><i className="done" /><i /><i /></div>
                  <p className="ticket-stage">{t.ticketStage}</p>
                </div>
                <div className="sticker s1">{t.stickerNoVoid}</div>
                <div className="sticker s2">{t.stickerAlerts}</div>
              </div>
            </section>

            {user && recommendations.length > 0 && (
              <section className="board home-section" aria-label={t.recommended}>
                <div className="section-head"><div>
                  <h2 className="section-title">{t.recommended}</h2>
                  <p className="section-sub">{t.recommendedHint}</p>
                </div></div>
                <div className="grid">
                  {recommendations.map(({ job: j, reasons }: any) => (
                    <div key={j.id} className="rec-wrap">
                      <JobCard job={j} companies={companies} skills={skills} saved={savedIds.includes(j.id)} applied={appliedIds.has(j.id)} withdrawn={withdrawnIds.has(j.id)}
                        onOpen={() => { openJob(j.id); track('view', { jobId: j.id, meta: { salaryMin: j.salaryMin, salaryMax: j.salaryMax } }); }}
                        onSave={() => toggleSave(j.id)} compared={compareIds.includes(j.id)} onCompare={() => toggleCompareJob(j)} t={t} lang={lang} />
                      <p className="rec-reasons"><strong>{t.whyRecommended}</strong> {reasons.map((r: any) => r[lang]).join(' · ')}</p>
                      <button className="link" onClick={() => track('dismiss', { jobId: j.id })}>{t.dismiss}</button>
                    </div>
                  ))}
                </div>
              </section>
            )}
            <section className="board latest-board" id="latest-jobs" aria-label="Job listings">
              <div className="tabs listing-tabs" role="tablist" aria-label={lang === 'ar' ? 'نوع الإعلانات' : 'Listing type'}>
                <button role="tab" aria-selected={listing === 'jobs'} className={listing === 'jobs' ? 'tab on' : 'tab'}
                  onClick={() => { setListing('jobs'); setPage(1); }}>{lang === 'ar' ? 'الوظائف' : 'Jobs'}</button>
                <button role="tab" aria-selected={listing === 'freelance'} className={listing === 'freelance' ? 'tab on' : 'tab'}
                  onClick={() => { setListing('freelance'); setPage(1); }}>{lang === 'ar' ? 'فريلانس — طلبات خدمات' : 'Freelance requests'}</button>
              </div>
              <div className="section-head"><div>
                <h2 className="section-title">{listing === 'freelance' ? (lang === 'ar' ? 'طلبات فريلانس من خمسات ومستقل' : 'Freelance requests') : t.latest}</h2>
                <p className="section-sub">{lang === 'ar'
                  ? 'فلتر بالمكان والدولة والمدينة والتصنيف والمهارات والراتب والمصدر — كل الفلاتر خادمية وبأعدادها.'
                  : 'Filter by place, country, city, category, skills, salary and source — all server-side with counts.'}</p>
              </div></div>
              <div className="filters-head">
                <button type="button" className="btn ghost filters-toggle" aria-expanded={filtersOpen}
                  aria-controls="job-filters" onClick={() => setFiltersOpen((v) => !v)}>
                  {t.filters}{activeFilterCount ? ` · ${t.activeFilters(activeFilterCount)}` : ''} {filtersOpen ? '▴' : '▾'}
                </button>
                <p className="count" role="status" aria-live="polite">
                  {boardLoading ? t.searching : t.jobsFound(boardTotal)}
                  {activeFilterCount > 0 && (
                    <> · <button type="button" className="link" onClick={clearFilters}>{t.clearAll}</button></>
                  )}
                </p>
              </div>
              <form id="job-filters" className={`filters${filtersOpen ? ' open' : ''}`}
                onSubmit={(e) => e.preventDefault()} aria-label={t.filters}>
                <div className="f grow">
                  <label htmlFor="q">{t.searchLabel}</label>
                  <input id="q" type="search" placeholder={t.searchPlaceholder} value={filters.query}
                    onChange={(e) => { updateFilters({ query: e.target.value }); if (e.target.value.trim().length >= 3) track('search', { query: e.target.value.trim() }); }} />
                </div>
                <div className="filter-group-title">{t.placeGroup}</div>
                <fieldset className="f chip-group wide">
                  <legend>{t.quickPlaces}</legend>
                  <div className="chips category-chips">
                    {([['egypt', t.regionEgypt], ['gulf', t.regionGulf],
                      ['remote-global', t.regionRemote], ['europe', t.regionEurope],
                      ['asia', t.regionAsia], ['americas', t.regionAmericas]] as const).map(([v, label]) => (
                      <button type="button" key={v} aria-pressed={filters.region === v}
                        className={filters.region === v ? 'chip-btn on' : 'chip-btn'}
                        onClick={() => updateFilters({ region: filters.region === v ? '' : v })}>
                        {label}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <div className="f">
                  <label htmlFor="country">{t.country}</label>
                  <select id="country" value={filters.country}
                    onChange={(e) => updateFilters({ country: e.target.value, city: '' })}>
                    <option value="">{t.allCountries}</option>
                    {(boardFacets?.countries || []).map((x: any) => (
                      <option key={x.value} value={x.value}>{x.value} ({fmt(x.count)})</option>
                    ))}
                  </select>
                </div>
                <div className="f">
                  <label htmlFor="city">{t.city}</label>
                  <select id="city" value={filters.city}
                    onChange={(e) => updateFilters({ city: e.target.value })}>
                    <option value="">{t.allCities}</option>
                    {(boardFacets?.cities || []).map((x: any) => (
                      <option key={x.value} value={x.value}>{x.value} ({fmt(x.count)})</option>
                    ))}
                  </select>
                </div>
                <div className="filter-group-title">{t.jobGroup}</div>
                <div className="f">
                  <label htmlFor="cat">{t.category}</label>
                  <select id="cat" value={filters.category} onChange={(e) => updateFilters({ category: e.target.value })}>
                    <option value="All">{t.all}</option>
                    {(boardFacets?.categories?.length
                      ? boardFacets.categories : CATEGORIES.map((c) => ({ value: c }))).map((x: any) => (
                      <option key={x.value} value={x.value}>{categoryLabel(x.value, lang)}{x.count !== undefined ? ` (${fmt(x.count)})` : ''}</option>
                    ))}
                  </select>
                </div>
                <fieldset className="f chip-group wide">
                  <legend>{t.subcategory}</legend>
                  <div className="chips category-chips">
                    {(boardFacets?.subcategories || []).slice(0, 14).map((x: any) => (
                      <button type="button" key={x.value} aria-pressed={filters.subcategory === x.value}
                        className={filters.subcategory === x.value ? 'chip-btn on' : 'chip-btn'}
                        onClick={() => updateFilters({ subcategory: filters.subcategory === x.value ? '' : x.value })}>
                        {x.value} · {fmt(x.count)}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <div className="f">
                  <label htmlFor="src">{t.source}</label>
                  <select id="src" value={filters.source} onChange={(e) => updateFilters({ source: e.target.value })}>
                    <option value="">{t.allSources}</option>
                    {(boardFacets?.sources || []).map((x: any) => (
                      <option key={x.value} value={x.value}>
                        {x.value === 'hireloom' ? 'وظيفتك | Waziftak' : sourceLabel(x.value)} ({fmt(x.count)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="f">
                  <label htmlFor="company-q">{t.company}</label>
                  <input id="company-q" type="search" list="company-options" placeholder={t.companyPlaceholder}
                    value={filters.company} onChange={(e) => updateFilters({ company: e.target.value })} />
                  <datalist id="company-options">
                    {(boardFacets?.companies || []).map((x: any) => (
                      <option key={x.value} value={x.value} label={`${fmt(x.count)}`} />
                    ))}
                  </datalist>
                </div>
                <div className="f">
                  <label htmlFor="loc">{t.location}</label>
                  <input id="loc" type="search" list="location-options" placeholder={t.locationPlaceholder}
                    value={filters.location} onChange={(e) => updateFilters({ location: e.target.value })} />
                  <datalist id="location-options">
                    {(boardFacets?.locations || []).map((x: any) => (
                      <option key={x.value} value={x.value} label={`${fmt(x.count)}`} />
                    ))}
                  </datalist>
                </div>
                <div className="f">
                  <label htmlFor="type">{t.type}</label>
                  <select id="type" value={filters.type} onChange={(e) => updateFilters({ type: e.target.value })}>
                    <option value="All">{t.all}</option>
                    {(boardFacets?.types?.length
                      ? boardFacets.types : TYPES.map((c) => ({ value: c }))).map((x: any) => (
                      <option key={x.value} value={x.value}>{x.value}{x.count !== undefined ? ` (${fmt(x.count)})` : ''}</option>
                    ))}
                  </select>
                </div>
                <fieldset className="f chip-group">
                  <legend>{t.workMode}</legend>
                  <div className="chips category-chips">
                    {([['remote', t.remote], ['hybrid', t.hybrid], ['onsite', t.onsite]] as const).map(([v, label]) => {
                      const n = facetCount(boardFacets?.workModes, v);
                      return (
                        <button type="button" key={v} aria-pressed={filters.workMode === v}
                          className={filters.workMode === v ? 'chip-btn on' : 'chip-btn'}
                          onClick={() => updateFilters({ workMode: filters.workMode === v ? '' : v })}>
                          {label}{n !== undefined ? ` · ${fmt(n)}` : ''}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
                <fieldset className="f chip-group">
                  <legend>{t.level}</legend>
                  <div className="chips category-chips">
                    {([['intern', t.intern], ['junior', t.junior], ['mid', t.mid],
                      ['senior', t.senior], ['lead', t.lead], ['manager', t.manager]] as const).map(([v, label]) => {
                      const n = facetCount(boardFacets?.levels, v);
                      return (
                        <button type="button" key={v} aria-pressed={filters.level === v}
                          className={filters.level === v ? 'chip-btn on' : 'chip-btn'}
                          onClick={() => updateFilters({ level: filters.level === v ? '' : v })}>
                          {label}{n !== undefined ? ` · ${fmt(n)}` : ''}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
                <fieldset className="f chip-group">
                  <legend>{t.postedWithin}</legend>
                  <div className="chips category-chips">
                    {([['today', t.today], ['week', t.pastWeek], ['month', t.pastMonth]] as const).map(([v, label]) => {
                      const n = facetCount(boardFacets?.postedWithin, v);
                      return (
                        <button type="button" key={v} aria-pressed={filters.postedWithin === v}
                          className={filters.postedWithin === v ? 'chip-btn on' : 'chip-btn'}
                          onClick={() => updateFilters({ postedWithin: filters.postedWithin === v ? '' : v })}>
                          {label}{n !== undefined ? ` · ${fmt(n)}` : ''}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
                <fieldset className="f chip-group">
                  <legend>{t.language}</legend>
                  <div className="chips category-chips">
                    {([['ar', t.langAr], ['en', t.langEn]] as const).map(([v, label]) => {
                      const n = facetCount(boardFacets?.languages, v);
                      return (
                        <button type="button" key={v} aria-pressed={filters.language === v}
                          className={filters.language === v ? 'chip-btn on' : 'chip-btn'}
                          onClick={() => updateFilters({ language: filters.language === v ? '' : v })}>
                          {label}{n !== undefined ? ` · ${fmt(n)}` : ''}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
                <fieldset className="f chip-group wide">
                  <legend>{t.skills}</legend>
                  <div className="chips category-chips">
                    {[...new Map([
                      ...(boardFacets?.skills || []).slice(0, 18),
                      ...filters.skills.map((v) => ({ value: v, count: facetCount(boardFacets?.skills, v) })),
                    ].map((x: any) => [x.value.toLowerCase(), x])).values()].map((x: any) => {
                      const on = filters.skills.some((s) => s.toLowerCase() === x.value.toLowerCase());
                      return (
                        <button type="button" key={x.value} aria-pressed={on}
                          className={on ? 'chip-btn on' : 'chip-btn'}
                          onClick={() => updateFilters({
                            skills: on
                              ? filters.skills.filter((s) => s.toLowerCase() !== x.value.toLowerCase())
                              : [...filters.skills, x.value],
                          })}>
                          {x.value}{x.count !== undefined ? ` · ${fmt(x.count)}` : ''}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
                <div className="f">
                  <label htmlFor="sal-min">{t.minSalary}</label>
                  <input id="sal-min" type="number" min={0} step={500} inputMode="numeric"
                    value={filters.minSalary || ''} placeholder="0"
                    onChange={(e) => updateFilters({ minSalary: Math.max(0, Number(e.target.value) || 0) })} />
                </div>
                <div className="f">
                  <label htmlFor="sal-max">{t.maxSalary}</label>
                  <input id="sal-max" type="number" min={0} step={500} inputMode="numeric"
                    value={filters.maxSalary || ''} placeholder="∞"
                    onChange={(e) => updateFilters({ maxSalary: Math.max(0, Number(e.target.value) || 0) })} />
                </div>
                <label className="check">
                  <input type="checkbox" checked={filters.hasSalary}
                    onChange={(e) => updateFilters({ hasSalary: e.target.checked })} /> {t.hasSalary}
                  {facetCount(boardFacets?.currencies, 'USD') !== undefined
                    ? ` · ${fmt(facetCount(boardFacets?.currencies, 'USD')!)}` : ''}
                </label>
                <div className="f">
                  <label htmlFor="match">{t.minMatch}</label>
                  <select id="match" value={filters.minMatch} disabled={!skills.length}
                    onChange={(e) => updateFilters({ minMatch: Number(e.target.value) })}>
                    <option value={0}>{t.all}</option><option value={50}>50%+</option>
                    <option value={75}>75%+</option><option value={100}>100%</option>
                  </select>
                </div>
                <div className="f">
                  <label htmlFor="sort">{t.sort}</label>
                  <select id="sort" value={filters.sort} onChange={(e) => updateFilters({ sort: e.target.value })}>
                    <option value="newest">{t.newest}</option>
                    <option value="salary_desc">{t.highestSalary}</option>
                    <option value="match">{t.bestMatch}</option>
                    <option value="applicants">{t.fewestApplicants}</option>
                  </select>
                </div>
                {filters.minSalary && filters.maxSalary && filters.minSalary > filters.maxSalary
                  ? <p className="hint salary-hint" role="note">{t.salaryOrderHint}</p> : null}
                <div className="filter-actions">
                  <button type="button" className="btn ghost" onClick={clearFilters}>{t.clearAll}</button>
                  <button type="button" className="btn ghost" onClick={() => {
                    const label = [filters.query, filters.category !== 'All' ? filters.category : '',
                      filters.location, filters.company, filters.workMode, filters.source,
                      filters.level, ...filters.skills].filter(Boolean).join(' · ')
                      || (lang === 'ar' ? 'كل الوظائف' : 'All jobs');
                    persistSearches([{ label, filters }, ...savedSearches.filter((x) => x.label !== label)].slice(0, 8));
                    setToast(lang === 'ar' ? 'تم حفظ البحث — هتلاقيه تحت الفلاتر.' : 'Search saved — find it under the filters.');
                  }}>{t.saveSearch}</button>
                </div>
              </form>
              {savedSearches.length > 0 && (
                <div className="chips category-chips" aria-label={lang === 'ar' ? 'عمليات بحث محفوظة' : 'Saved searches'}>
                  {savedSearches.map((x) => (
                    <span key={x.label} className="chip-btn">
                      <button className="link" onClick={() => {
                        const f = { ...DEFAULT_FILTERS, ...x.filters };
                        if ((x.filters as any)?.remoteOnly && !f.workMode) f.workMode = 'remote';
                        if (f.location === 'All') f.location = '';
                        if (f.sort === 'salary') f.sort = 'salary_desc';
                        setFilters(f); setPage(1);
                      }}>{x.label}</button>
                      {' '}<button className="link" aria-label={`Delete saved search ${x.label}`}
                        onClick={() => persistSearches(savedSearches.filter((y) => y.label !== x.label))}>✕</button>
                    </span>
                  ))}
                </div>
              )}

              <p className="count">{role === 'seeker' ? (lang === 'ar' ? 'درجات التطابق تستخدم مهارات ملفك · ' : 'Match scores use your profile skills · ') : ''}{lang === 'ar' ? `اضغط «⇄ مقارنة» على ${COMPARE_MAX} وظائف كحد أقصى لعرضها جنبًا إلى جنب` : `tap “⇄ Compare” on up to ${COMPARE_MAX} jobs to see them side by side`}</p>
              {compareSelected.length > 0 && (
                <CompareSection selected={compareSelected} skills={role === 'seeker' ? skills : []} signedInSeeker={role === 'seeker'}
                  onRemove={toggleCompareJob} lang={lang} onClear={() => { setCompare([]); setToast('Comparison cleared.'); }}
                  onOpen={openJob} />
              )}
              {!loading && !boardLoading && visible.length === 0 && <div className="empty"><h2>{t.noJobs}</h2><p>{t.noJobsHint}</p></div>}
              <div className="grid">
                {visible.map((j) => (
                  <JobCard key={j.id} job={j} companies={companies} skills={skills} saved={savedIds.includes(j.id)} applied={appliedIds.has(j.id)} withdrawn={withdrawnIds.has(j.id)}
                    onOpen={() => { openJob(j.id); track('view', { jobId: j.id, meta: { salaryMin: j.salaryMin, salaryMax: j.salaryMax } }); }} onSave={() => toggleSave(j.id)}
                    compared={compareIds.includes(j.id)} onCompare={() => toggleCompareJob(j)} t={t} lang={lang} />
                ))}
              </div>
              {boardJobs && pages > 1 && (
                <nav className="pagination" aria-label={t.pageOf(page, pages)}>
                  <button type="button" className="btn ghost" disabled={page <= 1 || boardLoading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}>{t.prevPage}</button>
                  {[...new Set([1, page - 1, page, page + 1, pages])]
                    .filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b)
                    .flatMap((p, i, arr) => [
                      ...(i > 0 && p - arr[i - 1] > 1
                        ? [<span key={`gap-${p}`} className="page-gap" aria-hidden="true">…</span>] : []),
                      <button type="button" key={p} aria-current={p === page ? 'page' : undefined}
                        className={p === page ? 'chip-btn on' : 'chip-btn'}
                        disabled={boardLoading} onClick={() => setPage(p)}>{p}</button>,
                    ])}
                  <span className="meta">{t.pageOf(page, pages)}</span>
                  <button type="button" className="btn ghost" disabled={page >= pages || boardLoading}
                    onClick={() => setPage((p) => Math.min(pages, p + 1))}>{t.nextPage}</button>
                </nav>
              )}
            </section>
            <section className="board home-section browse" aria-label={t.categories}>
              <div className="browse-grid">
                <div className="browse-card">
                  <h2 className="section-title">{t.categories}</h2>
                  <p className="browse-hint">{t.categoriesHint}</p>
                  <div className="chips category-chips">
                    {visibleCategories.map(({ value: c, count: n }) => (
                      <button key={c} className={filters.category === c ? 'chip-btn on' : 'chip-btn'}
                        aria-pressed={filters.category === c}
                        aria-label={n !== undefined
                          ? `${categoryLabel(c, lang)} · ${t.openRolesCount(fmt(n))}` : undefined}
                        onClick={() => { updateFilters({ category: filters.category === c ? 'All' : c }); track('filter', { query: c }); }}>
                        {categoryLabel(c, lang)}
                        {n !== undefined && <span className="chip-count">{fmt(n)}</span>}
                      </button>
                    ))}
                  </div>
                  {categoryFacets.length > 12 && (
                    <button type="button" className="btn ghost browse-more"
                      aria-expanded={categoryLimit >= categoryFacets.length}
                      onClick={() => setCategoryLimit((v) =>
                        v >= categoryFacets.length ? 12 : v + 12)}>
                      {categoryLimit >= categoryFacets.length ? t.showLess : t.showMore}
                    </button>
                  )}
                </div>
                <div className="browse-card">
                  <h2 className="section-title">{t.topCompanies}</h2>
                  <p className="browse-hint">{t.companiesHint}</p>
                  <div className="chips category-chips">
                    {visibleCompanies.map((c) => (
                      <button key={c.id} className="chip-btn"
                        aria-label={c.openRoles
                          ? `${c.name} · ${t.openRolesCount(fmt(c.openRoles))}` : c.name}
                        onClick={() => openCompany(c.id)}>
                        <bdi>{c.name}</bdi>
                        {c.openRoles ? <span className="chip-count">{fmt(c.openRoles)}</span> : null}
                      </button>
                    ))}
                  </div>
                  {sortedCompanies.length > 12 && (
                    <button type="button" className="btn ghost browse-more"
                      aria-expanded={companyLimit >= sortedCompanies.length}
                      onClick={() => setCompanyLimit((v) =>
                        v >= sortedCompanies.length ? 12 : v + 24)}>
                      {companyLimit >= sortedCompanies.length ? t.showLess : t.showMore}
                    </button>
                  )}
                </div>
              </div>
            </section>
          </>
        )}

        {view === 'job' && job && (
          <JobDetail key={job.id} job={job} allJobs={jobs} skills={skills} role={role} saved={savedIds.includes(job.id)} applied={appliedIds.has(job.id)} withdrawn={withdrawnIds.has(job.id)}
            savedIds={savedIds} appliedIds={appliedIds} withdrawnIds={withdrawnIds} companies={companies}
            compareIds={compareIds} onToggleCompare={toggleCompareJob} onViewCompare={goCompare}
            onOpenJob={openJob} onToggleSave={toggleSave}
            onBack={() => { pushPath('/'); go('jobs'); }} onSave={() => toggleSave(job.id)} onApply={(cover: string) => apply(job.id, cover)}
            companyFollow={[...companies, ...directoryCompanies, ...followedCompanies].find((c) => c.id === job.companyId) || null} user={user} onToggleFollow={toggleFollow} t={t} lang={lang} onSourceClick={(j: any) => track('source_click', { jobId: j.id, meta: { source: j.source } })}
            onCompany={() => { if (job.companyId) openCompany(job.companyId); }} />
        )}

        {view === 'companies' && (
          <section className="page">
            <h1 className="page-title">{t.companiesTitle}</h1>
            <p className="lede dark">{t.companiesLede}</p>
            <form className="company-directory-search" role="search"
              onSubmit={(e) => { e.preventDefault(); loadCompanyDirectory(companyQuery); }}>
              <div className="f grow">
                <label htmlFor="company-directory-q">{t.companySearchLabel}</label>
                <input id="company-directory-q" type="search" value={companyQuery}
                  placeholder={t.companySearchPlaceholder}
                  onChange={(e) => setCompanyQuery(e.target.value)} />
              </div>
              <button className="btn solid" type="submit" disabled={directoryLoading}>{t.search}</button>
              {(companySearch || companyQuery) && (
                <button className="btn ghost" type="button" disabled={directoryLoading}
                  onClick={() => { setCompanyQuery(''); loadCompanyDirectory(''); }}>{t.clear}</button>
              )}
            </form>
            <p className="count" role="status" aria-live="polite">
              {directoryLoading ? t.searching : t.companiesShowing(directoryCompanies.length, directoryTotal)}
            </p>
            {directoryCompanies.length === 0 && !directoryLoading
              ? <div className="empty"><h2>{t.noCompanies}</h2></div>
              : (
              <div className="grid">
                {directoryCompanies.map((c) => (
                  <article key={c.id} className="company-card">
                    <span className="avatar" style={{ background: c.hue }} aria-hidden="true">{c.name[0]}</span>
                    <h2><bdi>{c.name}</bdi></h2>
                    {c.tagline && <p className="tag">{c.tagline}</p>}
                    {[c.industry, c.size ? `${c.size} ${t.people}` : '', c.hq].filter(Boolean).length > 0 && (
                      <p className="meta">{[c.industry, c.size ? `${c.size} ${t.people}` : '', c.hq].filter(Boolean).join(' · ')}</p>
                    )}
                    <p className="meta"><strong>{t.openRolesCount(fmt(c.openRoles ?? 0))}</strong> · {t.followers(c.followers ?? 0)}
                      {(() => { const mids = jobs.filter((j) => j.companyId === c.id && j.status === 'open' && j.salaryMin).map((j) => ((j.salaryMin || 0) + (j.salaryMax || j.salaryMin || 0)) / 2); const med = mids.length >= 2 ? median(mids) : null; return med ? <> · {t.medianSalary} <strong>${fmt(Math.round(med))}/mo</strong></> : null; })()}</p>
                    <div className="row wrap">
                      <button className="btn solid" onClick={() => openCompany(c.id)}>{t.viewCompany}</button>
                      <FollowButton company={c} user={user} onToggle={toggleFollow} t={t} />
                    </div>
                  </article>
                ))}
              </div>
            )}
            {directoryCompanies.length < directoryTotal && (
              <div className="row company-directory-more">
                <button className="btn ghost" disabled={directoryLoading}
                  onClick={() => loadCompanyDirectory(companySearch, true)}>
                  {directoryLoading ? t.searching : t.loadMoreCompanies}
                </button>
              </div>
            )}
          </section>
        )}

        {view === 'company' && company && (
          <section className="page">
            <button className="btn ghost" onClick={() => { pushPath('/'); go('companies'); }}>{t.allCompanies}</button>
            <div className="company-hero">
              <span className="avatar big" style={{ background: company.hue }} aria-hidden="true">{company.name[0]}</span>
              <div><h1 className="page-title"><bdi>{company.name}</bdi></h1>
              {company.tagline && <p className="tag">{company.tagline}</p>}
              {[company.industry, company.size ? `${company.size} ${t.people}` : '', company.hq].filter(Boolean).length > 0 && (
                <p className="meta">{[company.industry, company.size ? `${company.size} ${t.people}` : '', company.hq].filter(Boolean).join(' · ')}</p>
              )}
              <div className="row wrap follow-row">
                <FollowButton company={company} user={user} onToggle={toggleFollow} t={t} />
                <span className="meta">{t.followers(company.followers ?? 0)} · {user
                  ? (lang === 'ar' ? 'تابعها ليصلك إشعار داخل الموقع عند نشر وظيفة جديدة' : `follow to get an in-app notification when ${company.name} posts a new job`)
                  : (lang === 'ar' ? 'سجّل دخولك لمتابعتها وتلقي تنبيهات الوظائف الجديدة' : `sign in to follow ${company.name} and get new-job alerts`)}</span>
              </div></div>
            </div>
            <p className="about">{company.about}</p>
            <h2>{t.perks}</h2>
            <ul className="chips">{company.perks.map((p) => <li key={p}>{p}</li>)}</ul>
            <h2>{t.openRolesAt(company.name)}</h2>
            <div className="grid">
              {companyJobs.filter((j) => j.status === 'open').map((j) => (
                <JobCard key={j.id} job={j} companies={companies} skills={skills} saved={savedIds.includes(j.id)} applied={appliedIds.has(j.id)} withdrawn={withdrawnIds.has(j.id)}
                  onOpen={() => { openJob(j.id); }} onSave={() => toggleSave(j.id)}
                  compared={compareIds.includes(j.id)} onCompare={() => toggleCompareJob(j)} t={t} lang={lang} />
              ))}
            </div>
          </section>
        )}

        {view === 'auth' && (
          <Auth lang={lang}
            resetToken={deepLink.reset}
            onResetDone={() => setDeepLink((d) => ({ ...d, reset: '' }))}
            onLogin={(email: string, password: string) => authRequest('/api/auth/login', { email, password })}
            onRegister={(payload: any) => authRequest('/api/auth/register', payload)} />
        )}

        {view === 'dashboard' && user && (
          <Dashboard user={user} jobs={jobs} companies={companies} applications={applications}
            savedJobs={savedJobs} savedIds={savedIds} alerts={alerts} adminData={adminData}
            followedCompanies={followedCompanies} onToggleFollow={toggleFollow}
            onOpenCompany={(id: string) => openCompany(id)}
            actions={dashboardActions} setToast={setToast}
            onOpenJob={openJob} toggleSave={toggleSave}
            compareIds={compareIds} onToggleCompare={toggleCompareJob}
            tracking={{ enabled: trackingEnabled, eventsCount: userEvents.length,
              onToggle: async (enabled: boolean) => { try { const d = await apiFetch('/api/events', token(), { method: 'PATCH', body: { trackingEnabled: enabled } }); setTrackingEnabled(d.trackingEnabled); setToast(enabled ? 'Tracking resumed.' : 'Tracking paused — no new activity will be recorded.'); } catch (e: any) { setToast(e.message); } },
              onClear: async () => { try { await apiFetch('/api/events', token(), { method: 'DELETE' }); setUserEvents([]); setToast('Activity history deleted.'); } catch (e: any) { setToast(e.message); } } }} />
        )}
        {view === 'dashboard' && !user && (
          <section className="page"><h1 className="page-title">Please sign in</h1><button className="btn solid" onClick={() => go('auth')}>Go to sign in</button></section>
        )}

        {view === 'docs' && <ApiDocs />}
      </main>

      <section className="about-platform" aria-labelledby="about-platform-heading">
        <h2 id="about-platform-heading">{t.aboutTitle}</h2>
        <p>{t.aboutBody}</p>
      </section>

      <footer>
        <p><strong>وظيفتك | Waziftak</strong> — {t.footerTagline}</p>
        <p className="developer-credit"><span lang="ar">تطوير: إسلام أبو حمر</span> · <span lang="en">Developed by Eslam Abuhamer</span> · <a href="https://github.com/eslamabohamer" target="_blank" rel="noreferrer">github.com/eslamabohamer</a></p>
        <p>{t.footerStored}</p>
      </footer>
      {toast && <div className="toast" role="status" aria-live="polite">{toast}</div>}
    </div>
  );
}

