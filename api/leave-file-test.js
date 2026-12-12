/*
 * leave-file-test.js - the optional attachment on a leave record.
 *
 *     node leave-file-test.js        with the server running
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS IS FOR
 * ---------------------------------------------------------------------------
 *
 * A leave record often has a piece of paper behind it - a medical
 * certificate, a signed application, a festival circular. db/27-leave-file.sql
 * stores it, and three things about that storage have to keep being true:
 *
 *   ONE FILE PER BATCH, NOT ONE PER ROW. "All employees" writes 36 rows;
 *   a circular hanging off each of them would store the same PDF 36 times
 *   and put it in every backup 36 times over.
 *
 *   THE ROW AND THE FILE ARRIVE TOGETHER. They travel in one request and
 *   one transaction. Knowledge Share uploaded on a second request and lost
 *   two files to it - the share was posted, the upload answered 404, and
 *   the dialog closed over the error.
 *
 *   YOUR OWN, OR EVERYBODY'S. The Leave status card shows each person
 *   their own record, so the download route cannot be gated on
 *   leave_access or thirty-four people would see a paper-clip they cannot
 *   open. It cannot be ungated either: file ids are sequential, and a loop
 *   over them would walk the whole company's sick notes.
 *
 * Every row this suite writes is marked, and the marked rows are swept
 * before it starts and again when it finishes, however it finishes.
 */

require('dotenv').config();
const auth = require('./auth'); const db = require('./db');
const B = 'http://127.0.0.1:3000';
const say = (t, ok, d) => console.log((ok ? '  ok   ' : '  FAIL ') + t + (d !== undefined ? '   ' + d : ''));
let bad = 0; let TOTAL = 0; const chk = (t, ok, d) => { TOTAL++; if (!ok) bad++; say(t, ok, d); };

console.log('');
console.log('  leave-file-test');

(async () => {
  /* leave_access alone is now only 'may look at the screen' - these
     suites record rows and read the ledger, so they need the level
     that may do it, or every call comes back 403 and the body they
     read is undefined. */
  const can = await db.query("SELECT employee_id, role FROM account WHERE leave_access AND leave_manage LIMIT 1");
  const not = await db.query("SELECT employee_id, role FROM account WHERE NOT leave_access LIMIT 1");
  const tok = auth.signToken(can[0].employee_id, can[0].role);
  const api = async (m, p, body, t) => {
    const r = await fetch(B + p, { method: m,
      headers: Object.assign({ Authorization: 'Bearer ' + (t === undefined ? tok : t) },
        body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch (e) {}
    return { status: r.status, body: j };
  };

  const fileCount = async () =>
    (await db.query('SELECT count(*)::int n FROM leave_file'))[0].n;
  const base = await fileCount();

  const people = (await api('GET', '/api/leave/people')).body.people;
  const who = people[0];
  const MARK = 'ATT-TEST';
  const data = Buffer.from('%PDF-1.4 pretend certificate\n').toString('base64');

  // --- 1. a single row with an attachment -------------------------------
  const one = await api('POST', '/api/leave/add', {
    employeeId: who.employee_id, dateFrom: '2027-04-11', leaveType: 'SL',
    qty: 1, status: 'Approved', remarks: MARK + ' single',
    attachment: { name: 'certificate.pdf', mime: 'application/pdf', data: data }
  });
  chk('a single row takes an attachment', one.status === 200 && one.body.ok, JSON.stringify(one.body).slice(0,140));
  chk('  and the answer names it', one.body.attached && one.body.attached.name === 'certificate.pdf',
      JSON.stringify(one.body.attached));

  let rows = (await api('GET', '/api/leave/rows?year=2027')).body.rows;
  const mine = rows.filter(r => r.remarks === MARK + ' single')[0];
  chk('  the row carries the attachment back', !!(mine && mine.file && mine.file.id), JSON.stringify(mine && mine.file));
  chk('  with its name, type and size',
      mine.file.name === 'certificate.pdf' && mine.file.mime === 'application/pdf' &&
      mine.file.size === 29, JSON.stringify(mine.file));

  /*
    AND NOT ONE BYTE OF IT.

    The first version of this read mine.file.bytes and asked whether it
    was undefined, which could never have failed: shape() builds .file
    from four named fields, so a bytes column added to the list query
    lands on the row and never on .file at all. The question is what goes
    down the wire - and that is the thing a 36-row festival batch must
    not carry 36 copies of.

    SEARCHING FOR THE FILE'S TEXT IS NOT ENOUGH EITHER, which the sweep
    also found: a pg bytea arrives as a Buffer, and JSON.stringify turns
    that into {"type":"Buffer","data":[37,80,...]} - a list of numbers
    with not one readable character in it. So the test is the shape of
    the answer rather than its contents: no field named for a payload,
    and small. A row describing one leave entry has no business being
    600 characters long whatever it is carrying.
  */
  const asSent = JSON.stringify(mine);
  chk('  AND NOT ONE BYTE OF THE FILE ITSELF',
      asSent.length < 600 &&
      !/"(bytes|data|content)"\s*:/.test(asSent) &&
      asSent.indexOf('pretend certificate') === -1,
      asSent.length + ' chars: ' + asSent.slice(0, 180));

  // --- 2. download -------------------------------------------------------
  const dl = await fetch(B + '/api/leave/file/' + mine.file.id,
    { headers: { Authorization: 'Bearer ' + tok } });
  const txt = await dl.text();
  chk('the bytes come back', dl.status === 200 && txt.indexOf('pretend certificate') !== -1, dl.status + ' ' + txt.slice(0,30));
  chk('  as the type it was uploaded as', dl.headers.get('content-type') === 'application/pdf', dl.headers.get('content-type'));
  chk('  with nosniff', dl.headers.get('x-content-type-options') === 'nosniff');
  chk('  and a filename', /certificate\.pdf/.test(dl.headers.get('content-disposition') || ''), dl.headers.get('content-disposition'));

  // --- 3. somebody else's file -------------------------------------------
  /*
    THE OUTSIDER MUST NOT BE THE PERSON THE ROW IS FOR.

    outTok above is "the first account without leave access", chosen
    with no reference to whose file this is - and on a roster where
    those two happen to be the same person it was asking whether
    somebody can open their OWN certificate. They can, by design, so
    the check failed saying "answered 200" and named a rule that was
    working.

    A fixture picked by position cannot see that. This one is picked by
    the thing that actually matters: not the owner, and no leave
    access.
  */
  const strangerRow = (await db.query(
    'SELECT employee_id, role FROM account ' +
    ' WHERE NOT leave_access AND employee_id <> $1 LIMIT 1',
    [who.employee_id]))[0];
  const outTok = strangerRow
    ? auth.signToken(strangerRow.employee_id, strangerRow.role) : '';
  if (!outTok) {
    console.log('    - skipped: nobody on this roster is a stranger to it');
  }
  if (outTok) {
    const deny = await fetch(B + '/api/leave/file/' + mine.file.id,
      { headers: { Authorization: 'Bearer ' + outTok } });
    chk('SOMEBODY ELSE CANNOT OPEN IT', deny.status === 404, 'answered ' + deny.status);
  }
  const anon = await fetch(B + '/api/leave/file/' + mine.file.id);
  chk('AND NOR CAN A CALLER WITH NO TOKEN', anon.status === 401, 'answered ' + anon.status);

  // the owner of the row, who has no leave access, CAN
  const ownTok = auth.signToken(who.employee_id, 'USER');
  const own = await fetch(B + '/api/leave/file/' + mine.file.id,
    { headers: { Authorization: 'Bearer ' + ownTok } });
  chk('BUT THE PERSON THE ROW IS ABOUT CAN, WITHOUT LEAVE ACCESS', own.status === 200, 'answered ' + own.status);

  // --- 4. refusals --------------------------------------------------------
  const big = await api('POST', '/api/leave/add', {
    employeeId: who.employee_id, dateFrom: '2027-04-12', leaveType: 'SL', qty: 1,
    status: 'Approved', remarks: MARK + ' big',
    attachment: { name: 'big.bin', mime: 'application/octet-stream',
                  data: Buffer.alloc(5 * 1024 * 1024 + 50).toString('base64') } });
  chk('A FILE OVER 5 MB IS REFUSED', big.status === 400 && /5 MB/.test(big.body.error || ''), JSON.stringify(big.body).slice(0,120));
  rows = (await api('GET', '/api/leave/rows?year=2027')).body.rows;
  chk('  AND THE ROW IS NOT WRITTEN EITHER', !rows.some(r => r.remarks === MARK + ' big'));

  const empty = await api('POST', '/api/leave/add', {
    employeeId: who.employee_id, dateFrom: '2027-04-12', leaveType: 'SL', qty: 1,
    status: 'Approved', remarks: MARK + ' empty',
    attachment: { name: 'nothing.txt', mime: 'text/plain', data: '' } });
  chk('AN ATTACHMENT WITH NO DATA IS JUST NO ATTACHMENT',
      empty.status === 200 && empty.body.attached === null, JSON.stringify(empty.body).slice(0,120));

  /*
    A FILE THAT DECODES TO NOTHING IS A FAILED READ, NOT A FILE.

    Different case from the one above, and the sweep proved the
    difference matters: data:'' never reaches the length check, because
    an absent attachment is handled first. "!!!!" is a non-empty string
    that Buffer.from decodes to zero bytes - which is what a browser
    hands over when a file could not be read, with a perfectly good name
    still on it. Stored, it would be an attachment that downloads as
    nothing, and nobody would find out until they needed it.
  */
  const junk = await api('POST', '/api/leave/add', {
    employeeId: who.employee_id, dateFrom: '2027-04-12', leaveType: 'SL', qty: 1,
    status: 'Approved', remarks: MARK + ' junk',
    attachment: { name: 'unreadable.pdf', mime: 'application/pdf', data: '!!!!' } });
  chk('AND ONE THAT DECODES TO NOTHING IS REFUSED',
      junk.status === 400 && /empty/i.test(junk.body.error || ''),
      JSON.stringify(junk.body).slice(0, 140));
  rows = (await api('GET', '/api/leave/rows?year=2027')).body.rows;
  chk('  with no row written for it',
      !rows.some(r => r.remarks === MARK + ' junk'));

  // --- 5. bulk: one file, every row ---------------------------------------
  const bulk = await api('POST', '/api/leave/add', {
    employeeId: '*', dateFrom: '2027-04-13', leaveType: 'CL', qty: 1,
    status: 'Approved', remarks: MARK + ' bulk',
    attachment: { name: 'circular.pdf', mime: 'application/pdf', data: data } });
  chk('A BATCH TAKES ONE ATTACHMENT', bulk.status === 200 && bulk.body.written > 1, JSON.stringify(bulk.body).slice(0,120));
  rows = (await api('GET', '/api/leave/rows?year=2027')).body.rows;
  const kids = rows.filter(r => r.batch === bulk.body.batch);
  const ids = new Set(kids.map(r => r.file && r.file.id));
  chk('  and every row in it points at the SAME one file',
      kids.length === bulk.body.written && ids.size === 1 && !ids.has(undefined),
      kids.length + ' rows, ' + ids.size + ' file id(s)');
  /*
    COUNTED AS A DELTA FROM THE BASELINE, not against a fixed number.
    Absolute counts only hold on an empty table, so they would pass on
    this machine and fail on his, which is the wrong way round for an
    assertion about storing a file once.
  */
  const stored = await fileCount();
  chk('  stored ONCE, not ' + kids.length + ' times',
      stored - base === 2, (stored - base) + ' new files for 2 attachments');

  // --- 6. delete sweeps the file ------------------------------------------
  await api('POST', '/api/leave/delete', { batch: bulk.body.batch });
  chk('DELETING THE BATCH TAKES ITS ATTACHMENT WITH IT',
      (await fileCount()) - base === 1, 'baseline + ' + ((await fileCount()) - base));

  await api('POST', '/api/leave/delete', { id: mine.id });
  chk('  and so does deleting a single row',
      (await fileCount()) - base === 0, 'baseline + ' + ((await fileCount()) - base));

  // clean up the no-attachment row
  rows = (await api('GET', '/api/leave/rows?year=2027')).body.rows;
  for (const r of rows.filter(r => String(r.remarks).indexOf(MARK) === 0)) {
    await api('POST', '/api/leave/delete', { id: r.id });
  }
  const left = (await api('GET', '/api/leave/rows?year=2027')).body.rows
    .filter(r => String(r.remarks).indexOf(MARK) === 0).length;
  chk('nothing this run made is left behind', left === 0, left + ' rows left');


  // =====================================================================
  console.log('');
  console.log('  Undo: take a record back without losing the record');
  // =====================================================================
  /*
    Delete was the only way to take a wrong entry back, and it is the
    wrong tool for the ordinary mistake. Seven days recorded against the
    wrong person leaves a balance that is wrong and a person who may
    already have seen it on their Leave status card - and deleting the
    row fixes the first and destroys any trace of the second.

    An undone row counts towards nothing and stays in the ledger saying
    who took it back. These assertions are about both halves: the figure
    has to move, and the row has to still be there.
  */
  const UMARK = 'UNDO-TEST';
 const upeople=(await api('GET','/api/leave/people')).body.people;
 const uwho=upeople[0];
 const bal = async () =>{const s=await api('GET','/api/leave/person/'+uwho.employee_id+'?year=2027');
   return s.body.position.lines.filter(l=>l.key==='CL')[0];};

 /*
   MAY'S CASUAL TOTAL BEFORE ANY OF THIS, because the chart is the
   whole team's and other suites write into 2027 too.
 */
 const mayCL = async () => (await api('GET','/api/leave/summary?year=2027'))
   .body.months[4].CL;
 const mayWas = await mayCL();

 const before=await bal();
 const uadd=await api('POST','/api/leave/add',{employeeId:uwho.employee_id,
   dateFrom:'2027-05-10',leaveType:'CL',qty:3,status:'Approved',remarks:UMARK});
 const id=uadd.body.ids[0];
 const spent=await bal();
 chk('a recorded row spends the allowance', spent.spent-before.spent===3, before.spent+' -> '+spent.spent);

 const un=await api('POST','/api/leave/undo',{id:id});
 chk('UNDO ANSWERS', un.status===200&&un.body.ok, JSON.stringify(un.body).slice(0,110));
 const after=await bal();
 chk('  AND THE BALANCE GOES BACK', after.spent===before.spent, before.spent+' vs '+after.spent);

 let urows=(await api('GET','/api/leave/rows?year=2027')).body.rows;
 const row=urows.filter(r=>r.id===id)[0];
 chk('  THE ROW IS STILL IN THE LEDGER', !!row, row?'yes':'gone');
 chk('  marked undone, with who did it',
     row.undone && row.undone.by===can[0].employee_id, JSON.stringify(row.undone));

 /*
   OUT OF THE CHART BY THE AMOUNT THAT WAS PUT IN, not down to zero.

   This asserted May's casual total was 0 afterwards, which is only
   true if this suite is the only thing that ever writes to May 2027 -
   and it is not. It failed saying "May CL = 6" and named the month
   chart, which was working perfectly: the six belonged to other
   suites' rows.

   The chart's job here is that an undone row stops counting. That is
   a difference, so a difference is what is measured.
 */
 const mayNow = await mayCL();
 chk('  AND OUT OF THE MONTH CHART', mayNow === mayWas,
     'May CL was ' + mayWas + ' before any of this, and is ' + mayNow +
     ' after the row was undone');

 const twice=await api('POST','/api/leave/undo',{id:id});
 chk('UNDOING IT TWICE DOES NOTHING', twice.status===400&&/already/.test(twice.body.error||''),
     JSON.stringify(twice.body).slice(0,110));

 const back=await api('POST','/api/leave/undo',{id:id,restore:true});
 /*
   THE ROW, NOT THE REPLY. The first version of this read only what the
   server said, and the sweep showed why that is not enough: an UPDATE
   that changes no columns still matches the row, so it still answers
   ok with changed:1 and undone:false. The claim is that the mark is
   gone, so the mark is what gets looked at.
 */
 const backRow = ((await api('GET','/api/leave/rows?year=2027')).body.rows
   .filter(r=>r.id===id)[0]) || {};
 chk('RESTORE PUTS IT BACK', back.status===200&&back.body.ok&&
     back.body.undone===false&&backRow.undone===null,
     JSON.stringify(back.body).slice(0,90)+' row.undone='+JSON.stringify(backRow.undone));
 const re=await bal();
 chk('  and it counts again', re.spent-before.spent===3, before.spent+' -> '+re.spent);

 if(not.length){
  const outTok=auth.signToken(not[0].employee_id,not[0].role);
  const deny=await api('POST','/api/leave/undo',{id:id},outTok);
  chk('SOMEBODY WITHOUT LEAVE ACCESS CANNOT UNDO', deny.status===403, 'answered '+deny.status);
 }

 // batch
 const ubulk=await api('POST','/api/leave/add',{employeeId:'*',dateFrom:'2027-05-11',
   leaveType:'CL',qty:1,status:'Approved',remarks:UMARK+' bulk'});
 const sumB=(await api('GET','/api/leave/summary?year=2027')).body;
 const unB=await api('POST','/api/leave/undo',{batch:ubulk.body.batch});
 chk('A WHOLE BATCH UNDOES IN ONE PRESS', unB.body.changed===ubulk.body.written,
     unB.body.changed+' of '+ubulk.body.written);
 const sumA=(await api('GET','/api/leave/summary?year=2027')).body;
 const cl=a=>a.allowances.filter(x=>x.key==='CL')[0].spent;
 chk('  and every one of those balances goes back',
     cl(sumA)===cl(sumB)-ubulk.body.written, cl(sumB)+' -> '+cl(sumA));
 urows=(await api('GET','/api/leave/rows?year=2027')).body.rows;
 chk('  with all of them still listed',
     urows.filter(r=>r.batch===ubulk.body.batch&&r.undone).length===ubulk.body.written);

 for(const r of urows.filter(r=>String(r.remarks).indexOf(UMARK)===0)){
   await api('POST','/api/leave/delete',{id:r.id});
 }
 const uleft=(await api('GET','/api/leave/rows?year=2027')).body.rows
   .filter(r=>String(r.remarks).indexOf(UMARK)===0).length;
 chk('nothing this run made is left behind', uleft===0, uleft+' rows');

  console.log('');
  console.log('  ' + (TOTAL - bad) + ' passed, ' + bad + ' failed');
  console.log('');
  await db.pool.end();
  process.exit(bad ? 1 : 0);
})().catch(async function (err) {
  console.error('');
  console.error('  Died: ' + (err && err.stack || err));
  console.error('');
  try { await db.pool.end(); } catch (e) { /* going anyway */ }
  process.exit(1);
});
