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

/*
  AND THE WORKDAYS, which are not leave: they are what next year's earned
  leave is worked out from. Kept apart so that a file with no leave column in
  it is still refused.
*/
const WORKDAYS = { column: 'Present', key: 'WD', name: 'Workdays' };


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

  /*
    M/D/YYYY, and M/D/YY, because both arrive.

    The two-digit form is how Excel displays a date under an m/d/yy
    format, and it reached the parser once already: the browser was
    converting the workbook with sheet_to_csv, which has no raw option
    and writes each cell's FORMATTED text - so 46023 arrived as "1/1/26"
    and the whole file was refused for having no readable Start Date.

    That conversion is fixed and hands over the serial now. This stays
    anyway: the tab separated export HR also sends is plain text written
    by the same Excel, and nothing stops it carrying two-digit years
    either.

    The pivot is Excel's own: 00-29 is this century, 30-99 the last.
    Guessing is unavoidable with two digits, and guessing the same way
    the program that wrote the file guesses is the only defensible
    choice.
  */
  let m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  if (m) {
    let year = m[3];
    if (year.length === 2) {
      const n = Number(year);
      year = String(n <= 29 ? 2000 + n : 1900 + n);
    }
    return year + '-' + String(m[1]).padStart(2, '0') + '-' +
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

  if (at[WORKDAYS.column] !== undefined) haveTypes.push(WORKDAYS);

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

    /*
      HALF A DAY OF EARNED OR CASUAL LEAVE IS A HALF-DAY LEAVE.

      The file writes it as a fraction: C/L 9.5. Stored as it stands,
      the screen shows "Casual Leave 0.5 / 10, taken 9.5" and the
      Half-day tile reads 0 - which is true to the file and wrong about
      what happened. Somebody took nine casual days and one half-day.

      So the fraction is split here: nine goes to casual leave, and the
      half becomes one HD. The arithmetic is unchanged, because a
      half-day already spends 0.5 of casual leave first - 9 + 0.5 is
      still 9.5 - but the half-day is now visible as one.

      SPLIT AT PARSE, NOT AT WRITE, AND THAT MATTERS. If the splitting
      happened when the rows were written, the comparison would still be
      holding the file's 9.5 against a recorded 9, would call it a
      difference every single time, and every upload of an unchanged
      file would rewrite the same rows for ever. Splitting here means
      the file and the record are describing the same thing in the same
      words.

      EARNED AND CASUAL ONLY, which is what was asked for. Sick leave
      also carries halves in this file, and they stay as fractions: the
      half-day rule spends casual leave first and earned leave after, so
      a sick half-day put through it would come out of the wrong
      allowance.
    */
    let halves = 0;
    ['EL', 'CL'].forEach(function (key) {
      const v = totals[key];
      if (v === undefined) return;
      const half = Math.round((v - Math.floor(v)) * 10) / 10;
      if (half !== 0.5) return;
      totals[key] = Math.floor(v);
      halves += 1;
    });
    /*
      HD IS SET WHENEVER THE FILE COULD HAVE SAID SOMETHING - AND A
      MISSING FRACTION IS SAYING SOMETHING.

      The first version set it only where a fraction was found, so a
      CORRECTED file could not take a half-day back: upload C/L 9.5, get
      nine days and one half-day; upload a fixed C/L 7 and the half-day
      stayed, because the person now had no HD figure at all and
      compare() leaves a type it was told nothing about alone. The
      answer came out 7.5.

      The fraction IS the statement. Its absence is the statement too.
      So HD is carried whenever this row has an earned or casual figure,
      even when the answer is none, and only a row with neither column
      stays silent.

      WHAT THE FORMAT CANNOT SAY. Two half-days are one whole day, and
      HR writes that as a whole number - so a second half-day in the
      same type is invisible here. The file can report at most one from
      earned and one from casual. That is a limit of the report, not of
      this code, and typing a half-day by hand remains the way to record
      one the file cannot carry.
    */
    if (totals.EL !== undefined || totals.CL !== undefined) {
      totals.HD = halves;
    }

    people.push({ employeeId: id, name: get('Name') || id, totals: totals });
  });

  if (!people.length) {
    return { ok: false, error: 'No readable rows in that file.' +
      (problems.length ? ' ' + problems[0] : '') };
  }

  /* Workdays belong to one year, and so does the leave they earn. */
  if (from.slice(0, 4) !== to.slice(0, 4)) {
    return { ok: false, error: 'That file runs from ' + from + ' to ' + to +
      '. A file has to stay inside one year.' };
  }

  /*
    HD is in the type list because a split can produce it, even though no
    column in the file is called that. compare() skips it for anybody
    whose row had no fraction - see the note where totals.HD is set.
  */
  const types = haveTypes.map(function (c) {
    return { key: c.key, name: c.name, column: c.column };
  });
  if (people.some(function (p) { return p.totals.HD !== undefined; })) {
    types.push({ key: 'HD', name: 'Half-day Leave',
                 column: 'halves of E/L and C/L' });
  }

  return {
    ok: true,
    period: { from: from, to: to },
    types: types,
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
      /*
        A TYPE THE FILE DID NOT MENTION FOR THIS PERSON IS NOT A ZERO.

        Only half-days reach this, and only for the people whose earned
        or casual figure carried a fraction. For everybody else the file
        says nothing about half-days, and saying nothing is not the same
        as saying none - treating it as none would undo half-days
        somebody typed by hand.
      */
      if (person.totals[t.key] === undefined) return;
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


module.exports = { COLUMNS, WORKDAYS, isoDate, figure, parse, compare };
