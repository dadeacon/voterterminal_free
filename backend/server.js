// VoterTerminal Free: one organization, one election at a time, up to 50 voters.
'use strict';
const path = require('path'), fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express   = require('express');
const helmet    = require('helmet');
const bcrypt    = require('bcryptjs');
const jwt       = require('jsonwebtoken');
const { rateLimit } = require('express-rate-limit');
const { randomBytes } = require('crypto');
const seal   = require('./ballot-seal');
const limits = require('./limits');
const { tally, toCsv } = require('./tally');
const { pool, AppError, elections, voters, ballots, admins, settings } = require('./db');

const JWT_SECRET = process.env.JWT_SECRET || '';
if (JWT_SECRET.length < 32) { console.error('JWT_SECRET must be at least 32 characters. See .env.example.'); process.exit(1); }
try { seal.masterKey(); } catch (err) { console.error(err.message); process.exit(1); }

const app = express();
app.set('trust proxy', 'loopback'); // only a web server on this machine may say who the visitor is
app.use(helmet({ contentSecurityPolicy: { directives: {
  'img-src': ["'self'", 'data:', 'https:'],
  'upgrade-insecure-requests': null // would break plain-http use on a local network
} } }));
app.use(express.json({ limit: '200kb' }));
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

const limiter = (max, message) => rateLimit({ windowMs: 15 * 60 * 1000, limit: max, standardHeaders: true, legacyHeaders: false, message: { error: message } });
const loginLimiter  = limiter(10, 'Too many sign-in attempts. Please wait 15 minutes.');
// A whole meeting may share one internet address, so this has to allow a full election.
const voterLimiter  = limiter(200, 'Too many attempts from this network. Please wait 15 minutes.');
const actionLimiter = limiter(60, 'Too many attempts. Please wait 15 minutes.');

const wrap = fn => (req, res, next) => fn(req, res, next).catch(next);
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const asEmail = v => {
  const e = text(v, 254).toLowerCase();
  if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(e)) throw new AppError(400, 'Enter a valid email address.');
  return e;
};
const asPassword = v => {
  if (typeof v !== 'string' || v.length < 8 || Buffer.byteLength(v) > 72) throw new AppError(400, 'The password must be 8 to 72 characters.');
  return v;
};
const readToken = req => {
  const raw = (req.headers.authorization || '').replace(/^Bearer /, '');
  try { return jwt.verify(raw, JWT_SECRET, { algorithms: ['HS256'] }); } catch { throw new AppError(401, 'Please sign in again.'); }
};

const adminOnly = wrap(async (req, _res, next) => {
  const t = readToken(req);
  const admin = t.role === 'admin' ? await admins.byId(t.id) : null;
  if (!admin || admin.tokenVersion !== t.v) throw new AppError(401, 'Please sign in again.');
  req.admin = admin;
  next();
});
const confirmPassword = async req => {
  if (typeof req.body.password !== 'string' || !(await bcrypt.compare(req.body.password, req.admin.passwordHash)))
    throw new AppError(403, 'That password is not correct.');
};

// ---- Public ----

app.get('/api/health', wrap(async (_req, res) => { await pool.query('SELECT 1'); res.json({ status: 'ok' }); }));
app.get('/api/config', wrap(async (_req, res) => res.json({ ...(await settings.get()), limits })));

const forVoter = e => ({ id: e.id, name: e.name, description: e.description, races: e.races, ballotMode: e.ballotMode,
  affirmation: e.affirmation, startTime: e.startTime, endTime: e.endTime, status: e.status });
app.get('/api/elections', wrap(async (_req, res) => res.json((await elections.all()).filter(e => e.status !== 'ended').map(forVoter))));

app.post('/api/voter/register', voterLimiter, wrap(async (req, res) => {
  const email = asEmail(req.body.email), name = text(req.body.name, 120), electionId = text(req.body.electionId, 80);
  if (!name) throw new AppError(400, 'Enter your name.');
  if (req.body.affirmed !== true) throw new AppError(400, 'Please confirm the statement before you vote.');
  const voterId = await voters.register(electionId, email, name);
  res.status(201).json({ token: jwt.sign({ role: 'voter', voterId, electionId }, JWT_SECRET, { expiresIn: '4h' }) });
}));

app.post('/api/voter/vote', voterLimiter, wrap(async (req, res) => {
  const t = readToken(req);
  if (t.role !== 'voter') throw new AppError(403, 'Please register to vote first.');
  const election = await elections.get(t.electionId), given = req.body.choices || {}, choices = {};
  for (const race of election.races) {
    if (typeof given[race.id] !== 'string' || !race.candidates.includes(given[race.id])) throw new AppError(400, `Make a choice for “${race.name}”.`);
    choices[race.id] = given[race.id];
  }
  await ballots.cast(election.id, t.voterId, choices);
  // Not stored, so it cannot lead anybody to the ballot.
  res.status(201).json({ receipt: randomBytes(6).toString('hex').toUpperCase() });
}));

// ---- Admin account ----

const DUMMY_HASH = bcrypt.hashSync(randomBytes(16).toString('hex'), 12);
app.post('/api/admin/login', loginLimiter, wrap(async (req, res) => {
  const admin = await admins.byEmail(text(req.body.email, 254).toLowerCase());
  const ok = await bcrypt.compare(typeof req.body.password === 'string' ? req.body.password : '', admin ? admin.passwordHash : DUMMY_HASH);
  if (!admin || !ok) throw new AppError(401, 'Wrong email or password.');
  res.json({ token: jwt.sign({ role: 'admin', id: admin.id, v: admin.tokenVersion }, JWT_SECRET, { expiresIn: '12h' }) });
}));
app.get('/api/admin/me', adminOnly, wrap(async (req, res) => res.json({ id: req.admin.id, email: req.admin.email })));
app.put('/api/admin/password', actionLimiter, adminOnly, wrap(async (req, res) => {
  await confirmPassword(req);
  await admins.setPassword(req.admin.email, await bcrypt.hash(asPassword(req.body.newPassword), 12));
  res.json({ success: true });
}));
app.get('/api/admin/admins', adminOnly, wrap(async (_req, res) => res.json(await admins.list())));
app.post('/api/admin/admins', actionLimiter, adminOnly, wrap(async (req, res) => {
  await confirmPassword(req);
  await admins.create(asEmail(req.body.email), await bcrypt.hash(asPassword(req.body.newPassword), 12));
  res.status(201).json({ success: true });
}));
app.delete('/api/admin/admins/:id', actionLimiter, adminOnly, wrap(async (req, res) => {
  await confirmPassword(req);
  if (req.params.id === req.admin.id) throw new AppError(400, 'You cannot remove your own account.');
  await admins.remove(req.params.id);
  res.json({ success: true });
}));
app.put('/api/admin/settings', adminOnly, wrap(async (req, res) => {
  const s = { orgName: text(req.body.orgName, 120), orgTagline: text(req.body.orgTagline, 160), logoUrl: text(req.body.logoUrl, 500) };
  if (!s.orgName) throw new AppError(400, 'Enter your organization’s name.');
  if (s.logoUrl && !/^https:\/\//i.test(s.logoUrl)) throw new AppError(400, 'The logo address must start with https://');
  await settings.set(s);
  res.json(s);
}));

// ---- Elections ----

const AFFIRMATION = 'I affirm that I am eligible to vote in this election and will vote only once.';
const RECORDED    = 'I understand this is a recorded vote: election administrators can see how I voted.';

function readElection(b) {
  const e = { name: text(b.name, 200), description: text(b.description, 2000), ballotMode: b.ballotMode,
    startTime: new Date(b.startTime), endTime: new Date(b.endTime), quorum: b.quorum ? Number(b.quorum) : 0 };
  if (!e.name) throw new AppError(400, 'Give this election a name.');
  if (!['anonymous', 'recorded'].includes(e.ballotMode)) throw new AppError(400, 'Choose an anonymous or a recorded vote.');
  if (!b.startTime || !b.endTime || isNaN(e.startTime) || isNaN(e.endTime)) throw new AppError(400, 'Choose when voting opens and closes.');
  if (e.endTime <= e.startTime || e.endTime <= new Date()) throw new AppError(400, 'Voting has to close after it opens, and in the future.');
  if (!Number.isInteger(e.quorum) || e.quorum < 0 || e.quorum > limits.votersPerElection)
    throw new AppError(400, `The quorum must be a whole number up to ${limits.votersPerElection}.`);
  if (!Array.isArray(b.races) || !b.races.length || b.races.length > 20) throw new AppError(400, 'Add between 1 and 20 positions or questions.');
  e.races = b.races.map((r, i) => {
    const race = { id: `r${i + 1}`, name: text(r?.name, 200), rule: r?.rule || 'most',
      candidates: (Array.isArray(r?.candidates) ? r.candidates : []).map(c => text(c, 200)).filter(Boolean) };
    if (!race.name) throw new AppError(400, 'Every position or question needs a name.');
    if (Number(r.seats || 1) !== 1) throw new AppError(403, 'The free edition elects one winner per position.', 'LIMIT');
    if (!['most', 'half', 'two-thirds'].includes(race.rule)) throw new AppError(400, 'Unknown rule for deciding the winner.');
    if (race.candidates.length < 2 || race.candidates.length > 50) throw new AppError(400, `“${race.name}” needs between 2 and 50 choices.`);
    if (new Set(race.candidates.map(c => c.toLowerCase())).size !== race.candidates.length) throw new AppError(400, `“${race.name}” lists the same choice twice.`);
    return race;
  });
  e.affirmation = e.ballotMode === 'recorded' ? `${AFFIRMATION} ${RECORDED}` : AFFIRMATION;
  return e;
}

app.get('/api/admin/elections', adminOnly, wrap(async (_req, res) => res.json(await elections.all())));
app.post('/api/admin/elections', adminOnly, wrap(async (req, res) => res.status(201).json(await elections.create(readElection(req.body), req.admin.email))));
app.put('/api/admin/elections/:id', adminOnly, wrap(async (req, res) => {
  const name = text(req.body.name, 200);
  if (!name) throw new AppError(400, 'Give this election a name.');
  res.json(await elections.rename(req.params.id, name, text(req.body.description, 2000), req.admin.email));
}));
app.post('/api/admin/elections/:id/close', adminOnly, wrap(async (req, res) => res.json(await elections.close(req.params.id, req.admin.email))));
app.delete('/api/admin/elections/:id', actionLimiter, adminOnly, wrap(async (req, res) => {
  await confirmPassword(req);
  await elections.remove(req.params.id);
  res.json({ success: true });
}));
app.get('/api/admin/elections/:id/voters', adminOnly, wrap(async (req, res) => res.json(await voters.list((await elections.get(req.params.id)).id))));
app.delete('/api/admin/elections/:id/voters/:voterId', adminOnly, wrap(async (req, res) => {
  await voters.remove(req.params.id, req.params.voterId, req.admin.email);
  res.json({ success: true });
}));
app.get('/api/admin/elections/:id/activity', adminOnly, wrap(async (req, res) => res.json(await elections.activity(req.params.id))));

// ---- Sealed ballots: review, then count ----

app.get('/api/admin/elections/:id/ballots', adminOnly, wrap(async (req, res) => res.json(await ballots.listSealed((await elections.get(req.params.id)).id))));
app.post('/api/admin/elections/:id/ballots/:ballotId', actionLimiter, adminOnly, wrap(async (req, res) => {
  await confirmPassword(req);
  const { action } = req.body, reason = text(req.body.reason, 500);
  if (!['reject', 'restore', 'revote'].includes(action)) throw new AppError(400, 'Unknown action.');
  if (reason.length < 5) throw new AppError(400, 'Write a short reason. It is kept in the activity log.');
  await ballots.setRejected(req.params.id, req.params.ballotId, { rejected: action !== 'restore', allowRevote: action === 'revote', reason, by: req.admin.email });
  res.json({ success: true });
}));
app.post('/api/admin/elections/:id/count', actionLimiter, adminOnly, wrap(async (req, res) => {
  await confirmPassword(req);
  res.json(await ballots.count(req.params.id, { by: req.admin.email, confirmSmall: req.body.confirmSmall === true }));
}));

// ---- Results ----

async function resultsFor(id) {
  const e = await elections.get(id);
  if (e.sealed) return { election: e, sealed: true };
  const rows = await ballots.votes(id);
  const quorumMet = rows.length >= e.quorum, races = tally(e.races, rows.map(r => r.choices));
  // Too few ballots: show the totals, but nobody wins.
  if (e.status === 'ended' && !quorumMet) for (const race of races) Object.assign(race, { winner: null, tied: [] });
  return { election: e, sealed: false, counted: rows.length, quorumMet, races,
    ...(e.ballotMode === 'recorded' ? { recorded: rows } : {}) };
}
app.get('/api/admin/elections/:id/results', adminOnly, wrap(async (req, res) => res.json(await resultsFor(req.params.id))));
app.get('/api/admin/elections/:id/results.csv', adminOnly, wrap(async (req, res) => {
  const r = await resultsFor(req.params.id), e = r.election;
  if (r.sealed) throw new AppError(409, 'The ballots have not been counted yet.');
  const RULES = { most: 'Most votes wins', half: 'More than half', 'two-thirds': 'Two-thirds' };
  const rows = [['Election', e.name], ['Type', e.ballotMode === 'recorded' ? 'Recorded vote' : 'Anonymous vote'],
    ['Status', e.status === 'ended' ? 'Final' : 'Voting still open'], ['Closes / closed', e.endTime.toISOString()],
    ['Registered voters', e.registered], ['Ballots counted', r.counted],
    ...(e.quorum ? [['Quorum', e.quorum], ['Quorum met', r.quorumMet ? 'Yes' : 'No']] : []),
    [], ['Position or question', 'Choice', 'Votes', 'Percent', 'Rule', 'Result']];
  for (const race of r.races) for (const c of race.results)
    rows.push([race.raceName, c.candidate, c.votes, race.total ? (c.votes / race.total * 100).toFixed(1) : '0.0', RULES[race.rule],
      race.winner === c.candidate ? 'Winner' : race.tied.includes(c.candidate) ? 'Tied' : '']);
  if (r.recorded) {
    rows.push([], ['Name', 'Email', ...e.races.map(x => x.name)]);
    for (const v of r.recorded) rows.push([v.name, v.email, ...e.races.map(x => v.choices[x.id])]);
  }
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="results.csv"' }).send(toCsv(rows));
}));

app.use('/api', (_req, _res, next) => next(new AppError(404, 'Not found.')));

// ---- Web pages ----

const DIST = path.join(__dirname, '..', 'frontend', 'dist');
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get('*', (_req, res) => res.sendFile(path.join(DIST, 'index.html')));
}

app.use((err, _req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err instanceof AppError ? err.message : status < 500 ? 'That request could not be read.' : 'Something went wrong. Please try again.', code: err.code && err instanceof AppError ? err.code : undefined });
});

const port = Number(process.env.PORT) || 3100, host = process.env.HOST || '127.0.0.1';
const server = app.listen(port, host, () => console.log(`VoterTerminal Free is running on http://${host}:${port}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => pool.end().then(() => process.exit(0))));
