/**
 * import-knowledge.js - the shares colleagues have already posted.
 * ===========================================================================
 *
 *     cd api
 *     node import-knowledge.js
 *
 * It finds KNOWLEDGE.csv in ..\data\, says what it found wrong, loads it,
 * and prints what is now on the Knowledge Share page.
 *
 * ---------------------------------------------------------------------------
 * IT ADDS, IT DOES NOT REPLACE
 * ---------------------------------------------------------------------------
 *
 * Every other importer here empties its table first, because every other
 * table is a mirror of something edited in one place - the roster, the FAQ,
 * the Learnings index. This one is not. The Knowledge Share page in THIS
 * system now takes posts of its own, and a loader that cleared the table
 * would delete them: the new ones are not in the sheet, because the sheet
 * is not where they were written.
 *
 * So this matches on the share's own ID and upserts. A share that is in both
 * places is brought up to date from the sheet; a share that exists only here
 * is left exactly as it is, and the run tells you how many of those it
 * stepped around. That is the same rule as import-accounts.js, which will
 * not overwrite a password this system set, and for the same reason: a
 * migration that destroys what the new system has recorded is not a
 * migration.
 *
 * It follows that a share DELETED from the sheet after this was last run
 * will not disappear from here. That is the deliberate half of the trade -
 * removing is the author's, through the page, as deleteKnowledge has it.
 *
 * ---------------------------------------------------------------------------
 * ATTACHMENTS
 * ---------------------------------------------------------------------------
 *
 * The Files cell holds a JSON list of Drive file ids, and those files are
 * still in Drive, shared as they were. knowledgeFiles in api/content.js
 * builds the preview / open / download addresses from each id, exactly as
 * Knowledge.gs did - Drive keeps a file's id through a rename or a move, so
 * the addresses do not go stale. It is the same route the Learnings page
 * uses for its documents.
 *
 * A Files cell that is not readable JSON loads as no attachments, and the
 * share keeps its words. Reported, not fatal.
 *
 * ---------------------------------------------------------------------------
 * WHY THE PAGE LOOKED EMPTY
 * ---------------------------------------------------------------------------
 *
 * Nothing was broken. readKnowledge answers filled:true and count:0 for an
 * empty table, and the page draws its own "nothing shared yet" card. The
 * KNOWLEDGE tab had simply never been loaded, because until now there was
 * nothing to load it with.
 *
 * ---------------------------------------------------------------------------
 * WHERE THE FILE COMES FROM
 * ---------------------------------------------------------------------------
 *
 *   1  Open the TVL-EAS database spreadsheet
 *   2  Click the KNOWLEDGE tab at the bottom
 *   3  File -> Download -> Comma Separated Values (.csv)
 *   4  Save it as data\KNOWLEDGE.csv beside this project
 *
 * NO SHARE, NAME OR ID IS WRITTEN INTO THIS FILE. They are in the CSV,
 * which .gitignore blocks, and in the database.
 */

/*
  BEFORE ./db - db.js reads the connection settings at require time, and an
  importer that skipped this went looking for PostgreSQL on 5432 with no
  password and reported "connection refused" about a server that was
  running perfectly well on the port api/.env names.
*/
require('dotenv').config();

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const db = require('./db');
const content = require('./content');

const FILE = path.join(__dirname, '..', 'data', 'KNOWLEDGE.csv');

/* CONFIG.KNOWLEDGE_COLUMNS [Config.gs]. Matched by name, not by position. */
const WANTED = {
  shareId:  ['id', 'shareid', 'knowledgeid'],
  title:    ['title', 'subject', 'heading'],
  body:     ['body', 'details', 'text', 'content'],
  tags:     ['tags', 'tag'],
  author:   ['author', 'name', 'authorname', 'postedby'],
  authorId: ['authorid', 'employeeid', 'id2'],
  created:  ['created', 'createdat', 'posted', 'date'],
  updated:  ['updated', 'updatedat', 'edited', 'lastupdated'],
  files:    ['files', 'attachments', 'file']
};

/* Without a title there is no share. Everything else has a sensible blank. */
const REQUIRED = ['title'];

/* The table's own limits [db/10-content.sql], so a long row is trimmed
   here with a word about it rather than failing the whole transaction. */
const MAX_TITLE = 200;
const MAX_BODY = 20000;


/** Shared with the other importers, which explain each case. */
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
      // A newline inside quotes is part of the field, and a share's Body is
      // the one column here that routinely has them.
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


/** A header, squashed so a stray space or a renamed column still matches. */
function flat(value) {
  return String(value === null || value === undefined ? '' : value)
    .toLowerCase().replace(/[^a-z0-9]/g, '');
}


/**
 * A moment out of a Created or Updated cell, or null.
 *
 * TIME IS KEPT HERE, unlike import-faq.js and import-learn.js, which read a
 * date and stop. It matters twice: readKnowledge orders the feed by
 * `created`, so two shares posted on the same day would come back in an
 * arbitrary order without it, and knowledgeShape decides whether a share
 * says "edited" by whether `updated` is more than a minute after `created`.
 * Drop the time and every share posted today reads as edited.
 *
 * DAY FIRST WHEN IT IS AMBIGUOUS. The sheet is en-GB and the team is in
 * Bangladesh, so 05/11/2026 is the fifth of November.
 *
 * A TIME IS READ AS THE TEAM'S OWN CLOCK - built local, not UTC. The cell
 * was written by somebody sitting in Dhaka and is shown back to the same
 * people, and this runs on the machine the database is on. A date with no
 * time is built at UTC midnight instead, as the other importers do, so a
 * date-only cell reads as that date wherever it is printed.
 */
function readStamp(value) {
  const text = String(value || '').trim();
  if (!text) return null;

  const dmy = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/.exec(text);
  if (dmy) {
    const clock = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(text.slice(dmy[0].length));
    const y = Number(dmy[3]);
    const m = Number(dmy[2]) - 1;
    const d = Number(dmy[1]);

    const made = clock
      ? new Date(y, m, d, Number(clock[1]), Number(clock[2]),
                 Number(clock[3] || 0))
      : new Date(Date.UTC(y, m, d));
    return isNaN(made.getTime()) ? null : made;
  }

  // An ISO stamp, which is what Apps Script writes when the cell is plain
  // text rather than a date, and what a sheet set to ISO exports.
  const parsed = new Date(text);
  return isNaN(parsed.getTime()) ? null : parsed;
}


/**
 * The Files cell as a list the database will accept.
 *
 * Only the four fields knowledgeFiles reads are kept. A cell carrying
 * anything else - a stray object, a list of strings - loads as empty, and
 * the share keeps its words, which is what parseKnowledgeFiles decided:
 * "a share whose index somebody broke by editing the cell should still
 * show its words".
 */
function readFiles(value) {
  const text = String(value || '').trim();
  if (!text) return { files: [], broken: false };

  let list;
  try { list = JSON.parse(text); } catch (e) { return { files: [], broken: true }; }
  if (!Array.isArray(list)) return { files: [], broken: true };

  const files = list.filter(function (f) {
    return f && typeof f === 'object' && f.id;
  }).map(function (f) {
    return {
      id: String(f.id),
      name: String(f.name || 'Attachment'),
      mime: String(f.mime || ''),
      size: Number(f.size) || 0
    };
  });

  // Something was in there and none of it had an id - worth saying.
  return { files: files, broken: list.length > 0 && files.length === 0 };
}


/**
 * An id for a share whose ID cell is empty.
 *
 * NOT newKnowledgeId(), which puts the clock and five random characters in
 * it. This runs again every time the sheet is re-exported, and a random id
 * would load the same share a second time under a new key. Built from the
 * share's own title and date instead, so the same row produces the same id
 * on every run and the upsert recognises it.
 */
function mintId(title, created) {
  const seed = String(title) + '|' + (created ? created.toISOString() : '');
  const tail = crypto.createHash('sha256').update(seed, 'utf8')
    .digest('hex').slice(0, 10).toUpperCase();
  return 'KCSV-' + tail;
}


async function main() {
  console.log('');
  console.log('  Reading ' + FILE);

  if (!fs.existsSync(FILE)) {
    console.error('');
    console.error('  Cannot find ' + FILE);
    console.error('');
    console.error('  Export the tab from the Google Sheet:');
    console.error('    open the KNOWLEDGE tab, then');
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

  const absent = REQUIRED.filter(function (key) { return at[key] === -1; });
  if (absent.length) {
    console.error('');
    console.error('  These columns are not in the file: ' + absent.join(', '));
    console.error('  It has: ' + rows[0].join(', '));
    console.error('');
    console.error('  Export the KNOWLEDGE tab itself and not another one.');
    console.error('');
    process.exit(1);
  }

  const cell = function (row, key) {
    const i = at[key];
    if (i === -1) return '';
    return String(row[i] === undefined || row[i] === null ? '' : row[i]).trim();
  };

  const shares = [];
  const seen = {};
  const noTitle = [];
  const minted = [];
  const trimmed = [];
  const badFiles = [];
  const dupes = [];
  let attachments = 0;

  rows.slice(1).forEach(function (row, n) {
    const line = n + 2;

    let title = cell(row, 'title');
    if (!title) {
      // A row with words in it but no title cannot be shown - the page
      // lists by title and readKnowledge filters on it. A wholly blank
      // line at the bottom of the sheet is not worth mentioning.
      if (row.join('').trim()) noTitle.push(line);
      return;
    }

    if (title.length > MAX_TITLE) {
      title = title.slice(0, MAX_TITLE);
      trimmed.push('line ' + line + ' title');
    }

    let body = cell(row, 'body');
    if (body.length > MAX_BODY) {
      body = body.slice(0, MAX_BODY);
      trimmed.push('line ' + line + ' body');
    }

    const created = readStamp(cell(row, 'created'));
    const updated = readStamp(cell(row, 'updated'));

    let shareId = cell(row, 'shareId');
    if (!shareId) {
      shareId = mintId(title, created);
      minted.push(line);
    }

    /*
      TWO ROWS WITH ONE ID. share_id is the primary key, so the second
      INSERT would be an update of the first inside the same transaction -
      the earlier row loaded and then silently overwritten. Keeping the
      first and naming the rest says which one is on the page.
    */
    if (seen[shareId]) { dupes.push(line); return; }
    seen[shareId] = true;

    const parsed = readFiles(cell(row, 'files'));
    if (parsed.broken) badFiles.push(line);
    attachments += parsed.files.length;

    shares.push({
      shareId: shareId,
      title: title,
      body: body,
      tags: cell(row, 'tags'),
      author: cell(row, 'author') || 'Unknown',
      authorId: cell(row, 'authorId'),
      // NOT NULL on both columns. A share with no date at all is loaded as
      // posted now, which puts it at the top of the feed - better than
      // refusing to load somebody's work over an empty cell.
      created: created || new Date(),
      updated: updated || created || new Date(),
      files: parsed.files
    });
  });

  if (!shares.length) {
    console.error('');
    console.error('  Nothing in that file could be loaded.');
    console.error('');
    process.exit(1);
  }

  // ---- what is here already, so the run can say what it did to it -------
  const had = await db.query('SELECT share_id FROM knowledge');
  const before = {};
  had.forEach(function (r) { before[r.share_id] = true; });

  const fresh = shares.filter(function (s) { return !before[s.shareId]; });
  const again = shares.length - fresh.length;
  const untouched = had.length - again;

  await load(shares);

  // ---- read it back the way the page does -------------------------------
  const after = await content.readKnowledge();

  console.log('');
  console.log('  ' + fresh.length + ' share(s) loaded' +
              (again ? ', ' + again + ' brought up to date' : '') +
              (untouched ? ', ' + untouched + ' already here and left alone'
                         : ''));
  if (attachments) {
    console.log('  ' + attachments + ' attachment(s) indexed, opened from ' +
                'Drive by file id');
  }

  console.log('');
  after.shares.slice(0, 12).forEach(function (s) {
    console.log('    ' + String(s.created).padEnd(12) +
                s.title.slice(0, 46).padEnd(48) +
                s.author.slice(0, 18) +
                ((s.files || []).length ? '  [' + s.files.length + ']' : ''));
  });
  if (after.shares.length > 12) {
    console.log('    ... and ' + (after.shares.length - 12) + ' more');
  }

  console.log('');
  console.log('  Knowledge Share now has ' + after.count + ' share(s).');

  // ---- anything worth knowing, after the good news ----------------------
  if (noTitle.length) {
    console.log('');
    console.log('  ' + noTitle.length + ' row(s) have no title and were ' +
                'left out: line ' + noTitle.slice(0, 8).join(', ') +
                (noTitle.length > 8 ? ' and more' : ''));
  }
  if (dupes.length) {
    console.log('');
    console.log('  ' + dupes.length + ' row(s) repeat an ID already used ' +
                'further up the sheet, so only');
    console.log('  the first was kept: line ' + dupes.slice(0, 8).join(', ') +
                (dupes.length > 8 ? ' and more' : ''));
  }
  if (minted.length) {
    console.log('');
    console.log('  ' + minted.length + ' row(s) have an empty ID column and ' +
                'were given one built from');
    console.log('  the title and date, so a re-run finds the same share ' +
                'again: line ' +
                minted.slice(0, 8).join(', ') +
                (minted.length > 8 ? ' and more' : ''));
  }
  if (trimmed.length) {
    console.log('');
    console.log('  ' + trimmed.length + ' field(s) were longer than the page ' +
                'accepts and were cut to fit:');
    console.log('  ' + trimmed.slice(0, 6).join(', ') +
                (trimmed.length > 6 ? ' and more' : ''));
  }
  if (badFiles.length) {
    console.log('');
    console.log('  ' + badFiles.length + ' row(s) have a Files column that ' +
                'could not be read, and loaded');
    console.log('  with no attachments: line ' + badFiles.slice(0, 8).join(', ') +
                (badFiles.length > 8 ? ' and more' : ''));
  }

  /*
    WHOSE REMOVE BUTTON. deleteKnowledge matches author_id against the
    signed-in employee ID and nothing else - not even an admin can remove
    somebody else's share. So a share whose Author ID is blank, or is an ID
    that is not in the directory, is a share nobody can take down from the
    page. Worth saying once, because it is invisible until somebody tries.
  */
  const orphan = shares.filter(function (s) { return !s.authorId; }).length;
  if (orphan) {
    console.log('');
    console.log('  ' + orphan + ' share(s) have no Author ID. They show and ' +
                'read normally, but no');
    console.log('  one can remove them from the page - removing matches the ' +
                'author.');
  }

  const ids = shares.map(function (s) { return s.authorId; })
    .filter(Boolean);
  if (ids.length) {
    const known = await db.query(
      'SELECT employee_id FROM team WHERE employee_id = ANY($1)',
      [Array.from(new Set(ids))]);
    const have = {};
    known.forEach(function (r) { have[r.employee_id] = true; });
    const strangers = Array.from(new Set(ids.filter(function (id) {
      return !have[id];
    })));
    if (strangers.length) {
      console.log('');
      console.log('  ' + strangers.length + ' Author ID(s) are not in the ' +
                  'directory - most likely people who');
      console.log('  have since left. Their shares stay, under the name the ' +
                  'sheet recorded.');
    }
  }

  console.log('');
  await db.pool.end();
}


/**
 * The shares, upserted. One transaction.
 *
 * WHOLE, OR NOT AT ALL. Half a feed is worse than none: a reader cannot
 * tell a share that failed to load from one nobody wrote, so a run that
 * fell over in the middle would look like the migration had finished.
 */
async function load(shares) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    for (const s of shares) {
      await client.query(
        `INSERT INTO knowledge (share_id, title, body, tags, author,
                                author_id, created, updated, files)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
         ON CONFLICT (share_id) DO UPDATE SET
           title     = EXCLUDED.title,
           body      = EXCLUDED.body,
           tags      = EXCLUDED.tags,
           author    = EXCLUDED.author,
           author_id = EXCLUDED.author_id,
           created   = EXCLUDED.created,
           updated   = EXCLUDED.updated,
           files     = EXCLUDED.files`,
        [s.shareId, s.title, s.body, s.tags, s.author, s.authorId,
         s.created, s.updated, JSON.stringify(s.files)]);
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
  console.error('  so Knowledge Share is as it was.');
  console.error('');
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
