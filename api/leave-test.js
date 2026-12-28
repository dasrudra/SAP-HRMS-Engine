/**
 * leave-test.js - the annual leave rules.
 * ===========================================================================
 *
 * NEEDS NOTHING. No server, no database, no browser.
 *
 *     terminal 2:   node leave-test.js
 *
 * ---------------------------------------------------------------------------
 * WHY THIS FILE IS THE IMPORTANT ONE
 * ---------------------------------------------------------------------------
 *
 * The screen can be wrong and somebody will notice within a day, because a
 * screen is looked at. The arithmetic can be wrong for a year: a balance
 * that is one day out looks exactly like a balance that is right, and the
 * person it belongs to has no way of checking it. By the time anybody
 * disagrees with a figure, the rows it came from are a year old.
 *
 * So the rules get tested before anything is built on them, and every
 * assertion below has been shown to fail when the rule it checks is broken
 * on purpose. An assertion that passes whatever the code does is worse than
 * no assertion, because it is also a claim that somebody checked.
 *
 * ---------------------------------------------------------------------------
 * THE RULES, AS GIVEN
 * ---------------------------------------------------------------------------
 *
 *   1. Casual 10 and sick 14, in full, from the day a person joins. No
 *      pro-rata.
 *   2. Earned: last year's workdays / 18, up to the next half day.
 *   3. A half-day leave spends 0.5 day of casual leave, and earned leave
 *      once casual is finished.
 *   4. Late arrival, early leave and LWP are counted and spend nothing.
 *   5. Only Approved counts.
 *   6. No carry-over. The record starts at January 2027.
 */

'use strict';

const leave = require('./leave');

let pass = 0, fail = 0;

function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail !== undefined ? '   ' + detail : '')); }
}

/* A person, as the team table hands one over. */
function person(id, joined, active) {
  /* 288 workdays a year is 16 days of earned leave the year after */
  return { employee_id: id, joined: joined,
           workdays: { 2026: 288, 2027: 288 }, active: (active === undefined ? true : active) };
}

/* A row, as leave_tx holds one. */
let rowSeq = 0;
function row(emp, from, type, qty, status, to) {
  return { id: ++rowSeq, employee_id: emp, date_from: from, date_to: to || null,
           leave_type: type, qty: qty, status: status || 'Approved', remarks: '' };
}

/* The figure one allowance actually cost, after every rule. */
function spent(p, rows, year, key) {
  return leave.usage(rows, year, p.employee_id).spent[key];
}
function left(p, rows, year, key) {
  return leave.round1(leave.entitlement(p, key, year) - spent(p, rows, year, key));
}


console.log('');
console.log('  leave');

// ===========================================================================
console.log('');
console.log('  Earned leave is last year\'s workdays divided by 18');
// ===========================================================================
check('A PART UP TO A HALF IS A HALF DAY, and a part over a half a whole one',
      [[1.44 * 18, 1.5], [1.65 * 18, 2], [260, 14.5], [261, 14.5], [262, 15],
       [252, 14], [222.5, 12.5], [0, 0]].every(function (c) {
        return leave.earnedFrom(c[0]) === c[1]; }));
check('THIS YEAR\'S WORKDAYS ARE NEXT YEAR\'S LEAVE',
      leave.entitlement({ workdays: { 2026: 260 } }, 'EL', 2027) === 14.5 &&
      leave.entitlement({ workdays: { 2026: 260 } }, 'EL', 2028) === 0);
check('2025\'s, once recorded, are the leave of 2026',
      leave.entitlement({ workdays: { 2025: 240 } }, 'EL', 2026) === 13.5);
check('WITHOUT THEM 2026 IS NOT KNOWN, and its own workdays are not used',
      leave.entitlement({ workdays: { 2026: 260 } }, 'EL', 2026) === null &&
      leave.entitlement({}, 'EL', 2026) === null &&
      leave.entitlement({ workdays: { 2027: 260 } }, 'EL', 2027) === 0);
const open26 = leave.position({ workdays: { 2026: 242 } },
  [{ leave_type: 'EL', qty: 15, status: 'Approved', date_from: '2026-05-01' },
   { leave_type: 'SL', qty: 4, status: 'Approved', date_from: '2026-06-01' }],
  2026);
check('  so what was taken is said and no balance, never one under nought',
      open26.lines[0].spent === 15 && open26.lines[0].left === null &&
      open26.lines[0].negative === false && open26.lines[0].earned === null &&
      open26.totals.partial && open26.totals.spent === 19 &&
      open26.totals.allowed === 24 && open26.totals.left === 20,
      JSON.stringify(open26.totals));
check('A FIGURE THAT IS KNOWN WINS, for its own year only',
      leave.entitlement({ workdays: { 2026: 257 }, elKnown: { 2026: 1 } },
                        'EL', 2026) === 1 &&
      leave.entitlement({ workdays: { 2026: 257 }, elKnown: { 2026: 1 } },
                        'EL', 2027) === 14.5);
check('NO WORKDAYS IS NO EARNED LEAVE from 2027, and casual is untouched',
      leave.entitlement({}, 'EL', 2027) === 0 &&
      leave.entitlement({}, 'CL', 2027) === 10);
check('A NEWER FIGURE STANDS IN FRONT OF THE OLDER ONES IT COVERS',
      leave.standing([
        { id: 1, from: '2026-01-01', to: '2026-11-30' },
        { id: 2, from: '2026-12-01', to: '2026-12-31' }]).length === 2 &&
      leave.standing([
        { id: 1, from: '2026-01-01', to: '2026-11-30' },
        { id: 2, from: '2026-12-01', to: '2026-12-31' },
        { id: 3, from: '2026-01-01', to: '2026-12-31' }])
        .map(function (r) { return r.id; }).join() === '3');

console.log('');
console.log('  Nobody is pro-rated');
// ===========================================================================
/*
  Everybody below has 288 workdays behind them, which is 16 days.

  An earlier draft gated earned leave on a year of service. These cases are
  what that rule's removal means in numbers.
*/
const sept = person('20990006', '2027-09-01');
const oldHand = person('20990001', '2019-03-11');

check('somebody who joined years ago has 16 earned, 10 casual, 14 sick',
      leave.entitlement(oldHand, 'EL', 2027) === 16 &&
      leave.entitlement(oldHand, 'CL', 2027) === 10 &&
      leave.entitlement(oldHand, 'SL', 2027) === 14,
      [leave.entitlement(oldHand, 'EL', 2027),
       leave.entitlement(oldHand, 'CL', 2027),
       leave.entitlement(oldHand, 'SL', 2027)].join('/'));

check('A SEPTEMBER 2027 JOINER HAS THE SAME 16 EARNED IN 2027 - no service test',
      leave.entitlement(sept, 'EL', 2027) === 16,
      leave.entitlement(sept, 'EL', 2027));

check('  and all 10 casual days, not four months of them',
      leave.entitlement(sept, 'CL', 2027) === 10,
      leave.entitlement(sept, 'CL', 2027));

check('  and all 14 sick days',
      leave.entitlement(sept, 'SL', 2027) === 14,
      leave.entitlement(sept, 'SL', 2027));

check('somebody joining on 31 December gets the whole year as well',
      leave.entitlement(person('1', '2027-12-31'), 'EL', 2027) === 16);

/*
  THE ONE THING A JOINING DATE STILL TAKES AWAY. Somebody who starts in
  2028 has no 2027 leave to show, and the year is the only part of the date
  that matters for it.
*/
check('A KNOWN JOINING DATE IN A LATER YEAR MEANS NO ALLOWANCE THAT YEAR',
      leave.entitlement(person('1', '2028-02-01'), 'EL', 2027) === 0 &&
      leave.entitlement(person('1', '2028-02-01'), 'CL', 2027) === 0 &&
      leave.entitlement(person('1', '2028-02-01'), 'SL', 2027) === 0);

check('  and the full allowance once that year arrives',
      leave.entitlement(person('1', '2028-02-01'), 'EL', 2028) === 16);

/*
  AND A BLANK JOINING DATE IS NOT A LATER ONE.

  team has carried no joining dates at all until now. Reading blank as "not
  employed" would show every one of the 36 a screen full of zeroes, which
  is the single most likely way this whole feature could look broken on the
  day it is switched on.
*/
check('A ROW WITH NO JOINING DATE GETS THE FULL ALLOWANCE, not zero',
      leave.entitlement(person('1', ''), 'EL', 2027) === 16 &&
      leave.entitlement(person('1', ''), 'CL', 2027) === 10,
      leave.entitlement(person('1', ''), 'EL', 2027));

check('  and so does one whose joining date is not a date',
      leave.entitlement(person('1', 'last March'), 'EL', 2027) === 16);

check('  and so does a directory row with no joining field at all',
      leave.entitlement({ employee_id: '9' }, 'SL', 2027) === 14);

/* The directory stores joining_date as a Date in some shapes. */
check('a Date object is read as well as a string',
      leave.entitlement({ joining_date: new Date('2028-02-01T00:00:00Z') },
                        'EL', 2027) === 0);

check('the counted types have no allowance to be entitled to',
      leave.entitlement(sept, 'LA', 2027) === 0 &&
      leave.entitlement(sept, 'LWP', 2027) === 0 &&
      leave.entitlement(sept, 'HD', 2027) === 0);

// ===========================================================================
console.log('');
console.log('  Only Approved counts');
// ===========================================================================
const p1 = person('20990001', '2019-03-11');

check('an approved casual day is spent',
      spent(p1, [row('20990001', '2027-01-05', 'CL', 1)], 2027, 'CL') === 1);

check('A PENDING ROW CHANGES NOTHING - it is stored, listed, and not counted',
      spent(p1, [row('20990001', '2027-01-05', 'CL', 3, 'Pending')], 2027, 'CL') === 0,
      spent(p1, [row('20990001', '2027-01-05', 'CL', 3, 'Pending')], 2027, 'CL'));

check('A REJECTED ROW CHANGES NOTHING EITHER',
      spent(p1, [row('20990001', '2027-01-05', 'CL', 3, 'Rejected')], 2027, 'CL') === 0);

check('and a status nobody recognises is not quietly treated as approved',
      spent(p1, [row('20990001', '2027-01-05', 'CL', 3, 'approved')], 2027, 'CL') === 0);

// ===========================================================================
console.log('');
console.log('  A row belongs to one person and one year');
// ===========================================================================
const mixed = [
  row('20990001', '2027-02-12', 'EL', 3),
  row('20990002', '2027-02-12', 'EL', 9),      /* somebody else */
  row('20990001', '2028-02-12', 'EL', 7)       /* another year */
];

check('ANOTHER PERSON\'S LEAVE IS NOT ON THIS BALANCE',
      spent(p1, mixed, 2027, 'EL') === 3,
      spent(p1, mixed, 2027, 'EL'));

check('AND NEITHER IS NEXT YEAR\'S',
      spent(p1, mixed, 2028, 'EL') === 7,
      spent(p1, mixed, 2028, 'EL'));

check('a row with an unknown leave type spends nothing',
      spent(p1, [row('20990001', '2027-02-12', 'ANNUAL', 5)], 2027, 'EL') === 0);

// ===========================================================================
console.log('');
console.log('  The half-day rule: casual first, then earned');
// ===========================================================================
/*
  "If anyone takes 1 half-day leave, 0.5 day will be deducted for every
  half-day leave from Casual Leave; if there is no Casual Leave left, then
  it will be deducted from Earned Leave."

  Each case below is one reading of that sentence, and together they pin
  down the boundary: what fits in casual, what does not, and what happens
  when casual was already gone before the half-days arrived.
*/
function halfCase(clDays, hdCount) {
  const rows = [];
  if (clDays) rows.push(row('20990001', '2027-05-16', 'CL', clDays));
  if (hdCount) rows.push(row('20990001', '2027-06-02', 'HD', hdCount));
  return leave.usage(rows, 2027, '20990001');
}

let u = halfCase(8, 6);                       /* 3 days of half-days, 2 of room */
check('8 CASUAL USED + 6 HALF-DAYS: 2 days fit in casual, 1 goes to earned',
      u.halfFromCasual === 2 && u.halfFromEarned === 1,
      JSON.stringify({ casual: u.halfFromCasual, earned: u.halfFromEarned }));
check('  so casual is exactly used up at 10',
      u.spent.CL === 10, u.spent.CL);
check('  AND EARNED HAS BEEN SPENT WITHOUT A SINGLE EARNED ROW',
      u.spent.EL === 1, u.spent.EL);

u = halfCase(7, 2);                           /* 1 day, 3 of room */
check('7 CASUAL + 2 HALF-DAYS: all of it fits in casual, earned untouched',
      u.halfFromCasual === 1 && u.halfFromEarned === 0 && u.spent.EL === 0,
      JSON.stringify({ casual: u.halfFromCasual, earned: u.halfFromEarned }));

u = halfCase(10, 4);                          /* no room at all */
check('CASUAL ALREADY AT 10: every half-day goes straight to earned',
      u.halfFromCasual === 0 && u.halfFromEarned === 2,
      JSON.stringify({ casual: u.halfFromCasual, earned: u.halfFromEarned }));

u = halfCase(0, 30);                          /* more half-days than casual */
check('30 HALF-DAYS AND NOTHING ELSE: 10 days fill casual, 5 spill to earned',
      u.halfFromCasual === 10 && u.halfFromEarned === 5,
      JSON.stringify({ casual: u.halfFromCasual, earned: u.halfFromEarned }));

u = halfCase(0, 1);
check('one half-day is half a day, not a day',
      u.halfDays === 0.5 && u.spent.CL === 0.5, JSON.stringify(u.spent));

u = halfCase(0, 0);
check('no half-days spends nothing anywhere',
      u.halfDays === 0 && u.spent.CL === 0 && u.spent.EL === 0);

// ===========================================================================
console.log('');
console.log('  An ordinary casual overdraft stays in casual');
// ===========================================================================
/*
  THE DISTINCTION MOST LIKELY TO BE MISREMEMBERED. The spill was given as a
  rule about half-days. A plain casual row that runs past 10 does NOT move
  to earned leave - it goes negative and shows red, which is what the
  workbook does too.
*/
u = halfCase(12, 0);
check('12 CASUAL DAYS AND NO HALF-DAYS: casual is overdrawn at 12',
      u.spent.CL === 12, u.spent.CL);
check('  AND EARNED LEAVE IS UNTOUCHED - the overflow did not move',
      u.spent.EL === 0, u.spent.EL);
check('  which shows on the balance as negative, not as zero',
      left(p1, [row('20990001', '2027-05-16', 'CL', 12)], 2027, 'CL') === -2,
      left(p1, [row('20990001', '2027-05-16', 'CL', 12)], 2027, 'CL'));

u = halfCase(12, 2);
check('and when casual is ALREADY overdrawn, half-days still go to earned',
      u.halfFromCasual === 0 && u.halfFromEarned === 1 && u.spent.CL === 12,
      JSON.stringify({ casual: u.halfFromCasual, earned: u.halfFromEarned, cl: u.spent.CL }));

// ===========================================================================
console.log('');
console.log('  A new joiner has no earned leave for a half-day to spill into');
// ===========================================================================
/*
  The two rules meet here, and the answer is a negative earned balance for
  somebody who has no earned allowance at all. That is correct and it is
  visible: it is exactly the case where somebody should be told to stop
  taking half-days.
*/
const joiner = person('20990003', '2027-04-15');
const joinerRows = [
  row('20990003', '2027-05-16', 'CL', 9),
  row('20990003', '2027-07-06', 'HD', 4)      /* 2 days, 1 of room */
];
u = leave.usage(joinerRows, 2027, '20990003');
check('9 casual + 4 half-days: 1 day fits, 1 day spills',
      u.halfFromCasual === 1 && u.halfFromEarned === 1,
      JSON.stringify({ casual: u.halfFromCasual, earned: u.halfFromEarned }));
check('and the spill comes off a 2027 joiner\'s FULL 16, not off nothing',
      left(joiner, joinerRows, 2027, 'EL') === 15,
      left(joiner, joinerRows, 2027, 'EL'));

// ===========================================================================
console.log('');
console.log('  Late arrival, early leave and LWP spend nothing');
// ===========================================================================
const counters = [
  row('20990001', '2027-06-10', 'LA', 3),
  row('20990001', '2027-07-08', 'EE', 2),
  row('20990001', '2027-09-14', 'LWP', 2)
];
u = leave.usage(counters, 2027, '20990001');

check('NO ALLOWANCE IS TOUCHED BY ANY OF THE THREE',
      u.spent.EL === 0 && u.spent.CL === 0 && u.spent.SL === 0,
      JSON.stringify(u.spent));

check('  but they are counted, which is the whole point of recording them',
      u.counted.LA === 3 && u.counted.EE === 2 && u.counted.LWP === 2,
      JSON.stringify(u.counted));

check('and LWP does not quietly become leave - it is unpaid',
      left(p1, counters, 2027, 'EL') === 16 && left(p1, counters, 2027, 'CL') === 10);

/*
  HALF-DAY IS IN BOTH LISTS, which is not a mistake. It is counted like the
  other three AND it spends an allowance, so a screen showing "6 half-days"
  and a balance 3 days lighter is showing one fact twice, correctly.
*/
u = halfCase(0, 6);
check('A HALF-DAY IS COUNTED AS WELL AS SPENT - both, not either',
      u.counted.HD === 6 && u.spent.CL === 3,
      JSON.stringify({ counted: u.counted.HD, spentCL: u.spent.CL }));

// ===========================================================================
console.log('');
console.log('  Tenths of a day add up to tenths');
// ===========================================================================
/*
  qty is numeric(5,1), so 0.1 is a legal quantity, and 0.1 + 0.2 in binary
  floating point is 0.30000000000000004. Left alone that reaches the screen
  as a balance of 9.699999999999999 days.
*/
u = leave.usage([
  row('20990001', '2027-01-05', 'CL', 0.1),
  row('20990001', '2027-01-06', 'CL', 0.2)
], 2027, '20990001');
check('0.1 + 0.2 IS 0.3, not 0.30000000000000004',
      u.spent.CL === 0.3, u.spent.CL);
check('  and the balance left is a figure a person can read',
      left(p1, [row('20990001', '2027-01-05', 'CL', 0.1),
                row('20990001', '2027-01-06', 'CL', 0.2)], 2027, 'CL') === 9.7,
      left(p1, [row('20990001', '2027-01-05', 'CL', 0.1),
                row('20990001', '2027-01-06', 'CL', 0.2)], 2027, 'CL'));

// ===========================================================================
console.log('');
console.log('  The unsaved row goes through the same arithmetic');
// ===========================================================================
/*
  The screen shows the balance the form is about to produce before the
  button is pressed. It must go through these rules and not through a
  second copy of them on the page, because the second copy is the one that
  will be a day out.
*/
const saved = [row('20990001', '2027-05-16', 'CL', 8)];
const pending = { employee_id: '20990001', date_from: '2027-06-02',
                  leave_type: 'HD', qty: 6, status: 'Approved' };
const after = leave.usage(saved, 2027, '20990001', pending);
check('AN UNSAVED HALF-DAY ROW SPILLS EXACTLY AS A SAVED ONE WOULD',
      after.halfFromCasual === 2 && after.halfFromEarned === 1,
      JSON.stringify({ casual: after.halfFromCasual, earned: after.halfFromEarned }));

const notYet = leave.usage(saved, 2027, '20990001');
check('  and leaving it out leaves the balance where it was',
      notYet.spent.EL === 0 && notYet.spent.CL === 8,
      JSON.stringify(notYet.spent));

check('an unsaved row for somebody else is not counted here',
      leave.usage(saved, 2027, '20990001',
        { employee_id: '20990002', date_from: '2027-06-02', leave_type: 'CL',
          qty: 5, status: 'Approved' }).spent.CL === 8);

check('nor is an unsaved row in another year',
      leave.usage(saved, 2027, '20990001',
        { employee_id: '20990001', date_from: '2028-06-02', leave_type: 'CL',
          qty: 5, status: 'Approved' }).spent.CL === 8);

// ===========================================================================
console.log('');
console.log('  One person\'s whole position');
// ===========================================================================
const full = [
  row('20990001', '2027-01-05', 'CL', 1),
  row('20990001', '2027-05-16', 'CL', 7, 'Approved', '2027-05-22'),
  row('20990001', '2027-02-12', 'EL', 3, 'Approved', '2027-02-14'),
  row('20990001', '2027-03-09', 'SL', 0.5),
  row('20990001', '2027-06-02', 'HD', 6),
  row('20990001', '2027-06-10', 'LA', 3)
];
const pos = leave.position(p1, full, 2027);
const line = {};
pos.lines.forEach(function (l) { line[l.key] = l; });

check('earned: 16 allowed, 3 taken, 1 from half-days, 12 left',
      line.EL.allowed === 16 && line.EL.taken === 3 &&
      line.EL.fromHalfDays === 1 && line.EL.left === 12,
      JSON.stringify(line.EL));

check('casual: 10 allowed, 8 taken, 2 from half-days, nothing left',
      line.CL.allowed === 10 && line.CL.taken === 8 &&
      line.CL.fromHalfDays === 2 && line.CL.left === 0,
      JSON.stringify(line.CL));

check('sick: 14 allowed, half a day taken, 13.5 left',
      line.SL.allowed === 14 && line.SL.left === 13.5,
      JSON.stringify(line.SL));

/*
  16 + 10 + 14 allowed. Spent is 4 earned (3 rows + 1 spilled half-day),
  10 casual (8 rows + 2 half-days) and half a day sick: 14.5, not the 12
  the rows add up to on their own. The half-day rule is the difference, and
  this assertion is here because the first version of it said 12 - the
  totals were right and the arithmetic in the test was not.
*/
check('THE TOTALS ARE THE SUM OF THE LINES AND NOT A SEPARATE CALCULATION',
      pos.totals.allowed === 40 && pos.totals.spent === 14.5 &&
      pos.totals.left === 25.5,
      JSON.stringify(pos.totals));

check('  and they agree with the lines added up by hand',
      pos.totals.spent ===
        leave.round1(pos.lines.reduce(function (s, l) { return s + l.spent; }, 0)) &&
      pos.totals.left ===
        leave.round1(pos.lines.reduce(function (s, l) { return s + l.left; }, 0)),
      JSON.stringify(pos.lines.map(function (l) { return l.key + ':' + l.spent; })));

check('  and the counted types come back with their units',
      pos.counted.length === 4 &&
      pos.counted[0].key === 'HD' && pos.counted[0].unit === 'half-days' &&
      pos.counted[1].key === 'LA' && pos.counted[1].total === 3,
      JSON.stringify(pos.counted));

check('a line knows when it is negative, so the screen need not work it out',
      leave.position(p1, [row('20990001', '2027-05-16', 'CL', 12)], 2027)
        .lines.filter(function (l) { return l.key === 'CL'; })[0].negative === true);

/*
  A DIRECTORY ROW WITH NO JOINING DATE IS A WHOLE, ORDINARY POSITION.

  team has carried no joining_date column until now, so this is not a
  hypothetical: on the day the screen is switched on, most rows will have
  none. Every figure must come out exactly as it does for somebody whose
  date is known.
*/
const undated = { employee_id: '20990009', full_name: 'no date',
                  workdays: { 2026: 288 } };
const undatedPos = leave.position(undated, [], 2027);
check('A ROW WITH NO JOINING DATE SHOWS THE FULL 40 DAYS, not zeroes',
      undatedPos.totals.allowed === 40 && undatedPos.totals.left === 40,
      JSON.stringify(undatedPos.totals));

check('  with all three allowances in place',
      undatedPos.lines.map(function (l) { return l.allowed; }).join('/') === '16/10/14',
      undatedPos.lines.map(function (l) { return l.allowed; }).join('/'));

check('  and a known joining date gives exactly the same figures',
      JSON.stringify(leave.position(p1, [], 2027).totals) ===
      JSON.stringify(undatedPos.totals),
      JSON.stringify(leave.position(p1, [], 2027).totals));

// ===========================================================================
console.log('');
console.log('  Recording for everybody at once');
// ===========================================================================
/*
  Seven casual days dated May must not land on somebody who starts in
  September, and must not land on somebody who has left. The preview says
  who is skipped BEFORE the button is pressed, because afterwards it is 36
  rows to inspect.
*/
const team = [
  person('20990001', '2019-03-11'),
  person('20990002', '2022-07-01'),
  person('20990003', '2027-04-15'),
  person('20990006', '2027-09-01'),
  person('20990008', '2018-08-30', false)      /* left the company */
];

const hit = leave.bulkTargets(team, '2027-05-16', 2027);
const miss = leave.bulkSkipped(team, '2027-05-16', 2027);

check('A MAY ENTRY REACHES THE THREE PEOPLE WHO WERE THERE IN MAY',
      hit.length === 3 &&
      hit.map(function (p) { return p.employee_id; }).join(',') ===
        '20990001,20990002,20990003',
      hit.map(function (p) { return p.employee_id; }).join(','));

check('  THE SEPTEMBER JOINER IS SKIPPED, not given leave before they started',
      miss.some(function (m) { return m.person.employee_id === '20990006'; }),
      JSON.stringify(miss.map(function (m) { return m.person.employee_id; })));

check('  AND SO IS THE PERSON WHO HAS LEFT',
      miss.some(function (m) { return m.person.employee_id === '20990008' &&
        /inactive/.test(m.why); }),
      JSON.stringify(miss));

check('every skipped person comes back with a reason, not just a count',
      miss.length === 2 && miss.every(function (m) { return m.why && m.why.length > 8; }),
      JSON.stringify(miss.map(function (m) { return m.why; })));

check('  and the reason for a late joiner names the date they are measured against',
      miss.filter(function (m) { return m.person.employee_id === '20990006'; })[0]
          .why.indexOf('2027-05-16') !== -1,
      miss.filter(function (m) { return m.person.employee_id === '20990006'; })[0].why);

check('nobody is skipped and nobody is hit twice',
      hit.length + miss.length === team.length);

/*
  A DIRECTORY ROW WITH NO ACTIVE FLAG IS CURRENT STAFF, not a leaver.

  team.is_active is new, and a query that does not select it - or a row
  written before the column existed - arrives here with the flag absent.
  Reading absent as "inactive" would make a bulk entry quietly reach
  nobody at all, which looks exactly like a working screen that saved
  nothing.
*/
check('A ROW WITH NO ACTIVE FLAG AT ALL IS TREATED AS STILL EMPLOYED',
      leave.bulkTargets([{ employee_id: '20990010', joined: '2020-01-01' }],
                        '2027-05-16', 2027).length === 1,
      leave.bulkTargets([{ employee_id: '20990010', joined: '2020-01-01' }],
                        '2027-05-16', 2027).length);

check('  and is_active is read as well as active',
      leave.bulkTargets([{ employee_id: '20990011', joined: '2020-01-01',
                           is_active: false }], '2027-05-16', 2027).length === 0 &&
      leave.bulkTargets([{ employee_id: '20990012', joined: '2020-01-01',
                           is_active: true }], '2027-05-16', 2027).length === 1);

/*
  A DATELESS ROW IS REACHED, NOT SKIPPED.

  This is the reverse of what it used to be, and the reverse is right. A
  joining date is a reason to EXCLUDE somebody from an entry dated before
  they arrived; not having one is not a reason to exclude them from
  anything. With the old behaviour and an empty joining_date column - which
  is the state the directory is actually in - every bulk entry would have
  reached nobody at all, and looked exactly like a working screen that
  saved nothing.
*/
check('A ROW WITH NO JOINING DATE IS REACHED BY A BULK ENTRY',
      leave.bulkTargets([{ employee_id: '20990013' }], '2027-05-16', 2027)
        .length === 1,
      leave.bulkTargets([{ employee_id: '20990013' }], '2027-05-16', 2027).length);

check('  and is not also reported as skipped',
      leave.bulkSkipped([{ employee_id: '20990013' }], '2027-05-16', 2027)
        .length === 0,
      JSON.stringify(leave.bulkSkipped([{ employee_id: '20990013' }],
                                       '2027-05-16', 2027)));

/*
  The year check in bulkTargets looks redundant beside the date comparison
  under it - '2028-03-01' is already greater than any 2027 date - and it is
  not: with no start date given, the date comparison has nothing to compare
  against and only the year stands between a 2027 entry and somebody who
  starts in 2028.
*/
check('with no start date at all, a 2028 joiner is still left out of 2027',
      leave.bulkTargets([person('1', '2028-03-01')], '', 2027).length === 0,
      leave.bulkTargets([person('1', '2028-03-01')], '', 2027).length);

check('AN EMPTY joining_date COLUMN STILL REACHES THE WHOLE TEAM',
      leave.bulkTargets([{ employee_id: '1' }, { employee_id: '2' },
                         { employee_id: '3' }], '2027-05-16', 2027).length === 3,
      leave.bulkTargets([{ employee_id: '1' }, { employee_id: '2' },
                         { employee_id: '3' }], '2027-05-16', 2027).length);

/*
  THE TWO FUNCTIONS MUST AGREE, which is a stronger claim than either of
  them being right on its own.

  The preview draws bulkSkipped and the write loops over bulkTargets. If a
  person can appear in both - a dateless directory row did, before this
  assertion - the screen says "skipped" and then records the row anyway,
  and the figure nobody can explain is the one nobody was warned about.
*/
const ragged = [
  person('20990001', '2019-03-11'),
  person('20990006', '2027-09-01'),
  person('20990008', '2018-08-30', false),
  { employee_id: '20990013' },                      /* no joining date */
  { employee_id: '20990014', joined: '2020-01-01' } /* no active flag */
];
const rHit = leave.bulkTargets(ragged, '2027-05-16', 2027);
const rMiss = leave.bulkSkipped(ragged, '2027-05-16', 2027);

check('a dateless row and a flagless row are both reached',
      rHit.some(function (p) { return p.employee_id === '20990013'; }) &&
      rHit.some(function (p) { return p.employee_id === '20990014'; }),
      rHit.map(function (p) { return p.employee_id; }).join(','));

check('EVERY PERSON IS IN EXACTLY ONE OF THE TWO LISTS',
      rHit.length + rMiss.length === ragged.length &&
      rHit.every(function (p) {
        return rMiss.every(function (m) {
          return m.person.employee_id !== p.employee_id;
        });
      }),
      'hit ' + rHit.map(function (p) { return p.employee_id; }).join(',') +
      ' / skipped ' + rMiss.map(function (m) { return m.person.employee_id; }).join(','));

/* A January entry reaches fewer people than a December one. */
check('AN ENTRY EARLY IN THE YEAR REACHES FEWER PEOPLE THAN ONE LATE IN IT',
      leave.bulkTargets(team, '2027-01-02', 2027).length === 2 &&
      leave.bulkTargets(team, '2027-12-01', 2027).length === 4,
      leave.bulkTargets(team, '2027-01-02', 2027).length + ' then ' +
      leave.bulkTargets(team, '2027-12-01', 2027).length);

check('and in 2028 everybody still on the books is reached',
      leave.bulkTargets(team, '2028-03-01', 2028).length === 4);

// ===========================================================================
console.log('');
console.log('  A row is checked before it is written');
// ===========================================================================
function good() {
  return { employee_id: '20990001', date_from: '2027-05-16', date_to: '2027-05-22',
           leave_type: 'CL', qty: 7, status: 'Approved' };
}
function bad(change) {
  const r = good();
  Object.keys(change).forEach(function (k) { r[k] = change[k]; });
  return leave.problemWith(r);
}

check('a good row has nothing wrong with it',
      leave.problemWith(good()) === '', leave.problemWith(good()));
check('no employee is refused', bad({ employee_id: '' }) !== '');
check('AN UNKNOWN TYPE IS REFUSED, and the message says which',
      bad({ leave_type: 'Annual' }).indexOf('Annual') !== -1,
      bad({ leave_type: 'Annual' }));
check('a date that is not a date is refused', bad({ date_from: '16/05/2027' }) !== '');
check('AN END BEFORE THE START IS REFUSED',
      bad({ date_to: '2027-05-01' }) !== '', bad({ date_to: '2027-05-01' }));
check('a single day with no end date is fine',
      leave.problemWith(Object.assign(good(), { date_to: null })) === '');
check('zero is refused', bad({ qty: 0 }) !== '');
check('a negative quantity is refused', bad({ qty: -3 }) !== '');
check('half a day is allowed',
      leave.problemWith(Object.assign(good(), { qty: 0.5 })) === '');
check('A QUANTITY FINER THAN A TENTH IS REFUSED - the column cannot hold it',
      bad({ qty: 0.25 }) !== '', bad({ qty: 0.25 }));
check('a year and a half of leave is refused', bad({ qty: 400 }) !== '');
check('a status nobody recognises is refused', bad({ status: 'approved' }) !== '');
check('nothing at all is refused rather than crashing',
      leave.problemWith(null) !== '');

// ===========================================================================
console.log('');
console.log('  How long a range is');
// ===========================================================================
check('16 to 22 May is seven days, both ends counted',
      leave.spanDays('2027-05-16', '2027-05-22') === 7,
      leave.spanDays('2027-05-16', '2027-05-22'));
check('one day with no end date is one day',
      leave.spanDays('2027-05-16', null) === 1);
check('the same date twice is one day',
      leave.spanDays('2027-05-16', '2027-05-16') === 1);
check('a range across a month boundary is counted in days, not months',
      leave.spanDays('2027-02-23', '2027-03-04') === 10,
      leave.spanDays('2027-02-23', '2027-03-04'));
check('AND A RANGE ACROSS THE END OF FEBRUARY IN A LEAP YEAR IS RIGHT',
      leave.spanDays('2028-02-27', '2028-03-01') === 4,
      leave.spanDays('2028-02-27', '2028-03-01'));
check('a backwards range is zero, not a negative length',
      leave.spanDays('2027-05-22', '2027-05-16') === 0);

// ===========================================================================
console.log('');
console.log('  The allowances are what was asked for');
// ===========================================================================
/*
  Written as a test and not only as a constant, because these three numbers
  are the whole policy and a typo in one of them is invisible everywhere
  else: every screen would agree with itself and be wrong.
*/
check('16 earned, 10 casual, 14 sick',
      leave.LIMIT.EL === 16 && leave.LIMIT.CL === 10 && leave.LIMIT.SL === 14,
      JSON.stringify(leave.LIMIT));
check('seven types, no more and no fewer',
      leave.TYPES.length === 7,
      leave.TYPES.map(function (t) { return t.key; }).join(','));
check('three of them have an allowance and four do not',
      leave.ALLOWANCE_TYPES.length === 3 && leave.COUNTED_TYPES.length === 4 &&
      leave.TYPES.filter(function (t) { return t.limit === null; }).length === 4);
check('and the units are right, because three late arrivals are not three days',
      leave.unitOf('LA') === 'times' && leave.unitOf('HD') === 'half-days' &&
      leave.unitOf('EL') === 'days' && leave.unitOf('LWP') === 'days',
      [leave.unitOf('LA'), leave.unitOf('HD'), leave.unitOf('LWP')].join(','));

console.log('');
console.log('  ' + pass + ' passed, ' + fail + ' failed');
console.log('');
process.exit(fail ? 1 : 0);
