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

    If the flags were ever read off `area` instead of off the columns,
    the first two would come back wrong and the check below would fail.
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

  /*
    A PERSON NAMED IN BOTH COLUMNS IS ONE ROW, NOT TWO. A key that
    included the column would give them two sets of squares for one piece
    of work, and the Sum tab would count them twice. This half survives
    every change to what the flags MEAN, which is why it is now asserted
    apart from the side rule below.
  */
  const both = owners.filter(r => r.objective_id === 'ZZT-013' && r.employee_id === '20995004');
  chk('SOMEBODY NAMED IN BOTH COLUMNS IS STILL ONE ROW',
      both.length === 1, JSON.stringify(both));

  /*
    AND THE AREA DECIDES WHICH SIDE, NOT WHICH COLUMN HAPPENED TO NAME
    THEM. This used to read the other way round - "the flags come from
    the columns, not from the area" - and it failed the moment the rule
    was corrected, which is what should happen to a test that describes
    an implementation rather than a requirement. The four shapes are
    driven in full further down; these are here because this fixture
    already has three of them.

      ZZT-011  area MG, named in the plain column        -> MG
      ZZT-012  area RMG/MG with the MG column empty      -> both sides
      ZZT-013  area RMG/MG, Marsh named in the MG column -> MG only
  */
  chk('  AND THE AREA DECIDES THE SIDE, NOT THE COLUMN',
      !!at('ZZT-011', '20995005') &&
      at('ZZT-011', '20995005').in_rmg === false &&
      at('ZZT-011', '20995005').in_mg === true &&
      !!at('ZZT-012', '20995001') &&
      at('ZZT-012', '20995001').in_rmg === true &&
      at('ZZT-012', '20995001').in_mg === true &&
      both[0].in_rmg === false && both[0].in_mg === true,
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
             'Harrow', '')`);
  await db.query(
    `INSERT INTO obj_person (short_name, employee_id, confirmed_by, confirmed_at)
     VALUES ('VisOne', $1, 'objective-test', now()),
            ('VisTwo', $2, 'objective-test', now())`, [VIS[0], VIS[1]]);
  await roles.rebuildOwners();

  const auth = require('./auth');
  const asMe = function (id, role) {
    return { Authorization: 'Bearer ' + auth.signToken(id, role || 'USER') };
  };
  const screen = async function (id, role) {
    const r = await fetch(B + '/api/objectives?period=' + PERIOD,
                          { headers: asMe(id, role) });
    return r.json();
  };
  const tick = async function (id, objective, slot, role) {
    const r = await fetch(B + '/api/objectives/tick-task', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, asMe(id, role)),
      body: JSON.stringify({ task_id: objective, period: PERIOD,
                             slot: slot, mark: 'Y' })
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

  const one = await screen(VIS[0]);
  const two = await screen(VIS[1]);
  const three = await screen(VIS[2]);
  /*
    THE SAME PERSON AS VIS THREE, SIGNED AS THE MASTER. Role is then the
    only difference between `three` and `boss` - same account, same
    module, same objectives - so what changes can only be the role. A
    separate admin account would have left a second explanation open.
  */
  const boss = await screen(VIS[2], 'MASTER');

  chk('A PERSON IS SHOWN THE ROLES THEY ARE NAMED ON',
      shown(one).join(',') === 'ZZV-001,ZZV-002', JSON.stringify(shown(one)));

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

  chk('THE MASTER SEES EVERY ONE OF THEM',
      shown(boss).join(',') === 'ZZV-001,ZZV-002' && boss.counts.hidden === 0,
      JSON.stringify({ shown: shown(boss), hidden: boss.counts.hidden }));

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

  chk('  AND THE ADMIN CARD MOVES WITH IT, SO IT IS COUNTED OVER PAIRS',
      bossPlus.progress.tasks.base === boss.progress.tasks.base + 1,
      JSON.stringify({ before: boss.progress.tasks.base,
                       after: bossPlus.progress.tasks.base }));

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

  chk('  each expanded entry keeps the objective it came from',
      expanded.every(function (t) {
        return objRead.splitPairId(t.id).objectiveId.indexOf('ZZV-') === 0;
      }) &&
      expanded.every(function (t) { return t.frequency === 'Monthly'; }));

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
  chk('RMG/MG WITH AN MG COLUMN: THOSE NAMES ARE MG, THE REST ARE RMG',
      sa.Sidra === 'R' && sa.Sidwell === 'M' && sa.Sidonie === 'M',
      JSON.stringify(sa));

  /*
    THE ONE THAT WAS WRONG. Sidwell and Sidonie are in BOTH columns, as
    Muhib, Jafar and Mahfuzur are on OJT-005. Reading the columns as
    "where the name was written" gave them 'RM' - both sides - which is
    the opposite of what naming an MG side means.
  */
  chk('  and a name in both columns is MG, not both',
      sa.Sidwell === 'M' && sa.Sidonie === 'M',
      JSON.stringify({ Sidwell: sa.Sidwell, Sidonie: sa.Sidonie }));

  const sb = await sides('ZZT-SB');
  chk('RMG/MG WITH NO MG COLUMN: EVERYBODY DOES BOTH SIDES',
      sb.Sidra === 'RM' && sb.Sidwell === 'RM' && !sb.Sidonie,
      JSON.stringify(sb));

  const sc = await sides('ZZT-SC');
  chk('AN MG OBJECTIVE IS MG WHICHEVER COLUMN NAMED THE PERSON',
      sc.Sidra === 'M' && sc.Sidwell === 'M',
      JSON.stringify(sc));

  const sd = await sides('ZZT-SD');
  chk('AND AN RMG OBJECTIVE IS RMG',
      sd.Sidra === 'R' && sd.Sidwell === 'R',
      JSON.stringify(sd));

  /*
    AND AN AREA NOBODY HAS THOUGHT OF YET LOSES NOBODY. The fallback is
    the old reading - plain column RMG, MG column MG - which is a guess,
    but a guess that still puts both people on the objective. Dropping
    them would take the objective off their screen entirely, and the
    first anyone would know of a new area word is the work going quiet.
  */
  const se = await sides('ZZT-SE');
  chk('AN AREA THE RULE DOES NOT KNOW STILL NAMES BOTH PEOPLE',
      se.Sidra === 'R' && se.Sidwell === 'M',
      JSON.stringify(se));


  // =========================================================================
  //  WHEN SOMEBODY'S ROLES ARE BEING HELD BY SOMEBODY ELSE
  // =========================================================================
  /*
      "And you know that Mahfuzur has resigned. So for now, his roles
       will be handled by Mosharraf. When Mosharraf performs his roles,
       Mahfuzur's will also be done. I will assign Mahfuzur's task after
       anyone join at his place."

    Two shapes, and OJT-005 is the first of them: both are named, so one
    press has to mark two squares. The second is an objective only the
    absent person is named on - Mosharraf has to be able to see it and
    tick it, and the mark belongs on Mahfuzur's square, because that is
    whose role the workbook says it is.
  */
  const CV = ['20995501', '20995502', '20995503'];   // absent, cover, a third
  const CVN = ['Covia', 'Coventry', 'Covell'];

  await db.query('DELETE FROM obj_cover WHERE absent_id = ANY($1) OR cover_id = ANY($1)', [CV]);
  await db.query('DELETE FROM obj_person WHERE short_name = ANY($1)', [CVN]);
  await db.query('DELETE FROM team WHERE employee_id = ANY($1)', [CV]);
  await db.query(
    "INSERT INTO team (employee_id, full_name, module)" +
    " VALUES ($1,'Covia Absent','FI'), ($2,'Coventry Cover','FI'), ($3,'Covell Third','FI')",
    CV);
  await db.query(
    "INSERT INTO obj_person (short_name, employee_id, confirmed_by, confirmed_at)" +
    " VALUES ($4,$1,'objective-test',now()), ($5,$2,'objective-test',now())," +
    "        ($6,$3,'objective-test',now())",
    CV.concat(CVN));
  await db.query(
    `INSERT INTO obj_task
       (objective_id, objective_name, grp, area, kpi, frequency, owner, owner_mg)
     VALUES ('ZZT-CV1', 'Only the absent one', 'FI', 'RMG', false, 'Monthly',
             'Covia', ''),
            ('ZZT-CV2', 'Both of them',        'FI', 'RMG', false, 'Monthly',
             'Covia / Coventry', '')`);
  await roles.rebuildOwners();

  const cover = async function (body, id, role) {
    const r = await fetch(B + '/api/objectives/cover', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' },
                             asMe(id || IDS[0], role || 'MASTER')),
      body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const squaresOn = async function (objective) {
    const rows = await db.query(
      "SELECT owner_id, marks, by_id FROM obj_log" +
      " WHERE ref_id = $1 AND owner_id <> '' ORDER BY owner_id", [objective]);
    return rows;
  };

  // ---- before anybody is covering, it is private ----------------------
  const beforeCover = await screen(CV[1]);
  const tickBefore = await tick(CV[1], 'ZZT-CV1', 0);
  chk('AN ABSENT PERSON\u0027S ROLES ARE PRIVATE UNTIL SOMEBODY IS GIVEN THEM',
      !(beforeCover.tasks.list || []).some(function (t) { return t.id === 'ZZT-CV1'; }) &&
      tickBefore.status === 403,
      JSON.stringify({ shown: (beforeCover.tasks.list || [])
        .filter(function (t) { return t.id.indexOf('ZZT-CV') === 0; })
        .map(function (t) { return t.id; }), tick: tickBefore.status }));

  // ---- only an admin may hand them over -------------------------------
  const byUser = await cover({ absent_id: CV[0], cover_id: CV[1] }, CV[1], 'USER');
  chk('  and nobody may give themselves somebody else\u0027s roles',
      byUser.status === 403,
      JSON.stringify({ status: byUser.status, error: byUser.body.error }));

  const set = await cover({ absent_id: CV[0], cover_id: CV[1], note: 'resigned' });
  chk('AN ADMIN HANDS THEM OVER, AND IS TOLD HOW MANY',
      set.status === 200 && set.body.ok === true && set.body.roles === 2 &&
      set.body.absentName === 'Covia Absent' && set.body.coverName === 'Coventry Cover',
      JSON.stringify({ status: set.status, roles: set.body.roles,
                       error: set.body.error }));

  // ---- the one only the absent person is named on ---------------------
  const afterHand = await screen(CV[1]);
  const tickAfter = await tick(CV[1], 'ZZT-CV1', 0);
  const landed = await squaresOn('ZZT-CV1');
  chk('A ROLE ONLY THE ABSENT PERSON HOLDS CAN NOW BE SEEN AND TICKED',
      (afterHand.tasks.list || []).some(function (t) { return t.id === 'ZZT-CV1'; }) &&
      tickAfter.status === 200,
      JSON.stringify({ shown: (afterHand.tasks.list || [])
        .some(function (t) { return t.id === 'ZZT-CV1'; }), tick: tickAfter.status }));

  /*
    AND THE MARK LANDS ON THE ABSENT PERSON'S SQUARE, not the one
    covering. The workbook says whose role it is and that does not change
    because somebody is standing in - which is also what makes handing it
    back a single deleted row rather than a correction exercise.
  */
  chk('  and the mark is recorded against the person whose role it is',
      landed.length === 1 && landed[0].owner_id === CV[0] &&
      landed[0].marks.charAt(0) === 'Y',
      JSON.stringify(landed));

  chk('  while by_id still says who actually pressed it',
      landed.length === 1 && landed[0].by_id === CV[1],
      JSON.stringify(landed.map(function (r) { return r.by_id; })));

  /*
    AND THE PERSON PRESSING SEES IT. Without the overlay in readObjLog
    they are shown the shared row - blank - so the press is recorded
    correctly and the screen says it was not. That is indistinguishable
    from a broken button.
  */
  const sawIt = await screen(CV[1]);
  const cv1 = (sawIt.tasks.list || []).filter(function (t) { return t.id === 'ZZT-CV1'; })[0];
  chk('  and the person who pressed it can see that it took',
      !!cv1 && cv1.marks.charAt(0) === 'Y', JSON.stringify(cv1 && cv1.marks));

  // ---- the OJT-005 shape: both named ----------------------------------
  const tickBoth = await tick(CV[1], 'ZZT-CV2', 0);
  const bothSquares = await squaresOn('ZZT-CV2');
  chk('WHERE BOTH ARE NAMED, ONE PRESS MARKS BOTH SQUARES',
      tickBoth.status === 200 && bothSquares.length === 2 &&
      bothSquares.map(function (r) { return r.owner_id; }).join(',') ===
        [CV[0], CV[1]].sort().join(',') &&
      bothSquares.every(function (r) { return r.marks.charAt(0) === 'Y'; }),
      JSON.stringify(bothSquares));

  /*
    AND THE PRESSER IS SHOWN THEIR OWN. On an objective both are named
    on, the absent person's square is also marked - but the one square
    the page draws must be the presser's, or two people's work would read
    as one person's.
  */
  const ownView = await screen(CV[1]);
  const cv2 = (ownView.tasks.list || []).filter(function (t) { return t.id === 'ZZT-CV2'; })[0];
  const mineRow = bothSquares.filter(function (r) { return r.owner_id === CV[1]; })[0];
  chk('  and the square the presser is shown is their own',
      !!cv2 && !!mineRow && cv2.marks === mineRow.marks,
      JSON.stringify({ shown: cv2 && cv2.marks, own: mineRow && mineRow.marks }));

  // ---- unticking takes both back --------------------------------------
  const unt = await fetch(B + '/api/objectives/tick-task', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, asMe(CV[1])),
    body: JSON.stringify({ task_id: 'ZZT-CV2', period: PERIOD, slot: 0, mark: '' }) });
  const untBody = await unt.json();
  const clearedBoth = await squaresOn('ZZT-CV2');
  chk('  and clearing it clears both, not just the presser\u0027s',
      untBody.ok === true && clearedBoth.length === 2 &&
      clearedBoth.every(function (r) { return r.marks.charAt(0) !== 'Y'; }),
      JSON.stringify(clearedBoth.map(function (r) { return r.marks; })));

  // ---- a note goes where its tick goes ---------------------------------
  const noteR = await fetch(B + '/api/objectives/note', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, asMe(CV[1])),
    body: JSON.stringify({ kind: 'TASK', ref_id: 'ZZT-CV1', period: PERIOD,
                           slot: 0, note: 'done while covering' }) });
  const noteBody = await noteR.json();
  const coverNotes = await db.query(
    "SELECT owner_id, notes FROM obj_log WHERE ref_id = 'ZZT-CV1' AND owner_id <> ''");
  chk('A NOTE IS KEPT WHERE ITS TICK IS KEPT',
      noteBody.ok === true && coverNotes.length === 1 &&
      coverNotes[0].owner_id === CV[0] &&
      (coverNotes[0].notes || {})['0'] &&
      coverNotes[0].notes['0'].t === 'done while covering' &&
      coverNotes[0].notes['0'].id === CV[1],
      JSON.stringify(coverNotes.map(function (r) {
        return { owner: r.owner_id, note: (r.notes || {})['0'] }; })));

  // ---- chains are refused, in both directions -------------------------
  const chainA = await cover({ absent_id: CV[1], cover_id: CV[2] });
  chk('SOMEBODY ALREADY HOLDING ROLES CANNOT HAND THEIR OWN ON',
      chainA.status === 400 && /currently covering/.test(chainA.body.error || ''),
      JSON.stringify({ status: chainA.status, error: chainA.body.error }));

  const chainB = await cover({ absent_id: CV[2], cover_id: CV[0] });
  chk('  and somebody who is away cannot be given anybody else\u0027s',
      chainB.status === 400 && /away themselves/.test(chainB.body.error || ''),
      JSON.stringify({ status: chainB.status, error: chainB.body.error }));

  /*
    AND NOBODY COVERS THEMSELVES - ASKED OF SOMEBODY WITH NO COVER ROW.

    This used to ask it of CV[0], who by this point IS being covered. So
    the request was refused by the CHAIN guard, and deleting the
    self-check changed nothing: the sweep walked past it. A case that is
    refused by a different rule from the one under test is not a test of
    that rule.

    The message is required as well as the status. Without the guard the
    insert reaches the table's own CHECK, which refuses it too - as a 500
    with a constraint name in it. Right outcome, wrong way round, and
    the next person to see it would be debugging Postgres rather than
    reading a sentence.
  */
  const selfCover = await cover({ absent_id: CV[2], cover_id: CV[2] });
  chk('  and nobody covers their own roles',
      selfCover.status === 400 &&
      /cannot cover their own roles/.test(selfCover.body.error || ''),
      JSON.stringify({ status: selfCover.status, error: selfCover.body.error }));

  const ghostCover = await cover({ absent_id: '20990099', cover_id: CV[1] });
  chk('  and nobody outside the directory',
      ghostCover.status === 400 &&
      /not in the team directory/.test(ghostCover.body.error || ''),
      JSON.stringify({ status: ghostCover.status, error: ghostCover.body.error }));

  // ---- handing them back ----------------------------------------------
  const back = await fetch(B + '/api/objectives/cover/clear', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' },
                           asMe(IDS[0], 'MASTER')),
    body: JSON.stringify({ absent_id: CV[0] }) });
  const backBody = await back.json();
  const afterBack = await screen(CV[1]);
  chk('HANDING THEM BACK IS ONE DELETED ROW',
      backBody.ok === true &&
      !(afterBack.tasks.list || []).some(function (t) { return t.id === 'ZZT-CV1'; }),
      JSON.stringify({ ok: backBody.ok, stillShown: (afterBack.tasks.list || [])
        .some(function (t) { return t.id === 'ZZT-CV1'; }) }));

  /*
    AND THE WORK DONE MEANWHILE IS STILL THERE. It was recorded against
    the person whose role it is, so handing the role back hands back a
    month that has been kept up - which is the point of recording it
    there rather than against whoever was standing in.
  */
  const keptWork = await db.query(
    "SELECT marks FROM obj_log WHERE ref_id = 'ZZT-CV1' AND owner_id = $1", [CV[0]]);
  chk('  and the work recorded meanwhile stays with the role',
      keptWork.length === 1 && keptWork[0].marks.charAt(0) === 'Y',
      JSON.stringify(keptWork));

  const noCover = await fetch(B + '/api/objectives/cover/clear', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' },
                           asMe(IDS[0], 'MASTER')),
    body: JSON.stringify({ absent_id: CV[2] }) });
  chk('  and handing back what nobody holds says so',
      noCover.status === 400, String(noCover.status));

  await db.query('DELETE FROM obj_cover   WHERE absent_id = ANY($1) OR cover_id = ANY($1)', [CV]);
  await db.query('DELETE FROM obj_log     WHERE ref_id LIKE $1', [OID + '%']);
  await db.query('DELETE FROM obj_person  WHERE short_name = ANY($1)', [CVN.concat(SIDN)]);
  await db.query('DELETE FROM team        WHERE employee_id = ANY($1)', [CV.concat(SID)]);


  /* clean up, taking only this suite's own marks */
  await db.query('DELETE FROM obj_task_owner WHERE objective_id LIKE $1', [OID + '%']);
  await db.query('DELETE FROM obj_task      WHERE objective_id LIKE $1', [OID + '%']);
  await db.query('DELETE FROM obj_person    WHERE employee_id  = ANY($1)', [IDS]);
  await db.query('DELETE FROM obj_person    WHERE short_name   = ANY($1)', [SHORT]);
  await db.query('DELETE FROM team          WHERE employee_id  = ANY($1)', [IDS]);

  const left = await db.query(
    'SELECT count(*)::int AS n FROM obj_task WHERE objective_id LIKE $1', [OID + '%']);
  chk('THIS SUITE LEAVES NOTHING BEHIND',
      left[0].n === 0, left[0].n + ' row(s) left');

  console.log('');
  console.log('  ' + (total - bad) + ' passed, ' + bad + ' failed');
  console.log('');
  await db.pool.end();
  process.exit(bad ? 1 : 0);
})();
