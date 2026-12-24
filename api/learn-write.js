/**
 * learn-write.js - putting a document into the library, and taking one out.
 * ===========================================================================
 *
 * READ db/24-learn-added.sql FIRST. It carries the argument this file is
 * the consequence of: the library has never been typed into, deliberately,
 * because `learn` is a cache of a Drive folder and the classification is
 * read off the file name. That design assumed an hourly scan that this port
 * has not replaced, so today a new SOP cannot reach the new system from the
 * screen at all.
 *
 * A document added here brings its file with it, which is kept in this
 * database: learn-file.js. The ones that came from the Drive folder are read
 * from there until move-learn.js has fetched them. Nothing here changes
 * anything in Drive.
 */

const db = require('./db');
const obj = require('./objectives');
const content = require('./content');
const files = require('./learn-file');


/*
  WHICH GLYPH THE CARD DRAWS, worked out from the name of the file. A name
  with no extension gets 'file', which draws a plain document and is never
  wrong, only unspecific.
*/
const KINDS = [
  { kind: 'pdf', ext: ['pdf'] },
  { kind: 'slide', ext: ['ppt', 'pptx', 'pps', 'ppsx', 'odp', 'key'] },
  { kind: 'sheet', ext: ['xls', 'xlsx', 'xlsm', 'ods', 'csv', 'numbers'] },
  { kind: 'doc', ext: ['doc', 'docx', 'rtf', 'odt', 'txt', 'pages'] },
  { kind: 'video', ext: ['mp4', 'm4v', 'mov', 'avi', 'mkv', 'webm'] },
  { kind: 'image', ext: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }
];


function kindFromTitle(title) {
  const dot = String(title == null ? '' : title).trim().toLowerCase()
    .match(/\.([a-z0-9]{1,8})$/);
  if (!dot) return 'file';
  const ext = dot[1];
  for (const row of KINDS) {
    if (row.ext.indexOf(ext) !== -1) return row.kind;
  }
  return 'file';
}


/**
 * Is this one of the classifications the library actually uses.
 *
 * CHECKED AGAINST content.js's OWN LISTS rather than a copy. The screen
 * builds its dropdowns from the same lists, so a value that is not on them
 * did not come from the screen - and a document filed under a module that
 * no chip matches is a document nobody will find again.
 */
function known(value, list) {
  const want = String(value == null ? '' : value).trim();
  if (!want) return false;
  return list.some(function (item) {
    return (typeof item === 'string' ? item : item.name) === want;
  });
}


/**
 * What is wrong with this document, as a sentence, or ''.
 *
 * Exported and checked before anything is written, so the screen and the
 * server refuse the same things for the same reasons.
 */
function problemWith(fields) {
  const f = fields || {};
  if (!String(f.title || '').trim()) return 'It needs a title.';
  if (String(f.title).trim().length > 300) {
    return 'That title is longer than 300 characters.';
  }
  if (!known(f.type, content.learnTypeList())) {
    return 'Pick what sort of document it is.';
  }
  if (!known(f.module, content.learnModuleList())) {
    return 'Pick which module it belongs to.';
  }
  /*
    BUSINESS IS THE ONE THAT MAY BE EMPTY. Plenty of documents are filed
    under Common with no RMG or MG against them - learnBusiness in
    learn-scan.js returns '' for exactly that - so an empty one is a real
    answer rather than a missing one.
  */
  if (String(f.business || '').trim() &&
      !known(f.business, content.LEARN_BUSINESS)) {
    return 'That is not one of the businesses.';
  }
  return '';
}


/** Runs `work` in one transaction. An answer of { ok: false } undoes it. */
async function together(work) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const out = await work(client);
    await client.query(out.ok ? 'COMMIT' : 'ROLLBACK');
    return out;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const no = function (error) {
  return { ok: false, error: error, id: '', title: '' }; };
const NO_FILE = 'The file did not arrive. Choose it again.';


/**
 * Adds one document to the library, with the file that was uploaded for it.
 *
 * @return {{ok: boolean, error: string, id: string, title: string}}
 */
async function add(fields, by) {
  const wrong = problemWith(fields);
  if (wrong) return no(wrong);
  if (!fields.file) return no('Choose the file.');

  const title = String(fields.title).trim();
  return together(async function (client) {
    const file = await files.take(client, String(fields.file), by);
    if (!file) return no(NO_FILE);
    await client.query(
      `INSERT INTO learn (file_id, title, type, module, business, kind,
                          size, updated, path, archived, added_by, added_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now(), '', false, $8, now())`,
      [file.file_id, title, String(fields.type).trim(),
       String(fields.module).trim(), String(fields.business || '').trim(),
       kindFromTitle(file.name), content.learnSize(file.size), by]);
    return { ok: true, error: '', id: file.file_id, title: title };
  });
}


// ---------------------------------------------------------------------------
// What was added or updated, by month
// ---------------------------------------------------------------------------
/*
  A DOCUMENT HAS ONE DATE, THE LAST TIME IT CHANGED. So one updated in
  October and again in December says December, and October would lose a
  document that somebody did update - and the objective that counts them, two
  every month, would turn red on a month long closed.

  What a closed month had is therefore written down before anything takes the
  date away: a row of obj_log of its own kind, one for each document in each
  month, under the document's id. byMonth reads those and the dates together
  and counts a document once.
*/
const KEPT = 'LEARN';

/** The months a document changed in, as its own two dates have it. */
function monthsOf(row) {
  return [row.updated, row.added_at].filter(Boolean).map(function (at) {
    return obj.objPeriodOf(new Date(at)); });
}

/** How many documents were added or updated in each month: { '2026-11': 3 }. */
async function byMonth() {
  const seen = {};
  const add = function (month, id) {
    (seen[month] = seen[month] || {})[id] = true; };

  (await db.query('SELECT file_id, updated, added_at FROM learn'))
    .forEach(function (r) {
      monthsOf(r).forEach(function (month) { add(month, r.file_id); }); });
  (await db.query('SELECT period, ref_id FROM obj_log WHERE kind = $1', [KEPT]))
    .forEach(function (r) { add(r.period, r.ref_id); });

  const out = {};
  Object.keys(seen).forEach(function (month) {
    out[month] = Object.keys(seen[month]).length; });
  return out;
}

/**
 * Writes down what the closed months had, for the documents named - or for
 * all of them, with this month as well, when the whole library is about to be
 * loaded again. `client` is whoever is about to change them.
 */
async function keepMonths(client, ids) {
  const now = obj.objPeriodOf(new Date());
  const months = obj.objPeriods().filter(function (p) {
    return ids ? p < now : p <= now; });

  const rows = (await client.query(
    'SELECT file_id, updated, added_at FROM learn ' +
    'WHERE $1::text[] IS NULL OR file_id = ANY($1)', [ids || null])).rows;
  const periods = [], refs = [];
  rows.forEach(function (r) {
    monthsOf(r).forEach(function (month) {
      if (months.indexOf(month) === -1) return;
      periods.push(month);
      refs.push(r.file_id);
    });
  });
  if (!refs.length) return;
  await client.query(
    `INSERT INTO obj_log (period, kind, ref_id, at)
     SELECT DISTINCT t.period, $1, t.ref_id, now()
       FROM unnest($2::text[], $3::text[]) AS t(period, ref_id)
     ON CONFLICT DO NOTHING`, [KEPT, periods, refs]);
}


/**
 * A document that has been updated.
 *
 * The same form it was added with, filled in. Saving it is what says that it
 * changed today, so nothing on it has to be different.
 *
 * WITH A NEW FILE, THE ONE IT HAD GOES TO PREVIOUS VERSION. The new file is
 * the document from now on, and the months it was counted in go with it. The
 * old one is a card on the other shelf with no date of its own, or the two
 * would count as two documents.
 */
async function update(id, fields, by) {
  const was = String(id == null ? '' : id).trim();
  const wrong = problemWith(fields);
  if (wrong) return no(wrong);

  const title = String(fields.title).trim();
  const about = [title, String(fields.type).trim(),
                 String(fields.module).trim(),
                 String(fields.business || '').trim()];
  return together(async function (client) {
    const had = (await client.query(
      'SELECT archived FROM learn WHERE file_id = $1 FOR UPDATE',
      [was])).rows[0];
    if (!had || had.archived) {
      return no('That document is not in the library any more. Press ' +
                'Ctrl+F5 to see the library as it is now.');
    }
    await keepMonths(client, [was]);

    if (!fields.file) {
      await client.query(
        `UPDATE learn SET title = $2, type = $3, module = $4, business = $5,
                updated = now() WHERE file_id = $1`, [was].concat(about));
      return { ok: true, error: '', id: was, title: title };
    }

    const file = await files.take(client, String(fields.file), by);
    if (!file) return no(NO_FILE);
    await client.query(
      `INSERT INTO learn (file_id, title, type, module, business, kind, size,
                          updated, path, archived, added_by, added_at)
       SELECT $2, $3, $4, $5, $6, $7, $8, now(), path, false, $9, added_at
         FROM learn WHERE file_id = $1`,
      [was, file.file_id].concat(about, [kindFromTitle(file.name),
                                         content.learnSize(file.size), by]));
    await client.query(
      `UPDATE learn SET archived = true, archived_at = now(), archived_by = $2,
              updated = NULL, added_at = NULL WHERE file_id = $1`, [was, by]);
    await client.query(
      'UPDATE obj_log SET ref_id = $2 WHERE kind = $3 AND ref_id = $1',
      [was, file.file_id, KEPT]);
    return { ok: true, error: '', id: file.file_id, title: title };
  });
}


/**
 * Removes one document from the library, and its file with it.
 *
 * One whose file is still in Drive is there for good only when it was added
 * by hand: the folder still holds the others, and an import puts them back.
 * The answer says which, because the two look the same on the screen.
 */
async function remove(id) {
  const want = String(id == null ? '' : id).trim();
  if (!want) return no('No document named.');

  return together(async function (client) {
    await keepMonths(client, [want]);
    const got = (await client.query(
      'DELETE FROM learn WHERE file_id = $1 RETURNING title, added_by',
      [want])).rows[0];
    if (!got) {
      return no('That document is not in the library. It may already have ' +
                'been removed.');
    }
    await client.query('DELETE FROM learn_file WHERE file_id = $1', [want]);
    return { ok: true, error: '', title: got.title,
             wasAddedByHand: Boolean(String(got.added_by || '').trim()) };
  });
}


module.exports = {
  kindFromTitle, problemWith, known, add, update, remove,
  byMonth, keepMonths, KINDS
};
