/**
 * check-preview.js - why will a presentation not show as pages?
 * ===========================================================================
 *
 * WHAT THIS IS FOR.
 *
 * The screen can only ever say "preparing a preview" and then either show
 * the document or show a card. When it shows the card, the reason came
 * from LibreOffice, through two layers that each shorten it. This runs the
 * same conversion with nothing in the way and prints everything: which
 * program, which command line, how long, what it said, and whether a file
 * came out.
 *
 *     node check-preview.js            look, change nothing
 *     node check-preview.js --retry    also clear every failed preview,
 *                                      so the pages try them again
 *
 * WHY --retry EXISTS.
 *
 * A preview failure is written against the file. Some of those are final -
 * the file is not a document inside - and some were only ever about the
 * machine. Until a converter was installed, and until the Windows launcher
 * question below was settled, failures of the second kind could be written
 * down as the first. --retry forgets all of them. The ones that are really
 * about the file will simply be found out again, once, the next time
 * somebody opens that share.
 *
 * THE WINDOWS LAUNCHER QUESTION, SINCE IT IS WHAT THIS MOSTLY FINDS.
 *
 * soffice.exe is the windowed launcher. Given a conversion it may pass the
 * job to a LibreOffice that is already running and exit straight away,
 * having written nothing, reporting success. soffice.com beside it is the
 * console build: it waits, and it talks back. This prints which of the two
 * is being used, and how long the run took - under a second and empty is
 * the launcher's signature, not a difficult file.
 */

require('dotenv').config();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const db = require('./db');
const preview = require('./preview');
const { learnKind } = require('./content');

const RETRY = process.argv.indexOf('--retry') !== -1;

function line(s) { console.log('  ' + (s === undefined ? '' : s)); }
function head(s) {
  console.log('');
  console.log('  ' + s);
  console.log('  ' + '-'.repeat(s.length));
}
function ok(s) { line('ok    ' + s); }
function warn(s) { line('WARN  ' + s); }
function stop(s) { line('STOP  ' + s); }
function note(s) { line('      ' + s); }


/*
  A DOCUMENT OF OUR OWN TO CONVERT FIRST.

  Everything after this depends on LibreOffice working at all, and the
  stored attachments are the worst possible thing to find that out with:
  if one of them fails there is no telling whether the converter is
  broken or that file is. Five words of RTF are a real document, convert
  in well under a second, and cannot themselves be the problem.
*/
const TINY_RTF = Buffer.from(
  '{\\rtf1\\ansi\\deff0 {\\fonttbl{\\f0 Arial;}}\\f0\\fs24 ' +
  'TVL-EAS preview check.\\par}', 'latin1');


async function main() {
  console.log('');
  console.log('  ============================================================');
  console.log('   TVL-EAS - why will a document not show as pages');
  console.log('  ============================================================');

  /* ------------------------------------------------- the converter */
  head('THE CONVERTER');

  const soffice = preview.sofficePath();
  if (!soffice) {
    stop('LibreOffice is not installed on this machine');
    note('Nothing here can convert anything until it is. Get it from');
    note('libreoffice.org/download, Windows 64-bit, install with the');
    note('defaults, then run this again.');
    await db.pool.end();
    process.exit(1);
  }
  ok('found  ' + soffice);

  if (process.platform === 'win32') {
    if (/soffice\.com$/i.test(soffice)) {
      ok('and it is the console build, which waits and reports back');
    } else {
      warn('this is the WINDOWED launcher, not soffice.com');
      note('It can hand the job to a LibreOffice that is already running');
      note('and exit having written nothing. If soffice.com is beside it,');
      note('point SOFFICE_PATH at that instead in api\\.env.');
    }
  }

  line('');
  line('      temp folder   ' + os.tmpdir());
  line('      profile URL   ' + preview.fileUrl(
    path.join(os.tmpdir(), 'eas-preview-xxxx', 'profile')));
  note('(that must start file:/// with three slashes, or the throwaway');
  note(' profile is not used and a running LibreOffice blocks the run)');

  /*
    AND WHETHER ONE IS ALREADY RUNNING, because on Windows that is the
    single most likely reason a conversion comes back empty.
  */
  if (process.platform === 'win32') {
    let running = '';
    try {
      running = String(execFileSync('tasklist',
        ['/FI', 'IMAGENAME eq soffice.bin', '/NH'],
        { windowsHide: true, timeout: 15000 }));
    } catch (e) { running = ''; }
    if (/soffice\.bin/i.test(running)) {
      warn('a LibreOffice is ALREADY RUNNING on this machine');
      note('Close it, or if nothing is open it is a leftover:');
      note('    taskkill /IM soffice.bin /F');
    } else {
      ok('no LibreOffice is running, so nothing to collide with');
    }
  }

  /* ------------------------------------------- does it convert at all */
  head('CONVERTING SOMETHING WE WROTE OURSELVES');

  const began = Date.now();
  const mine = await preview.toPdf(TINY_RTF, 'check.rtf');
  const took = Date.now() - began;

  if (mine.ok) {
    ok('converted 1 paragraph of RTF to a ' + mine.pdf.length +
       ' byte PDF in ' + took + 'ms');
    if (took > 20000) {
      warn('that is very slow for one paragraph');
      note('The first conversion after a restart builds a profile and can');
      note('be slow once. If every run is this slow, the machine is the');
      note('problem, not the files.');
    }
  } else {
    stop('LibreOffice could not convert a file we wrote ourselves');
    note(mine.why);
    note('');
    note('Nothing stored here will convert either until this does. The');
    note('line above is LibreOffice\'s own, not ours.');
    await db.pool.end();
    process.exit(1);
  }

  /* ----------------------------------------------- the real attachments */
  head('THE ATTACHMENTS THAT NEED CONVERTING');

  let rows = [];
  try {
    rows = await db.query(
      `SELECT file_id, name, mime, preview_state, preview_note,
              octet_length(bytes) AS size,
              octet_length(preview_bytes) AS psize
         FROM knowledge_file
        WHERE complete
        ORDER BY name`);
  } catch (e) {
    stop('could not read knowledge_file: ' + e.message);
    note('If it says the table or a column is missing, run');
    note('db\\26-knowledge-file.sql and db\\30-knowledge-preview.sql in');
    note('pgAdmin, signed in as postgres.');
    await db.pool.end();
    process.exit(1);
  }

  if (!rows.length) {
    warn('there are no stored attachments at all');
    note('The five shares imported from the old system keep their files on');
    note('Google Drive - those are not converted here and never were.');
    await db.pool.end();
    return;
  }

  let waiting = 0;
  let ready = 0;
  let badFile = 0;      /* about the file - an answer, not a fault */
  let badMachine = 0;   /* about this machine - the thing to fix */

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const can = preview.convertible(learnKind(r.mime, r.name));

    const state = r.preview_state || 'not tried';
    const tag = (r.name || '(no name)').slice(0, 46);

    if (!can) {
      line('..    ' + pad(tag) + 'nothing to convert for this kind');
      continue;
    }
    if (state === 'ready' && Number(r.psize) > 0) {
      ready++;
      line('ok    ' + pad(tag) + 'shown as pages, ' + Number(r.psize) + ' byte PDF');
      continue;
    }

    /* Everything else is converted here and now, and reported in full. */
    const got = await db.query(
      'SELECT bytes FROM knowledge_file WHERE file_id = $1', [r.file_id]);
    const t0 = Date.now();
    const out = await preview.toPdf(got.length ? got[0].bytes : Buffer.alloc(0),
                                    r.name);
    const ms = Date.now() - t0;

    if (out.ok) {
      waiting++;
      ok(pad(tag) + 'converts fine in ' + ms + 'ms (' + out.pdf.length + ' bytes)');
      if (state !== 'not tried') {
        note('it was marked "' + state + '": ' + (r.preview_note || ''));
        note(RETRY ? 'that mark is being cleared below'
                   : 'run this again with --retry to clear that');
      }
    } else if (out.off) {
      badMachine++;
      stop(pad(tag) + 'THIS MACHINE');
      note(out.why);
    } else {
      badFile++;
      line('..    ' + pad(tag) + 'this file');
      note(out.why);
    }
  }

  /* ------------------------------------------------------------ clearing */
  if (RETRY) {
    head('CLEARING');
    const cleared = await db.query(
      `UPDATE knowledge_file
          SET preview_state = NULL, preview_at = NULL,
              preview_note = NULL, preview_bytes = NULL
        WHERE complete AND coalesce(preview_state, '') <> 'ready'
        RETURNING file_id`);
    ok(cleared.length + ' attachment(s) will be tried again when somebody' +
       ' opens that share');
  }

  /* ------------------------------------------------------------- summary */
  head('IN SHORT');
  if (badMachine) {
    stop(badMachine + ' attachment(s) failed for a reason that is about ' +
         'THIS MACHINE');
    note('Those are the ones worth fixing - the lines above say what each');
    note('one said. They will be tried again on their own; nothing is');
    note('written off because of them.');
  } else if (waiting) {
    ok('everything that can convert, converts');
    if (!RETRY) {
      note('Some are still carrying a failure from before. Clear those with');
      note('    node check-preview.js --retry');
    }
  } else if (ready) {
    ok('every convertible attachment is already stored as pages');
  } else {
    ok('nothing here needs converting');
  }
  if (badFile) {
    line('');
    line('..    ' + badFile + ' attachment(s) are not documents inside, ' +
         'whatever they are named');
    note('That is an answer about those files, not a fault here. They are');
    note('offered as a download instead, which is all there is to do.');
  }
  console.log('');

  await db.pool.end();
}

function pad(s) { return (s + ' ').padEnd(50, '.') + ' '; }

main().catch(function (err) {
  console.log('');
  console.log('  This check itself broke: ' + (err && err.message || err));
  console.log('');
  try { db.pool.end(); } catch (e) { /* going anyway */ }
  process.exit(1);
});
