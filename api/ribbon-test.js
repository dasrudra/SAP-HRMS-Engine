/**
 * ribbon-test.js - the ribbon on the portal's Home, and the card on the
 * Summary page that chooses it.
 *
 *   node ribbon-test.js          with the server running
 *
 * The ribbon that was up is put back at the end.
 */
require('dotenv').config();
const db = require('./db');
const settings = require('./settings');
const { signToken } = require('./auth');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';
const VIEWER = signToken('20990771', 'USER');
let pass = 0, fail = 0, before = [];

function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ok   ' + name); return; }
  fail++;
  console.log('  FAIL ' + name + (detail === undefined ? '' : '   ' + detail));
}

async function call(method, body, token) {
  const res = await fetch(BASE + '/api/ribbon', { method: method,
    headers: Object.assign({ 'Content-Type': 'application/json' },
      token === null ? {} : { Authorization: 'Bearer ' + (token || VIEWER) }),
    body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function putBack() {
  await db.query('DELETE FROM app_setting WHERE key = $1', [settings.RIBBON]);
  if (!before.length) return;
  await db.query(`INSERT INTO app_setting (key, value, changed_at, changed_by)
                  VALUES ($1, $2, $3, $4)`, [settings.RIBBON, before[0].value,
                  before[0].changed_at, before[0].changed_by]);
}

async function main() {
  before = await db.query(
    'SELECT value, changed_at, changed_by FROM app_setting WHERE key = $1',
    [settings.RIBBON]);

  console.log('\n  The server');
  await db.query('DELETE FROM app_setting WHERE key = $1', [settings.RIBBON]);
  check('HAPPY NEW YEAR IS UP UNTIL SOMEBODY CHOOSES',
        (await call('GET')).body.ribbon.kind === 'NEWYEAR');
  check('it is not read or changed without signing in',
        (await call('GET', null, null)).status === 401 &&
        (await call('POST', { kind: 'EID' }, null)).status === 401);
  const eid = await call('POST', { kind: 'EID', text: '  Office \n closed ' });
  check('ANY LOGIN MAY CHANGE IT', eid.status === 200 &&
        eid.body.ribbon.kind === 'EID' &&
        eid.body.ribbon.text === 'Office closed' &&
        eid.body.ribbon.by === '20990771', JSON.stringify(eid.body));
  const no = [await call('POST', { kind: 'NOPE' }),
              await call('POST', { kind: 'NOTICE', text: '  ' }),
              await call('POST', { kind: 'EID', text: 'x'.repeat(201) })];
  check('an unknown one, an empty notice and a very long one are refused',
        no.every(function (r) { return r.status === 400; }) &&
        (await call('GET')).body.ribbon.text === 'Office closed');

  console.log('\n  The two pages');
  const b = await require('playwright').chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1000 } });
  const thrown = [];
  const p = await ctx.newPage();
  p.on('pageerror', function (e) { thrown.push(e.message); });
  await p.goto(BASE + '/summary.html');
  await p.evaluate(function (t) {
    ['easToken', 'token'].forEach(function (k) { sessionStorage.setItem(k, t); });
  }, VIEWER);
  const key = (await (await fetch(BASE + '/summary.html')).text())
    .match(/TOKEN_STORE = '([^']+)'/)[1];
  const signIn = function (k) { return p.evaluate(function (a) {
    sessionStorage.setItem(a[0], a[1]); }, [k, VIEWER]); };
  await signIn(key);
  const openSummary = async function () {
    await p.goto(BASE + '/summary.html');
    await p.waitForSelector('#ribbonKind option', { state: 'attached' });
  };
  const openHome = async function () {
    await p.goto(BASE + '/portal.html');
    await p.waitForSelector('#page, #portalRoot', { state: 'attached' });
    await p.waitForTimeout(1200);
  };
  await openSummary();
  const card = await p.evaluate(function () {
    const card = document.getElementById('ribbonKind').closest('.card');
    return { next: Boolean(card.nextElementSibling
               .querySelector('#settingsTable')),
             kind: document.getElementById('ribbonKind').value,
             text: document.getElementById('ribbonText').value,
             all: Array.from(document.getElementById('ribbonKind').options)
               .map(function (o) { return o.text; }).join() };
  });
  check('THE CARD IS RIGHT BEFORE THE THRESHOLDS', card.next);
  check('it offers every ribbon, and opens on the one that is up',
        card.kind === 'EID' && card.text === 'Office closed' &&
        /^Happy New Year,Eid Mubarak,Bijoya Dashami,Shuvo Nababarsha,WebApp/
          .test(card.all), JSON.stringify(card));

  const read = function () { return p.evaluate(function () {
    const bar = document.getElementById('ribbon');
    const run = document.getElementById('ribbonRun');
    const half = run.children;
    const box = bar.getBoundingClientRect();
    return { shown: box.height > 0, cls: bar.className, text: run.innerText,
      foot: document.querySelector('.portal-foot').offsetHeight,
      bottom: Math.round(window.innerHeight - box.bottom),
      same: half.length === 2 && half[0].textContent === half[1].textContent &&
            half[0].offsetWidth === half[1].offsetWidth,
      wide: half.length ? half[0].offsetWidth : 0,
      x: new DOMMatrix(getComputedStyle(run).transform).m41 }; }); };

  for (const k of [['NEWYEAR', /HAPPY NEW YEAR 20\d\d/i], ['EID', /EID MUBARAK/i],
                   ['BIJOYA', /BIJOYA DASHAMI/i], ['BOISHAKH', /NABABARSHA/i],
                   ['NOTICE', /^(?!.*mubarak).*Zed notice <b>x/is]]) {
    await openSummary();
    await p.selectOption('#ribbonKind', k[0]);
    await p.fill('#ribbonText', k[0] === 'BIJOYA' ? '' : 'Zed notice <b>x</b>');
    await p.click('#ribbonGo');
    await p.waitForFunction(function () {
      return /Now showing/.test(
        document.getElementById('ribbonNote').textContent); });
    await openHome();
    const r = await read();
    check(k[0] + ' CHOSEN ON SUMMARY SHOWS ON HOME, in the footer\'s place',
          r.shown && r.foot === 0 && k[1].test(r.text) &&
          r.cls === 'ribbon is-' + k[0].toLowerCase() &&
          (k[0] === 'BIJOYA' || /Zed notice <b>x<\/b>/.test(r.text)),
          JSON.stringify(Object.assign(r, { text: r.text.slice(0, 90) })));
    if (k[0] === 'NEWYEAR') {
      await p.waitForTimeout(600);
      const clear = await p.evaluate(function (sel) {
        return document.querySelector(sel).getBoundingClientRect().bottom <=
          document.getElementById('ribbon').getBoundingClientRect().top; },
        '.msgr');
      check('  Messages does not cover it', clear);
      const later = await read();
      check('  it moves, to the left, and the loop has no seam',
            later.x < r.x && r.same && r.wide >= 1920, r.x + ' ' + later.x);
      await p.evaluate(function () {
        document.querySelector('.portal-tab[data-view="links"]').click(); });
      const off = await read();
      check('  and the other pages keep their footer',
            !off.shown && off.foot > 0);
    }
  }

  await call('POST', { kind: 'APP' });
  await openHome();
  const words = await p.evaluate(function () {
    const first = Array.from(document.querySelectorAll('#ribbonRun button'))
      .filter(function (w) { return w.tabIndex === 0; });
    return { said: first.map(function (w) { return w.textContent; }),
      tabs: Array.from(document.querySelectorAll('.portal-tab'))
        .filter(function (t) { return !t.hidden && t.dataset.view !== 'home'; })
        .map(function (t) { return t.textContent.trim(); }) }; });
  check('WEBAPP CONTENTS RUNS THE NAMES OF THE PAGES, each once to the keyboard',
        words.said.length > 5 && words.said.join() === words.tabs.join(),
        JSON.stringify(words));
  await p.evaluate(function () {
    Array.from(document.querySelectorAll('#ribbonRun button'))
      .find(function (w) { return w.textContent === 'Learnings'; }).click(); });
  check('  and pressing one opens it', /view=learnings/.test(p.url()), p.url());

  await call('POST', { kind: 'OFF' });
  await openHome();
  const none = await read();
  check('NO RIBBON PUTS THE FOOTER BACK', !none.shown && none.foot > 0);

  await openSummary();
  await p.selectOption('#ribbonKind', 'NOTICE');
  await p.fill('#ribbonText', '');
  await p.click('#ribbonGo');
  await p.waitForSelector('#ribbonNote.is-bad');
  check('an empty notice says what to do',
        (await p.textContent('#ribbonNote')) === 'Type the notice first.');
  check('nothing was thrown', !thrown.length, thrown.join(' | '));
  await b.close();

  await putBack();
  console.log('\n  ' + pass + ' passed, ' + fail + ' failed\n');
  await db.pool.end();
  process.exit(fail ? 1 : 0);
}

main().catch(async function (err) {
  console.error('\n  Failed: ' + err.stack + '\n');
  try { await putBack(); await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
