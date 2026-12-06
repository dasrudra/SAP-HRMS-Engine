/**
 * sheet-date-test.js - which way round a spreadsheet writes 11/06/2026.
 * ===========================================================================
 *
 * Needs nothing. No server, no database.
 *
 *     node sheet-date-test.js
 *
 * ---------------------------------------------------------------------------
 * THE FOUR DATES AT THE TOP ARE REAL
 * ---------------------------------------------------------------------------
 *
 * They are the Knowledge Share feed as it actually came out: four shares
 * posted in November 2026 that arrived as February 2026, June 2026, March
 * 2027 and April 2027. Nothing failed - every one of those is a valid date
 * - so the only way anybody found out was by reading the screen and knowing
 * when they had written the thing.
 *
 * So the regression test is not an invented case. It is that feed.
 */

const sd = require('./sheet-date');

let pass = 0, fail = 0;

function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '   ' + detail : '')); }
}

/** A date as a person would read it, in UTC so the test is not local. */
function shown(d) {
  if (!d) return 'null';
  return d.toLocaleDateString('en-GB',
    { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}


console.log('');
console.log('  sheet-date');

// ===========================================================================
console.log('');
console.log('  The feed that went wrong');
// ===========================================================================
/* Exactly as Google Sheets exported it, month first. */
const FEED = [
  ['Title', 'Created'],
  ['Lock_Screen Shortcut', '11/6/2026 09:14'],
  ['Task Manager Shortcut', '11/6/2026 10:02'],
  ['ABAP - Stop writing WRITE loops', '11/15/2026 16:40'],
  ['Password trick', '11/16/2026 11:05'],
  ['How to create QR Code in Word', '12/2/2026 08:30']
];
const WANT = ['6 Nov 2026', '6 Nov 2026', '15 Nov 2026', '16 Nov 2026',
              '2 Dec 2026'];

const found = sd.decide(FEED);
check('THE ORDER IS WORKED OUT FROM THE FILE, not assumed',
      found.order === sd.MDY && found.sure, found.order + ': ' + found.why);
check('  and it says which value proved it',
      /11\/15\/2026/.test(found.why), found.why);

FEED.slice(1).forEach(function (row, i) {
  check('  ' + row[1] + ' reads as ' + WANT[i],
        shown(sd.read(row[1], found.order)) === WANT[i],
        shown(sd.read(row[1], found.order)));
});

/*
  AND THE OLD BEHAVIOUR IS SHOWN TO BE WRONG, so this file records what was
  actually broken rather than only that it now works. Read day-first, the
  same feed gives three different months across two years.
*/
check('READ DAY FIRST, THE SAME FEED IS WRONG - which is the bug',
      shown(sd.read('11/6/2026 09:14', sd.DMY)) === '11 Jun 2026' &&
      shown(sd.read('12/2/2026 08:30', sd.DMY)) === '12 Feb 2026',
      shown(sd.read('11/6/2026 09:14', sd.DMY)) + ' / ' +
      shown(sd.read('12/2/2026 08:30', sd.DMY)));

/*
  A MONTH OF 15 IS REFUSED RATHER THAN ROLLED INTO NEXT YEAR.

  new Date(2026, 15, 11) is April 2027 and says nothing about it. That
  rollover is what turned 15 and 16 November into March and April 2027, and
  it is the reason the fault was silent: an impossible month came back as a
  believable date.
*/
check('AN IMPOSSIBLE MONTH IS null, NOT NEXT APRIL',
      sd.read('11/15/2026', sd.DMY) === null &&
      sd.read('11/16/2026', sd.DMY) === null,
      shown(sd.read('11/16/2026', sd.DMY)));

// ===========================================================================
console.log('');
console.log('  Deciding, with and without evidence');
// ===========================================================================
check('a day over twelve proves the day is first',
      sd.decide([['16/11/2026']]).order === sd.DMY);
check('a month over twelve proves the month is first',
      sd.decide([['11/16/2026']]).order === sd.MDY);
check('one such value anywhere settles the whole file',
      sd.decide([['1/2/2026'], ['3/4/2026'], ['11/16/2026'], ['5/6/2026']])
        .order === sd.MDY);

const none = sd.decide([['1/2/2026'], ['3/4/2026'], ['5/6/2026']]);
check('WITH NO EVIDENCE IT SAYS SO rather than claiming to know',
      none.order === sd.MDY && none.sure === false, none.why);
check('  and the guess is month first, which is what Sheets exports',
      none.order === sd.MDY);

const both = sd.decide([['16/11/2026'], ['11/16/2026']]);
check('A FILE THAT CONTRADICTS ITSELF IS A CONFLICT, not a coin toss',
      both.conflict === true, both.why);
check('  and it names both values, so the bad rows can be found',
      /16\/11\/2026/.test(both.why) && /11\/16\/2026/.test(both.why),
      both.why);

// ===========================================================================
console.log('');
console.log('  Reading one cell');
// ===========================================================================
check('an empty cell is null, not the epoch',
      sd.read('', sd.MDY) === null && sd.read(null, sd.MDY) === null);
check('a time is kept, because the feed is ordered by it',
      sd.read('11/6/2026 16:40', sd.MDY).getHours() === 16,
      String(sd.read('11/6/2026 16:40', sd.MDY)));
check('  and seconds too, where the cell has them',
      sd.read('11/6/2026 16:40:09', sd.MDY).getSeconds() === 9);
/*
  A DATE WITH NO TIME IS BUILT AT UTC MIDNIGHT, so it prints as that date
  wherever it is read. Built local it would be the previous day for anybody
  west of here, which is how a document dated the 1st appears on the 31st.
*/
check('a date with no time is UTC midnight, so it cannot shift a day',
      sd.read('11/6/2026', sd.MDY).toISOString() === '2026-11-06T00:00:00.000Z',
      sd.read('11/6/2026', sd.MDY).toISOString());
check('an ISO stamp is taken as it is - there is nothing to decide',
      shown(sd.read('2026-11-16T11:05:00Z', sd.DMY)) === '16 Nov 2026',
      shown(sd.read('2026-11-16T11:05:00Z', sd.DMY)));
check('  and the order does not change it',
      sd.read('2026-11-16T11:05:00Z', sd.DMY).getTime() ===
      sd.read('2026-11-16T11:05:00Z', sd.MDY).getTime());
check('dashes and dots are read like slashes',
      shown(sd.read('11-16-2026', sd.MDY)) === '16 Nov 2026' &&
      shown(sd.read('11.16.2026', sd.MDY)) === '16 Nov 2026');
check('nonsense is null rather than Invalid Date',
      sd.read('not a date', sd.MDY) === null);
check('a day of 32 is refused',
      sd.read('11/32/2026', sd.MDY) === null);

// ===========================================================================
console.log('');
console.log('  Every importer reads dates through this');
// ===========================================================================
/*
  THE POINT OF THE SHARED MODULE. Five importers had their own copy of the
  day-first assumption - Learnings, Knowledge, FAQ, accounts and messages -
  so the same wrong dates were landing in five tables. A sixth importer
  written next month would have copied one of them.
*/
const fs = require('fs');
const path = require('path');
const USERS = ['import-knowledge.js', 'import-learn.js', 'import-faq.js',
               'import-accounts.js', 'import-messages.js'];

const stragglers = USERS.filter(function (f) {
  const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
  return src.indexOf("require('./sheet-date')") === -1 ||
         src.indexOf('sheetDate.announce') === -1;
});
check('ALL FIVE IMPORTERS USE THE SHARED READER AND ANNOUNCE THE ORDER',
      stragglers.length === 0, stragglers.join(', ') || 'all five');

/*
  AND NONE OF THEM STILL HAS A HAND-ROLLED ONE. Delegating is not enough if
  the old parser is still sitting there for the next edit to call.
*/
const leftovers = USERS.filter(function (f) {
  const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
  return /Number\(dmy\[2\]\)\s*-\s*1/.test(src);
});
check('and none of them still carries its own day-first parser',
      leftovers.length === 0, leftovers.join(', ') || 'all clean');

console.log('');
console.log('  ' + pass + ' passed, ' + fail + ' failed');
console.log('');
process.exit(fail ? 1 : 0);
