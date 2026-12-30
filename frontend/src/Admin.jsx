import React, { useCallback, useEffect, useState } from 'react';
import { LayoutDashboard, LogOut, PlusCircle, Settings as Gear } from 'lucide-react';
import { admin, api, session, setSignedOut, when } from './api.js';
import Create from './Create.jsx';
import Election, { Confirm } from './Election.jsx';
import Powered from './Powered.jsx';

const Shield = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M12 2L4 6v6c0 5.5 3.8 10.7 8 12 4.2-1.3 8-6.5 8-12V6l-8-4z" /></svg>;

function Login({ onIn }) {
  const [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [help, setHelp] = useState(false);
  const submit = async e => {
    e.preventDefault(); setBusy(true); setError('');
    try { session.set((await api('POST', '/admin/login', { email, password })).token); onIn(); } catch (x) { setError(x.message); setBusy(false); }
  };
  return (
    <div className="login-page"><div className="login-card">
      <div className="login-brand"><div className="brand-icon"><Shield /></div><div><div className="brand-name">VoterTerminal</div><div className="brand-sub">Free edition</div></div></div>
      <h1 className="login-heading">Admin sign in</h1>
      <form onSubmit={submit}>
        <div className="field-group"><label className="field-label" htmlFor="a-email">Email address</label><input id="a-email" className="field-input" type="email" autoComplete="username" required autoFocus value={email} onChange={e => setEmail(e.target.value)} /></div>
        <div className="field-group"><label className="field-label" htmlFor="a-pass">Password</label><input id="a-pass" className="field-input" type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></div>
        {error && <div className="login-error" role="alert">{error}</div>}
        <button className="btn-login" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <button className="login-link-btn" onClick={() => setHelp(!help)}>Forgot password?</button>
      {help && <p className="lead">Another admin cannot reset it for you. Whoever runs the server can, with the command under “Reset a password” in INSTALL.md.</p>}
      <Powered />
    </div></div>
  );
}

function SettingsPage({ me, onOrg }) {
  const [org, setOrg] = useState(null), [admins, setAdmins] = useState([]), [msg, setMsg] = useState(null), [ask, setAsk] = useState(null);
  const [pw, setPw] = useState({ password: '', newPassword: '' }), [add, setAdd] = useState({ email: '', newPassword: '', password: '' });
  const loadAdmins = () => admin('GET', '/admins').then(setAdmins).catch(() => {});
  useEffect(() => { api('GET', '/config').then(setOrg); loadAdmins(); }, []);
  const run = (fn, done) => async e => { e?.preventDefault(); setMsg(null); try { await fn(); setMsg({ type: 'success', text: done }); } catch (x) { setMsg({ type: 'error', text: x.message }); } };
  const field = (label, type, obj, setObj, key, props) => <label className="fld">{label}<input type={type} value={obj[key]} onChange={e => setObj({ ...obj, [key]: e.target.value })} {...props} /></label>;
  if (!org) return <p>Loading…</p>;
  return (
    <div className="wizard">
      {ask && <Confirm ask={ask} onClose={() => setAsk(null)} />}
      {msg && <p className={`settings-msg ${msg.type}`} role="status">{msg.text}</p>}
      <form className="boxed" onSubmit={run(async () => { onOrg(await admin('PUT', '/settings', org)); }, 'Saved.')}><h3>Organization</h3>
        {field('Name', 'text', org, setOrg, 'orgName', { required: true })}{field('Tagline', 'text', org, setOrg, 'orgTagline')}
        {field('Logo web address (starts with https://)', 'url', org, setOrg, 'logoUrl')}<button className="submit-btn">Save</button></form>
      <form className="boxed" onSubmit={run(async () => { await admin('PUT', '/password', pw); session.clear(); location.reload(); }, 'Password changed.')}><h3>Change your password</h3>
        <p className="lead">This signs you out everywhere.</p>
        {field('Current password', 'password', pw, setPw, 'password', { required: true, autoComplete: 'current-password' })}{field('New password', 'password', pw, setPw, 'newPassword', { required: true, minLength: 8, autoComplete: 'new-password' })}<button className="submit-btn">Change password</button></form>
      <form className="boxed" onSubmit={run(async () => { await admin('POST', '/admins', add); setAdd({ email: '', newPassword: '', password: '' }); await loadAdmins(); }, 'Admin added.')}><h3>Admins</h3>
        <ul className="activity">{admins.map(a => <li key={a.id}>{a.email} {a.id !== me?.id && <button type="button" className="login-link-btn" onClick={() => setAsk({ title: `Remove ${a.email}?`, button: 'Remove', text: 'They will be signed out and can no longer sign in.',
          run: async ({ password }) => { await admin('DELETE', `/admins/${a.id}`, { password }); setMsg({ type: 'success', text: 'Admin removed.' }); await loadAdmins(); } })}>Remove</button>}</li>)}</ul>
        {field('New admin’s email', 'email', add, setAdd, 'email', { required: true, autoComplete: 'off' })}{field('Their first password', 'password', add, setAdd, 'newPassword', { required: true, minLength: 8, autoComplete: 'new-password' })}{field('Your password', 'password', add, setAdd, 'password', { required: true, autoComplete: 'current-password' })}<button className="submit-btn">Add admin</button></form>
    </div>
  );
}

export default function Admin() {
  const [signedIn, setSignedIn] = useState(!!session.get());
  const [tab, setTab] = useState('home'), [openId, setOpenId] = useState(null);
  const [list, setList] = useState(null), [config, setConfig] = useState(null), [me, setMe] = useState(null), [error, setError] = useState('');
  const signOut = useCallback(() => { session.clear(); setSignedIn(false); setMe(null); }, []);
  useEffect(() => { setSignedOut(signOut); return () => setSignedOut(null); }, [signOut]);
  const load = useCallback(() => admin('GET', '/elections').then(l => { setList(l); setError(''); }).catch(e => setError(e.message)), []);
  useEffect(() => { if (signedIn) { load(); admin('GET', '/me').then(setMe).catch(() => {}); api('GET', '/config').then(setConfig).catch(e => setError(e.message)); } }, [signedIn, load]);
  if (!signedIn) return <Login onIn={() => { setTab('home'); setOpenId(null); setSignedIn(true); }} />;

  const current = (list || []).filter(e => e.status !== 'ended');
  const full = config && current.length >= config.limits.activeElections;
  const go = t => { setTab(t); setOpenId(null); scrollTo(0, 0); };
  const NAV = [['home', 'Elections', LayoutDashboard], ['create', 'New election', PlusCircle], ['settings', 'Settings', Gear]];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand"><div className="sidebar-brand-row"><div className="sb-icon"><Shield /></div><div className="sb-name">VoterTerminal</div></div></div>
        <nav className="sidebar-nav">{NAV.map(([k, t, I]) => <button key={k} className={`nav-item ${tab === k ? 'active' : ''}`} onClick={() => go(k)}><I size={17} />{t}</button>)}</nav>
        <div className="sidebar-footer">
          <div className="sidebar-user"><div><div className="user-name">{me?.email}</div><div className="user-role">Free edition</div></div></div>
          <button className="nav-item sidebar-signout" onClick={signOut}><LogOut size={17} />Sign out</button>
        </div>
      </aside>
      <div className="main-area">
        <header className="topbar"><div className="topbar-title"><strong>{config?.orgName}</strong></div></header>
        <main className="content-area">
          {error && <div className="error-message" role="alert">{error}</div>}
          {tab === 'settings' && <SettingsPage me={me} onOrg={o => setConfig({ ...config, ...o })} />}
          {tab === 'create' && config && list && (full
            ? <div className="empty-state"><h3>One election at a time</h3><p>“{current[0].name}” has not finished yet. Close or delete it before you create another.</p><button className="submit-btn inline" onClick={() => { setTab('home'); setOpenId(current[0].id); }}>Go to that election</button></div>
            : <Create limits={config.limits} onDone={e => { load(); setTab('home'); setOpenId(e.id); }} />)}
          {tab === 'home' && config && (openId ? <Election key={openId} id={openId} limits={config.limits} onBack={() => setOpenId(null)} onChanged={load} /> : (
            <>
              <div className="wnav"><h2>Your elections</h2>{!full && list?.length > 0 && <button className="submit-btn inline" onClick={() => go('create')}>New election</button>}</div>
              {list && !list.length && <div className="empty-state"><h3>No elections yet</h3><p>Setting one up takes a few short steps.</p><button className="submit-btn inline" onClick={() => go('create')}>Create your first election</button></div>}
              <div className="elections-grid">{list?.map(e => (
                <button key={e.id} className="election-card clickable" onClick={() => setOpenId(e.id)}>
                  <h3>{e.name} <span className={`status-badge ${e.status}`}>{e.status}</span></h3>
                  <p>{e.voted} voted, {e.registered} registered. {e.status === 'ended' ? 'Closed' : 'Closes'} {when(e.endTime)}.</p>
                  {e.status === 'ended' && e.sealed && <p><strong>Waiting to be counted</strong></p>}
                </button>
              ))}</div>
            </>
          ))}
          <Powered />
        </main>
      </div>
      <nav className="mobile-nav">{[...NAV, ['out', 'Sign out', LogOut]].map(([k, t, I]) => <button key={k} className={`mob-nav-item ${tab === k ? 'active' : ''}`} onClick={() => (k === 'out' ? signOut() : go(k))}><I size={18} />{t}</button>)}</nav>
    </div>
  );
}
