/**
 * work-test.js - projects, events and assignments, on the server and on the
 * page.
 *
 *     node work-test.js        with the server running
 *
 * Everything it adds is titled ZZWORK and is taken away again, with the four
 * people it makes up.
 */
require('dotenv').config({ quiet: true });
const db = require('./db');
const { signToken } = require('./auth');
const work = require('./work');

const BASE = process.env.TEST_BASE_URL ||
             'http://127.0.0.1:' + (process.env.PORT || 3000);
const LEAD = '20996001', MATE = '20996002', OTHER = '20996003',
      BOSS = '20996004';
const ALL = [LEAD, MATE, OTHER, BOSS];

let passed = 0, failed = 0;
function check(what, ok, detail) {
  if (ok) { passed++; console.log('  ok    ' + what); }
  else { failed++; console.log('  FAIL  ' + what + '   ' + (detail || '')); }
}

async function call(who, method, path, body) {
  const r = await fetch(BASE + path, { method: method,
    headers: { 'Content-Type': 'application/json',
               Authorization: 'Bearer ' + signToken(who, 'USER') },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const kind = r.headers.get('content-type') || '';
  return { status: r.status,
           body: /json/.test(kind) ? await r.json() : await r.arrayBuffer() };
}
const save = function (who, f) { return call(who, 'POST', '/api/work/save', f); };
const step = function (who, f) { return call(who, 'POST', '/api/work/step', f); };
const say = function (who, f) { return call(who, 'POST', '/api/work/post', f); };
const drop = function (who, f) { return call(who, 'POST', '/api/work/remove', f); };

let n = 0;
async function upload(who, name, bytes) {
  const up = await call(who, 'POST', '/api/work/chunk', {
    uploadId: 'ZZWORK' + Date.now().toString(36) + (++n), name: name,
    size: bytes.length, index: 0, total: 1, data: bytes.toString('base64') });
  return up.body;
}

async function clean() {
  await db.query('DELETE FROM learn_file WHERE uploaded_by = ANY($1)', [ALL]);
  await db.query("DELETE FROM work_item WHERE title LIKE 'ZZWORK%'");
  await db.query('DELETE FROM account WHERE employee_id = ANY($1)', [ALL]);
  await db.query('DELETE FROM team WHERE employee_id = ANY($1)', [ALL]);
}
/** A day so many from today, as the server writes one. */
function day(by) {
  const d = new Date();
  d.setDate(d.getDate() + by);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
         '-' + String(d.getDate()).padStart(2, '0');
}


async function server() {
  console.log('\n  What the server allows');
  check('nobody reads it without signing in',
        (await fetch(BASE + '/api/work')).status === 401);

  const bad = async function (what, f, word) {
    const r = await save(LEAD, Object.assign({ kind: 'project',
                                               title: 'ZZWORK bad' }, f));
    check('refused: ' + what, r.status === 400 &&
          String(r.body.error).indexOf(word) !== -1, JSON.stringify(r.body));
  };
  await bad('no title', { title: '  ' }, 'title');
  await bad('a kind there is not', { kind: 'party' }, 'what it is');
  await bad('30 February', { due: '2026-02-30' }, 'not a date');
  await bad('it ends before it starts',
            { starts: '2026-12-10', due: '2026-12-09' }, 'before it starts');
  await bad('an event on no day', { kind: 'event' }, 'date of the event');
  await bad('a status there is not', { status: 'lost' }, 'status');
  await bad('somebody who is not in the team', { people: ['20990000'] }, 'team');
  await bad('a file that was never sent', { files: ['LFnothing1'] }, 'file');
  check('and nothing of any of those was kept', (await db.query(
    "SELECT 1 FROM work_item WHERE title LIKE 'ZZWORK bad%'")).length === 0);

  const made = await save(OTHER, { kind: 'project', title: 'ZZWORK plan',
    about: 'Two lines.\nOf it.', lead: LEAD, people: [MATE, MATE, LEAD],
    starts: day(-9), due: day(-2), status: 'active' });
  const it = made.body.item || {};
  check('anybody can add one', made.status === 200 && it.by === OTHER,
        JSON.stringify(made.body));
  check('nobody is on it twice', JSON.stringify(it.people) === '["' + MATE + '"]');
  check('it is overdue the day after it was due', it.overdue === true);
  check('one due today is not', work.standing({ kind: 'project',
    status: 'active', due: '2026-12-24' }, '2026-12-24').overdue === false);
  check('one on hold is not', work.standing({ kind: 'project',
    status: 'hold', due: '2026-12-01' }, '2026-12-24').overdue === false);
  const ev = { kind: 'event', starts: '2026-12-10', due: '2026-12-12' };
  const late = function (due, at) { return work.finishedLate({ status: 'done',
    due: due, done_at: new Date(at) }); };
  check('finished on the day it was due is in time, and the day after is late',
        !late('2026-12-24', '2026-12-24T23:59:00') &&
        late('2026-12-24', '2026-12-25T00:01:00') &&
        !late(null, '2026-12-25T00:01:00'));
  check('an event goes by its days', ['2026-12-09', '2026-12-10', '2026-12-12',
    '2026-12-13'].map(function (d) { return work.standing(ev, d).state; })
    .join() === 'planned,active,active,done');

  const id = it.id;
  const can = async function (who) {
    return (await call(who, 'GET', '/api/work/item?id=' + id))
      .body.item.canRemove; };
  check('an admin may remove, and nobody else, its lead among them',
        await can(BOSS) && !(await can(LEAD)) && !(await can(OTHER)));
  check('its lead cannot remove it', (await drop(LEAD, { id: id })).status === 400);
  check('they can add a milestone', (await step(MATE,
    { id: id, title: 'First', due: day(1) })).status === 200);

  const solo = (await save(LEAD, { kind: 'departmental',
                                   title: 'ZZWORK solo' })).body.item;
  const theirs = await save(MATE, { id: solo.id, title: 'ZZWORK solo changed' });
  check('somebody who is not on it can change it, and their name is on that',
        theirs.status === 200 && theirs.body.item.title === 'ZZWORK solo changed' &&
        theirs.body.item.notes[0].by === MATE);
  const more = await step(MATE, { id: solo.id, title: 'x' });
  check('and add a milestone to it', more.status === 200);
  check('and not take the milestone off', (await step(MATE, { id: solo.id,
    step: more.body.item.steps[0].id, remove: true })).status === 400);
  const s = (await call(MATE, 'GET', '/api/work/item?id=' + id)).body.item.steps[0];
  check('nor mark another project\'s through their own', (await step(LEAD,
    { id: solo.id, step: s.id, done: true })).status === 400);
  const ticked = (await step(MATE, { id: id, step: s.id, done: true })).body.item;
  check('a milestone that is marked has a name and a time on it',
        ticked.steps[0].by === MATE && ticked.steps[0].doneAt);
  await step(LEAD, { id: id, step: s.id, done: true });
  check('marking it again keeps who did it first',
        (await call(LEAD, 'GET', '/api/work/item?id=' + id))
          .body.item.steps[0].by === MATE);

  const moved = (await save(LEAD, { id: id, status: 'done' })).body.item;
  check('a new status changes only the status', moved.state === 'done' &&
        moved.title === 'ZZWORK plan' && moved.due === day(-2) &&
        moved.people.length === 1 && !moved.overdue && moved.late,
        JSON.stringify(moved));
  check('and is written down, with who did it', moved.notes[0].log &&
        moved.notes[0].by === LEAD &&
        /from In progress to Completed/.test(moved.notes[0].body));
  const before = moved.notes.length;
  check('saving it unchanged writes nothing', (await save(LEAD, { id: id }))
        .body.item.notes.length === before);

  const up = await upload(OTHER, 'note.txt', Buffer.from('ZZWORK file'));
  check('a file that cannot be kept is refused by name', /"run.exe"/.test(
        (await upload(OTHER, 'run.exe', Buffer.from('x'))).message));
  check('nobody posts a file that somebody else sent',
        (await say(MATE, { id: id, files: [up.id] })).status === 400);
  const said = (await say(OTHER, { id: id, body: 'Went well',
                                   files: [up.id] })).body.item;
  check('an update is there with its file', said.notes[0].body === 'Went well' &&
        said.notes[0].files[0].name === 'note.txt');
  check('an empty one is refused',
        (await say(OTHER, { id: id, body: ' ' })).status === 400);
  const got = await call(MATE, 'GET', '/api/learn/file?id=' + up.id);
  check('and the file opens for a colleague',
        Buffer.from(got.body).toString() === 'ZZWORK file');
  check('nobody but an admin removes an update, not even their own',
        (await drop(OTHER, { id: id, note: said.notes[0].id })).status === 400);
  const adminDrop = function (f) {
    return drop(BOSS, f); };
  check('and not an admin what the system noted', (await adminDrop(
        { id: id, note: moved.notes[0].id })).status === 400);
  const held = function () { return db.query(
    'SELECT 1 FROM learn_file WHERE file_id = $1', [up.id]); };
  check('it is not lost while the update is there', (await held()).length === 1);
  await adminDrop({ id: id, note: said.notes[0].id });
  check('removing the update removes its file', (await held()).length === 0);

  const up2 = await upload(LEAD, 'b.txt', Buffer.from('b'));
  await say(LEAD, { id: id, files: [up2.id] });
  check('an admin removes all of it',
        (await adminDrop({ id: id })).status === 200);
  check('and leaves nothing of it', (await db.query(
    'SELECT (SELECT count(*) FROM work_step WHERE item_id = $1) + ' +
    '(SELECT count(*) FROM work_note WHERE item_id = $1) + ' +
    '(SELECT count(*) FROM learn_file WHERE file_id = $2) AS n',
    [id, up2.id]))[0].n === '0');
  check('it is not found after that',
        (await call(LEAD, 'GET', '/api/work/item?id=' + id)).status === 404);
}


async function page() {
  console.log('\n  On the page');
  let chromium;
  try { chromium = require('playwright').chromium; } catch (e) {
    console.log('  --    no browser here, so the page was not driven');
    return;
  }
  const browser = await chromium.launch();
  const shots = process.env.SHOTS;
  try {
    const open = async function (who, size) {
      const p = await browser.newPage({ viewport: size ||
        { width: 1366, height: 800 }, deviceScaleFactor: 1 });
      p.wrong = [];
      p.on('pageerror', function (e) { p.wrong.push(String(e)); });
      await p.addInitScript(function (t) {
        sessionStorage.setItem('easToken', t); }, signToken(who, 'USER'));
      await p.goto(BASE + '/portal.html?view=projects');
      await p.waitForSelector('.pw-pick');
      return p;
    };
    const shot = async function (p, name) {
      if (!shots) return;
      await p.waitForTimeout(350);
      await p.screenshot({ path: shots + '/' + name + '.png' });
    };
    const texts = function (p, sel) {
      return p.$$eval(sel, function (all) {
        return all.map(function (e) { return e.textContent.trim(); }); }); };

    const p = await open(BOSS);
    check('three circles', (await texts(p, '.pw-pick .bw-name')).join() ===
          'Project,Event,Assignment');
    await p.hover('[data-pw-go=event]');
    await shot(p, '1-circles');
    await p.click('[data-pw-go=assignment]');
    check('two behind Assignment', (await texts(p, '.pw-pick .bw-name')).join() ===
          'Departmental Assignment,Cross-Functional Assignment');
    await shot(p, '2-assignment');
    await p.click('[data-pw-go=cross]');
    check('the way back names where it goes',
          (await p.textContent('#pwBackTo')) === 'Assignment');
    await p.click('#pwNew');
    await p.fill('[name=title]', 'ZZWORK with other departments');
    await p.fill('[name=others]', 'Zed Outsider, Zoe Outsider');
    await p.click('#pwFormGo');
    await p.waitForSelector('.pw-facts');
    check('ON A CROSS-FUNCTIONAL ONE PEOPLE FROM OUTSIDE ARE TYPED BY NAME',
          /Zed Outsider, Zoe Outsider/.test(await p.textContent('.pw-facts')));
    const outside = (await db.query("SELECT item_id, others FROM work_item " +
      "WHERE title = 'ZZWORK with other departments'"))[0];
    await save(LEAD, { id: outside.item_id, status: 'active' });
    check('and they stay when something else is changed',
          (await db.query('SELECT others FROM work_item WHERE item_id = $1',
                          [outside.item_id]))[0].others ===
            'Zed Outsider, Zoe Outsider');
    await db.query('DELETE FROM work_item WHERE item_id = $1', [outside.item_id]);
    await p.goto(p.url());
    await p.waitForSelector('[data-pw-go=assignment]');
    await p.click('[data-pw-go=assignment]');
    await p.click('[data-pw-go=cross]');
    await p.click('#pwBack');
    await p.click('#pwBack');
    check('and leads out again', (await texts(p, '.pw-pick')).length === 3);

    await p.click('[data-pw-go=project]');
    await p.click('#pwNew');
    await p.click('#pwFormGo');
    check('a form with no title stays open and says so',
          /title/.test(await p.textContent('#pwFormWhy')) &&
          await p.isVisible('#pwForm'));
    await p.fill('[name=title]', 'ZZWORK <b>Warehouse</b> labels');
    await p.fill('[name=about]', 'New labels for each rack.');
    await p.fill('[name=starts]', day(3));
    await p.fill('[name=due]', day(-3));
    await p.selectOption('[name=status]', 'active');
    await p.click('.pw-names label:has(input[value="' + MATE + '"])');
    await p.fill('#pwPeopleFind', 'zzzz');
    check('the names are searched', await p.$$eval('.pw-names label',
          function (all) { return all.every(function (l) { return l.hidden; }); }));
    await p.fill('#pwPeopleFind', '');
    await p.setInputFiles('#pwForm input[type=file]', { name: 'plan.txt',
      mimeType: 'text/plain', buffer: Buffer.from('The plan') });
    await shot(p, '3-form');
    await p.click('#pwFormGo');
    await p.waitForFunction(function () {
      return document.getElementById('pwFormWhy').textContent !== ''; });
    check('what the server refuses keeps what was typed',
          /before it starts/.test(await p.textContent('#pwFormWhy')) &&
          (await p.inputValue('[name=about]')) === 'New labels for each rack.');
    await p.fill('[name=starts]', day(-20));
    await p.click('#pwFormGo');
    await p.waitForSelector('#pwCompose:not([hidden])');
    check('it opens once it is added, titled as it was typed',
          (await p.textContent('#pwSheetTitle')) === 'ZZWORK <b>Warehouse</b> labels');
    check('with whoever added it as its lead, and the one who was picked',
          (await texts(p, '.pw-people > span')).length === 2 &&
          /Lead/.test((await texts(p, '.pw-people > span'))[0]));
    check('and its file', (await texts(p, '.pw-files b')).join() === 'plan.txt');

    for (const t of ['Print the labels', 'Put them up']) {
      await p.fill('#pwStepTitle', t);
      await p.fill('#pwStepDue', day(4));
      await p.click('#pwStepForm button');
      await p.waitForFunction(function (x) {
        return document.querySelector('.pw-steps') &&
          document.querySelector('.pw-steps').textContent.indexOf(x) !== -1; }, t);
    }
    await p.click('.pw-tick');
    await p.waitForSelector('.pw-steps .is-done');
    check('the bar counts the milestone that is marked',
          /1 of 2/.test(await p.textContent('#pwFacts .pw-prog')));

    await p.fill('#pwPost', 'Printed the first rack.');
    await p.setInputFiles('#pwPostPick', { name: 'rack.txt',
      mimeType: 'text/plain', buffer: Buffer.from('Rack one') });
    await p.click('#pwPostGo');
    await p.waitForFunction(function () {
      return document.getElementById('pwPost').value === ''; });
    check('an update is on top with its file',
          /Printed the first rack\.[\s\S]*rack\.txt/.test(
            (await texts(p, '#pwNotes li'))[0]));
    await shot(p, '4-card');
    await p.click('.pw-files button');
    const frame = await (await p.waitForSelector('#pwFileView iframe'))
      .contentFrame();
    await frame.waitForLoadState();
    check('the file is read on the page',
          /Rack one/.test(await frame.textContent('body')));
    const [save1] = await Promise.all([p.waitForEvent('download'),
      p.click('#pwFile [data-pw-save]')]);
    check('and saved under its own name',
          save1.suggestedFilename() === 'rack.txt');
    await p.keyboard.press('Escape');
    check('Escape shuts the file and leaves the card',
          !(await p.isVisible('#pwFile')) && await p.isVisible('#pwSheet'));

    await p.fill('#pwPost', 'half');
    await p.keyboard.press('Escape');
    await p.waitForSelector('#modalConfirm');
    check('an update half written is asked about',
          await p.isVisible('#pwSheet'));
    await p.click('#modalCancel');
    await p.fill('#pwPost', '');

    // A colleague adds to it while it is open here.
    const id = await p.evaluate(function () {
      return window.__portalScreen.PW.openId; });
    await p.fill('#pwStepTitle', 'typing this');
    await say(OTHER, { id: id, body: 'From somebody else' });
    await p.waitForFunction(function () { return /From somebody else/.test(
      document.getElementById('pwNotes').textContent); }, null, { timeout: 20000 });
    check('what a colleague posts arrives, and what is being typed stays',
          (await p.inputValue('#pwStepTitle')) === 'typing this');
    await p.fill('#pwStepTitle', '');

    await p.selectOption('#pwStatus', 'hold');
    await p.waitForFunction(function () { return /to On hold/.test(
      document.getElementById('pwNotes').textContent); });
    await p.keyboard.press('Escape');
    await p.waitForSelector('#pwSheet', { state: 'hidden' });
    await p.waitForFunction(function () {
      return document.querySelector('.pw-card .pw-chip.is-hold'); });
    check('the card on the page has the new status',
          (await texts(p, '.pw-card .pw-chip')).indexOf('On hold') !== -1);
    await save(LEAD, { kind: 'project', title: 'ZZWORK Late one', due: day(-4),
                       status: 'active', lead: MATE });
    await save(LEAD, { kind: 'project', title: 'ZZWORK Next one', due: day(9),
                       lead: OTHER, people: [LEAD, MATE] });
    await p.evaluate(function () { return window.__portalScreen.openWork(true); });
    await p.waitForFunction(function () {
      return /Next one/.test(document.getElementById('pwBody').textContent); });
    check('what is late comes first', /Late one/.test(
          (await texts(p, '.pw-card .pw-title'))[0]));
    await p.hover('.pw-card');
    await shot(p, '5-list');
    await p.click('[data-pw-show=overdue]');
    check('Overdue shows what is overdue', (await texts(p, '.pw-chip.is-overdue'))
          .length === (await texts(p, '.pw-card')).length);
    await p.click('[data-pw-show=all]');
    await p.fill('#pwFind', 'warehouse zzwork');
    check('the search finds it', (await texts(p, '.pw-card')).length === 1);
    check('nothing went wrong on the page', !p.wrong.length, p.wrong.join(' | '));

    const q = await open(MATE, { width: 390, height: 800 });
    await shot(q, '6-phone');
    await q.click('[data-pw-go=project]');
    await q.click('[data-pw-open="' + id + '"]');
    await q.waitForSelector('#pwCompose:not([hidden])');
    check('everybody has Edit and the milestones, and no way to remove any of it',
          await q.isVisible('#pwEdit') && !(await q.isVisible('#pwRemove')) &&
          await q.isEnabled('.pw-tick') && !(await q.$('#pwSheet [data-pw-unstep]')) &&
          !(await q.$('#pwSheet [data-pw-unpost]')));
    // Two people have the form open, and each changes something else.
    await q.click('#pwEdit');
    await save(OTHER, { id: id, about: 'Changed by a colleague' });
    await q.fill('[name=due]', day(30));
    await q.click('#pwFormGo');
    await q.waitForSelector('#pwForm', { state: 'hidden' });
    const both = (await call(LEAD, 'GET', '/api/work/item?id=' + id)).body.item;
    check('an edit does not put back what a colleague changed meanwhile',
          both.about === 'Changed by a colleague' && both.due === day(30));
    check('the phone does not scroll sideways', await q.evaluate(function () {
      return document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector('#pwSheet .lvs-body').scrollWidth <=
        document.querySelector('#pwSheet .lvs-body').clientWidth; }));
    await shot(q, '7-phone-card');

    await p.fill('#pwFind', '');
    await p.click('[data-pw-open="' + id + '"]');
    await p.waitForSelector('#pwRemove:not([hidden])');
    await p.click('#pwRemove');
    await p.click('#modalConfirm');
    await p.waitForSelector('#pwSheet', { state: 'hidden' });
    check('Remove takes it away', (await db.query(
      'SELECT 1 FROM work_item WHERE item_id = $1', [id])).length === 0);
    await p.click('#pwBack');
    await p.click('[data-pw-go=event]');
    await p.click('#pwNew');
    check('an event asks for a place and no status',
          await p.isVisible('[name=place]') &&
          (await p.$('#pwForm [name=status]')) === null);
    await p.keyboard.press('Escape');
    check('and nothing went wrong after that', !p.wrong.length && !q.wrong.length,
          p.wrong.concat(q.wrong).join(' | '));
  } finally {
    await browser.close();
  }
}


(async function () {
  try {
    await clean();
    const names = ['Zz Anika Example', 'Zz Babul Example', 'Zz Champa Example',
                   'Zz Dipu Example'];
    for (let i = 0; i < ALL.length; i++) {
      await db.query('INSERT INTO team (employee_id, full_name) VALUES ($1, $2)',
                     [ALL[i], names[i]]);
      await db.query('INSERT INTO account (employee_id, password_hash, must_change, ' +
                     "role) VALUES ($1, 'x', false, $2)",
                     [ALL[i], ALL[i] === BOSS ? 'ADMIN' : 'USER']);
    }
    await server();
    await page();
  } catch (err) {
    failed++;
    console.log('  FAIL  it stopped: ' + (err.stack || err));
  } finally {
    await clean();
    await db.pool.end();
  }
  console.log('\n  ' + passed + ' passed, ' + failed + ' failed\n');
  process.exitCode = failed ? 1 : 0;
})();
