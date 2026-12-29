import React, { useEffect, useState } from 'react';
import { ClipboardList, Clock, Eye, Lock } from 'lucide-react';
import { api, when } from './api.js';

const icon = { verticalAlign: 'middle', marginRight: 4 };

function Privacy({ election }) {
  return election.ballotMode === 'recorded'
    ? <p><Eye size={14} style={icon} /><strong>Recorded vote.</strong> Election administrators can see how you voted.</p>
    : <p><Lock size={14} style={icon} /><strong>Secret ballot.</strong> Administrators can see that you voted, but not what you chose. Your ballot stays sealed until the count, then it is separated from your name.</p>;
}

export default function Voter() {
  const [step, setStep] = useState('landing');
  const [org, setOrg] = useState(null);
  const [list, setList] = useState(null);
  const [election, setElection] = useState(null);
  const [form, setForm] = useState({ email: '', name: '', affirmed: false });
  const [token, setToken] = useState('');
  const [choices, setChoices] = useState({});
  const [receipt, setReceipt] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('GET', '/config').then(setOrg).catch(() => setOrg({ orgName: 'Welcome', orgTagline: '', logoUrl: '' }));
    api('GET', '/elections').then(all => {
      setList(all);
      const linked = all.find(e => e.id === new URLSearchParams(location.search).get('e'));
      if (linked && linked.status === 'active') { setElection(linked); setStep('register'); }
    }).catch(e => { setList([]); setError(e.message); });
  }, []);

  const go = s => { setError(''); setStep(s); scrollTo(0, 0); };
  const run = fn => async ev => {
    ev?.preventDefault(); setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e.message); }
    setBusy(false);
  };
  const register = run(async () => {
    const r = await api('POST', '/voter/register', { ...form, electionId: election.id });
    setToken(r.token); go('vote');
  });
  const cast = run(async () => {
    const r = await api('POST', '/voter/vote', { choices }, token);
    setReceipt(r.receipt); setToken(''); go('done');
  });
  const alert = error && <div className="error-message" role="alert">{error}</div>;

  if (step === 'landing') return (
    <div className="org-landing-page">
      <div className="org-landing-card">
        {org?.logoUrl && <img src={org.logoUrl} alt="" className="org-logo" />}
        <h1 className="org-name">{org?.orgName || ' '}</h1>
        <p className="org-tagline">{org?.orgTagline}</p>
        {alert}
        <button className="enter-ballot-btn" onClick={() => go('choose')}>Cast Your Vote</button>
      </div>
    </div>
  );

  if (step === 'choose') return (
    <div className="voter-page election-selector">
      <header className="voter-header"><button className="back-btn" onClick={() => go('landing')}>← Back</button><h1>Current election</h1></header>
      {!list?.length ? <div className="empty-state"><p>{list ? 'No election is open right now.' : 'Loading…'}</p></div> : (
        <div className="elections-grid voter-elections">
          {list.map(e => (
            <div key={e.id} className="election-card">
              <h3>{e.name}</h3>
              <p>{e.description}</p>
              <div className="election-info">
                <span><ClipboardList size={13} style={icon} />{e.races.length} on the ballot</span>
                <span><Clock size={13} style={icon} />{e.status === 'active' ? `Ends ${when(e.endTime)}` : `Opens ${when(e.startTime)}`}</span>
              </div>
              <button className="vote-btn" disabled={e.status !== 'active'} onClick={() => { setElection(e); setChoices({}); go('register'); }}>
                {e.status === 'active' ? 'Start Voting →' : 'Not open yet'}</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  if (step === 'register') return (
    <div className="voter-page registration">
      <header className="voter-header"><button className="back-btn" onClick={() => go('choose')}>← Back</button><h1>Before you vote</h1></header>
      <div className="form-container">
        <h2>{election.name}</h2>
        <p className="form-subtitle">Administrators will see your name, your email, and whether you voted.</p>
        <form onSubmit={register}>
          <div className="form-group"><label htmlFor="v-name">Full name</label>
            <input id="v-name" type="text" autoComplete="name" required maxLength={120} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></div>
          <div className="form-group"><label htmlFor="v-email">Email address</label>
            <input id="v-email" type="email" autoComplete="email" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></div>
          <div className="form-group checkbox affidavit-voter-block">
            <div className="affidavit-voter-text">{election.affirmation}</div>
            <label><input type="checkbox" required checked={form.affirmed} onChange={e => setForm({ ...form, affirmed: e.target.checked })} /><span>I agree</span></label>
          </div>
          {alert}
          <button type="submit" disabled={busy} className="submit-btn">{busy ? 'One moment…' : 'Continue to ballot'}</button>
        </form>
        <div className="privacy-notice"><Privacy election={election} /></div>
      </div>
    </div>
  );

  if (step === 'vote') return (
    <div className="voter-page ballot">
      <header className="voter-header"><button className="back-btn" onClick={() => go('register')}>← Back</button><h1>Your ballot</h1></header>
      <div className="ballot-container">
        <h2>{election.name}</h2>
        {election.races.map(race => (
          <div key={race.id} className="race-section" role="radiogroup" aria-label={race.name}>
            <h3 className="race-title">{race.name}</h3>
            <p className="instruction">Choose one</p>
            <div className="candidates-list">
              {race.candidates.map(c => (
                <button key={c} type="button" role="radio" aria-checked={choices[race.id] === c}
                  className={`candidate-btn ${choices[race.id] === c ? 'selected' : ''}`} onClick={() => setChoices({ ...choices, [race.id]: c })}>
                  <span className="candidate-name">{c}</span>{choices[race.id] === c && <span className="checkmark">✓</span>}
                </button>
              ))}
            </div>
          </div>
        ))}
        <button className="submit-btn" disabled={!election.races.every(r => choices[r.id])} onClick={() => go('review')}>Review my choices</button>
      </div>
    </div>
  );

  if (step === 'review') return (
    <div className="voter-page confirmation">
      <header className="voter-header"><h1>Check your ballot</h1></header>
      <div className="confirmation-container">
        <div className="confirmation-summary">
          <h3>{election.name}</h3>
          <dl className="review-list">{election.races.map(r => <div key={r.id}><dt>{r.name}</dt><dd>{choices[r.id]}</dd></div>)}</dl>
        </div>
        <p>Nothing has been sent yet. You cannot change your vote after you cast it.</p>
        {alert}
        <div className="confirmation-actions">
          <button className="confirm-btn" disabled={busy} onClick={cast}>{busy ? 'Casting…' : 'Cast my vote'}</button>
          <button className="cancel-btn" disabled={busy} onClick={() => go('vote')}>← Change something</button>
        </div>
        <div className="privacy-note"><Privacy election={election} /></div>
      </div>
    </div>
  );

  return (
    <div className="voter-page receipt">
      <div className="receipt-container">
        <div className="receipt-header"><span className="success-icon">✓</span><h1>Your vote was cast</h1><p>Thank you for voting.</p></div>
        <div className="receipt-body">
          <div className="receipt-item"><span className="label">Election:</span><span className="value">{election.name}</span></div>
          <div className="receipt-item"><span className="label">Confirmation:</span><span className="value code">{receipt}</span></div>
        </div>
        <div className="receipt-notice"><p>The confirmation number is only for you. It is not stored, and it does not show how you voted.</p></div>
        <div className="receipt-footer"><button className="done-btn" onClick={() => { setElection(null); setChoices({}); setForm({ email: '', name: '', affirmed: false }); setReceipt(''); history.replaceState({}, '', '/'); go('landing'); }}>Done</button></div>
      </div>
    </div>
  );
}
