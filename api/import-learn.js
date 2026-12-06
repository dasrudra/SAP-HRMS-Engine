/**
 * import-learn.js - LEARN.csv into PostgreSQL.
 * ===========================================================================
 *
 *     cd api
 *     node import-learn.js
 *
 * That is the whole procedure. It finds LEARN.csv in ..\data\, tells you
 * what it found wrong, loads it, and prints the numbers to check.
 *
 * Re-runnable. Run it again whenever documents have been added, renamed or
 * removed in Drive - after the hourly scan has caught up and you have
 * exported the tab again.
 *
 * ---------------------------------------------------------------------------
 * WHERE THE FILE COMES FROM
 * ---------------------------------------------------------------------------
 *
 *   1  Open the TVL-EAS database spreadsheet
 *   2  Click the LEARN tab at the bottom
 *   3  File -> Download -> Comma Separated Values (.csv)
 *   4  Save it as data\LEARN.csv beside this project
 *
 * The LEARN tab is itself a cache of the Drive folder, written by
 * scanLearnFolder in Learn.gs once an hour. So the chain is: somebody drops
 * a document in Drive, Apps Script indexes it within the hour, you export,
 * this loads it.
 *
 * THAT CHAIN ENDS AT CUTOVER, and api/learn-scan.js is the half that
 * replaces it: the classification, ported and proved identical to Learn.gs.
 * What will still be needed then is a folder listing, and that is the only
 * missing piece.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT WILL NOT DO
 * ---------------------------------------------------------------------------
 *
 * UN-ARCHIVE ANYTHING. The three archive columns are this system's own and
 * are not in the export - see db/19-learn-archive.sql - so learn-scan.js
 * carries them across by file id. Load the same export twice and what was
 * archived stays archived.
 *
 * It does report a document that was archived and is no longer in the
 * export, because that one has been deleted from Drive and its row goes
 * with it. A Previous Version card pointing at a file nobody can open is
 * worse than no card, but it is a thing that happened and the person
 * running this should be told.
 */

/*
  BEFORE ./db, because db.js reads the connection settings at require time
  and an importer that skipped this went looking for PostgreSQL on 5432
  with no password - the default - and reported "connection refused" about
  a server that was running perfectly well on the port api/.env names.
  import-objectives.js and import-roster.js both start the same way.
*/
require('dotenv').config();

const fs = require('fs');
const path = require('path');

const db = require('./db');
const learn = require('./learn-scan');

const DATA = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA, 'LEARN.csv');

/*
  The LEARN tab's columns, as Learn.gs writes them. Matched by NAME and not
  by position: the headers are ours rather than a copy of somebody's
  spreadsheet, but a person who sorts or hides a column in the sheet before
  exporting should get a clear complaint rather than nine columns of
  nonsense shifted by one.
*/
const WANT = ['Title', 'Type', 'Module', 'Business', 'Kind',
              'Size', 'Updated', 'Path', 'File ID'];


/** Shared with import-objectives.js, which explains each case. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = 0;

  // A file saved by Windows may start with a byte order mark, which would
  // otherwise become part of the first column's name and stop it matching.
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


function readCsv(file) {
  if (!fs.existsSync(file)) {
    console.error('');
    console.error('  Cannot find ' + file);
    console.error('');
    console.error('  Export the tab from the Google Sheet:');
    console.error('    open the LEARN tab, then');
    console.error('    File -> Download -> Comma Separated Values (.csv)');
    console.error('  then save it there with exactly that name.');
    console.error('');
    process.exit(1);
  }
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  DATE_ORDER = sheetDate.announce(rows, process.argv);
  return rows;
}


/**
 * A date out of the Updated column.
 *
 * SHEETS EXPORTS WHATEVER THE CELL IS SHOWING, which depends on the
 * spreadsheet's locale, so this gets '05/11/2026', '2026-11-05', '5 Nov
 * 2026' or a full timestamp depending on whose machine the export came off.
 *
 * DAY FIRST WHEN IT IS AMBIGUOUS. The team is in Bangladesh and the sheet
 * is in en-GB, so 05/11/2026 is the fifth of November. Reading it the other
 * way would put a document five months out and nothing on the page would
 * look wrong - the card would simply sort to the wrong place and the "this
 * quarter" tile would be off.
 *
 * AN UNREADABLE DATE IS NULL AND NOT TODAY. A document whose date could not
 * be read must not claim to be the newest thing in the library.
 */
/*
  WHICH WAY ROUND THE DATES ARE, worked out from the file rather than
  assumed. This used to take the day first on the reasoning that the sheet
  is en-GB. It is not: Google Sheets exports in the SPREADSHEET's locale
  and that one is American, so 11/6/2026 is 6 November and was being read
  as 11 June. See sheet-date.js - it carries the whole story and the four
  real dates it got wrong.

  Set once per run by announce(), which prints what it decided and why.
*/
const sheetDate = require('./sheet-date');
let DATE_ORDER = sheetDate.MDY;


function readDate(value) {
  return sheetDate.read(value, DATE_ORDER);
}


async function main() {
  console.log('');
  console.log('  Reading ' + FILE);

  const rows = readCsv(FILE);
  if (rows.length < 2) {
    console.error('');
    console.error('  That file has no rows under its headers.');
    console.error('');
    process.exit(1);
  }

  const headers = rows[0].map(function (h) { return String(h || '').trim(); });
  const at = {};
  const missing = [];
  WANT.forEach(function (name) {
    const i = headers.indexOf(name);
    if (i === -1) missing.push(name);
    at[name] = i;
  });

  if (missing.length) {
    console.error('');
    console.error('  These columns are not in the file: ' + missing.join(', '));
    console.error('  It has: ' + headers.join(', '));
    console.error('');
    console.error('  Export the LEARN tab itself, not another one, and do ' +
                  'not hide or reorder its columns first.');
    console.error('');
    process.exit(1);
  }

  const docs = [];
  const noId = [];
  const noTitle = [];

  rows.slice(1).forEach(function (row, n) {
    const cell = function (name) {
      return String(row[at[name]] === undefined ? '' : row[at[name]]).trim();
    };

    const id = cell('File ID');
    const title = cell('Title');

    /*
      THE FILE ID IS THE PRIMARY KEY and it is what carries the archive flag
      across a reload. A row without one cannot be stored and cannot be
      matched to what this system already knows, so it is reported by line
      number rather than dropped quietly.
    */
    if (!id) { noId.push(n + 2); return; }
    if (!title) { noTitle.push(n + 2); return; }

    docs.push({
      file_id: id,
      title: title,
      type: cell('Type'),
      module: cell('Module'),
      business: cell('Business'),
      kind: cell('Kind') || 'file',
      size: cell('Size'),
      updated: readDate(cell('Updated')),
      path: cell('Path')
    });
  });

  if (noId.length) {
    console.log('  ' + noId.length + ' row(s) have no File ID and were ' +
                'left out: line ' + noId.slice(0, 8).join(', ') +
                (noId.length > 8 ? ' and more' : ''));
  }
  if (noTitle.length) {
    console.log('  ' + noTitle.length + ' row(s) have no Title and were ' +
                'left out: line ' + noTitle.slice(0, 8).join(', ') +
                (noTitle.length > 8 ? ' and more' : ''));
  }

  if (!docs.length) {
    console.error('');
    console.error('  Nothing in that file could be loaded.');
    console.error('');
    process.exit(1);
  }

  const out = await learn.loadRows(docs);

  console.log('');
  console.log('  ' + out.loaded + ' documents loaded.');
  console.log('  ' + out.archived + ' of them are on the Previous Version ' +
              'shelf, which survived the reload.');
  if (out.lostArchived) {
    console.log('');
    console.log('  ' + out.lostArchived + ' archived document(s) are no ' +
                'longer in the export, so their rows are gone.');
    console.log('  That means they were deleted from Drive. The Previous ' +
                'Version tab cannot');
    console.log('  show a document nobody can open.');
  }

  /* The same two diagnostics checkLearnFolder prints, over what landed. */
  const counts = {};
  docs.forEach(function (d) {
    const key = (d.module || '(no module)') + (d.business ? ' / ' + d.business : '');
    counts[key] = (counts[key] || 0) + 1;
  });
  console.log('');
  Object.keys(counts).sort().forEach(function (key) {
    console.log('    ' + String(counts[key]).padStart(4) + '  ' + key);
  });

  const noModule = docs.filter(function (d) { return !d.module; }).length;
  if (noModule) {
    console.log('');
    console.log('  ' + noModule + ' are not under one of the module ' +
                'folders. They still appear,');
    console.log('  which is deliberate - a document nobody can find ' +
                'because its folder was');
    console.log('  wrong is worse than one with a dull badge.');
  }

  console.log('');
  await db.pool.end();
}


main().catch(async function (err) {
  console.error('');
  console.error('  Failed: ' + err.message);
  console.error('');
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
