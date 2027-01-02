/*
 * objective-test.js - the unique roles: reading the workbook, and deciding
 *                     whose objective is whose.
 *
 *     node objective-test.js        needs the database, not the server
 *
 * ---------------------------------------------------------------------------
 * WHY A NAME MATCH IS THE DANGEROUS PART
 * ---------------------------------------------------------------------------
 *
 * The workbook names people the way the department talks about them - one
 * word, usually - and the directory holds full names against employee IDs.
 * Something has to join the two, and that something decides who can read
 * whose objectives. Get it wrong and somebody sees a colleague's record.
 *
 * So the rule is: EVERY WORD OF THE SHORT NAME MUST BE A WHOLE WORD OF THE
 * FULL NAME, and if that leaves more than one candidate the name resolves to
 * NOBODY rather than to a guess. An objective nobody is matched to is
 * visible to the admins and the master only, which is the safe failure.
 *
 * The three traps below are the shapes that actually occur in the real
 * workbook, rebuilt with invented people so no colleague's name is in this
 * repository:
 *
 *   a surname two people share     -> must refuse, not pick the first
 *   a short name inside a longer    -> 'Marsh' is not 'Marshal'
 *   a shared first name             -> 'Ovid' alone cannot be placed
 *
 * ---------------------------------------------------------------------------
 * AND WHY in_rmg / in_mg ARE NOT THE BUSINESS UNIT
 * ---------------------------------------------------------------------------
 *
 * obj_task.area says which unit an objective runs in. The two responsible
 * columns say who was written where. On the real workbook these disagree on
 * most rows - an MG objective can name its person in the plain column, and
 * an RMG/MG objective usually leaves the MG column empty - so reading the
 * unit off the column is wrong. The flags claim nothing but where the name
 * was written. There is a check below that drives exactly that case.
 */

require('dotenv').config();
const roles = require('./objective-roles');
const book = require('./objective-book');
const obj = require('./objectives');
const objRead = require('./objectives-read');
const db = require('./db');

let bad = 0, total = 0;
const chk = (t, ok, d) => {
  total++;
  if (!ok) bad++;
  console.log((ok ? '  ok   ' : '  FAIL ') + t + (d !== undefined ? '   ' + d : ''));
};

/*
  THE MARK THIS SUITE SIGNS ITS OWN ROWS WITH.

  attendance-test once swept every row whose remarks began "Attendance
  file", which on the machine that keeps the record is every month-end
  import anybody has ever adopted - so running the suite there would have
  deleted a year of real figures, quietly. Everything this file writes is
  named ZZT- or 2099, and the cleanup at the bottom takes nothing else.
*/
const OID = 'ZZT-';

/*
  AND WHY THE PEOPLE ARE DELETED BY EXACT ID AND NEVER BY A PATTERN.

  team.employee_id is what account.employee_id references ON DELETE
  CASCADE, so deleting a team row deletes that person's LOGIN with it.
  The 2099 range is shared - other suites in this folder plant more than
  fifty fixtures in 20990001 upwards - so a sweep of 'LIKE 2099%' here
  would delete THEIR accounts, and the suites that read an existing
  privileged account would then fail with an undefined body and nothing
  pointing back to this file. It did exactly that once.

  So: a block nobody else uses, and a delete that names its five rows.
*/
const IDS = ['20995001', '20995002', '20995003', '20995004', '20995005'];

/* Invented people. Nobody in this list is a colleague. */
const ROSTER = [
  { employee_id: '20995001', full_name: 'Fenwick Trellis' },
  { employee_id: '20995002', full_name: 'Ovid Trellis' },
  { employee_id: '20995003', full_name: 'Ovid Quill' },
  { employee_id: '20995004', full_name: 'Quillon Marsh' },
  { employee_id: '20995005', full_name: 'Marshal Pike' }
];

console.log('');
console.log('  objective-test');

// =========================================================================
console.log('');
console.log('  Whose square a log row is');
// =========================================================================

/*
  A SHARED ROW'S KEY MUST NOT HAVE CHANGED.

  equivalence-test compares objLogKey against src/Objective.gs directly
  AND builds its entire log fixture with it, so a fourth segment on a
  shared key turns 693 comparisons red - the port would no longer match
  the system it was ported from. A SMART milestone is still one square
  for everybody and its key is still three segments.
*/
chk('A SHARED ROW KEEPS THE KEY IT ALWAYS HAD',
    obj.objLogKey('2026-11', 'PLAN', 'M1') === '2026-11|PLAN|M1',
    obj.objLogKey('2026-11', 'PLAN', 'M1'));

chk('  and asking for it with no owner, an empty one or a null is the same row',
    obj.objLogKey('2026-11', 'PLAN', 'M1') ===
      obj.objLogKey('2026-11', 'PLAN', 'M1', '') &&
    obj.objLogKey('2026-11', 'PLAN', 'M1') ===
      obj.objLogKey('2026-11', 'PLAN', 'M1', null) &&
    obj.objLogKey('2026-11', 'PLAN', 'M1') ===
      obj.objLogKey('2026-11', 'PLAN', 'M1', '  '));

chk('A PERSON GETS A SQUARE OF THEIR OWN',
    obj.objLogKey('2026-11', 'TASK', 'ZZT-001', '20995001') ===
      '2026-11|TASK|ZZT-001|20995001',
    obj.objLogKey('2026-11', 'TASK', 'ZZT-001', '20995001'));

/*
  THE CHECK THE WHOLE RULE RESTS ON. Two people on one objective are two
  rows. Before this, the first of six to tick settled it for the other
  five - which is the bug the person asked to have fixed.
*/
chk('  AND TWO PEOPLE ON ONE OBJECTIVE ARE TWO DIFFERENT SQUARES',
    obj.objLogKey('2026-11', 'TASK', 'ZZT-001', '20995001') !==
    obj.objLogKey('2026-11', 'TASK', 'ZZT-001', '20995002'));

chk('  and neither of them is the shared row',
    obj.objLogKey('2026-11', 'TASK', 'ZZT-001', '20995001') !==
    obj.objLogKey('2026-11', 'TASK', 'ZZT-001'));

// =========================================================================
console.log('');
console.log('  Splitting a cell of names');
// =========================================================================

chk('A SLASH SEPARATES NAMES',
    JSON.stringify(roles.splitNames('Fenwick / Ovid Quill / Marsh')) ===
    '["Fenwick","Ovid Quill","Marsh"]',
    JSON.stringify(roles.splitNames('Fenwick / Ovid Quill / Marsh')));

chk('  so do commas, newlines and semicolons',
    roles.splitNames('Fenwick, Marsh\nQuillon; Pike').length === 4,
    JSON.stringify(roles.splitNames('Fenwick, Marsh\nQuillon; Pike')));

chk('  and spacing around the separator does not matter',
    JSON.stringify(roles.splitNames('Fenwick/Ovid Quill')) ===
    JSON.stringify(roles.splitNames('Fenwick / Ovid Quill')));

/*
  AN AMPERSAND IS NOT A SEPARATOR, AND NEITHER IS THE WORD "AND".

  Both appear INSIDE names and titles far more often than between them,
  and splitting on either turns one person into two who match nobody.
  Being left as one name is the recoverable mistake: it shows up as
  unresolved and gets confirmed by hand. Being split is not - it
  silently becomes two people who do not exist.
*/
chk('AN AMPERSAND DOES NOT SPLIT A NAME',
    roles.splitNames('Trellis & Quill').length === 1,
    JSON.stringify(roles.splitNames('Trellis & Quill')));

chk('  nor does the word "and"',
    roles.splitNames('Trellis and Quill').length === 1);

chk('AN EMPTY CELL IS NO NAMES, NOT ONE BLANK ONE',
    roles.splitNames('').length === 0 &&
    roles.splitNames(null).length === 0 &&
    roles.splitNames('  /  ').length === 0);

// =========================================================================
console.log('');
console.log('  Matching a short name to a person');
// =========================================================================

const cand = (s) => roles.candidatesFor(s, ROSTER).map(c => c.full_name).sort();

chk('A WHOLE WORD MATCHES',
    JSON.stringify(cand('Fenwick')) === '["Fenwick Trellis"]',
    JSON.stringify(cand('Fenwick')));

chk('  and so does a two word short name',
    JSON.stringify(cand('Ovid Quill')) === '["Ovid Quill"]',
    JSON.stringify(cand('Ovid Quill')));

chk('  case and punctuation are ignored',
    JSON.stringify(cand('ovid  quill.')) === '["Ovid Quill"]',
    JSON.stringify(cand('ovid  quill.')));

/*
  TRAP ONE: A SHORT NAME INSIDE A LONGER ONE.

  The real workbook has a pair exactly like this. A substring match
  places the wrong person and nothing on screen says so. 'Marsh' is a
  whole word of 'Quillon Marsh' and is NOT a word of 'Marshal Pike'.
*/
chk('A SHORT NAME IS NOT A PREFIX MATCH',
    JSON.stringify(cand('Marsh')) === '["Quillon Marsh"]',
    JSON.stringify(cand('Marsh')));

chk('  and the longer name still finds its own person',
    JSON.stringify(cand('Marshal')) === '["Marshal Pike"]',
    JSON.stringify(cand('Marshal')));

chk('  the reverse too: a longer short name is not shortened to fit',
    cand('Quillon').length === 1 && cand('Quillon')[0] === 'Quillon Marsh',
    JSON.stringify(cand('Quillon')));

/*
  TRAP TWO: A SURNAME TWO PEOPLE SHARE. Must come back with both, so
  propose() can refuse. Picking either one is a coin toss with somebody's
  objectives on it.
*/
chk('A SHARED SURNAME MATCHES BOTH PEOPLE',
    JSON.stringify(cand('Trellis')) === '["Fenwick Trellis","Ovid Trellis"]',
    JSON.stringify(cand('Trellis')));

/* TRAP THREE: a shared first name, which the real workbook also has. */
chk('A SHARED FIRST NAME MATCHES BOTH PEOPLE',
    JSON.stringify(cand('Ovid')) === '["Ovid Quill","Ovid Trellis"]',
    JSON.stringify(cand('Ovid')));

chk('A NAME NOBODY HAS MATCHES NOBODY',
    cand('Harrow').length === 0);

/*
  AN EMPTY SHORT NAME MATCHES NOBODY, NOT EVERYBODY.

  "every word of the short name is a whole word of the full name" is
  vacuously true of no words at all, so without the guard a blank box
  comes back with the entire directory. The import path cannot reach it -
  splitNames drops blanks and propose skips them - but candidatesFor is
  exported for the screen that resolves a name by hand, and that is a box
  a person types into. A hole nothing reaches today is still a hole.
*/
chk('AN EMPTY SHORT NAME MATCHES NOBODY, NOT EVERYBODY',
    roles.candidatesFor('', ROSTER).length === 0 &&
    roles.candidatesFor('   ', ROSTER).length === 0 &&
    roles.candidatesFor(null, ROSTER).length === 0,
    roles.candidatesFor('', ROSTER).length + ' of ' + ROSTER.length);

// =========================================================================
console.log('');
console.log('  Proposing the whole sheet at once');
// =========================================================================

const SHORTS = ['Fenwick', 'Trellis', 'Ovid Quill', 'Marsh', 'Marshal', 'Harrow'];
const prop = roles.propose(SHORTS, ROSTER, []);
const got = {};
prop.resolved.forEach(r => { got[r.shortName] = r.employeeId; });
const un = {};
prop.unresolved.forEach(u => { un[u.shortName] = u; });

chk('THE NAMES THAT CAN BE PLACED ARE PLACED',
    got.Fenwick === '20995001' && got['Ovid Quill'] === '20995003' &&
    got.Marsh === '20995004' && got.Marshal === '20995005',
    JSON.stringify(got));

chk('  AND THE AMBIGUOUS ONE IS REFUSED, NOT GUESSED',
    !got.Trellis && !!un.Trellis,
    un.Trellis ? un.Trellis.why : 'it was placed');

chk('  the refusal names the people it could have been',
    !!un.Trellis && un.Trellis.candidates.length === 2);

chk('  AND THE UNKNOWN NAME IS REPORTED RATHER THAN DROPPED',
    !!un.Harrow, Object.keys(un).join(', '));

chk('  every name comes back exactly once',
    prop.resolved.length + prop.unresolved.length === SHORTS.length,
    prop.resolved.length + ' + ' + prop.unresolved.length);

/*
  THE ANSWER MUST NOT DEPEND ON THE ORDER OF THE SHEET.

  'Quill' and 'Ovid Quill' both want the same person. Whichever is
  considered first takes him, so a first-come rule would resolve
  different names on two orderings of the same workbook - and nobody
  would ever see why. The longer name wins because it is the more
  specific claim, and that is a property of the names, not of the rows.
*/
const fwd = roles.propose(['Quill', 'Ovid Quill'], ROSTER, []);
const rev = roles.propose(['Ovid Quill', 'Quill'], ROSTER, []);
const only = (p) => p.resolved.map(r => r.shortName).join(',');

chk('THE MORE SPECIFIC NAME TAKES THE PERSON, WHICHEVER ROW CAME FIRST',
    only(fwd) === 'Ovid Quill' && only(rev) === 'Ovid Quill',
    only(fwd) + '  |  ' + only(rev));

chk('  and the other is left unresolved, both ways round',
    fwd.unresolved.length === 1 && rev.unresolved.length === 1 &&
    fwd.unresolved[0].shortName === 'Quill' &&
    rev.unresolved[0].shortName === 'Quill');

/*
  A CONFIRMED NAME IS TAKEN AS GIVEN. This is the whole point of
  obj_person: somebody decided that 'Trellis' means Ovid Trellis, and no
  later import may quietly change its mind and make it ambiguous again.
*/
const withConfirmed = roles.propose(
  SHORTS, ROSTER, [{ short_name: 'Trellis', employee_id: '20995002' }]);
const conf = {};
withConfirmed.resolved.forEach(r => { conf[r.shortName] = r.employeeId; });

chk('A NAME SOMEBODY HAS ALREADY CONFIRMED IS NOT RE-DECIDED',
    conf.Trellis === '20995002',
    JSON.stringify(withConfirmed.unresolved.map(u => u.shortName)));

chk('  and it takes the person, so no other name may claim him too',
    !conf.Ovid,
    JSON.stringify(conf));

// =========================================================================
console.log('');
console.log('  Reading the workbook sheet');
// =========================================================================

/*
  THE HEADING ROW IS FOUND, NOT ASSUMED.

  v3.4 of the real workbook has a title line above the headings on one
  sheet and not on another, and inserted 'Closing Objectives' as the
  SECOND column. A reader that trusts row 1, or counts columns, breaks
  on the next revision - which is the one thing this feature was asked
  to survive, because the workbook changes often.
*/
const SHEET = [
  'Unique roles, Oct-26 to Mar-27\t\t\t\t\t\t',
  '\t\t\t\t\t\t',
  'Objective ID\tClosing Objectives\tObjective name\tGroup\tArea\tKPI\tFrequency\tResponsible Person\tResponsible Person [MG]',
  'ZZT-001\tSmart 1\tWatch the thing\tFI\tRMG/MG\tNo\tMonthly\tFenwick / Marsh\tMarsh',
  'ZZT-002\t\tCheck the other thing\tPP\tMG\tNo\tDaily\tMarshal\t',
  '\t\tA row with no id at all\tFI\tRMG\tNo\tWeekly\tFenwick\t',
  'ZZT-003\t\t\t\tRMG\tYes\t\tHarrow\t',
  'ZZT-004\t\tA KPI row\tCO\tRMG\tYes\t\tHarrow\t'
].join('\r\n');

const sheet = book.parseRoles(SHEET);

chk('THE HEADING ROW IS FOUND BELOW A TITLE LINE',
    sheet.ok && sheet.rows.length === 3,  /* 001, 002, 004 - 003 has no name */
    sheet.ok ? sheet.rows.length + ' rows' : sheet.error);

chk('  COLUMNS ARE READ BY HEADING, NOT BY POSITION',
    sheet.rows[0].name === 'Watch the thing' &&
    sheet.rows[0].closing === 'Smart 1' &&
    sheet.rows[0].group === 'FI',
    JSON.stringify(sheet.rows[0].name));

chk('  the two responsible columns stay apart',
    sheet.rows[0].owner === 'Fenwick / Marsh' && sheet.rows[0].ownerMg === 'Marsh',
    JSON.stringify([sheet.rows[0].owner, sheet.rows[0].ownerMg]));

chk('A ROW WITH NO OBJECTIVE ID IS NOT A ROW',
    sheet.rows.every(r => r.id),
    JSON.stringify(sheet.rows.map(r => r.id)));

chk('  KPI becomes a yes or no, not the word',
    sheet.rows[0].kpi === false && sheet.rows[2].kpi === true,
    JSON.stringify(sheet.rows.map(r => r.kpi)));

chk('  a blank frequency falls back to Monthly rather than to nothing',
    sheet.rows[2].frequency === 'Monthly',
    JSON.stringify(sheet.rows[2].frequency));

/*
  A ROW MISSING ITS NAME IS REPORTED AND KEPT, NOT THROWN AWAY.

  Rejecting the sheet over one bad row means nobody can import anything
  until somebody finds it. Dropping the row silently means an objective
  disappears and no one knows. Reporting it is the only option that
  leaves the person able to act.
*/
chk('A ROW MISSING ITS NAME IS REPORTED, WITH THE LINE IT IS ON',
    sheet.problems.some(p => p.id === 'ZZT-003' && p.line === 7),
    JSON.stringify(sheet.problems));

/*
  AND IT IS NOT IMPORTED. There is nothing to show for an objective with
  no name, and inserting one would put a blank row on everybody's screen.
  Reporting it with its line number is what lets somebody fix the
  workbook, which is the only place it can be fixed.
*/
chk('  AND IT IS NOT IMPORTED AS A NAMELESS OBJECTIVE',
    !sheet.rows.some(r => r.id === 'ZZT-003'),
    JSON.stringify(sheet.rows.map(r => r.id)));

const dup = book.parseRoles([
  'Objective ID\tObjective name\tGroup\tFrequency',
  'ZZT-001\tOne\tFI\tMonthly',
  'ZZT-001\tTwo\tFI\tMonthly'
].join('\n'));

chk('THE SAME OBJECTIVE ID TWICE IS REPORTED, NAMING THE FIRST LINE',
    dup.problems.some(p => p.id === 'ZZT-001' &&
                           String(p.why).indexOf('line 2') !== -1),
    JSON.stringify(dup.problems));

chk('  and only the first of the two is kept',
    dup.rows.length === 1 && dup.rows[0].name === 'One',
    JSON.stringify(dup.rows.map(r => r.name)));

const missingCol = book.parseRoles([
  'Objective ID\tObjective name\tGroup',
  'ZZT-001\tOne\tFI'
].join('\n'));

chk('A SHEET WITH NO FREQUENCY COLUMN IS REFUSED BY NAME',
    !missingCol.ok && String(missingCol.error).indexOf('Frequency') !== -1,
    missingCol.error);

chk('  AND A SHEET THAT IS NOT THIS SHEET AT ALL IS REFUSED',
    !book.parseRoles('Employee ID\tName\tLate\n20995001\tx\t3').ok);

// =========================================================================
console.log('');
console.log('  What changed since last time');
// =========================================================================

const stored = [
  { objective_id: 'ZZT-001', objective_name: 'Watch the thing', grp: 'FI',
    area: 'RMG/MG', kpi: false, frequency: 'Monthly', owner: 'Fenwick / Marsh',
    owner_mg: 'Marsh', closing_objective: 'Smart 1', category: null,
    description: null, target: null, method: null, remarks: null,
    tcodes_rmg: null, tcodes_mg: null },
  { objective_id: 'ZZT-009', objective_name: 'Something retired', grp: 'FI',
    area: 'RMG', kpi: false, frequency: 'Monthly', owner: 'Fenwick',
    owner_mg: null, closing_objective: null, category: null,
    description: null, target: null, method: null, remarks: null,
    tcodes_rmg: null, tcodes_mg: null }
];

const diff = book.compareRoles(sheet, stored);

chk('AN UNCHANGED ROW IS NOT A CHANGE',
    diff.same === 1 && diff.changed.length === 0,
    JSON.stringify({ same: diff.same, changed: diff.changed.length }));

chk('A NEW OBJECTIVE IS ADDED',
    diff.added.map(a => a.id).sort().join(',') === 'ZZT-002,ZZT-004',
    JSON.stringify(diff.added.map(a => a.id)));

/*
  A ROW THAT IS NO LONGER IN THE SHEET IS LISTED AND NOT DELETED.

  Deleting cascades to obj_task_owner and would take recorded progress
  with it. The sheet that arrives may be filtered to one group, or one
  person's rows, and there is no way to tell that from a sheet where
  somebody genuinely retired an objective. So this is always a report.
*/
chk('A MISSING OBJECTIVE IS LISTED, NEVER DELETED QUIETLY',
    diff.removed.map(r => r.id).join(',') === 'ZZT-009',
    JSON.stringify(diff.removed));

/* ---- the numbers people see have no gap, and a mark never moves ---- */
const gapped = ['OJT-062', 'OJT-063', 'OJT-068', 'OJT-069'].map(function (id, i) {
  return { objective_id: id, objective_name: 'Zed role ' + i, grp: 'FI' }; });
const seen4 = book.numbered(gapped);
chk('ROLES ARE NUMBERED IN ORDER WITH NO GAP',
    Object.values(seen4).join() === 'OJT-062,OJT-063,OJT-064,OJT-065',
    JSON.stringify(seen4));
const asKept = gapped.map(function (s) {
  return { id: s.objective_id, name: s.objective_name, group: 'FI' }; });
chk('  a workbook with the old numbers is read as it is',
    book.align(asKept, gapped, []) === asKept);
const closed = asKept.map(function (r) {
  return Object.assign({}, r, { id: seen4[r.id] }); });
closed[2] = Object.assign({}, closed[2], { name: 'Zed renamed' });
closed.push({ id: 'OJT-066', name: 'Zed new', group: 'FI' });
const put4 = book.align(closed, gapped, ['OJT-096']).map(function (r) {
  return r.id; });
chk('  ONE WITH THE GAP CLOSED UP LEAVES EVERY ROLE ITS OWN MARKS, and a new ' +
    'one gets a number never used', put4.join() ===
    'OJT-062,OJT-063,OJT-068,OJT-069,OJT-097', put4.join());

/* ---- one taken out, the numbers closed up, and one said another way ---- */
const worded = ['Zed stock check every morning', 'Zed gate pass follow up',
                'Zed open order report for buyers', 'Zed price upload'
  ].map(function (n, i) {
    return { objective_id: 'OJT-06' + (i + 1), objective_name: n, grp: 'FI' }; });
const cut = [['OJT-061', 'Zed stock check every morning'],
             ['OJT-062', 'Zed open orders report for buyers'],
             ['OJT-063', 'Zed price upload']].map(function (r) {
  return { id: r[0], name: r[1], group: 'FI' }; });
const put3 = book.align(cut, worded, []).map(function (r) { return r.id; });
chk('A REWORDED ROLE KEEPS ITS OWN MARKS, not those of the one taken out',
    put3.join() === 'OJT-061,OJT-063,OJT-064', put3.join());

const edited = JSON.parse(JSON.stringify(sheet));
edited.rows[0].owner = 'Fenwick / Marshal';
const diff2 = book.compareRoles(edited, stored);
const ch = diff2.changed.filter(c => c.id === 'ZZT-001')[0];
const fld = ch ? ch.fields.filter(f => f.field === 'owner')[0] : null;

chk('A CHANGED RESPONSIBLE PERSON IS A CHANGE',
    !!fld, ch ? JSON.stringify(ch.fields) : 'not reported');

/*
  AND IT SAYS WHAT IT WAS. A diff that only says "owner changed" is not
  something anybody can approve - the whole point of looking before
  adopting is seeing the figure that is about to be overwritten.
*/
chk('  and the change carries both the old value and the new one',
    !!fld && fld.from === 'Fenwick / Marsh' &&
             fld.to === 'Fenwick / Marshal',
    fld ? JSON.stringify([fld.from, fld.to]) : '');

chk('  a changed row is not also counted as unchanged',
    diff2.same === 0, String(diff2.same));

// =========================================================================
// Everything below needs the database.
// =========================================================================
(async function () {
  console.log('');
  console.log('  Whose objective is whose');

  /*
    BY SHORT NAME AS WELL AS BY EMPLOYEE, because those are two different
    rows. Adopting a workbook puts every name it carries into obj_person
    with NO employee against it - that is the to-do list - and a cleanup
    that deletes only by employee_id leaves those behind. A later run
    then collides on the primary key and the suite dies before it starts,
    naming a constraint rather than a cause. Which is what happened once.
  */
  const SHORT = ['Fenwick', 'Marsh', 'Marshal', 'Harrow', 'Quill', 'Ovid'];

  /* a clean start, taking only this suite's own marks */
  await db.query('DELETE FROM obj_task_owner WHERE objective_id LIKE $1', [OID + '%']);
  await db.query('DELETE FROM obj_task      WHERE objective_id LIKE $1', [OID + '%']);
  await db.query('DELETE FROM obj_person    WHERE employee_id  = ANY($1)', [IDS]);
  await db.query('DELETE FROM obj_person    WHERE short_name   = ANY($1)', [SHORT]);
  await db.query('DELETE FROM team          WHERE employee_id  = ANY($1)', [IDS]);

  for (const p of ROSTER) {
    await db.query(
      `INSERT INTO team (employee_id, full_name, is_active)
       VALUES ($1, $2, true) ON CONFLICT (employee_id) DO NOTHING`,
      [p.employee_id, p.full_name]);
  }

  /*
    THE AREA AND THE COLUMNS DELIBERATELY DISAGREE HERE, BECAUSE THEY
    DISAGREE IN THE REAL WORKBOOK.

    ZZT-011  area MG      - but the person is in the PLAIN column
    ZZT-012  area RMG/MG  - and the MG column is empty
    ZZT-013  area RMG/MG  - the same person in BOTH columns
  */
  const FIX = [
    ['ZZT-011', 'MG',     'Marshal',          ''],
    ['ZZT-012', 'RMG/MG', 'Fenwick / Marsh',  ''],
    ['ZZT-013', 'RMG/MG', 'Fenwick / Marsh',  'Marsh'],
    ['ZZT-014', 'RMG',    'Harrow',           '']
  ];
  for (const f of FIX) {
    await db.query(
      `INSERT INTO obj_task
         (objective_id, objective_name, grp, area, kpi, frequency, owner, owner_mg)
       VALUES ($1, 'test row', 'FI', $2, false, 'Monthly', $3, $4)`,
      f);
  }

  await db.query(
    `INSERT INTO obj_person (short_name, employee_id, confirmed_by, confirmed_at)
     VALUES ('Fenwick', '20995001', 'objective-test', now()),
            ('Marsh',   '20995004', 'objective-test', now()),
            ('Marshal', '20995005', 'objective-test', now())`);

  /*
    COUNTED OVER THIS SUITE'S OWN ROWS AND NOT OVER THE TABLE.

    rebuildOwners rebuilds the WHOLE assignment, so `written` includes
    every real objective the database already holds - 96 of them on the
    machine this runs on. An assertion on that total passes on an empty
    database and fails on the one that matters, which is the wrong way
    round. So the figures below are counted over ZZT- rows.
  */
  const ours = async function () {
    return (await db.query(
      'SELECT count(*)::int AS n FROM obj_task_owner WHERE objective_id LIKE $1',
      [OID + '%']))[0].n;
  };

  const built = await roles.rebuildOwners();

  /*
    FIVE, AND THEY ARE NAMED BELOW: Marshal on 011; Fenwick and Marsh on
    012; Fenwick and Marsh on 013. Harrow is in nobody's directory, so
    014 gets none.
  */
  chk('THE ASSIGNMENT IS BUILT FROM THE SHEET AND THE NAME MAP',
      (await ours()) === 5, 'wrote ' + (await ours()) + ' of an expected 5');

  /*
    ZZT-014 names only Harrow, so it has no owner at all. That is not an
    error - it is part of the number that says how much of the sheet only
    the admins can see, and it has to be reported or it is invisible.
  */
  const noOwner = await db.query(
    `SELECT k.objective_id FROM obj_task k
      WHERE k.objective_id LIKE $1
        AND NOT EXISTS (SELECT 1 FROM obj_task_owner o
                         WHERE o.objective_id = k.objective_id)`, [OID + '%']);

  chk('  AN OBJECTIVE WHOSE NAMES CANNOT BE PLACED HAS NO OWNER',
      noOwner.length === 1 && noOwner[0].objective_id === 'ZZT-014',
      JSON.stringify(noOwner.map(r => r.objective_id)));

  chk('  AND THE NAME THAT COULD NOT BE PLACED IS REPORTED, NOT SWALLOWED',
      built.unplaced.indexOf('Harrow') !== -1,
      JSON.stringify(built.unplaced));

  chk('  the count of ownerless objectives is reported too',
      typeof built.unowned === 'number' && built.unowned >= 1,
      String(built.unowned));

  const owners = await db.query(
    `SELECT objective_id, employee_id, in_rmg, in_mg
       FROM obj_task_owner WHERE objective_id LIKE $1
      ORDER BY objective_id, employee_id`, [OID + '%']);
  const at = (o, e) => owners.filter(r => r.objective_id === o && r.employee_id === e)[0];

  /* The MG column repeats a name and adds nothing. The side is the area's. */
  const both = owners.filter(r => r.objective_id === 'ZZT-013' && r.employee_id === '20995004');
  chk('SOMEBODY NAMED IN BOTH COLUMNS IS STILL ONE ROW',
      both.length === 1, JSON.stringify(both));
  chk('  AND THE AREA DECIDES THE SIDE',
      !!at('ZZT-011', '20995005') &&
      at('ZZT-011', '20995005').in_rmg === false &&
      at('ZZT-011', '20995005').in_mg === true &&
      both[0].in_rmg === true && both[0].in_mg === true,
      JSON.stringify(owners
        .map(r => r.objective_id + ':' + r.employee_id +
                  (r.in_rmg ? ' rmg' : '') + (r.in_mg ? ' mg' : ''))));

  chk('  a row naming nobody the directory knows writes nothing at all',
      owners.every(r => r.objective_id !== 'ZZT-014'));

  /* ownedBy is what the screen asks, and the rule the whole feature turns on */
  const mine = await roles.ownedBy('20995004');
  chk('A PERSON IS GIVEN THEIR OWN OBJECTIVES',
      Object.keys(mine).sort().join(',') === 'ZZT-012,ZZT-013',
      JSON.stringify(Object.keys(mine)));

  chk('  AND NOT SOMEBODY ELSE\'S',
      !mine['ZZT-011'],
      JSON.stringify(Object.keys(mine)));

  chk('  somebody with no objectives is given none, not everything',
      Object.keys(await roles.ownedBy('20995002')).length === 0);

  chk('  and neither is somebody who does not exist',
      Object.keys(await roles.ownedBy('')).length === 0 &&
      Object.keys(await roles.ownedBy(null)).length === 0);

  /*
    REBUILT, NOT PATCHED. Take a name out of the map and the assignment
    must shrink: this table is a join and never a second place the truth
    is kept, so a stale row would be somebody keeping access they lost.
  */
  await db.query("DELETE FROM obj_person WHERE short_name = 'Marsh'");
  const again = await roles.rebuildOwners();
  const after = await roles.ownedBy('20995004');

  chk('TAKING A NAME OUT OF THE MAP TAKES THE OBJECTIVES WITH IT',
      Object.keys(after).length === 0 && (await ours()) === 3,
      (await ours()) + ' row(s) left, they now hold ' + Object.keys(after).length);

  chk('  and it takes only theirs - the others are untouched',
      Object.keys(await roles.ownedBy('20995001')).sort().join(',') ===
        'ZZT-012,ZZT-013',
      JSON.stringify(Object.keys(await roles.ownedBy('20995001'))));

  chk('  and the name is back on the to-do list, not forgotten',
      again.unplaced.indexOf('Marsh') !== -1,
      JSON.stringify(again.unplaced));

  // =======================================================================
  console.log('');
  console.log('  Two people ticking the same objective');
  // =======================================================================

  /*
    DRIVEN STRAIGHT AT writeObjLog, BECAUSE NOTHING ELSE REACHES IT YET.

    The screen still ticks the shared row - the per-person tick is the
    next piece of work - so every guard that compares owner_id is, today,
    unreachable from the page: with every row at '' they all look at the
    same row and a mutation of them changes nothing. Two of them went
    MISSED in exactly that way.

    A guard nothing can exercise is the kind of line that reads as
    careful and protects nothing, so the rule is proved here, where it
    can be: two owners, one objective, one month.
  */
  const write = require('./objectives-write');
  const WHO = { name: 'objective-test', id: '20995001' };
  const PERIOD = '2026-11';

  await db.query(
    "DELETE FROM obj_log WHERE kind = 'TASK' AND ref_id LIKE $1", [OID + '%']);

  await write.writeObjLog(PERIOD, 'TASK', 'ZZT-013',
    function () { return { marks: 'x' }; }, WHO, '20995001');
  await write.writeObjLog(PERIOD, 'TASK', 'ZZT-013',
    function () { return { marks: 'y' }; }, WHO, '20995004');

  const squares = await db.query(
    `SELECT owner_id, marks FROM obj_log
      WHERE period = $1 AND kind = 'TASK' AND ref_id = 'ZZT-013'
      ORDER BY owner_id`, [PERIOD]);

  chk('TWO PEOPLE ON ONE OBJECTIVE ARE TWO ROWS, NOT ONE',
      squares.length === 2, JSON.stringify(squares));

  /*
    THE BUG THIS REPLACES: the key was (period, kind, ref_id), so the
    first of six people to tick a monthly check settled it for the other
    five and the second write overwrote the first.
  */
  chk('  AND ONE PERSON TICKING DOES NOT TICK IT FOR THE OTHER',
      squares.length === 2 &&
      squares[0].owner_id === '20995001' && squares[0].marks === 'x' &&
      squares[1].owner_id === '20995004' && squares[1].marks === 'y',
      JSON.stringify(squares));

  /*
    AND A SECOND WRITE FINDS ITS OWN ROW, NOT A COLLEAGUE'S.

    BY THE SECOND PERSON, DELIBERATELY. The read-back has no ORDER BY, so
    if the owner is dropped from its WHERE clause it returns both rows and
    takes whichever comes first - which, written in insertion order, is
    the FIRST person's. Had the first person done this write, 'x' + 'z'
    would be the answer either way and the mutation would be invisible.
    It was: the check passed with the guard removed until this was the
    second person's write.
  */
  await write.writeObjLog(PERIOD, 'TASK', 'ZZT-013',
    function (had) { return { marks: (had ? had.marks : '?') + 'z' }; },
    WHO, '20995004');

  const after2 = await db.query(
    `SELECT owner_id, marks FROM obj_log
      WHERE period = $1 AND kind = 'TASK' AND ref_id = 'ZZT-013'
      ORDER BY owner_id`, [PERIOD]);

  chk('  A SECOND WRITE READS BACK ITS OWN SQUARE, NOT A COLLEAGUE\'S',
      after2.length === 2 &&
      after2[0].marks === 'x' && after2[1].marks === 'yz',
      JSON.stringify(after2));

  /* a shared row is a third, separate row - the milestones still work */
  await write.writeObjLog(PERIOD, 'TASK', 'ZZT-013',
    function () { return { marks: 's' }; }, WHO);

  const all = await db.query(
    `SELECT owner_id, marks FROM obj_log
      WHERE period = $1 AND kind = 'TASK' AND ref_id = 'ZZT-013'
      ORDER BY owner_id`, [PERIOD]);

  chk('  AND THE SHARED ROW IS A ROW OF ITS OWN, SO MILESTONES STILL WORK',
      all.length === 3 && all[0].owner_id === '' && all[0].marks === 's' &&
      all[1].marks === 'x' && all[2].marks === 'yz',
      JSON.stringify(all));

  await db.query(
    "DELETE FROM obj_log WHERE kind = 'TASK' AND ref_id LIKE $1", [OID + '%']);

  // =======================================================================
  console.log('');
  console.log('  Whose roles a person is shown, and whose they may tick');
  // =======================================================================

  /*
    OVER HTTP, AGAINST THE REAL ROUTES. The rule being checked - nobody
    sees anybody else's unique roles - is enforced by the server and not
    by the page, so it has to be asked of the server. A screen that
    merely does not draw a row is one devtools tab away from handing it
    over.

    THREE PEOPLE AND TWO OBJECTIVES:
      ZZV-001  named to VIS ONE and VIS TWO
      ZZV-002  named to nobody the directory knows
    VIS THREE is in the same module as both and is named on neither.
  */
  const VIS = ['20995101', '20995102', '20995103'];
  const B = 'http://127.0.0.1:3000';

  const wipeVis = async function () {
    await db.query("DELETE FROM obj_log        WHERE ref_id       LIKE 'ZZV-%'");
    await db.query("DELETE FROM obj_task_owner WHERE objective_id LIKE 'ZZV-%'");
    await db.query("DELETE FROM obj_task       WHERE objective_id LIKE 'ZZV-%'");
    await db.query('DELETE FROM obj_person     WHERE employee_id  = ANY($1)', [VIS]);
    await db.query('DELETE FROM team           WHERE employee_id  = ANY($1)', [VIS]);
  };
  await wipeVis();

  for (let i = 0; i < VIS.length; i++) {
    await db.query(
      `INSERT INTO team (employee_id, full_name, module, is_active)
       VALUES ($1, $2, 'FI', true)`, [VIS[i], 'Vis Person ' + (i + 1)]);
    await db.query(
      `INSERT INTO account (employee_id, password_hash, role, full_name, must_change)
       VALUES ($1, 'no-password-in-a-test', 'USER', $2, false)
       ON CONFLICT (employee_id) DO UPDATE SET role = 'USER', must_change = false`,
      [VIS[i], 'Vis Person ' + (i + 1)]);
  }

  await db.query(
    `INSERT INTO obj_task
       (objective_id, objective_name, grp, area, kpi, frequency, owner, owner_mg)
     VALUES ('ZZV-001', 'Named to two people', 'FI', 'RMG', false, 'Monthly',
             'VisOne / VisTwo', ''),
            ('ZZV-002', 'Named to nobody',     'FI', 'RMG', false, 'Monthly',
             'Harrow', ''),
            /* Daily, so it HAS a closed slot behind it. A note written
               late is what turns a square yellow, and a Monthly row in
               the month on screen has exactly one slot, which is open -
               so nothing with only those can tell green from yellow. */
            ('ZZV-003', 'One a day for VisOne', 'FI', 'RMG', false, 'Daily',
             'VisOne', '')`);
  await db.query(
    `INSERT INTO obj_person (short_name, employee_id, confirmed_by, confirmed_at)
     VALUES ('VisOne', $1, 'objective-test', now()),
            ('VisTwo', $2, 'objective-test', now())`, [VIS[0], VIS[1]]);
  await roles.rebuildOwners();

  const equal = function (a, b) {
    return JSON.stringify(a) === JSON.stringify(b); };
  const auth = require('./auth');
  const asMe = function (id, role) {
    return { Authorization: 'Bearer ' + auth.signToken(id, role || 'USER') };
  };
  /*
    The role a route goes by is the account's, so that is where a test
    changes it. Somebody here with no account at all goes by their token.

    ONLY IN THE TEST BLOCK, said in the query itself. This runs on the
    database people sign in to, and handed a real employee ID it would
    make an ordinary account of whoever that is.
  */
  const roleOf = function (id, role) {
    return db.query("UPDATE account SET role = $2 WHERE employee_id = $1 " +
                    "AND employee_id LIKE '2099%'", [id, role || 'USER']);
  };
  /*
    `instead` is a token to send in place of this person's, and is only
    ever passed by the assertion that drives the refusal below. Without
    it there is no way to make a healthy server answer without
    objectives, and the one thing this door exists for goes untested -
    a mutation deleting the whole check changed nothing, because on a
    working server `tasks` is always there.
  */
  const screen = async function (id, role, instead) {
    await roleOf(id, role);
    const r = await fetch(B + '/api/objectives?period=' + PERIOD,
                          { headers: instead
                              ? { Authorization: 'Bearer ' + instead }
                              : asMe(id, role) });
    let body = null;
    try { body = await r.json(); } catch (e) { body = null; }
    /*
      SAY WHAT THE SERVER SAID.

      Read straight through, a refusal reaches the first assertion below
      as `page.tasks` undefined, and the whole run ends with

          TypeError: Cannot read properties of undefined (reading 'list')
          at shown (objective-test.js:839:24)

      which is a sentence about THIS file, pointing at a line that is
      doing nothing wrong, with no count and no clue. The thing that
      actually went wrong is in the server's log, and nobody reading
      that stack would know to look there.

      It cost a round the first time it happened and another the second,
      both chasing the wrong file. The door says it out loud now: the
      status, the account, the server's own words, and - when the
      server knows which migration is missing - the file to run.
    */
    if (!body || !body.tasks) {
      const said = body
        ? (body.error || JSON.stringify(body).slice(0, 300))
        : '(the reply was not JSON at all)';
      throw new Error(
        '\n\n  /api/objectives answered ' + r.status + ' for ' + id +
        ', with no objectives in it.\n' +
        '  The server said: ' + said + '\n' +
        /*
          server.js folds the set-up sentence into `error` already, so
          printing `setup` as well says the same thing twice. Only added
          when it is not there, for a route that answers without it.
        */
        (body && body.setup && said.indexOf(body.setup) === -1
          ? '  ' + body.setup + '\n' : '') +
        '  Nothing below this can run. The stack behind it is in the\n' +
        "  server's own log:   Get-Content eas.log -Tail 40\n");
    }
    return body;
  };
  /*
    ---- A SQUARE IS TICKED BY WRITING ITS NOTE ----

    tick-task still exists and still takes N and '.', but it refuses Y.
    The ITSM number IS the proof that a check happened, so a square that
    can go green without one says only that somebody clicked - and a
    green square that is not evidence is worse than an empty one,
    because it is believed.

    So this helper writes a note, which is what a person does, and only
    reaches tick-task when a caller asks for a mark other than Y. Both
    routes put the mark in the same place and both refuse a stranger
    with the same sentence, so every assertion below reads the same -
    through the path that is actually used.
  */
  const tick = async function (id, objective, slot, role, mark) {
    const m = mark || 'Y';
    const viaNote = m === 'Y';
    const r = await fetch(
      B + (viaNote ? '/api/objectives/note' : '/api/objectives/tick-task'), {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' },
                               asMe(id, role)),
        body: JSON.stringify(viaNote
          ? { kind: obj.OBJ_KIND_TASK, ref_id: objective, period: PERIOD,
              slot: slot, note: 'WRX' + Date.now() + '-' + slot }
          : { task_id: objective, period: PERIOD, slot: slot, mark: m })
      });
    return { status: r.status, body: await r.json() };
  };
  const shown = function (page) {
    return (page.tasks.list || []).map(function (t) { return t.id; })
      .filter(function (x) { return x.indexOf('ZZV-') === 0; }).sort();
  };
  const row = function (page, id) {
    return (page.tasks.list || []).filter(function (t) { return t.id === id; })[0];
  };

  /*
    THE DOOR SAYS WHAT THE SERVER SAID.

    Read straight through, a refusal here arrived at the first assertion
    as `page.tasks` undefined and ended the run with "Cannot read
    properties of undefined (reading 'list')" - a sentence about this
    file, pointing at a line doing nothing wrong, with no count. The
    reason was in the server's log and nothing said to look there. It
    cost a round twice.
  */
  let doorSaid = null;
  try {
    await screen(VIS[0], 'USER', 'this-is-not-a-token');
    doorSaid = '(it did not throw at all)';
  } catch (e) { doorSaid = e.message; }
  chk('A REFUSAL IS REPORTED, NOT READ AS AN OBJECTIVE',
      /answered 401/.test(doorSaid) && /session expired/.test(doorSaid) &&
      doorSaid.indexOf(VIS[0]) !== -1,
      JSON.stringify(doorSaid.replace(/\s+/g, ' ').trim().slice(0, 150)));
  chk('  and it says where the reason behind it is',
      /eas\.log/.test(doorSaid), 'the log is not named');

  const one = await screen(VIS[0]);
  const two = await screen(VIS[1]);
  const three = await screen(VIS[2]);
  /*
    THE SAME PERSON AS VIS THREE, MADE THE MASTER. Role is then the
    only difference between `three` and `boss` - same account, same
    module, same objectives - so what changes can only be the role. A
    separate admin account would have left a second explanation open.
  */
  const boss = await screen(VIS[2], 'MASTER');

  chk('A PERSON IS SHOWN THE ROLES THEY ARE NAMED ON',
      shown(one).join(',') === 'ZZV-001,ZZV-002,ZZV-003',
      JSON.stringify(shown(one)));

  /*
    THE RULE THE WHOLE FEATURE EXISTS FOR. VIS THREE is in the same
    module as ZZV-001 and would have seen it under the old rule.
  */
  chk('  AND IS NOT SHOWN SOMEBODY ELSE\'S, EVEN IN THEIR OWN MODULE',
      shown(three).join(',') === 'ZZV-002', JSON.stringify(shown(three)));

  /*
    AN OBJECTIVE NOBODY IS NAMED ON STAYS VISIBLE. Until the workbook's
    names are matched to accounts nothing has an owner, and hiding all of
    it would empty the screen rather than protect anything.
  */
  chk('  an objective nobody is named on is still shown to everybody',
      shown(three).indexOf('ZZV-002') !== -1 &&
      shown(one).indexOf('ZZV-002') !== -1);

  /*
    AND THE MASTER IS SHOWN THEIR OWN, LIKE EVERYBODY ELSE.

    This asserted the opposite - that an admin saw all ninety-six here -
    and that was the bug. THIS tab is the reader's own work, and an admin
    has some. Showing them all of it here left an admin with no screen of
    their own.

    `boss` is VIS THREE made the MASTER, so role is the only difference
    between the two reads: they must now show the same objectives.
  */
  chk('THE MASTER IS SHOWN THEIR OWN, NOT EVERYBODY ELSE\'S',
      shown(boss).join(',') === shown(three).join(',') &&
      boss.counts.hidden === three.counts.hidden,
      JSON.stringify({ master: shown(boss), person: shown(three),
                       hidden: boss.counts.hidden }));

  chk('  and the tab badge counts what the grid draws, not what exists',
      boss.tasks.count === boss.tasks.list.length &&
      boss.tasks.count === boss.counts.objectives,
      JSON.stringify({ badge: boss.tasks.count,
                       rows: boss.tasks.list.length,
                       hidden: boss.counts.hidden }));

  /*
    AND EVERYBODY ELSE'S IS STILL THERE, on the tab that is for it. The
    check above would also pass if an admin had simply lost the access -
    this is the half that says they have not.
  */
  chk('  while everybody else\'s is on the Overall tab, which only they get',
      boss.overall && boss.overall.rows.some(function (p) {
        return p.id === VIS[0]; }) && three.overall === null,
      JSON.stringify({ master: boss.overall ? boss.overall.rows.length : null,
                       person: three.overall }));

  chk('  and an ordinary account is told how many it is not being shown',
      three.counts.hidden > one.counts.hidden,
      JSON.stringify({ owner: one.counts.hidden, stranger: three.counts.hidden }));

  /*
    AND THE ADMIN'S SUMMARY CARD COUNTS PAIRS, NOT OBJECTIVES.

    An admin is shown everybody's roles, so a card counting 96
    objectives once each would score most of them off a row the admin
    does not own and nobody writes to any more. The department's
    position is one piece of work per person per objective, and that is
    what an admin is there to track.

    A person's own card is the opposite: their objectives, counted once
    each, against their own squares.
  */
  /*
    AGAINST THE ADMIN'S OWN OBJECTIVE COUNT, NOT AGAINST THE PERSON'S.

    The first version of this compared the admin's card to an ordinary
    person's and asked only that it was bigger - which it is either way,
    because the admin sees ninety-odd objectives and the person sees
    three. Pointing the card back at the unexpanded list left it passing.
  */
  /*
    ----------------------------------------------------------------
    IS THE ADMIN'S CARD COUNTED OVER PAIRS? MEASURED AS A DIFFERENCE.
    ----------------------------------------------------------------
    The first two versions of this compared the card to a number -
    first to an ordinary person's card, then to the objective count -
    and both were wrong, because both depend on how many owners the
    database happens to hold. On a machine where the workbook has not
    been adopted yet obj_task_owner is empty, every objective is one
    entry, and the card is NECESSARILY no bigger than the sheet. The
    assertion failed on a system behaving perfectly.

    So name one more person on an objective and look at what moves.
    One more person on one objective is one more piece of work: the
    card must rise by exactly one. Counted over objectives it does not
    move at all. That holds whether the owner table has 0 rows in it
    or 438, which is the whole point.
  */
  const EXTRA = '20995104';
  await db.query('DELETE FROM team WHERE employee_id = $1', [EXTRA]);
  await db.query(
    `INSERT INTO team (employee_id, full_name, module, is_active)
     VALUES ($1, 'Vis Person 4', 'FI', true)`, [EXTRA]);
  await db.query(
    `INSERT INTO obj_task_owner (objective_id, employee_id, in_rmg, in_mg)
     VALUES ('ZZV-001', $1, true, false)`, [EXTRA]);

  const bossPlus = await screen(VIS[2], 'MASTER');

  await db.query('DELETE FROM obj_task_owner WHERE employee_id = $1', [EXTRA]);
  await db.query('DELETE FROM team           WHERE employee_id = $1', [EXTRA]);

  chk('ONE MORE PERSON ON AN OBJECTIVE IS ONE MORE PIECE OF WORK',
      bossPlus.counts.pairs === boss.counts.pairs + 1 &&
      bossPlus.counts.objectives === boss.counts.objectives,
      JSON.stringify({ pairsBefore: boss.counts.pairs,
                       pairsAfter: bossPlus.counts.pairs,
                       objectivesUnchanged:
                         bossPlus.counts.objectives === boss.counts.objectives }));

  /*
    THE EVERYONE CARD, which is the one counted over pairs. `progress`
    is now the admin's own work - two tabs, two cards - so the figure
    that must move when one more person is named is progressAll's.
  */
  chk('  AND THE EVERYONE CARD MOVES WITH IT, SO IT IS COUNTED OVER PAIRS',
      bossPlus.progressAll.tasks.base === boss.progressAll.tasks.base + 1,
      JSON.stringify({ before: boss.progressAll.tasks.base,
                       after: bossPlus.progressAll.tasks.base }));

  chk('  and the admin\'s OWN card does not, because it is not their role',
      bossPlus.progress.tasks.base === boss.progress.tasks.base,
      JSON.stringify({ before: boss.progress.tasks.base,
                       after: bossPlus.progress.tasks.base }));

  /*
    EVERYONE IS EVERYBODY'S, and it is one table: whoever opens it reads the
    same rows under the same two cards.
  */
  chk('THE EVERYONE TAB SAYS THE SAME TO AN ORDINARY ACCOUNT AS TO A MASTER',
      equal(three.everyone, boss.everyone) &&
      equal(three.progressAll, boss.progressAll) &&
      three.everyone.rows.length > 1,
      JSON.stringify({ person: three.everyone && three.everyone.total,
                       master: boss.everyone && boss.everyone.total }));

  /*
    AND THE MILESTONE IS SCORED OVER PAIRS TOO. UNIQUE_ROLES feeds a
    SMART milestone, and a SMART objective is common - one square
    everybody sees - so it must read the same whoever asked AND it must
    be counted over the individual roles, which is what it is about.
  */
  chk('  AND SO IS THE SHARED MILESTONE',
      bossPlus.unique.total === boss.unique.total + 1,
      JSON.stringify({ before: boss.unique.total,
                       after: bossPlus.unique.total }));

  chk('  AND READS THE SAME FOR EVERYBODY, BECAUSE IT IS ONE SHARED SQUARE',
      one.unique.total === boss.unique.total &&
      one.unique.due === boss.unique.due &&
      one.unique.on === boss.unique.on,
      JSON.stringify({ person: one.unique.total, admin: boss.unique.total }));

  chk('  and a person\'s card is the roles they can see, not the whole sheet',
      one.progress.tasks.base <= one.counts.objectives,
      JSON.stringify({ card: one.progress.tasks.base,
                       shown: one.counts.objectives }));

  chk('THE TICK BUTTON IS OFFERED ONLY WHERE IT WILL WORK',
      row(one, 'ZZV-001').mine === true &&
      row(three, 'ZZV-002').mine === true &&
      !row(three, 'ZZV-001'),
      JSON.stringify({ ownerOnOwn: row(one, 'ZZV-001').mine,
                       strangerOnUnowned: row(three, 'ZZV-002').mine }));

  // ---- and now the ticking itself -------------------------------------
  const t1 = await tick(VIS[0], 'ZZV-001', 0);
  chk('AN OWNER MAY TICK THEIR OWN', t1.status === 200,
      t1.status + ' ' + (t1.body.error || ''));

  const after1 = await screen(VIS[0]);
  const other1 = await screen(VIS[1]);

  chk('  AND IT DOES NOT TICK IT FOR THE OTHER PERSON NAMED ON IT',
      row(after1, 'ZZV-001').marks.charAt(0) === 'Y' &&
      row(other1, 'ZZV-001').marks.charAt(0) !== 'Y',
      JSON.stringify({ who_ticked: row(after1, 'ZZV-001').marks,
                       the_other: row(other1, 'ZZV-001').marks }));

  await tick(VIS[1], 'ZZV-001', 0);
  const twoRows = await db.query(
    "SELECT owner_id, marks FROM obj_log WHERE ref_id = 'ZZV-001' ORDER BY owner_id");

  chk('  and when both have ticked there are two rows, one each',
      twoRows.length === 2 && twoRows[0].owner_id === VIS[0] &&
      twoRows[1].owner_id === VIS[1], JSON.stringify(twoRows));

  const refused = await tick(VIS[2], 'ZZV-001', 0);
  chk('A STRANGER IS REFUSED BY THE SERVER, NOT ONLY BY THE SCREEN',
      refused.status === 403, String(refused.status));

  /*
    AND TOLD THE RIGHT REASON. "it is not your module" on an objective
    that has an owner sends somebody to ask for their Module cell to be
    filled in, which is not the problem and cannot fix it.
  */
  chk('  and told it is assigned to somebody, not that it is the wrong module',
      /assigned to somebody else/i.test(String(refused.body.error)) &&
      !/module/i.test(String(refused.body.error)),
      String(refused.body.error).slice(0, 80));

  /*
    =======================================================================
     THE NOTE IS WHAT TICKS IT
    =======================================================================

    Nasir's rule, and the reason for it: the ITSM number IS the proof
    that a check happened. A square that can go green without one says
    only that somebody clicked, and a green square that is not evidence
    is worse than an empty one, because it is believed.

    Driven at the routes here. portal-ui-test drives the same rule
    through the gestures - a click opens, a double-click edits - but a
    page can only ever be as right as the routes under it, and the
    colours are decided in objTaskState, which is equivalence-locked
    and so cannot be changed to suit this.
  */
  const DAILY = 'ZZV-003';

  /*
    THIS BLOCK RUNS IN THE MONTH ON THE CALENDAR, NOT IN PERIOD.

    PERIOD is a month that has finished, which is right for everything
    else here and useless for this: in a closed month every slot has
    closed, so there is no open square and nothing can be green. The
    first version asked for slot 26 of a 26-slot November and the
    server answered, correctly, that there is no such day.
  */
  const DAY_PERIOD = (function () {
    const d = new Date();
    const m = String(d.getMonth() + 1);
    return d.getFullYear() + '-' + (m.length < 2 ? '0' + m : m);
  })();
  const dayNote = async function (slot, text) {
    const r = await fetch(B + '/api/objectives/note', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' },
                             asMe(VIS[0])),
      body: JSON.stringify({ kind: obj.OBJ_KIND_TASK, ref_id: DAILY,
                             period: DAY_PERIOD, slot: slot,
                             note: text === undefined ? 'WRX-note' : text })
    });
    return { status: r.status, body: await r.json() };
  };
  const dayState = function (body, slot) {
    return String((body && body.states) || '').charAt(slot);
  };

  /* the open slot is the one that has not closed: elapsed counts the
     CLOSED ones, so index `elapsed` is today and `elapsed - 1` is
     yesterday. Getting this backwards reads a past slot as today and
     the whole distinction this block exists for disappears. */
  const elapsed = obj.objSlotsElapsed(DAY_PERIOD, 'Daily', new Date());
  const daySlots = obj.objSlotCount(DAY_PERIOD, 'Daily');

  /*
    SAY SO RATHER THAN PASS. Run this outside October-March, or on a day
    the calendar does not count as a working slot, and there is no open
    square to write on - and every assertion below would pass vacuously
    on a server that had stopped marking anything at all.
  */
  chk('THERE IS AN OPEN SQUARE TODAY TO WRITE AGAINST',
      obj.objPeriods().indexOf(DAY_PERIOD) !== -1 && elapsed < daySlots,
      DAY_PERIOD + ': slot ' + elapsed + ' of ' + daySlots +
      (obj.objPeriods().indexOf(DAY_PERIOD) === -1
        ? ' - outside the objective period' : ''));

  const bare = await fetch(B + '/api/objectives/tick-task', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' },
                           asMe(VIS[0])),
    body: JSON.stringify({ task_id: DAILY, period: DAY_PERIOD,
                           slot: elapsed, mark: 'Y' })
  });
  const bareBody = await bare.json();
  chk('A SQUARE CANNOT BE TICKED WITHOUT ITS NOTE',
      bare.status === 400, String(bare.status));
  chk('  and the refusal says the note is what ticks it',
      /note/i.test(String(bareBody.error)),
      String(bareBody.error).slice(0, 80));

  const onTime = await dayNote(elapsed);
  chk('A NOTE ON TODAY MARKS IT, AND MARKS IT GREEN',
      onTime.status === 200 && String(onTime.body.marks).charAt(elapsed) === 'Y' &&
      dayState(onTime.body, elapsed) === 'y',
      JSON.stringify({ status: onTime.status,
                       mark: String(onTime.body.marks).charAt(elapsed),
                       state: dayState(onTime.body, elapsed) }));

  /*
    AND THE REPLY IS THE SAME SHAPE AS THE LOAD. The page repaints the
    square from this reply and from nothing else, so a reply that is
    not a string of state characters leaves the square showing the
    colour it had before the note was written.
  */
  chk('  and the reply carries the fresh state as a string, like the load',
      typeof onTime.body.states === 'string' &&
      onTime.body.states.length === String(onTime.body.marks).length,
      JSON.stringify({ states: typeof onTime.body.states,
                       lenStates: String(onTime.body.states).length,
                       lenMarks: String(onTime.body.marks).length }));

  if (elapsed > 0) {
    const late = await dayNote(0);
    chk('A NOTE ON A DAY THAT HAS PASSED MARKS IT YELLOW, NOT GREEN',
        late.status === 200 && String(late.body.marks).charAt(0) === 'Y' &&
        dayState(late.body, 0) === 'l',
        JSON.stringify({ mark: String(late.body.marks).charAt(0),
                         state: dayState(late.body, 0) }));

    const cleared = await dayNote(0, '');
    chk('  and taking that note away puts it back to red',
        cleared.status === 200 &&
        String(cleared.body.marks).charAt(0) === '.' &&
        dayState(cleared.body, 0) === 'n',
        JSON.stringify({ mark: String(cleared.body.marks).charAt(0),
                         state: dayState(cleared.body, 0) }));
  } else {
    chk('A NOTE ON A DAY THAT HAS PASSED MARKS IT YELLOW, NOT GREEN',
        false, 'no day has closed yet in ' + DAY_PERIOD + ' - cannot tell ' +
               'green from yellow, so this says so rather than passing');
  }

  const gone = await dayNote(elapsed, '');
  chk("AND CLEARING TODAY'S NOTE LEAVES IT UNMARKED, NOT MISSED",
      gone.status === 200 && String(gone.body.marks).charAt(elapsed) === '.' &&
      dayState(gone.body, elapsed) === '.',
      JSON.stringify({ mark: String(gone.body.marks).charAt(elapsed),
                       state: dayState(gone.body, elapsed) }));

  await db.query("DELETE FROM obj_log WHERE ref_id LIKE 'ZZV-003%'");


  // ---- the department figure ------------------------------------------
  /*
    UNIQUE_ROLES SCORES A SMART MILESTONE, which is one shared square
    everybody sees, so it must read the same whoever is looking - and it
    must not freeze as people move to their own squares.

    A UNIQUE ROLE IS INDIVIDUAL, so there is no one verdict on an
    objective to arrive at. The department counts PAIRS: two people on
    ZZV-001 are two pieces of work, and when one of them has ticked the
    department has done one of two - not none, and not both.
  */
  let read = await objRead.readObjLog(VIS[0]);
  const pairKey = function (who) {
    return obj.objLogKey(PERIOD, 'TASK', objRead.pairId('ZZV-001', who));
  };
  const markOf = function (k) { return String((read.pairByKey[k] || {}).marks || ''); };

  chk('THE DEPARTMENT COUNTS ONE SQUARE PER PERSON PER OBJECTIVE',
      markOf(pairKey(VIS[0])).charAt(0) === 'Y' &&
      markOf(pairKey(VIS[1])).charAt(0) === 'Y',
      JSON.stringify([markOf(pairKey(VIS[0])), markOf(pairKey(VIS[1]))]));

  await db.query(
    "DELETE FROM obj_log WHERE ref_id = 'ZZV-001' AND owner_id = $1", [VIS[1]]);
  read = await objRead.readObjLog(VIS[0]);

  /*
    THE CHECK THAT SAYS WHY THE OLD AGGREGATE WAS WRONG. It combined the
    two into one square that was done only when BOTH were, so one person
    finishing and one not scored exactly the same as nobody starting -
    which throws away the individuality that is the point of the sheet.
  */
  chk('  ONE PERSON FINISHING IS ONE DONE, NOT NONE AND NOT BOTH',
      markOf(pairKey(VIS[0])).charAt(0) === 'Y' &&
      markOf(pairKey(VIS[1])).charAt(0) !== 'Y',
      JSON.stringify([markOf(pairKey(VIS[0])), markOf(pairKey(VIS[1]))]));

  chk('  and the person who did it still sees their own square ticked',
      (read.byKey[obj.objLogKey(PERIOD, 'TASK', 'ZZV-001', VIS[0])] || {})
        .marks.charAt(0) === 'Y');

  /*
    AND THE EXPANDED LIST IS WHAT MAKES THAT COUNTABLE. One entry per
    pair, with an objective nobody is named on coming through once under
    its own id - so the ported arithmetic counts 453 pieces of work
    without being told what an owner is.
  */
  const allTasks = await objRead.readObjTasks();
  const expanded = objRead.expandByOwner(
    allTasks.tasks.filter(function (t) { return t.id.indexOf('ZZV-') === 0; }),
    read.owners);

  chk('AN OBJECTIVE WITH TWO PEOPLE ON IT BECOMES TWO ENTRIES',
      expanded.filter(function (t) {
        return objRead.splitPairId(t.id).objectiveId === 'ZZV-001';
      }).length === 2,
      JSON.stringify(expanded.map(function (t) { return t.id; })));

  chk('  AND ONE NOBODY IS NAMED ON STAYS A SINGLE ENTRY, UNDER ITS OWN ID',
      expanded.filter(function (t) { return t.id === 'ZZV-002'; }).length === 1,
      JSON.stringify(expanded.map(function (t) { return t.id; })));

  /*
    AND IT KEEPS THE OBJECTIVE'S OWN FIELDS, not a copy of the first
    one's. This said "they are all Monthly", which held only while every
    row in the fixture happened to be - a check on the fixture, not on
    the expansion, and it failed the moment a Daily role was added for
    a reason that had nothing to do with it. Each entry is now compared
    against the objective it came from, which is the thing meant all
    along and is true however the fixture grows.
  */
  chk('  each expanded entry keeps the objective it came from',
      expanded.length > 0 && expanded.every(function (t) {
        const from = objRead.splitPairId(t.id).objectiveId;
        if (from.indexOf('ZZV-') !== 0) return false;
        const src = allTasks.tasks.filter(function (x) {
          return x.id === from;
        })[0];
        return Boolean(src) && t.frequency === src.frequency &&
               t.group === src.group;
      }),
      JSON.stringify(expanded.map(function (t) {
        return t.id + ':' + t.frequency;
      })));

  /*
    A NOTE GOES ON THE SAME SQUARE AS THE TICK. On the shared row it
    would be saved and then never shown again by the grid that wrote it.
  */
  const noted = await fetch(B + '/api/objectives/note', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, asMe(VIS[0])),
    body: JSON.stringify({ kind: 'TASK', ref_id: 'ZZV-001', period: PERIOD,
                           slot: 0, note: 'mine alone' })
  });
  const noteRows = await db.query(
    `SELECT owner_id, notes FROM obj_log
      WHERE ref_id = 'ZZV-001' AND notes::text LIKE '%mine alone%'`);

  chk('A NOTE IS WRITTEN ON THE SAME SQUARE AS THE TICK IT EXPLAINS',
      noted.status === 200 && noteRows.length === 1 &&
      noteRows[0].owner_id === VIS[0],
      noted.status + ' ' + JSON.stringify(noteRows.map(function (r) {
        return r.owner_id; })));

  await wipeVis();


  // =========================================================================
  console.log('');
  console.log('  Taking a workbook as the record');
  // =========================================================================
  const adopt = require('./objective-adopt');
  const BK = ['20995201', '20995202'];
  const BID = 'ZZB-';

  const wipeBook = async function () {
    await db.query("DELETE FROM obj_log        WHERE ref_id       LIKE 'ZZB-%'");
    await db.query("DELETE FROM obj_task_owner WHERE objective_id LIKE 'ZZB-%'");
    await db.query("DELETE FROM obj_task       WHERE objective_id LIKE 'ZZB-%'");
    await db.query("DELETE FROM obj_person     WHERE short_name   LIKE 'Zeb%'");
    await db.query('DELETE FROM obj_person     WHERE employee_id  = ANY($1)', [BK]);
    await db.query('DELETE FROM team           WHERE employee_id  = ANY($1)', [BK]);
  };
  await wipeBook();

  await db.query(
    `INSERT INTO team (employee_id, full_name, module, is_active)
     VALUES ($1, 'Zebadiah Marlow', 'FI', true),
            ($2, 'Zenobia Marlow',  'FI', true)`, BK);

  /*
    THE SHEET, AS TAB SEPARATED TEXT. Written out rather than built from
    a loop so that what the parser is handed is readable here: a heading
    row and three objectives, one of them named to two people.
  */
  const HEAD = ['Objective ID', 'Closing Objectives', 'Category',
                'Objective name', 'Group', 'Area', 'KPI',
                'Objective / Description', 'Target', 'Measurement Method',
                'Frequency', 'Responsible Person', 'Responsible Person [MG]',
                'Related T-codes [RMG]', 'Related T-codes [MG]',
                'Remarks / Outcome'].join('\t');

  const brow = function (id, name, owner, ownerMg, freq) {
    return [id, '', 'Operations', name, 'FI', 'RMG', 'No', 'does a thing',
            '100%', 'counted', freq || 'Monthly', owner, ownerMg || '',
            '', '', ''].join('\t');
  };

  /*
    ---------------------------------------------------------------------
     THE SHEET CARRIES WHAT IS ALREADY ON RECORD, AND THEN THE TEST ROWS.
    ---------------------------------------------------------------------
    NOT THREE ROWS ON THEIR OWN. The Unique Roles sheet IS obj_task, so a
    workbook holding only the test's rows says every other objective has
    been retired - and adopting it would delete all of them. On this
    sandbox that is 96 rows; on the machine that keeps the record it is
    the real sheet, and `node objective-test.js` would quietly destroy a
    year of it.

    attendance-test had exactly this bug - a cleanup that swept every row
    whose remarks began "Attendance file" - and it was caught by planting
    real data and running the suite over it rather than by reading it. So
    this builds the file the way a real one is built: everything that is
    there, plus what is being tested.
  */
  const already = await db.query(
    'SELECT ' + adopt.COLUMNS + " FROM obj_task WHERE objective_id NOT LIKE 'ZZB-%'" +
    ' ORDER BY objective_id');
  const tsv = function (v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/[\t\r\n]+/g, ' ');
  };
  const asRow = function (r) {
    return [r.objective_id, r.closing_objective, r.category, r.objective_name,
            r.grp, r.area, r.kpi ? 'Yes' : 'No', r.description, r.target,
            r.method, r.frequency, r.owner, r.owner_mg, r.tcodes_rmg,
            r.tcodes_mg, r.remarks].map(tsv).join('\t');
  };
  const KEEP = already.map(asRow);

  /*
    AND IT PUTS BACK WHAT A SHEET CANNOT CARRY.

    Two objectives on the machine that keeps the record hold a real
    newline inside the objective name - "Production Order Management \\n
    (Re-open, Lock/Unlock...)" - typed into Excel with Alt+Enter. A tab
    separated file cannot carry that: a newline in a cell IS the end of
    the row, so asRow above turns it into a space.

    Which means the sheet this suite builds is NOT a faithful copy of
    those two rows, and adopting it rewrites them. Running the tests
    would quietly normalise real data. That is not a test's business,
    whatever the product does with the same file, so whatever a sheet
    could not carry is written back after every adopt and checked at the
    end. Planting a newline in a real row and watching the stored text
    come back collapsed is how this was found.
  */
  const COLS = adopt.COLUMNS.split(', ');
  const FRAGILE = already.filter(function (r) {
    return COLS.some(function (c) {
      return /[\t\r\n]/.test(String(r[c] === null || r[c] === undefined ? '' : r[c]));
    });
  });

  /*
    AND IT RESTORES WHATEVER MOVED, NOT ONLY THE NEWLINES.

    The first version of this put back only the rows holding a newline,
    and a row belonging to another suite still failed the check below:
    ZZT-011 was inserted with NULLs, and adopt writes '' for a cell the
    sheet does not carry. Which is correct of adopt - a blank cell is
    blank - but it is still this suite changing a row it did not make.
    Found by having the check name the column rather than count.

    So the comparison is the authority and the repair follows it: every
    column adopt touches, every row that was here first.
  */
  const mend = async function () {
    const rest = COLS.slice(1);
    const now = await db.query(
      'SELECT ' + adopt.COLUMNS + " FROM obj_task WHERE objective_id NOT LIKE 'ZZB-%'");
    const held = {};
    now.forEach(function (r) { held[r.objective_id] = r; });
    for (let i = 0; i < already.length; i++) {
      const was = already[i];
      const is = held[was.objective_id];
      if (!is) { continue; }
      const differs = COLS.some(function (c) {
        return String(was[c]) !== String(is[c]);
      });
      if (!differs) { continue; }
      await db.query(
        'UPDATE obj_task SET ' +
        rest.map(function (c, j) { return c + ' = $' + (j + 2); }).join(', ') +
        ' WHERE objective_id = $1',
        [was.objective_id].concat(rest.map(function (c) { return was[c]; })));
    }
  };

  /*
    AND THE FIRST THING ASKED OF IT IS THAT IT CHANGES NOTHING.

    A faithful copy of what is on record must read as no work to do. It
    is worth asserting in its own right - re-adopting the current state
    being a no-op is the property that makes an accidental second upload
    harmless - and it also proves the rows below are a safe baseline
    rather than 96 silent corrections waiting to be written.
  */
  const mirror = await adopt.look(KEEP.length ? [HEAD].concat(KEEP).join('\n')
                                              : [HEAD, brow('ZZB-000', 'x', 'Zebadiah')].join('\n'));

  /*
    EXCEPT WHERE THE RECORD HOLDS TEXT A SHEET CANNOT HOLD.

    Two of the objectives on the machine that keeps the record have a
    real newline inside the objective name - "Production Order
    Management \n (Re-open, Lock/Unlock...)" - put there by whoever
    typed it into Excel with Alt+Enter. A tab separated file has no way
    to carry that: a newline in a cell IS the end of the row, so both
    the browser and this test turn it into a space before sending.

    So the round trip is not byte for byte, and asserting that it was
    failed on a database that is perfectly correct. What must be true is
    narrower and more useful: nothing is added, nothing is removed, and
    anything that reads as changed differs ONLY in its whitespace. A row
    whose CONTENT differed would still fail, loudly, which is the thing
    worth catching.

    On the screen this shows up once: the first workbook corrects those
    two rows to what the sheet actually says, and every upload after
    that agrees with them.
  */
  const flat = function (v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/\s+/g, ' ').trim();
  };
  const contentOnly = (mirror.changed || []).filter(function (c) {
    return c.fields.some(function (f) { return flat(f.from) !== flat(f.to); });
  });

  if (KEEP.length) {
    chk('A WORKBOOK THAT MATCHES THE RECORD IS NO WORK AT ALL',
        mirror.counts.added === 0 && mirror.counts.removed === 0 &&
        contentOnly.length === 0,
        JSON.stringify(mirror.counts) +
        (contentOnly.length
          ? ' first real difference: ' + JSON.stringify(contentOnly[0]) : '') +
        (mirror.counts.changed
          ? ' (' + mirror.counts.changed + ' differ in whitespace only)' : ''));
  }

  const sheetA = [HEAD].concat(KEEP, [
    brow('ZZB-001', 'First one',  'Zebadiah'),
    brow('ZZB-002', 'Second one', 'Zebadiah / Zenobia'),
    brow('ZZB-003', 'Third one',  'Zeb Support Team'),
    brow('ZZB-005', 'Fifth one',   'Zenobia')]).join('\n');

  // ---- look writes nothing --------------------------------------------
  const lookA = await adopt.look(sheetA);
  const noneYet = await db.query(
    "SELECT count(*)::int AS n FROM obj_task WHERE objective_id LIKE 'ZZB-%'");
  chk('LOOKING AT A WORKBOOK WRITES NOTHING',
      lookA.ok === true && lookA.counts.added === 4 &&
      lookA.counts.removed === 0 && noneYet[0].n === 0,
      JSON.stringify({ counts: lookA.counts, rows: noneYet[0].n }));

  /*
    ---------------------------------------------------------------------
     A SHORTER SHEET AND THE MILESTONE STILL COUNTING THE OLD NUMBER
    ---------------------------------------------------------------------

    One SMART milestone is scored UNIQUE_ROLES: its target is how many
    unique roles the department has, read off the tracking sheet when it
    was first added. Shorten the roles sheet and the milestone keeps
    asking for the old figure - so a department that has finished every
    one of its roles reads as short of target, on a dashboard, with
    nothing anywhere saying why.

    IT IS NOT CORRECTED BY THE UPLOAD. An upload never changes how a
    milestone already on record is counted, which is the rule that makes
    a corrected sheet safe to upload at all. It is reported.
  */
  const zzPlanWas = await db.query(
    "SELECT milestone_id, target FROM obj_plan WHERE auto_source = " +
    "'UNIQUE_ROLES'");
  const taskNow = (await db.query(
    'SELECT count(*)::int AS n FROM obj_task'))[0].n;
  await db.query(
    "INSERT INTO obj_plan (milestone_id, row_id, category, weight, " +
    "objective, milestone, expected_outcome, count_type, target, per, " +
    "owner, auto_source) VALUES ($1,'ZZR-R01','Zed',10,'Zed objective'," +
    "'Zed every unique role','', 'NUMBER', $2, 'MONTH','','UNIQUE_ROLES')",
    ['ZZR-900', taskNow]);

  await db.query(
    "INSERT INTO obj_plan (milestone_id, row_id, category, weight, " +
    "objective, milestone, expected_outcome, count_type, target, per, " +
    "owner, auto_source) VALUES ('ZZR-901','ZZR-R01','Zed',10,'Zed two'," +
    "'Monitor 40 SAP processes, Zed 98.5% SLA','', 'NUMBER', 96, 'MONTH'," +
    "'','UNIQUE_ROLES')");

  const shorter = await adopt.look(sheetA);
  const zzOne = (shorter.retarget || []).filter(function (r) {
    return r.id === 'ZZR-900'; })[0];

  /*
    sheetA adds four and removes none, so the department ends with four
    more roles than the milestone was set to - which is the whole point:
    the figure moves whether the sheet grows or shrinks, and a target
    frozen at the old count is wrong either way.
  */
  chk('A MILESTONE COUNTING THE UNIQUE ROLES IS REPORTED WHEN THE ' +
      'NUMBER MOVES',
      Boolean(zzOne) && zzOne.was === taskNow &&
      zzOne.now === taskNow + 4,
      JSON.stringify(zzOne || (shorter.retarget || []).slice(0, 2)));
  chk('  but not the one of the thirteen that is a percentage of them',
      (shorter.retarget || []).filter(function (r) {
        return r.id === 'ZZR-901'; }).length === 0,
      JSON.stringify(shorter.retarget || []).slice(0, 200));
  await db.query("DELETE FROM obj_plan WHERE milestone_id = 'ZZR-901'");

  chk('  and looking changed none of them',
      JSON.stringify(await db.query(
        "SELECT milestone_id, target FROM obj_plan WHERE auto_source = " +
        "'UNIQUE_ROLES' AND milestone_id <> 'ZZR-900'")) ===
      JSON.stringify(zzPlanWas),
      JSON.stringify(zzPlanWas));

  /*
    AND THE FIGURE COUNTS WHAT THE SHEET DROPS, NOT ONLY WHAT IT ADDS.

    THE ONE THAT MATTERS, AND THE ONE THAT WAS NOT TESTED. A shortened
    workbook is the whole reason this exists, and sheetA above only ever
    grows - so taking the removals out of the arithmetic altogether
    changed nothing it looked at and passed. A sheet with rows missing
    is the case, so it is the case that has to be driven.
  */
  const trimmed = [HEAD].concat(KEEP.slice(0, Math.max(1, KEEP.length - 3)))
    .join('\n');
  const short = await adopt.look(trimmed);
  const zzShort = (short.retarget || []).filter(function (r) {
    return r.id === 'ZZR-900'; })[0];
  chk('  and the figure counts what the sheet drops, not only what it adds',
      Boolean(zzShort) && short.counts.removed === 3 &&
      zzShort.now === taskNow - 3,
      JSON.stringify({ removed: short.counts.removed,
                       says: zzShort || null, was: taskNow }));

  /*
    AND A MILESTONE THAT STILL AGREES IS NOT MENTIONED. A preview that
    warns about a number which is already right is a preview people stop
    reading - and then it is no use on the day the number is wrong.
  */
  await db.query("UPDATE obj_plan SET target = $1 WHERE milestone_id = " +
                 "'ZZR-900'", [taskNow + 4]);
  const settled = await adopt.look(sheetA);
  chk('  and one that already agrees is not mentioned at all',
      (settled.retarget || []).filter(function (r) {
        return r.id === 'ZZR-900'; }).length === 0,
      JSON.stringify(settled.retarget || []));
  await db.query("DELETE FROM obj_plan WHERE milestone_id = 'ZZR-900'");

  const zeb = function (list) {
    return (list || []).map(function (x) { return x.shortName; })
      .filter(function (n) { return n.indexOf('Zeb') === 0 ||
                                    n.indexOf('Zen') === 0; }).sort();
  };
  chk('  and the names it carries are proposed, not guessed',
      zeb(lookA.names.resolved).join(',') === 'Zebadiah,Zenobia' &&
      zeb(lookA.names.unresolved).join(',') === 'Zeb Support Team',
      JSON.stringify({ resolved: zeb(lookA.names.resolved),
                       unresolved: zeb(lookA.names.unresolved) }));

  /*
    ---------------------------------------------------------------------
     A NAME THE MATCHER CANNOT PLACE, AND THE DIRECTORY THAT ANSWERS IT
    ---------------------------------------------------------------------

    "Al Mamun" and "Mamun" are two different people on the real sheet.
    "Mamun" is a whole word of "Md. Abdullah Al Mamun" and only the START
    of "Mohammad Mamunur Rashid", so the matcher sees the first and is
    blind to the second - and the first has already been claimed by the
    longer name. The matcher is right to stay blind: reaching for a
    prefix would also turn "Marsh" into "Marshal", which is a different
    person's objectives.

    So the answer is not a cleverer matcher. It is the directory,
    delivered with the look, for somebody to pick from.
  */
  const mamunRoster = [
    { employee_id: '20991101', full_name: 'Md. Abdullah Al Mamun' },
    { employee_id: '20991102', full_name: 'Mohammad Mamunur Rashid' },
    { employee_id: '20991103', full_name: 'Mr Marshal Stone' },
    /*
      HERE SO THE LENGTH GUARD HAS SOMETHING TO REFUSE. Without a name
      that BEGINS with a short one, "two letters are enough" changes
      nothing and the assertion below passes whether the guard is there
      or not - which is what it did until a mutation said so.
    */
    { employee_id: '20991104', full_name: 'Md Alauddin Khan' }
  ];
  const mamun = roles.propose(['Al Mamun', 'Mamun', 'Marsh'],
                              mamunRoster, []);
  const mamunUn = mamun.unresolved.reduce(function (o, u) {
    o[u.shortName] = u; return o; }, {});

  chk('THE LONGER NAME CLAIMS THE PERSON, AND THE SHORTER IS ASKED ABOUT',
      mamun.resolved.length === 1 &&
      mamun.resolved[0].shortName === 'Al Mamun' &&
      mamun.resolved[0].fullName === 'Md. Abdullah Al Mamun' &&
      Boolean(mamunUn.Mamun),
      JSON.stringify(mamun.resolved));

  /*
    A PREFIX IS OFFERED, AND NEVER ACTED ON.

    "Marsh" must not BECOME Marshal Stone - that is somebody else's
    objectives, settled by a machine on a guess. But refusing to mention
    him is a different thing, and the wrong one: the real sheet's "Mamun"
    is Mamunur Rashid, and nothing but a prefix was ever going to find
    him. So the guess is offered for a person to answer, and the answer
    is what settles it.
  */
  chk('  and a name that is only the START of somebody is not RESOLVED to them',
      Boolean(mamunUn.Marsh) && mamun.resolved.every(function (r) {
        return r.shortName !== 'Marsh'; }),
      JSON.stringify(mamunUn.Marsh || null));

  const marshCand = (mamunUn.Marsh || {}).candidates || [];
  chk('  but it IS offered, marked as a guess rather than a match',
      marshCand.length === 1 && marshCand[0].employeeId === '20991103' &&
      marshCand[0].near === true,
      JSON.stringify(marshCand));

  /*
    AND TWO LETTERS SUGGEST NOBODY. "Md" begins a word in most of these
    names, so a short name has to be long enough for the start of it to
    mean something. Read with the exact matches excluded, the way
    propose() calls it - a whole word is the start of itself, so with
    nothing excluded even an outright match comes back as a guess.
  */
  const nearAl = roles.nearFor('Al', mamunRoster,
                               roles.candidatesFor('Al', mamunRoster));
  const nearMamun = roles.nearFor('Mamun', mamunRoster,
                                  roles.candidatesFor('Mamun', mamunRoster));
  chk('  and a name too short for its start to mean anything offers nobody',
      nearAl.length === 0 && nearMamun.length === 1 &&
      nearMamun[0].employee_id === '20991102',
      JSON.stringify({ al: nearAl.map(function (p) { return p.full_name; }),
                       mamun: nearMamun.map(function (p) {
                         return p.full_name; }) }));

  /*
    AND THE START OF A WORD, NOT ANY PART OF ONE.

    Matching anywhere inside a word would offer "Ali" to every Khalil and
    Jalil in the directory, and a list of guesses that long is no help at
    all - the point of offering one is that it is usually right.
  */
  chk('  and the MIDDLE of a word is not the start of it',
      roles.nearFor('bdul', mamunRoster, []).length === 0,
      JSON.stringify(roles.nearFor('bdul', mamunRoster, [])
        .map(function (x) { return x.full_name; })));

  /*
    AND SOMEBODY WHO MATCHES OUTRIGHT IS NOT OFFERED TWICE.

    Asked with "Al Mamun" this could not fail: "Al" is two letters, so
    the length guard returns before the exclusion is ever consulted, and
    deleting the exclusion changed nothing here. Every word of the name
    has to clear the guard for this to be about the exclusion at all.
  */
  const twice = roles.nearFor('Abdullah Mamun', mamunRoster,
                              roles.candidatesFor('Abdullah Mamun',
                                                  mamunRoster));
  chk('  and somebody who matches outright is not offered twice',
      roles.candidatesFor('Abdullah Mamun', mamunRoster).length === 1 &&
      twice.length === 0,
      JSON.stringify(twice.map(function (p) { return p.full_name; })));

  /*
    AND THE CANDIDATE CARRIES A NAME AND AN ID THE SCREEN CAN USE.

    These are employeeId and fullName. The card read them as employee_id
    and full_name, so both were undefined: the one suggestion it had to
    offer drew as a blank pill with an empty id on it, and an empty id
    is how a name is settled as not a person at all. The only control on
    offer was unreadable and did the opposite of what it looked like.
  */
  const mamunCand = (mamunUn.Mamun || {}).candidates || [];
  chk('  and a candidate is given as employeeId and fullName',
      mamunCand.length === 2 && mamunCand[0].employeeId === '20991101' &&
      mamunCand[0].fullName === 'Md. Abdullah Al Mamun' &&
      mamunCand[0].employee_id === undefined,
      JSON.stringify(mamunCand));

  /*
    AND THE PERSON IT ACTUALLY IS.

    This is the whole of his sheet's Mamun. The only whole-word match is
    already "Al Mamun", so the exact candidate is the one answer that
    cannot be right - and the right one differs by three letters nobody
    typed. Offered second, as a guess, which is one press instead of
    thirty-six names to scroll.
  */
  chk('  and the person the sheet actually meant is offered after them',
      mamunCand.length === 2 && mamunCand[1].employeeId === '20991102' &&
      mamunCand[1].fullName === 'Mohammad Mamunur Rashid' &&
      mamunCand[1].near === true && mamunCand[0].near === undefined,
      JSON.stringify(mamunCand));

  /*
    AND THE LOOK CARRIES THE WHOLE DIRECTORY, so the screen can offer
    somebody the matcher never considered.
  */
  const dirLook = await adopt.look(sheetA);
  const dir = (dirLook.names && dirLook.names.directory) || [];
  const inTeam = (await db.query(
    'SELECT count(*)::int AS n FROM team WHERE is_active = true'))[0].n;
  chk('THE LOOK CARRIES THE TEAM DIRECTORY FOR THE SCREEN TO OFFER',
      dir.length === inTeam && dir.length > 1 &&
      Boolean(dir[0].employeeId) && Boolean(dir[0].fullName),
      dir.length + ' of ' + inTeam + ' active, first ' +
      JSON.stringify(dir[0] || null));

  const sortedDir = dir.map(function (d) { return d.fullName; });
  chk('  and it is in name order, not whatever the table gives back',
      JSON.stringify(sortedDir) ===
      JSON.stringify(sortedDir.slice().sort()),
      sortedDir.slice(0, 3).join(' | '));

  /*
    AND NAMING SOMEBODY THE MATCHER NEVER PROPOSED IS ALLOWED AND STICKS.
    This is the whole point: "Mamun" is Mohammad Mamunur Rashid, and no
    amount of matching was ever going to work that out.
  */
  await db.query("DELETE FROM obj_person WHERE short_name = 'Zeb Elsewhere'");
  await db.query('DELETE FROM team WHERE employee_id = $1', ['20991102']);
  await db.query(
    "INSERT INTO team (employee_id, full_name, module, is_active) " +
    "VALUES ('20991102', 'Zebulon Elsewhere Rashid', 'FI', true)");
  const placed = await adopt.nameIs('Zeb Elsewhere', '20991102',
                                    { id: BK[0] });
  const placedRow = await db.query(
    "SELECT employee_id FROM obj_person WHERE short_name = 'Zeb Elsewhere'");
  chk('A PERSON THE MATCHER NEVER PROPOSED CAN STILL BE NAMED',
      placed.ok === true && placedRow.length === 1 &&
      placedRow[0].employee_id === '20991102',
      JSON.stringify({ ok: placed.ok, row: placedRow[0] || null }));
  await db.query("DELETE FROM obj_person WHERE short_name = 'Zeb Elsewhere'");
  await db.query('DELETE FROM team WHERE employee_id = $1', ['20991102']);

  // ---- adopt ------------------------------------------------------------
  const gotA = await adopt.adopt(sheetA, { id: BK[0] }, lookA.counts);
  await mend();
  const haveA = await db.query(
    "SELECT objective_id, objective_name, frequency, owner FROM obj_task " +
    "WHERE objective_id LIKE 'ZZB-%' ORDER BY objective_id");
  chk('ADOPTING IT WRITES THE OBJECTIVES',
      gotA.ok === true && haveA.length === 4 &&
      haveA[0].objective_id === 'ZZB-001',
      JSON.stringify(haveA.map(function (r) { return r.objective_id; })));

  const kept = await db.query(
    "SELECT count(*)::int AS n FROM obj_task WHERE objective_id NOT LIKE 'ZZB-%'");
  chk('  AND LEAVES EVERY OTHER OBJECTIVE EXACTLY WHERE IT WAS',
      kept[0].n === already.length,
      JSON.stringify({ before: already.length, after: kept[0].n }));

  /*
    A PROPOSAL IS NOT A CONFIRMATION, AND NOBODY IS PLACED UNTIL SOMEBODY
    SAYS SO. The importer can see that "Zebadiah" is probably Zebadiah
    Marlow; acting on that would be guessing at who may read whose
    objectives. So adopting a workbook names nobody by itself.
  */
  const beforeSaid = await db.query(
    "SELECT count(*)::int AS n FROM obj_task_owner " +
    "WHERE objective_id LIKE 'ZZB-%'");
  chk('  AND NOBODY IS PLACED ON THEM UNTIL A PERSON SAYS WHO IS WHO',
      beforeSaid[0].n === 0, beforeSaid[0].n + ' row(s)');

  await adopt.nameIs('Zebadiah', BK[0], { id: BK[0] });
  await adopt.nameIs('Zenobia',  BK[1], { id: BK[0] });

  const ownA = await db.query(
    "SELECT objective_id, employee_id FROM obj_task_owner " +
    "WHERE objective_id LIKE 'ZZB-%' ORDER BY objective_id, employee_id");
  chk('  AND ONCE THEY HAVE, THE OBJECTIVES ARE THEIRS',
      ownA.length === 4 &&
      ownA.filter(function (o) { return o.objective_id === 'ZZB-002'; })
        .length === 2,
      JSON.stringify(ownA.map(function (o) {
        return o.objective_id + ':' + o.employee_id; })));

  chk('  and a name nobody has placed is on the list, not invented',
      (await db.query(
        "SELECT employee_id FROM obj_person WHERE short_name = 'Zeb Support Team'"
      ))[0].employee_id === null,
      'null employee_id');

  // ---- the second workbook: one changed, one gone, one new -------------
  const sheetB = [HEAD].concat(KEEP, [
    brow('ZZB-001', 'First one',   'Zebadiah', '', 'Weekly'),
    brow('ZZB-002', 'Second one',  'Zebadiah / Zenobia'),
    brow('ZZB-004', 'Fourth one',  'Zenobia')]).join('\n');

  /*
    SOMETHING RECORDED AGAINST THE OBJECTIVE THAT IS ABOUT TO GO. This
    is the whole promise of the removal: the objective disappears and
    what was ticked against it does not.
  */
  await db.query(
    `INSERT INTO obj_log (period, kind, ref_id, owner_id, marks, value, status)
     VALUES ($1, 'TASK', 'ZZB-003', $2, 'Y', 0, '')`, [PERIOD, BK[0]]);

  /* And on the two that stay. The first is monthly here and weekly there. */
  const madeAt = new Date(2026, 10, 10, 11).getTime();
  const own1 = { t: 'Zed monthly', by: 'Zed', id: BK[0], at: madeAt,
                 made: madeAt, n: 1 };
  for (const ref of ['ZZB-001', 'ZZB-002']) {
    await db.query(
      `INSERT INTO obj_log (period, kind, ref_id, owner_id, marks, value,
                            status, marked_at, notes)
       VALUES ('2026-11', 'TASK', $1, $2, 'Y', 0, '', $3, $4)`,
      [ref, BK[0], JSON.stringify({ 0: madeAt }), JSON.stringify({ 0: own1 })]);
  }
  const logOf = async function (ref) {
    return (await db.query(
      `SELECT marks, marked_at, notes FROM obj_log
        WHERE ref_id = $1 AND owner_id = $2 AND period = '2026-11'`,
      [ref, BK[0]]))[0]; };
  const log2 = JSON.stringify(await logOf('ZZB-002'));

  const lookB = await adopt.look(sheetB);
  /*
    NAMED, NOT COUNTED.

    These two used to read lookB.counts.changed === 1 and
    lookB.changed[0]. Both are hostage to how much real data the
    database happens to hold: the rows above put back a newline a sheet
    cannot carry, so that objective reads as changed too, and it sorts
    ahead of ZZB-001. Three assertions failed on a database doing
    exactly the right thing. A test that asks about ZZB-001 should say
    ZZB-001.
  */
  const idsOf = function (list) {
    return (list || []).map(function (r) { return r.id; }).sort().join(',');
  };
  const changedZZB = (lookB.changed || []).filter(function (c) {
    return c.id.indexOf('ZZB-') === 0;
  });

  chk('A SECOND WORKBOOK IS READ AGAINST WHAT IS ALREADY THERE',
      idsOf(lookB.added) === 'ZZB-004' &&
      idsOf(lookB.removed) === 'ZZB-003,ZZB-005' &&
      idsOf(changedZZB) === 'ZZB-001',
      JSON.stringify({ counts: lookB.counts,
                       added: idsOf(lookB.added),
                       changed: idsOf(changedZZB),
                       removed: idsOf(lookB.removed) }));

  chk('  and a changed row says which field, from what, to what',
      changedZZB.length === 1 &&
      changedZZB[0].fields.some(function (f) {
        return f.field === 'frequency' && f.from === 'Monthly' &&
               f.to === 'Weekly';
      }),
      JSON.stringify(changedZZB.length ? changedZZB[0].fields : changedZZB));

  // ---- a stale preview is refused --------------------------------------
  const stale = await adopt.adopt(sheetB, { id: BK[0] },
                                  { added: 1, changed: 1, removed: 1 });
  const stillThere = await db.query(
    "SELECT count(*)::int AS n FROM obj_task WHERE objective_id = 'ZZB-004'");
  chk('A PREVIEW THAT NO LONGER MATCHES IS REFUSED, AND NOTHING IS WRITTEN',
      stale.ok === false && stale.stale === true && stillThere[0].n === 0,
      JSON.stringify({ refused: stale.ok === false, wrote: stillThere[0].n }));

  /*
    AND A PREVIEW WHOSE FIGURES STILL ADD UP BUT WHOSE REMOVAL IS A
    DIFFERENT OBJECTIVE. One removal either way, so the counts agree and
    the list the person read was about something else. Removal is the
    one change that uploading the file again cannot put back.
  */
  const swapped = await adopt.adopt(sheetB, { id: BK[0] },
    { added: 1, changed: 1, removed: 2,
      removedIds: ['ZZB-003', 'ZZB-002'] });
  const notYet = await db.query(
    "SELECT count(*)::int AS n FROM obj_task WHERE objective_id = 'ZZB-004'");
  chk('A PREVIEW THAT NAMES A DIFFERENT REMOVAL IS REFUSED TOO',
      swapped.ok === false && swapped.stale === true && notYet[0].n === 0,
      JSON.stringify({ refused: swapped.ok === false, wrote: notYet[0].n }));

  /*
    ---- and now for real, with the list BACKWARDS ----

    Sent in the server's own order, the sort in that comparison never
    had to do anything - taking it out broke nothing, because the two
    lists were already in step. A list is a set here, not an order:
    nothing promises the page lays it out the way the database did, and
    a correct adopt refused as stale would read exactly like the data
    having been changed underneath somebody.
  */
  const gotB = await adopt.adopt(sheetB, { id: BK[0] },
    Object.assign({}, lookB.counts,
      { removedIds: lookB.removed.map(function (r) { return r.id; })
          .slice().reverse() }));
  await mend();
  const haveB = await db.query(
    "SELECT objective_id, frequency FROM obj_task " +
    "WHERE objective_id LIKE 'ZZB-%' ORDER BY objective_id");

  chk('THE FILE WINS: ADDED, CORRECTED AND REMOVED',
      gotB.ok === true &&
      haveB.map(function (r) { return r.objective_id; }).join(',') ===
        'ZZB-001,ZZB-002,ZZB-004' &&
      haveB[0].frequency === 'Weekly',
      JSON.stringify(haveB));

  chk('  WHAT IS MARKED STAYS MARKED, to the letter',
      JSON.stringify(await logOf('ZZB-002')) === log2, log2);
  const inWeek = await logOf('ZZB-001');
  chk('  AND A ROLE THAT IS WEEKLY NOW HAS ITS MARK IN THE WEEK IT WAS MADE',
      inWeek.marks === '.Y...' && Number(inWeek.marked_at[1]) === madeAt &&
      inWeek.notes[1].t === 'Zed monthly', JSON.stringify(inWeek));

  /* daily to weekly and back: Sun 1 and Tue 3 are one week, Sun 8 the next */
  await db.query(
    `UPDATE obj_log SET marks = 'Y.Y...Y', marked_at = $2, notes = $3
      WHERE ref_id = 'ZZB-002' AND owner_id = $1 AND period = '2026-11'`,
    [BK[0], JSON.stringify({ 0: 100, 2: 300, 6: 700 }), JSON.stringify({
      0: Object.assign({}, own1, { t: 'one' }),
      2: Object.assign({}, own1, { t: 'two' }),
      6: Object.assign({}, own1, { t: 'one' }) })]);
  await write.refitLog(db.pool, 'ZZB-002', 'Daily', 'Weekly');
  const dw = await logOf('ZZB-002');
  chk('  DAYS OF ONE WEEK BECOME ONE MARK WITH BOTH NOTES',
      dw.marks === 'YY...' && dw.notes[0].t === 'one / two' &&
      dw.notes[1].t === 'one' && Number(dw.marked_at[0]) === 100,
      JSON.stringify(dw));
  await write.refitLog(db.pool, 'ZZB-002', 'Weekly', 'Daily');
  const wd = await logOf('ZZB-002');
  chk('  and back again nothing that was marked is lost',
      wd.marks.replace(/[.]/g, '') === 'YY' &&
      Object.keys(wd.notes).length === 2, JSON.stringify(wd));

  /*
    THE ONE THAT MATTERS. obj_log has no foreign key to obj_task on
    purpose, so a retired objective leaves its record behind - and an
    objective that comes back in a later workbook comes back with its
    history. Without this, an upload of the wrong file would be
    unrecoverable.
  */
  /*
    AND NOT ONE CHARACTER OF THE REAL RECORD MOVED.

    Asserted rather than trusted. A mend that quietly did nothing would
    look exactly like one that worked, and this suite has shipped two
    helpers that could not fail. The comparison is byte for byte over
    every column adopt touches, so a lost newline fails here even though
    every other assertion in this section would still pass.
  */
  const mended = await db.query(
    'SELECT ' + adopt.COLUMNS + " FROM obj_task WHERE objective_id NOT LIKE 'ZZB-%'" +
    ' ORDER BY objective_id');
  const byId = {};
  mended.forEach(function (r) { byId[r.objective_id] = r; });
  const moved = [];
  already.forEach(function (was) {
    const now = byId[was.objective_id];
    if (!now) { moved.push(was.objective_id + ' is gone'); return; }
    COLS.forEach(function (c) {
      if (String(was[c]) !== String(now[c])) {
        moved.push(was.objective_id + '.' + c + ': ' +
                   JSON.stringify(String(was[c])) + ' -> ' +
                   JSON.stringify(String(now[c])));
      }
    });
  });
  chk('AND EVERY OBJECTIVE ALREADY ON RECORD IS BYTE FOR BYTE WHERE IT WAS',
      moved.length === 0 && mended.length === already.length,
      moved.length ? moved.slice(0, 3).join(' | ')
                   : already.length + ' on record, ' + FRAGILE.length +
                     ' holding text a sheet cannot carry, none moved');

  const survived = await db.query(
    "SELECT marks FROM obj_log WHERE ref_id = 'ZZB-003'");
  chk('  AND WHAT WAS TICKED AGAINST A REMOVED OBJECTIVE IS KEPT',
      survived.length === 1 && survived[0].marks === 'Y',
      JSON.stringify(survived));

  const ownB = await db.query(
    "SELECT objective_id FROM obj_task_owner WHERE objective_id = 'ZZB-003'");
  chk('  and nobody is still named on it', ownB.length === 0,
      ownB.length + ' row(s)');

  // ---- names --------------------------------------------------------------
  const notKnown = await adopt.nameIs('Zeb Support Team', '20990000',
                                      { id: BK[0] });
  chk('A NAME CANNOT BE PLACED ON SOMEBODY WHO IS NOT THERE',
      notKnown.ok === false, notKnown.error);

  const taken = await adopt.nameIs('Zebbie', BK[0], { id: BK[0] });
  chk('  NOR ON SOMEBODY ANOTHER NAME ALREADY POINTS AT',
      taken.ok === false && /Zebadiah/.test(taken.error || ''),
      taken.error);

  const notAPerson = await adopt.nameIs('Zeb Support Team', null,
                                        { id: BK[0] }, 'a team, not a person');
  const row3 = (await db.query(
    "SELECT employee_id, confirmed_at, note FROM obj_person " +
    "WHERE short_name = 'Zeb Support Team'"))[0];
  chk('A NAME CAN BE RECORDED AS NOT A PERSON AT ALL',
      notAPerson.ok === true && row3.employee_id === null &&
      row3.confirmed_at !== null,
      JSON.stringify({ id: row3.employee_id, note: row3.note }));

  /*
    AND THAT ANSWER IS NOT THE SAME AS SILENCE. A row with no employee
    and no confirmed_at is a name nobody has looked at yet, which is the
    to-do list; treating it as confirmed would turn "we have not decided"
    into "this is nobody", permanently and without anybody being asked.
  */
  await db.query(
    "INSERT INTO obj_person (short_name) VALUES ('Zeblet') " +
    "ON CONFLICT (short_name) DO NOTHING");
  const conf = await adopt.confirmedNames();
  chk('  AND A NAME NOBODY HAS LOOKED AT IS NOT AN ANSWER',
      conf.notPeople['Zeb Support Team'] !== undefined &&
      conf.notPeople.Zeblet === undefined,
      JSON.stringify({ decided: conf.notPeople['Zeb Support Team'],
                       untouched: conf.notPeople.Zeblet === undefined }));

  /*
    AND A NAME THAT HAS BEEN ANSWERED STOPS BEING A QUESTION. Left among
    the unresolved, "Zeb Support Team" would be asked about on every
    single upload forever, and the list that exists to be worked through
    would never empty.

    AGAINST sheetA, WHICH STILL CARRIES THAT NAME. The first version of
    this asked sheetB - and sheetB has no ZZB-003 in it, so the name is
    not in the file at all and was never going to be asked about. The
    assertion passed for a reason that had nothing to do with what it
    was testing, and deleting the code that settles a decided name broke
    nothing. Both halves are checked now: it IS among the names the file
    carries, and it is NOT among the questions.
  */
  const asked = await adopt.look(sheetA);
  const carries = adopt.namesInSheet(require('./objective-book')
    .parseRoles(sheetA).rows).indexOf('Zeb Support Team') !== -1;
  chk('  AND IT IS NO LONGER ASKED ABOUT',
      carries === true &&
      !(asked.names.unresolved || []).some(function (u) {
        return u.shortName === 'Zeb Support Team'; }) &&
      (asked.names.notPeople || []).some(function (u) {
        return u.shortName === 'Zeb Support Team'; }),
      JSON.stringify({ inTheFile: carries,
                       stillAsked: (asked.names.unresolved || [])
                         .map(function (u) { return u.shortName; }),
                       answered: (asked.names.notPeople || [])
                         .map(function (u) { return u.shortName; }) }));
  await db.query("DELETE FROM obj_person WHERE short_name = 'Zeblet'");

  /*
    ---- CONFIRMING A WHOLE LIST IN ONE PRESS ----

    The first workbook carries thirty-seven names. A screen that says
    "nobody can see anything yet, press this button thirty-seven times"
    is one somebody gives up on halfway through, leaving most objectives
    admin-only with nothing on screen saying why.
  */
  await db.query("DELETE FROM obj_person WHERE short_name LIKE 'Zeb%'");
  await db.query("DELETE FROM obj_person WHERE short_name = 'Zenobia'");
  await db.query("DELETE FROM obj_task_owner WHERE objective_id LIKE 'ZZB-%'");

  const toSay = (await adopt.look(sheetA)).names.resolved
    .filter(function (r) { return r.shortName.indexOf('Zeb') === 0 ||
                                  r.shortName.indexOf('Zen') === 0; })
    .map(function (r) {
      return { short_name: r.shortName, employee_id: r.employeeId };
    });

  /*
    AND ONE THAT CANNOT BE PLACED IS REPORTED, NOT FATAL. A single
    disagreement in a list of thirty-seven must not mean none of them
    are placed - and a screen that quietly placed fewer people than it
    listed would be the hardest kind of thing to notice.
  */
  const many = await adopt.confirmMany(
    toSay.concat([{ short_name: 'Zeb Nobody', employee_id: '20990000' }]),
    { id: BK[0] });

  chk('A WHOLE LIST OF MATCHES IS CONFIRMED IN ONE PRESS',
      many.ok === true && many.done.length === 2 &&
      many.owners.written > 0,
      JSON.stringify({ done: many.done.map(function (d) {
        return d.shortName; }), owners: many.owners.written }));

  chk('  AND ONE THAT CANNOT BE PLACED IS REPORTED, NOT FATAL',
      many.refused.length === 1 &&
      many.refused[0].shortName === 'Zeb Nobody' &&
      /20990000/.test(many.refused[0].why || ''),
      JSON.stringify(many.refused));

  const nowOwned = await db.query(
    "SELECT count(*)::int AS n FROM obj_task_owner " +
    "WHERE objective_id LIKE 'ZZB-%'");
  chk('  and the objectives are theirs straight afterwards',
      nowOwned[0].n > 0, nowOwned[0].n + ' row(s)');

  // ---- the routes are the admin's ---------------------------------------
  const bookAs = async function (id, role, path, body) {
    await roleOf(id, role);
    const r = await fetch(B + '/api/objectives/book/' + path, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' },
                             asMe(id, role)),
      body: JSON.stringify(body)
    });
    return { status: r.status, body: await r.json().catch(function () {
      return {}; }) };
  };

  await db.query(
    `INSERT INTO account (employee_id, password_hash, role, full_name, must_change)
     VALUES ($1, 'no-password-in-a-test', 'USER', 'Zebadiah Marlow', false)
     ON CONFLICT (employee_id) DO UPDATE SET role = 'USER', must_change = false`,
    [BK[0]]);

  const asUser = await bookAs(BK[0], 'USER', 'look', { text: sheetA });
  chk('AN ORDINARY ACCOUNT MAY NOT READ A WORKBOOK IN',
      asUser.status === 403, asUser.status + '');

  const asBoss = await bookAs(BK[0], 'MASTER', 'look', { text: sheetA });
  chk('  AND THE MASTER MAY', asBoss.status === 200 &&
      asBoss.body.ok === true && typeof asBoss.body.counts === 'object',
      JSON.stringify(asBoss.body.counts || asBoss.body));

  const empty = await bookAs(BK[0], 'MASTER', 'look', { text: '   ' });
  chk('  and an empty file is refused by name, not by a number',
      empty.status === 400 && /empty/i.test(empty.body.error || ''),
      empty.body.error);

  await wipeBook();
  const bookLeft = await db.query(
    "SELECT count(*)::int AS n FROM obj_task WHERE objective_id LIKE 'ZZB-%'");
  chk('  and this section leaves nothing behind', bookLeft[0].n === 0,
      bookLeft[0].n + ' row(s)');


  // =========================================================================
  //  WHICH SIDE OF THE BUSINESS, AND WHO SAYS SO
  // =========================================================================
  /*
    Area decides the side; the MG column divides the people. His words,
    about OJT-005:

      "checking the area of this objective, this is for both the MG and
       RMG sectors. So, Muhib, Jafar, and Mahfuzur are for the MG side,
       and the others are for the RMG side."

    The rule this replaced read the two columns as "where the name was
    written", which made the three people who appear in BOTH columns
    count as both sides - and the entire purpose of the MG column is to
    say they are one side only.

    FOUR SHAPES, AND HIS WORKBOOK HAS ALL FOUR: 9 rows MG, 23 RMG, 46
    RMG/MG with the MG column empty, 18 RMG/MG with it filled in.
  */
  const SID = ['20995401', '20995402', '20995403'];
  const SIDN = ['Sidra', 'Sidwell', 'Sidonie'];

  await db.query('DELETE FROM obj_person WHERE short_name = ANY($1)', [SIDN]);
  await db.query('DELETE FROM team WHERE employee_id = ANY($1)', [SID]);
  await db.query(
    "INSERT INTO team (employee_id, full_name, module)" +
    " VALUES ($1,'Sidra Person','FI'), ($2,'Sidwell Person','FI'), ($3,'Sidonie Person','FI')",
    SID);
  await db.query(
    "INSERT INTO obj_person (short_name, employee_id, confirmed_by, confirmed_at)" +
    " VALUES ($4,$1,'objective-test',now()), ($5,$2,'objective-test',now())," +
    "        ($6,$3,'objective-test',now())",
    SID.concat(SIDN));

  await db.query(
    `INSERT INTO obj_task
       (objective_id, objective_name, grp, area, kpi, frequency, owner, owner_mg)
     VALUES ('ZZT-SA', 'Both sides, MG named',   'FI', 'RMG/MG', false, 'Monthly',
             'Sidra / Sidwell / Sidonie', 'Sidwell / Sidonie'),
            ('ZZT-SB', 'Both sides, MG blank',   'FI', 'RMG/MG', false, 'Monthly',
             'Sidra / Sidwell', ''),
            ('ZZT-SC', 'MG only',                'FI', 'MG',     false, 'Monthly',
             'Sidra', 'Sidwell'),
            ('ZZT-SD', 'RMG only',               'FI', 'RMG',    false, 'Monthly',
             'Sidra / Sidwell', ''),
            ('ZZT-SE', 'An area nobody expected','FI', 'Canteen',false, 'Monthly',
             'Sidra', 'Sidwell')`);
  await roles.rebuildOwners();

  const sides = async function (objective) {
    const rows = await db.query(
      'SELECT employee_id, in_rmg, in_mg FROM obj_task_owner' +
      ' WHERE objective_id = $1 ORDER BY employee_id', [objective]);
    const out = {};
    rows.forEach(function (r) {
      const n = SIDN[SID.indexOf(r.employee_id)] || r.employee_id;
      out[n] = (r.in_rmg ? 'R' : '') + (r.in_mg ? 'M' : '');
    });
    return out;
  };

  const sa = await sides('ZZT-SA');
  chk('ONLY RESPONSIBLE PERSON IS COUNTED: both sides where the area says both',
      sa.Sidra === 'RM' && sa.Sidwell === 'RM' && sa.Sidonie === 'RM',
      JSON.stringify(sa));
  const sb = await sides('ZZT-SB');
  chk('  the same with the MG column blank',
      sb.Sidra === 'RM' && sb.Sidwell === 'RM' && !sb.Sidonie,
      JSON.stringify(sb));
  const sc = await sides('ZZT-SC');
  chk('  SOMEBODY ONLY IN THE MG COLUMN DOES NOT GET THE ROLE',
      sc.Sidra === 'M' && !sc.Sidwell, JSON.stringify(sc));
  const sd = await sides('ZZT-SD');
  chk('  an RMG role is RMG',
      sd.Sidra === 'R' && sd.Sidwell === 'R', JSON.stringify(sd));
  const se = await sides('ZZT-SE');
  chk('  and an area nobody expected still has its person',
      se.Sidra === 'R' && !se.Sidwell, JSON.stringify(se));
  chk('  and the MG column asks nobody who a name is',
      roles.namesInTasks([{ owner: 'Zed', owner_mg: 'Zedson' }]).join() === 'Zed');


  // =========================================================================
  console.log('');
  console.log('  Reading the SMART sheet');
  // =========================================================================
  /*
    THE SHAPE OF THIS SHEET IS NOTHING LIKE THE OTHER ONE, and every
    assertion here is about one of the four ways it differs:

      one spreadsheet row is a CATEGORY and holds several milestones in
      a single cell, separated by Alt+Enter and numbered by hand;

      the Category cell is blank on continuation rows, because a person
      reading down the page can see which heading it belongs under;

      the table ends at a total row, under which this workbook keeps a
      separate block that is not objectives at all;

      and there is no id column, ever, so a milestone is matched on its
      own words.
  */
  const BRK = book.BREAK;
  const srow = function (cat, obj, det, mil, w, out) {
    return ['', cat, obj, det, mil.join(BRK), w, out].join('\t');
  };
  const SHEAD = ['', 'Category', 'Objective', 'Objective details',
                 'Milestones', 'Weightage', 'Expected Outcome'].join('\t');

  /*
    THE REAL SHEET'S OWN SHAPE, in miniature: a heading row that is not
    row 1, a category carried down two continuation rows, a line with an
    objective for each of its milestones, a cell with two numbered
    milestones and a paragraph under each, a total row, and a block below
    it that must not be read.
  */
  const smartSheet = [
    '\t\tSMART Objective',
    '',
    SHEAD,
    srow('Zed Operation', '1. Zed objective one 2. Zed reviews',
         'Zed details one',
         ['1. Zed monitor 40 processes and keep 99.5% uptime.',
          '2. Zed complete at least 2 reviews every month.'], '20',
         'Zed outcome one'),
    srow('', 'Zed objective two', '',
         ['3. Zed finish 100% of what was assigned.'], '10',
         'Zed outcome two'),
    srow('', 'Zed objective three', 'Zed details three',
         ['1. Zed first course',
          'Take the first course from somewhere reputable.',
          '2. Zed second course',
          'Then the second one, if there is time for it.'], '5',
         'Zed outcome three'),
    ['', '', '', '', '', '35', ''].join('\t'),
    ['', 'Zed plan with objective setup', '', '', '', '', ''].join('\t'),
    ['', 'Zed write the objectives down', '-', '', '', '', ''].join('\t')
  ].join('\n');

  const sm = book.parseSmart(smartSheet);
  chk('THE SMART SHEET IS READ', sm.ok === true, sm.error);
  chk('  and every milestone of every row is one milestone',
      sm.ok && sm.rows.length === 5,
      sm.ok ? sm.rows.length + ': ' +
              sm.rows.map(function (r) { return r.text.slice(0, 18); }).join(' | ')
            : '-');

  /*
    FOUR LINES, THREE MILESTONES, AND THE DIFFERENCE IS THE NUMBERING.

    Row 11 of the real workbook is three courses, each followed by a
    paragraph explaining it. Splitting on every line break turns three
    milestones into six, and three of the six are prose with nothing to
    count. Only a line that opens with its own number starts a new one.
  */
  const courses = sm.ok ? sm.rows.filter(function (r) {
    return /course/.test(r.text); }) : [];
  chk('A PARAGRAPH UNDER A MILESTONE BELONGS TO IT, NOT BESIDE IT',
      courses.length === 2 &&
      /first course Take the first course/.test(courses[0].text),
      courses.length + ': ' +
      courses.map(function (c) { return c.text.slice(0, 40); }).join(' | '));

  const cats = sm.ok ? sm.rows.map(function (r) { return r.category; }) : [];
  chk('A BLANK CATEGORY IS THE ONE ABOVE IT',
      cats.length === 5 && cats.every(function (c) {
        return c === 'Zed Operation'; }),
      JSON.stringify(cats));

  /*
    THE TOTAL ROW ENDS THE TABLE, and what is under it is not read.

    "Plan with Objective Setup" is a schedule for writing the objectives,
    not objectives, and its rows look exactly like short ones. Matching
    those words would work on this workbook and break the day somebody
    retitles the block; stopping at the row that adds the weights up is
    structural, and any sheet that totals its weights has one.
  */
  const below = sm.ok && sm.rows.some(function (r) {
    return /plan with objective|write the objectives/i.test(r.text) ||
           /plan with objective/i.test(r.category); });
  chk('NOTHING UNDER THE TOTAL ROW IS READ AS A MILESTONE', !below,
      sm.ok ? sm.rows.map(function (r) { return r.text.slice(0, 22); }).join(' | ')
            : '-');

  const w = {};
  if (sm.ok) sm.rows.forEach(function (r) { w[r.weight] = (w[r.weight] || 0) + 1; });
  chk('  and each milestone carries its own row\'s weight',
      w['20'] === 2 && w['10'] === 1 && w['5'] === 2, JSON.stringify(w));

  /*
    THE KEY A MILESTONE IS MATCHED ON.

    Each of these is something the same sentence picks up between one
    revision of the workbook and the next, and every one of them would
    report an unchanged milestone as new - which, on a sheet that adds
    what it cannot match, means a duplicate every single upload.
  */
  const K = book.smartKey('3. Complete 100% of the thing.');
  chk('THE LEADING NUMBER IS NOT PART OF THE MILESTONE',
      book.smartKey('7. Complete 100% of the thing.') === K,
      K + ' vs ' + book.smartKey('7. Complete 100% of the thing.'));
  chk('  nor is the case, the spacing or the full stop',
      book.smartKey('COMPLETE   100%  of the   thing') === K,
      book.smartKey('COMPLETE   100%  of the   thing'));
  chk('  nor whether a word processor curled the punctuation',
      book.smartKey('3. Complete \u2265100% of the thing.') ===
      book.smartKey('3. Complete >=100% of the thing.') &&
      book.smartKey('The \u2018Go-to-Market\u2019 strategy') ===
      book.smartKey("The 'Go-to-Market' strategy") &&
      book.smartKey('Oct\u201326 to Mar\u201327') ===
      book.smartKey('Oct-26 to Mar-27'),
      book.smartKey('3. Complete \u2265100% of the thing.') + ' / ' +
      book.smartKey('The \u2018Go-to-Market\u2019 strategy'));

  const dupe = book.parseSmart([SHEAD,
    srow('Zed C', 'o', '', ['1. Zed the very same words'], '10', ''),
    srow('Zed C', 'o', '', ['2. Zed the very same words'], '10', '')
  ].join('\n'));
  chk('THE SAME MILESTONE TWICE IS REPORTED, NOT IMPORTED TWICE',
      dupe.ok && dupe.rows.length === 1 && dupe.problems.length === 1,
      dupe.ok ? dupe.rows.length + ' row(s), ' + dupe.problems.length +
                ' problem(s)' : dupe.error);

  const noHead = book.parseSmart('one\ttwo\nthree\tfour');
  chk('A SHEET WITHOUT THE SMART HEADINGS IS REFUSED, BY NAME',
      noHead.ok === false && /Category, Objective, Milestones, Weightage/
        .test(noHead.error), noHead.error);

  /*
    AND A LINE BREAK INSIDE A CELL DOES NOT SURVIVE INTO THE RECORD.

    It has to travel, because the SMART sheet uses it to separate one
    milestone from the next - but two rows of the Unique Roles sheet have
    one inside the objective NAME, and storing the marker would put a
    control character in the name and make the row differ from itself on
    every upload.
  */
  chk('THE BREAK MARKER NEVER REACHES A STORED VALUE',
      book.cell('Production Order' + BRK + ' (Re-open)') ===
        'Production Order (Re-open)',
      JSON.stringify(book.cell('Production Order' + BRK + ' (Re-open)')));


  // ---- what a new milestone would count -----------------------------------
  /*
    READ OFF THE MILESTONE'S OWN ENGLISH, because the sheet has no column
    for any of it. Only ever for a milestone being ADDED: one already on
    record keeps what it has, whatever the sheet says.
  */
  const sc1 = adopt.score('Complete 100% monthly closing monitoring.');
  chk('100% IS A PERCENTAGE, NOT A HUNDRED THINGS TO DO',
      sc1.countType === 'PERCENT' && sc1.target === 100, JSON.stringify(sc1));

  const sc2 = adopt.score('achieve at least 90% closure of action items.');
  chk('AND SO IS ANY OTHER PERCENTAGE',
      sc2.countType === 'PERCENT' && sc2.target === 90, JSON.stringify(sc2));

  const sc3 = adopt.score('Complete at least 2 RCA actions every month.');
  chk('"AT LEAST 2 ... EVERY MONTH" IS TWO A MONTH',
      sc3.countType === 'NUMBER' && sc3.target === 2 && sc3.per === 'MONTH',
      JSON.stringify(sc3));

  const sc4 = adopt.score('Conduct at least 1 session (Oct-26 to Mar-27).');
  chk('A DATE RANGE AND NO MONTH IS FOR THE WHOLE PERIOD',
      sc4.per === 'PERIOD' && sc4.target === 1, JSON.stringify(sc4));

  /*
    MONTHLY WINS WHERE BOTH ARE PRESENT. "Complete one team initiative
    each month from October 2026 to March 2027" names the period it runs
    over and is still one a month; reading it as one for the whole six
    would score six times too generously.
  */
  const sc5 = adopt.score(
    'Complete one team initiative each month from October 2026 to March 2027.');
  chk('  but a month named inside a date range is still a month',
      sc5.per === 'MONTH', JSON.stringify(sc5));

  const sc6 = adopt.score('Monitor 40 SAP processes and keep uptime.',
                          '40 Objective');
  chk('A SOURCE THAT NAMES A COUNT OF OBJECTIVES IS THE UNIQUE ROLES',
      sc6.auto === 'UNIQUE_ROLES' && sc6.target === 40, JSON.stringify(sc6));

  /*
    AND "Selected Unique role" IS NOT. UNIQUE_ROLES counts every objective
    on the sheet; that milestone is about a chosen few, and scoring it off
    all of them would read as done when it is not.
  */
  const sc7 = adopt.score('Complete 100% monthly closing monitoring.',
                          'Selected Unique role');
  chk('  but a source naming no count is not',
      sc7.auto === '' && sc7.countType === 'PERCENT', JSON.stringify(sc7));


  // ---- the tracking sheet -------------------------------------------------
  const trackSheet = [
    ['Category', 'Milestones', 'Tracking type.', 'Source'].join('\t'),
    ['Zed Operation', '1. Zed monitor 40 processes and keep 99.5% uptime.',
     'Zed unique role', '40 Objective'].join('\t'),
    /*
      THE SAME MILESTONE IN DIFFERENT WORDS. The two sheets are two
      documents describing the same work, and the real pair differ by a
      whole clause - "resolve incidents, conduct RCA" against "and review
      4 KPI results monthly" - while plainly being the same milestone.
    */
    ['Zed Operation', '2. Zed complete at least 2 reviews, every single month.',
     'Zed two documents', 'Manual entry Attachment.'].join('\t'),
    ['Zed Operation', '9. Zed something nobody wrote a milestone for.',
     'Zed nothing', 'Zed nowhere'].join('\t')
  ].join('\n');

  const tr = book.parseTrack(trackSheet);
  chk('THE TRACKING SHEET IS READ', tr.ok === true && tr.read === 3,
      tr.ok ? String(tr.read) : tr.error);

  const over = book.trackOver(tr, sm);
  chk('  a note whose words match exactly is placed',
      over.placed[book.smartKey(
        '1. Zed monitor 40 processes and keep 99.5% uptime.')] !== undefined,
      JSON.stringify(Object.keys(over.placed)));
  chk('  and one that opens the same way and then diverges is too',
      over.placed[book.smartKey(
        '2. Zed complete at least 2 reviews every month.')] !== undefined,
      JSON.stringify(Object.keys(over.placed)).slice(0, 90));
  chk('  and one that matches nothing is reported, not guessed at',
      over.unplaced.length === 1 &&
      /nobody wrote a milestone/.test(over.unplaced[0].text),
      JSON.stringify(over.unplaced));

  /*
    AN AMBIGUOUS OPENING IS NOT PLACED EITHER WAY.

    A note says what evidence a person has to produce. Two milestones
    that begin the same way would otherwise take each other's, and a
    wrong one is worse than none: none is visible, and wrong is not.
  */
  const twinSheet = book.parseSmart([SHEAD,
    srow('Zed C', 'o', '', ['1. Zed conduct the review of the first kind',
                            '2. Zed conduct the review of the second kind'],
         '10', '')].join('\n'));
  const twinTrack = book.parseTrack([
    ['Category', 'Milestones', 'Tracking type.', 'Source'].join('\t'),
    ['Zed C', '1. Zed conduct the review of whichever kind', 'x',
     'Zed somewhere'].join('\t')].join('\n'));
  const twin = book.trackOver(twinTrack, twinSheet);
  chk('A NOTE THAT COULD BELONG TO EITHER MILESTONE GOES TO NEITHER',
      Object.keys(twin.placed).length === 0 && twin.unplaced.length === 1,
      JSON.stringify(twin.placed) + ' / ' + JSON.stringify(twin.unplaced));


  // =========================================================================
  console.log('');
  console.log('  Adopting the SMART sheet');
  // =========================================================================
  /*
    THE SMART HALF IS SAFE IN A WAY THE ROLES HALF IS NOT, ON PURPOSE.

    Unique Roles is a table with an id column, so a row missing from it
    is unambiguous: that objective has gone. The SMART sheet has neither
    an id nor a table - a milestone is matched on its own words, and a
    reworded one looks exactly like a deleted one plus a new one.

    So nothing here is ever removed by a file, and these assertions exist
    to keep it that way. Twelve of the milestones on the machine that
    keeps the record do not appear in v3.4 of the sheet at all; a half of
    this that removed what it could not match would take a year of
    recorded ticks with it.
  */
  /*
    HOW MANY OBJECTIVES THERE ARE *NOW*, not when the suite started. The
    roles section above adopts workbooks of its own, so a count taken at
    the top is a count of a table that has since moved - and an assertion
    against it fails for having been right earlier, which says nothing
    about the thing being tested.
  */
  const tasksWere = (await db.query(
    'SELECT count(*)::int AS n FROM obj_task'))[0].n;

  const wipePlan = async function () {
    const mine = await db.query(
      "SELECT milestone_id FROM obj_plan WHERE milestone LIKE 'Zed %'" +
      " OR milestone LIKE '%Zed %'");
    const ids = mine.map(function (r) { return r.milestone_id; });
    if (ids.length) {
      await db.query('DELETE FROM obj_log  WHERE ref_id = ANY($1)', [ids]);
      await db.query('DELETE FROM obj_plan WHERE milestone_id = ANY($1)', [ids]);
    }
    return ids;
  };
  await wipePlan();

  /*
    AND THE PLAN AS IT STANDS *AFTER* THIS SUITE'S OWN ROWS ARE CLEARED.
    Taken before the wipe it counts a previous run's leftovers, and then
    "what is on record and not in this file" is five too many - an
    assertion that fails on the second run of the day and passes on the
    first.
  */
  const planWas = await db.query(
    'SELECT ' + adopt.PLAN_COLUMNS + ' FROM obj_plan ORDER BY milestone_id');
  const planLog = function () {
    return db.query(
      "SELECT period, ref_id, marks, value, notes, history, marked_at, " +
      "       (extract(epoch from at) * 1000)::float8 AS at " +
      "  FROM obj_log WHERE kind = 'PLAN' ORDER BY period, ref_id");
  };
  const planLogWas = await planLog();

  /*
    =========================================================================
    EVERY SHEET THIS SECTION ADOPTS CARRIES WHAT IS ALREADY ON RECORD
    =========================================================================

    The SMART half of a workbook REPLACES: the sheet is the whole plan
    for the period, so a milestone that is not on it has been retired
    and is deleted, with its progress.

    Which makes a fixture of five rows a bomb. Adopting it says every
    other milestone in the database has been retired - and on the one
    machine that keeps the record, that is the record. The roles half of
    this suite ate real data exactly this way once already; this is the
    same guard, applied before it could happen a second time.

    So a sheet about to be ADOPTED is built the way a real one is: every
    milestone already on record, reproduced field for field so it reads
    as neither new nor corrected, and then the rows under test. What the
    file retires is then only ever its own.

    A sheet handed to look() alone is safe and some of them below say so
    on purpose - look writes nothing.
  */
  const keepRows = planWas.map(function (r) {
    return srow(r.category || '', r.objective || '', r.details || '',
                [r.milestone], r.weight === null ? '' : String(r.weight),
                r.expected_outcome || '');
  });
  const withRecord = function (sheet) {
    return sheet.replace(SHEAD, [SHEAD].concat(keepRows).join('\n'));
  };
  const smartDb = withRecord(smartSheet);

  const smBoss = { id: BK[0] };

  /* ---- what it would do, and then what it did ---- */
  const look1 = await adopt.look({ smart: smartDb, track: trackSheet });
  chk('A WORKBOOK WITH ONLY A SMART SHEET IS A LEGITIMATE WORKBOOK',
      look1.ok === true && look1.smart && look1.smart.ok === true,
      JSON.stringify(look1).slice(0, 120));
  chk('  it reads every milestone and proposes to add them all',
      look1.smart.counts.added === 5 && look1.smart.counts.changed === 0,
      JSON.stringify(look1.smart.counts));
  chk('  and nothing already on record is proposed for removal',
      look1.smart.counts.removed === 0,
      look1.smart.counts.removed + ' of ' + planWas.length +
      ' on record would go - the sheet carries them all');

  /*
    AND THE SAME SHEET WITHOUT THEM SAYS THEY WOULD GO. look() writes
    nothing, so this is the one safe place to ask the question. Without
    it "removes none of them" below could pass on a fixture that simply
    never omits anything.
  */
  const lookBare = await adopt.look({ smart: smartSheet, track: trackSheet });
  chk('  while a sheet that omits them says every one of them would go',
      lookBare.smart.counts.removed === planWas.length,
      lookBare.smart.counts.removed + ' of ' + planWas.length);

  /*
    AND IT SAYS WHAT EACH NEW ONE WOULD COUNT, BEFORE ANYTHING IS WRITTEN.

    There is no column for it in the sheet, so it is read off the
    milestone's own English - and a wrong reading is a wrong percentage on
    the dashboard for six months. Shown, not assumed.
  */
  const smProp = {};
  look1.smart.added.forEach(function (a) { smProp[a.text.slice(0, 24)] = a; });
  const first = look1.smart.added[0];
  chk('EVERY NEW MILESTONE ARRIVES WITH WHAT IT WOULD COUNT',
      look1.smart.added.every(function (a) {
        return a.id && a.rowId && a.countType && a.target > 0 && a.per; }),
      JSON.stringify(look1.smart.added.map(function (a) {
        return a.id + ':' + a.countType + a.target + '/' + a.per; })));
  chk('  and the tracking sheet\'s source with it',
      /Objective/.test(first.source || ''),
      JSON.stringify({ id: first.id, source: first.source }));

  const did = await adopt.adopt({ smart: smartDb, track: trackSheet },
                                smBoss, { smart: look1.smart.counts });
  chk('IT WRITES THEM', did.ok === true, did.error);

  const now1 = await db.query(
    "SELECT milestone_id, row_id, category, weight, objective, milestone, " +
    "expected_outcome, count_type, target, per, auto_source, details, " +
    "tracked_by, source_note FROM obj_plan WHERE milestone LIKE '%Zed %'" +
    ' ORDER BY milestone_id');
  chk('  five milestones on record', now1.length === 5,
      now1.length + ': ' + now1.map(function (r) {
        return r.milestone_id; }).join(' '));

  /*
    ONE ROW OF THE SHEET IS ONE ROW OF THE PLAN, AND NOT ONE CATEGORY.

    The scorer averages a row's milestones and then applies that row's
    weight, in that order. "People & Organization" occupies four rows of
    v3.4 weighted 10, 5, 10 and 5; filing all four under one row id scores
    thirty points' worth of objectives as ten and leaves the plan adding
    up to eighty-five instead of a hundred. The three rows here are one
    category with three different weights, which is the same shape.
  */
  const rowsOf = {};
  now1.forEach(function (r) {
    if (!rowsOf[r.row_id]) rowsOf[r.row_id] = { w: Number(r.weight), n: 0 };
    rowsOf[r.row_id].n++;
  });
  const rowIds = Object.keys(rowsOf).sort();
  chk('ONE ROW OF THE SHEET IS ONE ROW OF THE PLAN, NOT ONE CATEGORY',
      rowIds.length === 3, rowIds.length + ': ' + JSON.stringify(rowsOf));
  chk('  so the weights still add up to what the sheet says',
      rowIds.reduce(function (a, k) { return a + rowsOf[k].w; }, 0) === 35,
      JSON.stringify(rowsOf));
  chk('  and two milestones on one line share that line\'s row',
      rowIds.some(function (k) { return rowsOf[k].n === 2 && rowsOf[k].w === 20; }) &&
      rowIds.some(function (k) { return rowsOf[k].n === 2 && rowsOf[k].w === 5; }),
      JSON.stringify(rowsOf));

  const byText = {};
  now1.forEach(function (r) { byText[book.smartKey(r.milestone)] = r; });
  const mon = byText[book.smartKey('Zed monitor 40 processes and keep 99.5% uptime.')];
  chk('  the tracking sheet\'s two columns are stored against it',
      mon && mon.tracked_by === 'Zed unique role' &&
      mon.source_note === '40 Objective',
      JSON.stringify(mon && { t: mon.tracked_by, s: mon.source_note }));
  chk('  and a source naming a count of objectives counts from them',
      mon && mon.auto_source === 'UNIQUE_ROLES' && Number(mon.target) === 40,
      JSON.stringify(mon && { a: mon.auto_source, t: Number(mon.target) }));

  const det = byText[book.smartKey('Zed finish 100% of what was assigned.')];
  chk('  the Objective details column is kept beside the objective',
      det && det.objective === 'Zed objective two' && det.details === '',
      JSON.stringify(det && { o: det.objective, d: det.details }));

  /* ---- the same file again is no work at all ---- */
  const look2 = await adopt.look({ smart: smartDb, track: trackSheet });
  /*
    The five of this suite's own AND the ones already on record that the
    sheet carries - `same` is a figure about the whole sheet, and the
    sheet is now built the way a real one is. Nothing removed either,
    which is the half that matters: a file adopted twice must not retire
    on the second pass what it wrote on the first.
  */
  chk('THE SAME FILE A SECOND TIME CHANGES NOTHING',
      look2.smart.counts.added === 0 && look2.smart.counts.changed === 0 &&
      look2.smart.counts.removed === 0 &&
      look2.smart.counts.same === planWas.length + 5,
      JSON.stringify(look2.smart.counts) + ' over ' + planWas.length +
      ' on record');

  /*
    WHICH IS THE WHOLE POINT OF MATCHING ON THE TEXT. Without it every
    upload adds five more copies of the same five milestones, and the
    plan's weight doubles every time somebody hands over the file.
  */
  const dupes = await db.query(
    "SELECT count(*)::int AS n FROM obj_plan WHERE milestone LIKE '%Zed %'");
  chk('  and leaves no duplicate behind', dupes[0].n === 5, String(dupes[0].n));

  /* ---- a correction, and what a correction may not touch ---- */
  const smEdited = smartDb
    .replace('Zed Operation\t1. Zed objective one',
             'Zed Ops\t1. Zed objective one!')
    .replace('\t20\tZed outcome one', '\t25\tZed outcome one');
  const look3 = await adopt.look({ smart: smEdited, track: trackSheet });
  /*
    ALL FIVE, NOT TWO. The category cell is blank on the continuation rows
    and inherited from the heading above them, so renaming the heading
    renames the category of every milestone under it - which is the point
    of inheriting it, and is what the sheet means.
  */
  chk('A REWORDED CATEGORY, OBJECTIVE OR WEIGHT IS A CORRECTION',
      look3.smart.counts.changed === 5 && look3.smart.counts.added === 0,
      JSON.stringify(look3.smart.counts));

  const fields = {};
  look3.smart.changed.forEach(function (c) {
    c.fields.forEach(function (f) { fields[f.field] = true; });
  });
  chk('  of the things the sheet knows about, and nothing else',
      fields.category && fields.objective && fields.weight &&
      !fields.countType && !fields.target && !fields.per,
      JSON.stringify(Object.keys(fields)));

  await adopt.adopt({ smart: smEdited, track: trackSheet }, smBoss,
                    { smart: look3.smart.counts });

  const after3 = await db.query(
    "SELECT count_type, target, per, category, weight FROM obj_plan " +
    'WHERE milestone_id = $1', [mon.milestone_id]);
  chk('  the correction lands',
      after3[0].category === 'Zed Ops' && Number(after3[0].weight) === 25,
      JSON.stringify(after3[0]));
  chk('  AND HOW IT IS COUNTED IS NOT TOUCHED BY THE FILE',
      after3[0].count_type === mon.count_type &&
      Number(after3[0].target) === Number(mon.target) &&
      after3[0].per === mon.per,
      JSON.stringify({ was: { c: mon.count_type, t: Number(mon.target), p: mon.per },
                       is: { c: after3[0].count_type,
                             t: Number(after3[0].target), p: after3[0].per } }));

  /*
    A BLANK CELL IS NOT A CORRECTION TO BLANK.

    Objective details is empty on four rows of v3.4 while the text is
    still on record from an earlier revision. Reading blank as "clear it"
    would quietly delete the paragraph every time the file was handed
    over, and nothing on screen would mention it.
  */
  const emptied = smEdited.replace('Zed details three', '');
  const look4 = await adopt.look({ smart: emptied, track: trackSheet });
  chk('A BLANK CELL DOES NOT CLEAR WHAT IS ON RECORD',
      look4.smart.counts.changed === 0,
      JSON.stringify(look4.smart.changed));

  /*
    ---- a shorter sheet retires what it leaves out ----

    THE WHOLE REASON THIS HALF WAS CHANGED. The quarter was shortened
    from thirty-three milestones to seventeen, the file said seventeen,
    and the screen went on showing thirty-three because this half only
    added and corrected while the unique-roles half replaced.

    Four of the five Zed milestones are left off. The milestones already
    on record are carried, so what goes is only ever this suite's own.
  */
  const partial = withRecord([SHEAD,
    srow('Zed Operation', 'Zed objective one!', 'Zed details one',
         ['1. Zed monitor 40 processes and keep 99.5% uptime.'], '25',
         'Zed outcome one')].join('\n'));
  const look5 = await adopt.look({ smart: partial });
  chk('A SHEET MISSING MOST OF ITS MILESTONES RETIRES THEM',
      look5.smart.counts.removed === 4 && look5.smart.counts.added === 0,
      JSON.stringify(look5.smart.counts));
  chk('  and names the four it would retire, not only how many',
      look5.smart.removed.length === 4 &&
      look5.smart.removed.every(function (r) {
        return /Zed /.test(r.text); }),
      JSON.stringify(look5.smart.removed.map(function (r) { return r.id; })));

  /*
    A PROGRESS ROW AGAINST ONE OF THEM, so that the log being cleared is
    measured rather than assumed. Milestone ids count up from the
    highest on record, so a retired one's ticks would otherwise be
    inherited by whatever is added next under the same id.
  */
  /*
    Read defensively. With the removals gone the assertions above fail
    by name, and then this line used to end the whole run with a bare
    TypeError - so everything below it, including the guard that says
    the record survived, never ran at all. A suite that dies reports
    less than one that fails.
  */
  const doomed = (look5.smart.removed[0] || {}).id || 'OBJ-NONE-WAS-NAMED';
  await db.query(
    "INSERT INTO obj_log (period, kind, ref_id, marks, by_id) " +
    "VALUES ($1, 'PLAN', $2, 'Y', $3) ON CONFLICT DO NOTHING",
    [PERIOD, doomed, BK[0]]);
  const logWas = await db.query(
    "SELECT count(*)::int AS n FROM obj_log WHERE kind = 'PLAN' " +
    'AND ref_id = $1', [doomed]);

  await adopt.adopt({ smart: partial }, smBoss,
                    { smart: look5.smart.counts });
  const smLeft = await db.query(
    "SELECT count(*)::int AS n FROM obj_plan WHERE milestone LIKE '%Zed %'");
  chk('  and adopting it leaves the one the sheet still carries',
      smLeft[0].n === 1, String(smLeft[0].n));

  const logNow = await db.query(
    "SELECT count(*)::int AS n FROM obj_log WHERE kind = 'PLAN' " +
    'AND ref_id = $1', [doomed]);
  chk('  AND THE PROGRESS RECORDED AGAINST A RETIRED ONE GOES WITH IT',
      logWas[0].n === 1 && logNow[0].n === 0,
      logWas[0].n + ' before, ' + logNow[0].n + ' after');

  const planKept = await db.query(
    "SELECT count(*)::int AS n FROM obj_plan WHERE milestone NOT LIKE '%Zed %'");
  chk('  AND EVERY MILESTONE THAT WAS ALREADY ON RECORD IS STILL THERE',
      planKept[0].n === planWas.length,
      planKept[0].n + ' of ' + planWas.length);

  /*
    AND IT TOUCHES NO OBJECTIVE AT ALL. The two halves of the workbook are
    written in one transaction, and a SMART-only file has no roles half -
    the roles table must come out of it untouched, not emptied by a sheet
    that said nothing about it.
  */
  const tasksLeft = await db.query('SELECT count(*)::int AS n FROM obj_task');
  chk('A SMART-ONLY WORKBOOK LEAVES THE UNIQUE ROLES ALONE',
      tasksLeft[0].n === tasksWere,
      tasksLeft[0].n + ' of ' + tasksWere);

  /* ---- a preview that has gone smStale ---- */
  const look6 = await adopt.look({ smart: smartDb, track: trackSheet });
  const smStale = await adopt.adopt({ smart: smartDb, track: trackSheet },
    smBoss, { smart: { added: look6.smart.counts.added + 3,
                       changed: look6.smart.counts.changed } });
  chk('A SMART PREVIEW THAT NO LONGER MATCHES IS REFUSED',
      smStale.ok === false && smStale.stale === true,
      JSON.stringify(smStale).slice(0, 100));

  /*
    AND WHICH MILESTONES GO, BY NAME, NOT ONLY HOW MANY.

    Counts alone let one removal be swapped for another: the preview
    said OBJ-014 would go, somebody adopted a different workbook in
    between, and now it is OBJ-021 that is about to. One removal either
    way, so the figures agree and the list the person read was about a
    different milestone. Every other difference here survives uploading
    the file again; a deletion does not, which is what makes it the one
    worth checking by name.
  */
  const look7 = await adopt.look({ smart: partial });
  const smSwap = await adopt.adopt({ smart: partial }, smBoss,
    { smart: { added: look7.smart.counts.added,
               changed: look7.smart.counts.changed,
               removed: look7.smart.counts.removed,
               removedIds: look7.smart.removed
                 .map(function (r) { return r.id; })
                 .slice(1).concat(['OBJ-NOT-A-REAL-ONE']) } });
  chk('A SMART REMOVAL THE PREVIEW DID NOT NAME IS REFUSED',
      smSwap.ok === false && smSwap.stale === true,
      JSON.stringify(smSwap).slice(0, 110));

  const smLeftAll = await db.query(
    'SELECT count(*)::int AS n FROM obj_plan');
  chk('  and nothing was written when it was',
      smLeftAll[0].n === planWas.length + 1,
      smLeftAll[0].n + ', expected ' + (planWas.length + 1));

  /*
    ---- one line of an objective reworded, and the objective still there ----

    A milestone is matched on its own words, so putting a word right in one
    of them is a milestone removed and another added - and what is recorded
    against a removed milestone goes with it. That is right for one that was
    retired. The months of an OBJECTIVE are kept under the first of its
    milestones, so rewording that one line would have emptied six months of
    an objective nobody touched.
  */
  const cultureOf = function (lines, said) {
    return withRecord([SHEAD,
      srow('Zed Operation', 'Zed objective one!', 'Zed details one',
           ['1. Zed monitor 40 processes and keep 99.5% uptime.'], '25',
           'Zed outcome one')
    ].concat(lines.length ? [srow('Zed People',
                                  said || '4. Zed promote culture.', '',
                                  lines, '10', '')] : []).join('\n'));
  };
  const adoptSmart = async function (sheet) {
    const seen = await adopt.look({ smart: sheet });
    const done = await adopt.adopt({ smart: sheet }, smBoss,
                                   { smart: seen.smart.counts });
    return Object.assign({ wrote: done.ok }, seen.smart);
  };
  const cultureIds = async function () {
    return (await db.query(
      "SELECT milestone_id AS id, milestone, count_type, target::float AS " +
      "target, per FROM obj_plan WHERE objective LIKE '%Zed promote culture%'" +
      ' ORDER BY milestone_id'));
  };
  const cultureLog = async function () {
    return (await db.query(
      "SELECT period, ref_id, marks, value::float AS value, history, " +
      "       notes->'0'->>'t' AS said, by_name FROM obj_log " +
      " WHERE kind = 'PLAN' AND ref_id = ANY($1) ORDER BY period",
      [cultureSeen]));
  };
  const cultureSeen = [];

  const joined3 = await adoptSmart(cultureOf(['1. Zed hold 2 sessions',
    '2. Zed reach 100% taking part', '3. Zed keep to the policy']));
  const was3 = await cultureIds();
  was3.forEach(function (r) { cultureSeen.push(r.id); });
  chk('THREE NEW LINES UNDER ONE OBJECTIVE ARE COUNTED ONE WAY',
      joined3.wrote && was3.length === 3 && was3.every(function (r) {
        return r.count_type === 'DONE' && r.target === 1 && r.per === 'MONTH';
      }), JSON.stringify(was3));

  /*
    THE WAY THEY STAND ON A PLAN THAT IS ALREADY RUNNING: each counted its
    own way, and a month recorded against more than one of them.
  */
  await db.query("UPDATE obj_plan SET count_type = 'NUMBER', target = 2, " +
                 "per = 'PERIOD' WHERE milestone_id = $1", [was3[0].id]);
  await db.query("UPDATE obj_plan SET count_type = 'PERCENT', target = 100 " +
                 'WHERE milestone_id = $1', [was3[1].id]);
  const putLog = function (period, ref, marks, value, said, name) {
    return db.query(
      `INSERT INTO obj_log (period, kind, ref_id, marks, value, notes,
                            by_name, at)
       VALUES ($1, 'PLAN', $2, $3, $4, $5, $6, now())`,
      [period, ref, marks, value,
       JSON.stringify(said ? { 0: { t: said, by: name, at: 1, made: 1, n: 1 } }
                           : {}), name]);
  };
  await putLog('2026-10', was3[0].id, 'Y', 2, 'Zed two held', 'Zed Ann');
  await putLog('2026-11', was3[1].id, 'Y', 95, '', 'Zed Bob');
  await putLog('2026-11', was3[2].id, '', null, 'Zed all kept', 'Zed Cat');

  const reworded = cultureOf(['1. Zed hold two sessions',
    '2. Zed reach 100% taking part', '3. Zed keep to the policy']);
  const lookWord = await adopt.look({ smart: reworded });
  chk('REWORDING ONE OF THEM IS SAID TO LEAVE THE MONTHS WHERE THEY ARE',
      lookWord.smart.removed.length === 1 &&
      lookWord.smart.removed[0].id === was3[0].id &&
      lookWord.smart.removed[0].monthsStay === true,
      JSON.stringify(lookWord.smart.removed));

  await adoptSmart(reworded);
  const now3 = await cultureIds();
  now3.forEach(function (r) { cultureSeen.push(r.id); });
  const kept3 = await cultureLog();
  chk('  AND THEY ARE: the objective has every month it had',
      now3.length === 3 && now3[0].id === was3[1].id && kept3.length === 2 &&
      kept3.every(function (r) {
        return r.ref_id === now3[0].id && r.marks === 'Y'; }) &&
      kept3[0].said === 'Zed two held' && kept3[1].said === 'Zed all kept',
      JSON.stringify(kept3).slice(0, 240));
  chk('  a figure of another kind is in the timeline and not in the count',
      kept3[0].value === null && kept3[0].history.length === 1 &&
      kept3[0].history[0].value === 2 && kept3[0].history[0].by === 'Zed Ann' &&
      kept3[1].value === 95,
      JSON.stringify(kept3.map(function (r) {
        return [r.value, r.history]; })).slice(0, 200));

  const lookTwo = await adopt.look({ smart: cultureOf([
    '1. Zed hold two sessions', '2. Zed reach 100% taking part']) });
  const lookNone = await adopt.look({ smart: cultureOf([]) });
  chk('  dropping one line keeps them, and dropping the objective does not',
      lookTwo.smart.removed.length === 1 &&
      lookTwo.smart.removed[0].monthsStay === true &&
      lookNone.smart.removed.length === 3 &&
      lookNone.smart.removed.every(function (r) { return !r.monthsStay; }),
      JSON.stringify([lookTwo.smart.removed, lookNone.smart.removed])
        .slice(0, 200));
  /* on its own words it would be four a month */
  const lookSaid = await adopt.look({ smart: cultureOf([
    '1. Zed hold two sessions', '2. Zed reach 100% taking part',
    '3. Zed keep to the policy', '4. Zed hold 4 more sessions'],
    '4. Zed promote culture and ethics.') });
  chk('  A LINE ADDED AS THE OBJECTIVE IS REWORDED IS STILL COUNTED WITH IT',
      lookSaid.smart.removed.length === 0 &&
      lookSaid.smart.changed.length === 3 &&
      lookSaid.smart.added.length === 1 &&
      lookSaid.smart.added[0].countType === 'DONE',
      JSON.stringify(lookSaid.smart.added).slice(0, 200));

  await adoptSmart(cultureOf([]));
  chk('  AND WHEN THE OBJECTIVE GOES, ITS MONTHS GO WITH IT',
      (await cultureIds()).length === 0 && (await cultureLog()).length === 0);


  // =========================================================================
  console.log('');
  console.log('  One objective, however many milestones it has');
  // =========================================================================
  /*
    THE SHEET COUNTS OBJECTIVES AND THE TABLE HOLDS MILESTONES. Two lines
    of v3.4 have one objective with three milestones under it, and they
    were six cards on the screen: 17 for a sheet of 13. The grouping is
    read off the Objective cell every milestone carries, so what is tested
    here is the reading, then the counting, then that the page is sent it.
  */
  const grp = require('./objective-group');
  const inCell = function (t) { return grp.objectivesIn(t); };

  chk('A CELL WITH FOUR NUMBERED OBJECTIVES IN IT HOLDS FOUR',
      JSON.stringify(inCell('1. Zed keep it stable. 2. Zed find gaps. ' +
                            '3. Zed watch the close 4. Zed review it.')) ===
      JSON.stringify(['Zed keep it stable.', 'Zed find gaps.',
                      'Zed watch the close', 'Zed review it.']),
      JSON.stringify(inCell('1. Zed keep it stable. 2. Zed find gaps. ' +
                            '3. Zed watch the close 4. Zed review it.')));
  /*
    THE ONE THAT MATTERS. The objectives of a category are numbered down
    its lines, so the fourth line opens with a 4 and holds one. A reader
    that took any number for the start of another would call this two.
  */
  chk('ONE THAT OPENS WITH A 4 IS ONE, AND IS SAID WITHOUT ITS NUMBER',
      JSON.stringify(inCell('4. Zed promote culture, ethics and values.')) ===
      JSON.stringify(['Zed promote culture, ethics and values.']),
      JSON.stringify(inCell('4. Zed promote culture, ethics and values.')));
  chk('  and so is one with no number at all',
      JSON.stringify(inCell("The 'Zed-to-Market' strategy.")) ===
      JSON.stringify(["The 'Zed-to-Market' strategy."]));
  /* "by day 5. Then" is a number, a stop and a word - and it is not a 2 */
  const figures = '1. Zed hold 99.5% from October 2026 to March 2027, up ' +
                  'from 2.5 in 2025, closing by day 5. Then take it from ' +
                  'Phase 1 to Phase 2.';
  chk('  A FIGURE IN THE WORDS IS NOT THE START OF ANOTHER',
      inCell(figures).length === 1 && /to Phase 2\.$/.test(inCell(figures)[0]),
      JSON.stringify(inCell(figures)));
  chk('  and an empty cell holds none',
      inCell('').length === 0 && inCell(null).length === 0 &&
      inCell('  ').length === 0);

  /* ---- the shape of v3.4, in miniature and in invented words ---- */
  const line = function (cat, said, ids) {
    return ids.map(function (id) {
      return { id: id, category: cat, objective: said };
    });
  };
  const FOUR = '1. Zed a. 2. Zed b. 3. Zed c. 4. Zed d.';
  const shape = [].concat(
    line('Zed Operation', FOUR, ['Z-01', 'Z-02', 'Z-03', 'Z-04']),
    line('Zed Development', 'Zed deliver on time.', ['Z-05']),
    line('Zed People', '1. Zed share what is known.', ['Z-06']),
    line('Zed People', '2. Zed write it down.', ['Z-07']),
    line('Zed People', '3. Zed keep the team engaged.', ['Z-08']),
    line('Zed People', '4. Zed promote culture.', ['Z-09', 'Z-10', 'Z-11']),
    line('Zed Commercial', "The 'Zed' strategy.", ['Z-12', 'Z-13', 'Z-14']),
    line('Zed Leadership', '1. Zed comply. 2. Zed plan.', ['Z-15', 'Z-16']),
    line('Zed Cross-Functional', '1. Zed meet monthly.', ['Z-17']));
  const thirteen = grp.objectivesOf(shape);
  chk('SEVENTEEN MILESTONES ARE THIRTEEN OBJECTIVES',
      shape.length === 17 && thirteen.length === 13,
      shape.length + ' milestones, ' + thirteen.length + ' objectives');
  chk('  the two with three milestones are one objective each',
      JSON.stringify(thirteen.filter(function (o) {
        return o.milestones.length > 1;
      }).map(function (o) {
        return [o.title, o.milestones.map(function (m) { return m.id; })];
      })) === JSON.stringify([
        ['Zed promote culture.', ['Z-09', 'Z-10', 'Z-11']],
        ["The 'Zed' strategy.", ['Z-12', 'Z-13', 'Z-14']]]),
      JSON.stringify(thirteen.filter(function (o) {
        return o.milestones.length > 1; }).map(function (o) {
          return o.milestones.length; })));
  chk('  AND NOT ONE MILESTONE IS LOST OR SAID TWICE',
      JSON.stringify([].concat.apply([], thirteen.map(function (o) {
        return o.milestones.map(function (m) { return m.id; });
      })).sort()) === JSON.stringify(shape.map(function (m) { return m.id; })));

  /* what must and must not be taken for the same line of the sheet */
  const apart = function (list) { return grp.objectivesOf(list).length; };
  chk('A CURLED QUOTE OR A LOST FULL STOP DOES NOT SPLIT AN OBJECTIVE',
      apart([
        { id: 'A', category: 'Zed C', objective: "The 'Zed' strategy." },
        { id: 'B', category: 'Zed C',
          objective: 'The \u2018Zed\u2019 strategy' }]) === 1);
  chk('  the same words under another category are another objective',
      apart([{ id: 'A', category: 'Zed C', objective: 'Zed same.' },
             { id: 'B', category: 'Zed D', objective: 'Zed same.' }]) === 2);
  chk('  AND THOSE WITH NOTHING IN THE OBJECTIVE CELL HAVE NOTHING IN COMMON',
      apart(['', null, '-', '-', ' . '].map(function (said, i) {
        return { id: 'Z' + i, category: 'Zed C', objective: said };
      })) === 5);
  chk('  its milestones come in the order they were numbered in',
      grp.objectivesOf(line('Zed C', 'Zed one.', ['OBJ-10', 'OBJ-9', 'OBJ-11']))
        [0].milestones.map(function (m) { return m.id; }).join(' ') ===
      'OBJ-9 OBJ-10 OBJ-11');

  /*
    ---- one objective, one entry ----

    One way of counting it, one square a month, one note and one figure,
    out of milestones that each had their own.
  */
  const zm = function (id, over) {
    return Object.assign({ id: id, category: 'Zed', objective: '4. Zed one.',
                           milestone: 'Zed ' + id, countType: 'NUMBER',
                           target: 1, per: 'MONTH', auto: '' }, over);
  };
  const DONE_MONTHLY = { countType: 'DONE', target: 1, per: 'MONTH', auto: '' };
  const zThree = [zm('Z-1', { target: 2, per: 'PERIOD' }),
                  zm('Z-2', { countType: 'PERCENT', target: 100 }),
                  zm('Z-3', { countType: 'DONE', per: 'PERIOD' })];
  const zAlike = ['Z-1', 'Z-2', 'Z-3'].map(function (id) {
    return zm(id, { target: 4, per: 'PERIOD' }); });

  chk('THREE COUNTED THREE WAYS ARE DONE OR NOT DONE BETWEEN THEM',
      equal(grp.countOf(zThree), DONE_MONTHLY),
      JSON.stringify(grp.countOf(zThree)));
  chk('  and three counted one way are counted that way',
      equal(grp.countOf(zAlike),
            { countType: 'NUMBER', target: 4, per: 'PERIOD', auto: '' }),
      JSON.stringify(grp.countOf(zAlike)));

  const zPlan = { rows: [
    { rowId: 'R1', category: 'Zed', weight: 10, milestones: [zThree[0], zThree[2]] },
    { rowId: 'R2', category: 'Zed', weight: 10, milestones: [zThree[1]] },
    { rowId: 'R3', category: 'Zed', weight: 5,
      milestones: [zm('Z-9', { objective: 'Zed two.', target: 7 })] }] };
  const zFold = grp.onePerObjective(zPlan);
  const zOne = zFold.rows[0].milestones[0];
  chk('ITS THREE MILESTONES ARE ONE ENTRY, IN THE OBJECTIVE\'S OWN WORDS',
      zFold.rows[0].milestones.length === 1 && zOne.id === 'Z-1' &&
      zOne.milestone === 'Zed one.' &&
      equal(zOne.parts, ['Zed Z-1', 'Zed Z-2', 'Zed Z-3']) &&
      equal(zOne.ids, ['Z-1', 'Z-2', 'Z-3']) &&
      equal(zFold.leadOf, { 'Z-2': 'Z-1', 'Z-3': 'Z-1' }) &&
      zOne.countType === 'DONE' && zOne.target === 1,
      JSON.stringify(zOne));
  chk('  its weight counts once, though the plan had it on two rows',
      equal(zFold.rows.map(function (r) { return r.weight; }), [10, 5]),
      JSON.stringify(zFold.rows.map(function (r) { return r.rowId; })));
  const zSolo = zFold.rows[1].milestones[0];
  chk('  AND ONE WITH A SINGLE MILESTONE IS LEFT AS IT WAS',
      zSolo.milestone === 'Zed Z-9' && zSolo.countType === 'NUMBER' &&
      zSolo.target === 7 && equal(zSolo.parts, []) && equal(zSolo.ids, ['Z-9']),
      JSON.stringify(zSolo));
  chk('  the plan it was handed is not changed by it',
      zPlan.rows.length === 3 && zThree[0].milestone === 'Zed Z-1' &&
      zThree[0].ids === undefined);

  /* ---- and the log says it the same way ---- */
  const zDay = function (d) { return new Date(2026, 10, d, 12).getTime(); };
  const zSaid = function (text, d) {
    return { 0: { t: text, by: 'Zed', at: zDay(d), made: zDay(d), n: 1 } }; };
  const zRow = function (id, d, over) {
    return Object.assign({ period: '2026-11', kind: 'PLAN', ref_id: id,
      owner_id: '', marks: '', value: null, status: '', note: '',
      by_name: 'By ' + id, by_id: '', at: new Date(zDay(d)), history: [],
      marked_at: {}, notes: {} }, over);
  };
  const zAlone = zRow('Z-9', 3, { marks: 'Y' });
  const zTask = zRow('Z-2', 3, { kind: 'TASK', marks: 'Y' });
  const zLog = grp.foldLog([
    zRow('Z-2', 25, { value: '95', notes: zSaid('Zed all took part.', 25) }),
    zRow('Z-1', 20, { value: '2', marks: 'Y', marked_at: { 0: zDay(20) },
                      notes: zSaid('Zed two sessions.', 20) }),
    zRow('Z-3', 9, { marks: 'Y', marked_at: { 0: zDay(9) } }),
    zAlone, zTask], zFold.leadOf);
  const zMonth = zLog.filter(function (r) { return r.ref_id === 'Z-1'; })[0] || {};
  chk('A MONTH RECORDED ON THREE MILESTONES IS ONE MONTH OF THE OBJECTIVE',
      zLog.length === 3 && zMonth.marks === 'Y' && zMonth.period === '2026-11',
      zLog.map(function (r) { return r.kind + ' ' + r.ref_id; }).join(', '));
  chk('  and what is not part of one is handed back untouched',
      zLog.indexOf(zAlone) !== -1 && zLog.indexOf(zTask) !== -1);
  chk('  MARKED WHEN THE FIRST OF THEM WAS, so one made in time stays green',
      equal(zMonth.marked_at, { 0: zDay(9) }), JSON.stringify(zMonth.marked_at));
  chk('  EVERY NOTE IS KEPT, in the order of the sheet',
      zMonth.notes[0].t === 'Zed two sessions.\nZed all took part.' &&
      zMonth.notes[0].at === zDay(25) && zMonth.notes[0].made === zDay(20),
      JSON.stringify(zMonth.notes));
  /*
    2, 95 and nothing do not add up to anything. The first one down the
    sheet is the figure, and the others stay readable where a figure that
    was replaced always was.
  */
  chk('  the figure is the first one down the sheet, not a sum',
      zMonth.value === 2, JSON.stringify(zMonth.value));
  chk('  AND NOTHING ANYBODY RECORDED HAS GONE FROM THE TIMELINE',
      equal(zMonth.history.map(function (h) { return [h.by, h.value]; }),
            [['By Z-2', 95], ['By Z-1', 2], ['By Z-3', null]]),
      JSON.stringify(zMonth.history));

  const zUnmarked = grp.oneRow([zRow('Z-1', 5, { value: '1' }),
                                zRow('Z-2', 6)], 'Z-1');
  const zNoTime = grp.oneRow([
    zRow('Z-1', 5, { marks: 'Y' }),
    zRow('Z-2', 6, { marks: 'Y', marked_at: { 0: zDay(29) } })], 'Z-1');
  chk('  a month nobody marked is not marked by being put together',
      zUnmarked.marks === '' && equal(zUnmarked.marked_at, {}),
      JSON.stringify([zUnmarked.marks, zUnmarked.marked_at]));
  chk('  and one marked before times were kept still counts as in time',
      zNoTime.marks === 'Y' && equal(zNoTime.marked_at, {}),
      JSON.stringify(zNoTime.marked_at));
  chk('  nothing recorded is nothing, and one row is that row',
      grp.oneRow([], 'Z-1') === null &&
      equal(grp.oneRow([zAlone], 'Z-9'), zAlone));

  /* ---- where the months go when a workbook moves the lines about ---- */
  const zOther = zm('Z-9', { objective: 'Zed two.' });
  const zWas = zAlike.concat([zOther]);
  const moves = function (after) { return grp.moved(zWas, after); };
  chk('AN UPLOAD THAT CHANGES NOTHING MOVES NOTHING', equal(moves(zWas), []));
  chk('  the first line reworded: they go to the one that is first now',
      equal(moves([zAlike[1], zAlike[2], zm('Z-20'), zOther]),
            [{ to: 'Z-2', from: ['Z-1', 'Z-3', 'Z-20'] }]),
      JSON.stringify(moves([zAlike[1], zAlike[2], zm('Z-20'), zOther])));
  chk('  a later line dropped: they stay under the first',
      equal(moves([zAlike[0], zAlike[1], zOther]),
            [{ to: 'Z-1', from: ['Z-2', 'Z-3'] }]),
      JSON.stringify(moves([zAlike[0], zAlike[1], zOther])));
  chk('  EVERY LINE REWORDED: the objective is known by its own words',
      equal(moves([zm('Z-30'), zm('Z-31'), zOther]),
            [{ to: 'Z-30', from: ['Z-1', 'Z-2', 'Z-3', 'Z-31'] }]),
      JSON.stringify(moves([zm('Z-30'), zm('Z-31'), zOther])));
  chk('  and one that was retired is not in the list at all',
      equal(moves([zOther]), []), JSON.stringify(moves([zOther])));

  /* ---- and how a line that joins one is counted ---- */
  const zJoin = grp.countJoining(zAlike.slice(0, 2), [
    zm('Z-3', { countType: 'PERCENT', target: 100 }),
    zm('Z-7', { objective: 'Zed new.', countType: 'PERCENT', target: 90 }),
    zm('Z-8', { objective: 'Zed pair.', target: 3 }),
    zm('Z-10', { objective: 'Zed pair.', countType: 'PERCENT', target: 80 })]);
  chk('A LINE ADDED UNDER AN OBJECTIVE IS COUNTED THE WAY THE OBJECTIVE IS',
      equal(zJoin['Z-3'],
            { countType: 'NUMBER', target: 4, per: 'PERIOD', auto: '' }),
      JSON.stringify(zJoin['Z-3']));
  chk('  a new objective is counted its own way, and a new pair one way',
      zJoin['Z-7'].countType === 'PERCENT' && zJoin['Z-7'].target === 90 &&
      equal(zJoin['Z-8'], DONE_MONTHLY) && equal(zJoin['Z-10'], DONE_MONTHLY) &&
      Object.keys(zJoin).length === 4,
      JSON.stringify(zJoin));

  /*
    WITH NOTHING TO PUT TOGETHER IT IS SCORED AS IT ALWAYS WAS. "Smart
    Objectives will be getting counted as it was before" - so a plan of
    objectives with one milestone each has to come out of this scoring
    exactly what it scored without it.
  */
  const WHEN = ['2026-10', '2026-11', '2026-12'];
  const NOW = new Date(2026, 11, 15, 12, 0, 0);
  const inOct = new Date(2026, 9, 20, 12, 0, 0).getTime();
  const inNov = new Date(2026, 10, 20, 12, 0, 0).getTime();
  const plainPlan = { rows: [{ rowId: 'R', category: 'Zed', weight: 100,
    milestones: ['Z-A', 'Z-B', 'Z-C'].map(function (id) {
      return zm(id, { objective: 'Zed ' + id }); }) }] };
  const byKey = {};
  const put = function (period, id, when) {
    byKey[obj.objLogKey(period, obj.OBJ_KIND_PLAN, id)] =
      { marks: 'Y', markedAt: { 0: when }, value: null };
  };
  put('2026-10', 'Z-A', inOct);          // in its own month
  put('2026-10', 'Z-B', inNov);          // a month late
  put('2026-12', 'Z-A', NOW.getTime());
  const scored = function (plan) {
    return obj.objProgressAll(plan, [], { byKey: byKey }, WHEN, '2026-12',
                              NOW, {}).plan;
  };
  const ported = scored(plainPlan);
  chk('WHERE EVERY OBJECTIVE HAS ONE MILESTONE THE FIGURES ARE THE PORT\'S',
      equal(scored(grp.onePerObjective(plainPlan)), ported) &&
      ported.month.ticked === 1 && ported.overall.onTimeN === 2 &&
      ported.overall.lateN === 1,
      JSON.stringify(ported));

  chk('THE PREVIEW SAYS HOW MANY OBJECTIVES THE SHEET HOLDS',
      lookBare.smart.objectives === 4 && lookBare.smart.read === 5,
      lookBare.smart.objectives + ' objectives, ' + lookBare.smart.read +
      ' milestones');

  /*
    ---- and through the door the page uses ----

    Three milestones of one objective, on TWO row ids, because that is
    what an upload leaves behind: a milestone it recognises keeps the row
    it was first given, and one it does not recognise gets a new one.
  */
  const planBefore = await screen(BK[0], 'MASTER');
  const ZG = ['ZZG-1', 'ZZG-2', 'ZZG-3'];
  await db.query(
    `INSERT INTO obj_plan (milestone_id, row_id, category, weight, objective,
                           milestone, expected_outcome, count_type, target,
                           per, owner, auto_source)
     VALUES
       ('ZZG-1', 'ZZG-RA', 'Zed grp', 10, '4. Zed grp, all of it.',
        '1. Zed grp sessions held', '', 'NUMBER', 2, 'PERIOD', '', ''),
       ('ZZG-2', 'ZZG-RB', 'Zed grp', 10, '4. Zed grp, all of it.',
        '2. Zed grp taking part', '', 'PERCENT', 100, 'MONTH', '', ''),
       ('ZZG-3', 'ZZG-RA', 'Zed grp', 10, '4. Zed grp, all of it.',
        '3. Zed grp policy kept', '', 'DONE', 1, 'PERIOD', '', '')`);
  // A second apart. Two in one millisecond have no order to be read back in.
  let novAt = Date.now() - 60000;
  const markNov = function (id, value) {
    novAt += 1000;
    return db.query(
      `INSERT INTO obj_log (period, kind, ref_id, marks, marked_at, value,
                            by_id, at)
       VALUES ($1, 'PLAN', $2, 'Y', $3, $4, $5, $6)`,
      [PERIOD, id, JSON.stringify({ 0: inNov }), value, BK[0],
       new Date(novAt)]);
  };

  const entryOf = function (page, id) {
    return [].concat.apply([], page.plan.rows.map(function (r) {
      return r.milestones; })).filter(function (m) { return m.id === id; })[0];
  };
  const monthOf = function (m, period) {
    return m.months.filter(function (x) { return x.period === period; })[0];
  };

  const planAfter = await screen(BK[0], 'MASTER');
  const g1 = entryOf(planAfter, 'ZZG-1') || {};
  chk('THREE MILESTONES UNDER ONE OBJECTIVE ARRIVE AS ONE ENTRY',
      g1.milestone === 'Zed grp, all of it.' && (g1.parts || []).length === 3 &&
      !entryOf(planAfter, 'ZZG-2') && !entryOf(planAfter, 'ZZG-3') &&
      g1.countType === 'DONE' && g1.months.length === 6,
      JSON.stringify(g1).slice(0, 200));
  chk('  so the plan is one objective bigger, and one weight',
      planAfter.plan.count === planBefore.plan.count + 1 &&
      planAfter.plan.weight === planBefore.plan.weight + 10 &&
      planAfter.counts.milestones === planBefore.counts.milestones + 3,
      planBefore.plan.count + ' to ' + planAfter.plan.count + ', weight ' +
      planBefore.plan.weight + ' to ' + planAfter.plan.weight);
  chk('  and the badge, the tile and the entries are one number',
      planAfter.progress.plan.base === planAfter.plan.count &&
      planAfter.counts.smart === planAfter.plan.count &&
      planAfter.plan.rows.reduce(function (n, r) {
        return n + r.milestones.length; }, 0) === planAfter.plan.count,
      JSON.stringify([planAfter.plan.count, planAfter.progress.plan.base,
                      planAfter.counts]));

  /*
    WHAT WAS ALREADY MARKED COUNTS. These were three squares until now, and
    a month somebody marked on one of them is a month they recorded the
    objective in - it must not turn red because the other two never were.
  */
  const doneNow = function (page) { return page.progress.plan.month.onTimeN; };
  await markNov('ZZG-2', 100);
  const planOne = await screen(BK[0], 'MASTER');
  await markNov('ZZG-1', 1);
  await markNov('ZZG-3', null);
  const planAll3 = await screen(BK[0], 'MASTER');
  chk('A MONTH ALREADY MARKED ON ONE OF THEM IS A MONTH DONE',
      monthOf(entryOf(planOne, 'ZZG-1'), PERIOD).state === 'done' &&
      doneNow(planOne) === doneNow(planAfter) + 1,
      doneNow(planAfter) + ' then ' + doneNow(planOne));
  chk('  AND MARKED ON ALL THREE IT IS STILL ONE, not three',
      doneNow(planAll3) === doneNow(planOne),
      doneNow(planOne) + ' then ' + doneNow(planAll3));

  /* ---- and one entry is what is written, whichever is asked about ---- */
  const zgNote = async function (body) {
    const r = await fetch(B + '/api/objectives/note', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' },
                             asMe(BK[0], 'MASTER')),
      body: JSON.stringify(Object.assign({ kind: 'PLAN', period: PERIOD,
                                           slot: 0 }, body))
    });
    return { status: r.status, body: await r.json() };
  };
  const zgRows = function () {
    return db.query("SELECT ref_id, marks, value::float AS value, notes, " +
                    "       history FROM obj_log WHERE ref_id LIKE 'ZZG-%' " +
                    '   AND period = $1 ORDER BY ref_id', [PERIOD]);
  };
  const wrote3 = await zgNote({ ref_id: 'ZZG-3', note: 'Zed all of it done' });
  const rows3 = await zgRows();
  chk('ONE NOTE IS SAVED FOR THE OBJECTIVE, AND THE THREE ROWS ARE ONE',
      wrote3.status === 200 && wrote3.body.id === 'ZZG-1' &&
      wrote3.body.state === 'late' && rows3.length === 1 &&
      rows3[0].ref_id === 'ZZG-1' && rows3[0].marks === 'Y' &&
      rows3[0].notes['0'].t === 'Zed all of it done',
      wrote3.status + ' ' + JSON.stringify(rows3).slice(0, 200));
  chk('  with what each of the three said before it in its timeline',
      equal(rows3[0].history.map(function (h) { return h.value; }),
            [1, null, 1, 100]),
      JSON.stringify(rows3[0].history).slice(0, 200));

  const cleared3 = await zgNote({ ref_id: 'ZZG-1', note: '' });
  const planClear = await screen(BK[0], 'MASTER');
  chk('  AND TAKING THE NOTE AWAY DOES NOT BRING THE OLD MARKS BACK',
      cleared3.status === 200 && cleared3.body.state === 'missed' &&
      monthOf(entryOf(planClear, 'ZZG-1'), PERIOD).state === 'missed' &&
      doneNow(planClear) === doneNow(planAfter),
      cleared3.status + ' ' + cleared3.body.state);

  const zgGone = await wipePlan();
  chk('  and these are gone again, with what was marked on them',
      ZG.every(function (id) { return zgGone.indexOf(id) !== -1; }) &&
      (await db.query("SELECT count(*)::int AS n FROM obj_log " +
                      "WHERE ref_id LIKE 'ZZG-%'"))[0].n === 0,
      zgGone.join(' '));


  // =========================================================================
  console.log('');
  console.log('  Everybody\'s unique roles, in one table');
  // =========================================================================
  /*
    THE THIRD TAB. One row per person with how many roles they hold and
    how many of their squares are ticked, for an admin and the master
    account and nobody else.

    THE ONE PROPERTY THAT MATTERS IS THAT IT AGREES WITH THE CARD ABOVE IT.

    Both are computed from the same expanded pair list and the same
    pair-keyed log, by the same objTaskState. If the table and the
    department figure ever disagree, one of them is wrong and there is no
    way to tell which from the screen - so adding the table up is checked
    against the card, not just against itself.
  */
  const EV = ['20995301', '20995302', '20995303'];
  const EVN = ['Evaline', 'Evander', 'Everly'];

  const EV_KEY = require('./roster').matchPerson('Evander Thorne');
  const wipeEv = async function () {
    await db.query("DELETE FROM obj_log        WHERE ref_id LIKE 'ZZE-%'");
    await db.query("DELETE FROM obj_task_owner WHERE objective_id LIKE 'ZZE-%'");
    await db.query("DELETE FROM obj_task       WHERE objective_id LIKE 'ZZE-%'");
    await db.query('DELETE FROM obj_person     WHERE short_name = ANY($1)', [EVN]);
    await db.query('DELETE FROM obj_person     WHERE employee_id = ANY($1)', [EV]);
    await db.query('DELETE FROM team           WHERE employee_id = ANY($1)', [EV]);
    await db.query('DELETE FROM roster         WHERE person_key  = $1', [EV_KEY]);
  };
  await wipeEv();

  await db.query(
    `INSERT INTO team (employee_id, full_name, module, is_active)
     VALUES ($1, 'Evaline Thorne', 'FI', true),
            ($2, 'Evander Thorne', 'FI', true),
            ($3, 'Everly Thorne',  'FI', true)`, EV);

  /*
    TWO OBJECTIVES BETWEEN THREE PEOPLE, AND ONE OF THEM IS A KPI.

      ZZE-001  Evaline and Evander, both named - two pieces of work
      ZZE-002  Evaline alone
      ZZE-003  a KPI objective, with Everly named on it
      ZZE-004  nobody named on it at all, and ticked

    Everly therefore holds no unique role at all, which is the case the
    table has to leave out: she is not behind, she is not involved.

    AND ZZE-004 IS HERE BECAUSE ITS ABSENCE HID A FAULT. On a database
    where every objective has a resolved owner, the card's tick count
    and the table's are equal whatever the code does - so the assertion
    that they agree passed without ever being tested. On the machine
    that keeps the record, where names are confirmed a few at a time,
    most objectives have nobody against them, and one of them had been
    ticked: card 2, table 1, on a system behaving exactly as it should.

    A tick on work nobody is named on is real and has to be counted by
    the department card. It cannot appear in a table of people. The two
    differ by exactly that, and now they differ by it HERE too, on
    every machine, instead of only on his.
  */
  await db.query(
    `INSERT INTO obj_task
       (objective_id, objective_name, grp, area, kpi, frequency, owner, owner_mg)
     VALUES ('ZZE-001', 'Ev shared one', 'FI', 'RMG', false, 'Monthly',
             'Evaline / Evander', ''),
            ('ZZE-002', 'Ev alone',      'FI', 'RMG', false, 'Monthly',
             'Evaline', ''),
            ('ZZE-003', 'Ev the KPI',    'FI', 'RMG', true,  'Monthly',
             'Everly', ''),
            ('ZZE-004', 'Ev nobody',     'FI', 'RMG', false, 'Monthly',
             '', '')`);
  await db.query(
    `INSERT INTO obj_person (short_name, employee_id, confirmed_by, confirmed_at)
     VALUES ('Evaline', $1, 'objective-test', now()),
            ('Evander', $2, 'objective-test', now()),
            ('Everly',  $3, 'objective-test', now())`, EV);
  await roles.rebuildOwners();

  /* Evaline ticks one of her two; Evander ticks nothing. */
  await tick(EV[0], 'ZZE-001', 0);

  /*
    AND EVANDER MARKS HIS SQUARE OF THE SAME OBJECTIVE AS MISSED.

    This exists because without it the footing assertion below cannot
    fail. The table used to print done / silent / ahead, and those three
    do NOT add up - a square somebody marked N is in none of them. On
    this sandbox, and on his machine today, `missed` is nought on every
    single row, so done + silent + ahead happens to equal slots and an
    assertion that they add up passes while the bug is present.

    One N mark anywhere is the whole difference between a test of the
    arithmetic and a test of this week's data.
  */
  await tick(EV[1], 'ZZE-001', 0, undefined, 'N');

  /*
    AND SOMEBODY TICKS THE ONE NOBODY IS NAMED ON. Written straight in,
    because the route refuses a tick on an objective that is not yours -
    which is right, and is also how this state arises on a real machine:
    the tick was made when the name was still resolved, and the roles
    were rebuilt afterwards from a workbook that had not been confirmed.
  */
  await db.query(
    "INSERT INTO obj_log (period, kind, ref_id, marks, by_name, by_id, " +
    "at, owner_id) VALUES ($1, 'TASK', 'ZZE-004', 'Y', 'objective-test', " +
    "$2, now(), '')",
    [obj.objPeriodOf(new Date()), EV[0]]);

  /*
    AND A STALE SQUARE OF EVERLY'S ON THE SAME OBJECTIVE, UNTICKED.

    This is how the state actually arises. Everly was named on ZZE-004
    and ticked her own square; the workbook was imported again with her
    name unresolved, so the objective now has nobody against it - but
    her row is still there, carrying her employee id.

    The department does not read it. An objective nobody is named on has
    no per-person squares to show, so the screen counts only the row
    written with no owner against it. Counting every row for that
    objective instead read 46 ticks against a card showing 2, which is
    how the first attempt at this went wrong.
  */
  await db.query(
    "INSERT INTO obj_log (period, kind, ref_id, marks, by_name, by_id, " +
    "at, owner_id) VALUES ($1, 'TASK', 'ZZE-004', '.', 'objective-test', " +
    "$2, now(), $2)",
    [obj.objPeriodOf(new Date()), EV[2]]);

  const evBoss = await screen(EV[0], 'MASTER');
  const evPlain = await screen(EV[1]);

  const evRow = function (id) {
    return (evBoss.everyone.rows || []).filter(function (p) {
      return p.id === id; })[0];
  };

  chk('SOMEBODY NAMED ON A ROLE IS IN THE TABLE, WITH THEIR NAME',
      evRow(EV[0]) && evRow(EV[0]).name === 'Evaline Thorne' &&
      evRow(EV[0]).roles === 2,
      JSON.stringify(evRow(EV[0])));
  chk('  and a shared role counts once for each of them',
      evRow(EV[1]) && evRow(EV[1]).roles === 1,
      JSON.stringify(evRow(EV[1])));

  /*
    A KPI OBJECTIVE IS NOT ANYBODY'S UNIQUE ROLE. The KPI engine scores
    those four and nobody ticks them, so somebody named on one and
    nothing else would show as permanently behind on work they cannot do.
  */
  chk('SOMEBODY WHOSE ONLY OBJECTIVE IS A KPI IS NOT IN THE TABLE',
      evRow(EV[2]) === undefined,
      JSON.stringify(evRow(EV[2])));

  chk('A TICK SHOWS AGAINST THE PERSON WHO MADE IT',
      evRow(EV[0]).done === 1, JSON.stringify(
        { done: evRow(EV[0]).done, slots: evRow(EV[0]).slots }));
  chk('  and not against the other person on the same objective',
      evRow(EV[1]).done === 0, JSON.stringify(
        { done: evRow(EV[1]).done, slots: evRow(EV[1]).slots }));

  /*
    THE TABLE ADDS UP TO THE CARD ABOVE IT.

    `slots` is every monitoring period of every role, and the department
    card's `overall.total` is the same figure arrived at by a different
    function; `done` is every tick, and the card's `overall.ticked` the
    same. Two readings of the same rows, which have to agree.
  */
  /*
    =====================================================================
     EVERY LINE ADDS UP - done + notDone + upcoming === checks
    =====================================================================

    The table prints three numbers beside a figure that is their sum,
    and says so underneath. If they ever stop adding up the screen is
    lying in a way nobody can see: the three look plausible, the total
    looks plausible, and only the subtraction gives it away.

    It printed done / silent / ahead before, and a square marked N is
    in NONE of those three - so the line quietly lost it. Evander's
    missed mark above is what makes this assertion able to fail.
  */
  const evFoot = (evBoss.everyone.rows || []).filter(function (p) {
    return p.done + p.notDone + p.upcoming !== p.slots;
  });
  chk('EVERY LINE OF THE TABLE ADDS UP TO ITS OWN CHECKS',
      evFoot.length === 0,
      JSON.stringify(evFoot.slice(0, 3).map(function (p) {
        return { id: p.id, done: p.done, notDone: p.notDone,
                 upcoming: p.upcoming, slots: p.slots };
      })));

  /*
    AND THE FIXTURE REALLY DOES PRODUCE THE CASE. An assertion about
    marked-missed squares is worth nothing on a database that has none,
    and that is every database here until the line above was added.
  */
  const evMissed = (evBoss.everyone.rows || [])
    .reduce(function (a, p) { return a + p.missed; }, 0);
  chk('  and at least one square really is marked missed, or it proves nothing',
      evMissed > 0, 'missed across the table: ' + evMissed);

  /*
    AND A MISSED SQUARE IS COUNTED AS NOT DONE, not quietly dropped.
    notDone is "elapsed and not ticked", which has to hold whether the
    reason was an N or nobody saying anything at all.
  */
  const evHim = (evBoss.everyone.rows || []).filter(function (p) {
    return p.id === EV[1];
  })[0];
  chk('  and a square somebody marked missed counts as not done',
      Boolean(evHim) && evHim.missed > 0 && evHim.notDone >= evHim.missed,
      JSON.stringify(evHim && { id: evHim.id, missed: evHim.missed,
                                notDone: evHim.notDone,
                                silent: evHim.silent }));

  const evT = evBoss.everyone.total;

  /* The total line is three sums, and it has to foot like every row. */
  chk('  and so does the total line',
      evT.done + evT.notDone + evT.upcoming === evT.slots,
      JSON.stringify({ done: evT.done, notDone: evT.notDone,
                       upcoming: evT.upcoming, slots: evT.slots }));

  /*
    AND THE TOTAL IS THE ROWS ADDED UP, for the two new columns as well.
    total() sums a list of key names, and a column left off that list is
    added nowhere and reads as NaN or nought - which looks like a figure
    rather than like a fault.
  */
  const evAdd = (evBoss.everyone.rows || []).reduce(function (a, p) {
    a.notDone += p.notDone; a.upcoming += p.upcoming; return a;
  }, { notDone: 0, upcoming: 0 });
  chk('  and both new columns are the rows added up, not left off the list',
      evT.notDone === evAdd.notDone && evT.upcoming === evAdd.upcoming,
      JSON.stringify({ total: [evT.notDone, evT.upcoming],
                       rows: [evAdd.notDone, evAdd.upcoming] }));
  /*
    progressAll, NOT progress. The Everyone table sits under the Everyone
    tab's card, and that is the department's figure. `progress` is the
    admin's own handful of roles now, and comparing this table against it
    compares the department with one person.
  */
  const evCard = evBoss.progressAll.tasks.overall;

  /*
    THE TABLE ADDS UP TO THE CARD, BAR WHAT BELONGS TO NOBODY.

    The card counts an objective nobody is named on as one piece of work;
    the table cannot, because there is no person to put it against. So
    the two differ by exactly those - their squares AND their ticks - and
    both are worked out here from the tables themselves.

    THE TICK HALF OF THAT WAS ASSERTED AS PLAIN EQUALITY AND PASSED FOR
    THE WRONG REASON. The comment on the square half already said why
    that is a trap - "it was nil in the sandbox when this was written" -
    and the same reasoning was not applied one assertion earlier. On a
    machine where every objective has a resolved owner the two figures
    are equal whatever the code does; on the machine that keeps the
    record, where names are confirmed a few at a time and most
    objectives have nobody against them yet, the card counted two ticks
    and the table one, and the suite failed on a system behaving exactly
    as it should.
  */
  const loose = await db.query(
    'SELECT t.objective_id, t.frequency FROM obj_task t ' +
    ' LEFT JOIN obj_task_owner o ON o.objective_id = t.objective_id ' +
    ' WHERE t.kpi = false AND o.objective_id IS NULL');
  const upto = (evBoss.periods || []).filter(function (p) {
    return p <= obj.objPeriodOf(new Date()); });

  /*
    AND ONLY ITS SHARED ROW.

    A log row carries the owner it was recorded for. An objective nobody
    is named on has no per-person rows to read, so the department sees
    only the one written with no owner against it - which is what the
    screen shows for it, and therefore what has to be counted here.

    Taking every row for that objective instead counts marks recorded
    under a person who is no longer resolved, which the card does not
    count either. That read 46 against a card showing 2.
  */
  const looseMarks = {};
  if (loose.length) {
    (await db.query(
      'SELECT period, ref_id, marks, marked_at FROM obj_log ' +
      " WHERE kind = 'TASK' AND coalesce(owner_id, '') = '' " +
      ' AND ref_id = ANY($1) ' +
      /*
        Ordered so that losing the restriction above gives the same wrong
        answer every time rather than an intermittent one. A test that
        fails one run in three gets put down to flakiness and ignored.
      */
      " ORDER BY coalesce(owner_id, '')",
      [loose.map(function (t) { return t.objective_id; })]))
      .forEach(function (r) {
        looseMarks[r.period + '|' + r.ref_id] = r;
      });
  }

  let looseSlots = 0;
  let looseDone = 0;
  loose.forEach(function (t) {
    upto.forEach(function (p) {
      looseSlots += obj.objSlotCount(p, t.frequency);
      /*
        THROUGH THE ENGINE, not by counting Y's here. `marked` is what
        the card counts, and a second implementation of it in a test is
        a second thing that can be wrong - and wrong in a way that makes
        the test agree with itself rather than with the system.
      */
      const e = looseMarks[p + '|' + t.objective_id];
      looseDone += obj.objTaskState({ frequency: t.frequency },
                                    e ? e.marks : '', p, new Date(),
                                    e ? e.marked_at : {}).marked;
    });
  });

  chk('EVERY TICK THE CARD COUNTS IS AGAINST SOMEBODY IN THE TABLE, OR ' +
      'AGAINST NOBODY AT ALL',
      evT.done === evCard.ticked - looseDone,
      JSON.stringify({ table: evT.done, card: evCard.ticked,
                       nobody: looseDone }));

  /*
    AND THERE IS ACTUALLY ONE TO ALLOW FOR.

    Without this the assertion above is two equal numbers minus nought,
    which is what it was, and it passed for a year of sandboxes without
    once exercising the thing it is about. ZZE-004 exists to make the
    allowance real on every machine; if it ever reads nought again, the
    fixture has stopped reproducing the case and the assertion above has
    gone back to proving nothing.
  */
  chk('  and that allowance is a real figure, not nought',
      looseDone > 0, looseDone + ' tick(s) belong to nobody');

  chk('  and every square, bar the ones belonging to nobody',
      evT.slots === evCard.total - looseSlots,
      JSON.stringify({ table: evT.slots, card: evCard.total,
                       nobody: looseSlots, objectives: loose.length }));
  /*
    AND THE OBJECTIVES IT COUNTS ARE EVERY PERSON ON EVERY NON-KPI ROLE.

    NOT the card's `base`, which is deliberately a different figure: that
    counts an objective nobody is named on as one piece of work, and this
    table cannot - there is no person to put it against. Asserting the two
    are equal would have been asserting that the sandbox happens to have
    nobody un-named, which is a fact about the fixture.
  */
  const pairs = (await db.query(
    'SELECT count(*)::int AS n FROM obj_task_owner o ' +
    'JOIN obj_task t ON t.objective_id = o.objective_id ' +
    'WHERE t.kpi = false'))[0].n;
  chk('  and it counts every person on every role that is not a KPI',
      evT.roles === pairs, evT.roles + ' vs ' + pairs);

  /*
    AND THE TOTAL IS THE SUM OF THE ROWS, not a second walk over the
    tasks. A second walk is a second chance to filter them differently,
    and then the line under the table disagrees with the table.
  */
  const evSum = (evBoss.everyone.rows || []).reduce(function (a, p) {
    return { slots: a.slots + p.slots, done: a.done + p.done,
             roles: a.roles + p.roles };
  }, { slots: 0, done: 0, roles: 0 });
  chk('  and the total line is the sum of the rows in it',
      evSum.slots === evT.slots && evSum.done === evT.done &&
      evSum.roles === evT.roles,
      JSON.stringify(evSum) + ' vs ' + JSON.stringify(
        { slots: evT.slots, done: evT.done, roles: evT.roles }));

  /*
    FURTHEST BEHIND FIRST.

    Alphabetical would mean reading all thirty-six to find the one that
    matters, which is the only reason the table is opened.

    AND THE TIE-BREAK IS WHAT ACTUALLY ORDERS IT TODAY. Nobody is at
    anything but 0% yet, so sorting on the proportion decides nothing
    at all and every row would be in whatever order the query returned
    them. Under it: more roles first, because somebody carrying forty
    objectives at 0% is further behind than somebody carrying three,
    and then the ID, so that two people with the same load do not swap
    places between one reading and the next.

    So all three are checked, and the middle one is checked on the data
    as it is rather than on data where the first one has already
    settled the matter - which is the whole of the table's order on his
    machine.
  */
  const order = (evBoss.everyone.rows || []).map(function (p) {
    return { pct: p.pct, roles: p.roles, id: p.id };
  });
  let sorted = true, tied = 0;
  for (let i = 1; i < order.length; i++) {
    const a = order[i - 1], b = order[i];
    if (b.pct < a.pct) sorted = false;
    if (b.pct === a.pct) {
      tied += 1;
      if (b.roles > a.roles) sorted = false;
      if (b.roles === a.roles && b.id < a.id) sorted = false;
    }
  }
  chk('THE TABLE LEADS WITH WHOEVER IS FURTHEST BEHIND', sorted,
      JSON.stringify(order.slice(0, 8)));
  /*
    A list where no two people are level never exercises the tie-break,
    and a list where everybody is level never exercises the first key.
  */
  chk('  and there are people level with each other to order under it',
      tied > 0 && tied < order.length - 1,
      tied + ' tied pair(s) of ' + (order.length - 1));


  // =========================================================================
  console.log('');
  console.log('  Everybody\'s unique roles, one person at a time');
  // =========================================================================
  /*
    THE OVERALL TAB IS OTHER PEOPLE'S OWN TABS. An admin presses a face and
    has to see what that person sees: the same roles, the same colours, the
    same notes. So everything here is held against the person's own screen,
    asked for as that person, and not against a sum done again in a test.

    Evaline is given a daily role. In a month that is over she marked one
    square on its day and one after it and left the rest, and in this month
    she has marked today's, which is done without having closed: the one
    square that is in two of the four figures at once if it is counted
    carelessly.

    EVANDER HOLDS IT AS WELL AND HAS MARKED NOTHING ON IT. Evaline is the one
    who does the looking below, and what she did must not be on his card.
  */
  await db.query(
    `INSERT INTO obj_task
       (objective_id, objective_name, grp, area, kpi, frequency, owner, owner_mg)
     VALUES ('ZZE-005', 'Ev every day', 'FI', 'RMG', false, 'Daily',
             'Evaline', '')`);
  await db.query(
    `INSERT INTO obj_task_owner (objective_id, employee_id, in_rmg, in_mg)
     VALUES ('ZZE-005', $1, true, false), ('ZZE-005', $2, true, false)`,
    [EV[0], EV[1]]);
  const evEnd = function (slot) {
    return obj.objSlotEnd(PERIOD, 'Daily', slot); };
  const evAt = { 0: evEnd(0) - 3600000, 1: evEnd(1) + 86400000 };
  await db.query(
    `INSERT INTO obj_log (period, kind, ref_id, owner_id, marks, by_id, at,
                          marked_at, notes)
     VALUES ($1, 'TASK', 'ZZE-005', $2, 'YY', $2, now(), $3, $4)`,
    [PERIOD, EV[0], JSON.stringify(evAt), JSON.stringify({
      0: { t: 'WRX-on-the-day', by: EV[0], made: evAt[0], at: evAt[0], n: 1 },
      1: { t: 'WRX-a-day-late', by: EV[0], made: evAt[1], at: evAt[1], n: 1 }
    })]);
  const THIS = obj.objPeriodOf(new Date());
  const today = obj.objSlotsOpen(THIS, 'Daily', new Date()) - 1;
  if (today >= 0) {
    await db.query(
      `INSERT INTO obj_log (period, kind, ref_id, owner_id, marks, by_id, at,
                            marked_at)
       VALUES ($1, 'TASK', 'ZZE-005', $2, $3, $2, now(), $4)`,
      [THIS, EV[0], '.'.repeat(today) + 'Y',
       JSON.stringify({ [today]: Date.now() })]);
  }

  const ask = async function (path, id, role) {
    const r = await fetch(B + path, { headers: id ? asMe(id, role) : {} });
    return { status: r.status, body: await r.json().catch(function () {
      return {}; }) };
  };
  const cardOf = function (id, per) {
    return ask('/api/objectives/person/' + id + '?period=' + (per || PERIOD),
               EV[0], 'MASTER');
  };
  const ownTab = async function (id, per) {
    const own = await ask('/api/objectives?period=' + (per || PERIOD), id);
    const theirs = (await db.query(
      'SELECT objective_id FROM obj_task_owner WHERE employee_id = $1', [id]))
      .map(function (r) { return r.objective_id; });
    return own.body.tasks.list.filter(function (t) {
      return !t.kpi && theirs.indexOf(t.id) !== -1; });
  };
  /** The four figures, off the colours a person's own squares are drawn in. */
  const coloursOf = function (list) {
    const n = { done: 0, late: 0, missed: 0, pending: 0 };
    list.forEach(function (t) {
      String(t.states).split('').forEach(function (ch) {
        n[{ y: 'done', l: 'late', n: 'missed', '.': 'pending' }[ch]]++; });
    });
    return [list.length, n.done, n.late, n.missed, n.pending];
  };
  const figuresOf = function (p) {
    return p && [p.roles, p.onTime, p.late, p.notDone, p.upcoming]; };
  const overallOf = function (page, id) {
    return page.overall.rows.filter(function (p) { return p.id === id; })[0]; };

  const ovBoss = await screen(EV[0], 'MASTER');
  const ovPlain = await screen(EV[1]);
  chk('AN ORDINARY ACCOUNT IS SENT NOBODY ELSE\'S ROLES, NOT EVEN HIDDEN',
      ovPlain.overall === null && ovBoss.overall.rows.length > 1 &&
      JSON.stringify(ovPlain).indexOf('WRX-on-the-day') === -1,
      JSON.stringify(ovPlain.overall).slice(0, 120));
  const facesOf = function (page) {
    return page.overall.rows.map(function (p) { return p.id; }); };
  const faces = facesOf(ovBoss);
  chk('  and everybody who holds one is on it',
      equal(faces.slice().sort(),
            ovBoss.everyone.rows.map(function (p) { return p.id; }).sort()),
      faces.length + ' and ' + ovBoss.everyone.rows.length);

  /*
    BY MODULE, and by what the team says of somebody now. Evander is right
    after Evaline while everything about them is the same. A module that is
    before hers, a section that is, being the head of theirs or being on the
    printed chart puts him before her - which by name he never is.
  */
  const chartHas = (await require('./team-directory').moduleOrder())
    .filter(function (id) { return faces.indexOf(id) !== -1; });
  const evAfter = [];
  const evStands = async function () {
    const at = facesOf(await screen(EV[0], 'MASTER'));
    evAfter.push(at.length === faces.length &&
                 at.indexOf(EV[1]) - at.indexOf(EV[0]));
  };
  const evSet = function (id, what) {
    return db.query('UPDATE team SET ' + what + ' WHERE employee_id = $1',
                    [id]); };
  const asTheyWere = "module = 'FI', sub_department = NULL, " +
                     "is_head = false, heads_section = ''";
  for (const [hers, his] of [
      [asTheyWere, asTheyWere], [asTheyWere, "module = 'PP'"],
      [asTheyWere, 'is_head = true'],
      [asTheyWere, "heads_section = 'Unassigned'"],
      ["sub_department = 'Financial Applications'",
       "sub_department = 'Supply Chain Applications'"]]) {
    await evSet(EV[0], hers);
    await evSet(EV[1], his);
    await evStands();
    await evSet(EV[0], asTheyWere);
    await evSet(EV[1], asTheyWere);
  }
  await db.query('INSERT INTO roster (person_key, display_name, section) ' +
                 "VALUES ($1, 'Evander Thorne', 'Unassigned')", [EV_KEY]);
  await evStands();
  await db.query('DELETE FROM roster WHERE person_key = $1', [EV_KEY]);
  chk('ONE MODULE\'S PEOPLE ARE SIDE BY SIDE, in the order of the team chart',
      equal(faces, chartHas) && evAfter[0] === 1 &&
      evAfter.filter(function (n) { return n < 0; }).length === 5,
      evAfter.join(' ') + ' ' + JSON.stringify([faces, chartHas]).slice(0, 200));
  chk('  AND THE FOUR FIGURES OF EVERY ONE ADD UP TO THEIR MONTH',
      ovBoss.overall.rows.every(function (p) {
        return p.onTime + p.late + p.notDone + p.upcoming === p.slots &&
               p.roles > 0; }),
      JSON.stringify(ovBoss.overall.rows.filter(function (p) {
        return p.onTime + p.late + p.notDone + p.upcoming !== p.slots; })[0]));

  /*
    THE FIXTURE AND THE TWO BUSIEST PEOPLE ON RECORD. Asked twice more if
    they differ, because this is also run while people are working, and one
    of them may save a note between the two questions.
  */
  const busiest = ovBoss.overall.rows.slice().sort(function (a, b) {
    return b.roles - a.roles; }).slice(0, 2)
    .map(function (p) { return p.id; });
  const differ = [];
  for (const per of [PERIOD, THIS]) {
    for (const id of [EV[0], EV[1]].concat(busiest)) {
      let why = '';
      for (let go = 0; go < 3; go++) {
        const page = (await ask('/api/objectives?period=' + per, EV[0],
                                'MASTER')).body;
        const card = (await cardOf(id, per)).body;
        const own = await ownTab(id, per);
        const three3 = [coloursOf(own), figuresOf(overallOf(page, id)),
                        figuresOf(card.month)];
        const same = card.roles.length === own.length &&
          card.roles.every(function (t, i) {
            // Their own tab also names who else has the role.
            return equal(Object.assign({}, t, { mine: 0, others: 0 }),
                         Object.assign({}, own[i], { mine: 0, others: 0 })); });
        why = equal(three3[0], three3[1]) && equal(three3[0], three3[2]) &&
              same ? '' : per + ' ' + id + ' ' + JSON.stringify(three3) +
                          ' ' + same;
        if (!why) break;
      }
      if (why) differ.push(why);
    }
  }
  chk('A PERSON\'S RING AND CARD ARE WHAT THEY SEE ON THEIR OWN TAB',
      differ.length === 0, differ.join(' ; ').slice(0, 300));

  const evCardNow = (await cardOf(EV[0])).body;
  const evDaily = evCardNow.roles.filter(function (t) {
    return t.id === 'ZZE-005'; })[0];
  chk('  and one on the day and one late are both in it, or it proves little',
      evCardNow.month.onTime >= 1 && evCardNow.month.late >= 1 &&
      evDaily.states.slice(0, 2) === 'yl', JSON.stringify(evCardNow.month));
  chk('  with what was written on them, and who the card is about',
      evDaily.notes[0].t === 'WRX-on-the-day' &&
      evDaily.notes[1].t === 'WRX-a-day-late' &&
      evCardNow.person.name === 'Evaline Thorne' &&
      evCardNow.person.module === 'FI' && evCardNow.period === PERIOD,
      JSON.stringify([evDaily.notes, evCardNow.person]));
  chk('  AND NOTHING ON IT IS THE ADMIN\'S TO MARK, not even on their own',
      evCardNow.roles.length === 3 &&
      evCardNow.roles.every(function (t) { return t.mine === false; }),
      JSON.stringify(evCardNow.roles.map(function (t) { return t.mine; })));

  /*
    A MARK FROM BEFORE ANYBODY HAD THEIR OWN SQUARES sits on the shared row,
    and a person's own tab goes on showing it until they record something
    themselves. The card has to do the same, or the two disagree about work
    somebody did.
  */
  await db.query(
    `INSERT INTO obj_log (period, kind, ref_id, owner_id, marks, by_id, at)
     VALUES ($1, 'TASK', 'ZZE-002', '', 'Y', 'objective-test', now())`,
    [PERIOD]);
  const isMarked = function (list) {
    return list.filter(function (t) { return t.id === 'ZZE-002'; })[0].marked; };
  const oldOwn = isMarked(await ownTab(EV[0]));
  const oldCard = (await cardOf(EV[0])).body;
  const oldPage = await screen(EV[0], 'MASTER');
  const oldRing = overallOf(oldPage, EV[0]);
  await tick(EV[0], 'ZZE-002', 0, undefined, '.');
  const newOwn = isMarked(await ownTab(EV[0]));
  const newCard = (await cardOf(EV[0])).body;
  chk('A MARK FROM BEFORE PEOPLE HAD THEIR OWN SQUARES IS ON THE CARD TOO',
      oldOwn === 1 && isMarked(oldCard.roles) === 1 &&
      oldRing.onTime === oldCard.month.onTime &&
      oldCard.month.onTime === evCardNow.month.onTime + 1,
      JSON.stringify([oldOwn, oldCard.month, evCardNow.month]));
  chk('  until they record their own, and then neither shows it',
      newOwn === 0 && isMarked(newCard.roles) === 0 &&
      newCard.month.onTime === evCardNow.month.onTime,
      JSON.stringify([newOwn, newCard.month]));
  chk('  AND NO FACE MOVES WHEN SOMEBODY\'S FIGURES DO',
      oldRing.onTime !== overallOf(ovBoss, EV[0]).onTime &&
      equal(facesOf(oldPage), faces),
      JSON.stringify([faces, facesOf(oldPage)]).slice(0, 300));

  /* ---- who may ask ---- */
  const asPlain = await ask('/api/objectives/person/' + EV[0], EV[1]);
  const asSelf = await ask('/api/objectives/person/' + EV[1], EV[1]);
  const asNobody = await ask('/api/objectives/person/' + EV[0], '');
  chk('ONLY AN ADMIN CAN OPEN SOMEBODY\'S CARD, whoever it is of',
      asPlain.status === 403 && asSelf.status === 403 &&
      asNobody.status === 401 && !asPlain.body.roles && !asSelf.body.roles,
      [asPlain.status, asSelf.status, asNobody.status].join(' '));
  const noRoles = await cardOf(EV[2]);
  const ovUnknown = await cardOf('20995399');
  chk('  somebody with no unique role has an empty one, and nobody has none',
      noRoles.status === 200 && noRoles.body.month === null &&
      noRoles.body.roles.length === 0 && ovUnknown.status === 404 &&
      /Nobody in the team directory/.test(ovUnknown.body.error || ''),
      noRoles.status + ' ' + ovUnknown.status + ' ' + ovUnknown.body.error);

  /*
    THE DEPARTMENT'S FIGURES DO NOT DEPEND ON WHO IS LOOKING. Everly has a
    row on ZZE-004 from when she was named on it. Laid over the shared one it
    took a tick off the department for her and for nobody else, which nobody
    could see while only admins were sent these figures.
  */
  const evStale = await screen(EV[2]);
  const evFresh = await screen(EV[1]);
  chk('SOMEBODY TAKEN OFF A ROLE READS THE SAME DEPARTMENT AS EVERYBODY ELSE',
      equal(evStale.progressAll, evFresh.progressAll) &&
      equal(evStale.everyone, evFresh.everyone),
      JSON.stringify([evStale.progressAll.tasks.overall,
                      evFresh.progressAll.tasks.overall]));

  /* ---- and how the page knows to ask again ---- */
  const stampNow = async function () {
    return (await ask('/api/objectives/stamp', EV[1])).body.stamp; };
  let still = false;
  for (let go = 0; go < 5 && !still; go++) {
    const page = await screen(EV[1]);
    still = Boolean(page.stamp) && page.stamp === await stampNow() &&
            page.stamp === (await cardOf(EV[0])).body.stamp;
  }
  chk('NOTHING RECORDED IS THE SAME STAMP, however often it is asked', still,
      await stampNow());
  const stampA = await stampNow();
  await tick(EV[1], 'ZZE-001', 0);
  const stampB = await stampNow();
  await tick(EV[1], 'ZZE-001', 0, undefined, '.');
  const stampC = await stampNow();
  chk('  AND A NOTE SAVED OR TAKEN AWAY IS A NEW ONE',
      stampA !== stampB && stampB !== stampC && stampA !== stampC,
      [stampA, stampB, stampC].join('  '));
  /*
    AND SO IS TOMORROW. Nobody has to do anything for a day to go red, so a
    page left open over midnight has to be told as well.
  */
  const d0 = new Date();
  chk('  and it is another one tomorrow, when today is no longer open',
      stampA.split('|')[0] === [d0.getFullYear(), d0.getMonth() + 1,
                                d0.getDate()].join('-'), stampA);
  await db.query("DELETE FROM obj_log WHERE ref_id = 'ZZE-004' " +
                 "AND owner_id = $1", [EV[2]]);
  const stampD = await stampNow();
  chk('  and so is a mark that has gone with its objective',
      stampD !== stampC, stampC + '  ' + stampD);
  await db.query('DELETE FROM obj_task_owner WHERE objective_id = $1',
                 ['ZZE-005']);
  chk('  and so is somebody taken off a role', await stampNow() !== stampD,
      stampD);

  /*
    A MONTH'S WORKING DAYS ARE WORKED OUT ONCE AND REMEMBERED, which is most
    of what this page used to spend its time on. What is handed out is a copy:
    one caller sorting or emptying its own must not empty everybody's.
  */
  const wiped = [1, 2, 3].map(function () {
    const days = obj.objWorkingDays('2019-02');    // nobody has asked for it
    return days.splice(0).length;
  });
  chk('A MONTH THAT HAS BEEN WORKED OUT ONCE CANNOT BE SPOILT BY WHO READ IT',
      wiped[0] > 15 && equal(wiped, [wiped[0], wiped[0], wiped[0]]),
      wiped.join(' then '));
  chk('  and it is not for somebody who has not signed in',
      (await ask('/api/objectives/stamp', '')).status === 401);

  await wipeEv();


  // =========================================================================
  console.log('');
  console.log('  Correcting how an objective is counted');
  // =========================================================================
  /*
    A milestone imported from the workbook had its count type, target and
    per read off its own English, because the sheet has no column for any
    of them. A wrong reading is a wrong percentage for six months, and
    until this route existed the only way to put one right was in the
    database by hand.
  */
  const CT = ['20995401'];
  await db.query("DELETE FROM obj_plan WHERE milestone_id LIKE 'ZZC-%'");
  await db.query('DELETE FROM team WHERE employee_id = ANY($1)', [CT]);
  await db.query(
    `INSERT INTO team (employee_id, full_name, module, is_active)
     VALUES ($1, 'Cordelia Vance', 'FI', true)`, CT);
  await db.query(
    `INSERT INTO obj_plan (milestone_id, row_id, category, weight, objective,
                           milestone, count_type, target, per, owner, auto_source)
     VALUES ('ZZC-001', 'ZZC-R01', 'Zed counting', 10, 'o',
             'Zed count this one', 'NUMBER', 7, 'MONTH', '', '')`);

  const counting = async function (body, id, role) {
    const r = await fetch(B + '/api/objectives/milestone/counting', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' },
                             asMe(id || CT[0], role || 'MASTER')),
      body: JSON.stringify(body)
    });
    return { status: r.status, body: await r.json() };
  };

  const notMine = await counting({ id: 'ZZC-001', countType: 'PERCENT',
                                   target: 90, per: 'MONTH' }, CT[0], 'USER');
  chk('AN ORDINARY ACCOUNT CANNOT CHANGE HOW AN OBJECTIVE IS COUNTED',
      notMine.status === 403, notMine.status + ' ' +
      JSON.stringify(notMine.body).slice(0, 70));

  const badType = await counting({ id: 'ZZC-001', countType: 'SOMEHOW',
                                   target: 2, per: 'MONTH' });
  chk('  a count type that is not one of the three is refused',
      badType.status === 400 && /number, a percentage/.test(badType.body.error),
      badType.status + ' ' + badType.body.error);

  const badPer = await counting({ id: 'ZZC-001', countType: 'NUMBER',
                                  target: 2, per: 'FORTNIGHT' });
  chk('  and so is a period that is not one of the three',
      badPer.status === 400, badPer.status + ' ' + badPer.body.error);

  const noSuch = await counting({ id: 'ZZC-999', countType: 'NUMBER',
                                  target: 2, per: 'MONTH' });
  chk('  and an objective that is not there is 404, not a silent no-op',
      noSuch.status === 404, noSuch.status + ' ' +
      JSON.stringify(noSuch.body).slice(0, 60));

  /*
    DONE IS OUT OF ONE AND A PERCENTAGE IS OUT OF A HUNDRED, the same two
    rules the add form is held to. Taking the caller's word for it would
    let somebody save a done-or-not milestone with a target of seven,
    which then scores for ever at a seventh.
  */
  const asDone = await counting({ id: 'ZZC-001', countType: 'DONE',
                                  target: 7, per: 'MONTH' });
  chk('DONE OR NOT DONE IS ALWAYS OUT OF ONE',
      asDone.status === 200 && asDone.body.now.target === 1,
      JSON.stringify(asDone.body.now));

  const asPc = await counting({ id: 'ZZC-001', countType: 'PERCENT',
                                target: '', per: 'QUARTER' });
  chk('  and a percentage with no target is out of a hundred',
      asPc.status === 200 && asPc.body.now.target === 100,
      JSON.stringify(asPc.body.now));

  const asNum = await counting({ id: 'ZZC-001', countType: 'NUMBER',
                                 target: 3, per: 'PERIOD' });
  chk('A CORRECTION IS WRITTEN, AND SAYS WHAT IT REPLACED',
      asNum.status === 200 && asNum.body.was.target === 100 &&
      asNum.body.was.per === 'QUARTER',
      JSON.stringify(asNum.body));

  const ctNow = await db.query(
    "SELECT count_type, target, per, milestone FROM obj_plan " +
    "WHERE milestone_id = 'ZZC-001'");
  chk('  and the milestone itself is not reworded by it',
      ctNow[0].count_type === 'NUMBER' && Number(ctNow[0].target) === 3 &&
      ctNow[0].per === 'PERIOD' &&
      ctNow[0].milestone === 'Zed count this one',
      JSON.stringify(ctNow[0]));

  /*
    AN OBJECTIVE WITH SEVERAL MILESTONES HAS ONE WAY OF BEING COUNTED, so
    the answer goes to every one of them. Written to the first alone they
    would disagree again, and it would go straight back to done or not done.
  */
  await db.query(
    `INSERT INTO obj_plan (milestone_id, row_id, category, weight, objective,
                           milestone, count_type, target, per, owner, auto_source)
     VALUES ('ZZC-002', 'ZZC-R02', 'Zed counting', 5, 'Zed pair of lines.',
             '1. Zed line one', 'NUMBER', 2, 'MONTH', '', ''),
            ('ZZC-003', 'ZZC-R02', 'Zed counting', 5, 'Zed pair of lines.',
             '2. Zed line two', 'PERCENT', 100, 'MONTH', '', '')`);
  const asPair = await counting({ id: 'ZZC-003', countType: 'NUMBER',
                                  target: 4, per: 'PERIOD' });
  const pairNow = await db.query(
    "SELECT count_type, target::float AS target, per FROM obj_plan " +
    "WHERE row_id = 'ZZC-R02' ORDER BY milestone_id");
  chk('ONE WITH SEVERAL MILESTONES IS CORRECTED AS ONE',
      asPair.status === 200 && asPair.body.id === 'ZZC-002' &&
      asPair.body.was.countType === 'DONE' && pairNow.length === 2 &&
      pairNow.every(function (r) {
        return r.count_type === 'NUMBER' && r.target === 4 &&
               r.per === 'PERIOD'; }),
      JSON.stringify([asPair.body, pairNow]).slice(0, 220));

  /* ---- and a line added under it by hand is counted that way too ---- */
  const addLine = async function (body) {
    const r = await fetch(B + '/api/objectives/milestone', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' },
                             asMe(CT[0], 'MASTER')),
      body: JSON.stringify(body)
    });
    const b = await r.json();
    const row = b.id ? (await db.query(
      "SELECT count_type, target::float AS target, per FROM obj_plan " +
      "WHERE milestone_id = $1", [b.id]))[0] : null;
    return { status: r.status, body: b, row: row };
  };
  const third = await addLine({ rowId: 'ZZC-R02', objective: 'Zed pair of lines.',
    milestone: '3. Zed line three', countType: 'PERCENT', target: 100,
    per: 'MONTH' });
  const apartOne = await addLine({ rowId: 'ZZC-R02', objective: 'Zed another.',
    milestone: 'Zed line of its own', countType: 'PERCENT', target: 80,
    per: 'MONTH' });
  chk('  AND SO IS A LINE ADDED UNDER IT, while a new objective keeps its own',
      third.status === 200 && third.row.count_type === 'NUMBER' &&
      third.row.target === 4 && third.row.per === 'PERIOD' &&
      apartOne.row.count_type === 'PERCENT' && apartOne.row.target === 80,
      JSON.stringify([third, apartOne]).slice(0, 240));

  await db.query("DELETE FROM obj_plan WHERE milestone_id LIKE 'ZZC-%' " +
                 "OR row_id = 'ZZC-R02'");
  await db.query('DELETE FROM team WHERE employee_id = ANY($1)', [CT]);


  // =========================================================================
  console.log('');
  console.log('  Who may keep the SMART objectives up to date');
  // =========================================================================
  /*
    EVERYBODY, AND ONLY WITH A NOTE. They are the whole department's, so any
    login may record a month - and a month is one entry: the note is what
    marks it, and its figure is saved with it.

    The plan itself is still the admins': which milestones there are, how
    each is counted, and the workbook. So the same person is asked for
    both halves.
  */
  const KEEPS = ['20995402', '20995403'];
  const KEEPS_ON = 'ZZK-001';
  const wipeKeeps = async function () {
    await db.query("DELETE FROM obj_log  WHERE ref_id LIKE 'ZZK-%'");
    await db.query("DELETE FROM obj_plan WHERE milestone_id LIKE 'ZZK-%'");
    await db.query('DELETE FROM team WHERE employee_id = ANY($1)', [KEEPS]);
  };
  await wipeKeeps();
  /* the first is on the organogram and heads nothing; the second has a
     login and is not in the directory at all */
  await db.query(
    `INSERT INTO team (employee_id, full_name, module, is_head, is_active)
     VALUES ($1, 'Zed Keeper', 'FI', false, true)`, [KEEPS[0]]);
  await db.query(
    `INSERT INTO obj_plan (milestone_id, row_id, category, weight, objective,
                           milestone, count_type, target, per, owner, auto_source)
     VALUES ('ZZK-001', 'ZZK-R01', 'Zed keeping', 10, 'o', 'Zed keep this one',
             'NUMBER', 7, 'MONTH', '', ''),
            ('ZZK-002', 'ZZK-R01', 'Zed keeping', 10, 'p', 'Zed add these up',
             'NUMBER', 5, 'PERIOD', '', ''),
            ('ZZK-003', 'ZZK-R01', 'Zed keeping', 10, 'q', 'Zed per cent of it',
             'PERCENT', 90, 'MONTH', '', ''),
            ('ZZK-004', 'ZZK-R01', 'Zed keeping', 10, 'r', 'Zed done or not',
             'DONE', 1, 'MONTH', '', ''),
            ('ZZK-005', 'ZZK-R01', 'Zed keeping', 10, 's', 'Zed counted here',
             'NUMBER', 96, 'MONTH', '', 'UNIQUE_ROLES')`);

  /* one month that has gone by, and the one that is still running */
  const KM = obj.objPeriods();
  const keepMonth = KM[0];
  const openMonth = obj.objPeriodOf(new Date());
  const keepPost = async function (path, body, id) {
    const r = await fetch(B + path, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' },
                             id ? asMe(id, 'USER') : {}),
      body: JSON.stringify(Object.assign({ period: keepMonth }, body))
    });
    return { status: r.status, body: await r.json().catch(function () {
      return {}; }) };
  };
  const keepNote = function (body, id) {
    return keepPost('/api/objectives/note',
      Object.assign({ kind: 'PLAN', ref_id: KEEPS_ON, slot: 0 }, body), id);
  };
  const keptRow = async function (ref, period) {
    return (await db.query(
      "SELECT marks, value::float AS value, notes->'0'->>'t' AS said, " +
      "       notes->'0'->>'at' AS said_at, marked_at, " +
      "       by_id, by_name, history " +
      "  FROM obj_log WHERE kind = 'PLAN' AND ref_id = $1 AND period = $2",
      [ref || KEEPS_ON, period || keepMonth]))[0] || {};
  };
  const PRESSES = [
    ['/api/objectives/tick-milestone', { milestone_id: KEEPS_ON, mark: 'Y' }],
    ['/api/objectives/record-milestone', { milestone_id: KEEPS_ON, value: 3 }]];

  const noOne = [(await keepNote({ note: 'Zed nobody' })).status];
  for (let i = 0; i < PRESSES.length; i++) {
    noOne.push((await keepPost(PRESSES[i][0], PRESSES[i][1])).status);
  }
  chk('NOT SIGNED IN IS STILL NOT ALLOWED',
      noOne.join() === '401,401,401', noOne.join());

  /*
    A PRESS IS NOT AN ENTRY. A page left open from before still calls the
    two routes that marked a month and typed its figure with nothing
    written, so they answer - with what to do instead.
  */
  const pressed = [];
  for (let i = 0; i < PRESSES.length; i++) {
    pressed.push(await keepPost(PRESSES[i][0], PRESSES[i][1], KEEPS[0]));
  }
  const bareNote = await keepNote({ note: '   ', value: 3 }, KEEPS[0]);
  chk('A SMART MONTH CANNOT BE MARKED WITHOUT A NOTE',
      pressed.every(function (r) {
        return r.status === 400 && /Ctrl\+F5/.test(r.body.error); }) &&
      bareNote.status === 400 && /Write the note first/.test(bareNote.body.error) &&
      (await keptRow()).marks === undefined,
      pressed.map(function (r) { return r.status; }).join() + ',' +
      bareNote.status + ' ' + bareNote.body.error);

  /* Marked with nothing written, from before a note was needed. */
  await db.query(
    "INSERT INTO obj_log (period, kind, ref_id, owner_id, marks, value, " +
    "  by_name, by_id, at, marked_at) SELECT period, 'PLAN', ref, '', 'Y', 2, " +
    "  'Zed', '', now(), '{\"0\": 1}' FROM (SELECT $1::text AS period, " +
    "  $2::text AS ref) x", [keepMonth, KEEPS_ON]);
  const bareSave = await keepNote({ note: '', seen: 0 }, KEEPS[0]);
  const stillOn = await keptRow();
  const offIt = await keepNote({ note: '', seen: 0, remove: true }, KEEPS[0]);
  const nowOff = await keptRow();
  const offTwice = await keepNote({ note: '', seen: 0, remove: true }, KEEPS[0]);
  chk('A MARK WITHOUT A NOTE STAYS ON AN EMPTY SAVE, AND COMES OFF WHEN ASKED',
      bareSave.status === 400 && stillOn.marks === 'Y' &&
      offIt.status === 200 && nowOff.marks !== 'Y' && nowOff.value === null &&
      offTwice.status === 400,
      JSON.stringify([bareSave.status, offIt, nowOff, offTwice.status]));
  await db.query("DELETE FROM obj_log WHERE kind = 'PLAN' AND period = $1 " +
                 'AND ref_id = $2', [keepMonth, KEEPS_ON]);

  const didOne = await keepNote({ note: 'Zed looked at it', value: 3, seen: 0 },
                                KEEPS[0]);
  const rowOne = await keptRow();
  chk('ANY LOGIN MAY RECORD ONE, AND ONE SAVE IS THE NOTE, FIGURE AND MARK',
      didOne.status === 200 && rowOne.marks === 'Y' && rowOne.value === 3 &&
      rowOne.said === 'Zed looked at it' &&
      rowOne.by_id === KEEPS[0] && rowOne.by_name === 'Zed Keeper',
      didOne.status + ' ' + JSON.stringify(rowOne).slice(0, 160));

  const didNow = await keepNote({ note: 'Zed in time', period: openMonth },
                                KEEPS[0]);
  chk('  GREEN WHILE THE MONTH IS RUNNING, YELLOW ONCE IT HAS CLOSED',
      didOne.body.state === 'late' && didNow.body.state === 'done' &&
      didNow.body.at === Number((await keptRow(KEEPS_ON, openMonth))
        .marked_at['0']),
      didOne.body.state + ' and ' + didNow.body.state);

  /*
    WHAT ANYBODY MAY CHANGE HAS TO SAY WHO CHANGED IT. Two people on one
    month is the ordinary case now, and the second must not be able to
    make the first disappear - not from the record, and not by saving over
    a note they never saw.
  */
  const unseen = await keepNote({ note: 'Zed over the top', value: 5, seen: 0 },
                                KEEPS[1]);
  chk('SAVING OVER A NOTE YOU HAVE NOT SEEN IS REFUSED, AND HANDS IT TO YOU',
      unseen.status === 409 && unseen.body.note.t === 'Zed looked at it' &&
      /Zed Keeper has written here/.test(unseen.body.error) &&
      (await keptRow()).said === 'Zed looked at it' &&
      (await keptRow()).value === 3,
      unseen.status + ' ' + JSON.stringify(unseen.body).slice(0, 160));

  const rowTwoSaid = await keepNote({ note: 'Zed looked, and again', value: 5,
                                      seen: Number(rowOne.said_at) }, KEEPS[1]);
  const rowTwo = await keptRow();
  const wasThere = (rowTwo.history || [])[0] || {};
  chk('  SOMEBODY NOT IN THE DIRECTORY MAY TOO, AND WHAT WAS THERE IS KEPT',
      rowTwoSaid.status === 200 && rowTwo.value === 5 &&
      rowTwo.by_id === KEEPS[1] && rowTwo.said === 'Zed looked, and again' &&
      wasThere.value === 3 && wasThere.byId === KEEPS[0] &&
      wasThere.noteWas === 'Zed looked at it' && rowTwo.marks === 'Y',
      rowTwoSaid.status + ' ' + JSON.stringify([rowTwo.value, rowTwo.by_id,
                                                wasThere]));

  const outOfDate = await keepNote({ note: 'Zed from the old one', value: 1,
                                     seen: Number(rowOne.said_at) }, KEEPS[0]);
  chk('  AND ONE CHANGED SINCE YOU OPENED IT IS NOT SAVED OVER EITHER',
      outOfDate.status === 409 &&
      outOfDate.body.note.t === 'Zed looked, and again' &&
      (await keptRow()).value === 5,
      outOfDate.status + ' ' + JSON.stringify(outOfDate.body).slice(0, 160));

  const tookNote = await keepNote({ note: '', seen: Number(rowTwo.said_at) },
                              KEEPS[0]);
  const rowGone = await keptRow();
  chk('TAKING THE NOTE AWAY TAKES THE MARK AND THE FIGURE WITH IT',
      tookNote.status === 200 && tookNote.body.state === 'missed' &&
      tookNote.body.note === null && rowGone.marks === obj.OBJ_PENDING &&
      rowGone.value === null && !rowGone.said &&
      equal(rowGone.marked_at, {}),
      tookNote.status + ' ' + tookNote.body.state + ' ' +
      JSON.stringify(rowGone).slice(0, 120));
  chk('  and says so in the timeline rather than forgetting it',
      rowGone.history.length === 2 &&
      rowGone.history[0].noteWas === 'Zed looked, and again' &&
      rowGone.history[0].value === 5,
      JSON.stringify(rowGone.history).slice(0, 160));

  /*
    A MONTH MARKED BEFORE NOTES WERE ASKED FOR STAYS MARKED. Somebody who
    opens it to look and presses Save has written nothing and changed
    nothing.
  */
  await db.query(
    "INSERT INTO obj_log (period, kind, ref_id, marks, value, at) " +
    "VALUES ($1, 'PLAN', 'ZZK-004', 'Y', NULL, now())", [keepMonth]);
  const looked = await keepNote({ ref_id: 'ZZK-004', note: '' }, KEEPS[0]);
  chk('  ONE MARKED BEFORE THIS IS NOT CLEARED BY SAVING NOTHING',
      looked.status === 400 && (await keptRow('ZZK-004')).marks === 'Y',
      looked.status + ' ' + (await keptRow('ZZK-004')).marks);

  /* ---- the figure: whose own it is, and what it may be ---- */
  const addUp = [await keepNote({ ref_id: 'ZZK-002', note: 'Zed three', value: 3 },
                                KEEPS[0]),
                 await keepNote({ ref_id: 'ZZK-002', note: 'Zed one', value: 1,
                                  period: KM[1] }, KEEPS[0])];
  const summed = entryOf(await screen(KEEPS[0], 'USER'), 'ZZK-002') || {};
  chk('A FIGURE ADDED UP OVER THE PERIOD IS SENT WITH EACH MONTH\'S OWN',
      addUp[0].status === 200 && addUp[1].status === 200 &&
      PERIOD === KM[1] && summed.value === 4 &&
      equal(summed.months.map(function (x) { return x.value; }).slice(0, 2),
            [3, 1]),
      'the total ' + summed.value + ', the months ' +
      JSON.stringify((summed.months || []).map(function (x) { return x.value; })));

  const tryFigures = [
    ['ZZK-001', -1, 400], ['ZZK-001', 'lots', 400], ['ZZK-003', 101, 400],
    ['ZZK-003', 100, 200], ['ZZK-004', 1, 400], ['ZZK-005', 40, 400],
    ['ZZK-001', 0, 200]];
  const figuresSaid = [];
  for (let i = 0; i < tryFigures.length; i++) {
    figuresSaid.push((await keepNote({ ref_id: tryFigures[i][0], period: KM[1],
      note: 'Zed figure', value: tryFigures[i][1] }, KEEPS[0])).status);
  }
  chk('  one that makes no sense, or has no place here, is refused',
      figuresSaid.join() === tryFigures.map(function (f) { return f[2]; }).join(),
      figuresSaid.join());
  chk('  AND A NOUGHT IS A FIGURE, not nothing said',
      (await keptRow('ZZK-001', KM[1])).value === 0,
      JSON.stringify((await keptRow('ZZK-001', KM[1])).value));

  const byPortal = await keepNote({ ref_id: 'ZZK-005', note: 'Zed about it' },
                                 KEEPS[0]);
  const countedRow = await keptRow('ZZK-005');
  chk('ONE THE PORTAL COUNTS TAKES A NOTE AND IS NOT MARKED BY IT',
      byPortal.status === 200 && byPortal.body.state === undefined &&
      countedRow.said === 'Zed about it' && !countedRow.marks &&
      countedRow.value === null,
      byPortal.status + ' ' + JSON.stringify(countedRow).slice(0, 120));

  const nowhere = await keepNote({ ref_id: 'ZZK-404', note: 'Zed' }, KEEPS[0]);
  chk('  and one that has gone from the plan says to load the page again',
      nowhere.status === 404 && /Ctrl\+F5/.test(nowhere.body.error),
      nowhere.status + ' ' + nowhere.body.error);

  /* the page that was open before this asks me.planner, and nothing newer does */
  const sees = await (await fetch(B + '/api/objectives',
    { headers: asMe(KEEPS[0], 'USER') })).json();
  chk('  a page left open from before is not locked out',
      sees.me && sees.me.planner === true && sees.me.admin === false,
      JSON.stringify(sees.me).slice(0, 120));

  const planHalf = [
    ['/api/objectives/milestone',
      { rowId: 'ZZK-R01', milestone: 'Zed not theirs to add', objective: 'o',
        countType: 'NUMBER', target: 1, per: 'MONTH' }],
    ['/api/objectives/milestone/counting',
      { id: KEEPS_ON, countType: 'NUMBER', target: 1, per: 'MONTH' }],
    ['/api/objectives/book/look', {}], ['/api/objectives/book/adopt', {}],
    ['/api/objectives/book/name', {}], ['/api/objectives/book/confirm', {}]];
  const kept403 = [];
  for (let i = 0; i < planHalf.length; i++) {
    kept403.push((await keepPost(planHalf[i][0], planHalf[i][1], KEEPS[0])).status);
  }
  const keepPlan = await db.query(
    "SELECT target::float AS target FROM obj_plan WHERE row_id = 'ZZK-R01' " +
    'ORDER BY milestone_id');
  chk('THE PLAN ITSELF IS STILL THE ADMINS\' - adding, counting, the workbook',
      kept403.join() === '403,403,403,403,403,403' &&
      keepPlan.length === 5 && keepPlan[0].target === 7,
      kept403.join() + ' ' + JSON.stringify(keepPlan));
  await wipeKeeps();


  // =========================================================================
  console.log('');
  console.log('  Where each SMART objective gets its figure');
  // =========================================================================
  /*
    THIRTEEN OBJECTIVES, EACH KNOWN BY ITS OWN WORDS, because its words are
    all that an upload keeps. These are not the sheet's: they are invented
    round the few the table looks for, with other figures in them, so that a
    target written down instead of read would show.
  */
  const con = require('./objective-connect');
  const kpiRead = require('./kpi-read');
  const SAID = [
    '1. Monitor 40 SAP processes and hold 98.5% SLA, zed.',
    '2. Complete at least 3 RCA(Root Cause)/preventive actions, zed.',
    '3. Complete 100% monthly closing monitoring, zed.',
    '4. Conduct 1 service performance review every month, zed.',
    'Complete 100% of zed project milestones on time.',
    '1. Conduct at least 1 knowledge-sharing session, zed.',
    '2. Complete/update at least 4 documents per month, zed.',
    '3. Complete one team initiative each month, zed.',
    'Promote TVL culture, zed.',
    "The 'Go-to-Market' strategy, zed.",
    '1. Maintain 100% compliance with governance requirements, zed.',
    '2. Ensure 100% of critical issues have a plan, zed.',
    '1. Conduct monthly coordination meetings, zed.'];
  const cPlan = function (said) {
    return { leadOf: {}, rows: said.map(function (w, i) {
      return { rowId: 'C' + i, category: 'Zed', weight: 1, milestones: [
        zm('C-' + (i + 1), Object.assign({ target: 7, per: 'QUARTER',
          objective: w, milestone: w }, typeof w === 'string' ? {} : w))] };
    }) };
  };
  const cAll = function (plan) {
    return [].concat.apply([], plan.rows.map(function (r) {
      return r.milestones; }))
      .sort(function (a, b) { return a.no - b.no; });
  };
  const cRead = function (said) { return cAll(con.connect(cPlan(said))); };

  const c13 = cRead(SAID.slice().reverse());
  chk('THE THIRTEEN ARE NUMBERED IN THEIR OWN ORDER, whatever the sheet\'s is',
      equal(c13.map(function (m) { return m.objective; }), SAID) &&
      c13.map(function (m) { return m.no; }).join() ===
        '1,2,3,4,5,6,7,8,9,10,11,12,13',
      c13.map(function (m) { return m.no + ' ' + m.id; }).join(', '));
  const cHow = c13.map(function (m) {
    return [m.auto || 'typed', m.countType, m.target, m.per, m.every,
            m.settled ? 'settled' : 'open'].join(' ');
  });
  chk('EACH ONE IS COUNTED FROM WHERE IT WAS SAID IT SHOULD BE',
      equal(cHow, [
        'UNIQUE_ROLES PERCENT 98.5 MONTH 1 settled',
        'RCA NUMBER 3 MONTH 1 settled',
        'CLOSING PERCENT 100 MONTH 1 settled',
        'KPI PERCENT 99.5 MONTH 1 settled',
        'PROJECT PERCENT 100 MONTH 6 settled',
        'typed DONE 1 MONTH 6 settled',
        'LEARN NUMBER 4 MONTH 1 settled',
        'ASSIGNMENT PERCENT 100 MONTH 6 settled',
        'typed DONE 1 MONTH 3 settled',
        'typed DONE 1 MONTH 6 settled',
        'typed NUMBER 7 QUARTER 1 open',
        'typed DONE 1 MONTH 6 settled',
        'CROSS PERCENT 100 MONTH 6 settled']),
      cHow.join(' | '));
  chk('  THE TWO THAT WERE RENAMED SAY THEIR NEW NAMES',
      c13[7].milestone ===
        'Complete 100% of Assignment milestones on time (If any).' &&
      c13[12].milestone === 'Establish regular coordination meetings with ' +
        'other TVL departments as needed.',
      c13[7].milestone + ' | ' + c13[12].milestone);
  chk('  and the rest say the sheet\'s, without the number it had in its cell',
      c13.every(function (m, i) {
        return i === 7 || i === 12 ||
               m.milestone === SAID[i].replace(/^\d\. /, ''); }) &&
      cRead(['2.5 zed hours a month'])[0].milestone === '2.5 zed hours a month',
      c13.map(function (m) { return m.milestone.slice(0, 14); }).join(' | '));
  const cNew = cRead(['2. Complete 90% of Assignment milestones, zed.',
                      'Establish regular coordination meetings, zed.']);
  chk('  once a workbook has a name of its own for them, that is the name',
      cNew[0].milestone === 'Complete 90% of Assignment milestones, zed.' &&
      cNew[1].milestone === 'Establish regular coordination meetings, zed.' &&
      cNew[0].every === 6 && cNew[1].every === 6 && cNew[0].settled,
      JSON.stringify(cNew.map(function (m) { return m.milestone; })));
  chk('  CAPITALS, CURLED QUOTES AND SPACES DO NOT LOSE ONE',
      cRead(['  THE \u2018GO-TO-MARKET\u2019   STRATEGY zed'])[0].every === 6);

  const inOwnCell = function (cell) {
    return cRead([{ milestone: 'Zed hold 2 sessions', objective: cell }])[0]; };
  chk('  one known by its Objective cell is known by that, if it is its own',
      inOwnCell('4. Promote TVL culture, zed.').every === 3 &&
      inOwnCell('1. Promote TVL culture, zed. 2. Zed keep to it.').every === 1);

  const cOther = cRead(['Zed of its own', 'Promote TVL culture, zed.',
                        'Promote TVL culture again, zed.']);
  chk('ONE THE TABLE DOES NOT KNOW COMES AFTER, COUNTED AS IT ALWAYS WAS',
      equal(cOther.map(function (m) { return [m.id, m.no, m.every, m.settled]; }),
            [['C-2', 1, 3, true], ['C-1', 2, 1, false], ['C-3', 3, 1, false]]) &&
      cOther[1].countType === 'NUMBER' && cOther[1].target === 7,
      JSON.stringify(cOther.map(function (m) {
        return [m.id, m.no, m.every, m.settled]; })));
  chk('  and so is a second line that says what one of them says',
      cOther[2].countType === 'NUMBER' && cOther[2].target === 7,
      cOther[2].countType);
  chk('  a source nobody reads is one that is typed, and the roles are read',
      cRead([{ milestone: 'Zed a', objective: 'Zed a',
               auto: 'KNOWLEDGE' }])[0].auto === '' &&
      cRead([{ milestone: 'Zed a', objective: 'Zed a',
               auto: 'UNIQUE_ROLES' }])[0].auto === 'UNIQUE_ROLES');
  chk('  IT KNOWS WHICH OF THE SHEET\'S LINES THE PORTAL COUNTS',
      equal(SAID.filter(function (w) { return con.isCounted({ milestone: w }); }),
            [SAID[0], SAID[1], SAID[2], SAID[3], SAID[4], SAID[6], SAID[7],
             SAID[12]]) &&
      !con.isCounted({ milestone: 'Zed of its own', objective: 'Zed' }));
  const cHanded = cPlan(SAID);
  const cHandedWas = JSON.stringify(cHanded);
  con.connect(cHanded);
  chk('  and nothing of it is written on the plan it was handed',
      JSON.stringify(cHanded) === cHandedWas);

  /* ---- one entry, and the months it covers ---- */
  const P6 = ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03'];
  const cSpans = function (every, periods) {
    return con.spans({ every: every }, periods || P6)
      .map(function (s) { return s.length; }).join(); };
  chk('AN ENTRY COVERS ONE MONTH, THREE, OR ALL SIX',
      cSpans(1) === '1,1,1,1,1,1' && cSpans(3) === '3,3' && cSpans(6) === '6' &&
      cSpans(3, P6.slice(0, 5)) === '3,2',
      [cSpans(1), cSpans(3), cSpans(6)].join(' | '));

  const cSmart = con.connect(cPlan(SAID));
  const cMonths = con.monthsOf(cSmart, P6);
  chk('  whichever of them is asked about',
      equal(cMonths('C-9', '2026-11'), P6.slice(0, 3)) &&
      equal(cMonths('C-9', '2027-01'), P6.slice(3)) &&
      equal(cMonths('C-10', '2027-02'), P6) &&
      equal(cMonths('C-3', '2026-11'), ['2026-11']) &&
      equal(cMonths('nobody', '2026-11'), ['2026-11']));

  const cAlone = zRow('C-3', 3, { marks: 'Y' });
  const cTask = zRow('C-10', 3, { kind: 'TASK', marks: 'Y' });
  const cLog = grp.foldLog([
    zRow('C-10', 25, { period: '2026-12', notes: zSaid('Zed second.', 25) }),
    zRow('C-10', 20, { period: '2026-10', marks: 'Y',
                       marked_at: { 0: zDay(20) },
                       notes: zSaid('Zed first.', 20) }),
    zRow('C-9', 21, { period: '2026-12', marks: 'Y' }),
    zRow('C-9', 22, { period: '2027-01', notes: zSaid('Zed the next.', 22) }),
    cAlone, cTask], {}, cMonths);
  const cOf = function (id) {
    return cLog.filter(function (r) {
      return r.kind === 'PLAN' && r.ref_id === id; })
      .sort(function (a, b) { return a.period < b.period ? -1 : 1; }); };
  chk('WHAT WAS RECORDED IN ANY OF ITS MONTHS IS THE ONE ENTRY',
      equal(cOf('C-10').map(function (r) { return r.period; }), P6) &&
      cOf('C-10').every(function (r) {
        return r.marks === 'Y' &&
               r.notes[0].t === 'Zed first.\nZed second.'; }),
      JSON.stringify(cOf('C-10')[0]).slice(0, 200));
  chk('  two entries of one objective stay two',
      equal(cOf('C-9').map(function (r) { return r.marks; }),
            ['Y', 'Y', 'Y', '', '', '']),
      cOf('C-9').map(function (r) { return r.marks || '-'; }).join());
  chk('  and what is recorded every month, or is not SMART, is untouched',
      cLog.indexOf(cAlone) !== -1 && cLog.indexOf(cTask) !== -1 &&
      cLog.length === 14, String(cLog.length));

  /* ---- what colour a month is, in the middle of December ---- */
  const cNow = new Date(2026, 11, 15, 12);
  const inDec = new Date(2026, 11, 5, 12).getTime();
  const cMonth = function (auto, period, got, over) {
    const many = auto === 'RCA' || auto === 'LEARN';
    const all = {};
    if (got) all[auto] = got;
    return con.counted(Object.assign({ id: 'C', auto: auto, per: 'MONTH',
      countType: many ? 'NUMBER' : 'PERCENT', target: many ? 2 : 99.5 }, over),
      period, cNow, all);
  };
  const cSay = function () {
    const r = cMonth.apply(null, arguments);
    return r.state + ' ' + r.value;
  };
  const rcas = function (times) { return { value: times.length, times: times }; };
  chk('NOTHING IS RED UNTIL THE 10TH AFTER ITS MONTH',
      con.counted({ id: 'C', auto: 'LEARN', per: 'MONTH', countType: 'NUMBER',
        target: 2 }, '2026-11', new Date(2026, 11, 10, 12),
        { LEARN: { value: 0 } }).state === 'pending' &&
      cSay('RCA', '2026-12', rcas([])) === 'pending 0' &&
      cSay('RCA', '2026-11', rcas([])) === 'missed 0' &&
      cSay('LEARN', '2026-12', { value: 0 }) === 'pending 0' &&
      cSay('LEARN', '2026-11', { value: 0 }) === 'missed 0',
      cSay('RCA', '2026-12', rcas([])) + ', ' +
      cSay('RCA', '2026-11', rcas([])));
  chk('  YELLOW ON THE WAY AND GREEN WHEN IT IS THERE',
      cSay('RCA', '2026-12', rcas([inDec])) === 'part 1' &&
      cSay('RCA', '2026-11', rcas([inNov])) === 'part 1' &&
      cSay('RCA', '2026-12', rcas([inDec, inDec])) === 'done 2' &&
      cSay('LEARN', '2026-11', { value: 3 }) === 'done 3' &&
      cMonth('RCA', '2026-12', rcas([inDec])).fraction === 0.5 &&
      cMonth('LEARN', '2026-11', { value: 3 }).fraction === 1);
  chk('  and what it counted is said in words',
      cMonth('RCA', '2026-12', rcas([inDec])).says === '1 of 2' &&
      cMonth('LEARN', '2026-11', { value: 3 }).says === '3 of 2');
  /* the second one written is the one that got it there */
  const after10 = new Date(2026, 11, 12, 12).getTime();
  const cLate = cMonth('RCA', '2026-11', rcas([inNov, after10]));
  chk('WRITTEN UP AFTER THE 10TH OF THE NEXT MONTH IS LATE, WHEN IT WAS NEEDED',
      cLate.state === 'late' && cLate.at === after10 &&
      cSay('RCA', '2026-11', rcas([inNov, inDec])) === 'done 2' &&
      cSay('RCA', '2026-11', rcas([inNov, inNov, after10])) === 'done 3',
      cLate.state + ' ' + cLate.at);
  chk('  and a month that has not come has nothing to say',
      equal([cMonth('RCA', '2027-01', rcas([inDec, inDec])).state,
             cMonth('RCA', '2027-01', rcas([inDec, inDec])).says],
            ['pending', '']));

  const kpiSays = function (value, band, fraction, period) {
    return cMonth('KPI', period || '2026-11',
                  { value: value, band: band, fraction: fraction }); };
  chk('THE KPI ENGINE DECIDES WHETHER ITS TARGET IS MET, and not the rounding',
      kpiSays(99.5, 'GREEN', 1).state === 'done' &&
      kpiSays(99.5, 'YELLOW', 0.999).state === 'part' &&
      kpiSays(99.5, 'GREEN', 1).says === '99.50%, the target is 99.50%',
      kpiSays(99.5, 'GREEN', 1).says);
  chk('  red there is red here, once the month is over',
      kpiSays(80, 'RED', 0.8).state === 'missed' &&
      kpiSays(80, 'RED', 0.8, '2026-12').state === 'part');
  chk('  and with nothing completed there is no figure to be red about',
      equal([cMonth('KPI', '2026-11').state, cMonth('KPI', '2026-11').says],
            ['pending', '']));

  const rolesSay = function (on, due, period, over) {
    return cMonth('UNIQUE_ROLES', period || '2026-12',
      { on: on, due: due, fraction: due ? on / due : 1 }, over); };
  chk('THE ROLES ARE A PERCENTAGE OF WHAT HAS COME ROUND',
      rolesSay(445, 446).state === 'done' && rolesSay(445, 446).value === 99.7 &&
      rolesSay(199, 201).state === 'part' && rolesSay(199, 201).value === 99 &&
      rolesSay(199, 201).says === '199 of 201 on schedule',
      JSON.stringify([rolesSay(445, 446), rolesSay(199, 201)]));
  chk('  none of them is a month missed once it is over, and not before',
      rolesSay(0, 196).state === 'pending' &&
      rolesSay(0, 196).says === '0 of 196 on schedule' &&
      rolesSay(0, 196, '2026-11').state === 'missed');
  chk('  AND ON THE FIRST OF A MONTH NOBODY HAS ACHIEVED ANYTHING YET',
      rolesSay(0, 0).state === 'pending' && rolesSay(0, 0).fraction === 0 &&
      rolesSay(0, 0).says === '', JSON.stringify(rolesSay(0, 0)));
  chk('  one that asks for a number of them is its share of that number',
      rolesSay(48, 96, '', { countType: 'NUMBER', target: 96 }).value === 48);

  /*
    THE MONTHLY CLOSING: two people in MM on one role, one in FI on another
    and a third that is not part of it. Marked by whoever the role is on, in
    the middle of December.
  */
  const oct15 = new Date(2026, 9, 15, 12).getTime();
  const zRole = function (id, who, grp, closing, frequency) {
    return { id: id + '#' + who, objectiveId: id, ownerId: who, group: grp,
             frequency: frequency || 'Monthly', closing: closing, kpi: false }; };
  const ZC = [zRole('Z-1', 'a', 'MM', 'Smart objective 3'),
              zRole('Z-1', 'b', 'MM', 'smart objective 3'),
              zRole('Z-2', 'a', 'FI', 'Smart objective 3'),
              zRole('Z-3', 'a', 'CO', 'Smart objective 13'),
              zRole('Z-4', 'a', 'CO', '')];
  const closed = function (marked, period, roles) {
    const kept = {};
    marked.forEach(function (x) {
      kept[obj.objLogKey(period, 'TASK', x[0], x[1])] =
        { marks: x[2] || 'Y', markedAt: x[4] || { 0: x[3] || oct15 } }; });
    const got = con.closing(roles || ZC, { kept: kept }, P6, cNow)[period];
    return cMonth('CLOSING', period, got, { target: 100 });
  };
  const zAll = [['Z-1', 'a'], ['Z-1', 'b'], ['Z-2', 'a']];
  const c100 = closed(zAll, '2026-10');
  chk('ALL OF THE CLOSING ROLES MARKED IN TIME IS 100% AND GREEN',
      c100.state === 'done' && c100.value === 100 && c100.fraction === 1 &&
      c100.says === 'MM 100% \u00b7 FI 100%', JSON.stringify(c100));
  const c66 = closed(zAll.slice(0, 2), '2026-10');
  chk('  ONE MODULE THAT DID NOT CHECK TAKES IT DOWN, and is named',
      c66.state === 'part' && c66.value === 66.6 &&
      c66.says === 'MM 100% \u00b7 FI 0%' &&
      closed(zAll.slice(1), '2026-10').says === 'MM 50% \u00b7 FI 100%',
      JSON.stringify(c66));
  const cL = closed([zAll[0], zAll[1], ['Z-2', 'a', 'Y', inDec]], '2026-10');
  chk('  MARKED AFTER THE MONTH CLOSED IT IS 100% AND YELLOW',
      cL.state === 'late' && cL.at === inDec && cL.value === 100,
      JSON.stringify(cL));
  chk('  a role that is not the closing\'s does nothing to it',
      closed([['Z-3', 'a'], ['Z-4', 'a']], '2026-10').state === 'missed');
  chk('  THIS MONTH IT FILLS AS THEY ARE MARKED, and is not red before it ends',
      closed([], '2026-12').state === 'pending' &&
      closed([['Z-1', 'a', 'Y', inDec]], '2026-12').value === 33.3 &&
      closed([['Z-1', 'a', 'Y', inDec]], '2026-12').state === 'part' &&
      closed(zAll.map(function (x) { return x.concat(['Y', inDec]); }),
             '2026-12').state === 'done' &&
      closed([], '2026-11').state === 'missed' &&
      closed(zAll, '2027-01').state === 'pending');
  const zWeek = [zRole('Z-5', 'a', 'PP', 'Smart objective 3', 'Weekly'), ZC[0]];
  const nWeek = obj.objSlotCount('2026-10', 'Weekly');
  chk('  A WEEKLY ONE IS ITS SHARE OF THE WEEKS, and weighs what a monthly does',
      closed([['Z-5', 'a', 'Y'], ['Z-1', 'a']], '2026-10', zWeek).says ===
        'PP ' + Math.floor(100 / nWeek) + '% \u00b7 MM 100%' &&
      closed([['Z-5', 'a', 'Y']], '2026-10', zWeek).value ===
        Math.floor(1000 / nWeek / 2 + 1e-6) / 10,
      JSON.stringify(closed([['Z-5', 'a', 'Y']], '2026-10', zWeek)));
  chk('  and with no role named for it there is no figure',
      closed([], '2026-10', ZC.slice(3)).says === '' &&
      closed([], '2026-10', ZC.slice(3)).state === 'pending');

  /*
    WHAT WAS TYPED FOR A MONTH BEFORE THE PORTAL COUNTED IT IS NOT A COUNT.
    October and November were typed, one in time and one late, and the RCA
    portal was empty: the card said "0 of 2" with two yellow months over it.
  */
  const cOld = { byKey: {} };
  [['2026-10', inOct], ['2026-11', after10]].forEach(function (x) {
    cOld.byKey[obj.objLogKey(x[0], obj.OBJ_KIND_PLAN, 'C')] = {
      marks: 'Y', markedAt: { 0: x[1] }, value: 2, by: 'Zed', history: [],
      notes: { 0: { t: 'Zed typed it', at: x[1] } } }; });
  const cOver = function (auto, has) {
    const all = {};
    P6.forEach(function (p) { all[p] = {}; all[p][auto] = has[p] || rcas([]); });
    return con.entriesOf({ id: 'C', auto: auto, per: 'MONTH', every: 1,
                           countType: 'NUMBER', target: 2 },
                         cOld, P6, cNow, all);
  };
  const cStates = function (list) {
    return list.map(function (e) { return e.state; }).join(' '); };
  ['RCA', 'LEARN'].forEach(function (auto) {
    const got = cOver(auto, {});
    chk('WITH NOTHING IN THE PORTAL A CLOSED MONTH IS RED, whatever was typed ' +
        'for it: ' + auto,
        cStates(got) === 'missed missed pending pending pending pending' &&
        got[0].says === '0 of 2' && got.every(function (e) {
          return e.total === 0 && e.value === null && e.note === null &&
                 e.entry === null; }),
        cStates(got) + ' ' + JSON.stringify(got[0]));
  });
  /* ---- the projects entered in the six months, which are one entry ---- */
  const wk = require('./work'), wkReal = wk.finished;
  const cSix = async function (rows, at) {
    wk.finished = async function () { return rows.map(function (r) {
      return { kind: r[0], at: new Date(r[1]).getTime(), done: r[2],
               late: r[3] ? new Date(r[3]).getTime() : 0, due: r[4] || '' }; }); };
    try {
      const plan = con.connect(cPlan([SAID[4], SAID[7], SAID[12]]));
      const got = await con.counts(plan, P6, at || cNow);
      return cAll(plan).map(function (m) {
        return con.entriesOf(m, cOld, P6, at || cNow, got).map(function (e) {
          return [e.state, e.total, e.says].join(' ').trim(); }); });
    } finally { wk.finished = wkReal; }
  };
  const NOV = '2026-11-10T12:00:00', JAN = '2027-01-10T12:00:00';
  const s1 = await cSix([['project', NOV, true], ['project', JAN, false],
    ['project', '2026-09-10T12:00:00', false], ['departmental', NOV, true],
    ['cross', NOV, true, '2026-12-02T12:00:00'], ['cross', NOV, true]],
    new Date(2027, 0, 15, 12));
  chk('THE SIX MONTHS ARE ONE ENTRY, red while a project of them is not ' +
      'finished, with its share',
      equal(s1[0], ['missed 50 1 of 2 finished']), JSON.stringify(s1[0]));
  chk('  ALL FINISHED AND ONE OF THEM LATE IS YELLOW, each sort of assignment ' +
      'on its own objective',
      equal(s1.slice(1), [['done 100 1 of 1 finished'],
                          ['late 100 2 of 2 finished, 1 late']]),
      JSON.stringify(s1.slice(1)));
  const s2 = await cSix([['project', NOV, true]]);
  chk('  ALL IN TIME IS GREEN, and none added is red',
      equal(s2, [['done 100 1 of 1 finished'],
                 ['missed 0 no assignments added yet'],
                 ['missed 0 no assignments added yet']]), JSON.stringify(s2));
  const s3 = await cSix([['project', NOV, false, '', '2027-05-20'],
    ['event', NOV, false, '', '2027-04-01'],
    ['departmental', NOV, false, '', '2027-05-20'],
    ['departmental', NOV, false, '', '2027-03-31'],
    ['cross', NOV, true, '', '2027-05-20'],
    ['cross', NOV, false, '', '2027-04-20']]);
  chk('ONE DUE AFTER THE SIX MONTHS IS FOR THE NEXT ONES AND STAYS GREEN',
      equal(s3, [['done 100 2 for the next quarter'],
                 ['missed 0 0 of 1 finished, 1 for the next quarter'],
                 ['done 100 1 of 1 finished, 1 for the next quarter']]),
      JSON.stringify(s3));

  const cBack = cOver('RCA', { '2026-10': rcas([inDec, inDec]),
                               '2026-11': rcas([inDec]) });
  chk('  AND WRITING THEM UP NOW MAKES THEM LATE, which is yellow',
      cStates(cBack.slice(0, 2)) === 'late part' && cBack[0].total === 2 &&
      cBack[1].says === '1 of 2', cStates(cBack));
  chk('  one that is not counted still has what was written for it',
      cStates(con.entriesOf({ id: 'C', auto: '', per: 'MONTH', every: 1,
                              countType: 'DONE', target: 1 },
                            cOld, P6, cNow, {}).slice(0, 3)) ===
        'done late pending');

  /* ---- the two figures over the sheet ---- */
  const cKeys = {};
  cKeys[obj.objLogKey('2027-03', obj.OBJ_KIND_PLAN, 'C-10')] =
    { marks: 'Y', markedAt: { 0: inOct }, value: null, notes: {} };
  const cNone = {};
  P6.forEach(function (p) { cNone[p] = {}; });
  const cRows = cSmart.rows.map(function (r) {
    return { milestones: r.milestones.map(function (m) {
      return { id: m.id, months: con.entriesOf(m, { byKey: cKeys }, P6, cNow,
                                               cNone) };
    }) };
  });
  const cGtm = cRows[9].milestones[0].months;
  const cTwice = cRows[8].milestones[0].months;
  chk('ONE RECORDED ONCE IN SIX MONTHS IS ONE ENTRY, NOT DUE UNTIL THE LAST',
      cGtm.length === 1 && cGtm[0].from === '2026-10' &&
      cGtm[0].period === '2027-03' && cGtm[0].state === 'done' &&
      equal(cTwice.map(function (e) {
        return [e.from, e.period, e.state]; }),
        [['2026-10', '2026-12', 'pending'], ['2027-01', '2027-03', 'pending']]),
      JSON.stringify(cTwice).slice(0, 200));
  const cProg = con.progress(cRows, '2026-12', cNow);
  chk('THE MONTH\'S FIGURE HAS A SQUARE FOR EVERY OBJECTIVE, AND ONE EACH',
      cProg.base === 13 && cProg.month.total === 13 &&
      cProg.month.onTimeN === 1 &&
      con.progress(cRows, '2026-10', cNow).month.total === 13 &&
      con.progress(cRows, '2026-10', cNow).month.onTimeN === 1,
      JSON.stringify(cProg.month));
  /* six every month for three months, six once in six, one of its two */
  chk('  AND THE OVERALL ONE FOR EVERY ENTRY THAT HAS BEGUN',
      cProg.overall.total === 6 * 3 + 6 + 1 && cProg.overall.onTimeN === 1,
      JSON.stringify(cProg.overall));

  /* ---- a new workbook that says one of them another way ---- */
  const wLine = function (id, cell, said) {
    return { id: id, category: 'Zed', objective: cell, milestone: said }; };
  const wWas = [wLine('W-7', '2. Zed write it down.', '2. Zed write it down.'),
                wLine('W-8', '3. Zed keep them engaged.', SAID[7])];
  const wNow = wLine('W-20', '3. Zed hand out the work.',
                     'Complete 100% of Assignment milestones, zed.');
  chk('AN OBJECTIVE SAID ANOTHER WAY IN BOTH ITS CELLS KEEPS ITS MONTHS',
      equal(grp.moved(wWas, [wWas[0], wNow], con.places),
            [{ to: 'W-20', from: ['W-8'] }]),
      JSON.stringify(grp.moved(wWas, [wWas[0], wNow], con.places)));
  chk('  and they do not go to a line that was there all along',
      equal(grp.moved(wWas.concat([wNow]), [wWas[0], wNow], con.places), []));
  chk('  nor to a new one about something else',
      equal(grp.moved(wWas, [wWas[0], wLine('W-21', 'Zed new.', 'Zed new.')],
                      con.places), []));

  /*
    ---- what the portal counts, out of the tables it counts in ----

    In January 2099, which no page asks about. The tickets are scored by the
    KPI Engine itself, so what has to be the same is its answer and this one.
  */
  const FAR = '2099-01';
  const farNow = new Date(2099, 0, 20, 12);
  const wipeFar = async function () {
    await db.query("DELETE FROM ticket WHERE ticket_id LIKE 'TEST-CN-%'");
    await db.query("DELETE FROM learn WHERE file_id LIKE 'TEST-CN-%'");
    await db.query("DELETE FROM knowledge WHERE share_id LIKE 'R209901-%'");
  };
  await wipeFar();
  for (let i = 0; i < 3; i++) {
    await db.query(
      `INSERT INTO ticket (ticket_id, in_charge, service, part, department,
                           request_date, completion_date, delay_days,
                           in_dept, in_overall, last_updated)
       VALUES ($1, 'Zed Nobody', 'SAP', 'MM', 'Zed', '2099-01-05 09:00+06',
               '2099-01-06 17:00+06', $2, true, true, now())`,
      ['TEST-CN-' + i, i === 0 ? 3 : 0]);
  }
  await db.query(
    "INSERT INTO learn (file_id, title, type, module, updated) VALUES " +
    "('TEST-CN-1', 'Zed manual', 'SOP', 'MM', '2099-01-09 10:00+06')");
  await db.query(
    "INSERT INTO knowledge (share_id, title, author, created) VALUES " +
    "('R209901-20990110120000-ZED01', 'Zed cause', 'Zed', " +
    "'2099-01-10 12:00+06'), " +
    "('R209901-20990110120000-ZED02', 'Zed cause two', 'Zed', " +
    "'2099-02-03 12:00+06')");

  const far = (await con.counts(cSmart, [FAR], farNow))[FAR];
  const farKpi = (await kpiRead.kpiComparison([FAR], 'EAS')).totals[FAR];
  chk('THE RCAS, THE DOCUMENTS AND THE TICKETS OF A MONTH ARE COUNTED',
      far.RCA.value === 2 && far.LEARN.value === 1 &&
      far.KPI.value === 66.67 && far.KPI.band === 'RED',
      JSON.stringify(far));
  chk('  an RCA counts for the month it is for, whenever it was written',
      equal(far.RCA.times, [Date.parse('2099-01-10T12:00+06:00'),
                            Date.parse('2099-02-03T12:00+06:00')]),
      JSON.stringify(far.RCA));
  chk('  AND THE RATE IS THE ONE THE KPI ENGINE GIVES',
      farKpi.completed === 3 && far.KPI.band === farKpi.band &&
      far.KPI.value === Math.round(farKpi.rate * 100) / 100,
      JSON.stringify([far.KPI, farKpi.rate, farKpi.band]));
  chk('  a month that has not come is not asked about',
      equal(await con.counts(cSmart, ['2099-01', '2099-02'],
                             new Date(2098, 11, 20)),
            { '2099-01': {}, '2099-02': {} }));

  const realKpi = kpiRead.kpiComparison, realErr = console.error;
  let kpiAsked = 0, saidErr = '';
  let without, broken, hair, idle;
  try {
    kpiRead.kpiComparison = async function () {
      kpiAsked++; throw new Error('zed is down'); };
    console.error = function (t) { saidErr += t; };
    without = await con.counts(con.connect(cPlan(['Zed of its own'])), [FAR],
                               farNow);
    broken = kpiAsked === 0 ? await con.counts(cSmart, [FAR], farNow) : null;
    kpiRead.kpiComparison = async function () {
      return { totals: { '2099-01': { completed: 5000, rate: 99.496,
                                      band: 'YELLOW', achievement: 100 } } }; };
    hair = (await con.counts(cSmart, [FAR], farNow))[FAR];
    kpiRead.kpiComparison = async function () {
      return { totals: { '2099-01': { completed: 0, rate: 0,
                                      band: 'RED', achievement: 0 } } }; };
    idle = (await con.counts(cSmart, [FAR], farNow))[FAR];
  } finally {
    kpiRead.kpiComparison = realKpi;
    console.error = realErr;
  }
  chk('  nor is a table no objective is counted from',
      equal(without, { '2099-01': {} }) && kpiAsked === 1, String(kpiAsked));
  chk('ONE THAT CANNOT BE READ DOES NOT TAKE THE OTHERS WITH IT',
      Boolean(broken) && broken[FAR].KPI === undefined &&
      broken[FAR].RCA.value === 2 && /KPI .*zed is down/.test(saidErr),
      JSON.stringify(broken) + ' ' + saidErr);
  const cHair = con.counted(cAll(cSmart)[3], FAR, farNow, hair);
  chk('  A RATE THAT ONLY LOOKS LIKE THE TARGET HAS NOT MET IT',
      cHair.value === 99.5 && cHair.target === 99.5 && cHair.fraction < 1 &&
      cHair.state === 'part', JSON.stringify(cHair));
  chk('  and a month with no ticket finished has no rate, and is not red',
      idle.KPI === undefined && idle.RCA.value === 2, JSON.stringify(idle));
  await wipeFar();

  /*
    ---- and through the doors the pages use ----

    Before the first line of the real plan, so that these are the ones that
    are taken for the thirteen while this runs, whatever is on the plan.
  */
  const CN = '20995404';
  const wipeCn = async function () {
    await db.query("DELETE FROM obj_log  WHERE ref_id LIKE 'AAN-%'");
    await db.query("DELETE FROM obj_plan WHERE milestone_id LIKE 'AAN-%'");
    await db.query("DELETE FROM obj_task_owner WHERE objective_id LIKE 'AAN-%'");
    await db.query("DELETE FROM obj_task WHERE objective_id LIKE 'AAN-%'");
    await db.query("DELETE FROM upload_run WHERE upload_id = 'TEST-CN-UPLOAD'");
    await db.query('DELETE FROM knowledge WHERE author_id = $1', [CN]);
    for (const t of ['learn', 'learn_file']) {
      await db.query('DELETE FROM ' + t +
                     " WHERE file_id = 'LF2099ZEDCONNECTDOCUMENT'");
    }
    await db.query('DELETE FROM team WHERE employee_id = $1', [CN]);
  };
  await wipeCn();
  await db.query(
    `INSERT INTO team (employee_id, full_name, module, is_active)
     VALUES ($1, 'Zed Connector', 'FI', true)`, [CN]);
  await db.query(
    `INSERT INTO obj_plan (milestone_id, row_id, category, weight, objective,
                           milestone, count_type, target, per, owner, auto_source)
     VALUES ('AAN-1', 'AAN-R', 'Zed', 1, 'Zed what the cell says.',
             'Zed the go-to-market way.', 'NUMBER', 5, 'MONTH', '', ''),
            ('AAN-2', 'AAN-S', 'Zed', 1, 'Zed at least 2 RCA a month.',
             'Zed at least 2 RCA a month.', 'NUMBER', 5, 'MONTH', '', ''),
            ('AAN-3', 'AAN-T', 'Zed', 1, 'Zed 2 documents per month.',
             'Zed 2 documents per month.', 'NUMBER', 5, 'MONTH', '', ''),
            ('AAN-4', 'AAN-U', 'Zed', 1, 'Zed 100% monthly closing.',
             'Zed 100% monthly closing.', 'NUMBER', 5, 'MONTH', '', '')`);
  const openNow = openMonth <= KM[5];
  await db.query(
    `INSERT INTO obj_log (period, kind, ref_id, marks, marked_at, notes,
                          by_name, at)
     VALUES ($1, 'PLAN', 'AAN-1', 'Y', $2, $3, 'Zed Early', now())`,
    [KM[0], JSON.stringify({ 0: 5 }),
     JSON.stringify({ 0: { t: 'Zed before', by: 'Zed Early', at: 5, made: 5,
                           n: 1 } })]);

  const cSee = async function (id) {
    return entryOf(await screen(CN, 'USER'), id) || {}; };
  const gtm = await cSee('AAN-1');
  chk('WHAT WAS RECORDED UNDER ONE OF ITS MONTHS IS SHOWN AS THE ONE ENTRY',
      gtm.every === 6 && gtm.settled === true && gtm.countType === 'DONE' &&
      (gtm.months || []).length === 1 && gtm.months[0].from === KM[0] &&
      gtm.months[0].period === KM[5] && gtm.months[0].state === 'done' &&
      gtm.months[0].note.t === 'Zed before' && gtm.state === 'done',
      JSON.stringify(gtm.months).slice(0, 220));

  const cnNote = function (body) {
    return keepNote(Object.assign({ ref_id: 'AAN-1', period: openMonth }, body),
                    CN); };
  const cUnseen = await cnNote({ note: 'Zed over it', seen: 0 });
  const cFigure = await cnNote({ note: 'Zed five', seen: 5, value: 5 });
  const cSaved = await cnNote({ note: 'Zed held on the 10th', seen: 5 });
  const cnRows = await db.query(
    "SELECT period, marks, notes->'0'->>'t' AS said, history FROM obj_log " +
    "WHERE ref_id = 'AAN-1'");
  chk('A NOTE WRITTEN IN ANY OF ITS MONTHS IS KEPT ONCE, UNDER THE LAST',
      cSaved.status === 200 &&
      cSaved.body.state === (openNow ? 'done' : 'late') &&
      cnRows.length === 1 && cnRows[0].period === KM[5] &&
      cnRows[0].marks === 'Y' && cnRows[0].said === 'Zed held on the 10th',
      cSaved.status + ' ' + JSON.stringify(cnRows).slice(0, 200));
  chk('  with the one from the other month in its timeline',
      (cnRows[0].history || []).length === 1 &&
      cnRows[0].history[0].noteWas === 'Zed before',
      JSON.stringify(cnRows[0].history));
  chk('  NOBODY WRITES OVER ONE THEY HAVE NOT SEEN, whichever month it is under',
      cUnseen.status === 409 && cUnseen.body.note.t === 'Zed before',
      cUnseen.status + ' ' + JSON.stringify(cUnseen.body).slice(0, 120));
  chk('  and it has no figure, because the note is all of it',
      cFigure.status === 400 && /no figure/.test(cFigure.body.error),
      cFigure.status + ' ' + cFigure.body.error);
  const cCleared = await cnNote({ note: '',
    seen: Number(cSaved.body.note && cSaved.body.note.at) });
  chk('  taken away, it is not done, and not red until the six months are over',
      cCleared.status === 200 &&
      cCleared.body.state === (openNow ? 'pending' : 'missed'),
      cCleared.status + ' ' + cCleared.body.state);

  const cSet = [
    await counting({ id: 'AAN-1', countType: 'NUMBER', target: 9,
                     per: 'MONTH' }),
    await counting({ id: 'AAN-2', countType: 'NUMBER', target: 9,
                     per: 'MONTH' })];
  chk('HOW ONE OF THE THIRTEEN IS COUNTED IS SETTLED, for an admin as well',
      cSet[0].status === 400 && /by its note/.test(cSet[0].body.error) &&
      cSet[1].status === 400 && /portal counts/.test(cSet[1].body.error) &&
      (await db.query("SELECT sum(target)::int AS n FROM obj_plan " +
                      "WHERE milestone_id LIKE 'AAN-%'"))[0].n === 20,
      cSet.map(function (r) { return r.status + ' ' + r.body.error; }).join(' | '));

  /* ---- and what was typed for a counted one is not on the sheet at all ---- */
  await db.query(
    `INSERT INTO obj_log (period, kind, ref_id, marks, marked_at, value, notes,
                          by_name, at)
     SELECT $1, 'PLAN', ref, 'Y', $2, 2, $3, 'Zed Early', now()
       FROM unnest(ARRAY['AAN-2', 'AAN-3']) AS ref`,
    [KM[0], JSON.stringify({ 0: 5 }),
     JSON.stringify({ 0: { t: 'Zed typed it', by: 'Zed Early', at: 5, made: 5,
                           n: 1 } })]);
  // Whatever the two of them really hold for that month on this machine.
  const heldN = [
    ((await require('./content').rcaByMonth())[KM[0]] || []).length,
    (await require('./learn-write').byMonth())[KM[0]] || 0];
  const typedNow = await screen(CN, 'USER');
  const typedSeen = ['AAN-2', 'AAN-3'].map(function (id) {
    return entryOf(typedNow, id).months[0]; });
  chk('A MONTH SAYS WHAT ITS PORTAL HOLDS, and not what was typed for it once',
      typedSeen.every(function (mo, i) {
        return mo.period === KM[0] && mo.says === heldN[i] + ' of 2' &&
               mo.value === null && mo.note === null &&
               (heldN[i] >= 2 || (mo.state !== 'done' && mo.state !== 'late'));
      }), JSON.stringify([heldN, typedSeen]));

  /* ---- an RCA, and a document, are on the sheet as soon as they are saved */
  const cValue = async function (id) {
    const page = await screen(CN, 'USER');
    const m = entryOf(page, id);
    const mo = m.months.filter(function (x) { return x.period === openMonth; })[0];
    return { n: Number(mo.says.split(' ')[0]), auto: m.auto, target: m.target,
             stamp: page.stamp };
  };
  const cPost = async function (path, body, role) {
    const r = await fetch(B + path, { method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' },
                             asMe(CN, role || 'USER')),
      body: JSON.stringify(body) });
    return r.json();
  };
  const rcaWas = await cValue('AAN-2');
  const rcaMade = await cPost('/api/knowledge', { shelf: 'rca',
    month: openMonth, title: 'Zed root cause', body: 'Zed' });
  const rcaIs = await cValue('AAN-2');
  await cPost('/api/knowledge/delete', { share_id: rcaMade.share.id });
  const rcaGone = await cValue('AAN-2');
  chk('AN RCA ANYBODY SAVES IS COUNTED ON THE SHEET AT ONCE',
      rcaWas.auto === 'RCA' && rcaWas.target === 2 &&
      rcaIs.n === rcaWas.n + 1 && rcaGone.n === rcaWas.n,
      [rcaWas.n, rcaIs.n, rcaGone.n].join(' then '));
  chk('  and a page that is open is told to look again, both times',
      rcaIs.stamp !== rcaWas.stamp && rcaGone.stamp !== rcaIs.stamp,
      [rcaWas.stamp, rcaIs.stamp].join('  '));

  /*
    ---- and the closing, as soon as somebody marks their role of it ----

    A role in a module of its own, so that its share is known whatever the
    real ones on this machine stand at.
  */
  await db.query(
    `INSERT INTO obj_task (objective_id, objective_name, grp, kpi, frequency,
                           closing_objective)
     VALUES ('AAN-T1', 'Zed close it', 'ZED', false, 'Monthly',
             'Smart objective 3')`);
  await db.query('INSERT INTO obj_task_owner VALUES ' +
                 "('AAN-T1', $1, true, false)", [CN]);
  const closeSee = async function () {
    const m = entryOf(await screen(CN, 'USER'), 'AAN-4');
    const mo = m.months.filter(function (x) { return x.period === openMonth; })[0];
    return { auto: m.auto, target: m.target, fraction: mo.fraction,
             zed: (/ZED (\d+)%/.exec(mo.says) || [])[1], says: mo.says }; };
  const closeWas = await closeSee();
  const closeMark = await keepNote({ kind: 'TASK', ref_id: 'AAN-T1',
    period: openMonth, slot: 0, note: 'Zed closed it', seen: 0 }, CN);
  const closeIs = await closeSee();
  chk('A CLOSING ROLE SOMEBODY MARKS IS ON OBJECTIVE 3 AT ONCE',
      closeMark.status === 200 && closeWas.auto === 'CLOSING' &&
      closeWas.target === 100 && closeWas.zed === '0' &&
      closeIs.zed === '100',
      closeMark.status + ' ' + JSON.stringify([closeWas, closeIs]));

  /*
    ---- one note for every day of a period ----

    From the first of the first month to today, with one day in it that has a
    note of its own already.
  */
  await db.query(
    `INSERT INTO obj_task (objective_id, objective_name, grp, kpi, frequency)
     VALUES ('AAN-T2', 'Zed every day', 'ZED', false, 'Daily'),
            ('AAN-T3', 'Zed every week', 'ZED', false, 'Weekly')`);
  await db.query('INSERT INTO obj_task_owner VALUES ' +
                 "('AAN-T2', $1, true, false), ('AAN-T3', $1, true, false)", [CN]);
  const iso = function (d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
           '-' + String(d.getDate()).padStart(2, '0'); };
  const DAY = 86400000, noon = new Date(); noon.setHours(12, 0, 0, 0);
  const span = async function (body, role) {
    return cPost('/api/objectives/note-period', Object.assign({ ref_id: 'AAN-T2',
      from: KM[0] + '-01', to: iso(noon), note: 'Zed was away' }, body), role); };
  await keepNote({ kind: 'TASK', ref_id: 'AAN-T2', period: KM[0], slot: 2,
                   note: 'Zed own' }, CN);

  const spanNo = [await span({ from: '' }), await span({ to: KM[0] + '-31' }),
    await span({ from: iso(noon), to: KM[0] + '-01' }),
    await span({ to: iso(new Date(noon.getTime() + DAY)) }),
    await span({ note: '  ' }), await span({ from: '2020-01-01' }),
    await span({ for: ['20995405'] }), await span({ ref_id: 'AAN-T9' })]
    .map(function (r) { return r.error; });
  chk('A PERIOD WITH SOMETHING WRONG IN IT IS REFUSED, and says what',
      spanNo[0] === 'Choose both dates.' && spanNo[1] === undefined &&
      /ends before/.test(spanNo[2]) && /past today/.test(spanNo[3]) &&
      /Write the note/.test(spanNo[4]) && /outside/.test(spanNo[5]) &&
      /same role/.test(spanNo[6]) && /no objective/.test(spanNo[7]),
      spanNo.join(' | '));

  // October was taken above, as a period of its own. This is all of it as one.
  await db.query("DELETE FROM obj_log WHERE ref_id = 'AAN-T2'");
  await keepNote({ kind: 'TASK', ref_id: 'AAN-T2', period: KM[0], slot: 2,
                   note: 'Zed own' }, CN);
  const spanOk = await span({});
  const spanSeen = {};
  (await db.query("SELECT period, marks, marked_at, notes, owner_id FROM obj_log " +
                  "WHERE ref_id = 'AAN-T2'")).forEach(function (r) {
    spanSeen[r.period] = r; });
  const spanWrong = [];
  let spanDays = 0;
  KM.filter(function (m) { return m <= iso(noon).slice(0, 7); })
    .forEach(function (m) {
      const r = spanSeen[m] || { marks: '', marked_at: {}, notes: {} };
      const st = obj.objTaskState({ frequency: 'Daily' }, r.marks, m, noon,
                                  r.marked_at);
      obj.objWorkingDays(m).forEach(function (d, i) {
        const day = m + '-' + String(d).padStart(2, '0');
        const want = day > iso(noon) ? 'pending'
          : day === iso(noon) ? 'done' : 'late';
        const said = (r.notes[i] || {}).t;
        const own = m === KM[0] && i === 2;
        if (day <= iso(noon)) spanDays++;
        if (st.cells[i].state !== want || said !== (want === 'pending'
              ? undefined : own ? 'Zed own' : 'Zed was away') ||
            r.owner_id !== CN) {
          spanWrong.push(day + ' ' + st.cells[i].state + ' ' + said);
        }
      });
    });
  chk('ONE NOTE MARKS EVERY DAY OF A PERIOD: today green, those before it ' +
      'yellow, and none after it', spanOk.ok && spanDays > 0 &&
      !spanWrong.length, JSON.stringify(spanOk) + spanWrong.slice(0, 4).join());
  chk('  A DAY THAT HAD ITS OWN NOTE KEEPS IT, and again there is nothing left',
      spanSeen[KM[0]].notes[2].t === 'Zed own' &&
      /marked already/.test((await span({})).error));
  /* ---- and that one note is changed, and taken away, as one ---- */
  const spanIs = async function () {
    const out = {};
    (await db.query("SELECT period, marks, notes, marked_at FROM obj_log " +
                    "WHERE ref_id = 'AAN-T2'")).forEach(function (r) {
      Object.keys(r.notes).forEach(function (k) {
        const said = r.notes[k].t;
        out[said] = (out[said] || 0) + 1;
        if (r.marks.charAt(Number(k)) !== 'Y' ||
            Number(r.marked_at[k]) !== r.notes[k].at) out.wrong = r.period + k;
      });
      out.marks = (out.marks || 0) + (r.marks.match(/Y/g) || []).length;
    });
    return out;
  };
  const spanMonths = Object.keys(spanSeen).length;
  await keepNote({ kind: 'TASK', ref_id: 'AAN-T2', period: KM[0], slot: 4,
                   note: 'Zed changed' }, CN);
  const spanNew = await spanIs();
  chk('A PERIOD\'S NOTE CHANGED ON ONE DAY IS CHANGED ON ALL, in every month, ' +
      'and nowhere else', spanMonths > 0 && !spanNew.wrong &&
      spanNew['Zed changed'] === spanDays - 1 && spanNew['Zed own'] === 1 &&
      !spanNew['Zed was away'], JSON.stringify([spanMonths, spanNew]));
  await keepNote({ kind: 'TASK', ref_id: 'AAN-T2', period: KM[0], slot: 2,
                   note: 'Zed own two' }, CN);
  chk('  a day with its own note is changed by itself',
      (await spanIs())['Zed changed'] === spanDays - 1);
  await keepNote({ kind: 'TASK', ref_id: 'AAN-T2', period: KM[0], slot: 6,
                   note: '' }, CN);
  const spanGone = await spanIs();
  chk('  TAKEN AWAY ON ONE DAY IT UNMARKS THEM ALL, and leaves that one',
      spanGone['Zed own two'] === 1 && spanGone.marks === 1 &&
      Object.keys(spanGone).length === 2, JSON.stringify(spanGone));

  /* ---- every unique role there is, for anybody to look up ---- */
  const allRoles = await screen(CN, 'USER');
  chk('EVERYBODY IS SENT THE LIST OF ALL THE ROLES, and only what they are',
      allRoles.roles.length === (await db.query(
        'SELECT count(*)::int AS n FROM obj_task WHERE NOT kpi'))[0].n &&
      allRoles.roles.length > allRoles.tasks.count &&
      allRoles.roles.every(function (r) {
        return Object.keys(r).join() === 'id,no,name,frequency,group,area'; }),
      JSON.stringify(allRoles.roles[0]));

  const wk1 = await span({ ref_id: 'AAN-T3', from: KM[0] + '-07',
                           to: KM[0] + '-08' });
  const wkRow = (await db.query("SELECT marks, notes FROM obj_log WHERE " +
                                "ref_id = 'AAN-T3'"))[0];
  chk('  a weekly role has the weeks those days are in',
      wk1.marked === 2 && Object.keys(wkRow.notes).join() === '0,1',
      JSON.stringify([wk1, wkRow]));

  /* ---- on behalf of: three people on one daily role, and one monthly ---- */
  const FA = '20995411', FB = '20995412';
  await db.query("INSERT INTO team (employee_id, full_name) VALUES " +
    "($1, 'Zed Arif'), ($2, 'Zed Bina') ON CONFLICT DO NOTHING", [FA, FB]);
  await db.query(
    `INSERT INTO obj_task (objective_id, objective_name, grp, kpi, frequency)
     VALUES ('AAN-T4', 'Zed for all', 'ZED', false, 'Daily'),
            ('AAN-T5', 'Zed monthly for all', 'ZED', false, 'Monthly')`);
  for (const t of ['AAN-T4', 'AAN-T5']) {
    for (const w of [CN, FA, FB]) {
      await db.query('INSERT INTO obj_task_owner VALUES ($1, $2, true, false)',
                     [t, w]);
    }
  }
  const has = async function (ref) {
    const out = {};
    (await db.query("SELECT period, owner_id, marks, notes, marked_at FROM " +
      "obj_log WHERE ref_id = $1 ORDER BY period", [ref])).forEach(function (r) {
      Object.keys(r.notes).forEach(function (k) {
        const n = r.notes[k];
        (out[r.owner_id] = out[r.owner_id] || []).push(r.period + '/' + k + ' ' +
          n.t + ' ' + r.marks.charAt(k) + (Number(r.marked_at[k]) === n.at)); });
      if ((r.marks.match(/Y/g) || []).length !== Object.keys(r.notes).length) {
        out.wrong = r.owner_id; }
    });
    return out; };
  const on4 = async function (slot, note, extra, who) {
    return keepPost('/api/objectives/note', Object.assign({ kind: 'TASK',
      ref_id: 'AAN-T4', period: KM[0], slot: slot, note: note }, extra),
      who || CN); };
  const said = function (slot, t) { return KM[0] + '/' + slot + ' ' + t + ' Ytrue'; };

  const forRow = (await screen(CN, 'USER')).tasks.list.filter(function (t) {
    return t.id === 'AAN-T4'; })[0];
  chk('A ROLE SAYS WHO ELSE HAS IT, and not the reader',
      forRow.others.map(function (o) { return o.id + o.name; }).join() ===
      FA + 'Zed Arif,' + FB + 'Zed Bina', JSON.stringify(forRow.others));

  await on4(1, 'Bina own', {}, FB);
  await on4(1, 'Zed did it', { for: [FA, FB] });
  const for1 = await has('AAN-T4');
  const forLeft = (await on4(1, 'Zed did it', { for: [FA, FB] })).body.left;
  chk('A NOTE ON BEHALF OF SOMEBODY MARKS THEIRS WITH THE SAME NOTE AND TIME',
      !for1.wrong && for1[FA].join() === said(1, 'Zed did it') &&
      for1[CN].join() === said(1, 'Zed did it'), JSON.stringify(for1));
  chk('  AND NEVER WRITES OVER WHAT SOMEBODY MARKED THEMSELVES, and says so',
      for1[FB].join() === said(1, 'Bina own') &&
      forLeft.join() === 'Zed Bina', JSON.stringify([for1[FB], forLeft]));
  await on4(1, 'Zed again', {});
  const for2 = await has('AAN-T4');
  await on4(2, 'Two', { for: [FA] });
  await on4(2, 'Two', { for: [FB] });
  const for3 = await has('AAN-T4');
  chk('  changed, it is changed on theirs', !for2.wrong &&
      for2[FA].join() === said(1, 'Zed again'), JSON.stringify(for2));
  chk('  and somebody taken off it is unmarked, somebody added is marked',
      !for3.wrong && for3[FA].length === 1 &&
      for3[FB].indexOf(said(2, 'Two')) !== -1, JSON.stringify(for3));
  await on4(1, 'Arif now', {}, FA);
  await on4(1, '', {});
  await on4(2, '', {});
  const for4 = await has('AAN-T4');
  chk('  REMOVED, IT IS REMOVED FROM THEIRS, but not one they made their own',
      !for4.wrong && !for4[CN] && for4[FA].join() === said(1, 'Arif now') &&
      for4[FB].join() === said(1, 'Bina own'), JSON.stringify(for4));
  chk('  and only somebody with the same role can be chosen',
      (await on4(3, 'No', { for: ['20995405'] })).status === 400 &&
      !(await has('AAN-T4'))[CN]);

  /*
    ---- and the next one to do it takes over what they say, and no more ----

    One marks it for both. Arif marks his own, for nobody. Then Arif puts Bina
    on it: hers is his now, and the first one's is left alone throughout.
  */
  await on4(3, 'First', { for: [FA, FB] });
  await on4(3, 'Arif did', {}, FA);
  const next1 = await has('AAN-T4');
  await on4(3, 'Arif did', { for: [FB] }, FA);
  const next2 = await has('AAN-T4');
  const next3Said = await on4(3, 'First again', { for: [FA, FB] });
  const next3 = await has('AAN-T4');
  const at3 = function (h) { return [CN, FA, FB].map(function (w) {
    return (h[w] || []).filter(function (x) {
      return x.indexOf(KM[0] + '/3 ') === 0; }).join()
      .replace(KM[0] + '/3 ', '').replace(' Ytrue', ''); }).join(', '); };
  chk('SOMEBODY IT WAS MARKED FOR MARKS THEIR OWN, and nobody else\'s changes',
      at3(next1) === 'First, Arif did, First', at3(next1));
  chk('  AND WHOEVER THEY CHOOSE GETS THEIRS, in place of the one before',
      at3(next2) === 'First, Arif did, Arif did', at3(next2));
  chk('  which the first one does not take back by changing their own',
      at3(next3) === 'First again, Arif did, Arif did' &&
      next3Said.body.left.join() === 'Zed Arif,Zed Bina', at3(next3));
  await on4(3, '', {});
  chk('  nor take away with it',
      at3(await has('AAN-T4')) === ', Arif did, Arif did');
  await on4(3, '', {}, FA);
  await on4(3, 'First', { for: [FA, FB] });
  await keepPost('/api/objectives/note-period', { ref_id: 'AAN-T4',
    from: KM[0] + '-01', to: KM[0] + '-10', for: [FB], note: 'Arif days' }, FA);
  const next5 = await has('AAN-T4');
  chk('  and a period does the same, on their own days too',
      at3(next5) === 'First, Arif days, Arif days' &&
      next5[FA].indexOf(said(1, 'Arif now')) !== -1 &&
      next5[FB].indexOf(said(1, 'Bina own')) !== -1, JSON.stringify(next5));
  await on4(3, '', {});
  await on4(3, '', {}, FA);

  const forSpan = await span({ ref_id: 'AAN-T4', from: KM[0] + '-01',
    to: KM[0] + '-10', for: [FA, FB], note: 'Zed week' });
  const for5 = await has('AAN-T4');
  const forDays = obj.objWorkingDays(KM[0]).filter(function (d) {
    return d <= 10; }).length;
  await on4(0, '', {});
  const for6 = await has('AAN-T4');
  chk('A PERIOD ON BEHALF OF OTHERS MARKS EVERY DAY THEY HAD LEFT',
      !for5.wrong && for5[CN].length === forDays &&
      for5[FA].length === forDays && for5[FB].length === forDays &&
      for5[FB].indexOf(said(1, 'Bina own')) !== -1 &&
      forSpan.marked === forDays * 3 - 2, JSON.stringify([forSpan, for5]));
  chk('  and goes from all of them as one', !for6.wrong && !for6[CN] &&
      for6[FA].length === 1 && for6[FB].length === 1, JSON.stringify(for6));

  const monthsNow = KM.filter(function (m) { return m <= iso(noon).slice(0, 7); });
  await span({ ref_id: 'AAN-T5', for: [FA], note: 'Zed months' });
  const forM = await has('AAN-T5');
  await keepNote({ kind: 'TASK', ref_id: 'AAN-T5', period: KM[0], slot: 0,
                   note: 'Zed months two' }, CN);
  const forM2 = await has('AAN-T5');
  /* the month that is running, so on time for whoever does the work */
  const last = monthsNow[monthsNow.length - 1];
  const seenBy = async function (who) {
    const r = await (await fetch(B + '/api/objectives?period=' + last, {
      headers: { Authorization: 'Bearer ' + auth.signToken(who, 'USER') } })).json();
    return r.tasks.list.filter(function (t) { return t.id === 'AAN-T5'; })[0]
      .states; };
  const col1 = [await seenBy(CN), await seenBy(FA)];
  const colAsk = { kind: 'TASK', ref_id: 'AAN-T5', period: last, slot: 0 };
  const colMade = (await keepNote(Object.assign({ note: 'Arif did it' },
                                                colAsk), FA)).body.states;
  const col2 = [await seenBy(CN), await seenBy(FA)];
  chk('ON BEHALF OF SOMEBODY IT IS THE SAME COLOUR FOR THEM, green in time',
      col1.join() === 'y,y', col1.join());
  chk('  and it stays green when they write on it themselves',
      colMade === 'y' && col2.join() === 'y,y', colMade + ' ' + col2.join());
  const eachMonth = function (t) { return monthsNow.map(function (m) {
    return m + '/0 ' + t + ' Ytrue'; }).join(); };
  chk('A MONTHLY ROLE HAS A PERIOD TOO: every month in it, for everybody chosen',
      !forM.wrong && forM[CN].join() === eachMonth('Zed months') &&
      forM[FA].join() === eachMonth('Zed months') && !forM[FB],
      JSON.stringify(forM));
  chk('  and changed in one month it is changed in all, on theirs too',
      forM2[CN].join() === eachMonth('Zed months two') &&
      forM2[FA].join() === eachMonth('Zed months two'), JSON.stringify(forM2));
  await db.query("DELETE FROM obj_log WHERE ref_id IN ('AAN-T4', 'AAN-T5')");
  await db.query("DELETE FROM obj_task_owner WHERE objective_id IN " +
                 "('AAN-T4', 'AAN-T5')");
  await db.query("DELETE FROM obj_task WHERE objective_id IN " +
                 "('AAN-T4', 'AAN-T5')");
  await db.query('DELETE FROM team WHERE employee_id IN ($1, $2)', [FA, FB]);

  const colour = function (freq, y, m, d, h, times, when) {
    return obj.objStateChars(obj.objTaskState({ frequency: freq },
      times ? 'Y' : '', KM[1], when || new Date(2027, 2, 1),
      times === undefined ? null
        : Object.assign({ 0: new Date(y, m, d, h).getTime() }, times)).cells)
      .charAt(0); };
  /* November 2026: its first week is 1 to 7, and Monday is the 9th */
  chk('A MONTHLY ROLE IS GREEN UNTIL THE 10TH OF THE NEXT MONTH, then yellow',
      KM[1] === '2026-11' && colour('Monthly', 2026, 11, 10, 23, {}) === 'y' &&
      colour('Monthly', 2026, 11, 11, 0, {}) === 'l');
  chk('  A WEEKLY ONE UNTIL THE MONDAY AFTER THE WEEK',
      colour('Weekly', 2026, 10, 9, 23, {}) === 'y' &&
      colour('Weekly', 2026, 10, 10, 0, {}) === 'l');
  chk('  and a daily one on its day, as before',
      colour('Daily', 2026, 10, 1, 23, {}) === 'y' &&
      colour('Daily', 2026, 10, 2, 0, {}) === 'l');
  const blank = function (freq, y, m, d) {
    return colour(freq, 0, 0, 0, 0, undefined, new Date(y, m, d, 12)); };
  chk('  NOTHING UNMARKED IS RED WHILE IT CAN STILL BE GREEN',
      blank('Monthly', 2026, 11, 10) === '.' &&
      blank('Monthly', 2026, 11, 11) === 'n' &&
      blank('Weekly', 2026, 10, 9) === '.' &&
      blank('Weekly', 2026, 10, 10) === 'n' &&
      blank('Daily', 2026, 10, 2) === 'n');
  chk('  the fifth week of December has until Monday 4 January',
      new Date(obj.objSlotDue('2026-12', 'Weekly', 4)).toDateString() ===
      'Mon Jan 04 2027');

  /* ---- Bi-Weekly: the 1st to the 14th, and the 15th to the end ---- */
  chk('A BI-WEEKLY ROLE HAS TWO SQUARES A MONTH, however it is typed',
      ['Bi-Weekly', 'Biweekly', 'By-weekly', 'BI WEEKLY'].every(function (f) {
        return obj.objSlotCount('2026-12', f) === 2; }) &&
      obj.objSlotCount('2026-12', 'RMG: Byweekly/Monthly') === 1);
  chk('  each in time for the five days after it: the 19th, and 5 January',
      [0, 1].map(function (i) {
        return new Date(obj.objSlotDue('2026-12', 'Bi-Weekly', i))
          .toDateString(); }).join() === 'Sat Dec 19 2026,Tue Jan 05 2027');
  chk('  and the second is not open before the 15th',
      obj.objSlotsOpen('2026-12', 'Bi-Weekly', new Date(2026, 11, 14, 12)) === 1 &&
      obj.objSlotsOpen('2026-12', 'Bi-Weekly', new Date(2026, 11, 15, 12)) === 2);
  const biAt = new Date(2026, 11, 29, 10).getTime();
  const biKept = async function (marks, times, period) {
    await db.query(`INSERT INTO obj_log (period, kind, ref_id, owner_id, marks,
        value, status, marked_at, notes)
      VALUES ($1, 'TASK', 'AAN-T9', $2, $3, 0, '', $4, $5)`,
      [period, FA, marks, JSON.stringify(times), JSON.stringify(
        Object.keys(times).reduce(function (a, k) {
          a[k] = { t: 'n' + k, id: FA, at: times[k], made: times[k] };
          return a; }, {}))]); };
  const biHas = async function () {
    return (await db.query(`SELECT marks, marked_at, notes FROM obj_log
      WHERE ref_id = 'AAN-T9' ORDER BY period`)).map(function (r) {
        return r.marks + ':' + Object.keys(r.marked_at) + ':' +
          Object.keys(r.notes).map(function (k) { return r.notes[k].t; }); })
      .join(' '); };
  await db.query(`INSERT INTO obj_task (objective_id, objective_name, grp, kpi,
      frequency) VALUES ('AAN-T9', 'Zed every two weeks', 'ZED', false,
      'Bi-Weekly')`);
  try {
    await biKept('Y', { 0: biAt }, '2026-12');
    await biKept('Y.', { 0: biAt }, '2027-01');
    await write.refitBiWeekly();
    const biOnce = await biHas();
    await write.refitBiWeekly();
    chk('WHAT WAS MARKED WHILE IT HAD ONE SQUARE GOES TO THE HALF IT WAS MADE IN',
        biOnce === '.Y:1:n0 Y.:0:n0', biOnce);
    chk('  and only once', await biHas() === biOnce, await biHas());
    await db.query("DELETE FROM obj_log WHERE ref_id = 'AAN-T9'");
    await biKept('Y.YY.', { 0: biAt, 2: biAt, 3: biAt }, '2026-12');
    await write.refitLog(db.pool, 'AAN-T9', 'Weekly', 'Bi-Weekly');
    const biWeek = await biHas();
    chk('  A WEEKLY ROLE MADE BI-WEEKLY KEEPS ITS WEEKS, two to a square',
        biWeek === 'YY:0,1:n0,n2 / n3', biWeek);
  } finally {
    await db.query("DELETE FROM obj_log WHERE ref_id = 'AAN-T9'");
    await db.query("DELETE FROM obj_task WHERE objective_id = 'AAN-T9'");
  }

  const spanTheirs = await keepPost('/api/objectives/note-period',
    { ref_id: 'AAN-T2', from: KM[0] + '-01', to: KM[0] + '-05', note: 'Zed' },
    '20995405');
  chk('  and somebody else cannot do it for them', spanTheirs.status === 403,
      spanTheirs.status + ' ' + JSON.stringify(spanTheirs.body));

  /* ---- and a project, from the day it is entered to when it is finished */
  await db.query(
    `INSERT INTO obj_plan (milestone_id, row_id, category, weight, objective,
                           milestone, count_type, target, per, owner, auto_source)
     VALUES ('AAN-5', 'AAN-V', 'Zed', 1, 'Zed project milestones.',
             'Zed project milestones.', 'NUMBER', 5, 'MONTH', '', '')`);
  const projSee = async function () {
    const page = await screen(CN, 'USER');
    const mo = entryOf(page, 'AAN-5').months.filter(function (x) {
      return x.from <= openMonth && openMonth <= x.period; })[0];
    const n = /^(\d+) of (\d+)/.exec(mo.says) || [0, 0, 0];
    return { done: +n[1], all: +n[2], state: mo.state, stamp: page.stamp }; };
  const projWas = await projSee();
  const projMade = await cPost('/api/work/save', { kind: 'project',
    title: 'Zed project', status: 'active' });
  const projOn = await projSee();
  await cPost('/api/work/save', { id: projMade.item.id, status: 'done' });
  const projDone = await projSee();
  const evMade = await cPost('/api/work/save', { kind: 'event',
    title: 'Zed event', starts: '2026-10-05' });
  const evOver = await projSee();
  await cPost('/api/work/remove', { id: evMade.item.id }, 'ADMIN');
  chk('AN EVENT IS ON OBJECTIVE 5 TOO, finished once it is over',
      evOver.all === projDone.all + 1 && evOver.done === projDone.done + 1,
      JSON.stringify([projDone, evOver]));
  await cPost('/api/work/remove', { id: projMade.item.id }, 'ADMIN');
  const projGone = await projSee();
  chk('A PROJECT IS ON OBJECTIVE 5 FROM THE DAY IT IS ENTERED, red until it ' +
      'is finished',
      projOn.all === projWas.all + 1 && projOn.done === projWas.done &&
      projOn.state === 'missed' && projDone.done === projWas.done + 1 &&
      projGone.all === projWas.all,
      JSON.stringify([projWas, projOn, projDone, projGone]));
  chk('  and a page that is open is told each time',
      projOn.stamp !== projWas.stamp && projDone.stamp !== projOn.stamp &&
      projGone.stamp === projWas.stamp);

  /* in the first days of a month it is for the one before, if that is short */
  const docValue = async function () {
    const page = await screen(CN, 'USER');
    const m = entryOf(page, 'AAN-3');
    return { auto: m.auto, stamp: page.stamp, n: m.months.reduce(
      function (n, x) { return n + (Number(x.says.split(' ')[0]) || 0); }, 0) };
  };
  const docWas = await docValue();
  await cPost('/api/learn/chunk', { uploadId: '2099ZEDCONNECTDOCUMENT',
    name: 'TVL_EAS_SOP_Zed manual.pdf', size: 3, index: 0, total: 1, data: 'WmVk' }, 'ADMIN');
  await cPost('/api/learn/add', { title: 'TVL_EAS_SOP_Zed manual',
    file: 'LF2099ZEDCONNECTDOCUMENT', type: 'SOP', module: 'MM' }, 'ADMIN');
  const docIs = await docValue();
  await cPost('/api/learn/delete', { id: 'LF2099ZEDCONNECTDOCUMENT' }, 'ADMIN');
  const docGone = await docValue();
  chk('AND SO IS A DOCUMENT ADDED TO THE LIBRARY',
      docWas.auto === 'LEARN' && docIs.n === docWas.n + 1 &&
      docGone.n === docWas.n && docIs.stamp !== docWas.stamp &&
      docGone.stamp !== docIs.stamp,
      [docWas.n, docIs.n, docGone.n].join(' then '));

  const cStamp = require('./objectives-read').objStamp;
  const upWas = await cStamp();
  await db.query("INSERT INTO upload_run (upload_id) VALUES ('TEST-CN-UPLOAD')");
  const upIs = await cStamp();
  await db.query("DELETE FROM upload_run WHERE upload_id = 'TEST-CN-UPLOAD'");
  const share = await cPost('/api/knowledge', { title: 'Zed share', body: 'Zed' });
  chk('  AND THE TICKETS OF AN UPLOAD, but not a share, which counts nowhere',
      upIs !== upWas && share.share.id.charAt(0) === 'K' &&
      await cStamp() === upWas, [upWas, upIs].join('  '));

  /* ---- the two figures over the sheet are these, for whoever reads it */
  for (const role of ['USER', 'ADMIN']) {
    const page = await screen(CN, role);
    const mine = JSON.stringify(con.progress(page.plan.rows, page.period,
                                             new Date()));
    chk('THE TWO FIGURES OVER THE SHEET ARE OF ITS ENTRIES, for ' + role,
        JSON.stringify(page.progress.plan) === mine &&
        JSON.stringify(page.progressAll.plan) === mine &&
        page.progress.plan.month.total === page.plan.count,
        mine.slice(0, 160) + ' ' +
        JSON.stringify(page.progressAll.plan).slice(0, 160));
  }

  /*
    ---- and a workbook that says one of them another way ----

    With nothing in it of what is on record, which is looked at and never
    adopted: the one of these that is known by its words is the first.
  */
  const sayAgain = async function (cell, line) {
    const look = await adopt.look({ smart: [SHEAD,
      srow('Zed', cell, '', [line], '10', '')].join('\n') });
    return look.smart.removed.filter(function (r) {
      return r.id === 'AAN-1'; })[0].monthsStay;
  };
  chk('AN OBJECTIVE SAID ANOTHER WAY IN A NEW WORKBOOK KEEPS ITS MONTHS',
      await sayAgain('Zed something else.', '1. Zed go-to-market again.') &&
      !(await sayAgain('Zed something else.', '1. Zed and not that one.')));
  await wipeCn();


  await db.query('DELETE FROM obj_person  WHERE short_name = ANY($1)', [SIDN]);
  await db.query('DELETE FROM team        WHERE employee_id = ANY($1)', [SID]);

  /* clean up, taking only this suite's own marks */
  await db.query('DELETE FROM obj_task_owner WHERE objective_id LIKE $1', [OID + '%']);
  await db.query('DELETE FROM obj_task      WHERE objective_id LIKE $1', [OID + '%']);
  await db.query('DELETE FROM obj_person    WHERE employee_id  = ANY($1)', [IDS]);
  await db.query('DELETE FROM obj_person    WHERE short_name   = ANY($1)', [SHORT]);
  await db.query('DELETE FROM team          WHERE employee_id  = ANY($1)', [IDS]);

  /*
    AND THE SMART MILESTONES THIS SUITE WROTE.

    They are cleared at the START of the section too, so a crash halfway
    does not poison the next run - but clearing only there leaves five
    rows in obj_plan after every successful run, and obj_plan is scored:
    five milestones nobody set would change the percentage on the
    dashboard of the machine this was run on. attendance-test had the
    same shape of fault and it was found by looking, not by reading.
  */
  const zedGone = await wipePlan();

  const left = await db.query(
    'SELECT count(*)::int AS n FROM obj_task WHERE objective_id LIKE $1', [OID + '%']);
  const zedLeft = await db.query(
    "SELECT count(*)::int AS n FROM obj_plan WHERE milestone LIKE '%Zed %'");
  chk('THIS SUITE LEAVES NOTHING BEHIND',
      left[0].n === 0 && zedLeft[0].n === 0,
      left[0].n + ' objective(s) and ' + zedLeft[0].n +
      ' milestone(s) left, ' + zedGone.length + ' cleared');

  /*
    AND THE PLAN IS EXACTLY WHAT IT WAS. Not "about the same size": the
    same milestones, with the same scoring on each. A suite that scores
    the real plan differently afterwards has changed the dashboard of
    whoever ran it.
  */
  const planNow = await db.query(
    'SELECT ' + adopt.PLAN_COLUMNS + ' FROM obj_plan ORDER BY milestone_id');
  const planDiff = [];
  if (planNow.length !== planWas.length) {
    planDiff.push(planWas.length + ' milestones before, ' +
                  planNow.length + ' after');
  } else {
    planWas.forEach(function (r, i) {
      Object.keys(r).forEach(function (k) {
        if (String(r[k]) !== String(planNow[i][k])) {
          planDiff.push(r.milestone_id + '.' + k);
        }
      });
    });
  }
  chk('  AND EVERY SMART MILESTONE ON RECORD IS WHERE IT WAS',
      planDiff.length === 0,
      planDiff.length ? planDiff.slice(0, 4).join(' | ')
                      : planWas.length + ' on record, none moved');

  /*
    AND SO IS EVERYTHING RECORDED AGAINST THEM. The uploads above move
    months from one milestone to another, and they were made on the machine
    that keeps the record. A month saved by somebody while this ran is
    newer than it was, and is theirs.
  */
  const logNowBy = {};
  (await planLog()).forEach(function (r) {
    logNowBy[r.period + '|' + r.ref_id] = r; });
  const logLost = planLogWas.filter(function (r) {
    const now = logNowBy[r.period + '|' + r.ref_id];
    return !now || (now.at === r.at && !equal(now, r));
  });
  chk('  AND SO IS EVERY MONTH RECORDED ON THEM',
      logLost.length === 0,
      logLost.length ? logLost.slice(0, 4).map(function (r) {
        return r.period + ' ' + r.ref_id; }).join(' | ')
                     : planLogWas.length + ' on record');

  console.log('');
  console.log('  ' + (total - bad) + ' passed, ' + bad + ' failed');
  console.log('');
  await db.pool.end();
  process.exit(bad ? 1 : 0);
})().catch(async function (err) {
  console.error(err);
  /*
    THREE LINES THIS PUTS ON THE PLAN ARE TAKEN FOR REAL ONES while they are
    on it, so they do not wait there for the next run to be cleared.
  */
  const db = require('./db');
  for (const sql of [
    "DELETE FROM obj_log WHERE ref_id LIKE 'AAN-%'",
    "DELETE FROM obj_plan WHERE milestone_id LIKE 'AAN-%'",
    "DELETE FROM upload_run WHERE upload_id = 'TEST-CN-UPLOAD'"]) {
    await db.query(sql).catch(function () { /* best effort */ });
  }
  process.exit(1);
});
