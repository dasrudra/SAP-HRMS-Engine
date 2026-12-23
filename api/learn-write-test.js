/**
 * learn-write-test.js - adding a document to the library, and removing one.
 * ===========================================================================
 *
 * NEEDS A RUNNING SERVER AND DATABASE.
 *
 *     terminal 3:   npm start
 *     terminal 2:   node learn-write-test.js
 *
 * ---------------------------------------------------------------------------
 * THE CHECK THIS FILE EXISTS FOR IS THE SURVIVAL ONE
 * ---------------------------------------------------------------------------
 *
 * `learn` is a cache of a Drive folder. loadRows() empties it and rewrites
 * it from the scan every time, which is right for a cache and fatal for a
 * document somebody typed in: it is not in the export, so the next
 * `node import-learn.js` would delete it. Silently. The document simply
 * gone from the library with nothing anywhere saying why - which is the one
 * failure this system has been told it cannot have.
 *
 * So the last section runs a real import over a real hand-added row, twice:
 * once without the document in the scan, where it must survive, and once
 * with it, where the scan must win because the folder is the authority.
 *
 * BOTH TIMES WITH THE REAL LIBRARY IN THE SCAN AS WELL, because this runs on
 * the machine that library is on, and what is not in the scan is deleted.
 */

require('dotenv').config();

const db = require('./db');
const obj = require('./objectives');
const scan = require('./learn-scan');
const write = require('./learn-write');
const { signToken } = require('./auth');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';

/* 2099 ids, as every other suite uses, so nothing here can collide with a
   real Drive file id. */
const RUN = String(Math.floor(Math.random() * 90) + 10);
const HAND = '2099LEARNHAND' + RUN;
const SCAN_A = '2099LEARNSCAN' + RUN + 'A';
const SCAN_B = '2099LEARNSCAN' + RUN + 'B';
const OLD = '2099LEARNOLDFILE' + RUN;
const NEW = '2099LEARNNEWFILE' + RUN;
const MINE = [HAND, SCAN_A, SCAN_B, OLD, NEW];

let pass = 0, fail = 0;

function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '   ' + detail : '')); }
}

async function call(path, body, token) {
  const r = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json',
               Authorization: 'Bearer ' + token },
    body: JSON.stringify(body)
  });
  return { code: r.status, body: await r.json() };
}

/* The months the library was counted in before this ran: an import writes
   them down for every document there is, and the real ones are not ours. */
let monthsWere = null;

async function sweep() {
  await db.query('DELETE FROM learn WHERE file_id = ANY($1::text[])', [MINE]);
  await db.query("DELETE FROM obj_log WHERE kind = 'LEARN' AND (ref_id = " +
                 "ANY($1) OR NOT period || ref_id = ANY($2))",
                 [MINE, monthsWere || (await db.query(
                   "SELECT period || ref_id AS k FROM obj_log " +
                   "WHERE kind = 'LEARN'")).map(function (r) { return r.k; })]);
}


async function main() {
  console.log('');
  console.log('  learn-write');

  const admin = signToken('20990001', 'ADMIN');
  const viewer = signToken('20990002', 'USER');
  const link = 'https://drive.google.com/file/d/' + HAND + '/view';

  await sweep();
  monthsWere = (await db.query(
    "SELECT period || ref_id AS k FROM obj_log WHERE kind = 'LEARN'"))
    .map(function (r) { return r.k; });
  /* to the millisecond, which is what an import carries the archive time in */
  const libraryNow = function () {
    return db.query(
      "SELECT (to_jsonb(l) || jsonb_build_object('archived_at', " +
      "date_trunc('milliseconds', l.archived_at)))::text AS row FROM learn l " +
      'WHERE file_id <> ALL($1) ORDER BY file_id', [MINE]); };
  const libraryWas = await libraryNow();

  // =======================================================================
  console.log('');
  console.log('  Finding the file id in whatever was pasted');
  // =======================================================================
  /*
    NOBODY TYPES A FILE ID. They copy an address out of the browser or
    press Share and copy the link, and those are four different shapes
    carrying the same id. Asking a person to pick it out themselves is
    asking for a document that will not open, found three weeks later.
  */
  const SHAPES = [
    ['the Share link', 'https://drive.google.com/file/d/' + HAND +
                       '/view?usp=sharing'],
    ['the old open?id form', 'https://drive.google.com/open?id=' + HAND],
    ['a Docs address', 'https://docs.google.com/document/d/' + HAND + '/edit'],
    ['the download form',
     'https://drive.google.com/uc?export=download&id=' + HAND],
    ['a bare id', HAND]
  ];
  SHAPES.forEach(function (row) {
    check('  ' + row[0] + ' gives the id',
          write.driveIdFrom(row[1]) === HAND, write.driveIdFrom(row[1]));
  });
  check('something that is not an address gives nothing',
        write.driveIdFrom('see the shared folder') === '');
  check('AND A SHORT STRING IS NOT MISTAKEN FOR AN ID - a Drive id is long, ' +
        'so "report" is somebody pasting the wrong thing',
        write.driveIdFrom('report') === '');
  check('nothing at all is handled',
        write.driveIdFrom('') === '' && write.driveIdFrom(null) === '');

  // =======================================================================
  console.log('');
  console.log('  Which glyph the card draws');
  // =======================================================================
  [['SAP S4HANA MM Manual.pdf', 'pdf'], ['Induction.pptx', 'slide'],
   ['Tracker.xlsx', 'sheet'], ['Minutes.docx', 'doc'],
   ['Walkthrough.mp4', 'video'], ['Screenshot.png', 'image'],
   ['A document with no extension', 'file']].forEach(function (row) {
    check('  ' + row[0] + ' is a ' + row[1],
          write.kindFromTitle(row[0]) === row[1],
          write.kindFromTitle(row[0]));
  });

  // =======================================================================
  console.log('');
  console.log('  What it refuses, and why');
  // =======================================================================
  const good = { title: 'Trial SOP ' + RUN + '.pdf', link: link,
                 type: 'SOP', module: 'MM', business: 'RMG' };

  check('a document with everything filled in is accepted',
        write.problemWith(good) === '', write.problemWith(good));
  check('no title is refused',
        /needs a title/.test(write.problemWith(
          Object.assign({}, good, { title: '  ' }))));
  check('an address that is not Drive is refused',
        /not a Drive address/.test(write.problemWith(
          Object.assign({}, good, { link: 'the shared folder' }))));
  check('A TYPE THE LIBRARY DOES NOT USE IS REFUSED - a document filed ' +
        'under a type no chip matches is one nobody finds again',
        /what sort of document/.test(write.problemWith(
          Object.assign({}, good, { type: 'Handbook' }))));
  check('and a module it does not use',
        /which module/.test(write.problemWith(
          Object.assign({}, good, { module: 'HR' }))));
  /*
    BUSINESS IS THE ONE THAT MAY BE EMPTY. learnBusiness in learn-scan.js
    returns '' for a document filed under Common, so plenty of real rows
    have none and an empty one is an answer rather than a gap.
  */
  check('BUT AN EMPTY BUSINESS IS ALLOWED, because Common documents have none',
        write.problemWith(Object.assign({}, good, { business: '' })) === '');
  check('  while a business that does not exist is not',
        /not one of the businesses/.test(write.problemWith(
          Object.assign({}, good, { business: 'XYZ' }))));

  // =======================================================================
  console.log('');
  console.log('  Adding one, over the wire');
  // =======================================================================
  let r = await call('/api/learn/add', good, viewer);
  check('A VIEWER CANNOT ADD A DOCUMENT - the server refuses it, not the ' +
        'hidden button',
        r.code === 403, String(r.code));

  r = await call('/api/learn/add', good, admin);
  check('an admin can', r.code === 200 && r.body.ok === true,
        String(r.code) + ' ' + (r.body.error || ''));
  check('  and it comes back with the id it took from the link',
        r.body.id === HAND, r.body.id);

  const row = (await db.query(
    'SELECT title, type, module, business, kind, added_by, archived ' +
    'FROM learn WHERE file_id = $1', [HAND]))[0];
  check('it is stored with what was chosen',
        Boolean(row) && row.type === 'SOP' && row.module === 'MM' &&
        row.business === 'RMG', JSON.stringify(row || {}));
  check('  the glyph is worked out from the title, not asked for',
        row.kind === 'pdf', row.kind);
  check('  it is in the library, not on the archived shelf',
        row.archived === false);
  check('AND IT RECORDS THAT IT DID NOT COME FROM THE SCAN, which is what ' +
        'keeps the importer from eating it',
        String(row.added_by || '') === '20990001', row.added_by);

  r = await call('/api/learn/add', good, admin);
  check('THE SAME FILE TWICE IS REFUSED BY NAME, not by a constraint',
        r.code === 400 && /already in the library/.test(r.body.error),
        r.body.error);

  // =======================================================================
  console.log('');
  console.log('  THE IMPORTER DOES NOT EAT IT');
  // =======================================================================
  /*
    The whole reason db/24-learn-added.sql exists. Driven against the real
    loadRows, not a stand-in, because the thing being tested IS what that
    function does to rows it was not given.
  */
  const scanned = [
    { file_id: SCAN_A, title: 'Scan A ' + RUN, type: 'SOP', module: 'MM',
      business: 'RMG', kind: 'pdf', size: '1 MB', updated: new Date(),
      path: 'a' },
    { file_id: SCAN_B, title: 'Scan B ' + RUN, type: 'Policy', module: 'SD',
      business: 'MG', kind: 'pdf', size: '2 MB', updated: new Date(),
      path: 'b' }
  ];
  const library = await db.query(
    'SELECT file_id, title, type, module, business, kind, size, ' +
    "       updated::text AS updated, path FROM learn " +
    "WHERE added_by = '' AND file_id <> ALL($1)", [MINE]);
  await scan.loadRows(library.concat(scanned));

  const after = await db.query(
    'SELECT file_id, added_by FROM learn WHERE file_id = ANY($1::text[])',
    [MINE]);
  check('A HAND-ADDED DOCUMENT SURVIVES AN IMPORT THAT DOES NOT MENTION IT',
        after.some(function (x) { return x.file_id === HAND; }),
        after.map(function (x) { return x.file_id; }).join(', ') || 'gone');
  check('  and the scanned documents are there too',
        after.length === 3, String(after.length) + ' of 3');

  /*
    AND THE SCAN WINS WHEN THEY DISAGREE. The usual case is a document
    added from the screen and ALSO put in the Drive folder: it arrives
    under the same file id, because it is the same file, and the folder is
    the authority.
  */
  await scan.loadRows(library.concat(scanned, [{
    file_id: HAND, title: 'Trial SOP from the folder ' + RUN, type: 'SOP',
    module: 'PP', business: 'MG', kind: 'pdf', size: '9 MB',
    updated: new Date(), path: 'c'
  }]));

  const won = (await db.query(
    'SELECT title, module, added_by FROM learn WHERE file_id = $1',
    [HAND]))[0];
  check('WHEN THE SCAN HOLDS IT TOO, THE SCAN WINS - the folder is the ' +
        'authority and this is a way in, not a second source of truth',
        Boolean(won) && won.module === 'PP' &&
        String(won.added_by || '') === '',
        JSON.stringify(won || {}));

  // =======================================================================
  console.log('');
  console.log('  Removing one');
  // =======================================================================
  r = await call('/api/learn/delete', { id: SCAN_A }, viewer);
  check('a viewer cannot remove a document either', r.code === 403,
        String(r.code));

  r = await call('/api/learn/delete', { id: SCAN_A }, admin);
  check('an admin can', r.code === 200 && r.body.ok === true,
        String(r.code) + ' ' + (r.body.error || ''));
  check('  and it is gone from the table',
        (await db.query('SELECT 1 FROM learn WHERE file_id = $1',
                        [SCAN_A])).length === 0);
  /*
    THE ANSWER SAYS WHICH CASE IT WAS, because the two look identical on
    screen and are not the same at all: a scanned document comes back on
    the next import, and somebody who removes the same one three times and
    watches it return deserves to have been told the first time.
  */
  check('IT SAYS THE DOCUMENT CAME FROM THE SCAN, so the screen can warn ' +
        'that the next import brings it back',
        r.body.wasAddedByHand === false,
        JSON.stringify(r.body.wasAddedByHand));

  r = await call('/api/learn/delete', { id: SCAN_A }, admin);
  check('removing one that is not there says so rather than failing',
        r.code === 400 && /not in the library/.test(r.body.error),
        r.body.error);

  r = await call('/api/learn/delete', { id: '' }, admin);
  check('and naming nothing is refused',
        r.code === 400 && /No document named/.test(r.body.error),
        r.body.error);

  /*
    ---- AND A HAND-ADDED ONE REPORTS THE OTHER WAY ----

    HAND has to be taken out before it can be put back, and that is not
    test housekeeping - it is the previous section's result. The scan won
    the collision, so the row under that id is the SCANNED one now, with
    added_by cleared. Adding it again on top would be refused as a
    duplicate, and the first version of this check did exactly that:
    the add failed quietly, the delete removed the scanned row, and the
    answer was false.
  */
  await call('/api/learn/delete', { id: HAND }, admin);
  r = await call('/api/learn/add',
                 Object.assign({}, good,
                               { title: 'Second trial ' + RUN + '.pdf' }),
                 admin);
  check('  (added again by hand, after the scan had taken that id over)',
        r.code === 200, String(r.code) + ' ' + (r.body.error || ''));

  r = await call('/api/learn/delete', { id: HAND }, admin);
  check('a hand-added document reports that removing it is the end of it',
        r.code === 200 && r.body.wasAddedByHand === true,
        JSON.stringify(r.body.wasAddedByHand));

  // =======================================================================
  console.log('');
  console.log('  Updating one, and the months it counts in');
  // =======================================================================
  /*
    "At least 2 documents per month" on the SMART sheet is counted from here:
    a document added or updated in a month counts in it, once. A document has
    one date, so updating it again must not take it out of a month that has
    closed - that month would go red over work that was done in it.

    `closed` is a month of the period that is over. There is none in its
    first month, and then there is nothing about one to check.
  */
  const thisMonth = obj.objPeriodOf(new Date());
  const closed = obj.objPeriods().filter(function (p) {
    return p < thisMonth; })[0] || '';
  const inMonth = async function (month) {
    return (await write.byMonth())[month] || 0; };
  const docAt = async function (id) {
    return (await db.query(
      'SELECT title, type, module, kind, size, added_by, archived, ' +
      '       now() - updated < interval \'1 minute\' AS today ' +
      'FROM learn WHERE file_id = $1', [id]))[0]; };
  const old = { title: 'Trial manual ' + RUN, type: 'SOP', module: 'MM',
                link: OLD, business: '' };

  const freshWas = await inMonth(thisMonth);
  const closedWas = await inMonth(closed);
  await db.query(
    `INSERT INTO learn (file_id, title, type, module, kind, size, updated)
     VALUES ($1, $2, 'SOP', 'MM', 'pdf', '4 MB', $3)`,
    [OLD, old.title, (closed || '2020-01') + '-10 10:00+06']);
  check('A DOCUMENT COUNTS IN THE MONTH IT WAS LAST UPDATED IN',
        await inMonth(thisMonth) === freshWas &&
        (!closed || await inMonth(closed) === closedWas + 1));

  const send = function (over, who) {
    return call('/api/learn/update', Object.assign({ id: OLD }, old, over),
                who || admin); };
  r = await send({}, viewer);
  check('a viewer cannot update a document', r.code === 403, String(r.code));
  r = await send({});
  let doc = await docAt(OLD);
  check('SAVING THE FORM AS IT STANDS SAYS THE DOCUMENT CHANGED TODAY',
        r.code === 200 && r.body.id === OLD && doc.today === true,
        r.code + ' ' + JSON.stringify(doc));
  check('  and what the form does not ask is left as it was',
        doc.kind === 'pdf' && doc.size === '4 MB' && doc.added_by === '' &&
        doc.archived === false, JSON.stringify(doc));
  check('  IT COUNTS THIS MONTH, AND STILL IN THE ONE THAT HAS CLOSED',
        await inMonth(thisMonth) === freshWas + 1 &&
        (!closed || await inMonth(closed) === closedWas + 1),
        [await inMonth(closed), await inMonth(thisMonth)].join(' and '));
  await send({ title: 'Trial manual, again ' + RUN });
  doc = await docAt(OLD);
  check('  twice in a month is one document, with the title it has now',
        await inMonth(thisMonth) === freshWas + 1 &&
        doc.title === 'Trial manual, again ' + RUN, doc.title);

  const refused = [
    [await send({ title: '' }), /needs a title/],
    [await send({ link: 'the shared folder' }), /not a Drive address/],
    [await send({ id: 'NOSUCHDOCUMENT' + RUN }), /not in the library any more/]];
  await db.query('UPDATE learn SET archived = true WHERE file_id = $1', [OLD]);
  refused.push([await send({}), /not in the library any more/]);
  await db.query('UPDATE learn SET archived = false WHERE file_id = $1', [OLD]);
  check('it is held to what adding one is, and has to be in the library',
        refused.every(function (x) {
          return x[0].code === 400 && x[1].test(x[0].body.error); }),
        refused.map(function (x) { return x[0].body.error; }).join(' | '));

  r = await send({ link: 'https://drive.google.com/file/d/' + SCAN_B + '/view' });
  check('a file that is another document already is refused by its name',
        r.code === 400 && /already in the library as "Scan B/.test(r.body.error),
        r.body.error);
  r = await send({ link: 'https://drive.google.com/file/d/' + NEW + '/view',
                   title: 'Trial manual v2 ' + RUN + '.docx', module: 'SD' });
  doc = await docAt(NEW);
  check('WITH A NEW FILE IT IS THE SAME DOCUMENT, POINTING AT THAT ONE',
        r.code === 200 && r.body.id === NEW && Boolean(doc) &&
        !(await docAt(OLD)) && doc.kind === 'doc' && doc.module === 'SD' &&
        doc.size === '' && doc.added_by === '20990001',
        r.code + ' ' + JSON.stringify(doc));
  check('  in every month it was counted in, and still once in each',
        await inMonth(thisMonth) === freshWas + 1 &&
        (!closed || await inMonth(closed) === closedWas + 1),
        [await inMonth(closed), await inMonth(thisMonth)].join(' and '));

  /*
    THE FOLDER IS SCANNED AGAIN, and says this one last changed years ago:
    that is Drive's date for the file, and it knows nothing of the rest.
  */
  await db.query("UPDATE learn SET added_by = '' WHERE file_id = $1", [NEW]);
  await scan.loadRows(library.concat(scanned.slice(1), [{
    file_id: NEW, title: 'Trial manual v2 ' + RUN, type: 'SOP', module: 'SD',
    business: '', kind: 'doc', size: '4 MB', updated: '2020-01-10', path: 'd'
  }]));
  check('AN IMPORT WITH OTHER DATES TAKES NOTHING OUT OF ANY MONTH',
        await inMonth(thisMonth) >= freshWas + 1 &&
        (!closed || await inMonth(closed) === closedWas + 1),
        [await inMonth(closed), await inMonth(thisMonth)].join(' and '));

  if (closed) {
    await scan.loadRows(library.concat(scanned.slice(1), [{
      file_id: NEW, title: 'Trial manual v2 ' + RUN, type: 'SOP', module: 'SD',
      business: '', kind: 'doc', size: '4 MB', updated: closed + '-20',
      path: 'd' }]));
  }
  check('  nor twice into one where the new file is from that month as well',
        !closed || await inMonth(closed) === closedWas + 1,
        String(await inMonth(closed)));

  const withIt = await inMonth(thisMonth);
  await db.query("DELETE FROM obj_log WHERE kind = 'LEARN' AND ref_id = $1 " +
                 'AND period = $2', [NEW, thisMonth]);
  await send({ id: NEW, link: NEW });
  await call('/api/learn/delete', { id: NEW }, admin);
  check('REMOVED, IT IS OUT OF THIS MONTH AND NOT OUT OF ONE THAT CLOSED',
        await inMonth(thisMonth) === withIt - 1 &&
        (!closed || await inMonth(closed) === closedWas + 1),
        [await inMonth(closed), await inMonth(thisMonth)].join(' and '));

  /* one that was added in that month, and that no import has written down */
  await db.query(
    `INSERT INTO learn (file_id, title, type, module, updated, added_at)
     VALUES ($1, $2, 'SOP', 'MM', now(), $3)`,
    [OLD, old.title, (closed || '2020-01') + '-10 10:00+06']);
  const onArrival = await inMonth(closed);
  await call('/api/learn/delete', { id: OLD }, admin);
  check('  A DOCUMENT COUNTS IN THE MONTH IT WAS ADDED IN, TOO, and goes on to',
        !(await docAt(OLD)) &&
        (!closed || (onArrival === closedWas + 2 &&
                     await inMonth(closed) === closedWas + 2)),
        onArrival + ' then ' + await inMonth(closed));

  // =======================================================================
  await sweep();
  const left = await db.query(
    'SELECT file_id FROM learn WHERE file_id = ANY($1::text[])', [MINE]);
  check('nothing this file invented is left behind', left.length === 0,
        left.map(function (x) { return x.file_id; }).join(', '));
  const libraryIs = await libraryNow();
  check('AND THE LIBRARY THAT WAS HERE IS HERE, every document as it was',
        JSON.stringify(libraryIs) === JSON.stringify(libraryWas),
        libraryWas.length + ' before, ' + libraryIs.length + ' after');

  console.log('');
  console.log('  ' + pass + ' passed, ' + fail + ' failed');
  console.log('');
  await db.pool.end();
  process.exit(fail ? 1 : 0);
}


main().catch(async function (err) {
  console.error('');
  console.error('  Died: ' + (err && err.stack || err));
  console.error('');
  try { await sweep(); } catch (e) { /* best effort */ }
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
