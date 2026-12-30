// End-to-end tests. Starts its own temporary PostgreSQL and server; never touches your real database.
//   npm test
'use strict';
const { spawn, spawnSync } = require('child_process');
const assert = require('assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { Client } = require('pg');
const { tallyRace, toCsv } = require('../tally');
const BACK = path.join(__dirname, '..');
const PORT = Number(process.env.TEST_PORT) || 4310, PG = PORT + 1000, PW = 'correct horse battery';

(async () => {
  let pass = 0, failed = 0;
  const test = async (name, fn) => { try { await fn(); pass++; console.log('ok    ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n' + e.stack); } };

  const R = (rule, candidates = ['A', 'B', 'C']) => ({ id: 'r1', name: 'x', rule, candidates });
  const V = s => [...s].map(c => ({ r1: c }));
  await test('tally: most votes, ties, no votes', () => {
    assert.equal(tallyRace(R('most'), V('AAB')).winner, 'A');
    const t = tallyRace(R('most'), V('AABB')); assert.equal(t.winner, null); assert.deepEqual(t.tied, ['A', 'B']);
    const n = tallyRace(R('most'), []); assert.equal(n.winner, null); assert.deepEqual(n.tied, []); assert.equal(n.results.length, 3);
  });
  await test('tally: more than half, two-thirds', () => {
    assert.equal(tallyRace(R('half'), V('AABB')).winner, null); assert.equal(tallyRace(R('half'), V('AAB')).winner, 'A');
    assert.equal(tallyRace(R('half'), V('AABC')).winner, null);
    assert.equal(tallyRace(R('two-thirds'), V('AAB')).winner, 'A'); assert.equal(tallyRace(R('two-thirds'), V('AAABB')).winner, null);
  });
  await test('csv: quotes and disarms formulas', () => {
    assert.match(toCsv([['=1+1', 'a"b', '-x', 5]]), /"'=1\+1","a""b","'-x","5"/);
  });

  const installer = fs.readFileSync(path.join(BACK, '..', 'install.sh'), 'utf8');
  await test('installer downloads this version', () => assert.equal(installer.match(/^VERSION=(\S+)/m)[1], require('../package.json').version));

  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vtfree-'));
  const pg = new EmbeddedPostgres({ databaseDir: path.join(dir, 'pg'), user: 'vt', password: 'vt', port: PG, persistent: false, onLog() {}, onError() {} });
  let srv, sql, log = '';
  try {
    await pg.initialise(); await pg.start(); await pg.createDatabase('vt');
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, HOST: '127.0.0.1', PORT: String(PORT), DATABASE_SSL: 'false',
      DATABASE_URL: `postgresql://vt:vt@127.0.0.1:${PG}/vt`, JWT_SECRET: 'x'.repeat(40), BALLOT_SEAL_KEY: 'ab'.repeat(32) };
    const run = (args, input) => { const r = spawnSync('node', args, { cwd: BACK, env, input, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
    await test('database setup can run twice; admin tool adds an admin', () => {
      run(['migrate.js']); run(['migrate.js']);
      assert.match(run(['admin.js', 'Admin@Example.org', 'Test Club'], PW + '\n'), /added/);
    });
    sql = new Client({ connectionString: env.DATABASE_URL }); await sql.connect();
    srv = spawn('node', ['server.js'], { cwd: BACK, env });
    srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
    let n = 0;
    const api = async (method, url, body, token) => {
      n++; // a new visitor address each time, so the rate limits do not get in the way
      const r = await fetch(`http://127.0.0.1:${PORT}/api${url}`, { method, body: body && JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.${n >> 8}.${n & 255}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
      const raw = await r.text(); let j; try { j = JSON.parse(raw); } catch { j = raw; }
      return { status: r.status, body: j };
    };
    for (let i = 0; ; i++) { try { if ((await api('GET', '/health')).status === 200) break; } catch {} if (i > 80) throw new Error('server did not start\n' + log); await new Promise(r => setTimeout(r, 100)); }

    let admin = (await api('POST', '/admin/login', { email: 'admin@example.org', password: PW })).body.token;
    const base = o => ({ name: 'E', startTime: new Date(Date.now() - 6e4), endTime: new Date(Date.now() + 36e5), ballotMode: 'anonymous', races: [{ name: 'Chair', candidates: ['ANNA', 'BO', 'CY'] }], ...o });
    const make = async o => { const r = await api('POST', '/admin/elections', base(o), admin); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };
    const reg  = (el, i) => api('POST', '/voter/register', { electionId: el.id, email: `v${i}@example.org`, name: `Voter ${i}`, affirmed: true });
    const cast = (tok, pick) => api('POST', '/voter/vote', { choices: { r1: pick } }, tok);
    const list = async el => (await api('GET', `/admin/elections/${el.id}/ballots`, null, admin)).body;
    const act  = async (el, i, action, extra = {}) => { const b = (await list(el)).find(x => x.email === `v${i}@example.org`); return (await api('POST', `/admin/elections/${el.id}/ballots/${b.id}`, { action, password: PW, reason: 'not a member', ...extra }, admin)).status; };
    const dump = async () => { let s = ''; for (const t of ['voters', 'votes', 'sealed_ballots', 'ballot_keys', 'activity_log']) s += JSON.stringify((await sql.query(`SELECT * FROM ${t}`)).rows); return s; };
    const u = el => `/admin/elections/${el.id}`;

    await test('admin routes refuse strangers and voters', async () => {
      assert.equal((await api('GET', '/admin/elections')).status, 401);
      assert.equal((await api('POST', '/admin/login', { email: 'admin@example.org', password: 'nope' })).status, 401);
      assert.equal((await api('POST', '/admin/login', { email: { a: 1 }, password: ['x'] })).status, 401);
    });
    await test('bad elections refused, including more than one seat', async () => {
      for (const [o, s] of [[{ name: '' }, 400], [{ ballotMode: undefined }, 400], [{ endTime: new Date(1) }, 400], [{ races: [] }, 400], [{ quorum: 51 }, 400],
        [{ races: [{ name: 'x', candidates: ['a', 'A'] }] }, 400], [{ races: [{ name: 'x', candidates: ['a'] }] }, 400], [{ races: [{ name: 'x', candidates: ['a', 'b', 'c'], seats: 2 }] }, 403]])
        assert.equal((await api('POST', '/admin/elections', base(o), admin)).status, s, JSON.stringify(o));
    });
    let A; const tok = [];
    await test('only one election at a time, even when created together', async () => {
      const rs = await Promise.all([1, 2, 3].map(() => api('POST', '/admin/elections', base(), admin)));
      assert.deepEqual(rs.map(r => r.status).sort(), [201, 403, 403]); A = rs.find(r => r.status === 201).body;
    });
    await test('ballots are unreadable in the database while voting is open', async () => {
      const picks = ['ANNA', 'ANNA', 'ANNA', 'BO', 'BO', 'CY', 'BO'];
      for (let i = 0; i < picks.length; i++) { tok[i] = (await reg(A, i)).body.token; assert.equal((await cast(tok[i], picks[i])).status, 201); }
      assert.doesNotMatch(await dump(), /ANNA|"BO"|"CY"/);
      assert.equal((await sql.query('SELECT DISTINCT length(sealed) FROM sealed_ballots')).rowCount, 1);
    });
    await test('bad votes refused', async () => {
      const t = (await reg(A, 20)).body.token;
      for (const c of ['NOBODY', null, ['ANNA'], '']) assert.equal((await cast(t, c)).status, 400);
      assert.equal((await cast(admin, 'ANNA')).status, 403); assert.equal((await api('GET', '/admin/elections', null, t)).status, 401);
    });
    await test('one vote each, including at the same moment', async () => {
      assert.equal((await cast(tok[0], 'BO')).status, 409); assert.equal((await reg(A, 0)).status, 409);
      const t = (await reg(A, 21)).body.token; const rs = await Promise.all([1, 2, 3, 4].map(() => cast(t, 'CY')));
      assert.equal(rs.filter(r => r.status === 201).length, 1);
    });
    await test('somebody who registered but did not vote can come back', async () => { assert.equal((await reg(A, 20)).status, 201); });
    await test('results and csv hidden before the count', async () => {
      const r = (await api('GET', `${u(A)}/results`, null, admin)).body; assert.equal(r.sealed, true); assert.equal(r.races, undefined);
      assert.equal((await api('GET', `${u(A)}/results.csv`, null, admin)).status, 409);
      assert.doesNotMatch(JSON.stringify(await list(A)), /ANNA|sealed/);
    });
    await test('reject needs the password and a reason; restore and vote-again work', async () => {
      assert.equal(await act(A, 0, 'reject', { password: 'no' }), 403); assert.equal(await act(A, 0, 'reject', { reason: '' }), 400);
      assert.equal(await act(A, 0, 'reject'), 200); assert.equal(await act(A, 0, 'reject'), 409);
      assert.equal(await act(A, 3, 'reject'), 200); assert.equal(await act(A, 3, 'restore'), 200);
      assert.equal(await act(A, 5, 'revote'), 200); assert.equal((await cast(tok[5], 'BO')).status, 201);
    });
    await test('voter limit is 50, even in a rush', async () => {
      const rs = await Promise.all(Array.from({ length: 60 }, (_, i) => reg(A, 100 + i)));
      assert.equal(rs.filter(r => r.status === 201).length, 41); // 9 were already registered
      assert.equal((await sql.query('SELECT COUNT(*)::int n FROM voters')).rows[0].n, 50);
    });
    await test('removing a no-show frees a place; a voter who voted cannot be removed', async () => {
      const vs = (await api('GET', `${u(A)}/voters`, null, admin)).body;
      assert.equal((await api('DELETE', `${u(A)}/voters/${vs.find(v => v.voted).id}`, null, admin)).status, 409);
      assert.equal((await api('DELETE', `${u(A)}/voters/${vs.find(v => !v.voted).id}`, null, admin)).status, 200);
      assert.equal((await reg(A, 300)).status, 201); assert.equal((await reg(A, 301)).status, 403);
    });
    await test('no count while open; closing stops votes and shows no totals', async () => {
      assert.equal((await api('POST', `${u(A)}/count`, { password: PW }, admin)).status, 409);
      const late = (await reg(A, 300)).body.token;
      assert.equal((await api('POST', `${u(A)}/close`, {}, admin)).status, 200);
      assert.equal((await cast(late, 'BO')).status, 400);
      assert.equal((await api('GET', `${u(A)}/results`, null, admin)).body.sealed, true);
    });
    await test('count is right, final, and leaves no link to voters', async () => {
      assert.equal((await api('POST', `${u(A)}/count`, { password: 'no' }, admin)).status, 403);
      const c = await api('POST', `${u(A)}/count`, { password: PW }, admin); assert.deepEqual(c.body, { counted: 7, rejected: 1 });
      const r = (await api('GET', `${u(A)}/results`, null, admin)).body, by = Object.fromEntries(r.races[0].results.map(x => [x.candidate, x.votes]));
      assert.deepEqual(by, { BO: 4, ANNA: 2, CY: 1 }); assert.equal(r.races[0].winner, 'BO');
      const q = async s => (await sql.query(s)).rows[0].n;
      assert.equal(await q('SELECT COUNT(voter_id)::int n FROM votes'), 0); assert.equal(await q('SELECT COUNT(*)::int n FROM sealed_ballots'), 0);
      assert.equal(await q('SELECT COUNT(*)::int n FROM ballot_keys'), 0); assert.equal(await q('SELECT COUNT(DISTINCT submitted_at)::int n FROM votes'), 1);
      assert.equal((await api('POST', `${u(A)}/count`, { password: PW }, admin)).status, 409);
    });
    await test('csv has results and no names for an anonymous election', async () => {
      const r = await api('GET', `${u(A)}/results.csv`, null, admin); assert.equal(r.status, 200); assert.match(r.body, /"BO","4","57.1"/); assert.doesNotMatch(r.body, /example\.org/);
    });
    await test('a very small anonymous count asks first', async () => {
      const S = await make(); await cast((await reg(S, 1)).body.token, 'BO'); await api('POST', `${u(S)}/close`, {}, admin);
      const r = await api('POST', `${u(S)}/count`, { password: PW }, admin); assert.equal(r.status, 409); assert.equal(r.body.code, 'SMALL_ELECTION');
      assert.equal((await api('POST', `${u(S)}/count`, { password: PW, confirmSmall: true }, admin)).status, 200);
    });
    await test('recorded election: notice shown, live totals, votes listed with names', async () => {
      const B = await make({ ballotMode: 'recorded', races: [{ name: 'Budget', candidates: ['Yes', 'No'], rule: 'two-thirds' }] });
      assert.match((await api('GET', '/elections')).body[0].affirmation, /recorded vote/);
      assert.equal((await api('POST', '/voter/register', { electionId: B.id, email: 'z@example.org', name: 'Z' })).status, 400);
      for (const [i, p] of [[1, 'Yes'], [2, 'Yes'], [3, 'No']]) await cast((await reg(B, i)).body.token, p);
      const r = (await api('GET', `${u(B)}/results`, null, admin)).body; assert.equal(r.races[0].winner, 'Yes'); assert.equal(r.recorded.length, 3); assert.equal(r.recorded[0].name, 'Voter 1');
      assert.match((await api('GET', `${u(B)}/results.csv`, null, admin)).body, /"Voter 3","v3@example.org","No"/);
      assert.equal((await api('POST', `${u(B)}/count`, { password: PW }, admin)).status, 400);
      assert.equal((await api('DELETE', u(B), { password: PW }, admin)).status, 200);
      assert.equal((await sql.query('SELECT COUNT(*)::int n FROM votes WHERE election_id=$1', [B.id])).rows[0].n, 0);
    });
    await test('future election cannot be voted in yet', async () => {
      const F = await make({ startTime: new Date(Date.now() + 36e5), endTime: new Date(Date.now() + 72e5) }); assert.equal((await reg(F, 1)).status, 400);
    });
    await test('settings, second admin, and a password change signs out old sessions', async () => {
      assert.equal((await api('PUT', '/admin/settings', { orgName: 'Club', logoUrl: 'javascript:alert(1)' }, admin)).status, 400);
      assert.equal((await api('PUT', '/admin/settings', { orgName: 'Club' }, admin)).status, 200); assert.equal((await api('GET', '/config')).body.orgName, 'Club');
      assert.equal((await api('POST', '/admin/admins', { email: 'two@example.org', newPassword: 'another-one', password: PW }, admin)).status, 201);
      assert.equal((await api('PUT', '/admin/password', { password: PW, newPassword: 'brand-new-pass' }, admin)).status, 200);
      assert.equal((await api('GET', '/admin/me', null, admin)).status, 401);
      assert.equal((await api('POST', '/admin/login', { email: 'admin@example.org', password: 'brand-new-pass' })).status, 200);
    });
    await test('removing an admin needs the password', async () => {
      admin = (await api('POST', '/admin/login', { email: 'admin@example.org', password: 'brand-new-pass' })).body.token;
      const two = (await api('GET', '/admin/admins', null, admin)).body.find(a => a.email === 'two@example.org');
      assert.equal((await api('DELETE', `/admin/admins/${two.id}`, {}, admin)).status, 403);
      assert.equal((await api('DELETE', `/admin/admins/${two.id}`, { password: 'wrong' }, admin)).status, 403);
      assert.equal((await api('DELETE', `/admin/admins/${two.id}`, { password: 'brand-new-pass' }, admin)).status, 200);
      assert.equal((await api('GET', '/admin/admins', null, admin)).body.length, 1);
    });
    await test('no winner without a quorum; installer sees an open election', async () => {
      for (const e of (await api('GET', '/admin/elections', null, admin)).body) if (e.status !== 'ended') await api('POST', `/admin/elections/${e.id}/close`, {}, admin);
      const open = async () => Number((await sql.query(installer.match(/^OPEN_NOW="(.+)"$/m)[1])).rows[0].count);
      assert.equal(await open(), 0);
      const e = await make({ ballotMode: 'recorded', quorum: 2 }); assert.equal(await open(), 1);
      const { token } = (await api('POST', '/voter/register', { electionId: e.id, email: 'q@example.org', name: 'Q', affirmed: true })).body;
      assert.equal((await api('POST', '/voter/vote', { choices: { r1: 'BO' } }, token)).status, 201);
      assert.equal((await api('GET', `/admin/elections/${e.id}/results`, null, admin)).body.races[0].winner, 'BO'); // still leading
      await api('POST', `/admin/elections/${e.id}/close`, {}, admin); assert.equal(await open(), 0);
      const r = (await api('GET', `/admin/elections/${e.id}/results`, null, admin)).body;
      assert.equal(r.quorumMet, false); assert.equal(r.races[0].winner, null); assert.equal(r.races[0].results[0].votes, 1);
      assert.doesNotMatch((await api('GET', `/admin/elections/${e.id}/results.csv`, null, admin)).body, /"Winner"/);
    });
    await test('sign-in limit covers a whole IPv6 network', async () => {
      const tryFrom = async ip => (await fetch(`http://127.0.0.1:${PORT}/api/admin/login`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip } })).status;
      for (let i = 1; i <= 10; i++) assert.equal(await tryFrom(`2001:db8:0:${i}::${i}`), 401);
      assert.equal(await tryFrom('2001:db8:0:b::b'), 429); assert.equal(await tryFrom('2001:db9::1'), 401);
    });
    await test('server logged no errors', () => assert.doesNotMatch(log, /Error|error/));
  } finally {
    srv?.kill(); await sql?.end(); await pg.stop().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(`\n${pass} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
