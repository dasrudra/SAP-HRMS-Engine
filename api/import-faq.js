/**
 * import-faq.js - FAQ.csv into PostgreSQL.
 * ===========================================================================
 *
 *     cd api
 *     node import-faq.js
 *
 * That is the whole procedure. It finds FAQ.csv in ..\data\, tells you what
 * it found wrong, loads it, and prints what is now on the sign-in page.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS WAS MISSING FOR SO LONG WITHOUT ANYTHING LOOKING BROKEN
 * ---------------------------------------------------------------------------
 *
 * Because faqEntries() falls back. api/content.js reads the faq table and,
 * when it finds nothing, returns FAQ_SEED - the built-in list - rather than
 * an error:
 *
 *     "A sign-in page that will not draw because of it would be a worse
 *      outcome than a slightly out-of-date FAQ."
 *
 * That is the right behaviour and it is also why the gap hid. The Help page
 * and the sign-in card both showed questions and answers, so nothing looked
 * wrong; they were simply not THIS department's questions. The team's own
 * FAQ tab - the one somebody has been editing in the spreadsheet - had
 * never been loaded, because there was nothing to load it with.
 *
 * Every other tab had an importer. This one did not.
 *
 * ---------------------------------------------------------------------------
 * WHERE THE FILE COMES FROM
 * ---------------------------------------------------------------------------
 *
 *   1  Open the TVL-EAS database spreadsheet
 *   2  Click the FAQ tab at the bottom
 *   3  File -> Download -> Comma Separated Values (.csv)
 *   4  Save it as data\FAQ.csv beside this project
 *
 * RE-RUNNABLE, and it replaces the table's contents rather than adding to
 * them. The FAQ is a complete list that somebody edits in one place -
 * correcting an answer and running this again is the whole procedure. It is
 * the same rule as import-roster.js and for the same reason: a loader that
 * accumulated would show the old answer under the new one, and nobody would
 * know which was current.
 *
 * NO QUESTIONS OR ANSWERS ARE WRITTEN INTO THIS FILE. They are in the CSV,
 * which .gitignore blocks, and in the database.
 */

/*
  BEFORE ./db, because db.js reads the connection settings at require time
  and an importer that skipped this went looking for PostgreSQL on 5432
  with no password - the default - and reported "connection refused" about
  a server that was running perfectly well on the port api/.env names.
*/
require('dotenv').config();

const fs = require('fs');
const path = require('path');

const db = require('./db');

const DATA = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA, 'FAQ.csv');

/* CONFIG.FAQ_COLUMNS [Config.gs:1053]. Matched by name, not by position. */
const WANTED = {
  ord:      ['order', 'ord', 'no', 'sl'],
  question: ['question', 'q'],
  answer:   ['answer', 'a'],
  updated:  ['updated', 'lastupdated', 'date']
};

/* Without these two there is no FAQ. Order and Updated may be missing. */
const REQUIRED = ['question', 'answer'];


/** Shared with import-learn.js and import-team.js, which explain each case. */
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
    console.error('    open the FAQ tab, then');
    console.error('    File -> Download -> Comma Separated Values (.csv)');
    console.error('  then save it there with exactly that name.');
    console.error('');
    process.exit(1);
  }
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  DATE_ORDER = sheetDate.announce(rows, process.argv);
  return rows;
}


/** A header, squashed so a stray space or a renamed column still matches. */
function flat(value) {
  return String(value === null || value === undefined ? '' : value)
    .toLowerCase().replace(/[^a-z0-9]/g, '');
}


/**
 * A date out of the Updated column, or null.
 *
 * DAY FIRST WHEN IT IS AMBIGUOUS, as in import-learn.js: the team is in
 * Bangladesh and the sheet is in en-GB, so 05/11/2026 is the fifth of
 * November. Nothing on the page sorts by this - it is shown, not used - so
 * reading it the other way would be quietly wrong rather than loudly, which
 * is the worse kind.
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

  const headers = rows[0].map(flat);
  const at = {};
  Object.keys(WANTED).forEach(function (key) {
    at[key] = -1;
    for (let i = 0; i < WANTED[key].length; i++) {
      const found = headers.indexOf(WANTED[key][i]);
      if (found !== -1) { at[key] = found; break; }
    }
  });

  const missing = REQUIRED.filter(function (key) { return at[key] === -1; });
  if (missing.length) {
    console.error('');
    console.error('  These columns are not in the file: ' + missing.join(', '));
    console.error('  It has: ' + rows[0].join(', '));
    console.error('');
    console.error('  Export the FAQ tab itself and not another one.');
    console.error('');
    process.exit(1);
  }

  const cell = function (row, key) {
    const i = at[key];
    if (i === -1) return '';
    return String(row[i] === undefined || row[i] === null ? '' : row[i]).trim();
  };

  const entries = [];
  const halves = [];

  rows.slice(1).forEach(function (row, n) {
    const question = cell(row, 'question');
    const answer = cell(row, 'answer');

    /*
      A QUESTION WITH NO ANSWER IS NOT PUBLISHABLE, and neither is the
      reverse. The table refuses both - CHECK (btrim(question) <> '') - so
      without this the whole load would stop on the first blank line at the
      bottom of the sheet. Reported by line number instead, because a row
      somebody half-wrote is a row somebody meant to finish.
    */
    if (!question || !answer) {
      if (question || answer) halves.push(n + 2);
      return;
    }

    entries.push({
      /*
        THE ORDER THE SHEET GIVES, falling back to the order the rows are
        in. A blank Order cell sorts to the front otherwise - every one of
        them a nought - and the first question on the sign-in page becomes
        whichever one somebody forgot to number.
      */
      ord: Number(cell(row, 'ord')) || (n + 1),
      question: question,
      answer: answer,
      updated: readDate(cell(row, 'updated'))
    });
  });

  if (halves.length) {
    console.log('  ' + halves.length + ' row(s) have a question without an ' +
                'answer, or the other way round,');
    console.log('  and were left out: line ' + halves.slice(0, 8).join(', ') +
                (halves.length > 8 ? ' and more' : ''));
  }

  if (!entries.length) {
    console.error('');
    console.error('  Nothing in that file could be loaded.');
    console.error('');
    console.error('  The sign-in page will go on showing the built-in list.');
    console.error('');
    process.exit(1);
  }

  const before = (await db.query('SELECT count(*)::int AS n FROM faq'))[0].n;
  await load(entries);

  console.log('');
  console.log('  ' + entries.length + ' question(s) published' +
              (before ? ', replacing ' + before : ''));
  console.log('');
  entries.slice().sort(function (a, b) { return a.ord - b.ord; })
    .forEach(function (e) {
      console.log('    ' + String(e.ord).padStart(3) + '  ' +
                  e.question.slice(0, 64) +
                  (e.question.length > 64 ? '...' : ''));
    });
  console.log('');
  console.log('  These are on the sign-in card and on Help & FAQ, for');
  console.log('  everybody, signed in or not.');
  console.log('');

  await db.pool.end();
}


/**
 * The FAQ, replaced. One transaction.
 *
 * WHOLE, OR NOT AT ALL. The sign-in page reads this table without a token -
 * it is the one thing in the system anybody can see - so a load that fell
 * over between the delete and the insert would leave the front door of the
 * system showing nothing, to strangers, with nobody signed in to notice.
 */
async function load(entries) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM faq');

    for (const e of entries) {
      await client.query(
        `INSERT INTO faq (ord, question, answer, updated)
         VALUES ($1, $2, $3, $4)`,
        [e.ord, e.question, e.answer, e.updated]);
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}


main().catch(async function (err) {
  console.error('');
  console.error('  Failed: ' + err.message);
  console.error('');
  console.error('  Nothing was changed - the whole load is one transaction,');
  console.error('  so the FAQ is as it was.');
  console.error('');
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
