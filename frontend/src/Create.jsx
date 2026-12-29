import React, { useEffect, useRef, useState } from 'react';
import { admin, when } from './api.js';

const STEPS = ['what', 'ballot', 'when', 'secret', 'review'];
const lines = s => s.split('\n').map(x => x.trim()).filter(Boolean);
const fresh = { kind: 'people', name: '', question: '', options: '', races: [{ name: '', people: '' }],
  open: 'now', start: '', close: '168', end: '', mode: 'anonymous', rule: 'most', quorum: '', desc: '' };

export default function Create({ limits, onDone }) {
  const [step, setStep] = useState(0);
  const [d, setD] = useState(fresh);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, [step]);
  const set = patch => { setD({ ...d, ...patch }); setError(''); };
  const setRace = (i, patch) => set({ races: d.races.map((r, j) => (j === i ? { ...r, ...patch } : r)) });

  const races = d.kind === 'people'
    ? d.races.map(r => ({ name: r.name.trim(), candidates: lines(r.people), rule: d.rule }))
    : [{ name: d.question.trim(), candidates: d.kind === 'yesno' ? ['Yes', 'No'] : lines(d.options), rule: d.rule }];
  const start = d.open === 'now' ? new Date() : new Date(d.start);
  const end   = d.close === 'date' ? new Date(d.end) : new Date(+start + d.close * 36e5);

  const problem = name => {
    if (name === 'ballot') {
      if (!d.name.trim()) return 'Give this election a name.';
      for (const r of races) {
        if (!r.name) return d.kind === 'people' ? 'Name each position, such as President.' : 'Type the question voters will answer.';
        if (r.candidates.length < 2) return `“${r.name}” needs at least two choices, one per line.`;
        if (new Set(r.candidates.map(c => c.toLowerCase())).size < r.candidates.length) return `“${r.name}” lists the same choice twice.`;
      }
    }
    if (name === 'when') {
      if (isNaN(start)) return 'Pick when voting opens.';
      if (isNaN(end)) return 'Pick when voting closes.';
      if (end <= start) return 'Voting has to close after it opens.';
      if (end <= new Date()) return 'The closing time has already passed.';
    }
    return '';
  };
  const next = async () => {
    const last = STEPS[step] === 'review';
    const bad = last ? STEPS.map(problem).find(Boolean) : problem(STEPS[step]);
    if (bad) return setError(bad);
    setError('');
    if (!last) return setStep(step + 1);
    setBusy(true);
    try {
      onDone(await admin('POST', '/elections', { name: d.name, description: d.desc, races, startTime: start, endTime: end, ballotMode: d.mode, quorum: d.quorum || 0 }));
    } catch (e) { setError(e.message); setBusy(false); }
  };

  const card = (field, value, title, text) => (
    <label key={value} className="pick">
      <input type="radio" name={field} checked={d[field] === value} onChange={() => set({ [field]: value })} />
      <span><b>{title}</b>{text}</span>
    </label>
  );
  const h = (title, lead) => <><h2 ref={heading} tabIndex={-1}>{title}</h2><p className="lead">{lead}</p></>;

  const view = {
    what: () => <>{h('What are you voting on?', 'Pick the closest match.')}
      {card('kind', 'people', 'Electing people', 'Officers, board members, delegates. One winner per position.')}
      {card('kind', 'yesno', 'A yes or no question', 'Approve a budget, change a bylaw, pass a motion')}
      {card('kind', 'list', 'Choosing from a list', 'Pick a date, a project, a name')}</>,
    ballot: () => <>{h('What goes on the ballot?', 'This is what voters will see.')}
      <label className="fld">Election name<input type="text" value={d.name} maxLength={200} onChange={e => set({ name: e.target.value })} /></label>
      {d.kind === 'people' ? <>
        {d.races.map((r, i) => <div className="boxed" key={i}>
          <label className="fld">Position<input type="text" value={r.name} placeholder="President" onChange={e => setRace(i, { name: e.target.value })} /></label>
          <label className="fld">Candidates <small>One name per line</small><textarea rows={4} value={r.people} onChange={e => setRace(i, { people: e.target.value })} /></label>
          {d.races.length > 1 && <button className="login-link-btn" onClick={() => set({ races: d.races.filter((_, j) => j !== i) })}>Remove this position</button>}
        </div>)}
        {d.races.length < 20 && <button className="add-btn" onClick={() => set({ races: [...d.races, { name: '', people: '' }] })}>+ Add another position</button>}
      </> : <>
        <label className="fld">Question<input type="text" value={d.question} onChange={e => set({ question: e.target.value })} /></label>
        {d.kind === 'yesno' ? <p className="lead">Voters will choose Yes or No.</p>
          : <label className="fld">Choices <small>One per line</small><textarea rows={5} value={d.options} onChange={e => set({ options: e.target.value })} /></label>}
      </>}</>,
    when: () => <>{h('When is voting open?', 'Times are in your time zone. You can close voting early, but you cannot extend it.')}
      <label className="fld">Opens<select value={d.open} onChange={e => set({ open: e.target.value })}><option value="now">As soon as I create it</option><option value="date">On a date I pick</option></select></label>
      {d.open === 'date' && <label className="fld">Opening date and time<input type="datetime-local" value={d.start} onChange={e => set({ start: e.target.value })} /></label>}
      <label className="fld">Stays open for<select value={d.close} onChange={e => set({ close: e.target.value })}>
        {[['2', '2 hours (during a meeting)'], ['24', '1 day'], ['72', '3 days'], ['168', '1 week'], ['336', '2 weeks'], ['date', 'Until a date I pick']].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      {d.close === 'date' && <label className="fld">Closing date and time<input type="datetime-local" value={d.end} onChange={e => set({ end: e.target.value })} /></label>}
      {!isNaN(end) && <p className="lead">Voting closes {when(end)}.</p>}</>,
    secret: () => <>{h('Should votes be secret?', 'You cannot change this after the election is created.')}
      {card('mode', 'anonymous', 'Yes, anonymous', 'You see who voted, but not what they chose. You can reject a bad ballot before the count. Totals appear after you close voting and count.')}
      {card('mode', 'recorded', 'No, recorded', 'You see how each person voted, and totals update live. Voters are told before they vote. Good for board roll calls.')}</>,
    review: () => <>{h('Does this look right?', 'You can change the name later, but not the ballot.')}
      <dl className="review-list boxed">
        {[['Election', d.name, 1], ['Ballot', races.map(r => <div key={r.name}><b>{r.name}</b>: {r.candidates.join(', ')}</div>), 1],
          ['Voters', `Anyone with the link, up to ${limits.votersPerElection} people`, null],
          ['Voting', `${d.open === 'now' ? 'Opens right away' : `Opens ${when(start)}`}. Closes ${when(end)}.`, 2],
          ['Privacy', d.mode === 'anonymous' ? 'Anonymous' : 'Recorded: admins see each vote', 3]].map(([k, v, s]) =>
          <div key={k}><dt>{k}</dt><dd>{v}</dd>{s !== null && <button className="login-link-btn" aria-label={`Change ${k}`} onClick={() => { setError(''); setStep(s); }}>Change</button>}</div>)}
      </dl>
      <details><summary>Extra options (most people skip this)</summary>
        <label className="fld">How is the winner decided?<select value={d.rule} onChange={e => set({ rule: e.target.value })}>
          <option value="most">Most votes wins</option><option value="half">Needs more than half the votes</option><option value="two-thirds">Needs two-thirds of the votes</option></select></label>
        <label className="fld">Fewest votes needed to be valid (quorum) <small>Leave empty if you have no such rule</small><input type="number" min="1" max={limits.votersPerElection} value={d.quorum} onChange={e => set({ quorum: e.target.value })} /></label>
        <label className="fld">Note to voters<textarea rows={2} maxLength={2000} value={d.desc} onChange={e => set({ desc: e.target.value })} /></label>
      </details></>
  };

  return (
    <div className="wizard">
      <div className="wbar"><i style={{ width: `${(step + 1) / STEPS.length * 100}%` }} /></div>
      <p className="lead">Step {step + 1} of {STEPS.length}</p>
      {view[STEPS[step]]()}
      {error && <div className="error-message" role="alert">{error}</div>}
      <div className="wnav">
        {step > 0 ? <button className="cancel-btn" onClick={() => { setError(''); setStep(step - 1); }}>Back</button> : <span />}
        <button className="submit-btn" disabled={busy} onClick={next}>{STEPS[step] !== 'review' ? 'Next' : busy ? 'Creating…' : 'Create election'}</button>
      </div>
    </div>
  );
}
