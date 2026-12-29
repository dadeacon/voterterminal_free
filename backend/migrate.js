// Creates the tables. Safe to run again.
'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const { pool } = require('./db');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 1,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS settings (
  id           BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),   -- one organization, one row
  org_name     TEXT NOT NULL DEFAULT 'My Organization',
  org_tagline  TEXT NOT NULL DEFAULT 'Official Ballot',
  logo_url     TEXT NOT NULL DEFAULT ''
);
INSERT INTO settings DEFAULT VALUES ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS elections (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  races        JSONB NOT NULL,
  ballot_mode  TEXT NOT NULL CHECK (ballot_mode IN ('anonymous','recorded')),
  affirmation  TEXT NOT NULL,
  quorum       INTEGER NOT NULL DEFAULT 0,
  start_time   TIMESTAMPTZ NOT NULL,
  end_time     TIMESTAMPTZ NOT NULL,
  closed_at    TIMESTAMPTZ,
  counted_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS voters (
  id            TEXT PRIMARY KEY,
  election_id   TEXT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  email         TEXT NOT NULL,
  name          TEXT NOT NULL,
  has_voted     BOOLEAN NOT NULL DEFAULT FALSE,
  voted_at      TIMESTAMPTZ,
  rejected      BOOLEAN NOT NULL DEFAULT FALSE,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (election_id, email)
);
-- voter_id is filled in only for recorded elections. It is always NULL for anonymous ones.
CREATE TABLE IF NOT EXISTS votes (
  id           TEXT PRIMARY KEY,
  election_id  TEXT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  voter_id     TEXT UNIQUE REFERENCES voters(id) ON DELETE CASCADE,
  choices      JSONB NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Sealed ballots and their key exist only until the count.
CREATE TABLE IF NOT EXISTS ballot_keys (
  election_id TEXT PRIMARY KEY REFERENCES elections(id) ON DELETE CASCADE,
  wrapped_key TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sealed_ballots (
  id            TEXT PRIMARY KEY,
  election_id   TEXT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  voter_id      TEXT NOT NULL UNIQUE REFERENCES voters(id) ON DELETE CASCADE,
  sealed        TEXT NOT NULL,
  rejected      BOOLEAN NOT NULL DEFAULT FALSE,
  reject_reason TEXT
);
CREATE TABLE IF NOT EXISTS activity_log (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  election_id TEXT REFERENCES elections(id) ON DELETE CASCADE,
  action      TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '',
  by_admin    TEXT NOT NULL,
  at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

(async () => {
  try {
    await pool.query(`BEGIN; ${SCHEMA} COMMIT;`);
    console.log('Database is ready.');
  } catch (err) {
    console.error('Database setup failed:', err.message);
    process.exitCode = 1;
  } finally { await pool.end(); }
})();
