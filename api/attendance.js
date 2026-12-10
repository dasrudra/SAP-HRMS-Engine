/*
 * attendance.js - reading HR's month-end attendance export.
 *
 * PURE. No database, no Express, no browser. Give it the text of the file
 * and it gives back rows; give it rows and recorded figures and it gives
 * back a plan. Everything that talks to anything lives in
 * leave-store.js, and everything that is a rule lives here, so the rules
 * can be driven by attendance-test.js without a server or a file.
 *
 * ===========================================================================
 * WHAT THE FILE IS, AND THE ONE THING IT IS NOT
 * ===========================================================================
 *
 * EAS_Att_Summary_Jan-Nov-26.xls, despite the name, is a TAB-SEPARATED
 * TEXT FILE. Windows calls it Excel because of the extension and Excel
 * opens it happily; it has never been a spreadsheet.
 *
 * It holds ONE ROW PER PERSON, and every row carries the same Start Date
 * and End Date - the whole period - with TOTALS against it:
 *
 *     EmployeeID  Name           Start Date  End Date    E/L C/L S/L Late Early
 *     20217473    Utpal Biswas   1/1/2026    11/30/2026   0   9   2    6    6
 *
 * IT SAYS "LATE SIX TIMES BETWEEN JANUARY AND NOVEMBER".
 * IT DOES NOT SAY WHICH SIX DAYS.
 *
 * That single fact decides the whole design. There is no date on an
 * event, so there is no matching an event in the file to an event in the
 * database, and "skip the ones we already have" is not a thing that can
 * be written. The only question the file can answer is: for this person,
 * this type, this period, what is the total.
 *
 * ===========================================================================
 * SO THE FILE IS A CROSSCHECK, AND THE FILE WINS
 * ===========================================================================
 *
 * What gets typed day by day is a running record. What HR exports at
 * month end is the attendance machine's own count, and that is the one
 * that will be argued from. Where they disagree, the file is adopted:
 * the rows that were typed are UNDONE - not deleted, so both figures
 * stay visible and either can be put back - and one row carrying the
 * official total replaces them.
 *
 * Where they agree, NOTHING HAPPENS AT ALL. A crosscheck that rewrites
 * rows it agrees with would churn the ledger every month end and bury
 * the few lines that matter.
 *
 * ===========================================================================
 * HALF-DAYS ARE NOT IN THE FILE, AND ARE NEVER TOUCHED
 * ===========================================================================
 *
 * There is no half-day column. Half-days spend casual leave first and
 * earned leave after, so a person with half-days recorded will show more
 * casual leave spent than the file's C/L figure, and that is not a
 * disagreement this import can settle - it depends on whether HR's own
 * count already includes them, which is a question for HR.
 *
 * So HD rows are left alone, and the comparison counts only rows TYPED
 * as casual or earned leave. The screen says so rather than hiding it.
 */

'use strict';

/*
  THE FILE'S COLUMN, AND THE LEAVE TYPE IT MEANS.
  Half-day is deliberately absent - see the note above.
*/
const COLUMNS = [
  { column: 'E/L',   key: 'EL',  name: 'Earned Leave' },
  { column: 'C/L',   key: 'CL',  name: 'Casual Leave' },
  { column: 'S/L',   key: 'SL',  name: 'Sick Leave' },
  { column: 'LWOP',  key: 'LWP', name: 'LWP' },
  { column: 'Late',  key: 'LA',  name: 'Late Arrival' },
  { column: 'Early', key: 'EE',  name: 'Early Leave' }
];


/**
 * M/D/YYYY, as the file writes it, to YYYY-MM-DD.
 *
 * BY HAND, NOT THROUGH Date. `new Date('1/1/2026')` is parsed in the
 * machine's own timezone and then read back in UTC, which in Dhaka turns
 * the first of January into the thirty-first of December. The same trap
 * is written up at more length in import-leave-people.js; this is the
 * same fix.
 */
function isoDate(text) {
  const t = String(text === undefined || text === null ? '' : text).trim();
  if (!t) return '';

  /*
    AN EXCEL SERIAL NUMBER, WHICH IS WHAT A REAL .xlsx ACTUALLY HOLDS.
    
    HR sends this report in two shapes, and both have now arrived:

      EAS_Att_Summary_Jan-Nov-26.xls   tab separated text, dates as
                                       "1/1/2026"
      EAS_Att_Summary_Jan-Nov-26.xlsx  a real workbook, dates as 46023

    A spreadsheet stores a date as the number of days since its own day
    zero and leaves the formatting to the display. 46023 IS the first of
    January 2026; nothing in the cell says so.

    Day zero is 1899-12-30, not 1900-01-01: Lotus 1-2-3 believed 1900
    was a leap year, Excel copied the bug deliberately for
    compatibility, and every spreadsheet since has carried it. Counting
    from the 30th absorbs the phantom 29th of February 1900.

    Date.UTC and toISOString are both UTC, so this particular use of
    Date cannot shift a day the way `new Date('1/1/2026')` does - that
    one parses in local time and reads back in UTC, which in Dhaka turns
    the first of January into the thirty-first of December.

    THE RANGE CHECK IS NOT DECORATION. Most columns in this file are
    small integers: Present is 260, Holiday is 63, Late is 6. Without a
    bound, a stray "63" in a date column would be read as the fourth of
    March 1900 and quietly become the period. 20000 to 60000 is 1954 to
    2064, which is every date this system will ever be given and no
    count it will ever see.
  */
  if (/^\d{4,5}(\.\d+)?$/.test(t)) {
    const n = Math.floor(Number(t));
    if (n >= 20000 && n <= 60000) {
      return new Date(Date.UTC(1899, 11, 30) + n * 86400000)
        .toISOString().slice(0, 10);
    }
    return '';
  }

  let m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) {
    return m[3] + '-' + String(m[1]).padStart(2, '0') + '-' +
           String(m[2]).padStart(2, '0');
  }
  m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) {
    return m[1] + '-' + String(m[2]).padStart(2, '0') + '-' +
           String(m[3]).padStart(2, '0');
  }
  return '';
}


/** A figure from the file. Blanks are zero; anything unreadable is null. */
function figure(text) {
  const t = String(text === undefined || text === null ? '' : text).trim();
  if (!t) return 0;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}


/**
 * The file, as rows.
 *
 * Tab-separated, with a header line. Returns { ok, period, people, problems }.
 * Nothing throws: a file somebody picked by mistake has to come back as a
 * sentence, not a stack trace.
 */
function parse(text) {
  const problems = [];
  const lines = String(text || '').split(/\r\n|\r|\n/)
    .filter(function (l) { return l.trim() !== ''; });

  if (lines.length < 2) {
    return { ok: false, error: 'That file has no rows in it.' };
  }

  const head = lines[0].split('\t').map(function (h) { return h.trim(); });
  const at = {};
  head.forEach(function (h, i) { at[h] = i; });

  const need = ['EmployeeID', 'Start Date', 'End Date'];
  const missing = need.filter(function (h) { return at[h] === undefined; });
  if (missing.length) {
    return { ok: false, error: 'That does not look like the attendance ' +
      'export - it has no ' + missing.join(' and ') + ' column. The file ' +
      'HR sends is tab separated, with one row per person.' };
  }

  const haveTypes = COLUMNS.filter(function (c) {
    return at[c.column] !== undefined;
  });
  if (!haveTypes.length) {
    return { ok: false, error: 'That file has none of the leave columns ' +
      '(' + COLUMNS.map(function (c) { return c.column; }).join(', ') +
      '), so there is nothing to crosscheck.' };
  }

  let from = '';
  let to = '';
  const people = [];

  lines.slice(1).forEach(function (line, n) {
    const cell = line.split('\t');
    const get = function (h) {
      return at[h] === undefined ? '' : String(cell[at[h]] || '').trim();
    };

    const id = get('EmployeeID');
    if (!id) return;                   /* a blank or a totals line */

    const rowFrom = isoDate(get('Start Date'));
    const rowTo = isoDate(get('End Date'));
    if (!rowFrom || !rowTo) {
      problems.push('Row ' + (n + 2) + ' (' + id + ') has no readable ' +
                    'Start Date or End Date, so it was left out.');
      return;
    }

    /*
      ONE PERIOD PER FILE, AND IT IS CHECKED.

      Every row in HR's export carries the same two dates. If they ever
      do not, the file is something else - two months stapled together,
      or a different report - and adopting it would overwrite one period
      with another period's figures. Cheap to check, and the one mistake
      here is unrecoverable without the undo history.
    */
    if (!from) { from = rowFrom; to = rowTo; }
    else if (rowFrom !== from || rowTo !== to) {
      problems.push('Row ' + (n + 2) + ' (' + id + ') covers ' + rowFrom +
                    ' to ' + rowTo + ', but the file started with ' + from +
                    ' to ' + to + '. It was left out.');
      return;
    }

    const totals = {};
    let bad = '';
    haveTypes.forEach(function (c) {
      const v = figure(get(c.column));
      if (v === null) { bad = c.column; return; }
      totals[c.key] = v;
    });
    if (bad) {
      problems.push('Row ' + (n + 2) + ' (' + id + ') has an unreadable ' +
                    bad + ' figure, so it was left out.');
      return;
    }

    people.push({ employeeId: id, name: get('Name') || id, totals: totals });
  });

  if (!people.length) {
    return { ok: false, error: 'No readable rows in that file.' +
      (problems.length ? ' ' + problems[0] : '') };
  }

  return {
    ok: true,
    period: { from: from, to: to },
    types: haveTypes.map(function (c) {
      return { key: c.key, name: c.name, column: c.column };
    }),
    people: people,
    problems: problems
  };
}


/**
 * What adopting this file would change.
 *
 * `recorded` is { employeeId: { KEY: total } } - what the system counts
 * inside the period today. `roster` is the directory, so somebody in the
 * file who has left can be named rather than silently skipped.
 *
 * SOMEBODY MISSING FROM THE FILE IS NOT SOMEBODY WITH ZERO.
 *
 * The directory has 36 people; a file could arrive with 34. Treating the
 * two who are absent as "nil for the period" would quietly wipe their
 * record, and the file never said that - it just did not mention them.
 * They are reported as untouched.
 */
function compare(parsed, recorded, roster) {
  const known = {};
  (roster || []).forEach(function (p) {
    known[String(p.employee_id)] = p.name || p.full_name || p.employee_id;
  });

  const changes = [];
  const agreed = [];
  const unknown = [];
  const seen = {};

  parsed.people.forEach(function (person) {
    const id = String(person.employeeId);
    if (!known[id]) {
      unknown.push({ employeeId: id, name: person.name });
      return;
    }
    seen[id] = true;
    const mine = (recorded && recorded[id]) || {};

    parsed.types.forEach(function (t) {
      const official = Number(person.totals[t.key]) || 0;
      const have = Number(mine[t.key]) || 0;
      const row = { employeeId: id, name: known[id], key: t.key,
                    name_: t.name, type: t.name, column: t.column,
                    recorded: have, file: official,
                    difference: Math.round((official - have) * 10) / 10 };
      /* A tenth of a day is the smallest figure this system stores, so
         anything under half of one is the same number written twice. */
      if (Math.abs(official - have) < 0.05) agreed.push(row);
      else changes.push(row);
    });
  });

  const notInFile = (roster || [])
    .filter(function (p) { return !seen[String(p.employee_id)]; })
    .map(function (p) {
      return { employeeId: String(p.employee_id),
               name: p.name || p.full_name || p.employee_id };
    });

  return {
    period: parsed.period,
    changes: changes,
    agreed: agreed,
    unknown: unknown,
    notInFile: notInFile,
    problems: parsed.problems || []
  };
}


/**
 * Is this file for a period the system does not keep leave for?
 *
 * WHY THIS IS WORTH A FUNCTION.
 *
 * Leave is recorded from January 2027 - leave.js FIRST_YEAR - and the
 * only attendance file in existence right now covers January to
 * November 2026. It is the obvious thing to reach for when trying the
 * crosscheck out for the first time.
 *
 * Loaded, every figure in it disagrees: there are no 2027 rows to
 * compare against, so the system reads nil for all thirty-six people
 * and the file reads hundreds. The screen would offer to "adopt" all of
 * it, and adopting would write two hundred rows dated 2026-11-30 into a
 * record that is supposed to begin the following January - where they
 * would count towards nothing, show up in no year anybody opens, and
 * take an hour to find.
 *
 * Nothing about that is a bug in the import. It would do exactly what
 * it was told. It is simply a question the file cannot usefully answer,
 * and the moment to say so is before the button exists, not after.
 *
 * The END of the period is what decides. A file running from December
 * 2026 into 2027 still has something to say about 2027.
 */
function tooEarly(period, firstYear) {
  const endsIn = Number(String((period && period.to) || '').slice(0, 4));
  if (!endsIn || !firstYear) return null;
  if (endsIn >= Number(firstYear)) return null;
  return 'That file covers ' + period.from + ' to ' + period.to +
    ', and this system records leave from January ' + firstYear +
    ' onwards. There is nothing in it to crosscheck.';
}


module.exports = { COLUMNS, isoDate, figure, parse, compare, tooEarly };
