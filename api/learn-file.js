/**
 * learn-file.js - the files of the Learnings library, held in PostgreSQL.
 * ===========================================================================
 *
 * The library was a list of links to a Drive folder. A document now has its
 * file here, under its own id: db/33-learn-file.sql says how it is kept.
 *
 * It arrives in pieces, is checked, and then waits: learn-write.js takes it
 * when the document is saved. One that no document takes is cleared a day
 * later.
 *
 * What is attached on the Projects page is kept here too: see work.js.
 */

const db = require('./db');
const preview = require('./preview');

const CHUNK = 4 * 1024 * 1024;
const MAX_FILE = 100 * 1024 * 1024;

/*
  WHAT THE LIBRARY TAKES, and what each is sent out as.

  The type comes from here and not from the browser that uploaded it. The
  page shows a file on its own address, where a file that said it was
  text/html would run as part of the portal with the reader signed in.

  No type means that a browser cannot draw it, and it is shown as a PDF.
*/
const TYPES = {
  pdf: 'application/pdf',
  doc: '', docx: '', odt: '', rtf: '',
  xls: '', xlsx: '', xlsm: '', ods: '',
  ppt: '', pptx: '', pps: '', ppsx: '', odp: '',
  txt: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime'
};
const ANYTHING = 'application/octet-stream';

function extOf(name) {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || '').trim());
  return m ? m[1].toLowerCase() : '';
}
function takes(name) {
  return Object.prototype.hasOwnProperty.call(TYPES, extOf(name)); }
function typeOf(name) { return takes(name) && TYPES[extOf(name)] || ANYTHING; }

/** How the page shows it: as it is, as a PDF made from it, or not at all. */
function shownAs(name) {
  if (!takes(name)) return 'card';
  return TYPES[extOf(name)] ? 'file' : 'pdf';
}


/**
 * One piece of a file. The last one answers with the id the document will
 * have.
 */
async function addPiece(d, by) {
  const no = function (message) { return { ok: false, message: message }; };
  const b = d || {};
  const id = 'LF' + String(b.uploadId || '');
  const index = Number(b.index), total = Number(b.total);
  const size = Number(b.size);
  const name = String(b.name || '').trim();

  if (!/^LF[A-Za-z0-9_-]{8,64}$/.test(id)) {
    return no('That upload could not be identified.');
  }
  if (!Number.isInteger(index) || !Number.isInteger(total) ||
      index < 0 || index >= total || total > 512) {
    return no('That piece is not part of a file.');
  }
  if (!takes(name) || name.length > 260) {
    return no('"' + name.slice(0, 260) + '" cannot be kept here. It ' +
              'takes PDF, Word, Excel, PowerPoint, pictures and videos.');
  }
  if (!(size > 0)) return no('"' + name + '" is empty.');
  if (!(size <= MAX_FILE)) {
    return no('"' + name + '" is bigger than ' + MAX_FILE / 1048576 +
              ' MB, which is the most one document can be.');
  }
  const piece = Buffer.from(String(b.data || ''), 'base64');
  if (!piece.length) return no('A piece of "' + name + '" arrived empty.');

  if (index === 0) {
    await db.query("DELETE FROM learn_file WHERE NOT used AND " +
                   "(at < now() - interval '1 day' OR " +
                   '(file_id = $1 AND uploaded_by = $2))', [id, by]);
    const made = await db.query(
      `INSERT INTO learn_file (file_id, name, size, uploaded_by)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING file_id`,
      [id, name, size, by]);
    if (!made.length) return no('That upload could not be identified.');
  }

  const kept = await db.query(
    `INSERT INTO learn_file_part (file_id, n, bytes)
     SELECT file_id, $3, $4 FROM learn_file
      WHERE file_id = $1 AND uploaded_by = $2 AND NOT complete
     ON CONFLICT (file_id, n) DO UPDATE SET bytes = EXCLUDED.bytes
     RETURNING n`, [id, by, index, piece]);
  if (!kept.length) {
    return no('The earlier pieces of "' + name + '" did not arrive.');
  }
  if (index < total - 1) return { ok: true, partial: true };

  const done = await db.query(
    `UPDATE learn_file f SET complete = true
      WHERE file_id = $1 AND size =
            (SELECT sum(octet_length(bytes)) FROM learn_file_part p
              WHERE p.file_id = f.file_id)
      RETURNING file_id`, [id]);
  if (!done.length) {
    await db.query('DELETE FROM learn_file WHERE file_id = $1', [id]);
    return no('"' + name + '" arrived incomplete and was not kept.');
  }
  return { ok: true, id: id };
}


/**
 * Takes an uploaded file for a document. `client` is in the transaction that
 * writes the document, so that neither is there without the other.
 */
async function take(client, id, by) {
  return (await client.query(
    `UPDATE learn_file SET used = true
      WHERE file_id = $1 AND uploaded_by = $2 AND complete AND NOT used
      RETURNING file_id, name, size`, [id, by])).rows[0] || null;
}


/** The name and size of a document's file, or null when there is none here. */
async function find(id) {
  return (await db.query(
    'SELECT name, size, preview_state, preview_note FROM learn_file ' +
    'WHERE file_id = $1 AND used', [String(id || '')]))[0] || null;
}

/** Its bytes, a piece at a time. */
async function eachPiece(id, give) {
  const parts = await db.query(
    'SELECT n FROM learn_file_part WHERE file_id = $1 ORDER BY n', [id]);
  for (const p of parts) {
    const row = (await db.query('SELECT bytes FROM learn_file_part ' +
                                'WHERE file_id = $1 AND n = $2', [id, p.n]))[0];
    if (!row) throw new Error('the file was removed while it was being read');
    await give(row.bytes);
  }
}


/**
 * The PDF an Office document is shown as. Made the first time somebody opens
 * it and kept; 'cannot' is about the file and final, 'off' is about this
 * machine and tried again. See knowledgePreview in content.js.
 */
const making = {};

async function pdfOf(id) {
  const file = await find(id);
  if (!file) return { ok: false, message: 'That document is not here.' };
  if (file.preview_state === 'ready') {
    return { ok: true, name: file.name, bytes: (await db.query(
      'SELECT preview_bytes FROM learn_file WHERE file_id = $1',
      [id]))[0].preview_bytes };
  }
  if (file.preview_state === 'cannot') {
    return { ok: false, none: 'cannot', message: file.preview_note };
  }
  if (shownAs(file.name) !== 'pdf') {
    return { ok: false, none: 'cannot', message: 'there is nothing to convert' };
  }

  // Two people opening it at once wait for the same one.
  if (!making[id]) {
    making[id] = (async function () {
      const all = [];
      await eachPiece(id, function (b) { all.push(b); });
      const out = await preview.toPdf(Buffer.concat(all), file.name);
      const state = out.ok ? 'ready' : (out.off ? 'off' : 'cannot');
      await db.query(
        'UPDATE learn_file SET preview_bytes = $2, preview_state = $3, ' +
        'preview_note = $4 WHERE file_id = $1',
        [id, out.ok ? out.pdf : null, state,
         out.ok ? null : String(out.why || '').slice(0, 300)]);
      return out.ok ? { ok: true, name: file.name, bytes: out.pdf }
                    : { ok: false, none: state, message: out.why };
    }()).finally(function () { delete making[id]; });
  }
  return making[id];
}


/**
 * Gives a document that is in Drive its file, whole. move-learn.js has it in
 * hand already. False when somebody else gave it one first.
 */
async function put(id, name, bytes, size, by) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const made = (await client.query(
      `INSERT INTO learn_file (file_id, name, size, complete, used, uploaded_by)
       SELECT file_id, $2, $3, true, true, $4 FROM learn WHERE file_id = $1
       ON CONFLICT DO NOTHING RETURNING file_id`,
      [id, name, bytes.length, by])).rows.length === 1;
    for (let n = 0; made && n * CHUNK < bytes.length; n++) {
      await client.query('INSERT INTO learn_file_part VALUES ($1, $2, $3)',
        [id, n, bytes.subarray(n * CHUNK, (n + 1) * CHUNK)]);
    }
    if (made) {
      await client.query('UPDATE learn SET size = $2 WHERE file_id = $1',
                         [id, size]);
    }
    await client.query('COMMIT');
    return made;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}


module.exports = {
  CHUNK, MAX_FILE, TYPES, takes, typeOf, shownAs,
  addPiece, take, find, eachPiece, pdfOf, put
};
