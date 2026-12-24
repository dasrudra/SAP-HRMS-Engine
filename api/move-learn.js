/**
 * move-learn.js - brings the library's documents out of Google Drive.
 * ===========================================================================
 *
 *     cd api
 *     node move-learn.js
 *
 * Every document whose file is not held here is fetched from Drive and put
 * in the database, under the card it already has. Nothing in Drive is
 * changed or deleted, and the date of a document is left as it is.
 *
 * It may be stopped and run again: it only fetches what is still missing.
 * The system can be in use while it runs.
 *
 * It asks for each file the way anybody with its link would, so a file that
 * is not shared as "Anyone with the link" is refused and is listed at the end.
 */
require('dotenv').config();

const db = require('./db');
const content = require('./content');
const files = require('./learn-file');

const DRIVE = 'https://drive.usercontent.google.com/download';


/** The name in a Content-Disposition header, or ''. */
function nameIn(header) {
  const h = String(header || '');
  const star = /filename\*=UTF-8''([^;]+)/i.exec(h);
  if (star) {
    try { return decodeURIComponent(star[1].trim()); } catch (e) { /* below */ }
  }
  const plain = /filename="([^"]*)"/i.exec(h);
  return plain ? plain[1].trim() : '';
}


/** One file from Drive: { name, bytes }. Throws a sentence when it cannot. */
async function fetchOne(id, from) {
  const res = await fetch((from || DRIVE) + '?export=download&confirm=t&id=' +
                          encodeURIComponent(id),
                          { signal: AbortSignal.timeout(10 * 60 * 1000) });
  /*
    A FILE COMES WITH ITS NAME. Everything else Drive answers with - sign in,
    not found, too many downloads today - is a page, and says 200 as often as
    not. A page must never be stored as the document.
  */
  let name = nameIn(res.headers.get('content-disposition'));
  if (!res.ok || !name) {
    if (res.body) await res.body.cancel();
    throw new Error('Drive did not give the file (' + res.status + '). ' +
                    'Check that it is still there and shared as "Anyone ' +
                    'with the link".');
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (!bytes.length) throw new Error('the file in Drive is empty');
  if (bytes.length > files.MAX_FILE) {
    throw new Error('it is bigger than ' + files.MAX_FILE / 1048576 + ' MB');
  }
  if (!files.takes(name) && bytes.subarray(0, 5).toString() === '%PDF-') {
    name += '.pdf';
  }
  return { name: name.slice(-260), bytes: bytes };
}


/** Moves everything that is still in Drive. `opts` is for the test. */
async function moveAll(opts) {
  const o = opts || {};
  const say = o.say || console.log;
  const rows = await db.query(
    `SELECT l.file_id, l.title FROM learn l
      WHERE NOT EXISTS (SELECT 1 FROM learn_file f WHERE f.file_id = l.file_id)
        AND ($1::text[] IS NULL OR l.file_id = ANY($1))
      ORDER BY l.archived, l.title`, [o.only || null]);
  const left = [];
  let moved = 0, row = 0;

  for (const d of rows) {
    row++;
    let line = '  ' + row + ' of ' + rows.length + '  ' + d.title;
    try {
      const got = await fetchOne(d.file_id, o.from);
      const size = content.learnSize(got.bytes.length);
      if (await files.put(d.file_id, got.name, got.bytes, size, '')) moved++;
      line += '  ' + size;
    } catch (err) {
      const why = String(err.cause && err.cause.message || err.message);
      left.push({ title: d.title, why: why });
      line += '  NOT MOVED';
      // The first five refused is not about five files.
      if (left.length === 5 && !moved) {
        say(line);
        return { moved: moved, left: left, stopped: true };
      }
    }
    say(line);
  }
  return { moved: moved, left: left, stopped: false };
}


async function main() {
  console.log('');
  const out = await moveAll();
  console.log('');
  console.log('  ' + out.moved + ' moved, ' + out.left.length + ' not moved');
  out.left.forEach(function (d) {
    console.log('');
    console.log('    ' + d.title);
    console.log('      ' + d.why);
  });
  if (out.stopped) {
    console.log('');
    console.log('  Stopped: none of the first ' + out.left.length +
                ' could be fetched.');
  }
  console.log('');
  await db.pool.end();
  process.exit(out.left.length ? 1 : 0);
}

module.exports = { moveAll, fetchOne, nameIn };

if (require.main === module) {
  main().catch(function (err) {
    const file = require('./migrations').fileFor(err);
    console.error('');
    console.error('  ' + (file ? 'Run ' + file + ' in pgAdmin first.'
                               : 'Failed: ' + err.message));
    console.error('');
    process.exit(1);
  });
}
