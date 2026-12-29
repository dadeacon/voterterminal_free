// Adds an admin, or resets the password of an existing one. The password is read from the keyboard or a pipe.
//   node admin.js you@example.org ["Organization name"]
'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const bcrypt = require('bcryptjs');
const { pool, admins, settings } = require('./db');

function readPassword() {
  return new Promise(resolve => {
    const input = process.stdin;
    let text = '';
    if (input.isTTY) { process.stdout.write('Password (8 characters or more, not shown): '); input.setRawMode(true); }
    input.setEncoding('utf8');
    const finish = () => { if (input.isTTY) { input.setRawMode(false); console.log(); } input.pause(); resolve(text); };
    input.on('data', chunk => {
      for (const ch of chunk) {
        if (ch === '\u0003') { if (input.isTTY) input.setRawMode(false); process.exit(130); }
        if (ch === '\r' || ch === '\n') return finish();
        if (ch === '\u007f' || ch === '\b') text = text.slice(0, -1); else text += ch;
      }
    });
    input.on('end', finish);
  });
}

(async () => {
  try {
    const email = (process.argv[2] || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Usage: node admin.js you@example.org');
    const password = await readPassword();
    if (password.length < 8 || Buffer.byteLength(password) > 72) throw new Error('The password must be 8 to 72 characters.');
    const hash = await bcrypt.hash(password, 12);
    if (await admins.setPassword(email, hash)) console.log(`Password changed for ${email}.`);
    else { await admins.create(email, hash); console.log(`Admin ${email} added.`); }
    if (process.argv[3]) await settings.set({ ...(await settings.get()), orgName: process.argv[3].slice(0, 120) });
  } catch (err) { console.error(err.message); process.exitCode = 1; } finally { await pool.end(); }
})();
