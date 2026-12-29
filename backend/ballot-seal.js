// Sealed ballots ("mail-in envelope" model) for anonymous elections.
//
// While voting is open a ballot exists only as an AES-256-GCM envelope that is tied to the
// voter, so an admin can reject it without seeing the choices. Counting opens every accepted
// envelope at once, stores the choices shuffled with fresh IDs, and destroys envelopes and key.
//
// Limit: the server holds the key until the count, so somebody with full control of the server
// could open an envelope before then. Do not describe this as mathematically impossible.
'use strict';

const { randomBytes, createCipheriv, createDecipheriv, randomInt } = require('crypto');

const PAD_BLOCK = 4096; // equal-sized envelopes, so length does not hint at the choice

function masterKey() {
  const raw = process.env.BALLOT_SEAL_KEY;
  if (!raw) {
    throw new Error('BALLOT_SEAL_KEY is not set');
  }
  if (!/^[0-9a-f]{64}$/i.test(raw)) throw new Error('BALLOT_SEAL_KEY must be 64 hex characters');
  return Buffer.from(raw, 'hex');
}

function encrypt(key, plain, aad) {
  const iv = randomBytes(12);
  const c  = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

function decrypt(key, text, aad) {
  const b = Buffer.from(text, 'base64');
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}

const newWrappedKey = electionId => encrypt(masterKey(), randomBytes(32), `key|${electionId}`);
const unwrapKey     = (wrapped, electionId) => decrypt(masterKey(), wrapped, `key|${electionId}`);

function sealBallot(wrapped, electionId, envelopeId, ballot) {
  const json = Buffer.from(JSON.stringify(ballot));
  const size = Math.ceil((json.length + 4) / PAD_BLOCK) * PAD_BLOCK;
  const buf  = Buffer.alloc(size);
  buf.writeUInt32BE(json.length, 0);
  json.copy(buf, 4);
  return encrypt(unwrapKey(wrapped, electionId), buf, `ballot|${electionId}|${envelopeId}`);
}

function openBallot(wrapped, electionId, envelopeId, sealed) {
  const buf = decrypt(unwrapKey(wrapped, electionId), sealed, `ballot|${electionId}|${envelopeId}`);
  return JSON.parse(buf.subarray(4, 4 + buf.readUInt32BE(0)).toString());
}

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

module.exports = { masterKey, newWrappedKey, sealBallot, openBallot, shuffle };
