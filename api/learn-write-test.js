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
 * once without the document in the scan and once with it. Its file is held
 * here, so it must come through both exactly as it was.
 *
 * BOTH TIMES WITH THE REAL LIBRARY IN THE SCAN AS WELL, because this runs on
 * the machine that library is on, and what is not in the scan is deleted.
 */

require('dotenv').config();

const db = require('./db');
const obj = require('./objectives');
const scan = require('./learn-scan');
const write = require('./learn-write');
const files = require('./learn-file');
const mover = require('./move-learn');
const { signToken } = require('./auth');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';

/* 2099 ids, as every other suite uses, so nothing here can collide with a
   real Drive file id. */
const RUN = String(Math.floor(Math.random() * 90) + 10);
/* a file that is uploaded is LF and the id its upload had */
const HAND = 'LF2099LEARNHAND' + RUN;
const SCAN_A = '2099LEARNSCAN' + RUN + 'A';
const SCAN_B = '2099LEARNSCAN' + RUN + 'B';
const OLD = '2099LEARNOLDFILE' + RUN;
const NEW = 'LF2099LEARNNEWFILE' + RUN;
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

/** Uploads a file the way the page does, and answers what the last piece did. */
async function upload(id, name, bytes, token, size) {
  const step = files.CHUNK;
  const total = Math.max(1, Math.ceil(bytes.length / step));
  let r = null;
  for (let i = 0; i < total; i++) {
    r = await call('/api/learn/chunk', {
      uploadId: id.slice(2), name: name, size: size || bytes.length,
      index: i, total: total,
      data: bytes.subarray(i * step, (i + 1) * step).toString('base64')
    }, token);
    if (r.code !== 200) return r;
  }
  return r;
}
const get = function (path, id, token) {
  return fetch(BASE + '/api/learn/' + path + '?id=' + encodeURIComponent(id),
    { headers: token ? { Authorization: 'Bearer ' + token } : {} }); };

/* The months the library was counted in before this ran: an import writes
   them down for every document there is, and the real ones are not ours. */
let monthsWere = null;

async function sweep() {
  await db.query('DELETE FROM learn WHERE file_id = ANY($1::text[])', [MINE]);
  await db.query('DELETE FROM learn_file WHERE file_id = ANY($1::text[])', [MINE]);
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
  const good = { title: 'TVL_EAS_SOP_Trial ' + RUN, file: HAND,
                 type: 'SOP', module: 'MM', business: 'RMG' };

  check('a document with everything filled in is accepted',
        write.problemWith(good) === '', write.problemWith(good));
  check('no title is refused',
        /needs a title/.test(write.problemWith(
          Object.assign({}, good, { title: '  ' }))));
  const named = function (title, type) {
    return write.problemWith(Object.assign({}, good,
                                           { title: title, type: type })); };
  check('A NAME THAT IS NOT BY THE RULE IS REFUSED, WITH THE RULE',
        ['Trial', 'TVL EAS SOP Trial', 'TVL_EAS_SOP_', 'TVL_EAS_XYZ_Trial',
         'My TVL_EAS_SOP_Trial'].every(function (t) {
          return /has to be TVL_EAS_SOP_Subject/.test(named(t, 'SOP')); }),
        named('Trial', 'SOP'));
  check('  each folder has its own, and the last of them has two',
        [['SOP', 'SOP'], ['POL', 'Policy'], ['UML', 'User Manual'],
         ['NPR', 'New Process & Modification'],
         ['MOD', 'New Process & Modification']].every(function (x) {
          return named('TVL_EAS_' + x[0] + '_Trial', x[1]) === ''; }));
  check('  and one named for another folder is told which',
        /is the name of one in Policy/.test(named('TVL_EAS_POL_Trial', 'SOP')),
        named('TVL_EAS_POL_Trial', 'SOP'));
  check('A TYPE THE LIBRARY DOES NOT USE IS REFUSED - a document filed ' +
        'under a type no chip matches is one nobody finds again',
        /which folder/.test(write.problemWith(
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

  /* two pieces and a bit, so the order and the joins are looked at */
  const big = Buffer.alloc(2 * files.CHUNK + 77);
  for (let i = 0; i < big.length; i += 4) big.writeUInt32LE((i * 2654435761) % 4294967296, Math.min(i, big.length - 4));
  big.write('%PDF-1.4');
  const NAME = 'TVL_EAS_SOP_Trial \u2013 ' + RUN + '.pdf';
  r = await upload(HAND, NAME, big, viewer);
  check('  nor send a file for one', r.code === 403, String(r.code));
  r = await call('/api/learn/add', good, admin);
  check('A DOCUMENT WITHOUT ITS FILE IS NOT ADDED',
        r.code === 400 && /did not arrive/.test(r.body.error) &&
        (await call('/api/learn/add', Object.assign({}, good, { file: '' }),
                    admin)).body.error === 'Choose the file.', r.body.error);

  const bad = [
    [await upload(HAND, 'TVL_EAS_SOP_page.html', Buffer.from('<b>x</b>'), admin),
     /takes PDF, Word/],
    [await upload(HAND, 'TVL_EAS_SOP_a.pdf', big.subarray(0, 9), admin, 101 * 1048576),
     /bigger than 100 MB/],
    [await upload(HAND, 'TVL_EAS_SOP_a.pdf', big.subarray(0, 9), admin, 10),
     /arrived incomplete/],
    [await upload(HAND, 'a.pdf', big.subarray(0, 9), admin),
     /not named for the library/],
    [await call('/api/learn/chunk', { uploadId: HAND.slice(2),
       name: 'TVL_EAS_SOP_a.pdf',
       size: 9, index: 1, total: 2, data: 'AAAA' }, admin),
     /earlier pieces/]];
  check('a page, one too big, one cut short and one with a piece missing ' +
        'are refused, and nothing is kept',
        bad.every(function (b) {
          return b[0].code === 400 && b[1].test(b[0].body.message); }) &&
        !(await db.query('SELECT 1 FROM learn_file WHERE file_id = $1',
                         [HAND])).length,
        bad.map(function (b) { return b[0].body.message; }).join(' | '));

  r = await upload(HAND, NAME, big, admin);
  check('THE FILE GOES UP IN PIECES', r.code === 200 && r.body.id === HAND,
        JSON.stringify(r));
  check('  and is nobody\'s to read until a document has it',
        (await get('file', HAND, admin)).status === 404);
  r = await call('/api/learn/add', good, signToken('20990003', 'ADMIN'));
  check('  nor for another admin to use', r.code === 400, String(r.code));

  r = await call('/api/learn/add', good, admin);
  check('an admin can', r.code === 200 && r.body.ok === true,
        String(r.code) + ' ' + (r.body.error || ''));
  check('  and it comes back with the id of its file',
        r.body.id === HAND, r.body.id);

  const row = (await db.query(
    'SELECT title, type, module, business, kind, added_by, archived ' +
    'FROM learn WHERE file_id = $1', [HAND]))[0];
  check('it is stored with what was chosen, under the name of its file',
        Boolean(row) && row.title === NAME.slice(0, -4) && row.type === 'SOP' && row.module === 'MM' &&
        row.business === 'RMG', JSON.stringify(row || {}));
  check('  the glyph is worked out from the file, not asked for',
        row.kind === 'pdf', row.kind);
  check('  it is in the library, not on the archived shelf',
        row.archived === false);
  check('AND IT RECORDS THAT IT DID NOT COME FROM THE SCAN, which is what ' +
        'keeps the importer from eating it',
        String(row.added_by || '') === '20990001', row.added_by);

  r = await call('/api/learn/add', good, admin);
  check('ONE FILE IS NOT TWO DOCUMENTS', r.code === 400, r.body.error);

  r = await get('file', HAND, viewer);
  check('ANYBODY SIGNED IN READS IT, byte for byte what was sent',
        r.status === 200 && r.headers.get('content-type') === 'application/pdf' &&
        r.headers.get('x-content-type-options') === 'nosniff' &&
        Buffer.from(await r.arrayBuffer()).equals(big), String(r.status));
  check('  and nobody who is not', (await get('file', HAND)).status === 401 &&
        (await get('preview', HAND)).status === 401);
  const card = (await (await fetch(BASE + '/api/learn',
    { headers: { Authorization: 'Bearer ' + viewer } })).json()).docs
    .filter(function (d) { return d.id === HAND; })[0];
  check('  the library says what it is and how to show it',
        card.name === NAME && card.show === 'file' && card.size === '8 MB',
        JSON.stringify(card));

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
    A DOCUMENT WHOSE FILE IS HERE IS NOT THE FOLDER'S ANY MORE. One that was
    moved out of Drive has the id it had there, so the next import brings it
    again: with the title and the date it had before.
  */
  const heldWas = JSON.stringify(await db.query(
    'SELECT * FROM learn WHERE file_id = $1', [HAND]));
  await scan.loadRows(library.concat(scanned, [{
    file_id: HAND, title: 'Trial SOP from the folder ' + RUN, type: 'SOP',
    module: 'PP', business: 'MG', kind: 'pdf', size: '9 MB',
    updated: new Date(), path: 'c'
  }]));

  check('AN IMPORT LEAVES ONE WHOSE FILE IS HERE EXACTLY AS IT IS',
        JSON.stringify(await db.query(
          'SELECT * FROM learn WHERE file_id = $1', [HAND])) === heldWas &&
        (await get('file', HAND, viewer)).status === 200);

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

  r = await call('/api/learn/delete', { id: HAND }, admin);
  check('REMOVED, ITS FILE GOES WITH IT',
        r.code === 200 && r.body.wasAddedByHand === true &&
        !(await db.query('SELECT 1 FROM learn_file_part WHERE file_id = $1',
                         [HAND])).length, JSON.stringify(r.body));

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
  const old = { title: 'TVL_EAS_SOP_Trial manual ' + RUN, type: 'SOP', module: 'MM',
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

  /*
    THE FIRST DAYS OF A MONTH ARE FOR THE ONE BEFORE, WHILE THAT IS SHORT.
    February and March of 2027, and more asked for than either has: `over` is
    what January has, which may have any.
  */
  const feb = async function (day, need) {
    await db.query('UPDATE learn SET updated = $2 WHERE file_id = $1',
                   [OLD, '2027-03-' + day + ' 12:00']);
    const m = await write.byMonth(need);
    return [m['2027-02'] || 0, m['2027-03'] || 0]; };
  const inTime = await feb('10', 9999), tooLate = await feb('11', 9999);
  const plain = await feb('10');
  check('A DOCUMENT OF THE FIRST TEN DAYS COUNTS IN THE MONTH BEFORE, if short',
        inTime[0] === plain[0] + 1 && inTime[1] === plain[1] - 1 &&
        tooLate.join() === plain.join(),
        [inTime, tooLate, plain].join(' | '));
  check('  and in its own when the one before has enough',
        (await feb('10', plain[0])).join() === plain.join() || !plain[0]);
  await db.query('UPDATE learn SET updated = $2 WHERE file_id = $1',
                 [OLD, (closed || '2020-01') + '-10 10:00+06']);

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
  await send({ title: 'TVL_EAS_SOP_Trial manual, again ' + RUN });
  doc = await docAt(OLD);
  check('  twice in a month is one document, with the title it has now',
        await inMonth(thisMonth) === freshWas + 1 &&
        doc.title === 'TVL_EAS_SOP_Trial manual, again ' + RUN, doc.title);

  const refused = [
    [await send({ title: '' }), /needs a title/],
    [await send({ file: 'LFNOSUCHFILE' }), /did not arrive/],
    [await send({ id: 'NOSUCHDOCUMENT' + RUN }), /not in the library any more/]];
  await db.query('UPDATE learn SET archived = true WHERE file_id = $1', [OLD]);
  refused.push([await send({}), /not in the library any more/]);
  await db.query('UPDATE learn SET archived = false WHERE file_id = $1', [OLD]);
  check('it is held to what adding one is, and has to be in the library',
        refused.every(function (x) {
          return x[0].code === 400 && x[1].test(x[0].body.error); }),
        refused.map(function (x) { return x[0].body.error; }).join(' | '));

  const soffice = require('./preview').converterInstalled();
  const docx = Buffer.from('{\\rtf1 Trial manual, second version.}' + ' '.repeat(2000));
  await upload(NEW, 'TVL_EAS_SOP_Trial manual v2.rtf', docx, admin);
  r = await send({ file: NEW, module: 'SD' });
  doc = await docAt(NEW);
  check('WITH A NEW FILE IT IS THE SAME DOCUMENT, WITH THAT FILE',
        r.code === 200 && r.body.id === NEW && Boolean(doc) &&
        doc.kind === 'doc' && doc.module === 'SD' && /KB$/.test(doc.size) &&
        doc.archived === false && doc.today === true &&
        doc.added_by === '20990001', r.code + ' ' + JSON.stringify(doc));
  const past = (await db.query('SELECT archived, archived_by, updated, title ' +
                               'FROM learn WHERE file_id = $1', [OLD]))[0];
  check('  AND THE ONE IT HAD IS ON PREVIOUS VERSION, as it was',
        past.archived === true && past.archived_by === '20990001' &&
        past.updated === null && past.title === 'TVL_EAS_SOP_Trial manual, again ' + RUN,
        JSON.stringify(past));
  check('  in every month it was counted in, and still once in each',
        await inMonth(thisMonth) === freshWas + 1 &&
        (!closed || await inMonth(closed) === closedWas + 1),
        [await inMonth(closed), await inMonth(thisMonth)].join(' and '));

  /*
    A WORD FILE IS SHOWN AS A PDF, made once. Two people opening it together
    are both answered, from one conversion.
  */
  const two = await Promise.all([get('preview', NEW, viewer),
                                 get('preview', NEW, admin)]);
  const pdfs = await Promise.all(two.map(function (x) {
    return x.arrayBuffer(); }));
  const kept = (await db.query('SELECT preview_state FROM learn_file ' +
                               'WHERE file_id = $1', [NEW]))[0].preview_state;
  check(soffice ? 'A WORD FILE OPENS AS A PDF'
                : 'with no LibreOffice it says why, and is asked again later',
        soffice
          ? two.every(function (x) { return x.status === 200; }) &&
            pdfs.every(function (b) {
              return Buffer.from(b).subarray(0, 5).toString() === '%PDF-'; }) &&
            kept === 'ready'
          : two.every(function (x) { return x.status === 204 &&
              /LibreOffice/.test(x.headers.get('x-preview-why')); }) &&
            kept === 'off',
        two.map(function (x) { return x.status; }).join() + ' ' + kept);

  /*
    THE FOLDER IS SCANNED AGAIN, and still has the one that was replaced: it
    stays on its shelf, and in no month.
  */
  const again = { file_id: OLD, title: 'Trial manual ' + RUN, type: 'SOP',
    module: 'SD', business: '', kind: 'pdf', size: '4 MB', path: 'd',
    updated: (closed || '2020-01') + '-20' };
  await scan.loadRows(library.concat(scanned.slice(1), [again]));
  const back = await docAt(OLD);
  check('AN IMPORT DOES NOT BRING BACK ONE THAT WAS REPLACED',
        back.archived === true && back.today === null &&
        (await docAt(NEW)).title === 'TVL_EAS_SOP_Trial manual v2' &&
        await inMonth(thisMonth) >= freshWas + 1 &&
        (!closed || await inMonth(closed) === closedWas + 1),
        JSON.stringify(back) + [await inMonth(closed),
                                await inMonth(thisMonth)].join(' and '));
  await call('/api/learn/delete', { id: OLD }, admin);

  const withIt = await inMonth(thisMonth);
  await db.query("DELETE FROM obj_log WHERE kind = 'LEARN' AND ref_id = $1 " +
                 'AND period = $2', [NEW, thisMonth]);
  await send({ id: NEW });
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
  console.log('');
  console.log('  Moving the ones that are in Drive');
  // =======================================================================
  /*
    DRIVE IS A SERVER OF OUR OWN HERE, answering what it answers: a file with
    its name, and a page - with a 200 on it - for one that is not shared.
  */
  const drive = require('http').createServer(function (req, res) {
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    if (id === SCAN_B) {
      res.setHeader('Content-Type', 'text/html');
      return res.end('<html>Sign in</html>');
    }
    res.setHeader('Content-Disposition', 'attachment; filename="x.pdf"; ' +
                  "filename*=UTF-8''%5BSOP%5D%20Zed%20%E2%80%93%20one.pdf");
    res.end(big);
  });
  await new Promise(function (go) { drive.listen(0, '127.0.0.1', go); });
  const from = 'http://127.0.0.1:' + drive.address().port + '/download';
  await db.query(
    `INSERT INTO learn (file_id, title, type, module, kind, size, updated)
     VALUES ($1, 'Zed one', 'SOP', 'MM', 'pdf', '9 MB', '2020-01-10'),
            ($2, 'Zed two', 'SOP', 'MM', 'pdf', '9 MB', '2020-01-10')
     ON CONFLICT (file_id) DO NOTHING`, [SCAN_A, SCAN_B]);
  const was = (await db.query('SELECT updated FROM learn WHERE file_id = $1',
                              [SCAN_A]))[0].updated;
  const job = { only: [SCAN_A, SCAN_B], from: from, say: function () {} };
  const one = await mover.moveAll(job);
  const again2 = await mover.moveAll(job);
  drive.close();
  r = await get('file', SCAN_A, viewer);
  const nowIs = (await db.query(
    'SELECT l.updated, l.size, f.name FROM learn l JOIN learn_file f ' +
    'USING (file_id) WHERE file_id = $1', [SCAN_A]))[0];
  check('A DOCUMENT IN DRIVE IS MOVED HERE, under its own card and date',
        one.moved === 1 && r.status === 200 &&
        Buffer.from(await r.arrayBuffer()).equals(big) &&
        nowIs.name === '[SOP] Zed \u2013 one.pdf' && nowIs.size === '8 MB' &&
        String(nowIs.updated) === String(was), JSON.stringify([one, nowIs]));
  check('  A PAGE FROM DRIVE IS NEVER STORED AS ONE, and it says which',
        one.left.length === 1 && /Anyone with the link/.test(one.left[0].why) &&
        (await get('file', SCAN_B, viewer)).status === 404,
        JSON.stringify(one.left));
  check('  and run again, it only asks for what is missing',
        again2.moved === 0 && again2.left.length === 1);

  // =======================================================================
  await sweep();
  const left = await db.query(
    'SELECT file_id FROM learn WHERE file_id = ANY($1::text[]) UNION ALL ' +
    'SELECT file_id FROM learn_file WHERE file_id = ANY($1::text[])', [MINE]);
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
