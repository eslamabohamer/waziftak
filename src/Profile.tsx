'use client';

import { useState } from 'react';

// Account area of the dashboard (profile + password change), extracted
// from App.tsx so that file stays under the project's size budget. The
// rest of the UI is English; the password form carries Arabic labels too,
// since account security is where bilingual clarity matters most.

export function Profile({ user, applications, savedCount, alertsCount, onSave, onChangePassword, tracking }: any) {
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
    <div className="stack">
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
    {tracking && (
    <div className="panel">
      <h3>Recommendation tracking · <span lang="ar">تتبع الاقتراحات</span></h3>
      <p className="hint">
        Waziftak (وظيفتك) records your views, saves, applications, searches and follows to rank
        “Recommended for you”. {tracking.eventsCount} events stored.
        <span lang="ar"> بنسجّل مشاهداتك وحفظك وتقديماتك وبحثك عشان نرتّب «مقترح لك» — وتقدر توقف التتبع أو تمسح السجل في أي وقت.</span>
      </p>
      <div className="row wrap">
        <button className="btn ghost" aria-pressed={tracking.enabled}
          onClick={() => tracking.onToggle(!tracking.enabled)}>
          {tracking.enabled ? 'Tracking on — tap to pause · التتبع شغال' : 'Tracking paused — tap to resume · التتبع متوقف'}
        </button>
        <button className="btn ghost" onClick={tracking.onClear}>Delete my activity history · امسح سجل نشاطي</button>
      </div>
    </div>)}
    <ChangePassword onSubmit={onChangePassword} />
    </div>
  );
}

// Signed-in password change: proves the current password, then the API
// revokes every other session and returns a fresh token for this one
// (App swaps it into the session). Client checks mirror the API rules so
// mistakes are caught before a rate-limited attempt is spent.
function ChangePassword({ onSubmit }: any) {
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const set = (patch: Partial<typeof form>) => { setForm({ ...form, ...patch }); setDone(false); };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(''); setDone(false);
    if (!form.current) { setError('Enter your current password. · أدخل كلمة المرور الحالية.'); return; }
    if (form.next.length < 6) { setError('New password must be at least 6 characters. · كلمة المرور الجديدة 6 أحرف على الأقل.'); return; }
    if (form.next === form.current) { setError('New password must be different from your current password. · كلمة المرور الجديدة لازم تختلف عن الحالية.'); return; }
    if (form.next !== form.confirm) { setError('New password and confirmation do not match. · تأكيد كلمة المرور مش مطابق.'); return; }
    setBusy(true);
    const err = await onSubmit({ currentPassword: form.current, newPassword: form.next });
    setBusy(false);
    if (err) { setError(err); return; }
    setForm({ current: '', next: '', confirm: '' });
    setDone(true);
  }

  return (
    <div className="panel">
      <h3>Change password · <span lang="ar">تغيير كلمة المرور</span></h3>
      <p className="hint" id="change-password-hint">
        Changing your password signs out every other session; this device stays signed in.
        {' '}<span lang="ar">تغيير كلمة المرور هيسجّل خروج كل الجلسات التانية، والجهاز ده هيفضل مسجّل دخوله.</span>
      </p>
      <form className="form" onSubmit={submit} noValidate aria-describedby="change-password-hint">
        <label htmlFor="current-password">Current password · <span lang="ar">كلمة المرور الحالية</span></label>
        <input id="current-password" type="password" autoComplete="current-password"
          value={form.current} onChange={(e) => set({ current: e.target.value })} />
        <label htmlFor="new-password">New password · <span lang="ar">كلمة المرور الجديدة</span></label>
        <input id="new-password" type="password" autoComplete="new-password"
          value={form.next} onChange={(e) => set({ next: e.target.value })} />
        <label htmlFor="confirm-new-password">Confirm new password · <span lang="ar">تأكيد كلمة المرور الجديدة</span></label>
        <input id="confirm-new-password" type="password" autoComplete="new-password"
          value={form.confirm} onChange={(e) => set({ confirm: e.target.value })} />
        {error && <p className="err" role="alert">{error}</p>}
        {done && (
          <p className="success" role="status" aria-live="polite">
            Password changed. Every other session has been signed out.
            {' '}<span lang="ar">اتغيّرت كلمة المرور، وتم تسجيل خروج كل الجلسات التانية.</span>
          </p>
        )}
        <button className="btn solid" type="submit" disabled={busy}>
          {busy ? 'Changing…' : <>Change password · <span lang="ar">غيّر كلمة المرور</span></>}
        </button>
      </form>
    </div>
  );
}
