/**
 * import-messages.js - the conversations, out of the sheet.
 * ===========================================================================
 *
 *     cd api
 *     node import-messages.js
 *
 * It finds THREADS.csv and MESSAGES.csv in ..\data\, tells you what it
 * found wrong, loads them, and prints what is now in the inbox.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS IS WORTH MIGRATING AND NOT STARTING AGAIN
 * ---------------------------------------------------------------------------
 *
 * Because the answers are in it. Fifteen queries from eight people, and
 * every one is a question somebody asked and a colleague answered - which
 * is the only record of why a thing was done the way it was. An inbox that
 * starts empty on cutover throws that away and invites the same fifteen
 * questions again.
 *
 * It is also the half of Help & FAQ that is not the FAQ. The published
 * questions are seven; the conversations are the rest of the page.
 *
 * ---------------------------------------------------------------------------
 * WHAT COMES ACROSS AND WHAT CANNOT
 * ---------------------------------------------------------------------------
 *
 * Everything in the two tabs: the thread, who started it, whether they were
 * verified, when, the topic, the status, the counters the inbox reads, and
 * every line of every conversation with its author and the time it was
 * written.
 *
 * WHAT CANNOT: the IMAGES. A line's Files column is a JSON index of
 * pictures held in a private Drive folder and served through the Apps
 * Script, never by a link - see CHAT_FOLDER_KEY in Messenger.gs. There is
 * no Drive client here and no endpoint that serves one, so the index comes
 * across and the pictures do not. A line that had a screenshot keeps its
 * words and loses the screenshot, and this says how many.
 *
 * THAT IS REPORTED RATHER THAN HIDDEN, because somebody reading an old
 * answer that says "see the attached" needs to know the attachment is in
 * the old system and not lost.
 *
 * ---------------------------------------------------------------------------
 * RE-RUNNABLE. It replaces both tables.
 * ---------------------------------------------------------------------------
 *
 * They are a copy of two tabs, and a loader that added would give every
 * line a twin on the second run: a message has no natural key beyond its
 * own id, and running it twice must not turn one question into two.
 *
 * SO ANYTHING WRITTEN IN THE NEW SYSTEM SINCE THE LAST RUN IS LOST. That
 * is the right trade before cutover and the wrong one after it, so the
 * count of what is about to be thrown away is printed first, and anything
 * whose id the sheet does not know is named.
 *
 * ---------------------------------------------------------------------------
 * WHERE THE FILES COME FROM
 * ---------------------------------------------------------------------------
 *
 *   1  Open the TVL-EAS database spreadsheet
 *   2  Click the THREADS tab  -> File -> Download -> CSV -> data\THREADS.csv
 *   3  Click the MESSAGES tab -> the same            -> data\MESSAGES.csv
 *
 * NO NAME, EMPLOYEE ID OR MESSAGE IS WRITTEN INTO THIS FILE. They are in
 * the CSVs, which .gitignore blocks, and in the database.
 */

require('dotenv').config();

const fs = require('fs');
const path = require('path');

const db = require('./db');

const DATA = path.join(__dirname, '..', 'data');
const THREADS = path.join(DATA, 'THREADS.csv');
const MESSAGES = path.join(DATA, 'MESSAGES.csv');

/* THREAD_COLUMNS [Config.gs:1157]. Matched by name, not by position. */
const WANT_THREAD = {
  id:       ['threadid'],
  person:   ['person'],
  verified: ['verified'],
  started:  ['started'],
  topic:    ['topic'],
  lastAt:   ['lastmessageat'],
  lastBy:   ['lastmessageby'],
  status:   ['status'],
  waiting:  ['waitingforteam'],
  unread:   ['unreadbyperson'],
  name:     ['name']
};

/* MESSAGE_COLUMNS [Config.gs:1174]. */
const WANT_MESSAGE = {
  id:     ['messageid'],
  thread: ['threadid'],
  at:     ['at'],
  side:   ['side'],
  author: ['author'],
  body:   ['text', 'body'],
  name:   ['authorname'],
  files:  ['files']
};

/* msg_thread.status CHECK and msg_line.side CHECK [08-messenger.sql]. */
const STATUSES = ['OPEN', 'CLOSED'];
const SIDES = ['USER', 'TEAM'];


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


function columnsOf(header, wanted, required) {
  const headers = header.map(flat);
  const at = {};
  const missing = [];
  Object.keys(wanted).forEach(function (key) {
    at[key] = -1;
    for (let i = 0; i < wanted[key].length; i++) {
      const found = headers.indexOf(wanted[key][i]);
      if (found !== -1) { at[key] = found; break; }
    }
    if (at[key] === -1 && required.indexOf(key) !== -1) missing.push(key);
  });
  return { at: at, missing: missing };
}


/**
 * A date and time out of a spreadsheet cell, or null.
 *
 * DAY FIRST WHEN IT IS AMBIGUOUS, and here it decides the ORDER OF A
 * CONVERSATION. Reading 05/11 as the fifth of May puts a reply six months
 * before the question it answers, and the thread reads as nonsense with
 * nothing visibly broken.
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


/** 'Yes', 'TRUE', '1' and an actual boolean all mean the same thing. */
function readBool(value) {
  return /^(y|yes|true|1)$/i.test(String(value === null || value === undefined
                                         ? '' : value).trim());
}


/**
 * The Files cell, as jsonb.
 *
 * ALWAYS AN ARRAY. The column is NOT NULL and the page iterates it, so a
 * blank cell has to become [] and not null - and a cell holding something
 * that is not JSON has to become [] as well rather than taking the whole
 * import down over one malformed index.
 *
 * @return {{json: string, count: number, bad: boolean}}
 */
function readFiles(value) {
  const text = String(value || '').trim();
  if (!text) return { json: '[]', count: 0, bad: false };
  try {
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) return { json: '[]', count: 0, bad: true };
    return { json: JSON.stringify(parsed), count: parsed.length, bad: false };
  } catch (e) {
    return { json: '[]', count: 0, bad: true };
  }
}


function readCsv(file, what) {
  if (!fs.existsSync(file)) {
    console.error('');
    console.error('  Cannot find ' + file);
    console.error('');
    console.error('  Export the tab from the Google Sheet:');
    console.error('    open the ' + what + ' tab, then');
    console.error('    File -> Download -> Comma Separated Values (.csv)');
    console.error('  then save it there with exactly that name.');
    console.error('');
    process.exit(1);
  }
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  DATE_ORDER = sheetDate.announce(rows, process.argv);
  return rows;
}


function readTable(file, what, wanted, required) {
  const rows = readCsv(file, what);
  if (rows.length < 2) {
    console.error('');
    console.error('  ' + file + ' has no rows under its headers.');
    console.error('');
    process.exit(1);
  }
  const cols = columnsOf(rows[0], wanted, required);
  if (cols.missing.length) {
    console.error('');
    console.error('  These columns are not in ' + what + '.csv: ' +
                  cols.missing.join(', '));
    console.error('  It has: ' + rows[0].join(', '));
    console.error('');
    console.error('  Export the ' + what + ' tab itself and not another one.');
    console.error('');
    process.exit(1);
  }
  return { rows: rows.slice(1), at: cols.at };
}


async function main() {
  console.log('');
  console.log('  Reading ' + THREADS);
  console.log('  Reading ' + MESSAGES);

  const T = readTable(THREADS, 'THREADS', WANT_THREAD, ['id', 'person']);
  const M = readTable(MESSAGES, 'MESSAGES', WANT_MESSAGE, ['id', 'thread']);

  const cellOf = function (at) {
    return function (row, key) {
      const i = at[key];
      if (i === -1) return '';
      return String(row[i] === undefined || row[i] === null ? '' : row[i])
               .trim();
    };
  };
  const tc = cellOf(T.at);
  const mc = cellOf(M.at);

  // ---- the threads ----
  const threads = [];
  const seenThread = {};
  const noThreadId = [];
  const dupThread = [];
  const badStatus = [];

  T.rows.forEach(function (row, n) {
    const id = tc(row, 'id');
    if (!id) { noThreadId.push(n + 2); return; }
    if (seenThread[id]) { dupThread.push(n + 2); return; }
    seenThread[id] = true;

    let status = tc(row, 'status').toUpperCase();
    if (STATUSES.indexOf(status) === -1) {
      if (status) badStatus.push(id + ' (' + status + ')');
      status = 'OPEN';
    }

    threads.push({
      thread_id: id,
      person: tc(row, 'person'),
      verified: readBool(tc(row, 'verified')),
      started: readDate(tc(row, 'started')),
      topic: tc(row, 'topic'),
      last_message_at: readDate(tc(row, 'lastAt')),
      last_message_by: tc(row, 'lastBy'),
      status: status,
      waiting_for_team: Number(tc(row, 'waiting')) || 0,
      unread_by_person: Number(tc(row, 'unread')) || 0,
      name: tc(row, 'name')
    });
  });

  // ---- the lines ----
  const lines = [];
  const seenLine = {};
  const noLineId = [];
  const dupLine = [];
  const orphan = [];
  const noDate = [];
  const badSide = [];
  let withFiles = 0;
  let fileCount = 0;
  let badFiles = 0;

  M.rows.forEach(function (row, n) {
    const id = mc(row, 'id');
    const thread = mc(row, 'thread');
    if (!id) { noLineId.push(n + 2); return; }
    if (seenLine[id]) { dupLine.push(n + 2); return; }

    /*
      A LINE WHOSE THREAD IS NOT IN THE OTHER TAB CANNOT BE STORED.
      msg_line.thread_id REFERENCES msg_thread(thread_id), which is right -
      a message belongs to a conversation - so these are reported by thread
      rather than taking the whole transaction down with a foreign key
      error naming one of them.
    */
    if (!seenThread[thread]) {
      if (orphan.indexOf(thread) === -1) orphan.push(thread);
      return;
    }

    /*
      AND A LINE WITH NO TIME CANNOT BE PLACED. at is NOT NULL and the
      thread is drawn in time order; a line with no date would have to be
      given one, and an invented time in the middle of somebody's
      conversation is worse than a line that is reported missing.
    */
    const at = readDate(mc(row, 'at'));
    if (!at) { noDate.push(id); return; }

    let side = mc(row, 'side').toUpperCase();
    if (SIDES.indexOf(side) === -1) {
      if (side) badSide.push(id + ' (' + side + ')');
      /*
        WHICH WAY TO GUESS. A line with an author who is not the person
        who started the thread came from the team; otherwise it is the
        person's own. Better than defaulting every unreadable one to USER,
        which would put the team's answers on the wrong side of the
        conversation.
      */
      const author = mc(row, 'author');
      const owner = (threads.filter(function (t) {
        return t.thread_id === thread;
      })[0] || {}).person;
      side = (author && owner && author !== owner) ? 'TEAM' : 'USER';
    }

    const files = readFiles(mc(row, 'files'));
    if (files.bad) badFiles++;
    if (files.count) { withFiles++; fileCount += files.count; }

    seenLine[id] = true;
    lines.push({
      message_id: id,
      thread_id: thread,
      at: at,
      side: side,
      author: mc(row, 'author'),
      body: mc(row, 'body'),
      author_name: mc(row, 'name'),
      files: files.json
    });
  });

  // ---- what was wrong ----
  const say = function (n, what, list) {
    if (!n) return;
    console.log('  ' + n + ' ' + what +
                (list && list.length
                   ? ': ' + list.slice(0, 6).join(', ') +
                     (list.length > 6 ? ' and more' : '')
                   : ''));
  };
  console.log('');
  say(noThreadId.length, 'thread row(s) have no Thread ID and were left out',
      noThreadId.map(String));
  say(dupThread.length, 'thread row(s) repeat a Thread ID and were left out',
      dupThread.map(String));
  say(badStatus.length, 'thread(s) have a status this database does not ' +
      'know, and came in as OPEN', badStatus);
  say(noLineId.length, 'message row(s) have no Message ID and were left out',
      noLineId.map(String));
  say(dupLine.length, 'message row(s) repeat a Message ID and were left out',
      dupLine.map(String));
  say(orphan.length, 'thread(s) are named by a message but are not in ' +
      'THREADS.csv, so those messages were left out', orphan);
  say(noDate.length, 'message(s) have no readable time and were left out',
      noDate);
  say(badSide.length, 'message(s) have a side this database does not know, ' +
      'and were placed by their author', badSide);
  say(badFiles, 'message(s) have an attachment index that is not JSON, and ' +
      'came in with none');

  if (!threads.length) {
    console.error('');
    console.error('  No threads could be loaded.');
    console.error('');
    process.exit(1);
  }

  const out = await load(threads, lines);

  console.log('');
  if (out.replaced.threads || out.replaced.lines) {
    console.log('  Replaced ' + out.replaced.threads + ' thread(s) and ' +
                out.replaced.lines + ' line(s) that were already there.');
    if (out.lost.length) {
      console.log('  ' + out.lost.length + ' of those thread(s) are NOT in ' +
                  'the sheet and are gone:');
      console.log('    ' + out.lost.slice(0, 8).join(', ') +
                  (out.lost.length > 8 ? ' and more' : ''));
      console.log('  Anything written in this system since the last import ' +
                  'is in that number.');
    }
    console.log('');
  }

  console.log('  ' + out.threads + ' conversation(s), ' + out.lines +
              ' line(s).');
  console.log('    ' + out.open + ' open, ' + (out.threads - out.open) +
              ' closed');
  console.log('    ' + out.people + ' different people');
  console.log('    ' + out.waiting + ' waiting for an answer from the team');

  if (withFiles) {
    console.log('');
    console.log('  ' + withFiles + ' line(s) had ' + fileCount +
                ' picture(s) attached.');
    console.log('  THE INDEX CAME ACROSS AND THE PICTURES DID NOT. They are ' +
                'in a private');
    console.log('  Drive folder that only the Apps Script can serve - see ' +
                'CHAT_FOLDER_KEY');
    console.log('  in Messenger.gs. Those lines keep their words. Anybody ' +
                'reading an old');
    console.log('  answer that says "see the attached" has to go back to ' +
                'the old system');
    console.log('  for the picture.');
  }

  console.log('');
  console.log('  These are on Help & FAQ, under the published questions.');
  console.log('');

  await db.pool.end();
}


/**
 * Both tables, replaced, in one transaction.
 *
 * WHOLE, OR NOT AT ALL. msg_line points at msg_thread, so a load that fell
 * over between the two would leave conversations with no lines in them -
 * an inbox of empty questions, which is worse than the old inbox.
 */
async function load(threads, lines) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const had = (await client.query(
      'SELECT thread_id FROM msg_thread')).rows.map(function (r) {
        return r.thread_id;
      });
    const hadLines = (await client.query(
      'SELECT count(*)::int AS n FROM msg_line')).rows[0].n;

    const coming = {};
    threads.forEach(function (t) { coming[t.thread_id] = true; });
    const lost = had.filter(function (id) { return !coming[id]; });

    /*
      THE LINES GO FIRST. msg_line REFERENCES msg_thread ON DELETE CASCADE,
      so deleting the threads would take them anyway - but doing it in this
      order means the statement that empties msg_line is written down,
      rather than happening as a side effect somebody has to know about.
    */
    await client.query('DELETE FROM msg_line');
    await client.query('DELETE FROM msg_thread');

    for (const t of threads) {
      await client.query(
        `INSERT INTO msg_thread (thread_id, person, verified, started, topic,
                                 last_message_at, last_message_by, status,
                                 waiting_for_team, unread_by_person, name)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [t.thread_id, t.person, t.verified, t.started, t.topic,
         t.last_message_at, t.last_message_by, t.status,
         t.waiting_for_team, t.unread_by_person, t.name]);
    }

    for (const l of lines) {
      await client.query(
        `INSERT INTO msg_line (message_id, thread_id, at, side, author, body,
                               author_name, files)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
        [l.message_id, l.thread_id, l.at, l.side, l.author, l.body,
         l.author_name, l.files]);
    }

    const sums = (await client.query(
      `SELECT count(*)::int                                   AS threads,
              count(*) FILTER (WHERE status = 'OPEN')::int    AS open,
              count(DISTINCT person)::int                     AS people,
              coalesce(sum(waiting_for_team), 0)::int         AS waiting
         FROM msg_thread`)).rows[0];
    const lineCount = (await client.query(
      'SELECT count(*)::int AS n FROM msg_line')).rows[0].n;

    await client.query('COMMIT');

    return {
      threads: sums.threads, open: sums.open, people: sums.people,
      waiting: sums.waiting, lines: lineCount,
      replaced: { threads: had.length, lines: hadLines },
      lost: lost
    };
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
  console.error('  so the conversations are as they were.');
  console.error('');
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
