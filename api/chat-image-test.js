/**
 * chat-image-test.js - screenshots on a message: storing them, and who may see them.
 * ===========================================================================
 *
 * NEEDS A RUNNING SERVER AND DATABASE.
 *
 *     terminal 3:   npm start
 *     terminal 2:   node chat-image-test.js
 *
 * ---------------------------------------------------------------------------
 * WHAT IS ACTUALLY UNDER TEST
 * ---------------------------------------------------------------------------
 *
 * Most of this file is about the permission check, because that is what
 * getChatImage was for [Messenger.gs:565]:
 *
 *     "A file id is not a permission: anybody signed in could otherwise
 *      read every screenshot in the folder by guessing ids."
 *
 * A store that keeps bytes safely and hands them to the wrong person is
 * worse than no store, so every way of asking for somebody else's picture
 * gets its own check: a colleague with a valid token, a real file id
 * paired with a different message, an unverified thread, an id that does
 * not exist. Three of those would be let through by an endpoint that
 * checked only "are you signed in", which is the mistake being guarded
 * against.
 *
 * The rest covers what prepareChatImages keeps and drops, and that the
 * bytes come back byte-identical - a picture that arrives corrupted is
 * a picture that was not stored, however green the other checks are.
 *
 * ---------------------------------------------------------------------------
 * IT CREATES ITS OWN PEOPLE AND CLEARS UP AFTER ITSELF
 * ---------------------------------------------------------------------------
 *
 * Every employee ID is in the reserved 2099xxxx block, everybody is called
 * "Image Test NNN", and the sweep matches on that name rather than on ids,
 * which change every run - so a run that dies half way does not poison the next
 * one. Nothing it writes touches a real conversation, and it counts only
 * its own rows: the suites that counted the whole database instead are the
 * reason that sentence is here.
 */

require('dotenv').config();

const http = require('http');
const { Client } = require('pg');
const auth = require('./auth');
const write = require('./messenger-write');

const PORT = Number(process.env.PORT || 3000);

/*
  FRESH IDS EVERY RUN. The send cap is five messages per person per hour
  and the buckets live in the server's process, which keeps running
  between runs - fixed ids would make this suite work once an hour.
*/
const RUN = String(Math.floor(Math.random() * 90) + 10);
const id = function (n) {
  return '2099' + RUN + String(n).padStart(2, '0');
};

const OWNER   = id(1);   // sends the screenshots
const OTHER   = id(2);   // a colleague who must not see them
const ADMIN   = id(3);
const MASTER  = id(4);
const UNVER   = id(5);   // owns a thread that was never verified

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '   ' + detail : '')); }
}

function call(method, path, token, body) {
  return new Promise(function (resolve, reject) {
    const data = body === undefined ? null : JSON.stringify(body);
    const headers = {};
    if (data) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(data);
    }
    if (token) headers.Authorization = 'Bearer ' + token;
    const req = http.request(
      { host: 'localhost', port: PORT, path: path, method: method,
        headers: headers },
      function (res) {
        let buf = '';
        res.on('data', function (c) { buf += c; });
        res.on('end', function () {
          let parsed = {};
          try { parsed = JSON.parse(buf || '{}'); }
          catch (e) { parsed = { raw: buf.slice(0, 200) }; }
          resolve({ code: res.statusCode, body: parsed });
        });
      });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}


/*
  A REAL PNG, not a string pretending to be one. One pixel, 70 bytes, and
  the bytes are checked coming back out - so a store that mangled them
  would be caught, which a placeholder like 'aaaa' would not reveal.
*/
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmM' +
  'IQAAAABJRU5ErkJggg==', 'base64');

/** A picture of a given size, so the cap can be tested at the boundary. */
function imageOf(bytes) {
  const buf = Buffer.alloc(bytes);
  PNG.copy(buf, 0, 0, Math.min(PNG.length, bytes));
  return buf;
}

function attach(buf, name, mime) {
  return { name: name || 'shot.png', mime: mime || 'image/png',
           data: buf.toString('base64') };
}


async function main() {
  const db = new Client({
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER, password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || 'tvl_eas'
  });
  await db.connect();

  const ours = [OWNER, OTHER, ADMIN, MASTER, UNVER];

  async function wipe() {
    await db.query(
      `DELETE FROM msg_thread WHERE person IN (
         SELECT employee_id FROM team WHERE full_name LIKE 'Image Test %')`);
    await db.query('DELETE FROM msg_thread WHERE person = ANY($1)', [ours]);
    await db.query("DELETE FROM team WHERE full_name LIKE 'Image Test %'");
  }
  await wipe();

  const noLogin = 'scrypt$65536$8$1$00$00';
  for (const [who, role] of [[OWNER, 'USER'], [OTHER, 'USER'],
                             [ADMIN, 'ADMIN'], [MASTER, 'MASTER'],
                             [UNVER, 'USER']]) {
    await db.query('INSERT INTO team (employee_id, full_name) VALUES ($1,$2)',
                   [who, 'Image Test ' + who.slice(-3)]);
    await db.query(
      `INSERT INTO account (employee_id, password_hash, role, must_change)
       VALUES ($1,$2,$3,false)`, [who, noLogin, role]);
  }

  const tOwner  = auth.signToken(OWNER,  'USER');
  const tOther  = auth.signToken(OTHER,  'USER');
  const tAdmin  = auth.signToken(ADMIN,  'ADMIN');
  const tMaster = auth.signToken(MASTER, 'MASTER');
  const tUnver  = auth.signToken(UNVER,  'USER');

  const imagesOn = async function (messageId) {
    return (await db.query(
      'SELECT * FROM chat_image WHERE message_id = $1 ORDER BY file_id',
      [messageId])).rows;
  };

  // =======================================================================
  console.log('');
  console.log('  What prepareChatImages keeps');
  // =======================================================================
  /*
    THE SORTING IS TESTED WITHOUT THE DATABASE, because what goes in and
    what is refused is a decision the function makes on its own. Driving
    it through the endpoint would test it too, but each case would cost a
    message against the sender's hourly cap, and five senders to test
    five refusals is a worse test than one direct call each.
  */
  check('an image is kept, with its name, type and size',
        (function () {
          const got = write.prepareChatImages([attach(PNG, 'screen.png')]);
          return got.length === 1 && got[0].name === 'screen.png' &&
                 got[0].mime === 'image/png' && got[0].size === PNG.length &&
                 Buffer.isBuffer(got[0].bytes);
        })());

  check('and it is given an id nobody could guess from the picture',
        (function () {
          const a = write.prepareChatImages([attach(PNG)])[0];
          const b = write.prepareChatImages([attach(PNG)])[0];
          return a.id !== b.id && a.id.length > 20;
        })(),
        'the same screenshot sent twice must not share an id');

  check('ANYTHING THAT IS NOT AN IMAGE IS DROPPED',
        write.prepareChatImages([
          { name: 'notes.pdf', mime: 'application/pdf',
            data: PNG.toString('base64') }]).length === 0,
        'an accept attribute on a file input is a hint, not a guarantee');

  check('and so is one with no data at all',
        write.prepareChatImages([
          { name: 'x.png', mime: 'image/png', data: '' }]).length === 0);

  /*
    base64 THAT IS NOT base64 does not throw in Node the way
    Utilities.base64Decode does - it decodes to rubbish. Without the
    re-encode check this would be stored, and the failure would surface
    later as a broken picture in a conversation rather than now as
    "could not be attached".
  */
  check('CORRUPT base64 IS CAUGHT HERE, not stored and broken later',
        write.prepareChatImages([
          { name: 'x.png', mime: 'image/png',
            data: 'not base64 at all!!' }]).length === 0);

  check('three megabytes is allowed',
        write.prepareChatImages(
          [attach(imageOf(3 * 1024 * 1024))]).length === 1);
  check('AND ONE BYTE MORE IS NOT',
        write.prepareChatImages(
          [attach(imageOf(3 * 1024 * 1024 + 1))]).length === 0,
        'the boundary, not a number either side of it');

  check('three images go',
        write.prepareChatImages([attach(PNG), attach(PNG),
                                 attach(PNG)]).length === 3);
  check('AND A FOURTH DOES NOT',
        write.prepareChatImages([attach(PNG), attach(PNG), attach(PNG),
                                 attach(PNG), attach(PNG)]).length === 3);

  check('one bad image does not stop the good ones',
        write.prepareChatImages([
          attach(PNG, 'good1.png'),
          { name: 'bad.pdf', mime: 'application/pdf', data: 'x' },
          attach(PNG, 'good2.png')]).length === 2,
        'losing an attachment is a nuisance; losing the line is not');

  check('THE INDEX CARRIES NO BYTES',
        (function () {
          const kept = write.prepareChatImages([attach(PNG)]);
          const index = write.chatImageIndex(kept);
          return index.length === 1 && index[0].bytes === undefined &&
                 index[0].id === kept[0].id && index[0].size === PNG.length;
        })(),
        'otherwise every message in a thread carries its pictures again');

  // =======================================================================
  console.log('');
  console.log('  Sending one');
  // =======================================================================
  let r = await call('POST', '/api/messages/send', tOwner, {
    topic: 'Screenshot of the error',
    text: 'It looks like this.',
    images: [attach(PNG, 'error.png'), attach(PNG, 'second.png')]
  });
  check('a message with two screenshots is accepted',
        r.code === 200 && r.body.ok === true, JSON.stringify(r.body));
  const sentId = r.body.id;
  const threadId = r.body.threadId;

  check('and nothing is reported lost',
        !/could not be attached/.test(String(r.body.message)), r.body.message);

  const stored = await imagesOn(sentId);
  check('BOTH ARE IN THE DATABASE', stored.length === 2,
        'found ' + stored.length);
  check('and the bytes are the bytes, not something re-encoded',
        stored.length === 2 && Buffer.compare(stored[0].bytes, PNG) === 0,
        'a picture that comes back corrupt was not stored');

  /*
    A SCREENSHOT THE SIZE OF A REAL SCREENSHOT.

    express.json() defaults to 100KB, and until server.js was given a
    bigger parser for this route the whole feature was unreachable:
    anything over about seventy-five kilobytes - which is every real
    screenshot; a phone takes two megabytes - was refused by the parser
    with a bare 413 before prepareChatImages ran. So the careful "could
    not be attached" wording never happened and the sender saw a raw
    error. Every check above would have passed throughout, because they
    all send pictures of seventy bytes.

    Two megabytes here rather than the full three: three images of three
    megabytes is the ceiling and this proves the parser is far past the
    default, without making the suite push twelve megabytes through
    localhost on every run.
  */
  const big = imageOf(2 * 1024 * 1024);
  let rBig = await call('POST', '/api/messages/send', tOwner, {
    thread_id: threadId, text: 'The full screen.',
    images: [attach(big, 'fullscreen.png')]
  });
  check('A TWO MEGABYTE SCREENSHOT GETS THROUGH THE BODY PARSER',
        rBig.code === 200 && rBig.body.ok === true,
        'got ' + rBig.code + ' - 413 here means express.json() is still ' +
        'on its 100KB default for this route');
  const bigRows = await imagesOn(rBig.body.id);
  check('and the stored picture is the size that was sent',
        bigRows.length === 1 && bigRows[0].size === big.length,
        bigRows.length ? String(bigRows[0].size) + ' of ' + big.length
                       : 'nothing stored');

  r = await call('GET', '/api/messages/mine', tOwner);
  const mine = (r.body.threads || []).filter(function (t) {
    return t.id === threadId || t.threadId === threadId;
  })[0];
  const line = mine && (mine.messages || []).filter(function (m) {
    return m.id === sentId;
  })[0];
  check('the conversation lists them on the line',
        Boolean(line) && (line.files || []).length === 2,
        JSON.stringify(line && line.files));
  check('AND SENDS NO BYTES WHILE DOING IT',
        Boolean(line) && (line.files || []).every(function (f) {
          return f.bytes === undefined && f.data === undefined;
        }),
        'the thread view must not carry the pictures it has not been asked for');

  /*
    THE ONE CALLED error.png, PICKED BY NAME AND NOT BY POSITION.

    chat_image is read back ordered by file_id, and the ids are random by
    design - so stored[0] is whichever of the two screenshots happened to
    sort first, and the name check below passed or failed depending on
    which. It took a second run of the mutation sweep to show it, because
    a test that is right half the time looks right the first time.
  */
  const named = stored.filter(function (s) { return s.name === 'error.png'; });
  check('and each is stored under the name it was sent with',
        named.length === 1,
        stored.map(function (s) { return s.name; }).join(','));
  const fileId = named[0].file_id;

  // =======================================================================
  console.log('');
  console.log('  Who may open it');
  // =======================================================================
  const ask = function (token, message, file) {
    return call('GET', '/api/chat/image?message=' +
                encodeURIComponent(message) + '&file=' +
                encodeURIComponent(file), token);
  };

  r = await ask(tOwner, sentId, fileId);
  check('THE PERSON WHOSE CONVERSATION IT IS CAN OPEN IT',
        r.code === 200 && r.body.ok === true, JSON.stringify(r.body).slice(0, 120));
  check('and gets it back byte for byte',
        r.body.ok === true &&
        Buffer.compare(
          Buffer.from(String(r.body.uri).split(',')[1] || '', 'base64'),
          PNG) === 0);
  check('with the right content type in front of it',
        String(r.body.uri || '').indexOf('data:image/png;base64,') === 0,
        String(r.body.uri || '').slice(0, 30));
  check('and its name, so it can be saved as something',
        r.body.name === 'error.png', r.body.name);

  r = await ask(tAdmin, sentId, fileId);
  check('an admin can, because answering a query means seeing the evidence',
        r.code === 200 && r.body.ok === true, JSON.stringify(r.body).slice(0, 120));

  r = await ask(tMaster, sentId, fileId);
  check('and so can a master', r.code === 200 && r.body.ok === true);

  r = await ask(tOther, sentId, fileId);
  check('A COLLEAGUE SIGNED IN WITH A PERFECTLY GOOD TOKEN CANNOT',
        r.code === 404 && r.body.ok === false,
        'got ' + r.code + ' ' + JSON.stringify(r.body).slice(0, 120));
  check('and is told it is not theirs, not that it is missing',
        /not yours/.test(String(r.body.message)), r.body.message);

  r = await ask(null, sentId, fileId);
  check('and a stranger with no token at all gets nowhere',
        r.code === 401, 'got ' + r.code);

  // =======================================================================
  console.log('');
  console.log('  The id is not the permission');
  // =======================================================================
  /*
    THE CHECK THIS ENDPOINT EXISTS FOR. A real file id, a real message
    the asker is allowed to read - but the image is not on that message.
    An endpoint that looked up the image and then checked only the
    asker's access to the MESSAGE would hand it over.
  */
  r = await call('POST', '/api/messages/send', tOwner, {
    thread_id: threadId, text: 'A second line, with nothing attached.'
  });
  check('the owner sends a second line with no screenshot', r.body.ok === true,
        r.body.message);
  const plainId = r.body.id;

  r = await ask(tOwner, plainId, fileId);
  check('A REAL IMAGE ID ON THE WRONG MESSAGE IS REFUSED',
        r.code === 404 && r.body.ok === false,
        'even for the person who owns both - the pairing is the check');
  check('and says so plainly',
        /not on that message/.test(String(r.body.message)), r.body.message);

  r = await ask(tOwner, sentId, 'CI-NO-SUCH-IMAGE-0000');
  check('an invented file id is refused',
        r.code === 404 && r.body.ok === false, JSON.stringify(r.body));

  r = await ask(tOwner, 'M-NO-SUCH-MESSAGE', fileId);
  check('and so is an invented message id',
        r.code === 404 && r.body.ok === false);

  /*
    ASKING FOR NOTHING, pinned to its own wording.

    Refusing it is not in question - an empty message id matches no row,
    so the join refuses it either way. What this holds in place is the
    guard that refuses it WITHOUT asking the database, and the sentence
    the original uses for it ['No image asked for.', Messenger.gs:572].
    Checking only the 404 left the guard free to be deleted with every
    check still green, which the sweep duly demonstrated.
  */
  r = await ask(tOwner, '', fileId);
  check('and asking for nothing is refused rather than guessed at',
        r.code === 404 && r.body.ok === false &&
        /No image asked for/.test(String(r.body.message)),
        r.body.message);

  // =======================================================================
  console.log('');
  console.log('  An unverified conversation');
  // =======================================================================
  /*
    A thread started from the sign-in page records what somebody TYPED,
    not who they are. The original requires verified === YES as well as
    the id matching, and messenger-read.js explains at length why loosening
    that would let a stranger put words in a colleague's panel. The same
    rule has to hold for the pictures on it, or the loophole is simply
    moved to the attachment.
  */
  await db.query(
    `INSERT INTO msg_thread (thread_id, person, verified, topic, started,
                             last_message_at)
     VALUES ('TEST-IMG-UNVER', $1, false, 'Typed at the door', now(), now())`,
    [UNVER]);
  await db.query(
    `INSERT INTO msg_line (message_id, thread_id, at, side, author, body)
     VALUES ('TEST-IMG-UNVER-M1', 'TEST-IMG-UNVER', now(), 'USER', $1, 'Look')`,
    [UNVER]);
  await db.query(
    `INSERT INTO chat_image (file_id, message_id, name, mime, bytes, size)
     VALUES ('TEST-IMG-UNVER-F1', 'TEST-IMG-UNVER-M1', 'door.png',
             'image/png', $1, $2)`, [PNG, PNG.length]);

  r = await ask(tUnver, 'TEST-IMG-UNVER-M1', 'TEST-IMG-UNVER-F1');
  check('AN UNVERIFIED THREAD HANDS NOTHING OVER, even to the id on it',
        r.code === 404 && r.body.ok === false,
        'got ' + r.code + ' ' + JSON.stringify(r.body).slice(0, 120));

  r = await ask(tAdmin, 'TEST-IMG-UNVER-M1', 'TEST-IMG-UNVER-F1');
  check('though an admin can still see it, which is how it gets answered',
        r.code === 200 && r.body.ok === true);

  // =======================================================================
  console.log('');
  console.log('  When the conversation goes');
  // =======================================================================
  const before = (await db.query(
    'SELECT count(*)::int AS n FROM chat_image WHERE message_id = $1',
    [sentId])).rows[0].n;
  check('the screenshots are there to begin with', before === 2,
        String(before));

  await db.query('DELETE FROM msg_thread WHERE thread_id = $1', [threadId]);
  const after = (await db.query(
    'SELECT count(*)::int AS n FROM chat_image WHERE message_id = $1',
    [sentId])).rows[0].n;
  check('DELETING THE CONVERSATION TAKES ITS PICTURES WITH IT', after === 0,
        'found ' + after + ' - a screenshot outliving the conversation it ' +
        'was attached to is a leak with no way to find it');

  // =======================================================================
  await wipe();
  const left = (await db.query(
    `SELECT count(*)::int AS n FROM chat_image
      WHERE file_id LIKE 'TEST-IMG-%'`)).rows[0].n;
  check('nothing this file stored is left behind', left === 0, String(left));

  await db.end();

  console.log('');
  console.log('  ' + pass + ' passed, ' + fail + ' failed');
  console.log('');
  process.exit(fail ? 1 : 0);
}


main().catch(function (err) {
  console.error('');
  console.error('  Died: ' + (err && err.stack || err));
  console.error('');
  process.exit(1);
});
