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
 * Removing a document removes the row. The file stays in Drive. Anybody
 * with the link still has it, and if the document is also in the scanned
 * folder it comes back on the next import - see remove() for why that is
 * said out loud rather than quietly prevented.
 */

const db = require('./db');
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
  driveIdFrom, kindFromTitle, problemWith, known, add, remove, KINDS
};
