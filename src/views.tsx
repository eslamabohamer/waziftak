'use client';

// Presentational views extracted from App.tsx (job cards/detail, auth,
// dashboard, alerts, post-job, API docs) so each source file stays small
// enough to upload through the Vercel connector's per-file limit.
import { useEffect, useRef, useState } from 'react';
import { ALL_SKILLS, CATEGORIES, LOCATIONS, SOURCE_LABELS, applyDestinationLabel, sourceLabel, TYPES } from './data';
import type { Alert, AppNotification, Application, Company, Job, Role, User } from './data';
import { Profile } from './Profile';
import { apiFetch } from './api';
import { COMPARE_MAX, STAGES, activeApplicationFor, alertMatches, can, compareJobs, compareRows, filterJobs, hasWithdrawnFrom, isWithdrawn, matchScore, missingSkills, nextStage, pruneCompare, median, recommendJobs, salaryBenchmark, salaryLabel, similarJobs, sortJobs, toggleCompare, validateApplication, validateAuth, validateJob } from './core.js';
import { STRINGS, applyLang, categoryLabel, loadLang } from './i18n';
import type { Lang } from './i18n';

export function MatchRing({ score }: { score: number | null }) {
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

export function FollowButton({ company, user, onToggle, t }: any) {
  const tt = t || STRINGS.en;
  if (user?.companyId && user.companyId === company.id) {
    return <span className="meta" role="status">{tt.yourCompany}</span>;
  }
  const following = Boolean(company.following);
  return (
    <button className={following ? 'btn follow-toggle on' : 'btn ghost'} onClick={() => onToggle(company)}
      aria-pressed={following}
      aria-label={following ? `Unfollow ${company.name} and stop new-job alerts` : `Follow ${company.name} to get new-job alerts`}>
      {following ? tt.following : tt.follow}
    </button>
  );
}

export function JobCard({ job, companies, skills, saved, applied, withdrawn, onOpen, onSave, compared, onCompare, t, lang }: any) {
  const tt = t || STRINGS.en;
  const score = skills.length ? matchScore(skills, job.skills) : null;
  return (
    <article className={`card${job.featured ? ' featured' : ''}`}>
      {job.featured && <span className="ribbon">{lang === 'ar' ? 'مميزة' : 'Featured'}</span>}
      {job.isExternal && <span className="source-badge">{tt.via} <bdi>{sourceLabel(job.source)}</bdi></span>}
      <div className="card-top">
        <span className="avatar" style={{ background: (companies || []).find((c: Company) => c.id === job.companyId || c.name === job.company)?.hue || '#0c2b2e' }} aria-hidden="true">{job.company[0]}</span>
        {(() => { const loc = [...new Set(String(job.location || '').split('·').map((x: string) => x.trim()).filter(Boolean))].join(' · '); return (
        <div><h3><a href={`/jobs/${encodeURIComponent(job.id)}`} onClick={(e) => { e.preventDefault(); onOpen(); }}><bdi>{job.title}</bdi></a></h3><p className="meta"><bdi>{job.company}</bdi>{loc ? <> · <bdi>{loc}</bdi></> : ''}{job.remote && !/remote|عن بُعد|عن بعد/i.test(loc) ? <> · {tt.remote}</> : ''}</p></div>); })()}
        {score !== null && <MatchRing score={score} />}
      </div>
      <p className="salary">{job.salaryMin ? <bdi dir="ltr">{salaryLabel(job, lang)}</bdi> : null} <span>{job.salaryMin ? '· ' : ''}{lang === 'ar'
        ? ({ 'Full-time': 'دوام كامل', 'Part-time': 'دوام جزئي', Contract: 'عقد', Internship: 'تدريب' } as any)[job.type] || job.type
        : job.type}</span></p>
      <ul className="chips small">{job.skills.slice(0, 6).map((s: string) => <li key={s} className={skills.map((x: string) => x.toLowerCase()).includes(s.toLowerCase()) ? 'hit' : ''}>{s}</li>)}
        {job.skills.length > 6 && <li aria-label={`${job.skills.length - 6} more skills`}>+{job.skills.length - 6}</li>}</ul>
      <p className="meta">{job.postedDaysAgo === 0 ? tt.postedToday : tt.postedAgo(job.postedDaysAgo)}{job.applicants > 0 ? <> · <bdi>{job.applicants}</bdi> {tt.applicants}</> : null} · {categoryLabel(job.category, lang || 'en')}</p>
      <div className="card-actions">
        <button className="btn solid" onClick={onOpen}>{tt.viewApply}</button>
        <button className="btn ghost" onClick={onSave} aria-pressed={saved} aria-label={`${saved ? 'Unsave' : 'Save'} ${job.title}`}>{saved ? `★ ${tt.saved}` : `☆ ${tt.save}`}</button>
        {onCompare && job.status === 'open' && (
          <button className={compared ? 'btn compare-toggle on' : 'btn ghost'} onClick={onCompare} aria-pressed={Boolean(compared)}
            aria-label={`${compared ? 'Remove' : 'Add'} ${job.title} ${compared ? 'from' : 'to'} comparison`}>{compared ? `⇄ ${tt.comparing}` : `⇄ ${tt.compare}`}</button>
        )}
        {applied && <span className="applied-badge">{tt.applied}</span>}
        {!applied && withdrawn && <span className="withdrawn-badge">{lang === 'ar' ? 'تم السحب — يمكنك إعادة التقديم' : 'Withdrawn — you can re-apply'}</span>}
      </div>
    </article>
  );
}

export function CompareSection({ selected, skills, signedInSeeker, onRemove, onClear, onOpen, lang }: any) {
  const ar = lang === 'ar';
  const ROW_AR: any = { Company: 'الشركة', 'Salary band': 'نطاق الراتب', 'Salary midpoint': 'وسيط الراتب', 'Your skill match': 'تطابق مهاراتك', 'Missing skills': 'المهارات الناقصة', Location: 'الموقع', 'Job type': 'نوع الدوام', Category: 'التصنيف', Applicants: 'المتقدمون', Posted: 'تاريخ النشر' };
  const entries = compareJobs(selected, skills);
  const rows = compareRows(selected, skills);
  return (
    <section className="compare" aria-labelledby="compare-heading">
      <div className="row between wrap">
        <h2 id="compare-heading" tabIndex={-1}>{ar ? `مقارنة الوظائف جنبًا إلى جنب (${selected.length} من ${COMPARE_MAX})` : `Compare jobs side by side (${selected.length} of ${COMPARE_MAX})`}</h2>
        <button className="btn ghost" onClick={onClear}>{ar ? 'مسح المقارنة' : 'Clear comparison'}</button>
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
        <p className="hint" role="status">{ar ? `اختر وظيفة مفتوحة أخرى بزر «⇄ مقارنة» وسيظهر الجدول هنا. يمكنك مقارنة حتى ${COMPARE_MAX} وظائف.` : `Pick at least one more open job and the table will appear here. Up to ${COMPARE_MAX} jobs.`}</p>
      ) : (
        <>
          <p className="hint">
{ar ? 'علامة «★ الأفضل» تشير لأقوى قيمة في كل صف.' : '“★ Best” marks the strongest value in each row.'}
            {!signedInSeeker && (ar ? ' سجّل دخولك كباحث عن عمل لرؤية نسبة تطابقك والمهارات الناقصة.' : ' Sign in as a job seeker to see your match and missing skills.')}
            {signedInSeeker && skills.length === 0 && (ar ? ' أضف مهاراتك من لوحة التحكم لرؤية نسبة تطابقك.' : ' Add skills in your dashboard to see your match.')}
          </p>
          <div className="compare-scroll" tabIndex={0} role="region" aria-label="Job comparison table, scrollable">
            <table className="compare-table">
              <caption>{ar ? `مقارنة ${selected.length} وظائف مفتوحة` : `Side-by-side comparison of ${selected.length} open jobs`}</caption>
              <thead>
                <tr>
                  <th scope="col"><span className="sr-only">Attribute</span></th>
                  {entries.map(({ job: j }: any) => (
                    <th key={j.id} scope="col">
                      <button className="link compare-title" onClick={() => onOpen(j.id)} aria-label={`View ${j.title} at ${j.company}`}>{j.title}</button>
                      <span className="compare-company">{j.company}</span>
                      <button className="btn ghost compare-remove-btn" onClick={() => onRemove(j)} aria-label={`Remove ${j.title} from comparison`}>{ar ? 'إزالة' : 'Remove'}</button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row: any) => (
                  <tr key={row.key}>
                    <th scope="row">{ar ? (ROW_AR[row.label] || row.label) : row.label}</th>
                    {row.cells.map((c: any) => (
                      <td key={c.jobId} className={c.best ? 'best' : undefined}>
                        {String(c.text).includes('$') ? <bdi dir="ltr">{c.text}</bdi> : c.text}
                        {c.best && <span className="best-badge">★ {ar ? 'الأفضل' : 'Best'}</span>}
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

export function JobDetail({ job, allJobs, skills, role, saved, applied, withdrawn, savedIds, appliedIds, withdrawnIds, companies, compareIds, onToggleCompare, onViewCompare, onOpenJob, onToggleSave, onBack, onSave, onApply, onCompany, companyFollow, user, onToggleFollow, t, lang, onSourceClick }: any) {
  const tt = t || STRINGS.en;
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
      <button className="btn ghost" onClick={onBack}>{tt.backToJobs}</button>
      <div className="detail-head">
        <div>
          <h1 className="page-title">{job.title}</h1>
          <p className="meta big"><button className="link" onClick={onCompany}><bdi>{job.company}</bdi></button> · <bdi>{[...new Set(String(job.location || '').split('·').map((x: string) => x.trim()).filter(Boolean))].join(' · ')}</bdi>{job.remote && !/remote|عن بُعد|عن بعد/i.test(job.location || '') ? ` · ${tt.remote}` : ''} · {lang === 'ar' ? ({ 'Full-time': 'دوام كامل', 'Part-time': 'دوام جزئي', Contract: 'عقد', Internship: 'تدريب' } as any)[job.type] || job.type : job.type} · {categoryLabel(job.category, lang || 'en')}</p>
          <p className="salary big">{job.salaryMin ? <bdi dir="ltr">{salaryLabel(job, lang)}</bdi> : (lang === 'ar' ? 'الراتب غير معلن من المصدر' : 'Salary not published by source')} <span>{job.isExternal
            ? (lang === 'ar' ? <>مجمّعة من <bdi>{sourceLabel(job.source)}</bdi></> : `aggregated from ${sourceLabel(job.source)}`)
            : (lang === 'ar' ? 'منشورة مباشرة على وظيفتك' : 'posted directly on Waziftak')}</span></p>
        </div>
        {score !== null && <MatchRing score={score} />}
      </div>
      {job.status === 'open' && onToggleCompare && (
        <div className="row wrap compare-detail-actions">
          <button className={compareIds?.includes(job.id) ? 'btn compare-toggle on' : 'btn ghost'} onClick={() => onToggleCompare(job)}
            aria-pressed={Boolean(compareIds?.includes(job.id))}
            aria-label={`${compareIds?.includes(job.id) ? 'Remove' : 'Add'} ${job.title} ${compareIds?.includes(job.id) ? 'from' : 'to'} comparison`}>
            {compareIds?.includes(job.id) ? (lang === 'ar' ? '⇄ تُقارن ✓ — اضغط للإزالة' : '⇄ Comparing ✓ — tap to remove') : (lang === 'ar' ? `⇄ أضف للمقارنة (حتى ${COMPARE_MAX} وظائف)` : `⇄ Add to comparison (up to ${COMPARE_MAX} jobs)`)}
          </button>
          {(compareIds?.length || 0) >= 2 && <button className="btn solid" onClick={onViewCompare}>{lang === 'ar' ? `عرض المقارنة (${compareIds.length})` : `View comparison (${compareIds.length})`}</button>}
        </div>
      )}
      {companyFollow && onToggleFollow && (
        <div className="row wrap follow-row">
          <FollowButton company={companyFollow} user={user} onToggle={onToggleFollow} />
          <span className="meta">{companyFollow.followers ?? 0} {lang === 'ar' ? 'متابع' : 'followers'} · {lang === 'ar' ? 'تابع الشركة ليصلك إشعار بوظائفها الجديدة' : 'follow to be notified of new jobs'}</span>
        </div>
      )}
      <h2>{tt.aboutRole}</h2>
      <p className="about">{job.description}</p>
      <h2>{tt.skillsHeading}</h2>
      <ul className="chips">{job.skills.map((s: string) => <li key={s} className={skills.length && !missing.includes(s) ? 'hit' : ''}>{s}{skills.length && !missing.includes(s) ? ' ✓' : ''}</li>)}</ul>
      {score === null
        ? <p className="hint">{lang === 'ar' ? 'سجّل دخولك كباحث عن عمل وأضف مهاراتك لرؤية نسبة تطابقك مع هذه الوظيفة.' : 'Sign in as a job seeker and add your skills to see your match score.'}</p>
        : missing.length > 0
          ? <p className="hint">{lang === 'ar' ? 'المهارات الناقصة:' : 'Gap to close:'} <strong>{missing.join(', ')}</strong> — {lang === 'ar' ? `تطابقك ${score}%` : `you match ${score}%`}.</p>
          : <p className="hint">{lang === 'ar' ? 'تطابق كل المهارات المطلوبة لهذه الوظيفة. 🎯' : 'You match every listed skill. 🎯'}</p>}
      {job.applicants > 0 && <p className="meta">{job.applicants} {lang === 'ar' ? 'متقدم حتى الآن' : 'applicants so far'}</p>}

      <section className="benchmark" aria-labelledby="salary-benchmark-heading">
        <h2 id="salary-benchmark-heading">{lang === 'ar' ? 'مقارنة الراتب بالسوق' : 'Salary benchmark'}</h2>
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
        <h2>{lang === 'ar' ? 'التقديم' : 'Apply'}</h2>
        {job.isExternal && job.applyUrl ? (
          <>
            <p className="hint" role="status">{lang === 'ar' ? <>هذه الوظيفة مجمّعة من <strong>{sourceLabel(job.source)}</strong> مع ذكر المصدر، والتقديم يتم على الإعلان الأصلي.</> : <>Aggregated from <strong>{sourceLabel(job.source)}</strong>; apply on the original listing.</>}</p>
            <div className="row">
              <a className="btn solid" href={job.applyUrl} target="_blank" rel="noopener noreferrer" onClick={() => onSourceClick && onSourceClick(job)}>{applyDestinationLabel(job) ? tt.applyOn(applyDestinationLabel(job)) : tt.applyOriginal}</a>
              <button className="btn ghost" onClick={onSave} aria-pressed={saved}>{saved ? (lang === 'ar' ? '★ محفوظة' : '★ Saved') : (lang === 'ar' ? '☆ حفظ لاحقًا' : '☆ Save for later')}</button>
            </div>
          </>
        ) : applied ? <p className="ok" role="status">✓ You already applied — track the stage, or withdraw it, from your dashboard.</p> : (
          <>
            {withdrawn && <p className="hint" role="status">You withdrew your earlier application for this role. Changed your mind? You can apply again below — the company will see a fresh application.</p>}
            <label htmlFor="cover">Why are you a fit? (min. 20 characters)</label>
            <textarea id="cover" rows={4} value={cover} onChange={(e) => setCover(e.target.value)} placeholder="Two or three sentences about relevant work…" aria-describedby={error ? 'cover-err' : undefined} />
            {error && <p className="err" id="cover-err" role="alert">{error}</p>}
            {!can(role, 'apply') && <p className="hint">{lang === 'ar' ? 'التقديم يحتاج حساب باحث عن عمل — سجّل دخولك أو أنشئ حسابًا مجانًا.' : 'Applying needs a job-seeker account — sign in or register free.'}</p>}
            <div className="row">
              <button className="btn solid" disabled={busy} onClick={async () => { setBusy(true); setError((await onApply(cover)) || ''); setBusy(false); }}>{busy ? 'Sending…' : 'Send application'}</button>
              <button className="btn ghost" onClick={onSave} aria-pressed={saved}>{saved ? (lang === 'ar' ? '★ محفوظة' : '★ Saved') : (lang === 'ar' ? '☆ حفظ لاحقًا' : '☆ Save for later')}</button>
            </div>
          </>
        )}
      </div>

      <section className="similar" aria-labelledby="similar-jobs-heading">
        <h2 id="similar-jobs-heading">{tt.similarJobs}</h2>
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
                  compared={compareIds?.includes(s.id)} onCompare={onToggleCompare ? () => onToggleCompare(s) : undefined} t={tt} lang={lang} />
              </div>
            ))}
          </div>
        )}
      </section>
    </section>
  );
}

export function Auth({ onLogin, onRegister, resetToken, onResetDone, lang }: {
  onLogin: (email: string, password: string) => Promise<string | null>;
  onRegister: (payload: any) => Promise<string | null>;
  resetToken?: string;
  onResetDone?: () => void;
  lang?: string;
}) {
  const ar = lang === 'ar';
  const L = (a: string, e: string) => (ar ? a : e);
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

  const heading = mode === 'login' ? L('مرحبًا بعودتك', 'Welcome back')
    : mode === 'register' ? L('أنشئ حسابك', 'Create your account')
    : mode === 'forgot' ? L('نسيت كلمة المرور؟', 'Forgot your password?') : L('عيّن كلمة مرور جديدة', 'Set a new password');

  return (
    <section className="page narrow">
      <h1 className="page-title">{heading}</h1>
      {(mode === 'login' || mode === 'register') && (
        <div className="tabs" role="tablist" aria-label="Authentication mode">
          <button role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'tab on' : 'tab'} onClick={() => setMode('login')}>{L('تسجيل الدخول', 'Sign in')}</button>
          <button role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'tab on' : 'tab'} onClick={() => setMode('register')}>{L('إنشاء حساب', 'Register')}</button>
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
                <label htmlFor="name">{L('الاسم الكامل', 'Full name')}</label>
                <input id="name" autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-describedby={errors.name ? 'e-name' : undefined} />
                {errors.name && <p className="err" id="e-name" role="alert">{errors.name}</p>}
                <label htmlFor="role">{L('أنا…', 'I am a…')}</label>
                <select id="role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
                  <option value="seeker">{L('باحث عن عمل', 'Job seeker')}</option>
                  <option value="company">{L('شركة / مسؤول توظيف', 'Company / recruiter')}</option>
                </select>
                {form.role === 'company' && (
                  <>
                    <label htmlFor="company">{L('اسم الشركة', 'Company name')}</label>
                    <input id="company" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} placeholder="e.g. Acme Studio" />
                  </>
                )}
              </>
            )}
            <label htmlFor="email">{L('البريد الإلكتروني', 'Email')}</label>
            <input id="email" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} aria-describedby={errors.email ? 'e-email' : undefined} />
            {errors.email && <p className="err" id="e-email" role="alert">{errors.email}</p>}
            <label htmlFor="password">{L('كلمة المرور', 'Password')}</label>
            <input id="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} aria-describedby={errors.password ? 'e-pass' : undefined} />
            {errors.password && <p className="err" id="e-pass" role="alert">{errors.password}</p>}
            {formError && <p className="err" role="alert">{formError}</p>}
            <button className="btn solid big" type="submit" disabled={busy}>{busy ? L('جارٍ الانتظار…', 'Please wait…') : mode === 'login' ? L('تسجيل الدخول', 'Sign in') : L('إنشاء الحساب', 'Create account')}</button>
            {mode === 'login' && (
              <p><button type="button" className="link"
                onClick={() => { setForgotEmail(form.email); setFormError(''); setForgotResult(''); setMode('forgot'); }}>
                {L('نسيت كلمة المرور؟', 'Forgot password?')}
              </button></p>
            )}
            {mode === 'register' && (
              <p className="hint">We will email you a link to verify your address. You can sign in and use Waziftak (وظيفتك) right away.</p>
            )}
          </form>

        </>
      )}
    </section>
  );
}

export function StageTracker({ stage }: { stage: string }) {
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

export function Dashboard({ user, jobs, companies, applications, savedJobs, alerts, adminData, actions, setToast, onOpenJob, toggleSave, compareIds, onToggleCompare, followedCompanies, onToggleFollow, onOpenCompany, tracking }: any) {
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

      {tab === 'profile' && <Profile user={user} applications={myApps} savedCount={savedJobs.length} alertsCount={alerts.length} onSave={actions.saveProfile} onChangePassword={actions.changePassword} tracking={tracking} />}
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

export function Alerts({ alerts, jobs, actions, setToast, onOpenJob, followedCompanies, user, onToggleFollow, onOpenCompany }: any) {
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

export function SkillsEditor({ skills, onSave }: { skills: string[]; onSave: (skills: string[]) => Promise<void> }) {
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

export function PostJob({ user, editing, onSave }: any) {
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

export function ApiDocs() {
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
  -d '{"email":"you@example.com","password":"<your-password>"}'
curl -X POST /api/jobs -H 'authorization: Bearer <token>' \\
  -H 'content-type: application/json' -d '{...}'   # seeker token → 403`}</pre>
      </div>
    </section>
  );
}
