/**
 * signup-test.js - the door: who may open it, and who may walk through.
 * ===========================================================================
 *
 * NEEDS A RUNNING SERVER AND DATABASE.
 *
 *     terminal 3:   npm start
 *     terminal 2:   node signup-test.js
 *
 * ---------------------------------------------------------------------------
 * WHAT IS UNDER TEST
 * ---------------------------------------------------------------------------
 *
 * Three endpoints, two of which have no token on them at all:
 *
 *   GET  /api/signups   anybody, because the sign-in card asks before
 *                       anybody has signed in
 *   POST /api/signups   MASTER only
 *   POST /api/signup    anybody, because the person has no login yet
 *
 * An endpoint that creates accounts and accepts no token is the one worth
 * being thorough about, so most of this file is the list of things it has
 * to refuse: a closed door, an ID that already has a login, an ID that is
 * not in the directory, a claim to be an admin, and more than the hourly
 * cap. Each is checked on its own, because an endpoint that refuses for
 * the wrong reason is one that will let the right thing through after the
 * next edit.
 *
 * ---------------------------------------------------------------------------
 * IT PUTS THE SWITCH BACK
 * ---------------------------------------------------------------------------
 *
 * app_setting is one row shared by everything, not a fixture: a run that
 * left sign-ups open would leave the real door open. The value is read
 * before anything happens and written back at the end, including when a
 * check fails, and the last check confirms it went back.
 *
 * Every employee ID is in the reserved 2099xxxx block and everybody it
 * invents is called "Signup Test NNN"; the sweep matches on that name, so
 * it cannot leave a stranger in the directory the way help-ui-test did.
 */

require('dotenv').config();

const http = require('http');
const { Client } = require('pg');
const auth = require('./auth');
const signup = require('./signup');
const write = require('./messenger-write');

const PORT = Number(process.env.PORT || 3000);

const RUN = String(Math.floor(Math.random() * 90) + 10);
const id = function (n) {
  return '2099' + RUN + String(n).padStart(2, '0');
};

const MASTER = id(1);
const ADMIN  = id(2);
const VIEWER = id(3);
const FRESH  = id(4);    // on the roster, no login - the one who signs up
const TAKEN  = id(5);    // on the roster AND has a login already
const OFFSITE = id(6);   // NOT on the roster - must be refused
const SPARE  = id(7);    // the password-length boundary
const CAPPED = id(8);    // the hourly cap

const NAME = 'Signup Test ';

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


async function main() {
  const db = new Client({
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER, password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || 'tvl_eas'
  });
  await db.connect();

  /*
    THE SWITCH AS IT WAS, read first and restored last. This is shared
    state, not a fixture.
  */
  const wasRow = await db.query(
    "SELECT value FROM app_setting WHERE key = 'signups'");
  const was = wasRow.rows.length ? wasRow.rows[0].value : null;

  async function restoreSwitch() {
    if (was === null) {
      await db.query("DELETE FROM app_setting WHERE key = 'signups'");
    } else {
      await db.query(
        `INSERT INTO app_setting (key, value, changed_by)
         VALUES ('signups', $1, 'signup-test')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [was]);
    }
  }

  const ours = [MASTER, ADMIN, VIEWER, FRESH, TAKEN, OFFSITE, SPARE, CAPPED];

  /*
    MATCHED ON THE NAME IT GIVES, not on a list of ids kept by hand.
    help-ui-test kept both and they drifted, which put a fixture person
    into a real directory. One source, and it is what the fixture writes.
  */
  async function sweep() {
    await db.query(
      `DELETE FROM account WHERE employee_id IN
         (SELECT employee_id FROM team WHERE full_name LIKE $1)`, [NAME + '%']);
    await db.query('DELETE FROM team WHERE full_name LIKE $1', [NAME + '%']);
    /*
      AND THE LOG ROWS, which nothing else removes.

      auth_log has no foreign key to team - deliberately, so a sign-in
      record survives the account being deleted [db/18-accounts.sql] - so
      deleting the people does not take their log rows with them. The ids
      here are four digits of randomness, which repeats: two runs that
      happen to draw the same number both write "closed by 20999501", and
      a check counting exactly one of them fails on the second. It did.

      Matched the same way as everything else: the ids this run owns, plus
      the switch rows, which are written against '-' and can only be
      recognised by the master named in them.
    */
    await db.query('DELETE FROM auth_log WHERE employee_id = ANY($1)', [ours]);
    await db.query(
      "DELETE FROM auth_log WHERE event = 'SIGNUPS' AND detail LIKE $1",
      ['%by ' + MASTER]);
  }
  await sweep();

  const noLogin = 'scrypt$65536$8$1$00$00';
  // On the roster. OFFSITE is deliberately left out of this list.
  for (const [who, role] of [[MASTER, 'MASTER'], [ADMIN, 'ADMIN'],
                             [VIEWER, 'USER'], [TAKEN, 'USER']]) {
    await db.query('INSERT INTO team (employee_id, full_name) VALUES ($1,$2)',
                   [who, NAME + who.slice(-3)]);
    await db.query(
      `INSERT INTO account (employee_id, password_hash, role, must_change)
       VALUES ($1,$2,$3,false)`, [who, noLogin, role]);
  }
  // On the roster with NO account - the people a sign-up is actually for.
  for (const who of [FRESH, SPARE, CAPPED]) {
    await db.query('INSERT INTO team (employee_id, full_name) VALUES ($1,$2)',
                   [who, NAME + who.slice(-3)]);
  }

  const tMaster = auth.signToken(MASTER, 'MASTER');
  const tAdmin  = auth.signToken(ADMIN,  'ADMIN');
  const tViewer = auth.signToken(VIEWER, 'USER');

  const open = async function (want) {
    await db.query(
      `INSERT INTO app_setting (key, value, changed_by)
       VALUES ('signups', $1, 'signup-test')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [want ? 'OPEN' : 'CLOSED']);
  };

  let r;
  try {
    // =====================================================================
    console.log('');
    console.log('  Reading the switch');
    // =====================================================================
    await open(false);
    r = await call('GET', '/api/signups', null);
    check('ANYBODY MAY ASK, with no token at all',
          r.code === 200 && r.body.ok === true,
          'got ' + r.code + ' - the sign-in card asks before anybody is in');
    check('and it says closed when it is closed', r.body.open === false,
          JSON.stringify(r.body));

    await open(true);
    r = await call('GET', '/api/signups', null);
    check('and open when it is open', r.body.open === true,
          JSON.stringify(r.body));

    check('AND IT ANSWERS NOTHING ELSE - no counts, no names, no roles',
          Object.keys(r.body).sort().join(',') === 'ok,open',
          JSON.stringify(Object.keys(r.body)));

    // =====================================================================
    console.log('');
    console.log('  Changing it is MASTER only');
    // =====================================================================
    r = await call('POST', '/api/signups', null, { open: false });
    check('a stranger cannot close it', r.code === 401, 'got ' + r.code);

    r = await call('POST', '/api/signups', tViewer, { open: false });
    check('nor can a viewer', r.code === 403, 'got ' + r.code);

    r = await call('POST', '/api/signups', tAdmin, { open: false });
    check('NOR CAN AN ADMIN - this is not about rank, it is about who may ' +
          'exist here',
          r.code === 403, 'got ' + r.code);

    check('and after all that it is still open',
          (await call('GET', '/api/signups', null)).body.open === true);

    r = await call('POST', '/api/signups', tMaster, { open: false });
    check('a master can', r.code === 200 && r.body.open === false,
          JSON.stringify(r.body));
    check('and it stuck',
          (await call('GET', '/api/signups', null)).body.open === false);
    check('AND IT IS IN THE SIGN-IN LOG, so who opened the door is answerable',
          (await db.query(
            "SELECT count(*)::int AS n FROM auth_log" +
            " WHERE event = 'SIGNUPS' AND detail LIKE $1",
            ['closed by ' + MASTER])).rows[0].n === 1);
    /*
      AND THE ROW ITSELF SAYS WHO LAST TOUCHED IT.

      The log is the history; these two columns are the current state, and
      they are the reason app_setting has them at all - a script property
      could answer neither. Checked separately from the log because they
      are written by different code: an ON CONFLICT that updated the value
      and left changed_by behind would pass every other check in this file
      while quietly attributing every future change to whoever made the
      row. The sweep found exactly that.
    */
    const stamp = (await db.query(
      "SELECT changed_by, changed_at FROM app_setting WHERE key = 'signups'"
    )).rows[0];
    check('and the switch itself records who last moved it',
          stamp && String(stamp.changed_by) === MASTER,
          stamp && String(stamp.changed_by));
    check('and when, recently rather than whenever the row was first made',
          stamp && (Date.now() - new Date(stamp.changed_at).getTime()) < 60000,
          stamp && String(stamp.changed_at));

    r = await call('POST', '/api/signups', tMaster, { open: true });
    check('and back open again', r.body.open === true);

    // =====================================================================
    console.log('');
    console.log('  Signing up: what is refused');
    // =====================================================================
    const tryOne = function (body) {
      return call('POST', '/api/signup', null, body);
    };
    const good = { employee_id: FRESH, full_name: 'Signup Test 004',
                   email: '', password: 'chosen-by-me' };

    await open(false);
    r = await tryOne(good);
    check('A CLOSED DOOR REFUSES, and says what to do instead',
          r.body.ok === false && /closed/i.test(String(r.body.message)),
          r.body.message);
    check('and nothing was written',
          (await db.query('SELECT 1 FROM account WHERE employee_id = $1',
                          [FRESH])).rows.length === 0);
    await open(true);

    r = await tryOne(Object.assign({}, good, { employee_id: 'abc123' }));
    check('an employee ID with letters in it is refused',
          r.body.ok === false && /digits only/i.test(String(r.body.message)),
          r.body.message);

    r = await tryOne(Object.assign({}, good, { employee_id: '12' }));
    check('and one too short', r.body.ok === false &&
          /does not look right/i.test(String(r.body.message)), r.body.message);

    r = await tryOne(Object.assign({}, good, { employee_id: '1234567890123' }));
    check('and one too long', r.body.ok === false &&
          /does not look right/i.test(String(r.body.message)), r.body.message);

    r = await tryOne(Object.assign({}, good, { full_name: '   ' }));
    check('no name is refused - it is what their messages are signed with',
          r.body.ok === false && /your name/i.test(String(r.body.message)),
          r.body.message);

    r = await tryOne(Object.assign({}, good, { email: 'not-an-address' }));
    check('a mangled email is refused rather than stored',
          r.body.ok === false && /email address/i.test(String(r.body.message)),
          r.body.message);

    /*
      MIN_PASSWORD AND NOT THE NUMBER SIX. The message is built from the
      constant, so writing six here would make this check start failing on
      the day somebody raises the minimum - which is the one day it should
      pass without being touched.
    */
    const min = require('./accounts').MIN_PASSWORD;
    r = await tryOne(Object.assign({}, good,
                                   { password: 'x'.repeat(min - 1) }));
    check('a password one character under the minimum is refused',
          r.body.ok === false &&
          new RegExp('at least ' + min + ' characters').test(
            String(r.body.message)),
          r.body.message);
    check('AND ONE OF EXACTLY THE MINIMUM IS NOT - the boundary, not a ' +
          'number either side of it',
          (await tryOne(Object.assign({}, good, {
            employee_id: SPARE, full_name: 'Signup Test 007',
            password: 'x'.repeat(min) }))).body.ok === true);

    r = await tryOne(Object.assign({}, good, { employee_id: TAKEN,
                                               full_name: 'Signup Test 005' }));
    check('AN ID THAT ALREADY HAS A LOGIN CANNOT BE TAKEN OVER',
          r.body.ok === false && /already a login/i.test(String(r.body.message)),
          r.body.message);

    r = await tryOne(Object.assign({}, good, { employee_id: OFFSITE,
                                               full_name: 'Signup Test 006' }));
    check('AND NEITHER CAN AN ID THAT IS NOT IN THE EAS DIRECTORY',
          r.body.ok === false && /directory/i.test(String(r.body.message)),
          r.body.message);
    check('which is the check that makes opening the door safe at all',
          (await db.query('SELECT 1 FROM account WHERE employee_id = $1',
                          [OFFSITE])).rows.length === 0);

    // =====================================================================
    console.log('');
    console.log('  Signing up: what works');
    // =====================================================================
    r = await tryOne(good);
    check('somebody on the roster with no login gets one',
          r.body.ok === true, JSON.stringify(r.body).slice(0, 160));
    check('and a token to go with it, so they are not asked to sign in twice',
          typeof r.body.token === 'string' && r.body.token.length > 20);

    const made = (await db.query(
      'SELECT role, must_change, full_name, email, note FROM account' +
      ' WHERE employee_id = $1', [FRESH])).rows[0];
    check('THEY ARE A VIEWER - admin is granted afterwards, never claimed ' +
          'on the way in',
          made && made.role === 'USER', made && made.role);
    check('and are not sent straight into the change-password card, because ' +
          'they chose this password a second ago',
          made && made.must_change === false, String(made && made.must_change));
    check('their name is on the account', made && made.full_name === 'Signup Test 004',
          made && made.full_name);
    check('and the row says how it came about',
          made && /own login/.test(String(made.note)), made && made.note);
    check('AND THE SIGN-IN LOG HAS IT',
          (await db.query(
            "SELECT count(*)::int AS n FROM auth_log" +
            " WHERE employee_id = $1 AND event = 'SIGNUP'",
            [FRESH])).rows[0].n === 1);

    const tNew = r.body.token;
    const mine = await call('GET', '/api/me', tNew);
    check('the token they were handed actually opens the system',
          mine.code === 200 && mine.body.ok === true,
          'got ' + mine.code);

    /*
      THE PASSWORD HAS TO WORK TOMORROW TOO. The token proves the sign-up
      answered; only a real sign-in proves what was stored is a hash of
      what they typed.
    */
    const back = await call('POST', '/api/login', null,
                            { employee_id: FRESH, password: 'chosen-by-me' });
    check('AND THE PASSWORD THEY CHOSE SIGNS THEM IN AFTERWARDS',
          back.code === 200 && back.body.ok === true,
          'got ' + back.code + ' ' + JSON.stringify(back.body).slice(0, 120));

    const wrong = await call('POST', '/api/login', null,
                             { employee_id: FRESH, password: 'chosen-by-ME' });
    check('and the wrong one does not', wrong.code === 401, 'got ' + wrong.code);

    r = await tryOne(good);
    check('signing up twice with the same ID is refused the second time',
          r.body.ok === false && /already a login/i.test(String(r.body.message)),
          r.body.message);

    // =====================================================================
    console.log('');
    console.log('  The hourly cap');
    // =====================================================================
    /*
      DRIVEN THROUGH THE MODULE, NOT THE ENDPOINT. The bucket lives in the
      SERVER's process; this is a different process, so filling it from
      here through HTTP would need twenty-five real accounts and would
      leave the server's allowance spent for an hour afterwards - which is
      how messenger-write-test ends up failing when it is run twice.
    */
    write.bucketReset();
    const left = [];
    for (let i = 0; i < signup.SIGNUPS_PER_HOUR; i++) {
      left.push(write.bucketTake(signup.SIGNUP_BUCKET, signup.SIGNUPS_PER_HOUR));
    }
    check('the cap allows exactly ' + signup.SIGNUPS_PER_HOUR + ' in an hour',
          left.every(Boolean) && left.length === signup.SIGNUPS_PER_HOUR);
    check('and the next one is refused',
          write.bucketTake(signup.SIGNUP_BUCKET, signup.SIGNUPS_PER_HOUR) === false);

    /*
      AND SIGNING UP ACTUALLY SPENDS IT.

      The two checks above test the bucket. They do NOT test that
      createAccount asks it anything - and the sweep proved it: deleting
      the cap check from signup.js left both of them passing, because
      they call the bucket themselves.

      So this calls createAccount, with the bucket already full. In
      process rather than over HTTP, deliberately: the Map lives in
      whichever process holds it, so driving this through the endpoint
      would fill the SERVER's allowance for an hour and leave the next
      run of this file failing on a cap it set itself - which is the trap
      messenger-write-test falls into.
    */
    const capped = await signup.createAccount(
      CAPPED, 'Signup Test 008', '', 'chosen-by-me');
    check('AND A SIGN-UP IS REFUSED ONCE THE CAP IS FULL',
          capped.ok === false && /Too many/i.test(String(capped.message)),
          JSON.stringify(capped).slice(0, 140));
    check('and nothing was written for them',
          (await db.query('SELECT 1 FROM account WHERE employee_id = $1',
                          [CAPPED])).rows.length === 0);

    /*
      THE SAME CALL AGAIN WITH THE CAP CLEARED. Without this the check
      above passes for any reason at all - a typo in the id, a name that
      fails cleanName - and would go on passing if the cap were removed
      and something else happened to refuse them.
    */
    write.bucketReset();
    const after = await signup.createAccount(
      CAPPED, 'Signup Test 008', '', 'chosen-by-me');
    check('and the identical call succeeds once the hour is clear, so it ' +
          'was the cap that stopped it and nothing else',
          after.ok === true, JSON.stringify(after).slice(0, 140));
    write.bucketReset();

    // =====================================================================
    console.log('');
    console.log('  Closing up');
    // =====================================================================
  } finally {
    /*
      IN A finally, so a failed check above still puts the shared switch
      back. Without this a run that died in the middle would leave the
      real door open.
    */
    await restoreSwitch();
    await sweep();
  }

  const after = await db.query(
    "SELECT value FROM app_setting WHERE key = 'signups'");
  check('THE SWITCH IS BACK AS IT WAS, because it is not a fixture',
        (after.rows.length ? after.rows[0].value : null) === was,
        'was ' + was + ', now ' +
        (after.rows.length ? after.rows[0].value : null));
  check('and nobody this file invented is left in the directory',
        (await db.query(
          'SELECT count(*)::int AS n FROM team WHERE full_name LIKE $1',
          [NAME + '%'])).rows[0].n === 0);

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
