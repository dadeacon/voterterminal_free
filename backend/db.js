// Data access. Anything that must not race takes a lock on the election row.
'use strict';
const { Pool } = require('pg');
const { randomBytes } = require('crypto');
const seal   = require('./ballot-seal');
const limits = require('./limits');

if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is not set. See .env.example.'); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10, ssl: process.env.DATABASE_SSL === 'true' });
pool.on('error', err => console.error('[db]', err.message));

const newId = prefix => `${prefix}_${randomBytes(12).toString('hex')}`;

class AppError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { client.release(); }
}

function shape(r) {
  const now = new Date();
  const status = r.closed_at || r.end_time <= now ? 'ended' : r.start_time > now ? 'scheduled' : 'active';
  return { id: r.id, name: r.name, description: r.description, races: r.races, ballotMode: r.ballot_mode, affirmation: r.affirmation,
    quorum: r.quorum, startTime: r.start_time, endTime: r.closed_at && r.closed_at < r.end_time ? r.closed_at : r.end_time,
    countedAt: r.counted_at, status, sealed: r.ballot_mode === 'anonymous' && !r.counted_at,
    registered: r.registered, voted: r.voted };
}

const ELECTIONS = `SELECT e.*, (SELECT COUNT(*)::int FROM voters v WHERE v.election_id=e.id) registered,
  (SELECT COUNT(*)::int FROM voters v WHERE v.election_id=e.id AND v.has_voted) voted FROM elections e`;
const log = (c, electionId, action, by, detail = '') =>
  c.query('INSERT INTO activity_log (election_id,action,detail,by_admin) VALUES ($1,$2,$3,$4)', [electionId, action, detail, by]);

async function lockElection(c, id, mode = 'UPDATE') {
  const { rows } = await c.query(`SELECT * FROM elections WHERE id=$1 FOR ${mode}`, [id]);
  if (!rows[0]) throw new AppError(404, 'Election not found.');
  return shape(rows[0]);
}
function mustBeOpen(e) {
  if (e.status === 'scheduled') throw new AppError(400, 'Voting has not started yet.');
  if (e.status === 'ended') throw new AppError(400, 'Voting has closed.');
}
async function lockSealed(c, id) {
  const e = await lockElection(c, id);
  if (e.ballotMode !== 'anonymous') throw new AppError(400, 'This is a recorded election. It has no sealed ballots.');
  if (e.countedAt) throw new AppError(409, 'The ballots have been counted and can no longer be matched to a voter.');
  return e;
}
const keyFor = async (c, id) => {
  const { rows } = await c.query('SELECT wrapped_key FROM ballot_keys WHERE election_id=$1', [id]);
  if (!rows[0]) throw new Error('ballot key missing');
  return rows[0].wrapped_key;
};

const elections = {
  async all()    { return (await pool.query(`${ELECTIONS} ORDER BY e.created_at DESC`)).rows.map(shape); },
  async get(id) {
    const { rows } = await pool.query(`${ELECTIONS} WHERE e.id=$1`, [id]);
    if (!rows[0]) throw new AppError(404, 'Election not found.');
    return shape(rows[0]);
  },
  async create(e, by) {
    const id = newId('election');
    await tx(async c => {
      await c.query('SELECT pg_advisory_xact_lock(7201)'); // one creation at a time, so the limit holds
      const { rows } = await c.query('SELECT COUNT(*)::int n FROM elections WHERE closed_at IS NULL AND end_time > NOW()');
      if (rows[0].n >= limits.activeElections)
        throw new AppError(403, 'The free edition runs one election at a time. Close or delete the current one first.', 'LIMIT');
      await c.query(`INSERT INTO elections (id,name,description,races,ballot_mode,affirmation,quorum,start_time,end_time)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, e.name, e.description, JSON.stringify(e.races), e.ballotMode, e.affirmation, e.quorum, e.startTime, e.endTime]);
      if (e.ballotMode === 'anonymous') await c.query('INSERT INTO ballot_keys VALUES ($1,$2)', [id, seal.newWrappedKey(id)]);
      await log(c, id, 'created', by);
    });
    return this.get(id);
  },
  async rename(id, name, description, by) {
    await tx(async c => {
      await lockElection(c, id);
      await c.query('UPDATE elections SET name=$2, description=$3 WHERE id=$1', [id, name, description]);
      await log(c, id, 'renamed', by, name);
    });
    return this.get(id);
  },
  async close(id, by) {
    await tx(async c => {
      if ((await lockElection(c, id)).status === 'ended') throw new AppError(409, 'This election is already closed.');
      await c.query('UPDATE elections SET closed_at=NOW() WHERE id=$1', [id]);
      await log(c, id, 'closed', by);
    });
    return this.get(id);
  },
  async remove(id) {
    if (!(await pool.query('DELETE FROM elections WHERE id=$1', [id])).rowCount) throw new AppError(404, 'Election not found.');
  },
  async activity(id) {
    return (await pool.query('SELECT action, detail, by_admin AS "by", at FROM activity_log WHERE election_id=$1 ORDER BY id', [id])).rows;
  }
};

const voters = {
  // A person who registered but has not voted can come back and finish.
  async register(electionId, email, name) {
    return tx(async c => {
      const e = await lockElection(c, electionId);
      mustBeOpen(e);
      const { rows } = await c.query('SELECT * FROM voters WHERE election_id=$1 AND email=$2', [electionId, email]);
      if (rows[0]?.has_voted) throw new AppError(409, 'A vote has already been cast with this email.');
      if (rows[0]) return rows[0].id;
      const n = (await c.query('SELECT COUNT(*)::int n FROM voters WHERE election_id=$1', [electionId])).rows[0].n;
      if (n >= limits.votersPerElection)
        throw new AppError(403, `This election is full. The free edition allows ${limits.votersPerElection} voters per election.`, 'LIMIT');
      const id = newId('voter');
      await c.query('INSERT INTO voters (id,election_id,email,name) VALUES ($1,$2,$3,$4)', [id, electionId, email, name]);
      return id;
    });
  },
  async list(electionId) {
    return (await pool.query(`SELECT id, name, email, has_voted AS voted, voted_at AS "votedAt", rejected
      FROM voters WHERE election_id=$1 ORDER BY has_voted DESC, lower(name), email`, [electionId])).rows;
  },
  // Frees a place taken by somebody who should not be voting. Only possible before they vote.
  async remove(electionId, voterId, by) {
    await tx(async c => {
      await lockElection(c, electionId);
      const { rows } = await c.query('DELETE FROM voters WHERE id=$1 AND election_id=$2 AND NOT has_voted RETURNING email', [voterId, electionId]);
      if (!rows[0]) throw new AppError(409, 'Only somebody who has not voted can be removed.');
      await log(c, electionId, 'registration removed', by, rows[0].email);
    });
  }
};

const ballots = {
  async cast(electionId, voterId, choices) {
    await tx(async c => {
      const e = await lockElection(c, electionId);
      mustBeOpen(e);
      const { rowCount } = await c.query(
        'UPDATE voters SET has_voted=TRUE, voted_at=NOW() WHERE id=$1 AND election_id=$2 AND NOT has_voted', [voterId, electionId]);
      if (!rowCount) throw new AppError(409, 'Your vote has already been cast, or your registration was removed.');
      if (e.ballotMode === 'recorded') {
        await c.query('INSERT INTO votes (id,election_id,voter_id,choices) VALUES ($1,$2,$3,$4)',
          [newId('vote'), electionId, voterId, JSON.stringify(choices)]);
      } else {
        const id = newId('env');
        await c.query('INSERT INTO sealed_ballots (id,election_id,voter_id,sealed) VALUES ($1,$2,$3,$4)',
          [id, electionId, voterId, seal.sealBallot(await keyFor(c, electionId), electionId, id, choices)]);
      }
    });
  },
  // Who has a ballot in the box. Never returns what is inside.
  async listSealed(electionId) {
    return (await pool.query(`SELECT s.id, v.name, v.email, s.rejected, s.reject_reason AS "rejectReason"
      FROM sealed_ballots s JOIN voters v ON v.id=s.voter_id WHERE s.election_id=$1 ORDER BY lower(v.name), v.email`, [electionId])).rows;
  },
  async setRejected(electionId, ballotId, { rejected, reason, allowRevote, by }) {
    await tx(async c => {
      const e = await lockSealed(c, electionId);
      if (allowRevote) mustBeOpen(e);
      const { rows } = await c.query(`SELECT s.*, v.email FROM sealed_ballots s JOIN voters v ON v.id=s.voter_id
        WHERE s.id=$1 AND s.election_id=$2`, [ballotId, electionId]);
      const b = rows[0];
      if (!b) throw new AppError(404, 'Ballot not found.');
      if (b.rejected === rejected) throw new AppError(409, rejected ? 'This ballot is already rejected.' : 'This ballot is not rejected.');
      if (allowRevote) {
        await c.query('DELETE FROM sealed_ballots WHERE id=$1', [b.id]);
        await c.query('UPDATE voters SET has_voted=FALSE, voted_at=NULL WHERE id=$1', [b.voter_id]);
      } else {
        await c.query('UPDATE sealed_ballots SET rejected=$2, reject_reason=$3 WHERE id=$1', [b.id, rejected, rejected ? reason : null]);
        await c.query('UPDATE voters SET rejected=$2 WHERE id=$1', [b.voter_id, rejected]);
      }
      await log(c, electionId, !rejected ? 'ballot restored' : allowRevote ? 'ballot discarded, may vote again' : 'ballot rejected', by, `${b.email}: ${reason}`);
    });
  },
  // One-way. After this commits, no table links an anonymous voter to a ballot.
  async count(electionId, { by, confirmSmall }) {
    return tx(async c => {
      const e = await lockSealed(c, electionId);
      if (e.status !== 'ended') throw new AppError(409, 'Voting is still open. Close the election before counting.');
      const { rows } = await c.query('SELECT id, sealed, rejected FROM sealed_ballots WHERE election_id=$1', [electionId]);
      const accepted = rows.filter(r => !r.rejected);
      if (accepted.length && accepted.length < 5 && !confirmSmall)
        throw new AppError(409, `Only ${accepted.length} ballot${accepted.length === 1 ? ' was' : 's were'} accepted, so the totals may reveal how people voted.`, 'SMALL_ELECTION');
      const key  = accepted.length ? await keyFor(c, electionId) : null;
      const open = seal.shuffle(accepted.map(r => seal.openBallot(key, electionId, r.id, r.sealed)));
      const when = new Date(); // the same time on every row
      for (const choices of open)
        await c.query('INSERT INTO votes (id,election_id,choices,submitted_at) VALUES ($1,$2,$3,$4)', [newId('vote'), electionId, JSON.stringify(choices), when]);
      await c.query('DELETE FROM sealed_ballots WHERE election_id=$1', [electionId]);
      await c.query('DELETE FROM ballot_keys WHERE election_id=$1', [electionId]);
      await c.query('UPDATE elections SET counted_at=$2 WHERE id=$1', [electionId, when]);
      await log(c, electionId, 'counted', by, `${open.length} counted, ${rows.length - open.length} rejected`);
      return { counted: open.length, rejected: rows.length - open.length };
    });
  },
  async votes(electionId) {
    return (await pool.query(`SELECT t.choices, v.name, v.email FROM votes t LEFT JOIN voters v ON v.id=t.voter_id
      WHERE t.election_id=$1 ORDER BY lower(v.name), v.email, t.id`, [electionId])).rows;
  }
};

const pickAdmin = r => r && { id: r.id, email: r.email, passwordHash: r.password_hash, tokenVersion: r.token_version };
const admins = {
  async byEmail(email) { return pickAdmin((await pool.query('SELECT * FROM admins WHERE email=$1', [email])).rows[0]); },
  async byId(id)       { return pickAdmin((await pool.query('SELECT * FROM admins WHERE id=$1', [id])).rows[0]); },
  async list()         { return (await pool.query('SELECT id, email FROM admins ORDER BY created_at')).rows; },
  async create(email, hash) {
    const { rowCount } = await pool.query('INSERT INTO admins (id,email,password_hash) VALUES ($1,$2,$3) ON CONFLICT (email) DO NOTHING', [newId('admin'), email, hash]);
    if (!rowCount) throw new AppError(409, 'An admin with that email already exists.');
  },
  // Raising token_version signs that admin out everywhere.
  async setPassword(email, hash) {
    return (await pool.query('UPDATE admins SET password_hash=$2, token_version=token_version+1 WHERE email=$1', [email, hash])).rowCount > 0;
  },
  async remove(id) { await pool.query('DELETE FROM admins WHERE id=$1', [id]); }
};

const settings = {
  async get() { return (await pool.query('SELECT org_name AS "orgName", org_tagline AS "orgTagline", logo_url AS "logoUrl" FROM settings')).rows[0]; },
  async set(s) { await pool.query('UPDATE settings SET org_name=$1, org_tagline=$2, logo_url=$3', [s.orgName, s.orgTagline, s.logoUrl]); }
};

module.exports = { pool, AppError, elections, voters, ballots, admins, settings };
