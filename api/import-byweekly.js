/**
 * import-byweekly.js - the four meeting-deck addresses.
 * ===========================================================================
 *
 *     cd api
 *     node import-byweekly.js
 *
 * Four rows and two columns, and it still needs a loader, because there is
 * no other way to get them in.
 *
 * ---------------------------------------------------------------------------
 * WHY THE PAGE LOOKED BROKEN WHEN IT WAS NOT
 * ---------------------------------------------------------------------------
 *
 * The By-Weekly page draws a circle per section whether or not that section
 * has an address, and a section with none says "no link yet" rather than
 * vanishing - ByWeekly.gs is explicit that "a button that silently
 * disappeared would just look like the page was wrong".
 *
 * db/10-content.sql creates the four rows with EMPTY links, deliberately:
 * they are personal OneDrive addresses carrying their owner's work email in
 * the path, and this repository is public. So on a freshly built database
 * all four circles say "no link yet" - which is the page working exactly as
 * designed, and indistinguishable from the page being broken if nobody told
 * you the addresses were never loaded.
 *
 * This loads them.
 *
 * ---------------------------------------------------------------------------
 * MATCHED BY SECTION NAME
 * ---------------------------------------------------------------------------
 *
 * byWeeklyLinks in api/content.js looks each section up by its name,
 * upper-cased - 'SUPPLY CHAIN', 'SALES & CUSTOMER', 'MANUFACTURING',
 * 'FINANCIAL' - and setupByWeeklyTab in src/ByWeekly.gs writes exactly
 * those into the Section column. A row whose Section cell says something
 * else is stored and then never found, so this reports it instead of
 * loading it quietly.
 *
 * ONLY http(s) ADDRESSES ARE KEPT. byWeeklySafe refuses anything else, so a
 * cell holding a note instead of a link would be stored and ignored. Better
 * to say so here.
 *
 * ---------------------------------------------------------------------------
 * WHERE THE FILE COMES FROM
 * ---------------------------------------------------------------------------
 *
 *   1  Open the TVL-EAS database spreadsheet
 *   2  Click the BY_WEEKLY tab at the bottom
 *   3  File -> Download -> Comma Separated Values (.csv)
 *   4  Save it as data\BY_WEEKLY.csv beside this project
 *
 * NO ADDRESS IS WRITTEN INTO THIS FILE. They are in the CSV, which
 * .gitignore blocks, and in the database.
 */

require('dotenv').config();

const fs = require('fs');
const path = require('path');

const db = require('./db');
const content = require('./content');

const FILE = path.join(__dirname, '..', 'data', 'BY_WEEKLY.csv');

/* BY_WEEKLY_COLUMNS [ByWeekly.gs:35]. */
const WANTED = { section: ['section'], link: ['link', 'url', 'address'] };


/** Shared with the other importers, which explain each case. */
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


async function main() {
  console.log('');
  console.log('  Reading ' + FILE);

  if (!fs.existsSync(FILE)) {
    console.error('');
    console.error('  Cannot find ' + FILE);
    console.error('');
    console.error('  Export the tab from the Google Sheet:');
    console.error('    open the BY_WEEKLY tab, then');
    console.error('    File -> Download -> Comma Separated Values (.csv)');
    console.error('  then save it there with exactly that name.');
    console.error('');
    process.exit(1);
  }

  const rows = parseCsv(fs.readFileSync(FILE, 'utf8'));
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

  if (at.section === -1) {
    console.error('');
    console.error('  There is no Section column in that file.');
    console.error('  It has: ' + rows[0].join(', '));
    console.error('');
    process.exit(1);
  }

  const cell = function (row, key) {
    const i = at[key];
    if (i === -1) return '';
    return String(row[i] === undefined || row[i] === null ? '' : row[i]).trim();
  };

  /*
    THE FOUR NAMES THE PAGE WILL LOOK FOR, read from the module rather
    than written here - if a fifth section is added to BY_WEEKLY_SECTIONS
    one day, this follows without being edited.
  */
  const wantNames = {};
  (await content.byWeeklyLinks()).links.forEach(function (l) {
    wantNames[l.name.toUpperCase()] = l.name;
  });

  const seen = {};
  const loaded = [];
  const unknown = [];
  const notALink = [];

  rows.slice(1).forEach(function (row) {
    const section = cell(row, 'section');
    if (!section) return;
    if (seen[section.toUpperCase()]) return;
    seen[section.toUpperCase()] = true;

    const link = cell(row, 'link');
    if (!wantNames[section.toUpperCase()]) unknown.push(section);
    if (link && !/^https?:\/\//i.test(link)) notALink.push(section);

    loaded.push({ section: section, link: link });
  });

  if (!loaded.length) {
    console.error('');
    console.error('  Nothing in that file could be loaded.');
    console.error('');
    process.exit(1);
  }

  await load(loaded);

  // ---- what the page will actually show, read back through its own code ----
  const after = (await content.byWeeklyLinks()).links;

  console.log('');
  after.forEach(function (l) {
    console.log('    ' + (l.url ? 'OK ' : '-- ') + l.name.padEnd(18) +
                (l.url ? l.url.slice(0, 54) +
                         (l.url.length > 54 ? '...' : '')
                       : 'no link yet'));
  });

  const live = after.filter(function (l) { return l.url; }).length;
  console.log('');
  console.log('  ' + live + ' of ' + after.length +
              ' section(s) have a deck the page can open.');

  if (unknown.length) {
    console.log('');
    console.log('  ' + unknown.length + ' row(s) name a section the page ' +
                'does not draw, so their');
    console.log('  address will never be shown: ' + unknown.join(', '));
    console.log('  The four it looks for are: ' +
                Object.values(wantNames).join(', ') + '.');
  }
  if (notALink.length) {
    console.log('');
    console.log('  ' + notALink.length + ' row(s) have something in the Link ' +
                'column that is not a web');
    console.log('  address, and the page refuses those: ' +
                notALink.join(', '));
  }

  console.log('');
  await db.pool.end();
}


/** The four rows, replaced. One transaction. */
async function load(rows) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM by_weekly');
    for (const r of rows) {
      await client.query(
        'INSERT INTO by_weekly (section, link) VALUES ($1, $2)',
        [r.section, r.link]);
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
  console.error('  Nothing was changed - the whole load is one transaction.');
  console.error('');
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
