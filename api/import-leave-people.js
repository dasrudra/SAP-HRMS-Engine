/**
 * import-leave-people.js - joining dates and who has left, from the
 * Employees sheet of TVL-EAS_Annual_Leave_Dashboard.xlsx.
 * ===========================================================================
 *
 *     terminal 2:   node import-leave-people.js
 *
 * ---------------------------------------------------------------------------
 * THIS IS OPTIONAL, AND SAYING SO IS THE POINT
 * ---------------------------------------------------------------------------
 *
 * No leave balance depends on a joining date. Everybody gets 16 earned, 10
 * casual and 14 sick in full, from the year they are employed in - so the
 * Annual Leave screen is correct for all 36 people with this table's
 * joining_date column completely empty, which is the state it is in today.
 *
 * What the two columns buy is narrower, and worth one command:
 *
 *   is_active     A bulk entry skips somebody who has left. Without this
 *                 their leave keeps accruing on a screen two people read,
 *                 and seven casual days for the team lands on a person who
 *                 is not there.
 *
 *   joining_date  A bulk entry skips somebody who had not started yet.
 *                 Seven days dated May should not reach a person who joins
 *                 in September. With no date they are included, because an
 *                 unknown date is not evidence of absence - so this makes
 *                 the skip smarter rather than making it work at all.
 *
 * Run it or do not run it. Nothing breaks either way, and running it twice
 * changes nothing the second time.
 *
 * ---------------------------------------------------------------------------
 * GETTING THE FILE
 * ---------------------------------------------------------------------------
 *
 * Open TVL-EAS_Annual_Leave_Dashboard.xlsx, go to the Employees tab, then
 *
 *     File -> Save As -> CSV (Comma delimited)
 *
 * and save it as data/Employees.csv. That folder is in .gitignore, so the
 * file never reaches the repository - which matters, because it is a list
 * of thirty-six people's names, emails and mobile numbers.
 *
 * ---------------------------------------------------------------------------
 * THE DATE, AND WHY IT GETS ITS OWN PARAGRAPH
 * ---------------------------------------------------------------------------
 *
 * Excel will hand over a joining date in one of three shapes, depending on
 * how the column was formatted when it was saved:
 *
 *     46392          an Excel serial - days since 30 December 1899
 *     05-Jan-2027    the sheet's own dd-mmm-yyyy format
 *     1/5/2027       and this one is the problem
 *
 * The third is ambiguous and this project has already paid for it once:
 * five importers read a month-first export as day-first and put a year of
 * wrong dates into the database, silently. sheet-date.js exists because of
 * that. It looks at every date in the file, finds one with a field above
 * 12, and lets that settle the order for all of them - refusing to guess
 * when the file contains both kinds, and saying out loud which way it
 * read them when nothing in the file can settle it.
 *
 * --dmy or --mdy overrides it.
 */

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const db = require('./db');
const sheetDate = require('./sheet-date');

const DATA = path.join(__dirname, '..', 'data');
const EMPLOYEES = path.join(DATA, 'Employees.csv');

let DATE_ORDER = sheetDate.MDY;


/* Same reader as the other five importers: quotes, doubled quotes, CRLF. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = 0;

  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);

  while (i < text.length) {
    const ch = text[i];

    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      field += ch; i++; continue;
    }

    if (ch === '"') { quoted = true; i++; continue; }
    if (ch === ',') { row.push(field); field = ''; i++; continue; }
    if (ch === '\r') { i++; continue; }
    if (ch === '\n') {
      row.push(field); rows.push(row); row = []; field = ''; i++; continue;
    }

    field += ch; i++;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }

  return rows;
}


function flat(value) {
  return String(value === null || value === undefined ? '' : value)
    .toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Where each wanted column landed, by a loose match on its header. */
function columnsOf(header) {
  const want = {
    id:     ['employeeid', 'empid', 'id'],
    name:   ['employeename', 'name', 'fullname'],
    joined: ['joiningdate', 'joindate', 'dateofjoining', 'doj'],
    active: ['active', 'isactive', 'status']
  };
  const at = {};
  Object.keys(want).forEach(function (key) {
    at[key] = -1;
    header.forEach(function (cell, i) {
      if (at[key] === -1 && want[key].indexOf(flat(cell)) !== -1) at[key] = i;
    });
  });
  return at;
}


/**
 * An Excel serial date to yyyy-mm-dd.
 *
 * DAY ZERO IS 30 DECEMBER 1899, not the 31st, and not 1 January 1900.
 * Excel believes 1900 was a leap year - it was not - and the two errors
 * cancel for every date after 28 February 1900, which is every date this
 * will ever see. Using 31 December 1899 instead puts every joining date
 * one day early, which nobody notices and nothing catches.
 */
function fromSerial(n) {
  const serial = Number(n);
  if (!isFinite(serial) || serial < 1 || serial > 80000) return null;
  const ms = Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000;
  const d = new Date(ms);
  if (isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
};

function pad(n) { return (n < 10 ? '0' : '') + n; }

/**
 * A Date back to yyyy-mm-dd, READ IN UTC.
 *
 * sheet-date builds a slashed date with Date.UTC(year, month, day), so UTC
 * is the only way to get the same day back out. toISOString() would be
 * right for those and WRONG for anything it parsed with new Date(text),
 * which lands on local midnight - in Dhaka that is 18:00 the previous day
 * in UTC, and every joining date comes out one day early.
 *
 * That is not a hypothetical here. A date shifting by a day under a
 * timezone is the exact fault that put a year of wrong dates through five
 * importers in this project, and sheet-date.js exists because of it. So
 * the named-month and serial shapes below are parsed into numbers directly
 * and never go near a Date at all, and this function only ever sees the
 * slashed ones.
 */
function isoUtc(d) {
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' +
         pad(d.getUTCDate());
}

/** A joining date in any shape Excel produces, or null. */
function readJoinDate(raw) {
  const text = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!text) return null;

  /* already yyyy-mm-dd, which is what a Sheets export gives */
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;

  /* a bare number is an Excel serial */
  if (/^\d+(\.\d+)?$/.test(text)) return fromSerial(text);

  /*
    dd-mmm-yyyy, which is the workbook's own format - the only custom
    number format in the whole file is dd\-mmm\-yyyy. Read from the parts,
    so no timezone can touch it, and unambiguous either way round.
  */
  const named = /^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/](\d{4})$/.exec(text);
  if (named) {
    const m = MONTHS[named[2].slice(0, 3).toLowerCase()];
    const day = Number(named[1]);
    if (m && day >= 1 && day <= 31) {
      return named[3] + '-' + pad(m) + '-' + pad(day);
    }
    return null;
  }

  /* and mmm-dd-yyyy, in case the column was formatted the other way */
  const namedFirst = /^([A-Za-z]{3,9})[-\s/](\d{1,2})[,\s-]+(\d{4})$/.exec(text);
  if (namedFirst) {
    const m = MONTHS[namedFirst[1].slice(0, 3).toLowerCase()];
    const day = Number(namedFirst[2]);
    if (m && day >= 1 && day <= 31) {
      return namedFirst[3] + '-' + pad(m) + '-' + pad(day);
    }
    return null;
  }

  /*
    Everything left is slashed and ambiguous, which is what sheet-date is
    for: it reads the whole file first, finds a field above 12, and lets
    that settle the order for every row.
  */
  const read = sheetDate.read(text, DATE_ORDER);
  return read ? isoUtc(read) : null;
}


/**
 * Is this person still here?
 *
 * ANYTHING UNRECOGNISED MEANS ACTIVE. The column is headed "Active?" and
 * holds whatever thirty-six rows of free typing hold. Reading an unfamiliar
 * word as "has left" would quietly drop somebody out of every bulk entry,
 * and the way that gets discovered is the person asking why their leave was
 * never recorded.
 */
function readActive(raw) {
  const text = flat(raw);
  if (!text) return true;
  if (['no', 'n', 'false', '0', 'inactive', 'left', 'resigned',
       'exemployee', 'former', 'separated'].indexOf(text) !== -1) return false;
  return true;
}


function readCsv() {
  if (!fs.existsSync(EMPLOYEES)) {
    console.error('');
    console.error('  Cannot find ' + EMPLOYEES);
    console.error('');
    console.error('  Open TVL-EAS_Annual_Leave_Dashboard.xlsx, go to the');
    console.error('  Employees tab, then');
    console.error('');
    console.error('      File -> Save As -> CSV (Comma delimited)');
    console.error('');
    console.error('  and save it there with exactly that name.');
    console.error('');
    console.error('  NOTHING IS BROKEN WITHOUT IT. No leave balance depends');
    console.error('  on a joining date; this only sharpens which people a');
    console.error('  bulk entry reaches.');
    console.error('');
    process.exit(1);
  }
  const rows = parseCsv(fs.readFileSync(EMPLOYEES, 'utf8'));
  DATE_ORDER = sheetDate.announce(rows, process.argv);
  return rows;
}


async function main() {
  console.log('');
  console.log('  Reading ' + EMPLOYEES);

  const rows = readCsv();
  if (rows.length < 2) {
    console.error('');
    console.error('  That file has no rows under its headers.');
    console.error('');
    process.exit(1);
  }

  const at = columnsOf(rows[0]);
  if (at.id === -1) {
    console.error('');
    console.error('  No Employee ID column in that file. The headers are:');
    console.error('    ' + rows[0].join(' | '));
    console.error('');
    process.exit(1);
  }
  if (at.joined === -1 && at.active === -1) {
    console.error('');
    console.error('  That file has neither a Joining Date nor an Active?');
    console.error('  column, so there is nothing here to import.');
    console.error('');
    process.exit(1);
  }
  console.log('  Columns: id at ' + at.id +
              ', joining date at ' + at.joined +
              ', active at ' + at.active);
  console.log('');

  let dated = 0, deactivated = 0, unchanged = 0, unknown = 0, bad = 0;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const id = String(row[at.id] || '').trim();
    if (!id) continue;

    const joined = at.joined === -1 ? null : readJoinDate(row[at.joined]);
    const active = at.active === -1 ? null : readActive(row[at.active]);

    if (at.joined !== -1 && String(row[at.joined] || '').trim() && !joined) {
      bad++;
      console.log('  ?  ' + id + '  could not read the joining date "' +
                  String(row[at.joined]).trim() + '" - left as it was');
    }

    /*
      COALESCE, so a column missing from the export does not wipe what is
      already in the table. Importing a file that has joining dates and no
      Active? column must not mark everybody active again.
    */
    const done = await db.query(
      'UPDATE team ' +
      '   SET joining_date = COALESCE($2::date, joining_date), ' +
      '       is_active    = COALESCE($3::boolean, is_active) ' +
      ' WHERE employee_id = $1 ' +
      '   AND (joining_date IS DISTINCT FROM COALESCE($2::date, joining_date) ' +
      '     OR is_active    IS DISTINCT FROM COALESCE($3::boolean, is_active)) ' +
      ' RETURNING employee_id',
      [id, joined, active]);

    if (!done.length) {
      /* either it changed nothing, or there is no such person */
      const there = await db.query(
        'SELECT 1 FROM team WHERE employee_id = $1', [id]);
      if (there.length) { unchanged++; }
      else {
        unknown++;
        console.log('  -  ' + id + '  is not in the directory, so nothing ' +
                    'was written for them');
      }
      continue;
    }

    if (joined) dated++;
    if (active === false) deactivated++;
  }

  console.log('');
  console.log('  ' + dated + ' joining dates written');
  console.log('  ' + deactivated + ' marked as having left');
  console.log('  ' + unchanged + ' already as the file says');
  if (unknown) console.log('  ' + unknown + ' not in the directory');
  if (bad) console.log('  ' + bad + ' dates could not be read');
  console.log('');

  const left = await db.query(
    'SELECT count(*)::int AS n FROM team ' +
    ' WHERE employee_id IS NOT NULL AND joining_date IS NULL');
  if (left[0] && left[0].n) {
    console.log('  ' + left[0].n + ' people still have no joining date. That ' +
                'is fine:');
    console.log('  a bulk entry includes them, and every allowance is ' +
                'unaffected.');
    console.log('');
  }

  await db.pool.end();
}


main().catch(async function (err) {
  console.error('');
  console.error('  Died: ' + (err && err.stack || err));
  console.error('');
  try { await db.pool.end(); } catch (e) { /* going anyway */ }
  process.exit(1);
});
