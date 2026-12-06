/**
 * sheet-date.js - which way round a spreadsheet writes 11/06/2026.
 * ===========================================================================
 *
 * THE BUG THIS EXISTS FOR, because it is worth stating exactly.
 *
 * Five importers read dates out of a CSV with this, or something like it:
 *
 *     const d = Number(dmy[1]);        // day
 *     const m = Number(dmy[2]) - 1;    // month
 *
 * and a comment saying the sheet is en-GB so the day comes first. The sheet
 * is not en-GB. Google Sheets exports a CSV in the SPREADSHEET's locale, and
 * that spreadsheet's locale is American, so it writes the month first.
 *
 * Read day-first, a month-first file does not fail. It silently produces
 * other dates:
 *
 *     11/6/2026    6 Nov 2026    read as    11 Jun 2026
 *     12/2/2026    2 Dec 2026    read as    12 Feb 2026
 *     11/15/2026   15 Nov 2026   read as    11 Mar 2027
 *     11/16/2026   16 Nov 2026   read as    11 Apr 2027
 *
 * The last two are the tell: month 15 and month 16 do not exist, so
 * new Date rolls them into the following year. Four shares posted in
 * November 2026 came back as February 2026, June 2026, March 2027 and
 * April 2027 - and nothing anywhere said a word, because every one of them
 * is a perfectly valid date.
 *
 * ---------------------------------------------------------------------------
 * SO IT IS NOT ASSUMED ANY MORE. IT IS WORKED OUT FROM THE FILE.
 * ---------------------------------------------------------------------------
 *
 * A single value settles it. 11/16/2026 can only be month-first, because
 * there is no sixteenth month. 16/11/2026 can only be day-first. One such
 * value anywhere in the file decides it for the whole file, which is sound
 * because one sheet exports in one locale.
 *
 * If the file holds both kinds it is not one sheet's export and guessing
 * would corrupt half of it, so that is refused rather than resolved.
 *
 * If it holds neither - every date in the file has both fields at 12 or
 * under, which a short file easily can - there is nothing to go on. Then
 * it says so, out loud, and takes the month-first default that matches the
 * export this system actually receives. --dmy and --mdy override it.
 *
 * WHY THE OLD SYSTEM NEVER HAD THIS: Apps Script read the Sheet itself and
 * got real Date objects. The ambiguity is created by the export, so it
 * arrived with the port.
 */

/* The leading date of a cell. Time, if any, is somebody else's problem. */
const SLASHED = /^\s*(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})\b/;

const DMY = 'DMY';
const MDY = 'MDY';


/**
 * What the file proves about its own date order.
 *
 * @param {Array<Array<string>>} rows every cell, headers included - a date
 *   in a header would be odd but scanning everything costs nothing and
 *   cannot miss a column somebody adds later.
 * @return {{order: string, sure: boolean, why: string, conflict: boolean}}
 */
function decide(rows) {
  let dayFirst = '';     // a value whose FIRST field cannot be a month
  let monthFirst = '';   // a value whose SECOND field cannot be a month
  let seen = 0;

  (rows || []).forEach(function (row) {
    (row || []).forEach(function (value) {
      const m = SLASHED.exec(String(value == null ? '' : value));
      if (!m) return;
      seen++;
      const first = Number(m[1]);
      const second = Number(m[2]);
      if (first > 12 && !dayFirst) dayFirst = String(value).trim();
      if (second > 12 && !monthFirst) monthFirst = String(value).trim();
    });
  });

  if (dayFirst && monthFirst) {
    return { order: MDY, sure: false, conflict: true,
             why: 'the file holds both ' + dayFirst + ', which can only be ' +
                  'day first, and ' + monthFirst + ', which can only be ' +
                  'month first' };
  }
  if (monthFirst) {
    return { order: MDY, sure: true, conflict: false,
             why: monthFirst + ' has no such month, so the month is first' };
  }
  if (dayFirst) {
    return { order: DMY, sure: true, conflict: false,
             why: dayFirst + ' has no such month, so the day is first' };
  }
  return { order: MDY, sure: false, conflict: false,
           why: seen
             ? 'every one of the ' + seen + ' dates in the file reads the ' +
               'same both ways'
             : 'the file has no slashed dates in it' };
}


/**
 * One cell, in the order the file was found to use.
 *
 * A time is read as the team's own clock - built local, not UTC. The cell
 * was written by somebody sitting in Dhaka and is shown back to the same
 * people. A date with no time is built at UTC midnight instead, so a
 * date-only cell reads as that date wherever it is printed.
 */
function read(value, order) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return null;

  const m = SLASHED.exec(text);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const year = Number(m[3]);
    const day = order === MDY ? b : a;
    const month = (order === MDY ? a : b) - 1;

    /*
      A FIELD THAT CANNOT BE A MONTH IS NOT QUIETLY ROLLED OVER.

      new Date(2026, 15, 11) is April 2027 and says nothing about it. That
      rollover is how four November shares became three different months in
      two different years. If the order decided for this file makes a month
      of 15, the order is wrong for this row, and a null that the importer
      reports is better than a date that is wrong.
    */
    if (month < 0 || month > 11 || day < 1 || day > 31) return null;

    const clock = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(text.slice(m[0].length));
    const made = clock
      ? new Date(year, month, day, Number(clock[1]), Number(clock[2]),
                 Number(clock[3] || 0))
      : new Date(Date.UTC(year, month, day));
    return isNaN(made.getTime()) ? null : made;
  }

  // An ISO stamp, which is what Apps Script writes when the cell is plain
  // text rather than a date, and what a sheet set to ISO exports. No
  // ambiguity in it, so no decision to make.
  const parsed = new Date(text);
  return isNaN(parsed.getTime()) ? null : parsed;
}


/**
 * Decide, say so, and hand back the order. Called once per import.
 *
 * IT PRINTS EVERY TIME, not only when it is unsure. The whole character of
 * this fault was that it was silent, and a line of output per run is a
 * small price for never having to wonder again which way a file was read.
 */
function announce(rows, argv) {
  const args = argv || [];
  const forced = args.indexOf('--dmy') !== -1 ? DMY
               : args.indexOf('--mdy') !== -1 ? MDY
               : '';

  const found = decide(rows);
  const order = forced || found.order;
  const name = order === MDY ? 'MONTH first (11/6 is 6 November)'
                             : 'DAY first (11/6 is 11 June)';

  console.log('');
  if (forced) {
    console.log('  Dates: reading ' + name);
    console.log('         because you passed ' +
                (forced === DMY ? '--dmy' : '--mdy') + '.');
    return order;
  }

  if (found.conflict) {
    console.error('  DATES DISAGREE WITH EACH OTHER, so nothing was read.');
    console.error('    ' + found.why + '.');
    console.error('');
    console.error('  One sheet exports in one locale, so this is more than');
    console.error('  one file\'s worth of rows pasted together. Fix the');
    console.error('  sheet, or force the order you know is right:');
    console.error('');
    console.error('    node ' + (args[1] || 'import-....js').split(/[\\\/]/)
                    .pop() + ' --dmy');
    console.error('');
    process.exit(1);
  }

  console.log('  Dates: reading ' + name);
  if (found.sure) {
    console.log('         because ' + found.why + '.');
  } else {
    console.log('         GUESSED - ' + found.why + '.');
    console.log('         That is the Google Sheets default and the one');
    console.log('         this system receives. If it is wrong, run it');
    console.log('         again with --dmy.');
  }
  return order;
}


module.exports = { DMY, MDY, SLASHED, decide, read, announce };
