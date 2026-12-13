/**
 * check-attachments.js - why will an attachment not attach?
 * ===========================================================================
 *
 * Run it:   node check-attachments.js
 *
 * WHY THIS EXISTS. Every failed attachment came back as the words "could
 * not attach that file", which names nothing, and the real reason went
 * into eas.log where nobody reads it at the moment they need it. Three
 * guesses were made from those words and all three were wrong: the table
 * was there, the columns were there, and the API account could write.
 *
 * So this stops guessing. It does exactly what the Share dialog does -
 * posts a share, sends one piece of a small file, reads it back, and
 * removes both - and prints what the database actually said at the step
 * that failed. It touches nothing else and leaves nothing behind.
 *
 * It talks to the DATABASE directly rather than over HTTP, because the
 * question is what the database refuses and a 500 in between only hides
 * it again.
 */
'use strict';

require('dotenv').config();
const db = require('./db');

const MARK = 'ATTACHMENT-CHECK';
let bad = 0;

function ok(what, detail) {
  console.log('  ok    ' + what + (detail ? '   ' + detail : ''));
}
function stop(what, why) {
  bad++;
  console.log('  STOP  ' + what);
  (Array.isArray(why) ? why : [why]).forEach(function (line) {
    if (line) console.log('        ' + line);
  });
}

/* The two things a Postgres error can be that have an answer. */
function advise(err) {
  const code = err && err.code;
  if (code === '42P01') {
    return ['The table is not there. In pgAdmin, signed in as postgres:',
            'Query Tool, Open File, db\\26-knowledge-file.sql, F5.'];
  }
  if (code === '42501') {
    return ['This account may not use the table. Run the GRANT at the end',
            'of db\\26-knowledge-file.sql, as postgres.'];
  }
  if (code === '23503') {
    return ['The share it was attached to is not there - a foreign key',
            'refused it. That is a fault in the upload, not in the setup.'];
  }
  if (code === '23514') {
    return ['A CHECK on the table refused the row. The message above says',
            'which one; db\\26-knowledge-file.sql says what each is for.'];
  }
  if (code === '22001') {
    return ['Something was too long for its column - most likely the file',
            'name. The limit is 260 characters.'];
  }
  return ['Send this whole block on. The code and message above are the',
          'part that names it.'];
}

(async function () {
  console.log('');
  console.log('  ============================================================');
  console.log('   Can this machine store a Knowledge Share attachment?');
  console.log('  ============================================================');
  console.log('');

  let who = '(unknown)';
  try {
    const row = await db.query(
      'SELECT current_user AS u, current_database() AS d, version() AS v');
    who = row[0].u;
    ok(String(row[0].v).split(' ').slice(0, 2).join(' ') +
       ', database ' + row[0].d + ', as ' + row[0].u);
  } catch (err) {
    stop('cannot reach the database at all: ' + err.message,
         ['Check PGHOST, PGPORT, PGUSER and PGPASSWORD in api\\.env.']);
    await db.pool.end();
    process.exit(1);
  }

  /* ---- 1. is the table there ---- */
  const there = await db.query(
    "SELECT to_regclass('public.knowledge_file') IS NOT NULL AS ok");
  if (!there[0].ok) {
    stop('there is no knowledge_file table',
         advise({ code: '42P01' }));
    await db.pool.end();
    process.exit(1);
  }
  ok('the knowledge_file table is there');

  /* ---- 2. may this account use it ---- */
  const may = await db.query(
    `SELECT has_table_privilege($1, 'knowledge_file', 'INSERT') AS ins,
            has_table_privilege($1, 'knowledge_file', 'SELECT') AS sel,
            has_table_privilege($1, 'knowledge_file', 'UPDATE') AS upd,
            has_table_privilege($1, 'knowledge',      'SELECT') AS kn`, [who]);
  const m = may[0];
  if (!m.ins || !m.sel || !m.upd || !m.kn) {
    stop(who + ' is missing a privilege: ' +
         [[!m.ins, 'INSERT'], [!m.sel, 'SELECT'], [!m.upd, 'UPDATE']]
           .filter(function (x) { return x[0]; })
           .map(function (x) { return x[1]; }).join(', ') +
         ' on knowledge_file' + (m.kn ? '' : ', and SELECT on knowledge'),
         advise({ code: '42501' }));
  } else {
    ok(who + ' may read and write it');
  }

  /* ---- 3. actually do it, the way the dialog does ---- */
  const shareId = 'K' + MARK + '-' + Date.now().toString(36);
  const fileId = 'KF' + MARK + '-' + Date.now().toString(36);
  const piece = Buffer.alloc(4096, 7);
  let madeShare = false;

  try {
    await db.query(
      `INSERT INTO knowledge (share_id, title, body, tags, author, author_id)
       VALUES ($1, $2, 'written by check-attachments.js', '[]'::jsonb,
               'check', '00000000')`,
      [shareId, MARK]);
    madeShare = true;
    ok('a share can be written');
  } catch (err) {
    stop('a share itself could not be written: ' + err.message +
         (err.code ? ' [' + err.code + ']' : ''), advise(err));
  }

  if (madeShare) {
    try {
      await db.query(
        `INSERT INTO knowledge_file
           (file_id, share_id, name, mime, bytes, declared, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [fileId, shareId, 'check-attachments.pdf', 'application/pdf',
         piece, piece.length, '00000000']);
      ok('AND AN ATTACHMENT CAN BE WRITTEN, ' + piece.length + ' bytes');

      const back = await db.query(
        'SELECT octet_length(bytes) AS n FROM knowledge_file WHERE file_id = $1',
        [fileId]);
      if (back.length && Number(back[0].n) === piece.length) {
        ok('and read back whole');
      } else {
        stop('it went in but did not come back the same size',
             ['Wrote ' + piece.length + ', read ' +
              (back.length ? back[0].n : 'nothing') + '.']);
      }
    } catch (err) {
      stop('THE ATTACHMENT WAS REFUSED: ' + err.message +
           (err.code ? ' [' + err.code + ']' : ''), advise(err));
      if (err.detail) console.log('        detail: ' + err.detail);
      if (err.constraint) console.log('        constraint: ' + err.constraint);
    }

    /* the share goes, and the cascade takes the file with it */
    await db.query('DELETE FROM knowledge WHERE share_id = $1', [shareId]);
    const left = await db.query(
      'SELECT count(*)::int AS n FROM knowledge_file WHERE file_id = $1',
      [fileId]);
    if (left[0].n === 0) {
      ok('and removing the share took the attachment with it');
    } else {
      await db.query('DELETE FROM knowledge_file WHERE file_id = $1', [fileId]);
      stop('the attachment outlived its share',
           ['ON DELETE CASCADE is missing from the foreign key. Run',
            'db\\26-knowledge-file.sql again, as postgres.']);
    }
  }

  console.log('');
  console.log(bad
    ? '  ' + bad + ' thing(s) stop an attachment being stored, above.'
    : '  Nothing here stops an attachment being stored.');
  if (!bad) {
    console.log('');
    console.log('  So the database is not the problem. Try the upload once');
    console.log('  more: the dialog now prints what the server actually');
    console.log('  said instead of "could not attach that file". If it');
    console.log('  still will not say, the last 40 lines of eas.log will:');
    console.log('      Get-Content eas.log -Tail 40');
  }
  console.log('');
  await db.pool.end();
  process.exit(bad ? 1 : 0);
})().catch(async function (err) {
  console.error('');
  console.error('  This check itself fell over: ' + (err && err.stack || err));
  console.error('');
  try { await db.pool.end(); } catch (e) { /* going anyway */ }
  process.exit(1);
});
