/**
 * tick-test.js - the tick endpoint, including the race that loses marks.
 * ===========================================================================
 *
 * NEEDS A RUNNING SERVER AND DATABASE, which is why it is not part of
 * `npm test` - that suite is pure arithmetic and must stay runnable with
 * nothing switched on.
 *
 *     terminal 1:   npm start
 *     terminal 2:   node tick-test.js
 *
 * IT TOUCHES NOTHING OF ANYBODY'S. It used to take a real objective and a
 * real milestone and clear their log before each check, which on the machine
 * that keeps the record is six months of somebody's work. It makes its own
 * now, 'ZZT-...', and takes them away again at the end.
 *
 * WHY THE CONCURRENCY CASE IS HERE AT ALL
 *
 * Because the port had the bug, and nothing else would have found it.
 *
 * Objective.gs takes a script-wide lock around find-the-row-then-write-it,
 * and says why: "the page now sends ticks concurrently on purpose -
 * pressing five days in a row fires five calls without waiting. Two of
 * those landing together both find no row and both append one ... That is
 * how a month of recording disappears."
 *
 * The first port took a per-row advisory lock, which sounded equivalent and
 * was not: the caller read the log and worked out the new marks string
 * BEFORE calling the writer, so the lock protected only the write. Five
 * slots ticked at once all read the same empty string:
 *
 *     expected  YYYYY        got  Y...Y        three ticks lost, silently
 *
 * Every single-tick test passed throughout. A lock around only the write is
 * not a lock.
 */

const http = require('http');
const { Client } = require('pg');
const obj = require('./objectives');
require('dotenv').config();
const auth = require('./auth');

const PORT = Number(process.env.PORT || 3000);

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
      { host: 'localhost', port: PORT, path: path, method: method, headers: headers },
      function (res) {
        let buf = '';
        res.on('data', function (c) { buf += c; });
        res.on('end', function () {
          let parsed = {};
          try { parsed = JSON.parse(buf || '{}'); } catch (e) { parsed = { raw: buf }; }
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

  // Somebody who may tick it: an ADMIN may tick any module.
  const admin = await db.query(
    "SELECT employee_id, role FROM account WHERE role IN ('ADMIN','MASTER') " +
    'LIMIT 1');
  if (!admin.rows.length) {
    console.log('\n  No admin account - run set-password.js <id> --admin first.\n');
    process.exit(1);
  }
  const token = auth.signToken(admin.rows[0].employee_id, admin.rows[0].role);

  /*
    A DAILY ONE, for its slot count. A race needs more than one square to
    race over, and a monthly objective has one - ticking slots 0 to 4 of
    that is refused with 400, correctly, and read as "TICKS LOST" until the
    test was put right.
  */
  const task = { objective_id: 'ZZT-001', grp: 'SD', frequency: 'Daily' };
  const smart = ['ZZT-M1', 'ZZT-M2'];
  const clean = function () {
    return db.query("DELETE FROM obj_log WHERE ref_id LIKE 'ZZT-%'");
  };
  const sweep = async function () {
    await clean();
    await db.query("DELETE FROM obj_task WHERE objective_id LIKE 'ZZT-%'");
    await db.query("DELETE FROM obj_plan WHERE milestone_id LIKE 'ZZT-%'");
  };
  await sweep();
  await db.query(
    `INSERT INTO obj_task (objective_id, objective_name, grp, area, kpi,
                           frequency, owner)
     VALUES ($1, 'Zed tick test', $2, 'RMG', false, $3, '')`,
    [task.objective_id, task.grp, task.frequency]);
  await db.query(
    `INSERT INTO obj_plan (milestone_id, row_id, category, weight, objective,
                           milestone, count_type, target, per, owner, auto_source)
     VALUES ($1, 'ZZT-R', 'Zed tick test', 0, 'Zed tick objective.',
             'Zed tick one', 'NUMBER', 2, 'MONTH', '', ''),
            ($2, 'ZZT-R', 'Zed tick test', 0, 'Zed tick objective.',
             'Zed tick two', 'NUMBER', 2, 'MONTH', '', '')`, smart);

  const period = (await call('GET', '/api/objectives', token)).body.period;
  const slots = obj.objSlotCount(period, task.frequency);
  console.log('');
  console.log('  Objective under test: ' + task.objective_id + '  - ' +
              slots + ' slot(s) in ' + period);
  console.log('');

  // ---- refusals ---------------------------------------------------------
  console.log('REFUSALS');
  console.log('-----------------------------------------------------------');

  let r = await call('POST', '/api/objectives/tick-task', null,
    { task_id: task.objective_id, period: period, slot: 0, mark: 'Y' });
  check('no token is 401', r.code === 401, 'got ' + r.code);

  r = await call('POST', '/api/objectives/tick-task', token,
    { task_id: task.objective_id, period: '2020-01', slot: 0, mark: 'Y' });
  check('a month outside the period is 400', r.code === 400, 'got ' + r.code);

  r = await call('POST', '/api/objectives/tick-task', token,
    { task_id: 'NOT-A-REAL-ID', period: period, slot: 0, mark: 'Y' });
  check('an unknown objective is 404', r.code === 404, 'got ' + r.code);

  const kpi = await db.query(
    'SELECT objective_id FROM obj_task WHERE kpi ORDER BY objective_id LIMIT 1');
  if (kpi.rows.length) {
    r = await call('POST', '/api/objectives/tick-task', token,
      { task_id: kpi.rows[0].objective_id, period: period, slot: 0, mark: 'Y' });
    // A KPI is nobody's to tick, an ADMIN included.
    check('a KPI is 403 even for an admin', r.code === 403, 'got ' + r.code);
  }

  r = await call('POST', '/api/objectives/tick-task', token,
    { task_id: task.objective_id, period: period, slot: 9999, mark: 'Y' });
  check('a slot out of range is 400', r.code === 400, 'got ' + r.code);

  // ---- one square -------------------------------------------------------
  /*
    THE NOTE IS WHAT TICKS IT. A bare tick is refused - there is nothing
    behind it to say anybody looked.
  */
  console.log('');
  console.log('ONE SQUARE');
  console.log('-----------------------------------------------------------');
  await clean();

  const write = function (slot, said) {
    return call('POST', '/api/objectives/note', token,
      { kind: 'TASK', ref_id: task.objective_id, period: period, slot: slot,
        note: said });
  };

  r = await call('POST', '/api/objectives/tick-task', token,
    { task_id: task.objective_id, period: period, slot: 0, mark: 'Y' });
  const bare = (await db.query(
    'SELECT count(*)::int AS n FROM obj_log WHERE ref_id = $1',
    [task.objective_id])).rows[0].n;
  check('a tick with no note behind it is refused, and leaves nothing',
        r.code === 400 && /note/.test(r.body.error || '') && bare === 0,
        'got ' + r.code + ', ' + bare + ' row(s)');

  r = await write(0, 'looked at');
  check('writing its note is accepted', r.code === 200 && r.body.ok === true,
        'got ' + r.code);
  check('the mark lands in slot 0', r.body.marks && r.body.marks.charAt(0) === 'Y',
        'marks=' + r.body.marks);

  let row = (await db.query(
    'SELECT marks, marked_at FROM obj_log WHERE ref_id = $1',
    [task.objective_id])).rows[0];
  check('and a timestamp is stored with it',
        row && Object.keys(row.marked_at).length === 1,
        JSON.stringify(row && row.marked_at));

  // Clearing must remove the time as well, or an un-ticked then re-ticked
  // slot would keep its first claim about when the work was recorded.
  r = await call('POST', '/api/objectives/tick-task', token,
    { task_id: task.objective_id, period: period, slot: 0, mark: '.' });
  row = (await db.query(
    'SELECT marks, marked_at FROM obj_log WHERE ref_id = $1',
    [task.objective_id])).rows[0];
  check('clearing a slot removes its timestamp too',
        row && Object.keys(row.marked_at).length === 0,
        JSON.stringify(row && row.marked_at));

  /*
    AN ASSERTION THAT CANNOT FAIL IS NOT AN ASSERTION. The first version of
    this check read

        check('the timeline kept the state before the clear',
              row === undefined || true);

    which is true whatever the code does. It passed from the moment it was
    written and would have gone on passing if the timeline were dropped
    entirely.

    What it should ask: the newest entry records the row as it was BEFORE
    this write - so after ticking slot 0 and then clearing it, the top of
    the timeline must still say the slot was ticked.
  */
  const hist = (await db.query(
    'SELECT history FROM obj_log WHERE ref_id = $1', [task.objective_id])).rows[0];
  check('the timeline has entries', hist && hist.history.length > 0,
        'entries=' + (hist && hist.history.length));
  check('the newest entry is the state BEFORE the clear',
        hist && hist.history[0] && String(hist.history[0].marks).charAt(0) === 'Y',
        'newest marks=' + (hist && hist.history[0] && hist.history[0].marks));
  check('and the row itself shows the clear',
        row && row.marks.charAt(0) !== 'Y', 'row marks=' + (row && row.marks));

  // ---- the race ---------------------------------------------------------
  console.log('');
  console.log('EVERY SLOT WRITTEN AT ONCE - THE RACE THAT LOSES MARKS');
  console.log('-----------------------------------------------------------');

  // However many squares the month really holds, up to eight - enough to
  // race, few enough to stay readable.
  const racers = Math.min(slots, 8);
  const want = 'Y'.repeat(racers);

  if (racers < 2) {
    console.log('    every objective is monthly this period - one slot each,');
    console.log('    so there is nothing to race. Skipped.');
    check('a race needs more than one slot', true);
  } else {
    let allRuns = true;
    for (let run = 1; run <= 5; run++) {
      await clean();
      // Nothing awaited between them: this is the page sending presses
      // without waiting, which is what Objective.gs's lock exists for.
      const fire = [];
      for (let s = 0; s < racers; s++) fire.push(s);
      await Promise.all(fire.map(function (s) {
        return write(s, 'seen ' + s);
      }));

      const got = (await db.query(
        'SELECT marks, marked_at, notes FROM obj_log WHERE ref_id = $1',
        [task.objective_id])).rows;

      const marks = got.length ? got[0].marks.slice(0, racers) : '(no row)';
      const stamps = got.length ? Object.keys(got[0].marked_at).length : 0;
      const said = got.length ? fire.filter(function (s) {
        return (got[0].notes[String(s)] || {}).t === 'seen ' + s; }).length : 0;
      const ok = got.length === 1 && marks === want && stamps === racers &&
                 said === racers;
      if (!ok) allRuns = false;
      console.log('    run ' + run + ': marks=' + marks + '  timestamps=' +
                  stamps + '/' + racers + '  notes=' + said + '/' + racers +
                  '  rows=' + got.length + (ok ? '' : '   <- MARKS LOST'));
    }
    check('five runs of ' + racers + ' at once, no mark and no note lost',
          allRuns);
  }

  // ---- the note on a SMART objective -------------------------------------
  /*
    ONE ENTRY A MONTH, however many milestones are under it, and what marks
    the month is its note. Who may write one, what it refuses and what the
    page makes of it are in objective-test.js and portal-ui-test.js; this is
    what happens to the note itself, and what happens when everybody saves
    the same one at the same moment - because it belongs to everybody.
  */
  console.log('');
  console.log('THE NOTE ON A SMART OBJECTIVE');
  console.log('-----------------------------------------------------------');
  await clean();

  const note = function (body) {
    return call('POST', '/api/objectives/note', token,
      Object.assign({ kind: 'PLAN', ref_id: smart[0], period: period,
                      slot: 0 }, body));
  };
  const kept = async function () {
    return (await db.query(
      'SELECT ref_id, marks, history FROM obj_log WHERE ref_id = ANY($1)',
      [smart])).rows;
  };

  r = await note({ note: 'version one' });
  check('a note saves, and marks the month', r.code === 200 && r.body.note &&
        r.body.note.t === 'version one' && (await kept())[0].marks === 'Y',
        'got ' + r.code);

  const firstMade = r.body.note.made;
  r = await note({ note: 'version two' });
  check('editing keeps when it was FIRST written',
        r.body.note && r.body.note.made === firstMade,
        'made=' + (r.body.note && r.body.note.made) + ' was ' + firstMade);
  check('and counts the versions', r.body.note && r.body.note.n === 2,
        'n=' + (r.body.note && r.body.note.n));

  const h = (await kept())[0];
  check('the timeline keeps what the note said before',
        h && h.history[0] && h.history[0].noteWas === 'version one',
        'noteWas=' + (h && h.history[0] && h.history[0].noteWas));

  r = await note({ note: '   ' });
  check('an empty note deletes it, and the mark with it',
        r.body.note === null && (await kept())[0].marks !== 'Y',
        JSON.stringify(r.body.note));

  r = await note({ note: 'x'.repeat(1001) });
  check('a note over 1000 characters is refused', r.code === 400,
        'got ' + r.code);

  r = await note({ kind: 'BANANA', note: 'x' });
  check('an unknown kind is refused', r.code === 400, 'got ' + r.code);

  /*
    EIGHT PEOPLE, ONE MONTH, ONE MOMENT, and half of them asking for it by
    the other milestone. One note is saved. The other seven are told whose,
    and none of them is thrown away in silence.
  */
  let oneEach = true;
  for (let run = 1; run <= 5; run++) {
    await clean();
    const said = await Promise.all([0, 1, 2, 3, 4, 5, 6, 7].map(function (i) {
      return note({ ref_id: smart[i % 2], note: 'from ' + i, seen: 0 });
    }));
    const saved = said.filter(function (x) { return x.code === 200; });
    const told = said.filter(function (x) {
      return x.code === 409 && x.body.note &&
             x.body.note.t === (saved[0] && saved[0].body.note.t); });
    const rows = await kept();
    const ok = saved.length === 1 && told.length === 7 && rows.length === 1 &&
               rows[0].ref_id === smart[0];
    if (!ok) oneEach = false;
    console.log('    run ' + run + ': saved=' + saved.length + '  told=' +
                told.length + '  rows=' + rows.length +
                (ok ? '' : '   <- A NOTE WAS LOST'));
  }
  check('five runs of 8 people saving one month, one note kept and 7 told',
        oneEach);

  await sweep();
  await db.end();

  console.log('');
  console.log('  ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
}

main().catch(function (err) {
  console.error('\n  Failed: ' + err.message + '\n');
  process.exit(1);
});
