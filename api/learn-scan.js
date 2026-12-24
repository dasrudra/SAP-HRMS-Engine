/**
 * learn-scan.js - reading the Learnings library off the Drive folders.
 * ===========================================================================
 *
 * Ported from src/Learn.gs: parseLearnName, learnTitle, learnModule,
 * learnBusiness, learnFlat, walkLearnFolder and scanLearnFolder.
 *
 * WHY NOBODY TYPES ANYTHING INTO THE LIBRARY, which is the whole design and
 * is worth repeating where the code is. Learn.gs:
 *
 *     "The obvious build is a tab with a row per document - title, type,
 *      module, business, link - that somebody maintains. That tab would be
 *      wrong within a month. Every document added is a row somebody has to
 *      remember to add, and the person adding documents is not the person
 *      who built the page.
 *
 *      So the classification is not entered anywhere. It is READ OFF THE
 *      FILE ITSELF, because the team's naming convention already carries
 *      all of it."
 *
 *         [User Guideline] RMG_SAP_S4HANA_MM Process.pdf
 *          ^^^^^^^^^^^^^^  ^^^ ^^^^^^^^^^^^^^^^^^^^^^^^
 *          type            biz  subject
 *
 *     the bracket gives the type, the folder gives the module and the
 *     business, and the rest is the title.
 *
 * THE `learn` TABLE IS A CACHE OF THE FOLDER, exactly as the LEARN tab was:
 * rewritten on every scan, with the folder remaining the authority. Editing
 * a row is pointless, because the next scan overwrites it.
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS IS FOR TODAY, AND WHAT IT IS FOR LATER
 * ---------------------------------------------------------------------------
 *
 * The LEARN tab already holds Title, Type, Module and Business, because
 * Learn.gs worked them out when it walked the folder. So import-learn.js
 * loads those columns as they are, and none of the parsing below runs on
 * the way in. It would be silly to re-derive what the export already says.
 *
 * IT IS HERE FOR THE DAY THE TAB STOPS BEING REFRESHED, which is cutover.
 * The documents stay in Drive - they are up to 27MB each and Drive serves
 * them - but the hourly Apps Script scan that keeps the tab current goes
 * when Apps Script goes. Whatever replaces it has to classify a filename,
 * and this is that, proved identical to the original over 7,424
 * comparisons by learn-equivalence-test.js.
 *
 * So it is written, proved and not yet wired in. That is deliberate and is
 * worth saying out loud, because unused code usually means forgotten code:
 * this is the half of the port that cannot be written after Learn.gs is
 * gone, and it costs nothing to carry.
 *
 * ---------------------------------------------------------------------------
 * ARCHIVING DOES NOT TOUCH DRIVE
 * ---------------------------------------------------------------------------
 *
 * `archived` is a column this system owns - see the header of
 * db/19-learn-archive.sql for what that buys and what it gives up. The
 * importer below carries it, and archived_at and archived_by, across every
 * reload BY FILE ID. Without that, refreshing the index would un-archive
 * every document that had ever been archived.
 */

const db = require('./db');
const content = require('./content');
const learnWrite = require('./learn-write');


/**
 * Squashed to lower-case letters and digits, for matching.
 *
 * Learn.gs: "'FI-CO Module', 'FI CO', 'fico' and 'FICO Module' are one
 * module, and comparing the raw strings would make them four."
 */
function learnFlat(value) {
  return String(value === null || value === undefined ? '' : value)
    .toLowerCase().replace(/[^a-z0-9]/g, '');
}


/**
 * What is left of a filename, made readable.
 *
 * Underscores become spaces and runs of whitespace collapse. Nothing is
 * capitalised and nothing is title-cased: Learn.gs is explicit that "the
 * team writes these names deliberately and SAP's own spelling of its
 * products is not something to improve on."
 */
function learnTitle(value) {
  const out = String(value || '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-]+|[\s\-]+$/g, '');
  return out || 'Document';
}


/**
 * Which module a top-level folder name is, or null when it is not one.
 *
 * A LEADING NUMBER IS DROPPED FIRST, so that renaming the folders to
 * "1. Common", "2. MM Module" to force an order in Drive does not stop any
 * of them being recognised. People do that to Drive folders.
 *
 * MATCHED AT THE START, not anywhere in the name, and Learn.gs explains why
 * at length: "'mm' appears inside 'common' - c-o-M-M-o-n - so a substring
 * test files the Common folder as MM, and the only reason it does not today
 * is that Common happens to be listed first. That is not a property to rely
 * on: the next person to alphabetise CONFIG.LEARN.MODULES would silently
 * move every Common document into MM."
 */
function learnModule(folderName) {
  const flat = learnFlat(folderName).replace(/^[0-9]+/, '');
  if (!flat) return null;

  const list = content.LEARN_MODULES || [];
  for (let i = 0; i < list.length; i++) {
    if (flat.indexOf(list[i].match) === 0) {
      return { name: list[i].name, accent: list[i].accent };
    }
  }
  return null;
}


/** Which business a second-level folder name is, or '' when it is neither. */
function learnBusiness(folderName) {
  const flat = learnFlat(folderName);
  const list = content.LEARN_BUSINESS || [];
  for (let i = 0; i < list.length; i++) {
    if (flat === learnFlat(list[i])) return list[i];
  }
  return '';
}


/**
 * Type, title, business and extension, out of one filename.
 *
 * @param  {string} filename
 * @return {{type: string, typed: boolean, title: string, biz: string,
 *           ext: string}}
 */
function parseLearnName(filename) {
  let name = String(filename || '').trim();

  // ---- the extension, off the end ----
  let ext = '';
  const dot = /\.([A-Za-z0-9]{1,5})$/.exec(name);
  if (dot) { ext = dot[1].toLowerCase(); name = name.slice(0, dot.index); }

  /*
    ---- the type, out of the leading bracket ----
    Square or round, because both have been used, and only at the FRONT:
    "Amortization (RMG).pdf" has a bracket in it that is not a type, and
    matching anywhere would turn that file into a type called RMG.
  */
  let type = content.LEARN_FALLBACK_TYPE;
  let typed = false;

  const bracket = /^[\s]*[\[\(]([^\]\)]{1,40})[\]\)]\s*/.exec(name);
  if (bracket) {
    const flat = learnFlat(bracket[1]);
    const types = content.LEARN_TYPES || [];
    for (let i = 0; i < types.length; i++) {
      if (flat.indexOf(types[i].match) !== -1) {
        type = types[i].name;
        typed = true;
        break;
      }
    }
    /*
      The bracket is taken off the title whether or not it was recognised.
      Learn.gs: "It is a label, not part of what the document is called, and
      leaving an unrecognised one on produces '[Checklist] Monthly Close'
      sitting in a list beside 'Monthly Close' - two titles for one kind of
      thing."
    */
    name = name.slice(bracket[0].length);
  }

  // ---- the business, off the front of what is left ----
  let biz = '';
  const list = content.LEARN_BUSINESS || [];
  for (let i = 0; i < list.length; i++) {
    /*
      Followed by a separator, not by a letter. Without the boundary 'MG'
      matches the front of 'MGT Report' and eats three letters of a title.
    */
    const at = new RegExp('^' + list[i] + '(?=[\\s_\\-]+)', 'i').exec(name);
    if (at) {
      biz = list[i];
      name = name.slice(at[0].length).replace(/^[\s_\-]+/, '');
      break;
    }
  }

  return { type: type, typed: typed, title: learnTitle(name), biz: biz,
           ext: ext };
}


/**
 * One document's classification, from its name and the folders above it.
 *
 * THE FOLDER DECIDES THE MODULE AND THE BUSINESS, not the filename. trail[0]
 * is the top-level folder, trail[1] the one under it. A file sitting loose
 * in the root has neither, which Learn.gs calls "a real state and not an
 * error".
 */
function classify(filename, trail) {
  const parsed = parseLearnName(filename);
  const folders = trail || [];
  const mod = folders.length ? learnModule(folders[0]) : null;
  const biz = folders.length > 1 ? learnBusiness(folders[1]) : '';

  return {
    title: parsed.title,
    type: parsed.type,
    typed: parsed.typed,
    module: mod ? mod.name : '',
    business: biz,
    // What the filename claimed, so a check can compare it with the folder.
    claimed: parsed.biz,
    kind: content.learnKind('', filename)
  };
}


/**
 * Reloads the whole index from an export of the LEARN tab.
 *
 * WHOLE, IN ONE TRANSACTION, because this is a cache of that tab and a
 * half-written cache is worse than a stale one: a load that fell over
 * between the delete and the insert would leave the Learnings page empty
 * and nothing would say why.
 *
 * THE THREE ARCHIVE COLUMNS ARE CARRIED ACROSS BY FILE ID. They are the only
 * facts here that the export does not hold, and the file id is Drive's own -
 * rename the document, move it, change its contents, and it does not change.
 * Without this, every reload would un-archive everything.
 *
 * @param {Array} rows  { file_id, title, type, module, business, kind,
 *                        size, updated, path }
 */
async function loadRows(rows) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const kept = {};
    const was = await client.query(
      'SELECT file_id, archived, archived_at, archived_by, updated FROM learn');
    was.rows.forEach(function (r) { kept[r.file_id] = r; });
    // The dates are about to be replaced, and the months were counted by them.
    await learnWrite.keepMonths(client, null);

    /*
      ROWS ADDED BY HAND SURVIVE THE RELOAD.

      This used to be a bare DELETE, which is right for a table that is a
      cache of the Drive folder and nothing else. It stopped being the
      whole truth when the library grew a way to add one document from the
      screen: that row is not in the export, so a bare DELETE removed it -
      silently, the document simply gone and nothing saying why.

      Same reasoning as the three archive columns above. These are facts
      this system owns and the export does not hold, so they are carried
      across rather than rebuilt.

      AND THE SCAN STILL WINS ON A COLLISION. A document added by hand and
      later picked up by the scan arrives with the same Drive file id - it
      is the same file - and the scanned row replaces it. Deleting those
      first is what makes the INSERT below safe; the folder is the
      authority and this is a way in, not a second source of truth.
    */
    const byHand = await client.query(
      'SELECT file_id FROM learn WHERE added_by <> \'\'');
    const handIds = byHand.rows.map(function (r) { return r.file_id; });

    /*
      BUT NOT OVER ONE WHOSE FILE IS HERE. Drive holds a copy of that one and
      is no longer the authority on it, so it stays exactly as it is.
    */
    const held = {};
    (await client.query('SELECT l.file_id FROM learn l JOIN learn_file f ' +
                        'ON f.file_id = l.file_id AND f.used')).rows
      .forEach(function (r) {
        held[r.file_id] = true;
        if (handIds.indexOf(r.file_id) === -1) handIds.push(r.file_id);
      });
    rows = rows.filter(function (r) { return !held[r.file_id]; });

    const incoming = {};
    rows.forEach(function (r) { incoming[r.file_id] = true; });

    const survivors = handIds.filter(function (id) { return !incoming[id]; });

    if (survivors.length) {
      await client.query(
        'DELETE FROM learn WHERE file_id <> ALL($1::text[])', [survivors]);
    } else {
      await client.query('DELETE FROM learn');
    }

    let loaded = 0;
    let stillArchived = 0;
    for (const row of rows) {
      const before = kept[row.file_id] || {};
      const archived = Boolean(before.archived);
      if (archived) stillArchived++;

      await client.query(
        `INSERT INTO learn (file_id, title, type, module, business, kind,
                            size, updated, path, archived, archived_at,
                            archived_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [row.file_id, row.title, row.type || '', row.module || '',
         row.business || '', row.kind || 'file', row.size || '',
         // one that was replaced here has no date: learn-write.js, update()
         archived && !before.updated ? null : row.updated || null,
         row.path || '',
         archived, before.archived_at || null, before.archived_by || '']);
      loaded++;
    }

    await client.query('COMMIT');

    /*
      WHAT WENT, AND IT IS WORTH REPORTING. A document that was archived and
      is no longer in the export has been deleted from Drive, and its row is
      gone with it - correct, because the Previous Version tab exists so
      somebody can READ the old document, and a row pointing at a file
      nobody can open is worse than no row. But it is a thing that happened
      and the person running the import should be told.
    */
    const here = {};
    rows.forEach(function (r) { here[r.file_id] = true; });
    survivors.forEach(function (id) { here[id] = true; });
    const lostArchived = Object.keys(kept).filter(function (id) {
      return kept[id].archived && !here[id];
    });

    return { loaded: loaded, archived: stillArchived,
             lostArchived: lostArchived.length };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}


module.exports = {
  learnFlat, learnTitle, learnModule, learnBusiness, parseLearnName,
  classify, loadRows
};
