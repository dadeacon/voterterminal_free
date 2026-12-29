// Counting rules. Pure functions, no database access.
'use strict';

// votes: [{ raceId: candidate, ... }]
function tallyRace(race, votes) {
  const counts = new Map(race.candidates.map(c => [c, 0]));
  let total = 0;
  for (const v of votes) if (counts.has(v[race.id])) { counts.set(v[race.id], counts.get(v[race.id]) + 1); total++; }
  const results = [...counts].map(([candidate, n]) => ({ candidate, votes: n })).sort((a, b) => b.votes - a.votes);
  const top  = total ? results.filter(r => r.votes === results[0].votes) : [];
  // Integer arithmetic, so two-thirds of 3 is exactly 2.
  const required = race.rule === 'half' ? Math.floor(total / 2) + 1
    : race.rule === 'two-thirds' ? Math.ceil(total * 2 / 3) : null;
  const won = top.length === 1 && (required === null || top[0].votes >= required);
  return { raceId: race.id, raceName: race.name, rule: race.rule, total, required, results,
    winner: won ? top[0].candidate : null, tied: top.length > 1 ? top.map(r => r.candidate) : [] };
}

const tally = (races, votes) => races.map(r => tallyRace(r, votes));

// Quotes every cell, and stops spreadsheets from running a cell as a formula.
function csvCell(value) {
  let s = String(value ?? '');
  if (/^[\s]*[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
const toCsv = rows => '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

module.exports = { tally, tallyRace, toCsv };
