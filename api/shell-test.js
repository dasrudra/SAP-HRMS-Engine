/**
 * THE SHELL, DRIVEN IN A REAL BROWSER AGAINST THE REAL SERVER.
 *
 *   Terminal 3:  npm start
 *   Terminal 2:  node shell-test.js
 *
 * The sidebar and the top bar are the one piece of this front end that every
 * screen shows, so a mistake in them is a mistake on every page at once.
 * Three kinds of check:
 *
 *   STRUCTURAL. The nav is read out of src/Index.html - every button, its
 *     order, its label, its icon's path data, its role gate - and compared
 *     with what shell.js builds. Not a screenshot and not a guess: the
 *     original markup is the fixture. Edit the sidebar in Index.html and
 *     this says exactly which item drifted.
 *
 *   BEHAVIOURAL. Signed in as each of the three roles in turn, in a real
 *     browser: who sees which items, which item is lit, where a click
 *     actually lands, what a not-ported screen says, whether the collapse
 *     survives walking to another page, and whether Sign out signs out.
 *
 *   THE HANDOVER. Open Dashboard on the Uploads screen, which is the only
 *     place one screen sends you to another with something to say - the
 *     period - and the two receiving screens, which have to open on the
 *     period they were handed and fall back gracefully on one they cannot
 *     honour.
 *
 * ITS FIXTURE IS ITS OWN. Three tickets and one response, all in 2099, all
 * named TEST-SHELL, swept at both ends. Nothing here asserts a figure, so
 * nothing here cares what else is in the database - but a month and a
 * quarter have to EXIST before a picker can be asked to open on one.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const db = require('./db');
const { signToken } = require('./auth');
const browser = require('../tests/harness/browser');
const shell = require('./public/shell.js');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';

const MONTH = '2099-02';
const QUARTER = '2099-Q1';
const STALE_MONTH = '1999-01';
const STALE_QUARTER = '1999-Q1';

let passed = 0;
let failed = 0;
const failures = [];

function check(name, ok, detail) {
  if (ok) { passed++; console.log('  ok   ' + name); return; }
  failed++;
  const line = name + (detail === undefined ? '' : '   ' + detail);
  failures.push(line);
  console.log('  FAIL ' + line);
}

function recap() {
  if (!failures.length) return;
  console.log('');
  console.log('  ' + failures.length + ' failed:');
  failures.forEach(function (line) { console.log('    - ' + line); });
}


// ===========================================================================
// READING THE ORIGINAL
// ===========================================================================

function readSource(name) {
  return fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
}

/** The handful of HTML entities Index.html's nav actually uses. */
function unentity(text) {
  return String(text)
    .replace(/&#xB7;/gi, '\u00b7')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

/**
 * The sidebar nav out of Index.html, in order.
 *
 * ANCHORED ON THE <nav class="nav"> BLOCK, not on the whole file: Portal.html
 * is included into the same document and has nav-items of its own, and a
 * regex let loose on the lot would compare this sidebar against the portal's
 * tabs and report a drift that is not one.
 *
 * Each entry is { kind: 'group'|'item', view, label, icon, gate }.
 */
function navFromIndex() {
  const source = readSource('Index.html');

  const start = source.indexOf('<nav class="nav">');
  const end = source.indexOf('</nav>', start);
  if (start === -1 || end === -1) {
    throw new Error('could not find <nav class="nav"> in src/Index.html - ' +
                    'the sidebar has been restructured, and this suite is ' +
                    'reading the wrong thing rather than nothing');
  }
  const nav = source.slice(start, end);

  const out = [];
  /*
    ONE PASS, BOTH SHAPES, SO THE ORDER IS THE FILE'S ORDER. Two separate
    scans would hand back every group and then every button, and the order
    of the sidebar - which is the thing most likely to be got wrong in a
    hand-written copy - would go untested.
  */
  const pattern = new RegExp(
    '<div class="nav-group-label"([^>]*)>([^<]*)</div>' +
    '|' +
    '<button class="nav-item[^"]*"([^>]*)>([\\s\\S]*?)</button>', 'g');

  let m;
  while ((m = pattern.exec(nav)) !== null) {
    if (m[2] !== undefined) {
      out.push({ kind: 'group', label: unentity(m[2]).trim(),
                 gate: gateOf(m[1]) });
      continue;
    }

    const attrs = m[3];
    const inner = m[4];

    const view = (attrs.match(/data-view="([^"]*)"/) || [])[1] || '';
    const label = unentity(
      (inner.match(/<span class="nav-text">([\s\S]*?)<\/span>/) || [])[1] || ''
    ).trim();
    const icon = ((inner.match(/<svg viewBox="0 0 16 16">([\s\S]*?)<\/svg>/) ||
                  [])[1] || '').trim();

    out.push({ kind: 'item', view: view, label: label, icon: icon,
               gate: gateOf(attrs) });
  }
  return out;
}

function gateOf(attrs) {
  const text = String(attrs || '');
  if (/data-master-only/.test(text)) return 'MASTER';
  if (/data-admin-only/.test(text)) return 'ADMIN';
  return '';
}

/** What shell.js's SCREENS table says, in the same shape. */
function navFromShell() {
  return shell.SCREENS.map(function (entry) {
    if (entry.group) {
      return { kind: 'group', label: entry.group, gate: entry.needs || '' };
    }
    return { kind: 'item', view: entry.view, label: entry.label,
             gate: entry.needs || '' };
  });
}


// ===========================================================================
// THE FIXTURE
// ===========================================================================

async function sweep() {
  await db.query("DELETE FROM ticket WHERE ticket_id LIKE 'TEST-SHELL-%'");
  await db.query("DELETE FROM training WHERE response_id LIKE 'TEST-SHELL%'");
  await db.query("DELETE FROM upload_run WHERE upload_id LIKE 'UPL-TEST-SHELL%'");
}

async function fixture() {
  /*
    THREE TICKETS IN ONE MONTH. Enough that 2099-02 exists in KPI 1's month
    picker, which is all this suite needs of them - it asserts about the
    picker, never about a rate.
  */
  for (let i = 1; i <= 3; i++) {
    await db.query(
      `INSERT INTO ticket (ticket_id, in_charge, service, part, department,
                           affiliate, request_date, completion_date,
                           delay_days, in_dept, in_overall, source_files,
                           last_updated)
       VALUES ($1, 'TEST-SHELL in charge', 'SAP', 'MM', 'MM', 'TEST-SHELL-AFF',
               ($2 || '-10 09:00+06')::timestamptz,
               ($2 || '-10 11:00+06')::timestamptz,
               0, true, true, 'TEST-SHELL overall.xlsx', now())`,
      ['TEST-SHELL-' + i, MONTH]);
  }

  /* One response, so 2099-Q1 exists in KPI 2's quarter picker. */
  await db.query(
    `INSERT INTO training (response_id, month, session_date, module,
                           session_title, trainer, plant, employee_id,
                           employee_name, q1_overall, q2_relevance,
                           q3_knowledge, q4_explanation, q5_materials,
                           q6_confidence, q7_duration, source_file, zone,
                           uploaded_at)
     VALUES ('TEST-SHELL-r1', $1, ($1 || '-15 10:00+06')::timestamptz,
             'Inventory Management', 'TEST-SHELL session', '', '', '', '',
             'Excellent', 'Relevant and useful', 'Excellent', 'Good',
             'Very helpful', 'Much more confident', 'Appropriate',
             'TEST-SHELL Q1-2099 Inventory.xlsx', 'KEPZ', now())`,
    [MONTH]);

  /*
    TWO HISTORY ROWS, one per indicator, each covering exactly one period -
    which is the case where Open Dashboard has a period to hand over. The
    spanning case is covered purely in uploads-ui-test.js; what is being
    tested here is that the handover arrives.
  */
  await db.query(
    `INSERT INTO upload_run (upload_id, uploaded_by, file_names, report_types,
                             departments, rows_in_file, rows_added,
                             date_from, date_to, notes)
     VALUES ('UPL-TEST-SHELL-T', 'TEST-SHELL', 'TEST-SHELL overall.xlsx',
             'OVERALL', 'MM', 3, 3, ($1 || '-01')::date, ($1 || '-28')::date,
             'complete')`,
    [MONTH]);
  await db.query(
    `INSERT INTO upload_run (upload_id, uploaded_by, file_names, report_types,
                             departments, rows_in_file, rows_added,
                             date_from, date_to, notes)
     VALUES ('UPL-TEST-SHELL-F', 'TEST-SHELL',
             'TEST-SHELL Q1-2099 Inventory.xlsx',
             'FEEDBACK', 'MM', 1, 1, ($1 || '-01')::date, ($1 || '-28')::date,
             'complete')`,
    [MONTH]);
}


// ===========================================================================
// DRIVING IT
// ===========================================================================

/** Opens a page already signed in as `role`. */
async function open(p, file, role) {
  const token = signToken('TEST-SHELL-' + role.toLowerCase(), role);
  await p.goto(BASE + '/' + file.split('?')[0]);
  await p.evaluate(function (t) { sessionStorage.setItem('easToken', t); }, token);
  await p.goto(BASE + '/' + file);
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(250);
}

/** The nav as the browser has it: order, label, gate, whether it is showing. */
async function navOnScreen(p) {
  return p.evaluate(function () {
    return Array.prototype.slice.call(
      document.querySelectorAll('.sidebar .nav > *')
    ).map(function (el) {
      const item = el.classList.contains('nav-item');
      return {
        kind: item ? 'item' : 'group',
        view: item ? el.getAttribute('data-view') : '',
        label: item
          ? (el.querySelector('.nav-text') || {}).textContent
          : el.textContent,
        gate: el.hasAttribute('data-master-only') ? 'MASTER'
            : el.hasAttribute('data-admin-only') ? 'ADMIN' : '',
        icon: item
          ? ((el.querySelector('svg') || {}).innerHTML || '').trim()
          : '',
        showing: !el.hidden,
        active: el.classList.contains('is-active'),
        soon: el.hasAttribute('data-soon'),
        title: el.getAttribute('title') || ''
      };
    });
  });
}

function shown(nav) {
  return nav.filter(function (e) { return e.showing; })
            .map(function (e) { return e.view || ('[' + e.label + ']'); });
}


async function main() {
  if (!browser.ready) {
    console.log('');
    console.log('  SKIPPED - no browser to drive.');
    console.log('  ' + browser.skipReason());
    console.log('');
    process.exit(0);
  }

  try {
    const res = await fetch(BASE + '/api/health');
    if (!res.ok) throw new Error('health check answered ' + res.status);
  } catch (err) {
    console.log('');
    console.log('  The API is not answering on ' + BASE + '.');
    console.log('  Start it in Terminal 3 with:  npm start');
    console.log('  (' + err.message + ')');
    console.log('');
    process.exit(1);
  }

  // =======================================================================
  console.log('');
  console.log('  The nav against the original markup');
  // =======================================================================
  const original = navFromIndex();
  const ported = navFromShell();

  check('the original sidebar was found and read',
        original.length > 0 && original.some(function (e) {
          return e.kind === 'item' && e.view === 'kpi1';
        }), JSON.stringify(original.slice(0, 2)));

  /*
    NOTHING WAS LOST OR REORDERED - AND SCREENS THIS SYSTEM ADDS ARE
    ALLOWED, BY NAME.

    This used to compare the two lists as strings, which was exactly right
    while the new sidebar was a port of the old one and nothing else. The
    Annual Leave screen has no counterpart in the Apps Script sidebar, so
    a straight comparison now fails for the one reason that is not a
    fault, and would go on failing for every screen added after it.

    What still has to hold is that the ORIGINAL list appears inside the
    ported one in the original order - a subsequence. A dropped item, a
    renamed item or two items swapped all break that.

    The additions are not waved through: they are collected and compared
    against a list written out here. A screen that turns up in the sidebar
    without somebody adding it to that list is as loud a failure as a
    screen going missing, which is the point - this file exists to stop
    the sidebar drifting away from the one people used for four years.
  */
  const navKey = function (e) { return e.kind + ':' + (e.view || e.label); };

  const at = [];              /* where each original entry landed, in order */
  let from = 0;
  original.forEach(function (was) {
    let hit = -1;
    for (let j = from; j < ported.length; j++) {
      if (navKey(ported[j]) === navKey(was)) { hit = j; break; }
    }
    at.push(hit);
    if (hit >= 0) from = hit + 1;
  });

  const missing = original.filter(function (was, i) { return at[i] < 0; })
    .map(navKey);
  const added = ported.filter(function (now, j) { return at.indexOf(j) === -1; })
    .map(navKey);

  check('EVERY ITEM AND GROUP IS PORTED, IN THE ORIGINAL ORDER',
        original.length > 0 && missing.length === 0,
        (missing.length ? 'missing or out of order: ' +
                          JSON.stringify(missing) : '') +
        '\n    was:  ' + JSON.stringify(original.map(function (e) {
          return e.view || e.label; })) +
        '\n    now:  ' + JSON.stringify(ported.map(function (e) {
          return e.view || e.label; })));

  /*
    THE SCREENS THIS SYSTEM ADDED, LISTED. Annual Leave replaces
    TVL-EAS_Annual_Leave_Dashboard.xlsx, which was a workbook beside the
    Apps Script app rather than part of it, so it is new to the sidebar
    and not a port of anything in it.
  */
  check('  and the only additions are the ones named here',
        JSON.stringify(added) ===
        JSON.stringify(['group:People', 'item:leave']),
        JSON.stringify(added));

  original.forEach(function (was, i) {
    const now = (at[i] >= 0 ? ported[at[i]] : null) || {};
    if (was.kind === 'group') {
      check('the "' + was.label + '" group label and its role gate',
            now.label === was.label && now.gate === was.gate,
            JSON.stringify(now));
      return;
    }
    check(was.view + ': the label still reads "' + was.label + '"',
          now.label === was.label, JSON.stringify(now.label));
    check(was.view + ': the same role is shown it',
          now.gate === was.gate, now.gate + ' vs ' + was.gate);
    check(was.view + ': the icon is the same path data',
          shell.SCREENS.some(function (s) {
            return s.view === was.view;
          }) && iconOf(was.view) === was.icon,
          '\n    was:  ' + was.icon + '\n    now:  ' + iconOf(was.view));
  });

  /*
    THE LABELS THE TOP BAR PRINTS came from a second table in App.html -
    `labels` inside showView - and the two were free to disagree. They are
    one table now, so this checks the merge did not lose a wording.
  */
  const appHtml = readSource('App.html');
  const labelBlock = appHtml.slice(appHtml.indexOf('const labels = {'),
                                   appHtml.indexOf('document.getElementById(\'viewLabel\')'));
  ['kpi1', 'kpi2', 'compare', 'uploads', 'settings', 'master'].forEach(function (view) {
    const found = labelBlock.match(
      new RegExp(view + ':\\s*\'([^\']*)\''));
    const was = found ? found[1].replace(/\\u00b7/g, '\u00b7') : '';
    check('the top bar still calls ' + view + ' "' + was + '"',
          Boolean(was) && shell.labelOf(view) === was,
          JSON.stringify(shell.labelOf(view)) + ' vs ' + JSON.stringify(was));
  });

  /*
    THE ONE NAME THE TWO TABLES DISAGREED ON.

    The nav button in Index.html says 'Help &amp; FAQ'. The labels table in
    showView says 'Help \u00b7 FAQ'. Nobody chose that - they are two
    hand-maintained copies of one name, which is the whole reason for
    merging them into one. The nav's wording won, because that is the one
    people read every day rather than once in a corner of the top bar.
    Asserted so it reads as a decision instead of a difference nobody
    noticed.
  */
  const helpInBar = ((labelBlock.match(/help:\s*'([^']*)'/) || [])[1] || '')
    .replace(/\\u00b7/g, '\u00b7');
  check('THE TWO TABLES DISAGREED ON EXACTLY ONE NAME, AND IT WAS HELP\'S',
        helpInBar === 'Help \u00b7 FAQ' && shell.labelOf('help') === 'Help & FAQ',
        JSON.stringify(helpInBar) + ' in the bar, ' +
        JSON.stringify(shell.labelOf('help')) + ' in the nav');

  /*
    THE SCREENS STILL TO COME, and the ones that have arrived. This list
    shrinks as the port goes on, and keeping it here rather than counting
    them is deliberate: when the last one lands, this check is what says
    so.
  */
  check('EVERY SCREEN IN THE SIDEBAR HAS A PAGE NOW',
        shell.urlFor('home') === 'portal.html' &&
        shell.urlFor('master') === 'master.html' &&
        shell.urlFor('compare') === 'compare.html' &&
        shell.urlFor('settings') === 'summary.html' &&
        shell.urlFor('help') === 'help.html' &&
        shell.urlFor('kpi1') === 'kpi1.html' &&
        shell.urlFor('kpi2') === 'kpi2.html' &&
        shell.urlFor('uploads') === 'uploads.html',
        JSON.stringify(['home', 'master', 'compare', 'settings', 'help',
                        'kpi1', 'kpi2', 'uploads'].map(shell.urlFor)));
  /*
    AND THE LIST IS EMPTY, which is what this check was put here to say.
    It read "when the last one lands, this check is what says so" while
    there were six to go. Home was the last, and it is the portal.
  */
  check('AND THE LIST OF SCREENS STILL TO COME IS EMPTY',
        shell.SCREENS.filter(function (e) {
          return e.view && !e.href;
        }).length === 0,
        JSON.stringify(shell.SCREENS.filter(function (e) {
          return e.view && !e.href; }).map(function (e) { return e.view; })));
  /*
    THE MECHANISM STAYS, WITH NOTHING USING IT. urlFor still answers '' for
    a name it does not know and goTo still refuses to navigate on one -
    which is what stops a typo in a data-view sending somebody to
    "undefined.html", and is the only part of this that was ever about
    more than the port being unfinished.
  */
  check('and a name the shell does not know still goes nowhere',
        shell.urlFor('nothing-like-this') === '' &&
        shell.urlFor('summary') === '',
        JSON.stringify([shell.urlFor('nothing-like-this'),
                        shell.urlFor('summary')]));
  check('and one that has a page carries the period into the query',
        shell.urlFor('kpi1', '2026-05') === 'kpi1.html?period=2026-05' &&
        shell.urlFor('kpi2', '2026-Q2') === 'kpi2.html?period=2026-Q2');
  check('A PERIOD IS ESCAPED ON THE WAY INTO THE URL',
        shell.urlFor('kpi1', 'a b&c') === 'kpi1.html?period=a%20b%26c',
        shell.urlFor('kpi1', 'a b&c'));


  await sweep();
  await fixture();

  const b = await browser.launch();
  const context = await b.newContext();
  const p = await context.newPage();

  const thrown = [];
  const badRequests = [];
  /*
    One block below breaks a call deliberately, to see what the top bar does
    about it. The watchers are told to look away for exactly that block -
    otherwise the suite's own fixture fails the suite's own network check.
  */
  let breakingOnPurpose = false;
  p.on('pageerror', function (err) { thrown.push(String(err.message || err)); });
  p.on('console', function (m) {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) {
      thrown.push(m.text());
    }
  });
  p.on('response', function (r) {
    if (breakingOnPurpose) return;
    if (r.status() >= 400) badRequests.push(r.status() + ' ' + r.url());
  });
  p.on('requestfailed', function (r) {
    if (breakingOnPurpose) return;
    const why = (r.failure() || {}).errorText || '';
    if (/ERR_ABORTED/.test(why)) return;
    badRequests.push('could not be reached: ' + r.url() + ' (' + why + ')');
  });


  // =======================================================================
  console.log('');
  console.log('  Before anybody has signed in');
  // =======================================================================
  await p.goto(BASE + '/uploads.html');
  await p.evaluate(function () { sessionStorage.removeItem('easToken'); });
  await p.goto(BASE + '/uploads.html');
  await p.waitForSelector('#signinCard:not([hidden])', { timeout: 20000 });

  check('the sign-in card has the screen to itself',
        await p.isVisible('#signinCard') && await p.isHidden('#appRoot'));
  check('THE SIDEBAR IS BUILT BUT NOT SHOWN, as #appRoot is in Index.html',
        await p.evaluate(function () {
          return Boolean(document.querySelector('.sidebar .nav .nav-item'));
        }) && await p.isHidden('.sidebar'));
  check('and Sign out exists to be bound to, hidden with the rest of it',
        await p.evaluate(function () {
          return Boolean(document.getElementById('signOut'));
        }));

  /*
    AND THE ROOT GOES SOMEWHERE. The single-page original never had to
    answer what is at '/', because '/' was the whole app. homeView() in
    App.html answers it anyway - "the portal's Home when there is a portal,
    and KPI 1 when there is not" - and there is no portal yet.
  */
  await p.goto(BASE + '/');
  check('THE ROOT LANDS ON THE DASHBOARD, as homeView says it should when ' +
        'there is no portal',
        /\/kpi1\.html$/.test(p.url()), p.url());


  // =======================================================================
  console.log('');
  console.log('  While the server is still being asked who you are');
  // =======================================================================
  /*
    THE SHELL STAYS HIDDEN UNTIL BOOT ANSWERS, and the window is real: the
    token is in sessionStorage, so the page is going to come up, but nobody
    knows the role yet. Reveal the shell now and you get a sidebar with the
    admin items missing, a badge reading VIEWER and a name reading '-',
    for as long as the request takes - then it all rearranges itself.

    HOW THIS ASSERTION CAME TO EXIST. A mutation flipped `app.hidden = true`
    to false in mount() and the suite did not notice, because on the
    no-token path signedOut() hides it a moment later and covered the
    mutation up. The uncovered case is this one, and it needed the boot
    request held open to be looked at.
  */
  await p.route('**/api/uploads/boot', async function (route) {
    await new Promise(function (done) { setTimeout(done, 1500); });
    await route.continue();
  });

  const bootToken = signToken('TEST-SHELL-master', 'MASTER');
  await p.goto(BASE + '/uploads.html');
  await p.evaluate(function (t) { sessionStorage.setItem('easToken', t); },
                   bootToken);
  const navigating = p.goto(BASE + '/uploads.html');
  await p.waitForSelector('#appRoot', { state: 'attached', timeout: 20000 });
  check('THE SHELL DOES NOT APPEAR BEFORE THE SERVER HAS SAID WHO YOU ARE',
        await p.evaluate(function () {
          return document.getElementById('appRoot').hidden &&
                 document.getElementById('page').hidden;
        }));
  await navigating;
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  check('and then it does',
        await p.isVisible('#appRoot') && await p.isVisible('.sidebar'));
  await p.unroute('**/api/uploads/boot');


  // =======================================================================
  console.log('');
  console.log('  Signed in as MASTER');
  // =======================================================================
  await open(p, 'uploads.html', 'MASTER');

  check('THE PAGE NOW SITS INSIDE THE SHELL',
        await p.evaluate(function () {
          const page = document.getElementById('page');
          return Boolean(page.closest('.content')) &&
                 Boolean(page.closest('.main')) &&
                 Boolean(page.closest('#appRoot'));
        }));
  check('the brand block says which system and which version',
        (await p.textContent('#brandName')).length > 0 &&
        /^v/.test(await p.textContent('#brandVersion')),
        await p.textContent('#brandName') + ' / ' +
        await p.textContent('#brandVersion'));
  check('the top bar names who is signed in',
        (await p.textContent('#operatorName')) === 'TEST-SHELL-master',
        await p.textContent('#operatorName'));
  check('the badge says MASTER',
        (await p.textContent('#roleBadge')) === 'MASTER',
        await p.textContent('#roleBadge'));
  check('and it is marked as both, because MASTER outranks ADMIN',
        await p.evaluate(function () {
          const el = document.getElementById('roleBadge');
          return el.classList.contains('is-admin') &&
                 el.classList.contains('is-master');
        }));
  /*
    THE THREE CONTROLS THE DASHBOARD BAR WAS MISSING.

    Index.html's top bar carries a presence dot, an Away button and Back.
    This shell had none of them: presence was genuinely not ported when it
    was written, and Back was dropped on the reasoning that the browser's
    own Back does the job now that every screen is a page.

    Presence is ported - the portal bar has had it for weeks - so the
    dashboard was the one place in the system that could not tell you
    whether you were showing as away. Index.html's own comment is the
    argument: both shells carry it because whichever one you are looking
    at is the one that has to tell you the truth about yourself.
  */
  check('THE PRESENCE DOT IS IN THE BAR and says you are at your desk',
        await p.evaluate(function () {
          const dot = document.getElementById('presDot');
          return Boolean(dot) && !dot.hidden &&
                 dot.getAttribute('data-state') === 'ACTIVE';
        }),
        await p.evaluate(function () {
          const d = document.getElementById('presDot');
          return d ? (d.hidden ? 'hidden' : d.getAttribute('data-state'))
                   : 'not there';
        }));
  check('the Away button is there, and reads Away while you are at the desk',
        (await p.textContent('#awayBtn')).trim() === 'Away' &&
        await p.isVisible('#awayBtn'));

  await p.click('#awayBtn');
  await p.waitForTimeout(150);
  /*
    THE BUTTON SAYS WHAT IT WILL DO, so once you are away it reads Back.
    Reading 'Away' while away is the one wording that cannot be acted on.
  */
  check('PRESSING IT TURNS THE DOT AWAY and the button reads Back',
        await p.evaluate(function () {
          return document.getElementById('presDot')
                   .getAttribute('data-state') === 'AWAY' &&
                 document.getElementById('awayBtn').textContent.trim() ===
                   'Back';
        }),
        await p.textContent('#awayBtn'));
  check('  and it is marked pressed, so a screen reader says so too',
        (await p.getAttribute('#awayBtn', 'aria-pressed')) === 'true');

  await p.click('#awayBtn');
  await p.waitForTimeout(150);
  check('and pressing it again comes back to the desk',
        await p.evaluate(function () {
          return document.getElementById('presDot')
                   .getAttribute('data-state') === 'ACTIVE' &&
                 document.getElementById('awayBtn').textContent.trim() ===
                   'Away';
        }));

  /*
    BACK IS NOT THERE WHEN THERE IS NOWHERE TO GO. This page was opened
    directly, so the previous history entry is not one of these screens and
    pressing Back would leave the system - which is worse than no button.
  */
  check('BACK IS ABSENT when you arrived here directly',
        await p.isHidden('#backBtn'));

  /*
    AND IT IS THERE WHEN THERE IS SOMEWHERE TO GO, which is the half that
    makes the check above mean anything. Absent-when-there-is-nowhere
    passes just as well when the button is broken and never appears at
    all, so both directions are driven: navigate from one screen to
    another, and Back arrives naming the one just left.
  */
  await p.click('.nav-item[data-href="kpi1.html"]');
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(250);
  check('BACK ARRIVES once one screen has been left for another',
        await p.isVisible('#backBtn'));
  check('  and it says where it goes, before it is pressed',
        (await p.getAttribute('#backBtn', 'title')) === 'Back to Data Uploads',
        await p.getAttribute('#backBtn', 'title'));

  await open(p, 'uploads.html', 'MASTER');

  check('the top bar names the screen',
        (await p.textContent('#viewLabel')) === 'Data Uploads',
        await p.textContent('#viewLabel'));
  check('and the Data Uploads item is the lit one',
        await p.evaluate(function () {
          const lit = document.querySelectorAll('.nav-item.is-active');
          return lit.length === 1 && lit[0].getAttribute('data-view') === 'uploads';
        }));

  let nav = await navOnScreen(p);
  check('A MASTER IS SHOWN EVERY ITEM, Accounts and Administration included',
        JSON.stringify(shown(nav)) ===
        JSON.stringify(['home', '[Indicators]', 'kpi1', 'kpi2', 'compare',
                        '[Data]', 'uploads', 'settings', 'help',
                        '[Administration]', 'master']),
        JSON.stringify(shown(nav)));
  /*
    THE ICONS AS THE BROWSER ACTUALLY HAS THEM.

    Compared THROUGH THE DOM, not as text. '<path d="..."/>' goes in and
    '<path d="..."></path>' comes back out: the browser re-serialises the
    markup it parsed, so a string comparison fails on every single icon
    while every single icon is correct. Both sides are parsed by the same
    browser and the results compared, which is the only version of this
    question that has a meaningful answer.
  */
  const wrongIcons = await p.evaluate(function (want) {
    const NS = 'http://www.w3.org/2000/svg';
    return Object.keys(want).filter(function (view) {
      const item = document.querySelector('.nav-item[data-view="' + view + '"]');
      if (!item) return true;
      const expected = document.createElementNS(NS, 'svg');
      expected.innerHTML = want[view];
      return expected.innerHTML.trim() !==
             item.querySelector('svg').innerHTML.trim();
    });
  }, nav.filter(function (e) { return e.kind === 'item'; })
        .reduce(function (acc, e) { acc[e.view] = iconOf(e.view); return acc; }, {}));
  check('the icons in the browser are the ones the original drew',
        wrongIcons.length === 0, JSON.stringify(wrongIcons));
  /*
    NOTHING IS MARKED "not ported yet" ANY MORE. This check used to walk
    the ones that were; the list emptied when Home landed, so it says that
    instead - vacuously passing over an empty list would have been a check
    that stopped meaning anything without anybody noticing.
  */
  check('NOT ONE ITEM IN THE SIDEBAR IS STILL WAITING FOR ITS SCREEN',
        nav.filter(function (e) { return e.soon; }).length === 0,
        JSON.stringify(nav.filter(function (e) { return e.soon; })
                          .map(function (e) { return e.view + ': ' + e.title; })));
  /*
    EVERY ITEM IS SHOWING FOR A MASTER - EXCEPT ANNUAL LEAVE.

    Annual Leave is not gated on a role. It is gated on account.leave_access,
    a per-account tick the Accounts screen sets, because two named people
    record leave and being a MASTER is not the same question. The token
    this file signs is for TEST-SHELL-master, an employee id that is not in
    the account table at all, so the honest answer for it is no - and the
    item staying hidden is the gate working, not the sidebar failing.

    So the exemption is named rather than letting .every() quietly go on
    passing, and both directions are driven below: hidden without the tick,
    shown with it.
  */
  const hiddenItems = nav.filter(function (e) {
    return e.kind === 'item' && !e.showing;
  }).map(function (e) { return e.view; });
  check('and every one of them is enabled and showing, bar Annual Leave',
        JSON.stringify(hiddenItems) === JSON.stringify(['leave']),
        JSON.stringify(hiddenItems));

  /*
    AND THE OTHER DIRECTION, which is what makes the line above mean
    anything: "leave is hidden" passes just as well for an item that is
    broken and never appears for anybody. Signed in as an account that
    really does hold leave_access, the item has to be there.
  */
  const withLeave = await db.query(
    'SELECT employee_id, role FROM account WHERE leave_access LIMIT 1');
  if (!withLeave.length) {
    console.log('    - skipped: no account on this database holds ' +
                'leave_access, so the other direction cannot be driven');
  } else {
    const tok = signToken(withLeave[0].employee_id, withLeave[0].role);
    await p.goto(BASE + '/uploads.html');
    await p.evaluate(function (t) {
      sessionStorage.setItem('easToken', t);
    }, tok);
    await p.goto(BASE + '/uploads.html');
    await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
    /* the gate is a fetch, so it lands a moment after the sidebar does */
    await p.waitForTimeout(1200);
    check('AND ANNUAL LEAVE APPEARS FOR AN ACCOUNT THAT HOLDS THE TICK',
          await p.evaluate(function () {
            const el = document.querySelector('.nav-item[data-view="leave"]');
            return !!el && !el.hidden;
          }),
          'signed in as ' + withLeave[0].role);
    /* back to the MASTER the rest of this section is written against */
    await open(p, 'uploads.html', 'MASTER');
    nav = await navOnScreen(p);
  }
  check('HOME IS FIRST, because it is the front door and the portal is ' +
        'where people land after signing in',
        shown(nav)[0] === 'home', JSON.stringify(shown(nav).slice(0, 2)));


  // =======================================================================
  console.log('');
  console.log('  The count beside Help');
  // =======================================================================
  /*
    showHelpBadge in App.html, where it was one screen's business because
    there was one screen. Here it belongs to the shell: the badge has to be
    right on the five pages that are NOT Help, since nobody goes looking in
    the inbox to find out whether there is anything in the inbox.
  */
  const badge = async function (n) {
    return p.evaluate(function (want) {
      easShell.setBadge('help', want);
      const el = document.getElementById('helpBadge');
      return { hidden: el.hidden, text: el.textContent, title: el.title };
    }, n);
  };

  check('ZERO HIDES IT - a badge reading 0 is a badge saying "look here" ' +
        'about nothing, and then the 3 is ignored too',
        (await badge(0)).hidden === true && (await badge(null)).hidden === true);
  check('one is shown, and the hover reads as one',
        await (async function () {
          const b = await badge(1);
          return !b.hidden && b.text === '1' &&
                 b.title === '1 conversation is waiting for a reply';
        }()));
  check('and several read as several',
        await (async function () {
          const b = await badge(4);
          return b.text === '4' &&
                 b.title === '4 conversations are waiting for a reply';
        }()));
  check('A HUNDRED READS 99+ - a sidebar item is not wide enough for a real ' +
        'number, and the exact count stopped mattering long before then',
        (await badge(100)).text === '99+' && (await badge(99)).text === '99');
  check('it comes back down as well as up',
        (await badge(0)).hidden === true);
  check('and asking for a screen that has no badge does nothing rather ' +
        'than throwing - a shared poll should not have to ask who is looking',
        await p.evaluate(function () {
          easShell.setBadge('kpi1', 3);
          easShell.setBadge('nothing-like-this', 3);
          return true;
        }));

  /*
    AND THE COUNT IS ASKED FOR WITH THE TOKEN THE BOOT WAS MADE WITH.

    A boot is a round trip. Anything that replaces the token while it is
    in flight - signing out, a password change, this suite driving two
    roles through one tab - used to leave the shell reading the NEW token
    out of storage and sending it against the role the OLD boot had just
    reported. The server answered 403, correctly, on a screen where
    nobody had done anything wrong.

    Every screen passes `token` into signedIn now. These two drive the
    shell directly, which is the only way to hold the two apart.
  */
  const badgeCall = await p.evaluate(async function () {
    const sent = [];
    const realFetch = window.fetch;
    window.fetch = function (url, opts) {
      if (String(url).indexOf('/api/messages/waiting') !== -1) {
        sent.push(((opts || {}).headers || {}).Authorization || '');
        return Promise.resolve({ json: function () {
          return Promise.resolve({ ok: true, waiting: 7 });
        } });
      }
      return realFetch.apply(window, arguments);
    };
    const realToken = sessionStorage.getItem('easToken');
    try {
      /*
        A DIFFERENT TOKEN IN STORAGE FROM THE ONE THE BOOT CARRIES, which
        is the whole point of the check - and the real one is put back in
        the finally, because every section after this one signs in with
        it. Leaving a made-up token here broke the next screen to load.
      */
      sessionStorage.setItem('easToken', 'TOKEN-FROM-STORAGE');
      easShell.signedIn({ role: 'ADMIN', username: 'x',
                          token: 'TOKEN-THE-BOOT-USED' });
      await new Promise(function (r) { setTimeout(r, 120); });

      // And a boot that already knows the number asks for nothing at all.
      const before = sent.length;
      easShell.signedIn({ role: 'ADMIN', username: 'x',
                          token: 'TOKEN-THE-BOOT-USED', waiting: 2 });
      await new Promise(function (r) { setTimeout(r, 120); });

      return { sent: sent, askedAgain: sent.length - before,
               painted: document.getElementById('helpBadge').textContent };
    } finally {
      window.fetch = realFetch;
      if (realToken === null) sessionStorage.removeItem('easToken');
      else sessionStorage.setItem('easToken', realToken);
    }
  });
  check('THE BADGE IS ASKED FOR WITH THE BOOT\'S OWN TOKEN, not whatever ' +
        'is in storage when the reply lands',
        badgeCall.sent.length === 1 &&
        badgeCall.sent[0] === 'Bearer TOKEN-THE-BOOT-USED',
        JSON.stringify(badgeCall.sent));
  check('AND A BOOT THAT ALREADY COUNTED THEM ASKS FOR NOTHING',
        badgeCall.askedAgain === 0 && badgeCall.painted === '2',
        JSON.stringify([badgeCall.askedAgain, badgeCall.painted]));
  /**
   * How many times the shell asks for the count, under one set of
   * conditions. Counted rather than intercepted, so nothing here can
   * leave a stub behind on a shared page.
   */
  const asksFor = async function (boot, clearStorage) {
    return p.evaluate(async function (o) {
      let asked = 0;
      const realFetch = window.fetch;
      const realToken = sessionStorage.getItem('easToken');
      window.fetch = function (url) {
        if (String(url).indexOf('/api/messages/waiting') !== -1) asked++;
        return realFetch.apply(window, arguments);
      };
      try {
        if (o.clear) sessionStorage.removeItem('easToken');
        easShell.signedIn(o.boot);
        await new Promise(function (r) { setTimeout(r, 120); });
        return asked;
      } finally {
        window.fetch = realFetch;
        if (realToken === null) sessionStorage.removeItem('easToken');
        else sessionStorage.setItem('easToken', realToken);
      }
    }, { boot: boot, clear: Boolean(clearStorage) });
  };

  check('a viewer is never asked for either, since the count is refused ' +
        'to them and the badge is not in their sidebar',
        (await asksFor({ role: 'USER', username: 'x',
                         token: 'TOKEN-THE-BOOT-USED' })) === 0);
  /*
    AND WITH NO TOKEN ANYWHERE, NOTHING IS SENT. An Authorization header
    reading "Bearer " is a 401 the server has to answer and a red line in
    the console, to ask a question nobody could have answered.
  */
  check('nor is anything asked for when there is no token to ask with',
        (await asksFor({ role: 'ADMIN', username: 'x' }, true)) === 0);

  /*
    AND BACK TO A REAL SIGN-IN. The three checks above handed the shell
    made-up boots, the last of them a viewer's, which left the sidebar
    gated for a viewer. Everything below clicks through that sidebar.
  */
  await open(p, 'uploads.html', 'MASTER');


  // =======================================================================
  console.log('');
  console.log('  Clicking around');
  // =======================================================================
  await p.click('.nav-item[data-view="kpi1"]');
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  check('KPI 1 opens KPI 1',
        /\/kpi1\.html$/.test(p.url().split('?')[0]), p.url());
  check('and KPI 1 is now the lit item',
        await p.evaluate(function () {
          const lit = document.querySelector('.nav-item.is-active');
          return lit && lit.getAttribute('data-view') === 'kpi1';
        }));
  check('and the top bar changed with it',
        (await p.textContent('#viewLabel')) === 'KPI 1 \u00b7 ITSM',
        await p.textContent('#viewLabel'));

  await p.click('.nav-item[data-view="kpi2"]');
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  check('KPI 2 opens KPI 2',
        /\/kpi2\.html$/.test(p.url().split('?')[0]), p.url());

  /*
    THE BROWSER'S OWN BACK, which is the whole reason these are separate
    pages. In the original it would have left the app entirely.
  */
  await p.goBack();
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  check('AND THE BROWSER\'S BACK BUTTON WALKS BACK THROUGH THEM',
        /\/kpi1\.html$/.test(p.url().split('?')[0]), p.url());

  await p.click('.nav-item[data-view="compare"]');
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  check('Comparison opens Comparison',
        /\/compare\.html$/.test(p.url().split('?')[0]), p.url());

  await p.click('.nav-item[data-view="settings"]');
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  check('Summary opens Summary',
        /\/summary\.html$/.test(p.url().split('?')[0]), p.url());
  /*
    THE INTERNAL NAME IS STILL `settings`, which is the point of keeping it:
    a bookmark saved from the spreadsheet version carries ?view=settings,
    and this is the assertion that catches anybody tidying it to `summary`
    and breaking every one of them.
  */
  check('and the nav item is still called settings underneath',
        await p.evaluate(function () {
          const lit = document.querySelector('.nav-item.is-active');
          return lit && lit.getAttribute('data-view') === 'settings';
        }));

  /*
    AND HOME LEAVES FOR THE OTHER SHELL. It was the last unported screen on
    this list and it is the portal: a different stylesheet, a different
    chrome, a different set of pages. In Apps Script this hop swaps
    #appRoot for #portalRoot inside one document; here it is a navigation,
    and the session goes with it because both shells read the same token
    out of the same sessionStorage.
  */
  await p.click('.nav-item[data-view="home"]');
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  check('HOME OPENS THE PORTAL, which is the other shell',
        /\/portal\.html$/.test(p.url().split('?')[0]), p.url());
  check('AND THE SESSION CAME WITH IT - one token, two shells, no second ' +
        'sign-in',
        (await p.textContent('#portalWho')) === 'TEST-SHELL-master',
        await p.textContent('#portalWho'));
  check('the dashboard sidebar is not on it; the portal has its own nav',
        (await p.evaluate(function () {
          return document.querySelectorAll('.sidebar').length;
        })) === 0 &&
        (await p.evaluate(function () {
          return document.querySelectorAll('.portal-tab').length;
        })) > 0);

  /*
    AND BACK AGAIN, by the tab that exists for it. Portal.html: "KPI Engine
    carries data-view='kpi1'. There is no #view-kpi1 inside this file, so
    the router finds it in the dashboard shell and hands over."
  */
  await p.click('.portal-tab[data-view="kpi1"]');
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  check('AND KPI ENGINE HANDS BACK TO THE DASHBOARD',
        /\/kpi1\.html$/.test(p.url().split('?')[0]), p.url());
  check('still signed in, still the same person',
        (await p.textContent('#operatorName')) === 'TEST-SHELL-master',
        await p.textContent('#operatorName'));

  /*
    A NAME THE SHELL DOES NOT KNOW still goes nowhere. This is what the
    unported-screen check became: nothing is unported any more, but goTo
    still has to refuse a view it cannot place, which is what stops a typo
    in a data-view navigating to "undefined.html".
  */
  const before = p.url();
  check('a view the shell cannot place is refused rather than guessed at',
        (await p.evaluate(function () {
          return easShell.goTo('nothing-like-this');
        })) === false);
  await p.waitForTimeout(250);
  check('and it did not navigate anywhere', p.url() === before, p.url());


  // =======================================================================
  console.log('');
  console.log('  The collapse');
  // =======================================================================
  check('the sidebar starts at full width',
        await p.evaluate(function () {
          return !document.getElementById('appRoot').classList.contains('is-collapsed');
        }));
  await p.click('#collapseBtn');
  check('and collapses to an icon strip',
        await p.evaluate(function () {
          return document.getElementById('appRoot').classList.contains('is-collapsed');
        }));
  check('the labels go, the icons stay',
        await p.evaluate(function () {
          const item = document.querySelector('.nav-item[data-view="kpi1"]');
          return getComputedStyle(item.querySelector('.nav-text')).display === 'none' &&
                 getComputedStyle(item.querySelector('svg')).display !== 'none';
        }));

  await p.click('.nav-item[data-view="uploads"]');
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  check('IT IS STILL COLLAPSED ON THE NEXT SCREEN - every screen is a fresh ' +
        'document now, so this had to be remembered on purpose',
        await p.evaluate(function () {
          return document.getElementById('appRoot').classList.contains('is-collapsed');
        }));
  await p.click('#collapseBtn');
  check('and opening it again sticks too',
        await p.evaluate(function () {
          return !document.getElementById('appRoot').classList.contains('is-collapsed') &&
                 !sessionStorage.getItem('easNavCollapsed');
        }));


  // =======================================================================
  console.log('');
  console.log('  Open Dashboard, which is the handover');
  // =======================================================================
  const targets = await p.evaluate(function () {
    const rows = Array.prototype.slice.call(
      document.querySelectorAll('#uploadTable tbody tr'));
    const find = function (needle) {
      const row = rows.filter(function (tr) {
        return (tr.dataset.files || '').indexOf(needle) !== -1;
      })[0];
      return row ? window.__uploadsScreen.dashboardFor(row) : null;
    };
    return { tickets: find('TEST-SHELL overall'),
             feedback: find('TEST-SHELL Q1-2099') };
  });
  check('the ticket upload points at KPI 1, on the month it covers',
        targets.tickets && targets.tickets.view === 'kpi1' &&
        targets.tickets.key === MONTH,
        JSON.stringify(targets.tickets));
  check('THE KEY IS THE MACHINE FORM AND THE LABEL IS THE READABLE ONE',
        targets.tickets && targets.tickets.period === 'February 2099',
        JSON.stringify(targets.tickets));
  check('the feedback upload points at KPI 2, on the quarter its name gives',
        targets.feedback && targets.feedback.view === 'kpi2' &&
        targets.feedback.key === QUARTER,
        JSON.stringify(targets.feedback));

  await p.evaluate(function () {
    const rows = Array.prototype.slice.call(
      document.querySelectorAll('#uploadTable tbody tr'));
    const row = rows.filter(function (tr) {
      return (tr.dataset.files || '').indexOf('TEST-SHELL overall') !== -1;
    })[0];
    row.querySelector('[data-open]').click();
  });
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  check('AND CLICKING IT OPENS THE SCREEN ON THAT PERIOD, rather than ' +
        'describing where it would have gone',
        /\/kpi1\.html\?period=2099-02$/.test(p.url()), p.url());

  /*
    AND THE FEEDBACK ROW GOES SOMEWHERE ELSE.

    This one is here because a mutation put it here. Sending every upload
    to KPI 1 - ignoring the view dashboardFor worked out - survived a whole
    run, because the only button being clicked was the ticket row's, and
    the ticket row's answer IS kpi1. The pure check knew the answer was
    kpi2; nothing checked that the click acted on it.
  */
  await open(p, 'uploads.html', 'MASTER');
  await p.evaluate(function () {
    const rows = Array.prototype.slice.call(
      document.querySelectorAll('#uploadTable tbody tr'));
    const row = rows.filter(function (tr) {
      return (tr.dataset.files || '').indexOf('TEST-SHELL Q1-2099') !== -1;
    })[0];
    row.querySelector('[data-open]').click();
  });
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  check('A FEEDBACK UPLOAD OPENS KPI 2, on the quarter its filename names',
        /\/kpi2\.html\?period=2099-Q1$/.test(p.url()), p.url());

  // Back to KPI 1 on its period, for the two checks below.
  await open(p, 'kpi1.html?period=' + MONTH, 'MASTER');


  // =======================================================================
  console.log('');
  console.log('  A screen opened on a period');
  // =======================================================================
  check('KPI 1 opened on the month the URL named',
        /February 2099/.test(await p.textContent('#monthPickerLabel')),
        await p.textContent('#monthPickerLabel'));

  await open(p, 'kpi1.html?period=' + STALE_MONTH, 'MASTER');
  check('A MONTH WITH NO DATA FALLS BACK TO ALL MONTHS, not to an empty screen',
        /^All months/.test((await p.textContent('#monthPickerLabel')).trim()),
        await p.textContent('#monthPickerLabel'));

  /*
    AND THE URL BEATS THE REMEMBERED MONTH, which is the half of "the URL
    wins, and it wins last" that was not being tested.

    A mutation made the URL lose whenever a saved filter existed and nothing
    noticed, because nothing had put one there: the saved month is written
    when somebody changes the picker, and the suite never had. So one is
    planted here on purpose, set to every month, and the URL asked for one.
  */
  await p.goto(BASE + '/kpi1.html');
  await p.evaluate(function (t) {
    sessionStorage.setItem('easToken', t);
    sessionStorage.setItem('easKpi1Filters', JSON.stringify({ month: 'ALL' }));
  }, signToken('TEST-SHELL-master', 'MASTER'));
  await p.goto(BASE + '/kpi1.html?period=' + MONTH);
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(250);
  check('THE URL BEATS THE MONTH SOMEBODY WAS LAST LOOKING AT',
        /February 2099/.test(await p.textContent('#monthPickerLabel')),
        await p.textContent('#monthPickerLabel'));
  await p.evaluate(function () {
    sessionStorage.removeItem('easKpi1Filters');
  });

  await open(p, 'kpi2.html?period=' + QUARTER, 'MASTER');
  check('KPI 2 opened on the quarter the URL named',
        (await p.inputValue('#kpi2Month')) === QUARTER,
        await p.inputValue('#kpi2Month'));

  await open(p, 'kpi2.html?period=' + STALE_QUARTER, 'MASTER');
  check('and a quarter with no feedback falls back to all quarters',
        (await p.inputValue('#kpi2Month')) === 'ALL',
        await p.inputValue('#kpi2Month'));


  // =======================================================================
  console.log('');
  console.log('  Signed in as ADMIN');
  // =======================================================================
  await open(p, 'uploads.html', 'ADMIN');
  nav = await navOnScreen(p);
  check('an admin is shown Help, because the inbox is theirs',
        shown(nav).indexOf('help') !== -1, JSON.stringify(shown(nav)));
  check('AND IS NOT SHOWN ACCOUNTS, nor the group label above it',
        shown(nav).indexOf('master') === -1 &&
        shown(nav).indexOf('[Administration]') === -1,
        JSON.stringify(shown(nav)));
  check('the badge says ADMIN',
        (await p.textContent('#roleBadge')) === 'ADMIN',
        await p.textContent('#roleBadge'));


  // =======================================================================
  console.log('');
  console.log('  Signed in as a viewer');
  // =======================================================================
  await open(p, 'uploads.html', 'USER');
  nav = await navOnScreen(p);
  check('a viewer is shown the indicators and the data screens',
        shown(nav).indexOf('kpi1') !== -1 &&
        shown(nav).indexOf('uploads') !== -1,
        JSON.stringify(shown(nav)));
  check('AND NEITHER HELP NOR ACCOUNTS',
        shown(nav).indexOf('help') === -1 &&
        shown(nav).indexOf('master') === -1,
        JSON.stringify(shown(nav)));
  /*
    USER IS WHAT THE DATABASE CALLS THE ROLE; VIEWER IS WHAT THE BADGE SAYS.
    applyRole in App.html does the same translation, and for the same
    reason: "USER" beside somebody's own name tells them nothing.
  */
  check('the badge reads VIEWER rather than USER',
        (await p.textContent('#roleBadge')) === 'VIEWER',
        await p.textContent('#roleBadge'));
  check('and it is marked as neither admin nor master',
        await p.evaluate(function () {
          const el = document.getElementById('roleBadge');
          return !el.classList.contains('is-admin') &&
                 !el.classList.contains('is-master');
        }));


  // =======================================================================
  console.log('');
  console.log('  When a call does not come back');
  // =======================================================================
  /*
    THE DOT IN THE TOP BAR, which is the only thing on the screen whose job
    is to say that what you are reading might be wrong. onError in App.html
    ends with setLive(false) for every error but an expired session, and
    nothing anywhere calls setLive(true) - so it goes one way and stays
    there until the page is reloaded. A dot that always says Live is worse
    than no dot, because it is an assurance.

    The history call is refused and the boot call is not, so the screen
    comes up and then finds out. That is the shape of the real failure:
    figures on screen, and no way to know they are stale.
  */
  await open(p, 'uploads.html', 'MASTER');
  check('the dot says Live while the calls are coming back',
        (await p.textContent('#liveText')) === 'Live' &&
        !(await p.evaluate(function () {
          return document.getElementById('liveDot').classList.contains('is-busy');
        })));

  /*
    AND AN EXPIRED SESSION IS NOT A DEAD SERVER.

    onError in App.html opens with the exception before it does anything
    else: "A session that ran out is not an error to report, it is a
    sign-in to ask for." It matters because the two look identical from
    inside the page - both are a call that did not give you what you asked
    for - and they call for opposite things. One wants the password typed
    again. The other wants nobody to trust the figures on screen.

    Making the dot red for both survived a mutation run, so it is asserted
    now: the session ends, the sign-in card comes back, and the dot has
    nothing to say about it.
  */
  breakingOnPurpose = true;
  await p.route('**/api/uploads', function (route) {
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: 'Your session has ended.' })
    });
  });
  await p.goto(BASE + '/uploads.html');
  await p.evaluate(function (t) { sessionStorage.setItem('easToken', t); },
                   signToken('TEST-SHELL-master', 'MASTER'));
  await p.goto(BASE + '/uploads.html');
  await p.waitForSelector('#signinCard:not([hidden])', { timeout: 20000 });
  check('AN EXPIRED SESSION ASKS FOR THE PASSWORD, it does not blame the server',
        (await p.textContent('#liveText')) === 'Live' &&
        !(await p.evaluate(function () {
          return document.getElementById('liveDot').classList.contains('is-busy');
        })),
        await p.textContent('#liveText'));
  await p.unroute('**/api/uploads');

  await p.route('**/api/uploads', function (route) {
    route.abort('connectionrefused');
  });
  await open(p, 'uploads.html', 'MASTER');
  await p.waitForFunction(function () {
    return document.getElementById('liveText').textContent !== 'Live';
  }, null, { timeout: 20000 });
  check('AND SAYS ERROR WHEN ONE DOES NOT',
        (await p.textContent('#liveText')) === 'Error',
        await p.textContent('#liveText'));
  check('with the dot marked, so it reads at a glance',
        await p.evaluate(function () {
          return document.getElementById('liveDot').classList.contains('is-busy');
        }));
  check('and the screen is still up, rather than thrown away',
        await p.isVisible('#page'));
  await p.unroute('**/api/uploads');
  breakingOnPurpose = false;


  // =======================================================================
  console.log('');
  console.log('  Signing out, from the top bar');
  // =======================================================================
  await p.click('#signOut');
  await p.waitForSelector('#signinCard:not([hidden])', { timeout: 20000 });
  check('the shell goes and the sign-in card comes back',
        await p.isHidden('#appRoot') && await p.isVisible('#signinCard'));
  check('and the token is gone, so a reload does not walk straight back in',
        await p.evaluate(function () {
          return !sessionStorage.getItem('easToken');
        }));


  // =======================================================================
  console.log('');
  console.log('  Nothing on fire in the console');
  // =======================================================================
  check('the page threw nothing', thrown.length === 0, thrown.join(' | '));
  /*
    cdnjs is the one allowed exception, for the reason uploads-ui-test.js
    gives about the same line: this sandbox has no route to it, and on a
    machine with internet those requests succeed. Anything else here is a
    file a page expects and the server does not serve, which is how a
    screen quietly loses its stylesheet.
  */
  /*
    AND A 401 ON THE PRESENCE BEAT, for a reason that is this file's own
    doing rather than the server's. Several blocks above hand signedIn() a
    token that was never real - 'TOKEN-THE-BOOT-USED' - precisely to prove
    the shell sends the boot's token and not whatever is in storage. The
    shell now also ticks presence with that token, and the server is right
    to refuse it.

    Narrow on purpose: this forgives 401 on that one path. A 404 there -
    the route gone - still fails, which is what this check is for.

    AND THE SAME FOR /api/leave/can, for the same reason. The shell asks
    it on every page to decide whether to unhide the Annual Leave item,
    and the tokens this file signs are for employee ids that are not in
    the account table, so 401 is the correct answer and the item correctly
    stays hidden. Narrow in the same way: a 404 on that path means the
    route is gone and still fails.
  */
  const unexpected = badRequests.filter(function (r) {
    return !/cdnjs\.cloudflare\.com/.test(r) &&
           !/^401 .*\/api\/presence\/tick$/.test(r) &&
           !/^401 .*\/api\/leave\/can$/.test(r);
  });
  check('every file the shell asked for was served',
        unexpected.length === 0, unexpected.slice(0, 4).join(' | '));

  await context.close();
  /*
    ---- A PAGE THAT WAS OPEN WHEN AN UPDATE WAS PUT IN ----

    The server's answer is changed on the way, and the page is asked to look
    two minutes from now, so that nobody has to wait for either.
  */
  console.log('');
  console.log('  An open page after an update');
  const fresh = await b.newPage();
  let version = 'one';
  let asks = 0;
  await fresh.route('**/api/version', function (route) {
    asks++;
    if (version === 'down') return route.abort();
    return route.fulfill({ json: { ok: true, version: version } });
  });
  const look = function (ms) {
    return fresh.evaluate(function (more) {
      return window.easDialog.lookForNewVersion(Date.now() + more);
    }, ms).catch(function () { return true; /* it went while answering */ });
  };
  const opened = async function (name) {
    version = 'one';
    asks = 0;
    await fresh.goto(BASE + '/' + name);
    await fresh.waitForFunction(function () { return window.easDialog; });
    for (let i = 0; i < 50 && !asks; i++) await fresh.waitForTimeout(50);
    await fresh.waitForTimeout(150);
    await fresh.evaluate(function () { window.stillHere = true; });
  };
  const LATER = 120000;
  const html = fs.readdirSync(path.join(__dirname, 'public'))
    .filter(function (f) { return /\.html$/.test(f) && f !== 'demo.html'; });
  const missed = [];
  for (const name of html) {
    await opened(name);
    const same = await look(LATER);
    version = 'two';
    await Promise.all([
      fresh.waitForNavigation({ timeout: 8000 }).catch(function () {}),
      look(LATER)]);
    const gone = await fresh.evaluate(function () { return !window.stillHere; });
    if (same || !gone) missed.push(name);
  }
  check('EVERY PAGE LOADS ITSELF AGAIN AFTER AN UPDATE, and not otherwise',
        html.length === 9 && !missed.length, html.length + ' ' + missed.join());

  await opened('portal.html');
  version = 'down';
  const down = await look(LATER);
  version = 'two';
  await fresh.mouse.move(40, 40);
  const moving = await look(0);
  check('  not while the server is away, nor while somebody is using it',
        down === false && moving === false);

  await opened('portal.html');
  version = 'two';
  const holds = {};
  const hold = async function (name, put) {
    await fresh.evaluate(function (h) {
      const d = document.createElement('div');
      d.id = 'zedHold';
      d.style.cssText = 'position:fixed;top:0;left:0;z-index:99999';
      d.innerHTML = h;
      document.body.appendChild(d);
    }, put.html);
    if (put.type) await fresh.fill('#zedHold ' + put.type, 'half written');
    holds[name] = await look(LATER);
    await fresh.evaluate(function () {
      document.getElementById('zedHold').remove(); });
  };
  await hold('box', { html: '<input>', type: 'input' });
  await hold('note', { html: '<textarea>zed</textarea>' });
  await hold('question', { html: '<div class="modal-backdrop">?</div>' });
  await hold('document', { html: '<iframe></iframe>' });
  check('  NOR WHILE A NOTE IS HALF WRITTEN, a question is up or a file is read',
        Object.keys(holds).length === 4 && Object.keys(holds)
          .every(function (k) { return holds[k] === false; }),
        JSON.stringify(holds));
  await fresh.evaluate(function () {
    const n = document.createElement('input');
    n.type = 'file';
    document.body.appendChild(n);
    n.dispatchEvent(new Event('change', { bubbles: true }));
    n.remove();
  });
  const picked = await look(LATER);
  await Promise.all([
    fresh.waitForNavigation({ timeout: 8000 }).catch(function () {}),
    look(31 * 60000)]);
  check('  a file that was picked is given its time, and then it does',
        picked === false && await fresh.evaluate(function () {
          return !window.stillHere; }));
  const v1 = await (await fetch(BASE + '/api/version')).json();
  check('  and the server says which version it is, without a sign-in',
        v1.ok === true && /^[0-9a-f]{16}$/.test(v1.version), v1.version);
  await fresh.close();

  await b.close();

  await sweep();
  check('no test tickets are left behind',
        (await db.query("SELECT count(*)::int AS n FROM ticket" +
                        " WHERE ticket_id LIKE 'TEST-SHELL-%'"))[0].n === 0);
  check('no test responses are left behind',
        (await db.query("SELECT count(*)::int AS n FROM training" +
                        " WHERE response_id LIKE 'TEST-SHELL%'"))[0].n === 0);
  check('no test uploads are left behind',
        (await db.query("SELECT count(*)::int AS n FROM upload_run" +
                        " WHERE upload_id LIKE 'UPL-TEST-SHELL%'"))[0].n === 0);
}


/** shell.js's icon for a view, as a string, for comparing. */
function iconOf(view) {
  const module = fs.readFileSync(path.join(__dirname, 'public', 'shell.js'),
                                 'utf8');
  const block = module.slice(module.indexOf('const ICONS = {'),
                             module.indexOf('};', module.indexOf('const ICONS = {')));
  const found = block.match(new RegExp(view + ':\\s*\'([^\']*)\''));
  return found ? found[1] : '';
}


main()
  .then(async function () {
    recap();
    console.log('');
    console.log('  ' + passed + ' passed, ' + failed + ' failed');
    console.log('');
    await db.pool.end();
    process.exit(failed ? 1 : 0);
  })
  .catch(async function (err) {
    recap();
    console.error('');
    console.error('  The suite itself fell over:');
    console.error('  ' + (err && err.stack ? err.stack : err));
    console.error('');
    try { await sweep(); } catch (e) { /* best effort */ }
    try { await db.pool.end(); } catch (e) { /* best effort */ }
    process.exit(1);
  });
