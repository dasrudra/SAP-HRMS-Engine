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
 * ---------------------------------------------------------------------------
 * THE DRIVE FILE IS NOT TOUCHED. NOT ON THE WAY IN, NOT ON THE WAY OUT.
 * ---------------------------------------------------------------------------
 *
 * Adding a document adds a row that POINTS at a Drive file. The file is not
 * uploaded, copied or moved, and this system never holds a byte of it -
 * which is the same bargain the other 250 documents are on, and the reason
 * a 27 MB manual costs this database nothing.
 *
 * Updating one says that it changed, and points at the new file where there
 * is one. Removing a document removes the row. The file stays in Drive. Anybody
 * with the link still has it, and if the document is also in the scanned
 * folder it comes back on the next import - see remove() for why that is
 * said out loud rather than quietly prevented.
 */

const db = require('./db');
const obj = require('./objectives');
const content = require('./content');


/*
  WHAT A DRIVE ADDRESS LOOKS LIKE, in the forms somebody actually pastes.

  Nobody types a file id. They copy an address out of the browser or press
  Share and copy the link, and those are different shapes:

    https://drive.google.com/file/d/<id>/view?usp=sharing
    https://drive.google.com/open?id=<id>
    https://docs.google.com/document/d/<id>/edit
    https://drive.google.com/uc?export=download&id=<id>

  All four carry the same id. Asking a person to find it themselves is
  asking them to make a mistake that shows up later as a document that
  will not open.
*/
const FROM_PATH = /\/d\/([A-Za-z0-9_-]{10,})/;
const FROM_QUERY = /[?&]id=([A-Za-z0-9_-]{10,})/;
/* A bare id, pasted on its own. Drive ids are long; a short string is
   somebody pasting the wrong thing. */
const BARE = /^[A-Za-z0-9_-]{10,}$/;


/**
 * The Drive file id in whatever was pasted, or ''.
 *
 * @param {string} text an address, or an id
 * @return {string}
 */
function driveIdFrom(text) {
  const value = String(text == null ? '' : text).trim();
  if (!value) return '';

  const path = FROM_PATH.exec(value);
  if (path) return path[1];

  const query = FROM_QUERY.exec(value);
  if (query) return query[1];

  if (BARE.test(value)) return value;
  return '';
}


/*
  WHICH GLYPH THE CARD DRAWS, worked out from the file name.

  The scanner gets this from Drive's MIME type. Nothing here has asked
  Drive anything, so it comes off the extension - which is what the name
  carries and what the person adding it can see. A name with no extension
  gets 'file', which draws a plain document and is never wrong, only
  unspecific.
*/
const KINDS = [
  { kind: 'pdf', ext: ['pdf'] },
  { kind: 'slide', ext: ['ppt', 'pptx', 'pps', 'ppsx', 'key'] },
  { kind: 'sheet', ext: ['xls', 'xlsx', 'xlsm', 'csv', 'numbers'] },
  { kind: 'doc', ext: ['doc', 'docx', 'rtf', 'odt', 'txt', 'pages'] },
  { kind: 'video', ext: ['mp4', 'mov', 'avi', 'mkv', 'webm'] },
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
  if (!driveIdFrom(f.link)) {
    return 'That is not a Drive address. Press Share on the file in Drive, ' +
           'copy the link, and paste it here.';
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


/**
 * Adds one document to the library.
 *
 * @return {{ok: boolean, error: string, id: string, title: string}}
 */
async function add(fields, by) {
  const wrong = problemWith(fields);
  if (wrong) return { ok: false, error: wrong, id: '', title: '' };

  const id = driveIdFrom(fields.link);
  const title = String(fields.title).trim();

  /*
    ALREADY THERE IS NOT AN ERROR WORTH A STACK TRACE, and the id is the
    primary key, so a second add of the same file would otherwise fail on a
    constraint. It is almost always somebody adding a document twice, and
    the useful answer names the document that is already there rather than
    the column that objected.
  */
  const had = await db.query(
    'SELECT title, archived FROM learn WHERE file_id = $1', [id]);
  if (had.length) {
    return { ok: false, id: id, title: had[0].title,
             error: had[0].archived
               ? 'That file is already in the library, on the Previous ' +
                 'Version shelf, as "' + had[0].title + '". Restore it ' +
                 'from there rather than adding it again.'
               : 'That file is already in the library as "' +
                 had[0].title + '".' };
  }

  await db.query(
    `INSERT INTO learn (file_id, title, type, module, business, kind,
                        size, updated, path, archived, added_by, added_at)
     VALUES ($1, $2, $3, $4, $5, $6, '', now(), '', false, $7, now())`,
    [id, title, String(fields.type).trim(), String(fields.module).trim(),
     String(fields.business || '').trim(), kindFromTitle(title),
     String(by || '')]);

  return { ok: true, error: '', id: id, title: title };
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
 * changed today, so nothing on it has to be different: a manual corrected in
 * place in Drive keeps its address and its title.
 *
 * A NEW FILE IS THE SAME DOCUMENT. With another link in the box the card
 * points at that one from now on, and the months it was counted in go with it.
 */
async function update(id, fields, by) {
  const was = String(id == null ? '' : id).trim();
  const wrong = problemWith(fields);
  if (wrong) return { ok: false, error: wrong, id: '', title: '' };

  const now = driveIdFrom(fields.link);
  const title = String(fields.title).trim();
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const say = async function (error) {
      await client.query('ROLLBACK');
      return { ok: false, error: error, id: was, title: '' };
    };

    const had = (await client.query(
      'SELECT kind, archived FROM learn WHERE file_id = $1 FOR UPDATE',
      [was])).rows[0];
    if (!had || had.archived) {
      return await say('That document is not in the library any more. Press ' +
                       'Ctrl+F5 to see the library as it is now.');
    }
    if (now !== was) {
      const taken = (await client.query(
        'SELECT title FROM learn WHERE file_id = $1', [now])).rows[0];
      if (taken) {
        return await say('That file is already in the library as "' +
                         taken.title + '".');
      }
    }

    await keepMonths(client, [was]);
    if (now !== was) {
      await client.query(
        `INSERT INTO obj_log (period, kind, ref_id, at)
         SELECT period, kind, $2, at FROM obj_log
          WHERE kind = $3 AND ref_id = $1
         ON CONFLICT DO NOTHING`, [was, now, KEPT]);
      await client.query(
        'DELETE FROM obj_log WHERE kind = $2 AND ref_id = $1', [was, KEPT]);
    }

    /*
      One that points at a new file is nobody's but this library's until the
      folder is scanned again, so it is marked the way an added one is, or
      that scan would take it for a document that has gone from the folder.
    */
    const kind = kindFromTitle(title);
    await client.query(
      `UPDATE learn
          SET file_id = $2, title = $3, type = $4, module = $5, business = $6,
              kind = $7, size = CASE WHEN $1 = $2 THEN size ELSE '' END,
              updated = now(),
              added_by = CASE WHEN $1 = $2 THEN added_by ELSE $8 END
        WHERE file_id = $1`,
      [was, now, title, String(fields.type).trim(),
       String(fields.module).trim(), String(fields.business || '').trim(),
       kind === 'file' ? had.kind : kind, String(by || '')]);
    await client.query('COMMIT');
    return { ok: true, error: '', id: now, title: title };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}


/**
 * Removes one document from the library.
 *
 * WHETHER IT STAYS GONE DEPENDS ON WHERE IT CAME FROM, and the answer is
 * returned rather than hidden, because the two cases look identical on
 * screen and are not the same at all:
 *
 *   added by hand    the row was the only record of it. Gone for good.
 *   from the scan    the Drive folder still holds the file, so the next
 *                    `node import-learn.js` puts it back. Taking it out of
 *                    the folder is what removes it for good - and archiving
 *                    is what to do instead if it should stay readable.
 *
 * Refusing to delete a scanned row would be defensible and is not what this
 * does: it is a real thing to want, on a document filed in the wrong place
 * or added twice, and the screen says which case it is before asking.
 */
async function remove(id) {
  const want = String(id == null ? '' : id).trim();
  if (!want) return { ok: false, error: 'No document named.', title: '' };

  await keepMonths(db.pool, [want]);
  const got = await db.query(
    'DELETE FROM learn WHERE file_id = $1 RETURNING title, added_by', [want]);

  if (!got.length) {
    return { ok: false, title: '',
             error: 'That document is not in the library. It may already ' +
                    'have been removed.' };
  }

  return { ok: true, error: '', title: got[0].title,
           wasAddedByHand: Boolean(String(got[0].added_by || '').trim()) };
}


module.exports = {
  driveIdFrom, kindFromTitle, problemWith, known, add, update, remove,
  byMonth, keepMonths, KINDS
};
