import React, { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Award, Download, Flag, Pencil, Trash2 } from 'lucide-react';
import { admin, download, when } from './api.js';

const icon = { verticalAlign: 'middle', marginRight: 5 };

// Asks for the admin's password, and a reason where one is needed.
export function Confirm({ ask, onClose }) {
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async e => {
    e.preventDefault(); setBusy(true); setError('');
    try { await ask.run({ password, reason }); onClose(); } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <div className="modal-overlay" onKeyDown={e => e.key === 'Escape' && onClose()}>
      <form className="modal-box" role="dialog" aria-modal="true" aria-label={ask.title} onSubmit={submit}>
        <h3>{ask.title}</h3>
        <p className="lead">{ask.text}</p>
        {ask.reason && <label className="fld">Reason <small>Kept in the activity log</small><input type="text" autoFocus required minLength={5} value={reason} onChange={e => setReason(e.target.value)} /></label>}
        {ask.password !== false && <label className="fld">Your password<input type="password" autoComplete="current-password" autoFocus={!ask.reason} required value={password} onChange={e => setPassword(e.target.value)} /></label>}
        {error && <div className="error-message" role="alert">{error}</div>}
        <div className="wnav"><button type="button" className="cancel-btn" onClick={onClose}>Cancel</button><button className="submit-btn" autoFocus={ask.password === false} disabled={busy}>{busy ? 'Working…' : ask.button}</button></div>
      </form>
    </div>
  );
}

function Share({ election }) {
  const url = `${location.origin}/?e=${election.id}`;
  const [qr, setQr] = useState(''), [copied, setCopied] = useState(false);
  useEffect(() => { QRCode.toDataURL(url, { width: 360, margin: 2 }).then(setQr); }, [url]);
  return (
    <div className="boxed share">
      {qr && <img src={qr} alt="QR code for the voting link" width={150} height={150} />}
      <div>
        <label className="fld">Voting link<input id="share-url" type="text" readOnly value={url} onFocus={e => e.target.select()} /></label>
        <button className="add-btn" onClick={async () => {
          const box = document.getElementById('share-url'); box.select();
          try { await navigator.clipboard.writeText(url); } catch { document.execCommand('copy'); }
          setCopied(true);
        }}>{copied ? 'Copied' : 'Copy link'}</button>
        <p className="lead">Send this to your voters or show the code on a screen. Anybody who has it can vote, and emails are not checked, so look over the voter list.</p>
      </div>
    </div>
  );
}

function Results({ election, results: r }) {
  const [error, setError] = useState('');
  if (r.sealed) return <div className="empty-state"><p>{election.status === 'ended'
    ? 'Voting is closed. Check the ballots below, then count them to see the results.'
    : 'Totals stay hidden until you close voting and count the ballots.'}</p></div>;
  const RULE = { half: 'needs more than half', 'two-thirds': 'needs two-thirds' };
  return (
    <div className="results-display">
      <div className="wnav"><h3>{election.status === 'ended' ? 'Results' : 'Results so far'}</h3>
        <button className="print-results-btn" onClick={() => download(`/elections/${election.id}/results.csv`, `${election.name.replace(/[^\w-]+/g, '-')}-results.csv`).catch(e => setError(e.message))}><Download size={14} style={icon} />Download CSV</button></div>
      {error && <div className="error-message">{error}</div>}
      {election.quorum > 0 && <p className="lead">Quorum of {election.quorum}: {r.quorumMet ? 'met' : 'not met'} ({r.counted} ballots).</p>}
      {r.races.map(race => (
        <div key={race.raceId} className="race-results-block">
          <h4 className="race-results-title">{race.raceName}</h4>
          {race.results.map(c => (
            <div key={c.candidate} className="result-bar">
              <span className="candidate-name">{c.candidate}</span>
              <div className="bar-container"><div className="bar" style={{ width: `${race.total ? c.votes / race.total * 100 : 0}%` }} /></div>
              <span className="vote-count">{c.votes} {c.votes === 1 ? 'vote' : 'votes'}</span>
            </div>
          ))}
          <p className="winner-text">{race.winner ? <><Award size={14} style={icon} />{election.status === 'ended' ? 'Winner' : 'Leading'}: <strong>{race.winner}</strong></>
            : !race.total ? 'No votes.' : election.status === 'ended' && !r.quorumMet ? 'No winner, because the quorum was not met.' : race.tied.length ? `Tie: ${race.tied.join(', ')}.` : 'Nobody has enough votes to win.'}
            {RULE[race.rule] && race.total > 0 && ` (${RULE[race.rule]}: ${race.required} of ${race.total})`}</p>
        </div>
      ))}
      {r.recorded?.length > 0 && <><h4>How each person voted</h4><div className="scroll"><table className="participation-table">
        <thead><tr><th>Name</th><th>Email</th>{election.races.map(x => <th key={x.id}>{x.name}</th>)}</tr></thead>
        <tbody>{r.recorded.map(v => <tr key={v.email}><td>{v.name}</td><td>{v.email}</td>{election.races.map(x => <td key={x.id}>{v.choices[x.id]}</td>)}</tr>)}</tbody></table></div></>}
    </div>
  );
}

export default function Election({ id, limits, onBack, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(null);
  const [edit, setEdit] = useState(null);

  const load = useCallback(async () => {
    try {
      const p = `/elections/${id}`;
      const results = await admin('GET', `${p}/results`);
      const [voters, ballots, activity] = await Promise.all([admin('GET', `${p}/voters`), results.sealed ? admin('GET', `${p}/ballots`) : [], admin('GET', `${p}/activity`)]);
      setData({ results, election: results.election, voters, ballots, activity }); setError('');
    } catch (e) { setError(e.message); }
  }, [id]);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  if (!data) return <p>{error || 'Loading…'}</p>;

  const { election: e, voters, ballots, activity, results } = data, p = `/elections/${id}`;
  const after = async () => { await load(); onChanged(); };
  const accepted = ballots.filter(b => !b.rejected).length;
  const small = accepted > 0 && accepted < 5;
  const review = (b, action, title, text, button) => setAsk({ title, text, button, reason: true,
    run: async x => { await admin('POST', `${p}/ballots/${b.id}`, { action, ...x }); await after(); } });

  return (
    <div className="election-page">
      <button className="back-btn" onClick={onBack}>← All elections</button>
      {edit ? (
        <form className="boxed" onSubmit={async ev => { ev.preventDefault(); try { await admin('PUT', p, edit); setEdit(null); await after(); } catch (x) { setError(x.message); } }}>
          <label className="fld">Election name<input type="text" required value={edit.name} onChange={x => setEdit({ ...edit, name: x.target.value })} /></label>
          <label className="fld">Note to voters<textarea rows={2} value={edit.description} onChange={x => setEdit({ ...edit, description: x.target.value })} /></label>
          <div className="wnav"><button type="button" className="cancel-btn" onClick={() => setEdit(null)}>Cancel</button><button className="submit-btn">Save</button></div>
        </form>
      ) : (
        <div className="wnav"><div><h2>{e.name} <span className={`status-badge ${e.status}`}>{e.status}</span></h2>
          <p className="lead">{e.ballotMode === 'anonymous' ? 'Anonymous' : 'Recorded'} vote. {e.status === 'scheduled' ? `Opens ${when(e.startTime)}.` : ''} {e.status === 'ended' ? 'Closed' : 'Closes'} {when(e.endTime)}.</p></div>
          <button className="add-btn" onClick={() => setEdit({ name: e.name, description: e.description })}><Pencil size={13} style={icon} />Rename</button></div>
      )}
      {error && <div className="error-message" role="alert">{error}</div>}

      {e.status !== 'ended' && <Share election={e} />}
      <div className="metric-row">
        <div className="metric-card"><div className="m-label">Voted</div><div className="m-value">{e.voted}</div></div>
        <div className="metric-card"><div className="m-label">Registered</div><div className="m-value">{e.registered} <small>of {limits.votersPerElection}</small></div></div>
      </div>

      {e.status !== 'ended' && <p><button className="submit-btn inline" onClick={() => setAsk({ title: 'Close voting now?', button: 'Close voting', password: false,
        text: 'Nobody can vote after this, and it cannot be reopened.', run: async () => { await admin('POST', `${p}/close`, {}); await after(); } })}><Flag size={13} style={icon} />Close voting</button></p>}

      <Results election={e} results={results} />

      {results.sealed && <section>
        <h3>Ballots in the box</h3>
        <p className="lead">You can reject a ballot before the count without seeing the choices. After the count, ballots cannot be matched to people or removed.</p>
        {ballots.length > 0 && <div className="scroll"><table className="participation-table">
          <thead><tr><th>Name</th><th>Email</th><th>Status</th><th /></tr></thead>
          <tbody>{ballots.map(b => <tr key={b.id}><td>{b.name}</td><td>{b.email}</td><td>{b.rejected ? `Rejected: ${b.rejectReason}` : 'Accepted'}</td>
            <td>{b.rejected
              ? <button className="login-link-btn" onClick={() => review(b, 'restore', `Restore the ballot from ${b.name}?`, 'It will be counted again.', 'Restore')}>Restore</button>
              : <><button className="login-link-btn" onClick={() => review(b, 'reject', `Reject the ballot from ${b.name}?`, 'It will not be counted. You can restore it until the count.', 'Reject')}>Reject</button>
                {e.status === 'active' && <button className="login-link-btn" onClick={() => review(b, 'revote', `Let ${b.name} vote again?`, 'Their current ballot is destroyed. Tell them to open the voting link and use the same email.', 'Discard and allow')}>Vote again</button>}</>}</td></tr>)}</tbody></table></div>}
        {e.status === 'ended' && <button className="submit-btn inline" onClick={() => setAsk({ title: `Count ${accepted} ${accepted === 1 ? 'ballot' : 'ballots'}?`, button: 'Count now',
          text: `This is final. Ballots are opened, mixed, and separated from names.${small ? ` Only ${accepted} ${accepted === 1 ? 'person' : 'people'} voted, so the totals may reveal how someone voted.` : ''}`,
          run: async x => { await admin('POST', `${p}/count`, { ...x, confirmSmall: small }); await after(); } })}>Count the ballots</button>}
      </section>}

      <section>
        <h3>Voters</h3>
        {!voters.length ? <p className="lead">Nobody has registered yet.</p> : <div className="scroll"><table className="participation-table">
          <thead><tr><th>Name</th><th>Email</th><th>Voted</th><th /></tr></thead>
          <tbody>{voters.map(v => <tr key={v.id}><td>{v.name}</td><td>{v.email}</td><td>{v.voted ? when(v.votedAt) : 'Not yet'}{v.rejected ? ' (rejected)' : ''}</td>
            <td>{!v.voted && e.status !== 'ended' && <button className="login-link-btn" onClick={() => setAsk({ title: `Remove ${v.name}?`, button: 'Remove', password: false, text: 'They have not voted. This frees their place.',
              run: async () => { await admin('DELETE', `${p}/voters/${v.id}`); await after(); } })}>Remove</button>}</td></tr>)}</tbody></table></div>}
      </section>

      <details><summary>Activity log</summary><ul className="activity">{activity.map((a, i) => <li key={i}>{when(a.at)}: {a.action}{a.detail && ` (${a.detail})`}, by {a.by}</li>)}</ul></details>
      <p><button className="delete-btn" onClick={() => setAsk({ title: 'Delete this election?', button: 'Delete forever', text: 'The ballots, voter list and results are erased. This cannot be undone.',
        run: async x => { await admin('DELETE', p, x); onChanged(); onBack(); } })}><Trash2 size={13} style={icon} />Delete election</button></p>
      {ask && <Confirm ask={ask} onClose={() => setAsk(null)} />}
    </div>
  );
}
